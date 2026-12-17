// Workplane UI components: one function per repeated pattern, so the same control is never built two ways.
// Zero dependencies, no framework. Every function takes an options object and returns DOM nodes; text is always set
// with textContent (never innerHTML of data). Carbon-aligned: 44px touch targets come from the shared CSS classes,
// focus rings from :focus-visible. DESIGN.md → Components lists each one with usage; test/components.test.js
// checks them and keeps hand-rolled copies out of app.js.

/** Build an element: `class`, `text`, `on<Event>` handlers and attributes; false/null/undefined attributes are skipped. */
export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else node.setAttribute(k, String(v));
  }
  for (const child of Array.isArray(children) ? children : [children]) {
    if (child === null || child === undefined || child === false) continue;
    if (typeof child === 'object' && typeof child.nodeType !== 'number') throw new TypeError(`el(${tag}): child is not a Node (pass .element?)`);
    node.appendChild(typeof child === 'string' || typeof child === 'number' ? document.createTextNode(String(child)) : child);
  }
  return node;
}

let seq = 0;
const nextId = (prefix) => `${prefix}-${++seq}`;

/**
 * StableWidth: a text button whose label changes ("Show more" / "Show less", "Delete" / "Click again to delete") is
 * always as wide as its longest label, so nothing beside it moves. The longest label sits in a hidden ::after line
 * (CSS .tc-stable-width; visibility: hidden keeps it out of the accessible name). Returns the node.
 */
export function stableWidth(node, labels = []) {
  const longest = labels.filter(Boolean).map(String).sort((a, b) => b.length - a.length)[0] || '';
  node.classList.add('tc-stable-width');
  node.setAttribute('data-stable', longest);
  return node;
}

/**
 * Disclosure: an expandable bar. The whole bar is one button (aria-expanded + aria-controls, 44px tall) that shows
 * or hides the body, so it works by touch, mouse and keyboard anywhere on the bar. `caret` adds the shared ▾.
 * Returns the wrapper; `wrap.setOpen(bool)` opens or closes it from code. `onToggle(open, body)` runs on each change.
 */
/** True when motion should be instant: the system "reduce motion" setting (prefers-reduced-motion). */
export function motionReduced() {
  return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

/**
 * Reveal or hide a node smoothly: height and opacity over 180ms with Carbon productive easing. Content above never
 * moves. Instant under reduced motion. Hiding sets `hidden` when the animation ends.
 */
export function reveal(node, show, { duration = 180 } = {}) {
  if (!node) return;
  // Reversed halfway, it turns around from where it is instead of jumping to fully open or closed.
  const running = (node.getAnimations?.() || []).length > 0 && !node.hidden;
  const from = running ? { height: `${node.getBoundingClientRect().height}px`, opacity: getComputedStyle(node).opacity } : null;
  node.getAnimations?.().forEach((a) => a.cancel());
  if (motionReduced() || !node.animate) { node.hidden = !show; return; }
  node.hidden = false;
  const closed = { height: '0px', opacity: 0 };
  const open = { height: `${node.scrollHeight}px`, opacity: 1 };
  const frames = [from || (show ? closed : open), show ? open : closed].map((f) => ({ ...f, overflow: 'hidden' }));
  // Held at the last frame until it is hidden, or a closing panel would flash open for a moment.
  const anim = node.animate(frames, { duration, easing: 'cubic-bezier(0.2, 0, 0.38, 0.9)', fill: 'forwards' });
  anim.onfinish = () => { node.hidden = !show; anim.cancel(); };
}

export function disclosure({ className = '', headClass = '', bodyClass = '', head = [], body = [], open = false, id = '', caret = true, onToggle = null } = {}) {
  const bodyId = nextId('tc-disclosure');
  const btn = el('button', { type: 'button', class: `tc-disclosure-btn${caret ? ' has-caret' : ''}${headClass ? ` ${headClass}` : ''}`, 'aria-expanded': String(open), 'aria-controls': bodyId }, head);
  // Every disclosure body uses the helper text size (tc-disclosure-body), so explainers match across drawers.
  const bodyEl = el('div', { class: `tc-disclosure-body${bodyClass ? ` ${bodyClass}` : ''}`, id: bodyId, hidden: !open }, body);
  const wrap = el('div', { class: `tc-disclosure${className ? ` ${className}` : ''}${open ? ' is-open' : ''}`, ...(id ? { id } : {}) }, [btn, bodyEl]);
  wrap.setOpen = (next) => {
    wrap.classList.toggle('is-open', next);
    btn.setAttribute('aria-expanded', String(next));
    reveal(bodyEl, next);
    if (onToggle) onToggle(next, bodyEl);
  };
  btn.addEventListener('click', () => wrap.setOpen(btn.getAttribute('aria-expanded') !== 'true'));
  return wrap;
}

/**
 * CollapsibleSection: the one way to build a titled settings section (Customize and every settings panel).
 * A full-width bar with title, optional subtitle and caret; starts collapsed unless `open`. Built on disclosure().
 */
export function collapsibleSection({ title, subtitle = '', children = [], open = false, id = '', onToggle = null } = {}) {
  return disclosure({
    className: 'tc-settings-accordion',
    headClass: 'tc-settings-accordion-head',
    bodyClass: 'tc-settings-accordion-body',
    caret: false,
    open,
    id,
    onToggle,
    head: [
      el('span', { class: 'tc-settings-accordion-meta' }, [
        el('span', { class: 'tc-settings-accordion-title', text: title }),
        subtitle ? el('span', { class: 'tc-muted-sm', text: subtitle }) : null
      ]),
      el('span', { class: 'tc-settings-accordion-caret', 'aria-hidden': 'true' })
    ],
    body: children
  });
}

/**
 * ToggleButton: a small button that shows or hides something else ("Edit settings" / "Show summary", "Show full
 * prompt", "Rollback…"). Keeps aria-expanded (and aria-controls when given) and its label in step.
 * `labels` = [closedText, openText]. Returns the button; `btn.setExpanded(bool)` changes it from code.
 * `onToggle(open)` runs after each click. `icon` (a node) makes it icon-only, named by `labels`.
 */
export function toggleButton({ labels = ['Show', 'Hide'], expanded = false, controls = '', className = 'tc-btn-subtle tc-btn-sm', disabled = false, onToggle = null, icon = null } = {}) {
  const [closedText, openText] = labels;
  const base = el('button', { type: 'button', class: className, disabled, ...(controls ? { 'aria-controls': controls } : {}) });
  // `icon` (a node, e.g. a Carbon glyph span): an icon-only button; the labels become its accessible name instead of its text.
  if (icon) base.appendChild(icon);
  const btn = icon ? base : stableWidth(base, labels);
  btn.setExpanded = (open) => {
    btn.setAttribute('aria-expanded', String(Boolean(open)));
    if (icon) btn.setAttribute('aria-label', open ? openText : closedText);
    else btn.textContent = open ? openText : closedText;
  };
  btn.setExpanded(expanded);
  btn.addEventListener('click', () => {
    const open = btn.getAttribute('aria-expanded') !== 'true';
    btn.setExpanded(open);
    if (onToggle) onToggle(open);
  });
  return btn;
}

/**
 * Tabs: a tablist of buttons (role=tab, aria-selected, roving tabindex, Arrow/Home/End keys) in one of three looks:
 * 'tabs' (underlined, .tc-tab), 'subtabs' (pills, .tc-subtab) or 'switcher' (segmented, .tc-switch).
 * `items` = [{ key, label }]. `onChange(key)` runs when the selection changes (by click or keyboard).
 * Returns { element, select(key, { focus, silent }), setLabel(key, text), setItems(items), value }. `panel` (optional) gets role=tabpanel + aria-labelledby.
 */
const TAB_LOOKS = { tabs: ['tc-tabs', 'tc-tab'], subtabs: ['tc-subtabs', 'tc-subtab'], switcher: ['tc-content-switcher', 'tc-switch'] };
export function tabs({ items = [], value, onChange = null, label = '', variant = 'tabs', className = '', panel = null } = {}) {
  const [listClass, tabClass] = TAB_LOOKS[variant] || TAB_LOOKS.tabs;
  const prefix = nextId('tc-tab');
  const element = el('div', { class: `${listClass}${className ? ` ${className}` : ''}`, role: 'tablist', ...(label ? { 'aria-label': label } : {}) });
  let list = items;
  let current = value ?? items[0]?.key;
  let buttons = [];
  function paint() {
    for (const b of buttons) {
      const on = b.dataset.key === current;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
    }
    if (panel) {
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', `${prefix}-${current}`);
    }
  }
  function paintMark(b, mark, note) {
    if (mark) b.dataset.mark = mark;
    else delete b.dataset.mark;
    if (note) b.setAttribute('aria-description', note);
    else b.removeAttribute('aria-description');
  }
  function draw() {
    buttons = list.map(({ key, label: text }) => el('button', {
      type: 'button',
      role: 'tab',
      id: `${prefix}-${key}`,
      class: tabClass,
      'data-key': key,
      text,
      onClick: () => select(key)
    }));
    list.forEach((i, n) => i.mark && paintMark(buttons[n], i.mark, i.note));
    element.replaceChildren(...buttons);
    // One tab or none: no tab row at all (display: none, so it leaves no gap above the content).
    element.hidden = list.length < 2;
    paint();
  }
  function select(key, { focus = false, silent = false } = {}) {
    const changed = key !== current;
    current = key;
    paint();
    const btn = buttons.find((b) => b.dataset.key === key);
    if (focus) btn?.focus();
    // Keep the active tab in view when the row scrolls sideways (keyboard arrows, deep links).
    btn?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    if (changed && !silent && onChange) onChange(key);
  }
  element.addEventListener('keydown', (e) => {
    const keys = list.map((i) => i.key);
    const i = keys.indexOf(current);
    const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: keys.length - 1 }[e.key];
    if (next === undefined || !keys.length) return;
    e.preventDefault();
    select(keys[(next + keys.length) % keys.length], { focus: true });
  });
  draw();
  // Every tab row, the segmented switcher too, scrolls sideways when it doesn't fit: right fade only at the start, left
  // fade only once scrolled, snapping to tabs. Labels are never cut short with "…".
  scrollFade(element, { axis: 'x' });
  return {
    element,
    select,
    setLabel(key, text) {
      list = list.map((i) => (i.key === key ? { ...i, label: text } : i));
      const b = buttons.find((x) => x.dataset.key === key);
      if (b) b.textContent = text;
    },
    /**
     * A small mark on a tab: 'busy' (turning ring), 'done' (check) or 'warn', drawn in the gap beside the label, so it
     * takes no width. `note` is what a screen reader adds to the tab's name.
     */
    setMark(key, mark = '', note = '') {
      list = list.map((i) => (i.key === key ? { ...i, mark, note } : i));
      const b = buttons.find((x) => x.dataset.key === key);
      if (b) paintMark(b, mark, note);
    },
    setItems(next) {
      list = next;
      if (!list.some((i) => i.key === current)) current = list[0]?.key;
      draw();
    },
    get value() { return current; }
  };
}

