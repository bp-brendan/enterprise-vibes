// A tiny DOM for component tests (test-only, zero dependencies): enough of Element, events, classList, dataset,
// focus and simple selectors for public/components.js. Not a browser: no layout, no CSS.

class ClassList {
  constructor(node) { this.node = node; }
  get list() { return (this.node.getAttribute('class') || '').split(/\s+/).filter(Boolean); }
  set(list) { this.node.setAttribute('class', [...new Set(list)].join(' ')); }
  add(...c) { this.set([...this.list, ...c]); }
  remove(...c) { this.set(this.list.filter((x) => !c.includes(x))); }
  contains(c) { return this.list.includes(c); }
  toggle(c, force) {
    const on = force === undefined ? !this.contains(c) : Boolean(force);
    if (on) this.add(c); else this.remove(c);
    return on;
  }
}

class Node {
  constructor(doc) {
    this.ownerDocument = doc;
    this.parentNode = null;
    this.childNodes = [];
  }
  get isConnected() {
    let n = this;
    while (n.parentNode) n = n.parentNode;
    return n === this.ownerDocument.documentElement;
  }
  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.childNodes.push(child);
    this.ownerDocument._mutated(this);
    return child;
  }
  removeChild(child) {
    this.childNodes = this.childNodes.filter((c) => c !== child);
    child.parentNode = null;
    return child;
  }
  append(...nodes) { for (const n of nodes) this.appendChild(typeof n === 'string' ? this.ownerDocument.createTextNode(n) : n); }
  replaceChildren(...nodes) {
    for (const c of [...this.childNodes]) this.removeChild(c);
    this.append(...nodes);
  }
  get textContent() { return this.childNodes.map((c) => c.textContent).join(''); }
  set textContent(v) {
    for (const c of [...this.childNodes]) this.removeChild(c);
    if (v !== '' && v !== null && v !== undefined) this.appendChild(this.ownerDocument.createTextNode(String(v)));
  }
  contains(n) {
    for (let x = n; x; x = x.parentNode) if (x === this) return true;
    return false;
  }
}

class Text extends Node {
  constructor(doc, text) { super(doc); this.data = text; this.nodeType = 3; }
  get textContent() { return this.data; }
  set textContent(v) { this.data = String(v); }
}

const BOOL_ATTRS = ['hidden', 'disabled', 'checked'];

