// Zero-dependency, forgiving HTML tokenizer + tree builder for design validation.
// It never throws: malformed markup is tokenized best-effort (unterminated tags/quotes run to EOF).
// Not a spec-complete HTML5 parser — just enough structure (elements, attributes, text, raw
// <script>/<style> content, line numbers) to check Carbon component usage.

export const VOID_ELEMENTS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr', 'param', 'keygen'
]);
const RAW_TEXT = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'noscript']);
// Elements whose start tag implicitly closes an open element of the same kind.
const SELF_NESTING_CLOSES = new Set(['p', 'li', 'option', 'tr', 'td', 'th', 'dt', 'dd', 'optgroup']);

function isNameStart(code) {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}
function isSpace(ch) {
  return ch === ' ' || ch === '\n' || ch === '\t' || ch === '\r' || ch === '\f';
}

/**
 * Tokenizes HTML into start/end/text/raw tokens with 1-based line numbers.
 * @returns {Array<object>}
 */
export function tokenize(input) {
  const html = String(input ?? '');
  const len = html.length;
  const tokens = [];
  let i = 0;
  let line = 1;
  let linePos = 0;
  const lineAt = (pos) => {
    // positions are requested in non-decreasing order
    for (let k = linePos; k < pos && k < len; k += 1) if (html.charCodeAt(k) === 10) line += 1;
    if (pos > linePos) linePos = pos;
    return line;
  };

  while (i < len) {
    const lt = html.indexOf('<', i);
    if (lt === -1) {
      tokens.push({ type: 'text', text: html.slice(i), line: lineAt(i) });
      break;
    }
    if (lt > i) tokens.push({ type: 'text', text: html.slice(i, lt), line: lineAt(i) });
    const next = html[lt + 1];

    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      lineAt(lt);
      i = end === -1 ? len : end + 3;
      continue;
    }
    if (next === '!' || next === '?') {
      const end = html.indexOf('>', lt + 2);
      lineAt(lt);
      i = end === -1 ? len : end + 1;
      continue;
    }
    if (next === '/' && isNameStart(html.charCodeAt(lt + 2))) {
      let j = lt + 2;
      while (j < len && !isSpace(html[j]) && html[j] !== '>' && html[j] !== '/') j += 1;
      const name = html.slice(lt + 2, j).toLowerCase();
      const end = html.indexOf('>', j);
      tokens.push({ type: 'end', name, line: lineAt(lt) });
      i = end === -1 ? len : end + 1;
      continue;
    }
    if (!isNameStart(html.charCodeAt(lt + 1))) {
      tokens.push({ type: 'text', text: '<', line: lineAt(lt) });
      i = lt + 1;
      continue;
    }

    // Start tag
    const tagLine = lineAt(lt);
    let j = lt + 1;
    while (j < len && !isSpace(html[j]) && html[j] !== '>' && html[j] !== '/') j += 1;
    const name = html.slice(lt + 1, j).toLowerCase();
    const attrs = [];
    let selfClosing = false;
    while (j < len) {
      while (j < len && isSpace(html[j])) j += 1;
      if (j >= len) break;
      if (html[j] === '>') {
        j += 1;
        break;
      }
      if (html[j] === '/') {
        if (html[j + 1] === '>') {
          selfClosing = true;
          j += 2;
          break;
        }
        j += 1;
        continue;
      }
      const attrStart = j;
      while (j < len && !isSpace(html[j]) && html[j] !== '>' && html[j] !== '=' && !(html[j] === '/' && html[j + 1] === '>')) j += 1;
      if (j === attrStart) {
        j += 1; // stray character (e.g. a lone '='): skip it
        continue;
      }
      const attrName = html.slice(attrStart, j).toLowerCase();
      let k = j;
      while (k < len && isSpace(html[k])) k += 1;
      let value = '';
      let hasValue = false;
      if (html[k] === '=') {
        hasValue = true;
        k += 1;
        while (k < len && isSpace(html[k])) k += 1;
        const q = html[k];
        if (q === '"' || q === "'") {
          const close = html.indexOf(q, k + 1);
          value = html.slice(k + 1, close === -1 ? len : close);
          j = close === -1 ? len : close + 1;
        } else {
          let e = k;
          while (e < len && !isSpace(html[e]) && html[e] !== '>') e += 1;
          value = html.slice(k, e);
          j = e;
        }
      }
      attrs.push({ name: attrName, value: decodeEntities(value), hasValue, line: tagLine });
    }
    tokens.push({ type: 'start', name, attrs, selfClosing, line: tagLine });
    i = j;

    if (RAW_TEXT.has(name) && !selfClosing) {
      const re = new RegExp(`</${name}[\\s>/]`, 'ig');
      re.lastIndex = i;
      const m = re.exec(html);
      const end = m ? m.index : len;
      tokens.push({ type: 'raw', parent: name, text: html.slice(i, end), line: lineAt(i) });
      i = end;
    }
  }
  return tokens;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export function decodeEntities(str) {
  if (!str || str.indexOf('&') === -1) return str;
  return str.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? Number.parseInt(e.slice(2), 16) : Number.parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/**
 * Builds a forgiving element tree. Nodes: { name, attrs: Map, attrList, line, parent, children: (node|string)[], raw?, selfClosing, closed }
 * Returns { root, elements (document order), unclosed: node[] }.
 */
export function parseHtml(input) {
  const tokens = tokenize(input);
  const root = { name: '#root', attrs: new Map(), attrList: [], line: 0, parent: null, children: [], closed: true };
  const elements = [];
  const stack = [root];
  const top = () => stack[stack.length - 1];

  for (const tok of tokens) {
    if (tok.type === 'text') {
      top().children.push(tok.text);
    } else if (tok.type === 'raw') {
      const t = top();
      t.raw = (t.raw || '') + tok.text;
      t.rawLine = tok.line;
      if (t.name === 'textarea' || t.name === 'title') t.children.push(tok.text);
    } else if (tok.type === 'start') {
      if (SELF_NESTING_CLOSES.has(tok.name) && top().name === tok.name) {
        top().closed = true; // implicit close is valid HTML for these elements
        stack.pop();
      }
      const attrs = new Map();
      for (const a of tok.attrs) if (!attrs.has(a.name)) attrs.set(a.name, a.value);
      const node = {
        name: tok.name,
        attrs,
        attrList: tok.attrs,
        line: tok.line,
        parent: top(),
        children: [],
        selfClosing: tok.selfClosing,
        closed: false
      };
      top().children.push(node);
      elements.push(node);
      const isCustom = tok.name.includes('-');
      if (VOID_ELEMENTS.has(tok.name) || (tok.selfClosing && !isCustom && tok.name !== 'script')) {
        node.closed = true;
      } else {
        stack.push(node);
      }
    } else if (tok.type === 'end') {
      for (let s = stack.length - 1; s > 0; s -= 1) {
        if (stack[s].name === tok.name) {
          stack[s].closed = true;
          for (let k = stack.length - 1; k > s; k -= 1) stack[k].implicitlyClosed = true;
          stack.length = s;
          break;
        }
      }
    }
  }
  for (const n of stack.slice(1)) n.implicitlyClosed = true;
  const unclosed = elements.filter((n) => n.implicitlyClosed);
  return { root, elements, unclosed };
}

/** Concatenated descendant text (whitespace-collapsed), excluding script/style. */
export function textContent(node, limit = 2000) {
  let out = '';
  const walk = (n) => {
    if (out.length > limit) return;
    for (const c of n.children) {
      if (typeof c === 'string') out += c;
      else if (c.name !== 'script' && c.name !== 'style' && c.name !== 'template') walk(c);
    }
  };
  walk(node);
  return decodeEntities(out).replace(/\s+/g, ' ').trim();
}

/** Depth-first descendants (elements only). */
export function* descendants(node) {
  for (const c of node.children) {
    if (typeof c !== 'string') {
      yield c;
      yield* descendants(c);
    }
  }
}