/**
 * ConfirmButton: a two-click confirm for destructive actions. The first click arms it (label changes to
 * `confirmText`, .is-armed, announced to screen readers); a second click runs `onConfirm`. Esc or moving focus away
 * disarms it. No time limit by default (WCAG 2.2.1); `timeout` (ms) is for tests only. While `onConfirm` (async)
 * runs, the button is disabled. It keeps the width of its longer label.
 */
export function confirmButton({ text, confirmText = 'Click again to confirm', onConfirm, className = 'tc-btn-subtle tc-btn-xs tc-btn-danger', timeout = 0, disabled = false, hidden = false, ariaLabel = '', onArmChange = null } = {}) {
  const btn = stableWidth(el('button', { type: 'button', class: className, text, disabled, hidden, ...(ariaLabel ? { 'aria-label': ariaLabel } : {}) }), [text, confirmText]);
  let timer = null;
  btn.disarm = () => {
    clearTimeout(timer);
    const was = btn.classList.contains('is-armed');
    btn.classList.remove('is-armed');
    btn.textContent = btn.dataset.text || text;
    if (ariaLabel) btn.setAttribute('aria-label', ariaLabel);
    if (was) onArmChange?.(false);
  };
  btn.setText = (next) => {
    btn.dataset.text = next;
    stableWidth(btn, [next, confirmText]);
    if (!btn.classList.contains('is-armed')) btn.textContent = next;
  };
  btn.addEventListener('click', async () => {
    if (!btn.classList.contains('is-armed')) {
      btn.classList.add('is-armed');
      btn.textContent = confirmText;
      // The aria-label (e.g. "Remove Ana") would hide the new text from screen readers: say it, and name the button by it.
      if (ariaLabel) btn.setAttribute('aria-label', `${confirmText} (${ariaLabel})`);
      announce(confirmText);
      onArmChange?.(true);
      clearTimeout(timer);
      if (timeout > 0) timer = setTimeout(btn.disarm, timeout);
      return;
    }
    btn.disarm();
    btn.disabled = true;
    try {
      await onConfirm?.();
    } finally {
      if (btn.isConnected !== false) btn.disabled = false;
    }
  });
  btn.addEventListener('keydown', (e) => { if (e.key === 'Escape') btn.disarm(); });
  btn.addEventListener('blur', () => btn.disarm());
  return btn;
}

/**
 * ScrollArea: a Home card body (Team notes, Status pulse) capped in height. It becomes a scroller only while its
 * content overflows (.is-scroller); otherwise wheel and touch go straight to the page. overscroll-behavior stays auto,
 * so at the top or bottom the page takes over: Home cards never trap scrolling (drawers and modals use contain).
 * Re-checks on window resize and when called again after a render.
 */
export function scrollArea(node) {
  if (!node) return node;
  node.classList.add('tc-scroll-area');
  const check = () => {
    node.classList.remove('is-scroller');
    node.classList.toggle('is-scroller', node.scrollHeight - node.clientHeight > 1);
    scrollFade(node, { axis: 'y' });
  };
  check();
  if (!node.dataset.scrollAreaWired) {
    node.dataset.scrollAreaWired = '1';
    if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('resize', check);
    if (typeof ResizeObserver === 'function') new ResizeObserver(check).observe(node);
  }
  return node;
}

/**
 * ScrollFade: subtle edge fades on a scroller, shown only while more content hides that way. axis 'x' sets
 * has-more-left / has-more-right, 'y' sets has-more-top / has-more-bottom. The CSS draws them with mask-image, so
 * nothing covers the content or blocks clicks. Re-checks on scroll, resize and content changes; safe to call again.
 */
export function scrollFade(node, { axis = 'x' } = {}) {
  if (!node) return node;
  node.classList.add(axis === 'y' ? 'tc-scroll-fade-y' : 'tc-scroll-fade-x');
  // 1px tolerance and Math.ceil for fractional (zoomed) scroll positions; Math.abs keeps right-to-left rows right.
  if (axis === 'y') {
    const pos = Math.ceil(Math.abs(node.scrollTop));
    const overflow = node.scrollHeight - node.clientHeight > 1;
    node.classList.toggle('has-more-top', overflow && pos > 1);
    node.classList.toggle('has-more-bottom', overflow && pos + node.clientHeight < node.scrollHeight - 1);
  } else {
    const pos = Math.ceil(Math.abs(node.scrollLeft));
    const overflow = node.scrollWidth - node.clientWidth > 1;
    node.classList.toggle('has-more-left', overflow && pos > 1);
    node.classList.toggle('has-more-right', overflow && pos + node.clientWidth < node.scrollWidth - 1);
  }
  const flag = axis === 'y' ? 'fadeWiredY' : 'fadeWiredX';
  if (!node.dataset[flag]) {
    node.dataset[flag] = '1';
    const update = () => scrollFade(node, { axis });
    node.addEventListener('scroll', update, { passive: true });
    if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('resize', update);
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(() => requestFrame(update));
      ro.observe(node);
      if (node.firstElementChild) ro.observe(node.firstElementChild);
    }
    if (typeof MutationObserver === 'function') new MutationObserver(() => requestFrame(update)).observe(node, { childList: true, subtree: true });
    // Again once it is on the page and laid out, and after web fonts change the text widths.
    requestFrame(update);
    if (typeof document !== 'undefined' && document.fonts?.ready) document.fonts.ready.then(update).catch(() => {});
  }
  return node;
}
const requestFrame = (fn) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(fn) : setTimeout(fn, 0));

/**
 * FilterChips: a single-select, sideways-scrolling row of chips (role=radiogroup, roving tabindex, Arrow/Home/End).
 * `options` = [[value, label]]. Hidden when there is only one option. Returns { element, value }.
 */
/**
 * Whether filter chips would help over `items`: only with at least `min` items (6) and when some filter actually
 * splits the set (a predicate some but not all items match, or items in more than one category). Otherwise show
 * just the list. `total` is the full result count when only a page is loaded.
 */
export function filtersUseful(items = [], { predicates = [], total = null, min = 6 } = {}) {
  const list = Array.isArray(items) ? items : [];
  const count = Number.isFinite(total) ? total : list.length;
  if (count < min || !list.length) return false;
  const splits = (fn) => {
    const n = list.filter(fn).length;
    return n > 0 && n < list.length;
  };
  if (predicates.some(splits)) return true;
  const cats = new Set(list.flatMap((i) => (Array.isArray(i?.categories) ? i.categories : [])));
  return cats.size > 1 && [...cats].some((c) => splits((i) => Array.isArray(i?.categories) && i.categories.includes(c)));
}

export function filterChips({ options = [], value = 'all', onChange = null, label = 'Filter' } = {}) {
  let current = options.some(([id]) => id === value) ? value : options[0]?.[0];
  const row = el('div', { class: 'tc-chip-row', role: 'radiogroup', 'aria-label': label });
  // An option may carry an icon node as a third item, shown before its text.
  const chips = options.map(([id, text, icon]) =>
    el('button', { type: 'button', class: 'tc-filter-chip', role: 'radio', 'data-value': id, onClick: () => select(id, false) }, [icon || null, text])
  );
  function paint() {
    for (const chip of chips) {
      const on = chip.dataset.value === current;
      chip.classList.toggle('is-active', on);
      chip.setAttribute('aria-checked', String(on));
      chip.tabIndex = on ? 0 : -1;
    }
  }
  function select(id, focus) {
    const chip = chips.find((c) => c.dataset.value === id);
    if (focus && chip) {
      chip.focus();
      chip.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }
    if (id === current) return;
    current = id;
    paint();
    if (onChange) onChange(id);
  }
  row.addEventListener('keydown', (ev) => {
    const idx = chips.findIndex((c) => c.dataset.value === current);
    const next = { ArrowRight: idx + 1, ArrowDown: idx + 1, ArrowLeft: idx - 1, ArrowUp: idx - 1, Home: 0, End: chips.length - 1 }[ev.key];
    if (next === undefined || !chips.length) return;
    ev.preventDefault();
    select(chips[(next + chips.length) % chips.length].dataset.value, true);
  });
  row.append(...chips);
  paint();
  const element = el('div', { class: 'tc-chip-scroller' }, [row]);
  element.hidden = options.length <= 1;
  // The row only has a width once it is on the page.
  requestFrame(() => scrollFade(row, { axis: 'x' }));
  return { element, get value() { return current; } };
}

/**
 * EmptyState: what an empty widget shows. One short sentence that says how or when content appears (`text`),
 * an optional bold `title` and at most one `action` ({ label, onClick } or a ready node). `compact` drops the card
 * look for small lists inside a panel. role=status so screen readers hear it when a list empties.
 */
export function emptyState({ title = '', text, action = null, compact = false, className = '' } = {}) {
  const actionNode = !action ? null
    : action.nodeType ? action
      : el('button', { type: 'button', class: compact ? 'tc-btn-subtle tc-btn-sm' : 'tc-pill-cta tc-btn-sm', text: action.label, onClick: action.onClick });
  return el('div', { class: `tc-empty-state${compact ? ' is-compact' : ' tc-card'}${className ? ` ${className}` : ''}`, role: 'status' }, [
    title ? el('strong', { class: 'tc-empty-title', text: title }) : null,
    el('p', { class: 'tc-muted-sm', text }),
    actionNode
  ]);
}

