// The header, menu and footer that a site's pages have in common, and one change to them copied into every page.
// Plain text work, no AI and no page code: studio.js asks the AI for the one piece, src/watsonx.js checks its answer,
// and the tests run the same functions. Every page stays a complete HTML file.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SharedParts = api;
})(typeof self !== 'undefined' ? self : globalThis, () => {
  const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr', 'param']);
  const RAW = new Set(['script', 'style', 'textarea', 'title']);
  /** Elements whose end tag HTML lets you leave out. */
  const OPTIONAL_END = new Set(['li', 'p', 'dt', 'dd', 'option', 'optgroup', 'tr', 'td', 'th', 'thead', 'tbody', 'tfoot', 'colgroup']);
  const isPage = (p) => /\.html?$/i.test(p);

  // ---- Reading HTML, with positions ----

  /** Start tags, end tags, text, raw text and comments, each with its place in the text. `broken`: something never ends. */
  function scan(html) {
    const tokens = [];
    let broken = false;
    let i = 0;
    const startTag = /<([a-z][^\s/>]*)((?:"[^"]*"|'[^']*'|[^"'>])*)>/iy;
    while (i < html.length) {
      if (html.startsWith('<!--', i)) {
        const end = html.indexOf('-->', i + 4);
        if (end < 0) broken = true;
        const to = end < 0 ? html.length : end + 3;
        tokens.push({ type: 'comment', from: i, to });
        i = to;
        continue;
      }
      if (/^<[!?/]/.test(html.slice(i, i + 2))) {
        const end = html.indexOf('>', i);
        if (end < 0) broken = true;
        const to = end < 0 ? html.length : end + 1;
        const name = /^<\/([a-z][^\s/>]*)/i.exec(html.slice(i, to))?.[1].toLowerCase();
        tokens.push({ type: name ? 'end' : 'other', name, from: i, to });
        i = to;
        continue;
      }
      startTag.lastIndex = i;
      const m = startTag.exec(html);
      if (m) {
        const name = m[1].toLowerCase();
        i = startTag.lastIndex;
        tokens.push({ type: 'start', name, from: m.index, to: i, attrs: readAttrs(m[2]), selfClosing: /\/\s*$/.test(m[2]) });
        if (RAW.has(name)) {
          const rest = html.slice(i).search(new RegExp(`</${name}(?=[\\s>/])`, 'i'));
          if (rest < 0) broken = true;
          const to = rest < 0 ? html.length : i + rest;
          if (to > i) tokens.push({ type: 'raw', from: i, to });
          i = to;
        }
        continue;
      }
      if (/^<[a-z]/i.test(html.slice(i, i + 2))) {
        broken = true; // a tag that never ends
        tokens.push({ type: 'text', from: i, to: html.length });
        break;
      }
      const next = html.indexOf('<', i + 1);
      const to = next < 0 ? html.length : next;
      tokens.push({ type: 'text', from: i, to });
      i = to;
    }
    return { tokens, broken };
  }

  /** `value` is the text between the quotes as written (entities and all), or null for a bare attribute. */
  function readAttrs(text) {
    const out = [];
    for (const m of text.matchAll(/([^\s"'=/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+)))?/g)) {
      const name = m[1].toLowerCase();
      if (out.some((a) => a.name === name)) continue;
      out.push({ name, value: m[2] ?? m[3] ?? m[4] ?? null, quote: m[3] !== undefined ? "'" : '"' });
    }
    return out;
  }
  const attr = (el, name) => el.attrs.find((a) => a.name === name)?.value ?? null;
  const classes = (el) => (attr(el, 'class') || '').split(/\s+/).filter(Boolean);

  /** Every element with where it starts and ends. `wrong`: end tags that close nothing, or elements never closed. */
  function parse(html) {
    const { tokens, broken } = scan(html);
    const elements = [];
    const open = [];
    let wrong = broken;
    const close = (el, to, closed) => {
      el.to = to;
      el.closed = closed;
      if (!closed && !OPTIONAL_END.has(el.name)) wrong = true;
    };
    for (const t of tokens) {
      if (t.type === 'start') {
        const parent = open.at(-1) || null;
        const el = { name: t.name, attrs: t.attrs, from: t.from, openTo: t.to, parent };
        elements.push(el);
        const foreign = t.name !== 'svg' && t.name !== 'math' ? open.some((o) => o.name === 'svg' || o.name === 'math') : true;
        if (VOID.has(t.name) || (t.selfClosing && foreign)) close(el, t.to, true);
        else open.push(el);
      } else if (t.type === 'end') {
        const at = open.findLastIndex((o) => o.name === t.name);
        if (at < 0) {
          wrong = true;
          continue;
        }
        for (const el of open.splice(at + 1)) close(el, t.from, false);
        close(open.pop(), t.to, true);
      }
    }
    for (const el of open) close(el, html.length, false);
    return { elements, tokens, wrong };
  }

  // ---- Finding the parts ----

  const CLASSY = new Set(['div', 'section', 'ul']);
  const idOrClass = (el, re) => CLASSY.has(el.name) && [...classes(el), attr(el, 'id') || ''].some((c) => re.test(c));
  const isHeader = (el) => ['header', 'cds-header'].includes(el.name) || attr(el, 'role') === 'banner' || idOrClass(el, /^(?:site-?|page-?|main-?)?(?:header|masthead|top-?bar)$/i);
  const isFooter = (el) => el.name === 'footer' || attr(el, 'role') === 'contentinfo' || idOrClass(el, /^(?:site-?|page-?|main-?)?footer$/i);
  const isMenu = (el) =>
    (['nav', 'cds-header-nav', 'cds-side-nav'].includes(el.name) || attr(el, 'role') === 'navigation' || idOrClass(el, /^(?:site-?|main-?|primary-?|top-?)?(?:nav|nav-?bar|navigation|menu|nav-?menu|nav-?links)$/i)) &&
    !/breadcrumb|pagination|pager|contents|\btoc\b/i.test(`${attr(el, 'aria-label')} ${attr(el, 'class')} ${attr(el, 'id')}`);
  const inside = (el, test) => {
    for (let p = el.parent; p; p = p.parent) if (test(p)) return p;
    return null;
  };
  const CONTENT = new Set(['main', 'article', 'dialog', 'cds-modal', 'template']);
  const inContent = (el) => inside(el, (p) => CONTENT.has(p.name) || attr(p, 'role') === 'main');

  /** Where a page's header, menu, side menu and footer are: `{ from, to }` each, if it has them. */
  function locate(html) {
    const all = parse(html).elements.filter((el) => el.closed && !inContent(el));
    const inSection = (el) => inside(el, (p) => p.name === 'section' || p.name === 'aside');
    const header = all.find((el) => isHeader(el) && !inSection(el) && !inside(el, isFooter));
    const footer = all.findLast((el) => isFooter(el) && !inSection(el) && !inside(el, isFooter));
    const menus = all.filter((el) => isMenu(el) && !inside(el, isMenu) && !inside(el, isFooter));
    const top = header ? menus.filter((el) => inside(el, (p) => p === header)) : [];
    const rest = menus.filter((el) => !top.includes(el));
    // Two menus in one header (wide and phone, say) change together: the header is the piece.
    const menu = top.length > 1 ? header : top[0] || rest.shift();
    const out = {};
    for (const [kind, el] of Object.entries({ header, menu, side: rest[0], footer })) if (el) out[kind] = { from: el.from, to: el.to, name: el.name };
    return out;
  }

  // ---- Links ----

  const folder = (page) => page.slice(0, page.lastIndexOf('/') + 1);
  const isRelative = (v) => Boolean(v) && !/^(?:[a-z][a-z0-9+.-]*:|\/|#|\?)/i.test(v);
  /** Where a link goes, however it's written: about.html, ./about.html and /about are the same place. */
  function target(value, page, ids) {
    const v = String(value ?? '').trim();
    if (v.startsWith('#')) return v.length > 1 && ids.has(v.slice(1)) ? `${target(`/${page}`, '', ids)}${v}` : v;
    if (!v || v.startsWith('?') || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(v)) return v;
    const url = new URL(v, `http://site/${page}`);
    const path = url.pathname.replace(/(^|\/)index\.html?$/i, '$1').replace(/\.html?$/i, '').replace(/(.)\/$/, '$1');
    return `${path || '/'}${url.search}${url.hash}`;
  }
  /** A relative link written for `from`, rewritten so it goes to the same place from `to`. */
  function rebase(value, from, to) {
    if (!isRelative(value) || folder(from) === folder(to)) return value;
    const [, path, tail] = /^([^?#]*)(.*)$/s.exec(value);
    const there = new URL(path, `http://site/${from}`).pathname.slice(1).split('/');
    const here = folder(to).split('/').slice(0, -1);
    while (here.length && there.length > 1 && here[0] === there[0]) {
      here.shift();
      there.shift();
    }
    return (`${'../'.repeat(here.length)}${there.join('/')}` || './') + tail;
  }
  const LINKS = new Set(['href', 'src', 'action', 'poster', 'data-src', 'xlink:href']);
  function rebaseAttr({ name, value }, from, to) {
    if (value === null) return value;
    if (LINKS.has(name)) return rebase(value, from, to);
    if (name === 'srcset') return value.split(',').map((s) => s.replace(/\S+/, (u) => rebase(u, from, to))).join(',');
    if (name === 'style') return value.replace(/url\((['"]?)([^'")]+)\1\)/g, (_, q, u) => `url(${q}${rebase(u, from, to)}${q})`);
    return value;
  }

  // ---- Comparing parts ----

  const squash = (s) => s.replace(/\s+/g, ' ').trim();
  /** A part as a list of pieces: tags, texts and comments. White space goes with the piece after it and doesn't count. */
  function pieces(html) {
    const out = [];
    let space = '';
    for (const t of scan(html).tokens) {
      const raw = html.slice(t.from, t.to);
      if (t.type === 'text') {
        const core = raw.trim();
        const lead = raw.slice(0, raw.length - raw.trimStart().length);
        space += lead;
        if (!core) continue;
        out.push({ type: 'text', raw: core, space });
        space = raw.slice(lead.length + core.length);
      } else {
        out.push({ ...t, raw, space });
        space = '';
      }
    }
    return out;
  }

  /** Names each link (and the element right around it) so it can be found again on the other pages. */
  function nameLinks(list, page, ids) {
    const seen = new Map();
    list.forEach((p, i) => {
      if (p.type !== 'start' || attr(p, 'href') === null) return;
      p.to = target(attr(p, 'href'), page, ids);
      const id = `${p.name} ${p.to}`;
      seen.set(id, (seen.get(id) || 0) + 1);
      p.link = `${id} ${seen.get(id)}`;
      const around = list[i - 1];
      if (around?.type === 'start' && !around.link) Object.assign(around, { link: `${around.name}>${p.link}`, to: p.to });
    });
    return list;
  }

  /** How a link differs from how it usually looks, such as class="active" and aria-current on its own page. */
  function difference(usual, here) {
    const [a, b] = [classes(usual), classes(here)];
    const names = new Set([...usual.attrs, ...here.attrs].map((x) => x.name).filter((n) => n !== 'class' && n !== 'href'));
    const at = (el, n) => el.attrs.find((x) => x.name === n);
    const attrs = [...names].filter((n) => at(usual, n)?.value !== at(here, n)?.value).map((n) => ({ name: n, was: at(usual, n), is: at(here, n) }));
    const add = b.filter((c) => !a.includes(c));
    const remove = a.filter((c) => !b.includes(c));
    return add.length || remove.length || attrs.length ? { add, remove, attrs } : null;
  }
  function applyDifference(attrs, d, back = false) {
    const [add, remove] = back ? [d.remove, d.add] : [d.add, d.remove];
    let out = attrs.map((a) => ({ ...a }));
    let cls = out.find((a) => a.name === 'class');
    if (!cls && add.length) out.push((cls = { name: 'class', value: '', quote: '"' }));
    if (cls && (add.length || remove.length)) {
      const list = (cls.value || '').split(/\s+/).filter((c) => c && !remove.includes(c));
      cls.value = [...list, ...add.filter((c) => !list.includes(c))].join(' ');
      if (!cls.value) out = out.filter((a) => a !== cls);
    }
    for (const x of d.attrs) {
      const [from, to] = back ? [x.is, x.was] : [x.was, x.is];
      const now = out.find((a) => a.name === x.name);
      if (now && now.value !== from?.value && from) continue; // changed since: the change stays
      out = out.filter((a) => a !== now);
      if (to) out.push({ ...to });
    }
    return out;
  }

  /** Where a mark sits: on the link, or on the element right around it. */
  const markPlace = (p) => (p.link.includes('>') ? 'around' : 'link');
  /** Does a link say that it's the current page? `d` is how this site marks that, if known. */
  const isMarked = (attrs, d) => {
    const has = (n) => attrs.find((a) => a.name === n)?.value;
    if (has('aria-current') && has('aria-current') !== 'false') return true;
    const set = (d?.attrs || []).filter((x) => x.is && !x.was);
    const cls = (has('class') || '').split(/\s+/);
    return Boolean(d && (d.add.length || set.length) && d.add.every((c) => cls.includes(c)) && set.every((x) => has(x.name) === x.is.value));
  };
  function unmark(attrs, d) {
    const out = isMarked(attrs, d) && d ? applyDifference(attrs, d, true) : attrs;
    return out.filter((a) => a.name !== 'aria-current').map((a) => {
      if (a.name !== 'class' || !d?.add.length) return a;
      const list = (a.value || '').split(/\s+/).filter((c) => c && !d.add.includes(c));
      return { ...a, value: list.join(' ') };
    }).filter((a) => a.name !== 'class' || a.value || !d?.add.length);
  }

  /** What a piece is compared by: the same tag with the same attributes, whatever their order and however links are written. */
  function keyOf(p, attrs, page, ids) {
    if (p.type !== 'start') return `${p.type} ${p.type === 'end' ? p.name : squash(p.raw)}`;
    const list = attrs.map((a) => {
      if (a.name === 'class') return `class=${(a.value || '').split(/\s+/).filter(Boolean).sort().join(' ')}`;
      if (LINKS.has(a.name)) return `${a.name}=${target(a.value, page, ids)}`;
      return a.value === null ? a.name : `${a.name}=${squash(rebaseAttr(a, page, 'index.html'))}`;
    });
    return `<${p.name} ${list.sort().join('|')}${p.link?.includes('>') ? ` around ${p.to}` : ''}`;
  }

  /** The longest run of pieces two lists have in common: for each piece of `a`, its place in `b`, or -1. */
  function match(a, b) {
    const w = b.length + 1;
    const t = new Uint16Array((a.length + 1) * w);
    for (let i = a.length - 1; i >= 0; i -= 1) {
      for (let j = b.length - 1; j >= 0; j -= 1) t[i * w + j] = a[i] === b[j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
    }
    const out = new Array(a.length).fill(-1);
    for (let i = 0, j = 0; i < a.length && j < b.length;) {
      if (a[i] === b[j]) { out[i] = j; i += 1; j += 1; } else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) i += 1;
      else j += 1;
    }
    return out;
  }
  /** Parts are the same one when at least this much of them is alike. */
  const ALIKE = 0.7;
  const MAX_PIECES = 1500; // comparing takes time and memory: anything longer isn't a menu
  const alike = (a, b) => (2 * match(a, b).filter((j) => j >= 0).length) / (a.length + b.length || 1);

  const idsIn = (html) => new Set([...html.matchAll(/\sid\s*=\s*["']?([^"'\s>]+)/gi)].map((m) => m[1]));

  /** One kind of part on every page that has it, ready to compare: what each page does differently with a link is known. */
  function readPart(kind, contents, places = {}) {
    const on = new Map();
    for (const page of Object.keys(contents).filter(isPage)) {
      const where = (places[page] ||= locate(contents[page]))[kind];
      if (!where) continue;
      const ids = idsIn(contents[page]);
      const list = nameLinks(pieces(contents[page].slice(where.from, where.to)), page, ids);
      if (list.length <= MAX_PIECES) on.set(page, { ...where, ids, self: target(`/${page}`, '', ids), list });
    }
    // How each link usually looks: as on most pages other than the one it goes to.
    const looks = new Map();
    for (const [page, part] of on) {
      for (const p of part.list) {
        if (!p.link) continue;
        const key = keyOf(p, p.attrs, page, part.ids);
        const forms = looks.get(p.link) || looks.set(p.link, new Map()).get(p.link);
        const form = forms.get(key) || forms.set(key, { p, others: 0, n: 0 }).get(key);
        form.n += 1;
        if (p.to !== part.self) form.others += 1;
      }
    }
    const usual = new Map([...looks].map(([link, forms]) => [link, [...forms.values()].sort((a, b) => b.others - a.others || b.n - a.n || a.p.raw.length - b.p.raw.length)[0].p]));
    // How a page marks the link to itself, for a link that's new in the menu.
    const own = {};
    for (const [page, part] of on) {
      part.marks = new Map();
      for (const p of part.list) {
        const d = p.link && difference(usual.get(p.link), p);
        if (d) {
          part.marks.set(p.link, d);
          if (p.to === part.self) own[markPlace(p)] ||= d;
        }
      }
      part.keys = keysOf(part.list, page, part);
    }
    return { on, own };
  }
  function keysOf(list, page, { marks, ids }) {
    return list.map((p) => keyOf(p, p.link && marks.has(p.link) ? applyDifference(p.attrs, marks.get(p.link), true) : p.attrs, page, ids));
  }

  const LABELS = { header: 'header', menu: 'menu', side: 'side menu', footer: 'footer' };

  /**
   * The parts that at least two pages share. Each one: the page whose copy is the most typical (`sample`; the page in
   * the preview wins a tie), the pages that get a change, those whose own version is too different, and those without it.
   */
  function find(contents, { current = 'index.html', among = null } = {}) {
    const texts = among ? Object.fromEntries(among.filter((p) => p in contents).map((p) => [p, contents[p]])) : contents;
    const all = Object.keys(texts).filter(isPage);
    const out = {};
    if (all.length < 2) return out;
    const places = {}; // each page is read once
    for (const kind of Object.keys(LABELS)) {
      const { on } = readPart(kind, texts, places);
      if (on.size < 2) continue;
      const names = [...on.keys()];
      // Compared by what's in them; identical copies (most pages) are compared once.
      const groups = new Map();
      for (const n of names) {
        const k = on.get(n).keys.join('\n');
        groups.set(k, [...(groups.get(k) || []), n]);
      }
      const reps = [...groups.values()].sort((a, b) => b.length - a.length);
      let best = null;
      for (const g of reps.filter((r, i) => i < 8 || r.includes(current))) {
        const like = reps.map((o) => (o === g ? 1 : alike(on.get(g[0]).keys, on.get(o[0]).keys)));
        const pages = reps.filter((_, i) => like[i] >= ALIKE).flat();
        const score = like.reduce((n, v, i) => n + v * reps[i].length, 0);
        const sample = g.includes(current) ? current : g[0];
        if (!best || pages.length > best.pages.length || (pages.length === best.pages.length && (score > best.score + 1e-9 || (score > best.score - 1e-9 && sample === current)))) best = { sample, pages, score };
      }
      if (best.pages.length < 2) continue;
      const { from, to, name } = on.get(best.sample);
      out[kind] = {
        kind, label: LABELS[kind], name, sample: best.sample, from, to, html: texts[best.sample].slice(from, to),
        pages: all.filter((p) => best.pages.includes(p)),
        different: all.filter((p) => on.has(p) && !best.pages.includes(p)),
        without: all.filter((p) => !on.has(p)),
        links: on.get(best.sample).list.filter((p) => p.link && !p.link.includes('>')).length
      };
    }
    return out;
  }

  // ---- Which part a message is about ----

  const PIECE_OF_IT = /^\s*(?:links?|items?|entry|entries|tabs?|buttons?|text|columns?)\b/i; // but "add a menu item" is
  const NEW_ONE = /\b(?:an?|another|new)\s+(?:[\w-]+\s+){0,2}$/i; // "add a short footer" isn't about the one that's there
  const NEXT_TO_IT = /\b(?:below|under|underneath|beneath|after|above|before|behind|between|next to|beside)\s+(?:(?:the|my|our)\s+)?(?:(?:header|menu|footer)\s+and\s+(?:the\s+)?)?$/i;
  const FOOD = /\b(?:lunch|dinner|breakfast|brunch|food|drinks?|wine|dessert|tasting|seasonal|sample|kids'?|children['’]s|drop-?down|context)\s+$/i;
  const WORDS = [
    ['side', /\bside\s?-?(?:bar|menu|nav(?:igation)?)\b/gi],
    ['menu', /\b(?:(?:nav(?:igation)?|menu)\s?-?bar|nav(?:igation)?(?:\s+menu)?|menu(?!s?\s+page))\b/gi],
    ['header', /\b(?:header|masthead|top\s?bar)\b(?!\s+(?:row|cell|image|photo|picture|font))/gi],
    ['footer', /\bfooter\b/gi]
  ];

  /** The shared parts a message is about, smallest first: `[]` when it's about something else. */
  function named(message, parts, contents = {}) {
    const found = [];
    // On a restaurant's site "the menu" is as likely the dishes: there it takes a clearer word.
    const dishes = Object.keys(contents).some((p) => /(?:^|\/)menus?(?:\.html?|\/)/i.test(p));
    for (const [kind, re] of WORDS) {
      for (const m of message.matchAll(re)) {
        const before = message.slice(0, m.index);
        const after = message.slice(m.index + m[0].length);
        if ((NEW_ONE.test(before) && !PIECE_OF_IT.test(after)) || NEXT_TO_IT.test(before) || /\b(?:side|table|column|card|section|email)\s+$/i.test(before)) continue;
        if (/\b(?:copy|take|use|reuse|borrow|bring)\b[^.;!?]*$/i.test(before) && /^\s+(?:from|of)\b/i.test(after)) continue;
        if (kind === 'menu' && (FOOD.test(before) || (dishes && /^menu$/i.test(m[0]) && !/\b(?:links?|tabs?|pages?|navigation)\b/i.test(message)))) continue;
        found.push(kind);
        break;
      }
    }
    if (found.includes('menu') && found.includes('footer') && /\b(?:menu|navigation|links?)\s+(?:in|of|from|at)\s+(?:the\s+)?footer\b/i.test(message)) found.splice(found.indexOf('menu'), 1);
    if (found.includes('menu') && found.includes('header')) found.splice(found.indexOf('header'), 1);
    const instead = { header: parts.menu, menu: parts.header?.links > 1 ? parts.header : null, side: parts.menu };
    return [...new Set(found.map((k) => parts[k] || instead[k]).filter(Boolean))];
  }

  // ---- The AI's answer ----

  /** Long things the AI needn't read or repeat (scripts, drawings, embedded images) become short stand-ins. */
  function hold(html, { drawings = true } = {}) {
    const kept = [];
    const keep = (what) => kept.push(what) - 1;
    let out = '';
    let at = 0;
    for (const el of parse(html).elements) {
      if (el.from < at || !el.closed) continue;
      const long = el.to - el.from > 300;
      if ((el.name === 'script' && el.to - el.openTo > '</script>'.length) || (el.name === 'svg' && long && drawings)) {
        out += `${html.slice(at, el.from)}<${el.name} data-keep="${keep(html.slice(el.from, el.to))}"></${el.name}>`;
        at = el.to;
      }
    }
    out += html.slice(at);
    out = out.replace(/data:[a-z]+\/[^"')\s]{200,}/gi, (m) => `data:keep-${keep(m)}`);
    return { html: out, kept };
  }
  // What a message asks for. Wider than it needs to be would let a loss through, so anything unclear counts as not asked.
  const REMOVES = /\b(?:remove|delete|drop|hide|lose|cut|replace|swap|switch|without|instead|merge|combine|get rid|take\b[^.;!?]*\b(?:out|off|away|down))\b/i;
  const REPOINTS = /\b(?:change|point|repoint|link|redirect|update|set|send|go|goes|lead|leads)\b[^;!?]*\b(?:to|at)\b/i;
  const ABOUT_IMAGES = /\b(?:logo|icon|svg|drawing|symbol|image|picture|photo)s?\b/i;
  const ABOUT_SCRIPTS = /\b(?:java\s?script|scripts?|js|onclick)\b/i;
  const CHANGES = /\b(?:add|put|change|update|copy|duplicate|repeat|insert|use)\b/i;

  /** Puts the long things back: `{ html }`, or `{ problem }` when one is gone, doubled or made up and nobody asked for that. */
  function restore(html, kept, message = '') {
    const times = kept.map(() => 0);
    const back = (whole, n) => {
      if (!(n in kept)) return whole;
      times[n] += 1;
      return kept[n];
    };
    const out = html.replace(/<(script|svg)\b[^>]*\bdata-keep=["']?(\d+)["']?[^>]*>\s*<\/\1>/gi, (m, _, n) => back(m, n)).replace(/data:keep-(\d+)/g, back);
    if (/<[^>]*\bdata-keep=/i.test(out) || /data:keep-/i.test(out)) return { problem: 'a script or image in it was replaced by something that does not exist' };
    for (const [n, what] of kept.entries()) {
      if (times[n] === 1) continue;
      const script = /^<script/i.test(what);
      const asked = script ? ABOUT_SCRIPTS.test(message) : ABOUT_IMAGES.test(message) && (times[n] ? CHANGES : REMOVES).test(message);
      if (!asked) return { problem: `${script ? 'a script' : 'an image'} in it is ${times[n] ? 'there twice' : 'missing'}` };
    }
    return { html: out };
  }

  /** In `a` but not in `b`, counting how often. */
  function minus(a, b) {
    const rest = [...b];
    return a.filter((x) => {
      const at = rest.indexOf(x);
      if (at >= 0) rest.splice(at, 1);
      return at < 0;
    });
  }
  /** The code in a part: its <script> elements, what runs from an attribute (onclick), javascript: links, and other pages or programs in it. */
  const EMBEDS = ['iframe', 'object', 'embed'];
  function scriptsIn(html) {
    const { elements } = parse(html);
    return {
      blocks: elements.filter((el) => el.name === 'script').map((el) => squash(html.slice(el.from, el.to))),
      handlers: elements.flatMap((el) => el.attrs.filter((a) => /^on/i.test(a.name)).map((a) => `${a.name} on <${el.name}>\n${a.value}`)),
      embeds: elements.filter((el) => EMBEDS.includes(el.name)).map((el) => `<${el.name}>\n${squash(html.slice(el.from, el.openTo))}`),
      jsLinks: elements.flatMap((el) => el.attrs.filter((a) => /^[\s\x00-\x1f]*j\s*a\s*v\s*a\s*s\s*c\s*r\s*i\s*p\s*t\s*:/i.test(a.value || '')).map((a) => `${el.name} ${a.name}=${a.value}`))
    };
  }

  /**
   * The AI's answer to a message about `base`, ready for the pages: `{ html }`, or `{ problem }` when it isn't sound, or
   * when a script or a held-back image isn't as it was and the message doesn't ask for that. `kept` is from `hold`.
   */
  function accept(base, kept, answer, message = '') {
    const back = restore(answer, kept, message);
    if (back.problem) return back;
    const out = check(base, back.html);
    if (out.problem || ABOUT_SCRIPTS.test(message)) return out;
    const [was, now] = [scriptsIn(base), scriptsIn(out.html)];
    if (minus(was.blocks, now.blocks).length) return { problem: 'a script in it is missing or changed' };
    if (minus(now.blocks, was.blocks).length || minus(now.jsLinks, was.jsLinks).length) return { problem: 'it has a script that was not there and you did not ask for' };
    return out;
  }

  const textOf = (html) => squash(html.replace(/<!--[\s\S]*?-->|<[^>]*>/g, ' '));
  /** Does a message name this, by its text or by the file it goes to? */
  function names(message, label, href = '') {
    const file = href.replace(/[?#].*$/, '').split('/').filter(Boolean).pop()?.replace(/\.html?$/i, '');
    return [label, file].some((w) => w && w.length > 1 && new RegExp(`(?:^|[^\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|[^\\p{L}\\p{N}])`, 'iu').test(message));
  }
  /**
   * What has to be shown before it's saved. `lost`: what a change to a part takes away, or does to its scripts, as far as the
   * message doesn't ask for it (`the link "Contact"`, `an image`). `added`: what can run or load something else, always.
   */
  function unasked(base, code, message = '') {
    const read = (html) => {
      const { elements } = parse(html);
      return {
        links: elements.filter((el) => attr(el, 'href') !== null && el.name !== 'link' && el.name !== 'use').map((el) => ({ key: target(attr(el, 'href'), 'index.html', new Set()), href: attr(el, 'href'), label: textOf(html.slice(el.openTo, el.to)) || attr(el, 'aria-label') || '' })),
        images: elements.filter((el) => ['img', 'svg', 'picture', 'video', 'cds-icon'].includes(el.name)).map((el) => ({ key: el.name === 'img' ? `img ${attr(el, 'src')}` : squash(html.slice(el.from, el.to)), label: attr(el, 'alt') || '' })),
        ...scriptsIn(html)
      };
    };
    const [was, now] = [read(base), read(code)];
    const out = [];
    for (const key of new Set(minus(was.links.map((l) => l.key), now.links.map((l) => l.key)))) {
      const left = now.links.filter((l) => l.key === key);
      for (const l of was.links.filter((x) => x.key === key && !left.some((y) => y.label === x.label))) {
        const asked = names(message, l.label, l.href) && (REMOVES.test(message) || (REPOINTS.test(message) && now.links.some((x) => x.label === l.label)));
        if (!asked) out.push(`the link ${l.label ? `"${l.label.slice(0, 60)}"` : `to ${l.href.slice(0, 80)}`}`);
      }
    }
    if (!(ABOUT_IMAGES.test(message) && REMOVES.test(message))) {
      const gone = minus(was.images.map((i) => i.key), now.images.map((i) => i.key));
      for (const key of gone) {
        const { label } = was.images.find((i) => i.key === key);
        out.push(label ? `the image "${label.slice(0, 60)}"` : 'an image');
      }
    }
    const differs = (k) => minus(was[k], now[k]).length || minus(now[k], was[k]).length;
    if (differs('blocks') || differs('jsLinks') || minus(was.handlers, now.handlers).length) out.push('a script');
    const added = ['embeds', 'handlers'].flatMap((k) => minus(now[k], was[k]).map((x) => x.split('\n')[0]));
    return { lost: [...new Set(out)], added: [...new Set(added)] };
  }

  /** The AI's version of a part, if it's still one whole element of the same kind: `{ html }`, or `{ problem }`. */
  function check(base, answer) {
    const { elements, wrong } = parse(answer);
    const was = parse(base);
    const root = elements[0];
    const name = was.elements[0]?.name;
    if (!root || root.name !== name || !root.closed) return { problem: `it isn't one complete <${name}> element` };
    const html = answer.slice(root.from, root.to);
    const around = (answer.slice(0, root.from) + answer.slice(root.to)).replace(/<!--[\s\S]*?-->/g, '');
    if (around.trim()) return { problem: `there's something outside the <${name}> element` };
    if (wrong && !was.wrong) return { problem: "a tag isn't closed, or closes nothing" };
    const odd = elements.find((el) => ['html', 'head', 'body', 'main'].includes(el.name) && !was.elements.some((w) => w.name === el.name));
    if (odd) return { problem: `it has a <${odd.name}> inside` };
    const shortcuts = html.match(/<!--\s*(?:\.{3}|…|(?:the\s+)?(?:rest|remaining|existing|other|same|unchanged|more)\b)[\s\S]*?-->/gi) || [];
    if (shortcuts.some((c) => !base.includes(c))) return { problem: 'it leaves things out' };
    return { html };
  }

  // ---- Copying the change into the pages ----

  function write(p, attrs) {
    const list = attrs.map((a) => ` ${a.name}${a.value === null ? '' : `=${a.quote}${a.value}${a.quote}`}`).join('');
    return `${/^<[^\s/>]+/.exec(p.raw)[0]}${list}${p.selfClosing ? ' /' : ''}>`;
  }

  /**
   * Puts a changed part into every page in `contents` that has it. Only what the AI changed is touched: whatever a page
   * does its own way (the current menu item, how deep its links are, an extra line) stays. `sample` is the page the AI's
   * copy came from, `base` that copy as it was sent and `code` the answer.
   * Gives `files` (path → new text), `done` (pages that had the change already) and `left` (`{ path, why }`).
   */
  function apply({ kind, sample, base, code }, contents) {
    const { on, own } = readPart(kind, contents);
    const out = { files: {}, done: [], left: [] };
    const there = on.get(sample);
    const self = target(`/${sample}`, '', new Set());
    const ids = idsIn(contents[sample] || '');
    const marks = there?.marks || new Map();
    const read = (html) => nameLinks(pieces(html), sample, ids);
    const was = read(base);
    const now = read(code);
    const wasKeys = keysOf(was, sample, { marks, ids });
    // The mark of the current page is each page's own business: the AI's copy of it is taken off, also where the AI put
    // it on another link, or on a new one.
    const before = new Map(was.filter((p) => p.link).map((p) => [p.link, marks.has(p.link) ? applyDifference(p.attrs, marks.get(p.link), true) : p.attrs]));
    const clean = now.map((p) => {
      if (!p.link) return p.attrs;
      const mark = marks.get(p.link) || (p.to === self && !before.has(p.link) ? own[markPlace(p)] : null);
      const attrs = mark ? applyDifference(p.attrs, mark, true) : p.attrs;
      return before.has(p.link) && isMarked(before.get(p.link), own[markPlace(p)]) ? attrs : unmark(attrs, own[markPlace(p)]);
    });
    const nowKeys = now.map((p, i) => keyOf(p, clean[i], sample, ids));

    // What the AI changed, as "these pieces became those".
    const kept = match(wasKeys, nowKeys);
    const edits = [];
    for (let i = 0, from = 0, j = 0; i <= was.length; i += 1) {
      if (i < was.length && kept[i] < 0) continue;
      const end = i < was.length ? kept[i] : now.length;
      if (i > from || end > j) edits.push({ from, to: i, add: [j, end] });
      from = i + 1;
      j = end + 1;
    }

    const wasLinks = new Set(was.filter((p) => p.link).map((p) => p.to));
    // Only a page that marks nothing yet gets a mark on a new link to itself.
    const marksOne = new Map([...on].map(([page, part]) => [page, part.list.some((p) => p.link && isMarked(p.attrs, own[markPlace(p)]))]));
    for (const page of Object.keys(contents).filter(isPage)) {
      const part = on.get(page);
      if (!part) {
        out.left.push({ path: page, why: 'without' });
        continue;
      }
      if (alike(wasKeys, part.keys) < ALIKE) {
        out.left.push({ path: page, why: 'different' });
        continue;
      }
      const text = contents[page];
      const places = match(wasKeys, part.keys);
      const links = new Set(part.list.filter((p) => p.link).map((p) => p.to));
      const drop = new Set();
      const insert = new Map();
      let clash = false;
      let already = 0;
      for (const { from, to, add } of edits) {
        const before = from > 0 ? places[from - 1] : -1;
        const after = to < was.length ? places[to] : part.list.length;
        const added = nowKeys.slice(...add);
        if (before >= 0 && after >= 0 && part.keys.slice(before + 1, after).join('\n') === added.join('\n')) {
          already += 1;
          continue;
        }
        const fresh = now.slice(...add).filter((p) => p.link && !wasLinks.has(p.to));
        if (to === from && fresh.length && fresh.every((p) => links.has(p.to))) {
          already += 1; // this page's menu had the new link before
          continue;
        }
        const gone = places.slice(from, to);
        if (gone.some((p, i) => p < 0 || (i && p !== gone[i - 1] + 1))) {
          clash = true; // this page has something of its own right where the change is
          break;
        }
        gone.forEach((p) => drop.add(p));
        const place = gone.length ? gone[0] : before >= 0 ? before + 1 : after;
        if (place < 0) {
          clash = true;
          break;
        }
        insert.set(place, [...(insert.get(place) || []), ...now.slice(...add).map((p, i) => render(p, clean[add[0] + i], page, part))]);
      }
      const lines = /\r\n/.test(text) ? (s) => s.replace(/\r?\n/g, '\r\n') : (s) => s;
      let merged = '';
      for (let i = 0; i <= part.list.length; i += 1) {
        for (const s of insert.get(i) || []) merged += lines(s);
        if (i < part.list.length && !drop.has(i)) merged += part.list[i].space + part.list[i].raw;
      }
      if (clash || check(text.slice(part.from, part.to), merged).problem) out.left.push({ path: page, why: 'different' });
      else if (drop.size || insert.size) out.files[page] = text.slice(0, part.from) + merged + text.slice(part.to);
      else if (already) out.done.push(page);
    }
    return out;

    /** A piece from the AI's copy, written for this page: links from its folder, and marked if it's the link to the page itself. */
    function render(p, attrs, page, part) {
      if (p.type !== 'start') return p.space + p.raw;
      const here = p.link && part.list.find((x) => x.link === p.link);
      let list = attrs.map((a) => {
        if (a.name === 'href' && here) return here.attrs.find((x) => x.name === 'href') || a; // as this page writes it
        // "#contact" is on the sample page, not here.
        if (a.name === 'href' && a.value?.length > 1 && a.value.startsWith('#') && page !== sample && ids.has(a.value.slice(1)) && !part.ids.has(a.value.slice(1))) {
          return { ...a, value: (rebase(sample.split('/').pop(), sample, page)) + a.value };
        }
        return { ...a, value: rebaseAttr(a, sample, page) };
      });
      const mark = p.link && (part.marks.get(p.link) || (p.to === part.self && !here && !marksOne.get(page) && own[markPlace(p)]));
      if (mark) list = applyDifference(list, mark);
      const same = list.length === p.attrs.length && list.every((a, i) => a.name === p.attrs[i].name && a.value === p.attrs[i].value);
      return p.space + (same ? p.raw : write(p, list));
    }
  }

  /**
   * The errors a check found in pages that were about to get a changed part: `own`, those that changing the part again
   * can't help with, each with its line in the page as it is now. `pages`: `{ path, before, after }`.
   */
  function ownErrors({ kind, sample }, pages, violations) {
    const lines = (s) => s.split('\n').length - 1;
    const read = violations.filter((v) => v.severity === 'error').map((v) => {
      const page = pages.find((p) => p.path === v.path);
      const [now, was] = page ? [locate(page.after)[kind], locate(page.before)[kind]] : [];
      if (!now || !was || !(v.line > 0)) return { v, inside: !page };
      const [first, last] = [lines(page.after.slice(0, now.from)) + 1, lines(page.after.slice(0, now.to)) + 1];
      const inside = v.line >= first && v.line <= last;
      return { v, inside, line: v.line > last ? v.line - lines(page.after.slice(now.from, now.to)) + lines(page.before.slice(was.from, was.to)) : v.line };
    });
    const shared = new Set(read.filter((r) => r.inside && (!r.v.path || r.v.path === sample)).map((r) => `${r.v.rule} ${r.v.message}`));
    return read.filter((r) => !(r.inside && (!r.v.path || r.v.path === sample || shared.has(`${r.v.rule} ${r.v.message}`))))
      .map(({ v, inside, line }) => ({ path: v.path, line: line ?? v.line, message: v.message, inside }));
  }

  // ---- One stylesheet ----

  const SHEET = 'styles.css';
  /** A page's only <style> block, when it can live in a file just as well. */
  function styleBlock(html) {
    const blocks = parse(html).elements.filter((el) => el.name === 'style');
    const [el] = blocks;
    if (blocks.length !== 1 || !el.closed || inside(el, (p) => p.name === 'body' || p.name === 'svg') || el.attrs.some((a) => a.name !== 'type')) return null;
    const css = html.slice(el.openTo, html.lastIndexOf('<', el.to - 1));
    return css.trim() ? { from: el.from, to: el.to, css } : null;
  }
  /** CSS without the indentation it had inside the page. */
  function outdent(css) {
    const lines = css.replace(/\r\n?/g, '\n').replace(/^\s*\n|\s+$/g, '').split('\n');
    const by = Math.min(...lines.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length));
    return `${lines.map((l) => l.slice(by)).join('\n')}\n`;
  }
  /**
   * Moves the one <style> block these pages all have, word for word the same, into styles.css and links it.
   * Null when they don't, when styles.css exists, or when the block's own links would break. Gives path → new text.
   */
  function moveStyles(contents, pages = Object.keys(contents).filter(isPage)) {
    const blocks = pages.map((p) => styleBlock(contents[p] || ''));
    if (!pages.length || SHEET in contents || blocks.some((b) => !b || squash(b.css) !== squash(blocks[0].css))) return null;
    if (/url\(|@import/i.test(blocks[0].css) && pages.some((p) => folder(p))) return null;
    const files = { [SHEET]: outdent(blocks[0].css) };
    pages.forEach((p, i) => {
      files[p] = `${contents[p].slice(0, blocks[i].from)}<link rel="stylesheet" href="${rebase(SHEET, 'index.html', p)}">${contents[p].slice(blocks[i].to)}`;
    });
    return files;
  }

  return { find, named, hold, restore, check, accept, unasked, apply, ownErrors, moveStyles, locate, LABELS, SHEET };
});
