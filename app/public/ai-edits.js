// AI suggestions, and saving, applying and undoing them without losing anyone's work. No page code here: studio.js
// shows the results, and the tests run the same functions.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AiEdits = api;
})(typeof self !== 'undefined' ? self : this, () => {
  const KEY = 'ev.suggestions';
  const SIGNED_OUT = 'ev.signedOutAt'; // in localStorage, so every tab knows
  /** Text compared the way the AI sees it: plain line breaks, no byte-order mark. `null` is a file that isn't there. */
  const plain = (text) => (text == null ? null : String(text).replace(/^﻿/, '').replace(/\r\n?/g, '\n'));
  const same = (a, b) => plain(a) === plain(b);

  /**
   * Suggestions wait here, one per file, until they are applied, rejected or replaced by a newer one for that file.
   * They are also kept in this tab's sessionStorage, so they survive a sign-in or a reload, but not a sign-out: that
   * clears them in every tab, through `shared` (localStorage).
   */
  function createSuggestions(storage, shared = null) {
    let list = [];
    let closed = false; // signed out elsewhere: nothing is stored any more
    let signedOutAt = 0;
    try {
      signedOutAt = Number(shared?.getItem(SIGNED_OUT)) || 0;
    } catch {
      // storage is off
    }
    try {
      const saved = JSON.parse(storage.getItem(KEY) || '[]');
      list = saved.filter((s) => s && typeof s.filePath === 'string' && typeof s.code === 'string' && typeof s.base === 'string' && !(s.at <= signedOutAt));
    } catch {
      // nothing kept, or storage is off
    }
    /** False when the browser couldn't keep them (storage off or full): they then last only as long as the page. */
    function persist() {
      if (closed) return false;
      try {
        if (list.length) storage.setItem(KEY, JSON.stringify(list.map(({ seen, ...s }) => s)));
        else storage.removeItem(KEY);
        return true;
      } catch {
        try { storage.removeItem(KEY); } catch { /* storage is off */ }
        return false;
      }
    }
    return {
      list: () => [...list],
      get: (filePath) => list.find((s) => s.filePath === filePath) || null,
      put(suggestion) {
        suggestion.at = Date.now();
        list = [...list.filter((s) => s.filePath !== suggestion.filePath), suggestion];
        return persist();
      },
      /** Removes this very suggestion: a newer one for the same file stays. */
      remove(suggestion) {
        list = list.filter((s) => s !== suggestion);
        return persist();
      },
      persist,
      /** Signing out here: clears them, and tells the other tabs, open or restored later. */
      signOut() {
        list = [];
        persist();
        try { shared?.setItem(SIGNED_OUT, String(Date.now())); } catch { /* storage is off */ }
      },
      /** For the `storage` event in the other tabs. True when it was a sign-out, and the suggestions are gone. */
      signedOutElsewhere(key) {
        if (key !== SIGNED_OUT) return false;
        list = [];
        persist();
        closed = true;
        return true;
      }
    };
  }

  /**
   * `readLive(path)` gives `{ text, sha }` of the file on the site now (`text` and `sha` null when it isn't there).
   * `put(body)` is PUT /api/site/file. Both throw errors that carry the HTTP `status`, if there was an answer.
   */
  function createEditor({ readLive, put, wait = (ms) => new Promise((r) => { setTimeout(r, ms); }) }) {
    /**
     * Saves `content` only if the file is still `live`. Never says more than it knows:
     * saved · changed (by someone else; `live` is what's there now) · refused (by the Carbon check) ·
     * failed (not saved, and the file is as it was) · unknown (no answer, and the site can't be read either).
     */
    async function write(filePath, content, live, extra = {}) {
      let error;
      try {
        return { status: 'saved', result: await put({ path: filePath, content, baseSha: live.sha, ...extra }) };
      } catch (err) {
        error = err;
      }
      if (error.status === 422 && error.data?.designReport) return { status: 'refused', error, report: error.data.designReport };
      const changed = error.status === 409 && error.data?.code === 'file_changed';
      const answered = error.status >= 400 && error.status < 500 && ![408, 409].includes(error.status);
      if (answered) return { status: 'failed', error };
      // Refused as changed, or no clear answer (it may have been saved): look at the site. A slow save gets a few seconds.
      let known = false;
      for (const delay of changed ? [0] : [0, 2000, 4000]) {
        if (delay) await wait(delay);
        try {
          const now = await readLive(filePath);
          if (same(now.text, content)) return { status: 'saved', result: null };
          if (changed || now.sha !== live.sha) return { status: 'changed', live: now };
          known = true;
        } catch {
          known = changed;
        }
      }
      return { status: known ? 'failed' : 'unknown', error };
    }

    /**
     * Applies a suggestion. When the file isn't what the AI was given, nothing is saved: the result is `changed`, and
     * applying again goes ahead only if the file is still the one that was shown (`suggestion.seen`).
     */
    async function apply(suggestion) {
      const { filePath, code } = suggestion;
      let live;
      try {
        live = await readLive(filePath);
      } catch (error) {
        return { status: 'unread', error };
      }
      if (same(live.text, code)) return { status: 'saved', result: null, before: suggestion.before ?? suggestion.base };
      if (!same(live.text, suggestion.base) && !(suggestion.seen && suggestion.seen.sha === live.sha)) {
        suggestion.seen = live;
        return { status: 'changed', live };
      }
      suggestion.before = live.text;
      const extra = { summary: `watsonx.ai (${suggestion.modelId}): ${suggestion.summary}`, via: 'ai', model: suggestion.modelId };
      const out = await write(filePath, code, live, extra);
      if (out.status === 'changed') suggestion.seen = out.live;
      return { ...out, before: live.text };
    }

    /** Puts back what was there before an applied change. `confirmLoss(live)` decides when the file changed since. */
    async function undo({ filePath, before, after, summary }, confirmLoss) {
      let seen = null;
      let last = null;
      for (let tries = 0; tries < 2; tries += 1) {
        let live;
        try {
          live = await readLive(filePath);
        } catch (error) {
          return { status: 'unread', error };
        }
        if (same(live.text, before)) return { status: 'saved', result: null };
        if (!same(live.text, after) && !(seen && seen.sha === live.sha)) {
          if (!(await confirmLoss(live))) return { status: 'cancelled' };
          seen = live;
        }
        const out = await write(filePath, before, live, { summary: `Undid watsonx.ai change: ${summary}` });
        if (out.status !== 'changed') return out;
        last = out;
      }
      return last; // it changed at every try: the caller says so
    }

    return { write, apply, undo };
  }

  /**
   * What the AI is given for a new request. A suggestion the Carbon check refused goes along with its errors, so "fix
   * it" works; not when the file changed since, because that would bring the old content back.
   */
  function requestContent(live, suggestion) {
    if (suggestion?.refused && same(live.text, suggestion.base)) {
      return { fileContent: suggestion.code, problems: suggestion.refused, resumed: true };
    }
    return { fileContent: plain(live.text) };
  }

  return { createSuggestions, createEditor, requestContent, plain, same };
});
