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
        if (list.length) storage.setItem(KEY, JSON.stringify(list.map(({ seen, tried, ...s }) => s)));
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
   * `put(body)` is PUT /api/site/file, `putAll(body)` PUT /api/site/files (several files in one version: all or none).
   * They throw errors that carry the HTTP `status`, if there was an answer.
   */
  function createEditor({ readLive, put, putAll, wait = (ms) => new Promise((r) => { setTimeout(r, ms); }) }) {
    /**
     * Saves `content` only if the file is still `live`. Never says more than it knows:
     * saved · changed (by someone else; `live` is what's there now) · refused (by the Carbon check) ·
     * failed (not saved, and the file is as it was) · unknown (no answer, and the site can't be read either).
     */
    async function write(filePath, content, live, extra = {}) {
      const out = await settle([{ path: filePath, content, live }], () => put({ path: filePath, content, baseSha: live.sha, ...extra }));
      return out.lives ? { status: out.status, live: out.lives[filePath] } : out;
    }
    /** The same for several files at once. `changes`: `{ path, content, live }`; null content deletes the file. */
    const writeAll = (changes, extra = {}) =>
      settle(changes, () => putAll({ files: changes.map(({ path, content, live }) => ({ path, content, baseSha: live.sha })), ...extra }));

    const readAll = async (paths) => Object.fromEntries(await Promise.all(paths.map(async (p) => [p, await readLive(p)])));

    async function settle(changes, send) {
      let error;
      try {
        return { status: 'saved', result: await send() };
      } catch (err) {
        error = err;
      }
      if (error.status === 422 && error.data?.designReport) return { status: 'refused', error, report: error.data.designReport };
      // It's the new version already. The studio puts the rest of it live, and the server's message says so.
      if (error.data?.code === 'saved_not_live') return { status: 'saved', result: { notLive: error.message } };
      const changed = error.status === 409 && error.data?.code === 'file_changed';
      const answered = error.status >= 400 && error.status < 500 && ![408, 409].includes(error.status);
      if (answered) return { status: 'failed', error };
      // Refused as changed, or no clear answer (it may have been saved): look at the site. A slow save gets a few seconds.
      let known = false;
      let halfway = null;
      for (const delay of changed ? [0] : [0, 2000, 4000]) {
        if (delay) await wait(delay);
        try {
          const lives = await readAll(changes.map((c) => c.path));
          const moved = changes.filter((c) => lives[c.path].sha !== c.live.sha);
          const saved = (c) => same(lives[c.path].text, c.content);
          if (changes.every(saved)) return { status: 'saved', result: null };
          if (changed || !moved.every(saved)) return { status: 'changed', lives };
          halfway = moved.length ? lives : null; // some files are there already: the rest may still follow
          known = true;
        } catch {
          known = changed;
        }
      }
      if (halfway) return { status: 'changed', lives: halfway };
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
      const out = suggestion.also ? await withNewFiles(suggestion, live) : await write(filePath, code, live, marked(suggestion));
      if (out.status === 'changed') suggestion.seen = out.live;
      return { ...out, before: live.text };
    }
    /** How a save of an AI change is recorded in History. */
    const marked = (s) => ({ summary: `watsonx.ai (${s.modelId}): ${s.summary}`, via: 'ai', model: s.modelId });

    /** A suggestion that comes with new files (`also`: path → text), such as a new page's stylesheet: one save. */
    async function withNewFiles(suggestion, live) {
      const { filePath, code, also } = suggestion;
      const changes = [{ path: filePath, content: code, live }, ...Object.entries(also).map(([path, content]) => ({ path, content, live: { text: null, sha: null } }))];
      const out = await writeAll(changes, marked(suggestion));
      if (out.status === 'changed' && same(out.lives[filePath].text, live.text)) {
        const taken = Object.keys(also).find((p) => out.lives[p].text !== null);
        return { status: 'failed', error: new Error(`${taken} was added to your site in the meantime. Reject this and ask again.`) };
      }
      if (out.status === 'changed') return { status: 'changed', live: out.lives[filePath] };
      return { ...out, files: changes.map((c) => ({ path: c.path, before: c.live.text, after: c.content })) };
    }

    /**
     * Applies one change to several files, as one save. `build(texts)` works out the new files from how they are on the
     * site now (path → text) and gives `{ files, done, left }`; it runs again when someone else saves in between, so their
     * work stays. The result has `files` (`{ path, before, after }`, for Undo) and `left`. Besides the statuses of `write`:
     * nothing (no file to change; `done` says which have the change already).
     */
    async function applyAll(suggestion, paths, build, extra = marked(suggestion)) {
      for (let tries = 0; tries < 3; tries += 1) {
        let lives;
        try {
          lives = await readAll(paths);
        } catch (error) {
          return { status: 'unread', error };
        }
        const { files, done = [], left = [] } = build(Object.fromEntries(paths.filter((p) => lives[p].text !== null).map((p) => [p, lives[p].text])));
        // What an earlier try put on the site, if its answer got lost.
        const earlier = (suggestion.tried || []).filter((f) => same(lives[f.path]?.text, f.after));
        const changes = Object.entries(files).map(([path, content]) => ({ path, content, live: lives[path] }));
        if (!changes.length) return earlier.length ? { status: 'saved', result: null, files: earlier, left } : { status: 'nothing', done, left };
        suggestion.tried = [...earlier, ...changes.map((c) => ({ path: c.path, before: c.live.text, after: c.content }))];
        const out = await writeAll(changes, extra);
        if (out.status !== 'changed') return { ...out, files: suggestion.tried, left };
      }
      return { status: 'changed' };
    }

    /** Puts several files back in one save. `confirmLoss(files)` decides when some of them changed since. */
    async function undoAll(files, summary, confirmLoss) {
      const seen = {};
      for (let tries = 0; tries < 2; tries += 1) {
        let lives;
        try {
          lives = await readAll(files.map((f) => f.path));
        } catch (error) {
          return { status: 'unread', error };
        }
        const todo = files.filter((f) => !same(lives[f.path].text, f.before));
        if (!todo.length) return { status: 'saved', result: null };
        const later = todo.filter((f) => !same(lives[f.path].text, f.after) && seen[f.path] !== lives[f.path].sha);
        if (later.length && !(await confirmLoss(later.map((f) => f.path)))) return { status: 'cancelled' };
        for (const f of later) seen[f.path] = lives[f.path].sha;
        const out = await writeAll(todo.map((f) => ({ path: f.path, content: f.before, live: lives[f.path] })), { summary });
        if (out.status !== 'changed') return out;
      }
      return { status: 'changed' };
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

    return { write, apply, undo, applyAll, undoAll };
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