/** ErrorState: a widget that couldn't load. Says what failed, what will show once it works, and offers Retry. */
export function errorState({ title, text = '', onRetry = null, retryText = 'Try again', compact = false, className = '' } = {}) {
  const retry = onRetry ? el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-sm', text: retryText }) : null;
  if (retry) {
    retry.addEventListener('click', async () => {
      retry.disabled = true;
      try { await onRetry(); } finally { retry.disabled = false; }
    });
  }
  return el('div', { class: `tc-empty-state is-error${compact ? ' is-compact' : ' tc-card'}${className ? ` ${className}` : ''}`, role: 'status' }, [
    el('strong', { class: 'tc-empty-title', text: title }),
    text ? el('p', { class: 'tc-muted-sm', text }) : null,
    retry
  ]);
}

/**
 * ReorderControls: the right-hand end of a reorderable row: an optional drag handle, then Move up and Move down icon
 * buttons (44px targets, "Move <label> up/down"), disabled at the list ends or when `disabled`. `onMove(-1 | 1, dir)`.
 */
export function reorderControls({ label = 'item', index = 0, total = 1, disabled = false, onMove = null, before = null, extra = [] } = {}) {
  const btn = (dir) => el('button', {
    type: 'button',
    class: 'tc-reorder-btn',
    'data-move': dir,
    'aria-label': `Move ${label} ${dir}`,
    title: dir === 'up' ? 'Move up' : 'Move down',
    text: dir === 'up' ? '↑' : '↓',
    disabled: disabled || (dir === 'up' ? index <= 0 : index >= total - 1),
    onClick: () => onMove?.(dir === 'up' ? -1 : 1, dir)
  });
  return el('span', { class: 'tc-reorder' }, [before, btn('up'), btn('down'), ...extra].filter(Boolean));
}

/**
 * UnsavedPrompt: an in-page alert dialog (never window.confirm): "You have unsaved changes in <section>." with
 * Save, Discard and Keep editing. Escape or Keep editing closes it. Returns the dialog element (already shown).
 */
export function unsavedPrompt({ section = 'this panel', onSave = null, onDiscard = null, onKeep = null, host = null } = {}) {
  const titleId = nextId('tc-unsaved');
  let dlg = null;
  const done = (fn) => () => {
    dlg.remove();
    fn?.();
  };
  const keepBtn = el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-sm', text: 'Keep editing' });
  const discardBtn = el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-sm tc-btn-danger', text: 'Discard' });
  const saveBtn = el('button', { type: 'button', class: 'tc-pill-cta tc-btn-sm', text: 'Save', hidden: !onSave });
  dlg = el('div', { class: 'tc-unsaved-prompt', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': titleId }, [
    el('div', { class: 'tc-unsaved-card' }, [
      el('strong', { id: titleId, text: `You have unsaved changes in ${section}.` }),
      el('div', { class: 'tc-btn-group' }, [saveBtn, discardBtn, keepBtn])
    ])
  ]);
  keepBtn.addEventListener('click', done(onKeep));
  discardBtn.addEventListener('click', done(onDiscard));
  saveBtn.addEventListener('click', done(onSave));
  dlg.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(onKeep)(); }
  });
  (host || document.body).appendChild(dlg);
  (onSave ? saveBtn : keepBtn).focus();
  return dlg;
}

/* ---------- Copy: one control for code blocks, inline code, prompts, URLs and keys ---------- */

let liveRegion = null;
/** Say something to screen readers (one shared polite live region). */
export function announce(msg) {
  if (typeof document === 'undefined') return;
  if (!liveRegion || !liveRegion.isConnected) {
    liveRegion = el('div', { class: 'tc-sr-only', role: 'status', 'aria-live': 'polite' });
    document.body.appendChild(liveRegion);
  }
  liveRegion.textContent = '';
  requestFrame(() => { liveRegion.textContent = msg; });
}

