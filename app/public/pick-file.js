// Which file an AI message is about, worked out from its words. No AI call: studio.js asks when this can't tell.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PickFile = api;
})(typeof self !== 'undefined' ? self : this, () => {
  const isPage = (p) => /\.html?$/i.test(p);
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const base = (p) => p.split('/').pop();
  const HOME = ['home', 'front', 'landing', 'main', 'start', 'index'];
  // Page names that are also ordinary words need "the", "on" and the like before them: "a note about page speed".
  const ORDINARY = new Set(['about', 'all', 'each', 'every', 'first', 'full', 'last', 'more', 'new', 'next', 'single', 'that', 'this', 'whole']);

  // "link to the about page" and "like the about page" mention a page, but aren't about changing it.
  const MENTION_ONLY = [
    /\b(?:link(?:s|ed|ing)?|point(?:s|ing)?)\b(?:(?!\b(?:and|then)\b)[^.,;!?]){0,30}\bto\s+(?:(?:the|my|our)\s+)?["'“‘]?$/i,
    /\b(?:go(?:es|ing)?|leads?|jumps?|redirects?)\s+to\s+(?:(?:the|my|our)\s+)?["'“‘]?$/i,
    /\b(?:like|as|than|match(?:es|ing)?)\s+(?:(?:on|in)\s+)?(?:(?:the|my|our)\s+)?["'“‘]?$/i,
    /\b(?:copy|take|use|reuse|borrow|bring)\b[^.;!?]{0,60}\bfrom\s+(?:(?:the|my|our)\s+)?["'“‘]?$/i
  ];
  const EVERY = /\b(?:all|both|each|every)\s+(?:of\s+)?(?:(?:the|my|our)\s+)?(?:\w+\s+)?pages?\b|\b(?:whole|entire)\s+(?:web\s?)?site\b|\bacross\s+(?:the|my|our)\s+(?:web\s?)?site\b|\bsite-?wide\b/i;
  const LINK_AFTER = /^["'”’]?\s+(?:links?|buttons?|tabs?|menu items?)\b/i;

  function titleParts(html) {
    const title = /<title[^>]*>([^<]*)<\/title>/i.exec(html || '')?.[1].replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim() || '';
    return [title, ...title.split(/\s+[|–—·:-]\s+/)].filter((t) => t.length > 1);
  }

  /** Every name of every page: what it's called in its file name, its folder or its title. Lower case → paths. */
  function pageNames(pages, contents) {
    const names = new Map();
    const add = (name, path) => {
      const key = name.toLowerCase();
      if (!names.has(key)) names.set(key, new Set());
      names.get(key).add(path);
    };
    for (const p of pages) {
      const stem = base(p).replace(/\.html?$/i, '');
      if (stem.toLowerCase() !== 'index') {
        add(stem, p);
        add(stem.replace(/[-_]+/g, ' '), p);
      } else if (p.includes('/')) add(p.split('/').at(-2).replace(/[-_]+/g, ' '), p);
      for (const t of titleParts(contents[p])) add(t, p);
    }
    const home = pages.find((p) => p === 'index.html');
    if (home) for (const h of HOME) if (!names.has(h)) add(h, home);
    return names;
  }

  /** The files a message names: a list of matches, each one the set of paths it can mean. */
  function named(message, paths, contents) {
    const out = [];
    const mention = (index, length, found) => {
      const before = message.slice(0, index);
      if (found.length && !MENTION_ONLY.some((re) => re.test(before)) && !LINK_AFTER.test(message.slice(index + length))) out.push(found);
    };
    const lower = new Map(paths.map((p) => [p.toLowerCase(), p]));
    for (const m of message.matchAll(/[\w./-]*\w\.(?:html?|css|m?js|json|svg|txt|md|xml)\b/gi)) {
      const token = m[0].toLowerCase().replace(/^(?:\.?\/)+/, '');
      const exact = lower.get(token);
      mention(m.index, m[0].length, exact ? [exact] : paths.filter((p) => p.toLowerCase().endsWith(`/${token}`)));
    }

    const pages = paths.filter(isPage);
    const names = pageNames(pages, contents);
    const any = [...names.keys()].sort((a, b) => b.length - a.length).map(esc).join('|');
    if (any) {
      // "the about page", "About us page", "the about and contact pages"
      const list = new RegExp(`(?<![\\w./-])["'“‘]?(${any})["'”’]?(?=(?:\\s*(?:,|and\\b|or\\b|&)\\s*(?:the\\s+)?["'“‘]?(?:${any})["'”’]?)*\\s+pages?\\b)`, 'gi');
      for (const m of message.matchAll(list)) {
        const before = message.slice(0, m.index);
        if (/\b(?:an?|another|new)\s+$/i.test(before)) continue;
        if (ORDINARY.has(m[1].toLowerCase()) && !/(?:^|\b(?:the|my|our|on|in|to|of|for|and|or|make|change|update|edit)\s+|[,&"'“‘]\s*)$/i.test(before)) continue;
        const rest = message.slice(m.index + m[0].length).replace(/^\s+pages?\b/i, '');
        if (!LINK_AFTER.test(rest)) mention(m.index, m[0].length, [...names.get(m[1].toLowerCase())]);
      }
      for (const m of message.matchAll(/\bhomepage\b/gi)) {
        if (names.get('home') && !/\b(?:an?|another|new)\s+$/i.test(message.slice(0, m.index))) mention(m.index, m[0].length, [...names.get('home')]);
      }
      // "on About us": no "page", so it has to be written as a name.
      for (const [name, found] of names) {
        if (found.size > 1 || HOME.includes(name)) continue;
        const m = new RegExp(`\\b(?:on|in)\\s+["“‘']?(${esc(name)})(?![\\w-])`, 'i').exec(message);
        if (m && /^\p{Lu}/u.test(m[1])) mention(m.index + m[0].length - m[1].length, m[1].length, [...found]);
      }
    }
    if (pages.length > 1 && EVERY.test(message)) out.push(pages);
    return out;
  }

  /** A page's own stylesheet, when all its styles are in that one file. */
  function ownStylesheet(page, paths, contents) {
    const html = contents[page] || '';
    if (/<style[\s>]/i.test(html)) return null;
    const dir = page.includes('/') ? page.slice(0, page.lastIndexOf('/') + 1) : '';
    const sheets = new Set();
    for (const [tag] of html.matchAll(/<link\b[^>]*>/gi)) {
      if (!/\brel\s*=\s*["']?stylesheet\b/i.test(tag)) continue;
      const href = /\bhref\s*=\s*["']?([^"'\s>]+)/i.exec(tag)?.[1].split(/[?#]/)[0] || '';
      if (/^(?:[a-z]+:|\/)/i.test(href)) return null; // from elsewhere, such as Carbon
      sheets.add(new URL(dir + href, 'http://site/').pathname.slice(1));
    }
    const [only] = sheets;
    return sheets.size === 1 && paths.includes(only) ? only : null;
  }
  const LOOKS = /\b(?:colou?rs?|dark(?:er)?|light(?:er)?|background|fonts?|typeface|theme|palette|contrast|gradient|rounde[dr]|corners|shadows?|hover|spacing|padding|margins?|borders?|bigger|larger|smaller|bold(?:er)?)\b/i;
  /** A request about looks only: no words to add, move or rewrite. */
  const isLooks = (message) => LOOKS.test(message) && !CONTENT.test(message);
  const CONTENT = /\b(?:add|insert|write|rewrite|remove|delete|replace|rename|move|swap|create|include|put|link|says?|text|words?|wording)\b/i;

  /**
   * `{ path }` is the file to change (`by: 'current'` when the message names none); `{ ask: [paths] }` means the message names several, or fits several.
   * `files` are the text files on the site, `contents` their text, `current` the page in the preview.
   */
  function pickFile(message, { files, contents = {}, current = 'index.html' }) {
    if (files.length < 2) return { path: files[0] || current };
    const found = named(message, files, contents);
    const sure = found.filter((f) => f.length === 1).map((f) => f[0]);
    // A name that fits several files is settled when the message also names one of them outright.
    const all = new Set([...sure, ...found.filter((f) => f.length > 1 && !f.some((p) => sure.includes(p))).flat()]);
    for (const f of found) if (f.length > 1 && f.every(isPage) && f.length === files.filter(isPage).length && sure.length) f.forEach((p) => all.add(p));
    if (all.size === 1) return { path: [...all][0] };
    if (all.size) {
      const ask = files.filter((p) => all.has(p));
      // The look of all these pages, and they have one stylesheet: that's the one change.
      const sheets = new Set(isLooks(message) && ask.every(isPage) && ask.length === files.filter(isPage).length ? ask.map((p) => ownStylesheet(p, files, contents)) : []);
      const [sheet] = sheets;
      return sheets.size === 1 && sheet ? { path: sheet } : { ask };
    }
    const styles = files.filter((p) => /\.css$/i.test(p));
    const own = ownStylesheet(current, files, contents);
    if (styles.length && /\b(?:style ?sheet|css file)\b/i.test(message)) {
      if (own || styles.length === 1) return { path: own || styles[0] };
      return { ask: styles };
    }
    if (own && isLooks(message)) return { path: own, by: 'current' };
    return { path: current, by: 'current' };
  }

  /** "Fix the errors", "please fix it in the menu", "try again": only that, with no other wish in the same message. */
  const FIX = /^\s*(?:(?:please|now|ok(?:ay)?|yes|and|then|can you|could you)[\s,]+)*(?:(?:fix|correct|resolve|repair|solve)\s+(?:(?:the|these|those|this|that|all|its|your|any|of)\s+)*(?:carbon\s+)?(?:(?:check|design)\s+)?(?:errors?|problems?|issues?|violations?|findings?|it|them|that|this)(?:\s+(?:in|on|from|with)\s+(?:the\s+|all\s+)?[\w-]+(?:\s+[\w-]+){0,2})?|try\s+again|retry)(?:[\s,]+(?:please|now|again|for me))*\s*[.!]*\s*$/i;
  const isFix = (message) => FIX.test(message) && !/\b(?:and|also|then)\b.*\b(?:add|make|change|put|remove)\b/i.test(message);

  return { pickFile, isPage, isLooks, isFix };
});