class Element extends Node {
  constructor(doc, tag) {
    super(doc);
    this.tagName = tag.toUpperCase();
    this.nodeType = 1;
    this.attributes = new Map();
    this.listeners = new Map();
    this.classList = new ClassList(this);
    this.style = { setProperty: (k, v) => { this.style[k] = v; } };
    this.scrollTop = 0;
    this.scrollLeft = 0;
    this.scrollHeight = 0;
    this.clientHeight = 0;
    this.scrollWidth = 0;
    this.clientWidth = 0;
    this.offsetWidth = 0;
    const node = this;
    this.dataset = new Proxy({}, {
      get: (_, k) => node.getAttribute(`data-${String(k).replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`) ?? undefined,
      set: (_, k, v) => { node.setAttribute(`data-${String(k).replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`, v); return true; },
      deleteProperty: (_, k) => { node.removeAttribute(`data-${String(k).replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`); return true; }
    });
    for (const a of BOOL_ATTRS) {
      Object.defineProperty(this, a, {
        get: () => this.attributes.has(a),
        set: (v) => (v ? this.setAttribute(a, '') : this.removeAttribute(a))
      });
    }
  }
  get children() { return this.childNodes.filter((c) => c.nodeType === 1); }
  get firstElementChild() { return this.children[0] || null; }
  get offsetParent() { return this.hidden ? null : this.parentNode; }
  get className() { return this.getAttribute('class') || ''; }
  set className(v) { this.setAttribute('class', v); }
  get id() { return this.getAttribute('id') || ''; }
  set id(v) { this.setAttribute('id', v); }
  get tabIndex() { return Number(this.getAttribute('tabindex') ?? (this.tagName === 'BUTTON' ? 0 : -1)); }
  set tabIndex(v) { this.setAttribute('tabindex', String(v)); }
  get type() { return this.getAttribute('type') || ''; }
  setAttribute(k, v) { this.attributes.set(k, String(v)); }
  getAttribute(k) { return this.attributes.has(k) ? this.attributes.get(k) : null; }
  hasAttribute(k) { return this.attributes.has(k); }
  removeAttribute(k) { this.attributes.delete(k); }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  dispatchEvent(ev) {
    ev.target ??= this;
    for (let n = this; n; n = n.parentNode) {
      ev.currentTarget = n;
      for (const fn of n.listeners?.get(ev.type) || []) fn(ev);
      if (!ev.bubbles || ev._stopped) break;
    }
    return !ev.defaultPrevented;
  }
  click() {
    if (this.disabled) return;
    this.dispatchEvent(new Event('click', { bubbles: true }));
  }
  focus() {
    const prev = this.ownerDocument.activeElement;
    if (prev && prev !== this) prev.dispatchEvent(new Event('blur'));
    this.ownerDocument.activeElement = this;
  }
  scrollIntoView() {}
  scrollTo({ top = 0 } = {}) { this.scrollTop = top; }
  closest(sel) {
    for (let n = this; n && n.nodeType === 1; n = n.parentNode) if (matches(n, sel)) return n;
    return null;
  }
  matches(sel) { return matches(this, sel); }
  querySelectorAll(sel) {
    const out = [];
    const walk = (n) => {
      for (const c of n.children) {
        if (matches(c, sel)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}

/** Simple selectors only: '*', tag, .class, #id, [attr], [attr="v"], :not([disabled]), comma lists. */
function matches(node, sel) {
  return sel.split(',').some((part) => {
    let p = part.trim();
    if (p === '*') return true;
    const notDisabled = p.includes(':not([disabled])');
    p = p.replace(/:not\(\[[^\]]+\]\)/g, '');
    if (notDisabled && node.disabled) return false;
    const tag = p.match(/^[a-z]+/i)?.[0];
    if (tag && node.tagName !== tag.toUpperCase()) return false;
    for (const [, c] of p.matchAll(/\.([\w-]+)/g)) if (!node.classList.contains(c)) return false;
    for (const [, id] of p.matchAll(/#([\w-]+)/g)) if (node.id !== id) return false;
    for (const [, k, v] of p.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)) {
      if (!node.hasAttribute(k)) return false;
      if (v !== undefined && node.getAttribute(k) !== v) return false;
    }
    return true;
  });
}

class Event {
  constructor(type, { bubbles = false } = {}) { this.type = type; this.bubbles = bubbles; this.defaultPrevented = false; }
  preventDefault() { this.defaultPrevented = true; }
  stopPropagation() { this._stopped = true; }
}
class KeyboardEvent extends Event {
  constructor(type, init = {}) { super(type, init); this.key = init.key; this.shiftKey = Boolean(init.shiftKey); }
}

export function installDom() {
  const doc = {
    activeElement: null,
    _observers: [],
    createElement: (tag) => new Element(doc, tag),
    createElementNS: (_ns, tag) => new Element(doc, tag),
    createTextNode: (t) => new Text(doc, t),
    contains: (n) => doc.documentElement.contains(n),
    getElementById: (id) => doc.documentElement.querySelector(`#${id}`),
    _mutated() {}
  };
  doc.documentElement = new Element(doc, 'html');
  doc.body = new Element(doc, 'body');
  doc.documentElement.appendChild(doc.body);
  globalThis.document = doc;
  globalThis.Event = Event;
  globalThis.KeyboardEvent = KeyboardEvent;
  globalThis.window = { addEventListener() {} };
  globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
  return doc;
}