const ICON_NS = 'http://www.w3.org/2000/svg';
function svgIcon(paths) {
  const svg = document.createElementNS(ICON_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 32 32');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('fill', 'currentColor');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of paths) {
    const p = document.createElementNS(ICON_NS, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  }
  return svg;
}
const COPY_PATHS = ['M28,10V28H10V10H28m0-2H10a2,2,0,0,0-2,2V28a2,2,0,0,0,2,2H28a2,2,0,0,0,2-2V10a2,2,0,0,0-2-2Z', 'M4,18H2V4A2,2,0,0,1,4,2H18V4H4Z'];
const CHECK_PATHS = ['M13 24 4 15 5.414 13.586 13 21.171 26.586 7.586 28 9 13 24z'];

export const COPY_REVERT_MS = 160;

/** Copy `text` to the clipboard; resolves true when it worked. Announces "Copied" (or the failure) to screen readers. */
export async function copyToClipboard(text, { announceText = 'Copied' } = {}) {
  try {
    await navigator.clipboard.writeText(String(text));
    announce(announceText);
    return true;
  } catch {
    announce('Copy failed. Select the text and copy it instead.');
    return false;
  }
}

/**
 * CopyButton: copies the exact text (a string or a function returning one). Icon only by default (`label` adds text);
 * swaps to "Copied" + a check for 1.5 s and announces it. `onCopied` runs after a successful copy (e.g. a toast).
 */
export function copyButton({ text, label = '', ariaLabel = 'Copy', title = '', className = 'tc-copy-btn', onCopied = null } = {}) {
  const btn = el('button', { type: 'button', class: className, 'aria-label': ariaLabel, title: title || ariaLabel });
  const paint = (copied) => {
    // Copied: the word sits to the left of the check (the icon swaps copy → check); announced by copyToClipboard.
    btn.replaceChildren(...(copied ? [el('span', { class: 'tc-copy-done', text: 'Copied' }), svgIcon(CHECK_PATHS)] : [svgIcon(COPY_PATHS), ...(label ? [el('span', { text: label })] : [])]));
    btn.classList.toggle('is-copied', copied);
    btn.setAttribute('aria-label', copied ? 'Copied' : ariaLabel);
  };
  paint(false);
  let timer = null;
  let fadeTimers = [];
  const settle = () => {
    fadeTimers.forEach(clearTimeout);
    fadeTimers = [];
    btn.classList.remove('is-reverting');
    btn.style.width = '';
    btn.style.transition = '';
  };
  // Back to the copy icon: the check and "Copied" fade/scale out, the width eases to the icon's, the icon fades in
  // (COPY_REVERT_MS each; instant under reduced motion), so nothing snaps or jumps.
  const revert = () => {
    if (motionReduced() || !btn.isConnected) {
      settle();
      paint(false);
      return;
    }
    const from = btn.offsetWidth;
    btn.style.width = `${from}px`;
    btn.classList.add('is-reverting');
    fadeTimers.push(setTimeout(() => {
      paint(false);
      btn.style.width = '';
      const to = btn.offsetWidth;
      btn.style.width = `${from}px`;
      void btn.offsetWidth;
      btn.style.transition = `width ${COPY_REVERT_MS}ms ease-out`;
      btn.style.width = `${to}px`;
      btn.classList.remove('is-reverting');
      btn.classList.add('is-restored');
      fadeTimers.push(setTimeout(() => { settle(); btn.classList.remove('is-restored'); }, COPY_REVERT_MS + 20));
    }, COPY_REVERT_MS));
  };
  btn.addEventListener('click', async (e) => {
    e.stopPropagation();
    const value = typeof text === 'function' ? text() : text;
    if (!(await copyToClipboard(value))) return;
    settle();
    btn.classList.remove('is-restored');
    paint(true);
    onCopied?.();
    clearTimeout(timer);
    timer = setTimeout(revert, 1500);
  });
  return btn;
}

/**
 * keepView: rebuild part of a panel without it jumping. Saves the scroll position of the nearest scrolling panel
 * (`.tc-drawer-body` or the given `scroller`) and which control had focus (by the row's `data-key`/`data-app-id` and
 * the control's aria-label, name+value or text), runs `rebuild()`, then puts both back (focus without scrolling).
 * Panels open at the top only on open or a tab change, never after an in-panel edit.
 */
export function keepView(container, rebuild, { scroller = null } = {}) {
  const sc = scroller || container?.closest?.('.tc-drawer-body') || null;
  const top = sc ? sc.scrollTop : 0;
  const active = typeof document !== 'undefined' ? document.activeElement : null;
  let key = null;
  if (active && container?.contains?.(active) && active !== container) {
    const row = active.closest?.('[data-key], [data-app-id]');
    key = {
      row: row ? row.getAttribute('data-key') || row.getAttribute('data-app-id') : null,
      label: active.getAttribute('aria-label'),
      name: active.getAttribute('name'),
      value: active.value,
      text: active.textContent
    };
  }
  rebuild();
  if (sc) sc.scrollTop = top;
  if (key) {
    const esc = (v) => String(v).replace(/["\\]/g, '\\$&');
    const scope = (key.row && container.querySelector(`[data-key="${esc(key.row)}"], [data-app-id="${esc(key.row)}"]`)) || container;
    const all = [...scope.querySelectorAll('button, input, select, textarea, a[href], [tabindex]')];
    const match =
      (key.label && all.find((n) => n.getAttribute('aria-label') === key.label)) ||
      (key.name && all.find((n) => n.getAttribute('name') === key.name && n.value === key.value)) ||
      (key.text && all.find((n) => n.textContent === key.text));
    match?.focus?.({ preventScroll: true });
  }
}

/**
 * A code block with its copy button inside the grey area at the right edge: vertically centred on one line, top-right
 * on several. The button is always shown (muted, darker on hover or focus); the code keeps right padding so it never
 * runs under it.
 */
export function codeBlock(code, { className = 'tc-md-code' } = {}) {
  const multi = String(code).includes('\n');
  return el('div', { class: `tc-code-block${multi ? ' is-multiline' : ''}` }, [
    el('pre', { class: className }, [el('code', { text: code })]),
    copyButton({ text: code, ariaLabel: 'Copy code', className: 'tc-copy-btn tc-code-copy' })
  ]);
}

/**
 * CopyField: a command, URL or key-free snippet in a grey box with its copy button inside, at the right edge. One line
 * (it scrolls sideways rather than wrapping) unless `wrap`. `ariaLabel` names what's copied ("Copy command").
 */
export function copyField(text, { ariaLabel = 'Copy', wrap = false, onCopied = null, className = '' } = {}) {
  return el('div', { class: `tc-code-block tc-copy-field${wrap ? ' is-wrap' : ''}${className ? ` ${className}` : ''}` }, [
    el('code', { class: 'tc-copy-field-text', text, tabindex: '0' }),
    copyButton({ text, ariaLabel, className: 'tc-copy-btn tc-code-copy', onCopied })
  ]);
}

/**
 * Typeahead: the one combobox popover for text inputs (the "/" skill list and "@" mentions in Ask). Focus stays in the
 * input while you move (Up/Down, aria-activedescendant); Enter or click picks; Escape closes. Rows keep their height.
 *
 * update(groups) shows [{ label?, items: [{ text, secondary?, tag?, action?: { label, run }, ...anything }] }] (null or
 * [] closes; `empty` shows a message instead).
 *
 * With `withActions`, it is an ARIA combobox over a grid (aria-haspopup="grid"): each row is the item's cell plus a
 * cell holding its secondary action button (Details, Copy, Open…). Tab or Right arrow from the highlighted row moves
 * focus to that button, Shift+Tab or Left arrow goes back to the input, Up/Down return to the rows; clicking or pressing the button runs the
 * action without picking the row. The item cell is described by its button, so screen readers announce both.
 * Without actions it is a plain listbox, and Tab picks like Enter.
 */
export function typeahead({ input, host = input.parentElement, label = 'Suggestions', onPick, onAction = null, withActions = false, className = '' } = {}) {
  const uid = nextId('tc-typeahead');
  const surface = el('div', { class: `tc-skill-picker tc-popover-surface tc-typeahead${className ? ` ${className}` : ''}`, hidden: true });
  const list = el('div', { class: 'tc-typeahead-list', role: withActions ? 'grid' : 'listbox', id: uid, 'aria-label': label });
  surface.append(list);
  host.appendChild(surface);
  const canExpand = input.tagName === 'INPUT';
  if (canExpand) {
    input.setAttribute('role', 'combobox');
    if (!input.hasAttribute('aria-expanded')) input.setAttribute('aria-expanded', 'false');
  }
  let flat = [];
  let buttons = [];
  let active = 0;
  const optId = (i) => `${uid}-${i}`;
  const isOpen = () => !surface.hidden;

  function paintActive() {
    list.querySelectorAll('[data-ta-item]').forEach((n, i) => {
      n.classList.toggle('is-active', i === active);
      n.setAttribute('aria-selected', String(i === active));
    });
    if (flat.length) input.setAttribute('aria-activedescendant', optId(active));
    else input.removeAttribute('aria-activedescendant');
    list.querySelector('.is-active')?.scrollIntoView?.({ block: 'nearest' });
  }
  function close() {
    surface.hidden = true;
    flat = [];
    buttons = [];
    if (canExpand) input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }
  function pick(i) {
    const item = flat[i];
    close();
    if (item) onPick?.(item);
  }
  function act(i) {
    const item = flat[i];
    if (!item?.action) return;
    close();
    input.focus();
    onAction?.(item);
    item.action.run(item);
  }
  function move(delta) {
    const n = flat.length;
    if (!n) return;
    active = (active + delta + n) % n;
    paintActive();
  }
  function closeUnlessInside() {
    setTimeout(() => {
      const a = document.activeElement;
      if (a !== input && !surface.contains(a)) close();
    }, 120);
  }
  function update(groups, { empty = '' } = {}) {
    const visible = (groups || []).filter((g) => g.items?.length);
    if (!visible.length && !empty) return close();
    flat = [];
    buttons = [];
    list.textContent = '';
    for (const g of visible) {
      const rows = g.items.map((item) => {
        const i = flat.push(item) - 1;
        const body = [
          el('div', { class: 'tc-skill-option-head' }, [
            el('span', { class: 'tc-skill-option-name', text: item.text }),
            item.tag ? el('span', { class: 'tc-skill-option-label', text: item.tag }) : null
          ]),
          item.secondary ? el('span', { class: 'tc-skill-option-desc', text: item.secondary }) : null
        ];
        let row;
        if (withActions) {
          const btnId = `${optId(i)}-act`;
          const btn = item.action ? el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs tc-typeahead-action', id: btnId, tabindex: '-1', 'aria-label': `${item.action.label} ${item.text}`, text: item.action.label }) : null;
          if (btn) {
            btn.addEventListener('mousedown', (e) => e.stopPropagation());
            btn.addEventListener('click', (e) => { e.stopPropagation(); act(i); });
            btn.addEventListener('keydown', (e) => {
              if ((e.key === 'Tab' && e.shiftKey) || e.key === 'ArrowLeft') { e.preventDefault(); input.focus(); }
              else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); input.focus(); move(e.key === 'ArrowDown' ? 1 : -1); }
              else if (e.key === 'Escape') { e.preventDefault(); close(); input.focus(); }
            });
            btn.addEventListener('blur', closeUnlessInside);
          }
          buttons[i] = btn;
          const cell = el('div', { class: 'tc-typeahead-cell', role: 'gridcell', id: optId(i), 'data-ta-item': '1', 'aria-selected': 'false', ...(btn ? { 'aria-describedby': btnId } : {}) }, body);
          row = el('div', { class: `tc-skill-option tc-typeahead-row${item.className ? ` ${item.className}` : ''}`, role: 'row' }, [cell, el('div', { class: 'tc-typeahead-action-cell', role: 'gridcell' }, btn ? [btn] : [])]);
        } else {
          row = el('div', { class: `tc-skill-option${item.className ? ` ${item.className}` : ''}`, role: 'option', id: optId(i), 'data-ta-item': '1', 'aria-selected': 'false' }, body);
        }
        row.addEventListener('mouseenter', () => { if (active !== i) { active = i; paintActive(); } });
        row.addEventListener('mousedown', (e) => { e.preventDefault(); pick(i); });
        return row;
      });
      if (g.label) {
        const hid = `${uid}-g${list.children.length}`;
        list.appendChild(el('div', { class: 'tc-typeahead-group', role: withActions ? 'rowgroup' : 'group', 'aria-labelledby': hid }, [el('div', { class: 'tc-typeahead-group-label', id: hid, text: g.label }), ...rows]));
      } else list.append(...rows);
    }
    if (!flat.length) list.appendChild(el('div', { class: 'tc-skill-empty', text: empty }));
    active = Math.min(active, Math.max(0, flat.length - 1));
    input.setAttribute('aria-controls', uid);
    input.setAttribute('aria-haspopup', withActions ? 'grid' : 'listbox');
    surface.hidden = false;
    if (canExpand) input.setAttribute('aria-expanded', 'true');
    paintActive();
  }
  input.addEventListener('blur', closeUnlessInside);
  input.addEventListener('keydown', (e) => {
    if (!isOpen()) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); return; }
    if (!flat.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if ((e.key === 'Tab' && !e.shiftKey) || e.key === 'ArrowRight') {
      if (withActions && buttons[active]) { e.preventDefault(); e.stopImmediatePropagation(); buttons[active].focus(); }
      else if (e.key === 'Tab' && !withActions) { e.preventDefault(); e.stopImmediatePropagation(); pick(active); }
    }
    else if (e.key === 'Enter') { e.preventDefault(); e.stopImmediatePropagation(); pick(active); }
  });
  return { update, close, isOpen, element: surface, list, resetActive: () => { active = 0; } };
}

/**
 * Inline code with the shared copyButton right after it (Markdown in team notes and chat answers): the same icon,
 * "Copied" + check for 1.5 s, and announcement as every other copy. Clicking the code itself presses that button.
 */
export function copyableCode(text) {
  const btn = copyButton({ text, ariaLabel: `Copy ${text}`, className: 'tc-copy-btn tc-inline-copy-btn' });
  const code = el('code', { class: 'tc-code-inline-copy', text });
  code.addEventListener('click', () => btn.click());
  return el('span', { class: 'tc-inline-copy' }, [code, btn]);
}

/*
 * Loading skeletons: shapes, not text, hidden from screen readers, sized like the content they stand in for so nothing
 * shifts when it arrives. Every skeleton waits ~150ms before showing (CSS, .tc-skel-wrap), so fast loads never flicker;
 * the gentle pulse stops under prefers-reduced-motion. Use the one that matches the component.
 */
const skelWrap = (cls, children) => el('div', { class: `tc-skel-wrap ${cls}`, 'aria-hidden': 'true', 'data-skeleton': '1' }, children);
const bar = (cls, style = '') => el('span', { class: `tc-skel ${cls}`, ...(style ? { style } : {}) });

/** Skeleton lines (text paragraphs, short lists). */
export function skeletonLines(widths = [90, 75, 60]) {
  return skelWrap('tc-skel-stack', widths.map((w) => bar('tc-skel-line', `width:${w}%`)));
}

/** Skeleton tiles (app tiles, catalog tiles): `count` cards in the tile grid's shape. */
export function skeletonTile({ count = 3, height = 118 } = {}) {
  return skelWrap('tc-skel-tiles', Array.from({ length: count }, () => el('div', { class: 'tc-skel-tile', style: `min-height:${height}px` }, [bar('tc-skel-line', 'width:55%;height:12px'), bar('tc-skel-line', 'width:90%'), bar('tc-skel-line', 'width:70%'), bar('tc-skel-chip', 'width:40%;height:22px')])));
}

/** Skeleton card header (title left, an action right), the height of a real card header. */
export function skeletonCardHeader() {
  return skelWrap('tc-skel-head', [bar('tc-skel-line', 'width:40%;height:14px'), bar('tc-skel-chip', 'width:5.5rem;height:32px')]);
}

/** Skeleton list rows (members, keys, activity, requests): avatar or icon, two lines, a trailing action. */
export function skeletonList({ rows = 3 } = {}) {
  return skelWrap('tc-skel-list', Array.from({ length: rows }, () => el('div', { class: 'tc-skel-row' }, [bar('tc-skel-icon'), el('div', { class: 'tc-skel-row-text' }, [bar('tc-skel-line', 'width:60%;height:11px'), bar('tc-skel-line', 'width:85%')]), bar('tc-skel-chip', 'width:4rem;height:28px')])));
}

/** Skeleton table (outputs, resources): a header row and `rows` rows of `cols` cells. */
export function skeletonTable({ rows = 4, cols = 3 } = {}) {
  const row = (h) => el('div', { class: 'tc-skel-trow', style: `grid-template-columns:repeat(${cols},1fr)` }, Array.from({ length: cols }, (_, i) => bar('tc-skel-line', `width:${h ? 50 : 70 - i * 10}%;height:${h ? 9 : 11}px`)));
  return skelWrap('tc-skel-table', [row(true), ...Array.from({ length: rows }, () => row(false))]);
}

/** Skeleton form (settings, inputs): `fields` label + field pairs and a button. */
export function skeletonForm({ fields = 3 } = {}) {
  return skelWrap('tc-skel-stack tc-skel-form', [...Array.from({ length: fields }, () => [bar('tc-skel-label'), bar('tc-skel-field', 'height:40px')]).flat(), bar('tc-skel-button', 'height:36px')]);
}

/** Skeleton chips or tabs (filter rows, tab rows, the skill row). */
export function skeletonChips({ count = 4, height = 34 } = {}) {
  return skelWrap('tc-skel-chips', Array.from({ length: count }, (_, i) => bar('tc-skel-chip', `width:${[6, 8, 5.5, 7][i % 4]}rem;height:${height}px`)));
}

/** LockBadge: the "Locked by Platform Team" tag beside a control the fleet_policy sets, or null when not locked. */
export function lockBadge(locked, { text = 'Locked by Platform Team', title = 'Set by the Platform Team in the deployment’s fleet_policy. Ask them to change it.' } = {}) {
  if (!locked) return null;
  return el('span', { class: 'tc-state-pill tone-neutral tc-policy-lock', title, text });
}

/**
 * SwitchField: a checkbox switch with its label, an optional badge (e.g. lockBadge) and a one-line explanation
 * tied to it by aria-describedby. Returns the row; `row.input` is the checkbox.
 */
export function switchField({ label, help = '', checked = false, disabled = false, onChange = null, badge = null, id = '', className = 'tc-layout-show' } = {}) {
  const helpId = help ? nextId('tc-switch-help') : '';
  const input = el('input', { type: 'checkbox', role: 'switch', checked, disabled, ...(id ? { id } : {}), ...(helpId ? { 'aria-describedby': helpId } : {}) });
  if (onChange) input.addEventListener('change', () => onChange(input.checked, input));
  const row = el('div', { class: 'tc-switch-field' }, [
    el('label', { class: className }, [input, el('span', { text: label }), badge]),
    help ? el('p', { class: 'tc-muted-sm', id: helpId, text: help }) : null
  ]);
  row.input = input;
  return row;
}

/**
 * OverflowMenu: a quiet "⋯" button that opens a small menu of secondary actions (role=menu). Items:
 * { text, onSelect } | { text, href } (opens in a new tab) | { text, checked, onSelect } (menuitemcheckbox) |
 * { text, danger: true, confirmText, onSelect } (asks again before running). Arrow keys move, Esc closes and returns
 * focus to the button; a click outside closes it. Returns the wrapper element.
 */
export function overflowMenu({ label = 'More actions', items = [], className = '' } = {}) {
  const menuId = nextId('tc-overflow');
  const btn = el('button', { type: 'button', class: 'tc-overflow-btn', 'aria-label': label, title: label, 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-controls': menuId, text: '⋯' });
  const menu = el('div', { class: 'tc-overflow-menu', id: menuId, role: 'menu', hidden: true });
  const wrap = el('div', { class: `tc-overflow${className ? ` ${className}` : ''}` }, [btn, menu]);
  const entries = () => [...menu.querySelectorAll('[role^="menuitem"]')];
  const outside = (e) => { if (!wrap.contains(e.target)) close(); };
  function close(focus = false) {
    if (menu.hidden) return;
    menu.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
    document.removeEventListener('click', outside, true);
    if (focus) btn.focus();
  }
  function open() {
    menu.replaceChildren(...items.filter(Boolean).map((it) => {
      let node;
      if (it.href) {
        node = el('a', { class: 'tc-overflow-item', role: 'menuitem', href: it.href, target: '_blank', rel: 'noopener noreferrer', text: it.text, tabindex: '-1' });
        node.addEventListener('click', () => close());
      } else {
        const isCheck = typeof it.checked === 'boolean';
        node = el('button', { type: 'button', class: `tc-overflow-item${it.danger ? ' is-danger' : ''}`, role: isCheck ? 'menuitemcheckbox' : 'menuitem', tabindex: '-1', disabled: Boolean(it.disabled), ...(isCheck ? { 'aria-checked': String(it.checked) } : {}) }, [
          isCheck ? el('span', { class: 'tc-overflow-check', 'aria-hidden': 'true', text: it.checked ? '✓' : '' }) : null,
          el('span', { text: it.text })
        ]);
        let armed = false;
        node.addEventListener('click', () => {
          if (it.confirmText && !armed) {
            armed = true;
            node.lastChild.textContent = it.confirmText;
            announce(it.confirmText);
            return;
          }
          close(true);
          it.onSelect?.();
        });
      }
      return node;
    }));
    menu.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    entries()[0]?.focus();
    document.addEventListener('click', outside, true);
  }
  btn.addEventListener('click', (e) => { e.stopPropagation(); if (menu.hidden) open(); else close(); });
  menu.addEventListener('keydown', (e) => {
    const list = entries();
    const i = list.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); close(true); return; }
    const next = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: list.length - 1 }[e.key];
    if (next === undefined || !list.length) return;
    e.preventDefault();
    list[(next + list.length) % list.length].focus();
  });
  wrap.close = close;
  return wrap;
}

/** ActionRow: Save/Cancel (or other primary actions) on the left, a destructive action on the right. */
export function actionRow({ start = [], end = [], className = '' } = {}) {
  return el('div', { class: `tc-action-row${className ? ` ${className}` : ''}` }, [
    el('div', { class: 'tc-btn-group' }, start.filter(Boolean)),
    end.filter(Boolean).length ? el('div', { class: 'tc-btn-group tc-action-row-end' }, end.filter(Boolean)) : null
  ]);
}

/**
 * FileChip: an attached file as a removable chip (name, size, optional detail such as "2 masked"). The remove button
 * is a real button labelled with the file name, so keyboard and screen reader users can drop one file.
 */
export function fileChip({ name, meta = '', detail = '', tone = '', onRemove = null, onActivate = null, activateLabel = '' } = {}) {
  // With onActivate the name is a button (Enter/Space or click runs it); × stays separate and never runs it.
  const nameEl = onActivate
    ? el('button', { type: 'button', class: 'tc-file-chip-name tc-file-chip-btn', title: activateLabel || name, 'aria-label': activateLabel || name, text: name, onClick: onActivate })
    : el('span', { class: 'tc-file-chip-name', title: name, text: name });
  return el('li', { class: `tc-file-chip${tone ? ` is-${tone}` : ''}` }, [
    nameEl,
    meta ? el('span', { class: 'tc-file-chip-meta', text: meta }) : null,
    detail ? el('span', { class: 'tc-file-chip-detail', text: detail }) : null,
    onRemove ? el('button', { type: 'button', class: 'tc-file-chip-remove', 'aria-label': `Remove ${name}`, title: `Remove ${name}`, text: '×', onClick: onRemove }) : null
  ]);
}

/** Notice: an inline callout inside a panel (tone 'info' or 'warning'); title and text are plain text. */
export function notice({ tone = 'info', title = '', text = '', children = [], className = '' } = {}) {
  return el('div', { class: `tc-info-callout${tone === 'warning' ? ' is-warning' : tone === 'error' ? ' is-error' : ''}${className ? ` ${className}` : ''}` }, [
    title ? el('strong', { class: 'tc-notice-title', text: title }) : null,
    text ? el('p', { class: 'tc-muted-sm', style: 'margin:0;', text }) : null,
    ...children
  ]);
}

/**
 * WorkMark: the one sign that something is under way. A small turning ring in the text's color, the size of the status
 * dot it stands in for, so nothing moves when it comes or goes. It stops turning with reduced motion, and while the
 * page isn't getting updates (`tc-work-stale` on the document), so motion always means "working". The words next to it
 * say what's going on.
 */
export function workMark({ className = '' } = {}) {
  return el('span', { class: `tc-work${className ? ` ${className}` : ''}`, 'aria-hidden': 'true' });
}

/** "Details" that opens to the IDs and words IBM support asks for (lines of text), or null when there are none. */
export function errorDetails(lines = []) {
  const list = (Array.isArray(lines) ? lines : []).filter(Boolean);
  if (!list.length) return null;
  return el('details', { class: 'tc-error-details' }, [el('summary', { text: 'Details' }), ...list.map((text) => el('span', { class: 'tc-error-detail', text }))]);
}

/** A failure next to the control that caused it: one plain sentence, Details, and optional actions. */
export function errorNote({ text, details = [], actions = [], className = '' } = {}) {
  return notice({
    tone: 'error',
    text,
    className: `tc-error-note${className ? ` ${className}` : ''}`,
    children: [errorDetails(details), ...(actions.length ? [el('div', { class: 'tc-error-note-actions' }, actions)] : [])].filter(Boolean)
  });
}

/**
 * KeyRow: one key or token in a list: label (+ tags), a meta line, a status line with a dot, and actions on the right.
 * `status` = { text, tone: 'recent' | 'used' | 'idle' }.
 */
/**
 * AgentClientTag: an agent product (agentClients.js) as icon + name. The name is always in text; `icon` is a
 * Carbon icon node (never a vendor mark) tinted by `tone` (blue, purple or neutral).
 */
export function agentClientTag({ name, icon = null, tone = 'neutral', title = '', className = '' } = {}) {
  return el('span', { class: `tc-agent-client is-${tone}${className ? ` ${className}` : ''}`, ...(title ? { title } : {}) }, [icon, el('span', { text: name })]);
}

/**
 * KeyRow: a card for a key or signed-in agent, the same lines in the same order on every one: label (one line,
 * ellipsis) with its `client`; tags; `meta` (owner and access); status (last use); then `expiry` ({ text, warn }) with
 * the key prefix, which is monospace and never breaks. The actions share equal columns on their own row, so a lone
 * action keeps the width it has next to another.
 */
export function keyRow({ label, client = null, tags = [], prefix = '', meta = '', status = null, expiry = null, actions = [] } = {}) {
  const acts = actions.filter(Boolean);
  const metaParts = (Array.isArray(meta) ? meta : [meta]).filter(Boolean);
  return el('div', { class: 'tc-token-row' }, [
    el('div', { class: 'tc-token-main' }, [
      el('div', { class: 'tc-token-head' }, [el('strong', { class: 'tc-token-label', title: label, text: label }), client]),
      tags.some(Boolean) ? el('div', { class: 'tc-tag-group' }, tags) : null,
      metaParts.length ? el('div', { class: 'tc-token-meta', text: metaParts.join(' · ') }) : null,
      status ? el('div', { class: 'tc-token-status' }, [
        el('span', { class: `tc-agent-dot is-${status.tone || 'idle'}`, 'aria-hidden': 'true' }),
        el('span', { class: 'tc-muted-sm', text: status.text })
      ]) : null,
      expiry?.text || prefix ? el('div', { class: 'tc-token-meta tc-token-expiry' }, [
        expiry?.text ? el('span', { class: expiry.warn ? 'is-warning' : null, text: expiry.text }) : null,
        prefix ? el('code', { class: 'tc-token-prefix', text: prefix }) : null
      ]) : null
    ]),
    acts.length ? el('div', { class: 'tc-token-actions' }, acts) : null
  ]);
}

/**
 * Toast: a short message at the bottom of the page in the given live-region host (polite). It leaves on its own after
 * 6 s (8 s with an `action` such as Undo or Retry), errors too; the timer pauses while the toast is hovered, has
 * keyboard focus or is touch-held, and starts again after. Errors (`error`: a failed save, deploy or import, IBM Cloud
 * or the network unreachable) are announced at once with role="alert"; everything else politely (role="status"). Esc or the ✕ dismisses it. One host means one toast at a time: a new one replaces the last.
 * WCAG 2.2.1: people who need more time turn on Profile → Accessibility → "Keep notifications until dismissed"
 * (the `persistent` option; setToastPersistence does it for the whole page), and then no toast leaves until it is
 * used or dismissed.
 */
let toastTimer = null;
let toastHideTimer = null;
export const TOAST_MS = 6000;
export const TOAST_ACTION_MS = 8000;
let toastPersist = false;
/** "Keep notifications until dismissed": no toast times out. */
export function setToastPersistence(on) {
  toastPersist = Boolean(on);
}
export function hideToast(host) {
  clearTimeout(toastTimer);
  host.classList.remove('is-open');
  toastHideTimer = setTimeout(() => { host.hidden = true; }, 160);
}
function startToastTimer(host) {
  clearTimeout(toastTimer);
  if (toastPersist || host.dataset.persistent || host.dataset.touchHeld || host.hidden) return;
  toastTimer = setTimeout(() => hideToast(host), host.dataset.action ? TOAST_ACTION_MS : TOAST_MS);
}
function wireToast(host) {
  if (host.dataset.toastWired) return;
  host.dataset.toastWired = '1';
  const pause = () => clearTimeout(toastTimer);
  const resume = () => { if (!host.matches(':hover') && !host.contains(document.activeElement)) startToastTimer(host); };
  host.addEventListener('mouseenter', pause);
  host.addEventListener('mouseleave', () => { if (!host.contains(document.activeElement)) startToastTimer(host); });
  host.addEventListener('focusin', pause);
  host.addEventListener('focusout', (e) => { if (!host.contains(e.relatedTarget)) resume(); });
  // Touch-hold (a finger or pen pressed on the toast) pauses too; a mouse press is already covered by hover.
  host.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') return;
    host.dataset.touchHeld = '1';
    pause();
  });
  const lift = (e) => {
    if (e.pointerType === 'mouse' || !host.dataset.touchHeld) return;
    delete host.dataset.touchHeld;
    if (!host.contains(document.activeElement)) startToastTimer(host);
  };
  host.addEventListener('pointerup', lift);
  host.addEventListener('pointercancel', lift);
  host.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideToast(host); });
}
/**
 * `persistent` (Profile → Accessibility, WCAG 2.2.1) keeps any message until dismissed, with the same ✕. `error`
 * announces it with role="alert" (it still leaves on its own like any other toast). `details` (the transaction ID and
 * what IBM Cloud said) fold away behind "Details", never in the message.
 */
export function toast(host, msg, { action = null, persistent = false, error = false, details = [] } = {}) {
  wireToast(host);
  host.setAttribute('role', error ? 'alert' : 'status');
  host.setAttribute('aria-live', error ? 'assertive' : 'polite');
  host.classList.toggle('is-error', Boolean(error));
  delete host.dataset.touchHeld;
  host.textContent = '';
  const more = errorDetails(details);
  host.appendChild(more ? el('span', { class: 'tc-toast-text' }, [el('span', { text: msg }), more]) : el('span', { class: 'tc-toast-text', text: msg }));
  const withAction = Boolean(action?.label && typeof action.onClick === 'function');
  if (withAction) {
    host.appendChild(el('button', {
      type: 'button',
      class: 'tc-toast-action',
      text: action.label,
      onClick: () => {
        hideToast(host);
        action.onClick();
      }
    }));
  }
  host.appendChild(el('button', { type: 'button', class: 'tc-toast-close', 'aria-label': 'Dismiss message', text: '✕', onClick: () => hideToast(host) }));
  if (withAction) host.dataset.action = '1';
  else delete host.dataset.action;
  clearTimeout(toastHideTimer);
  host.hidden = false;
  requestFrame(() => host.classList.add('is-open'));
  if (persistent) host.dataset.persistent = '1';
  else delete host.dataset.persistent;
  startToastTimer(host);
}

/**
 * Drawer: the one right-hand panel shell. Strictly one open at a time: open() replaces the content, sets the width,
 * remembers what had focus, starts at the top (again next frame, and on every tab switch inside it), animates in,
 * traps Tab, and focuses the close button unless the content focused something itself. close() animates out and
 * gives focus back. Elements: { drawer, backdrop, body, title, subtitle, closeBtn }.
 * Hooks: onOpen() before each open, onClose() after each close.
 */
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';
/*
 * Page scroll lock while any drawer, panel or modal is open (ref-counted, so nested ones restore exactly once).
 * position: fixed with the saved scrollY (iOS-safe), padding-right = the scrollbar width (no layout shift), and
 * overscroll-behavior: none on html/body (no rubber-band chaining). The sticky header would scroll away with the fixed
 * body, so it is pinned (position: fixed at top 0, a spacer keeps its place) while locked. Restored exactly on the last unlock.
 */
let scrollLocks = 0;
let savedScroll = null;
export function lockPageScroll() {
  if (typeof document === 'undefined') return;
  scrollLocks += 1;
  if (scrollLocks > 1) return;
  const html = document.documentElement;
  const b = document.body;
  const y = window.scrollY || 0;
  const bar = Math.max(0, (window.innerWidth || 0) - (html.clientWidth || window.innerWidth || 0));
  const header = document.querySelector?.('.tc-header');
  const r = header?.getBoundingClientRect();
  const stuck = Boolean(header && y > 0 && typeof getComputedStyle === 'function' && getComputedStyle(header).position === 'sticky' && Math.round(r.top) === 0);
  savedScroll = { y, style: b.getAttribute('style') || '', htmlStyle: html.getAttribute('style') || '' };
  html.style.overflow = 'hidden';
  html.style.overscrollBehavior = 'none';
  Object.assign(b.style, { position: 'fixed', top: `-${y}px`, left: '0', right: '0', width: '100%', overflow: 'hidden', overscrollBehavior: 'none', ...(bar ? { paddingRight: `${bar}px` } : {}) });
  // Keep the sticky header where it was on screen: pinned at top 0 (only if it was stuck there), with a same-height spacer.
  if (stuck) {
    const spacer = document.createElement('div');
    spacer.className = 'tc-header-spacer';
    spacer.style.height = `${r.height}px`;
    header.before(spacer);
    savedScroll.header = { el: header, style: header.getAttribute('style') || '', spacer };
    Object.assign(header.style, { position: 'fixed', top: '0', left: `${r.left}px`, width: `${r.width}px` });
  }
  html.classList.add('tc-scroll-locked');
}
export function unlockPageScroll() {
  if (typeof document === 'undefined' || scrollLocks === 0) return;
  scrollLocks -= 1;
  if (scrollLocks > 0 || !savedScroll) return;
  const html = document.documentElement;
  if (savedScroll.style) document.body.setAttribute('style', savedScroll.style);
  else document.body.removeAttribute('style');
  if (savedScroll.htmlStyle) html.setAttribute('style', savedScroll.htmlStyle);
  else html.removeAttribute('style');
  html.classList.remove('tc-scroll-locked');
  const h = savedScroll.header;
  if (h) {
    if (h.style) h.el.setAttribute('style', h.style);
    else h.el.removeAttribute('style');
    h.spacer.remove();
  }
  const y = savedScroll.y;
  savedScroll = null;
  window.scrollTo?.({ top: y, left: 0, behavior: 'instant' });
}
export const pageScrollLocks = () => scrollLocks;

export function createDrawer({ drawer, backdrop, body, title, subtitle, closeBtn, onOpen = null, onClose = null }) {
  let locked = false;
  // Wheel or touch on the backdrop never scrolls the page.
  const stop = (e) => { if (e.target === backdrop) e.preventDefault(); };
  backdrop.addEventListener('wheel', stop, { passive: false });
  backdrop.addEventListener('touchmove', stop, { passive: false });
  let key = null;
  let opener = null;
  let closeTimer = null;
  function resetScroll() {
    body.scrollTop = 0;
    for (const node of body.querySelectorAll('*')) if (node.scrollTop > 0) node.scrollTop = 0;
  }
  function trap(e) {
    if (e.key !== 'Tab' || !key) return;
    const items = [...drawer.querySelectorAll(FOCUSABLE)].filter((n) => n.offsetParent !== null || n === document.activeElement);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && (document.activeElement === first || !drawer.contains(document.activeElement))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (document.activeElement === last || !drawer.contains(document.activeElement))) {
      e.preventDefault();
      first.focus();
    }
  }
  drawer.addEventListener('keydown', trap);
  // Focus that somehow sits outside the open drawer (a click on the page behind it) comes back in on the next Tab.
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab' || !key || drawer.contains(document.activeElement)) return;
      if (document.activeElement?.closest?.('.tc-unsaved-prompt, .tc-toast')) return;
      e.preventDefault();
      focusInside();
    });
  }
  // The drawer is visibility: hidden until .is-open lands, and hidden elements can't take focus: focus after that.
  // A panel that is for typing (the chat) marks its field with data-autofocus; the others start at Close.
  function focusInside() {
    if (drawer.contains(document.activeElement)) return;
    const field = body.querySelector('[data-autofocus]');
    if (field) field.focus({ preventScroll: true });
    else closeBtn.focus({ preventScroll: true });
  }
  // A tab switch inside a panel starts at the top too. Tab handlers run first; this runs as the click bubbles.
  drawer.addEventListener('click', (e) => {
    if (!e.target.closest?.('.tc-tab, .tc-subtab, [role="tab"]')) return;
    resetScroll();
    requestFrame(resetScroll);
  });
  scrollFade(body, { axis: 'y' });
  function open(nextKey, titleText, subtitleText, widthPx, render) {
    onOpen?.();
    clearTimeout(closeTimer);
    key = nextKey;
    const alreadyOpen = !drawer.hidden;
    if (!alreadyOpen || !opener) {
      const active = document.activeElement;
      opener = active && active !== document.body && !drawer.contains(active) ? active : null;
      // Opened from a menu or popover that closes on the way: focus goes back to the button that opened that menu.
      const pop = opener?.closest?.('[role="menu"], [role="dialog"], [role="listbox"]');
      if (pop && pop !== drawer && pop.id) opener = document.querySelector(`[aria-controls="${pop.id}"]`) || opener;
    }
    drawer.style.setProperty('--drawer-width', `${widthPx || 460}px`);
    title.textContent = titleText;
    subtitle.textContent = subtitleText || '';
    body.textContent = '';
    render(body);
    // Every panel opens at its top, never at the last panel's scroll position (again next frame, for async renders).
    resetScroll();
    requestFrame(resetScroll);
    backdrop.hidden = false;
    drawer.hidden = false;
    if (!locked) {
      locked = true;
      lockPageScroll();
    }
    if (alreadyOpen) {
      backdrop.classList.add('is-open');
      drawer.classList.add('is-open');
    } else {
      // Flush styles in the closed state first, so the browser animates from it rather than jumping straight to open.
      void drawer.offsetWidth;
      requestFrame(() => {
        backdrop.classList.add('is-open');
        drawer.classList.add('is-open');
        focusInside();
      });
    }
    focusInside();
    // visibility flips with the open transition: try again once it has, unless focus already moved on.
    for (const ms of [60, 300]) setTimeout(() => { if (key === nextKey && (document.activeElement === opener || document.activeElement === document.body || !document.activeElement)) focusInside(); }, ms);
  }
  function close() {
    const wasOpen = Boolean(key);
    key = null;
    if (wasOpen && opener) {
      opener.focus({ preventScroll: true });
      // What opened the panel can be gone or hidden by now (a chip taken off Home): stay on the page, not before it.
      if (document.activeElement !== opener) document.getElementById('top')?.focus({ preventScroll: true });
    }
    opener = null;
    drawer.classList.remove('is-open');
    backdrop.classList.remove('is-open');
    if (locked) {
      locked = false;
      unlockPageScroll();
    }
    clearTimeout(closeTimer);
    closeTimer = setTimeout(() => {
      if (!key) {
        drawer.hidden = true;
        backdrop.hidden = true;
      }
    }, 270);
    onClose?.();
  }
  return { open, close, resetScroll, element: drawer, get key() { return key; } };
}


let activeDrag = null;
const dropContainers = new WeakSet();
/* A few px past an item's midpoint before the slot moves, so it never jitters between two neighbours. */
const DRAG_HYSTERESIS = 6;

/**
 * Where the dragged item should sit, from the pointer: the sibling under it (nearest, by row then column in a grid),
 * and before or after it by its midpoint with a dead zone. Returns { node, before } or null (stay put).
 */
function findDropSlot(containerEl, draggedEl, x, y) {
  const items = Array.from(containerEl.children).filter((c) => c.dataset.dragId);
  let best = null;
  for (const node of items) {
    const r = node.getBoundingClientRect();
    const dx = Math.max(r.left - x, 0, x - r.right);
    const dy = Math.max(r.top - y, 0, y - r.bottom);
    // Rows first: a pointer level with a row picks from that row before looking above or below.
    const d = dy * dy * 4 + dx * dx;
    if (!best || d < best.d) best = { node, r, d };
  }
  if (!best || best.node === draggedEl) return null;
  const others = items.filter((n) => n !== best.node);
  const sideBySide = others.some((n) => Math.abs(n.getBoundingClientRect().top - best.r.top) < 4);
  const mid = sideBySide ? best.r.left + best.r.width / 2 : best.r.top + best.r.height / 2;
  const at = sideBySide ? x : y;
  if (Math.abs(at - mid) < DRAG_HYSTERESIS) return null;
  return { node: best.node, before: at < mid };
}

function orderOf(containerEl) {
  return containerEl ? Array.from(containerEl.children).map((c) => c.dataset.dragId).filter(Boolean) : [];
}

/** Put the container's children back in `ids` order (the original order after a cancelled drag). */
function restoreOrder(containerEl, ids) {
  const byId = new Map(Array.from(containerEl.children).filter((c) => c.dataset.dragId).map((c) => [c.dataset.dragId, c]));
  let anchor = null;
  for (const id of ids.slice().reverse()) {
    const node = byId.get(id);
    if (!node) continue;
    containerEl.insertBefore(node, anchor && anchor.parentNode === containerEl ? anchor : null);
    anchor = node;
  }
  // Non-sortable children (an Add tile) keep their place after the sortable ones.
  for (const c of Array.from(containerEl.children)) if (!c.dataset.dragId) containerEl.appendChild(c);
}

/**
 * Sortable: drag-to-reorder for one item among its siblings (same parent, same `type`). The whole item is the drag
 * source (no handle icon); a press on a link, button, input, copyable code or editable text keeps its normal
 * behaviour. The browser lifts the item only after a few px of movement, so a click never starts a drag. While
 * dragging, the item itself is the slot (a dashed ghost) and moves live under the pointer, so its neighbours shift
 * to open the target place; the slot only moves a few px past a midpoint (no jitter). Escape, or a release outside
 * the list, puts everything back with nothing saved; `onReorder(ids)` runs only when the order really changed,
 * followed by a "Moved · Undo" toast (Undo calls onReorder with the old order). Keyboard users keep Move up / down.
 */
/**
 * The drag image: a clone of just the item (a rounded pill or tile) on a transparent, off-screen holder, so the ghost
 * never carries the row's background or square corners. Removed once the browser has taken the image.
 */
function dragPreview(node, e) {
  try {
    if (!e.dataTransfer?.setDragImage || typeof node.getBoundingClientRect !== 'function' || typeof node.cloneNode !== 'function') return;
    const r = node.getBoundingClientRect();
    const clone = node.cloneNode(true);
    clone.removeAttribute?.('id');
    for (const n of clone.querySelectorAll?.('[id]') || []) n.removeAttribute('id');
    clone.classList.remove('is-dragging', 'is-grab-armed');
    clone.classList.add('tc-drag-preview');
    clone.style.width = `${r.width}px`;
    clone.style.height = `${r.height}px`;
    const holder = document.createElement('div');
    holder.className = 'tc-drag-preview-holder';
    holder.setAttribute('aria-hidden', 'true');
    holder.appendChild(clone);
    document.body.appendChild(holder);
    e.dataTransfer.setDragImage(clone, Math.max(0, (e.clientX || 0) - r.left), Math.max(0, (e.clientY || 0) - r.top));
    setTimeout(() => holder.parentNode?.removeChild(holder), 0);
  } catch {
    // The browser's own drag image is the fallback.
  }
}

const GRAB_HOLD_MS = 180;
const GRAB_MOVE_PX = 4;
const NOT_A_DRAG = 'input, textarea, select, button, a[href], [contenteditable], .tc-code-inline-copy, .tc-copy-field, label';
export function sortable(node, { id, type, onReorder, label = '' } = {}) {
  node.dataset.dragId = id;
  node.classList.add('tc-sortable');
  node.setAttribute('draggable', 'true');
  // Links are draggable by default; the item drags instead, unless the press started on an interactive child.
  node.addEventListener('pointerdown', (e) => {
    const hit = e.target?.closest?.(NOT_A_DRAG);
    // The visible drag handle (data-drag-handle) is a button but always starts a drag.
    const handle = e.target?.closest?.('[data-drag-handle]');
    const drags = !(hit && hit !== node && !handle);
    node.setAttribute('draggable', drags ? 'true' : 'false');
    // The grab cursor shows only after a short hold or a few pixels of movement, never on plain hover or a click.
    disarm();
    if (!drags || (e.button !== undefined && e.button !== 0)) return;
    pressAt = { x: e.clientX || 0, y: e.clientY || 0 };
    armTimer = setTimeout(arm, GRAB_HOLD_MS);
  });
  let armTimer = null;
  let pressAt = null;
  const arm = () => node.classList.add('is-grab-armed');
  node.addEventListener('pointermove', (ev) => {
    if (pressAt && Math.hypot((ev.clientX || 0) - pressAt.x, (ev.clientY || 0) - pressAt.y) >= GRAB_MOVE_PX) arm();
  });
  function disarm() {
    clearTimeout(armTimer);
    armTimer = null;
    pressAt = null;
    node.classList.remove('is-grab-armed');
  }
  node.addEventListener('pointerup', () => { node.setAttribute('draggable', 'true'); disarm(); });
  node.addEventListener('pointercancel', disarm);
  node.addEventListener('pointerleave', () => { if (!node.classList.contains('is-dragging')) disarm(); });

  node.addEventListener('dragstart', (e) => {
    const containerEl = node.parentElement;
    activeDrag = { type, draggedEl: node, containerEl, initial: orderOf(containerEl), onReorder, label, dropped: false };
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData(type, id);
    e.dataTransfer.setData('text/plain', id);
    dragPreview(node, e);
    document.body.classList.add('tc-is-dragging');
    // Mark the source after the browser has taken its drag image, so the image stays solid.
    requestFrame(() => node.classList.add('is-dragging'));
    if (containerEl && !dropContainers.has(containerEl)) {
      dropContainers.add(containerEl);
      containerEl.addEventListener('dragover', (ev) => {
        if (!activeDrag || activeDrag.containerEl !== containerEl || !ev.dataTransfer?.types?.includes(activeDrag.type)) return;
        ev.preventDefault();
        ev.dataTransfer.dropEffect = 'move';
        const slot = findDropSlot(containerEl, activeDrag.draggedEl, ev.clientX, ev.clientY);
        if (!slot) return;
        const { draggedEl } = activeDrag;
        const already = slot.before ? slot.node.previousElementSibling === draggedEl : slot.node.nextElementSibling === draggedEl;
        if (already) return;
        if (slot.before) slot.node.before(draggedEl);
        else slot.node.after(draggedEl);
      });
      containerEl.addEventListener('drop', (ev) => {
        if (!activeDrag || activeDrag.containerEl !== containerEl) return;
        ev.preventDefault();
        activeDrag.dropped = true;
      });
    }
  });
  node.addEventListener('dragend', (e) => {
    disarm();
    node.classList.remove('is-dragging');
    document.body.classList.remove('tc-is-dragging');
    const drag = activeDrag;
    activeDrag = null;
    if (!drag?.containerEl) return;
    const cancelled = !drag.dropped || e.dataTransfer?.dropEffect === 'none';
    const next = orderOf(drag.containerEl);
    if (cancelled || next.join(',') === drag.initial.join(',')) {
      // Escape, a release outside the list, or back where it started: original order, nothing saved.
      restoreOrder(drag.containerEl, drag.initial);
      return;
    }
    drag.onReorder?.(next);
    const host = typeof document !== 'undefined' ? document.getElementById('tc-toast') : null;
    if (host) toast(host, `Moved${drag.label ? ` ${drag.label}` : ''}`, { action: { label: 'Undo', onClick: () => drag.onReorder?.(drag.initial) } });
    else announce('Moved');
  });
  return node;
}

/**
 * Tile: a selectable card (a button with aria-pressed) with a title, one line of text and an optional meta line.
 * `onToggle(selected)` runs on each press. Used for pick-several choices such as the app starter sets.
 */
export function tile({ title, text = '', meta = '', selected = false, disabled = false, onToggle = null, className = '' } = {}) {
  const btn = el('button', { type: 'button', class: `tc-tile${className ? ` ${className}` : ''}`, 'aria-pressed': String(Boolean(selected)), disabled }, [
    el('span', { class: 'tc-tile-check', 'aria-hidden': 'true' }),
    el('span', { class: 'tc-tile-title', text: title }),
    text ? el('span', { class: 'tc-tile-text', text }) : null,
    meta ? el('span', { class: 'tc-tile-meta', text: meta }) : null
  ]);
  btn.addEventListener('click', () => {
    const next = btn.getAttribute('aria-pressed') !== 'true';
    btn.setAttribute('aria-pressed', String(next));
    btn.classList.toggle('is-selected', next);
    onToggle?.(next);
  });
  btn.classList.toggle('is-selected', Boolean(selected));
  return btn;
}

/**
 * HeaderButton: the one button style for card and section headers (Carbon small ghost-like, 32px visual, a 44px hit
 * area on touch). Use it for every action in cardHeader / sectionHeader so they share height, padding and type.
 */
export function headerButton({ text, id = '', onClick = null, hidden = false, pressed = null, ariaLabel = '' } = {}) {
  return el('button', { type: 'button', class: 'tc-head-btn', id: id || null, hidden, text, onClick, 'aria-pressed': pressed === null ? null : String(pressed), 'aria-label': ariaLabel || null });
}

function header(kind, { title, titleId = '', actions = [] } = {}) {
  return el('div', { class: kind }, [
    el('h2', { class: 'tc-section-title', id: titleId || null, text: title }),
    el('div', { class: 'tc-head-actions' }, actions.filter(Boolean))
  ]);
}

/** CardHeader: title left, actions right, inside a card (Team notes, Status pulse). Actions are headerButton()s. */
export const cardHeader = (opts) => header('tc-card-head', opts);

/** SectionHeader: title left, actions right, for Home sections outside cards (Apps, Projects, Shortcuts). */
export const sectionHeader = (opts) => header('tc-section-head', opts);

/**
 * LinkPreview: the tile shown after an Admin pastes a link for a custom app or shortcut. Icon (a stored icon, else
 * the given fallback node), name, hostname and an optional note; `onClearIcon` adds a "use the standard icon" button.
 * `loading` shows a skeleton line. The name and description stay editable in the form's own fields.
 */
export function linkPreview({ name = '', hostname = '', note = '', iconUrl = '', fallback = null, themeColor = '', loading = false, onClearIcon = null } = {}) {
  const icon = el('span', { class: 'tc-link-preview-icon', 'aria-hidden': 'true' });
  if (themeColor && /^#[0-9a-f]{3,6}$/i.test(themeColor)) icon.style.setProperty('--tc-preview-tint', themeColor);
  if (iconUrl) {
    const img = el('img', { src: iconUrl, alt: '', width: '32', height: '32' });
    img.addEventListener('error', () => icon.replaceChildren(...(fallback ? [fallback] : [])));
    icon.append(img);
  } else if (fallback) icon.append(fallback);
  return el('div', { class: `tc-link-preview${loading ? ' is-loading' : ''}`, role: 'status', 'aria-live': 'polite' }, [
    icon,
    el('span', { class: 'tc-link-preview-body' }, loading
      ? [el('span', { class: 'tc-link-preview-name', text: 'reading the page…' }), el('span', { class: 'tc-link-preview-host', text: hostname })]
      : [
          el('span', { class: 'tc-link-preview-name', text: name || hostname }),
          el('span', { class: 'tc-link-preview-host', text: hostname }),
          note ? el('span', { class: 'tc-link-preview-note', text: note }) : null
        ]),
    !loading && iconUrl && onClearIcon ? el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs', text: 'Use standard icon', onClick: onClearIcon }) : null
  ]);
}

/**
 * Band: a full-width tinted strip inside a card, panel section or drawer, instead of a bordered grey box nested in
 * one (no inner border or radius). It bleeds to the parent's edges (the parent sets --tc-pad-x to its side padding)
 * and keeps that padding inside, so text lines up with the rest of the section.
 */
export function band(children = [], { className = '', label = '' } = {}) {
  return el('div', { class: `tc-band${className ? ` ${className}` : ''}`, role: label ? 'group' : null, 'aria-label': label || null }, children);
}

/**
 * matchPeople: the typeahead's matches for `query` among `people` ({ name, email }), name or email containing it
 * (case-insensitive), names starting with it first, at most `limit`. Pure, for tests.
 */
export function matchPeople(people = [], query = '', { limit = 8 } = {}) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];
  const hits = people.filter((p) => `${p.name || ''} ${p.email || ''}`.toLowerCase().includes(q));
  const rank = (p) => (String(p.name || '').toLowerCase().startsWith(q) || String(p.email || '').toLowerCase().startsWith(q) ? 0 : 1);
  return hits.sort((a, b) => rank(a) - rank(b) || String(a.name || a.email).localeCompare(String(b.name || b.email))).slice(0, limit);
}

/** A plausible email address (something@domain.tld), for the typeahead's "New user" option and inline errors. */
export const isEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(v || '').trim());

/**
 * Combobox: a text field with a listbox of suggestions (ARIA 1.2 combobox pattern). `input` is the field;
 * `getOptions(query)` returns [{ id, value, label, sub?, lead?, disabled?, note? }]. Arrow keys move through the
 * options (aria-activedescendant), Enter or a click picks one (`onSelect(option)`), Escape closes the list. The
 * number of suggestions is announced politely. Returns { element, input, close, refresh }.
 */
export function combobox({ input, getOptions, onSelect = null, label = 'Suggestions' } = {}) {
  const listId = nextId('tc-combo');
  const list = el('ul', { class: 'tc-combo-list', id: listId, role: 'listbox', 'aria-label': label, hidden: true });
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-controls', listId);
  input.setAttribute('autocomplete', 'off');
  const element = el('div', { class: 'tc-combo' }, [input, list]);
  let options = [];
  let active = -1;
  function paintActive() {
    [...list.children].forEach((li, i) => li.classList.toggle('is-active', i === active));
    const cur = list.children[active];
    if (cur) {
      input.setAttribute('aria-activedescendant', cur.id);
      cur.scrollIntoView?.({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  }
  function close() {
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    active = -1;
  }
  function pick(i) {
    const opt = options[i];
    if (!opt || opt.disabled) return;
    input.value = opt.value ?? input.value;
    close();
    onSelect?.(opt);
  }
  function refresh() {
    options = getOptions(input.value) || [];
    active = -1;
    list.replaceChildren(...options.map((o, i) => {
      const li = el('li', { class: `tc-combo-option${o.disabled ? ' is-disabled' : ''}`, id: `${listId}-${i}`, role: 'option', 'aria-selected': 'false', 'aria-disabled': o.disabled ? 'true' : null }, [
        o.lead || null,
        el('span', { class: 'tc-combo-text' }, [el('span', { class: 'tc-combo-label', text: o.label }), o.sub ? el('span', { class: 'tc-combo-sub', text: o.sub }) : null]),
        o.note ? el('span', { class: 'tc-state-pill tone-neutral', text: o.note }) : null
      ]);
      // mousedown, not click: the field keeps focus, so the list doesn't close before the pick lands.
      li.addEventListener('mousedown', (e) => { e.preventDefault(); pick(i); });
      return li;
    }));
    const open = options.length > 0 && document.activeElement === input;
    list.hidden = !open;
    input.setAttribute('aria-expanded', String(open));
    if (open) announce(`${options.length} suggestion${options.length === 1 ? '' : 's'}`);
  }
  input.addEventListener('input', refresh);
  input.addEventListener('focus', () => { if (input.value) refresh(); });
  input.addEventListener('blur', () => setTimeout(close, 120));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (list.hidden) refresh();
      if (!options.length) return;
      e.preventDefault();
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
      paintActive();
    } else if (e.key === 'Enter' && !list.hidden && active >= 0) {
      e.preventDefault();
      pick(active);
    } else if (e.key === 'Escape' && !list.hidden) {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  });
  return { element, input, close, refresh };
}

/** BackHeader: "← Back" and a title, for a sub-view inside a panel. Escape inside `scope` goes back too. */
export function backHeader({ title = '', onBack, scope = null, backText = 'Back' } = {}) {
  const btn = el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-sm tc-back-btn', 'aria-label': `${backText}${title ? ` from ${title}` : ''}`, onClick: () => onBack?.() }, [el('span', { 'aria-hidden': 'true', text: '← ' }), backText]);
  if (scope) scope.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); onBack?.(); } });
  return el('div', { class: 'tc-back-header' }, [btn, title ? el('h3', { class: 'tc-settings-section-title', text: title }) : null]);
}
