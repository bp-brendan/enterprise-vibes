import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { installDom } from './dom-shim.js';

const doc = installDom();
const ui = await import('../public/components.js');
const { emptyCopy, EMPTY_STATE_KEYS } = await import('../public/emptyStates.js');

const read = (f) => fs.readFile(new URL(`../public/${f}`, import.meta.url), 'utf8');
const [appJs, agentJs, componentsJs, stylesCss] = await Promise.all([read('app.js'), read('agentActions.js'), read('components.js'), read('styles.css')]);
const tick = () => new Promise((r) => setTimeout(r, 5));
const key = (node, k, extra = {}) => node.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...extra }));
const mount = (node) => { doc.body.appendChild(node); return node; };

/* ---------- DOM tests: one per component ---------- */

test('el: attributes, class, text, handlers; skips false/null; never parses HTML', () => {
  let clicked = 0;
  const b = ui.el('button', { class: 'x', text: '<b>hi</b>', disabled: false, title: null, onClick: () => clicked++ });
  assert.equal(b.className, 'x');
  assert.equal(b.textContent, '<b>hi</b>');
  assert.equal(b.hasAttribute('disabled'), false);
  assert.equal(b.hasAttribute('title'), false);
  b.click();
  assert.equal(clicked, 1);
});

test('disclosure / collapsibleSection: one button toggles aria-expanded, aria-controls and the body', () => {
  const states = [];
  const sec = mount(ui.collapsibleSection({ title: 'Colors', subtitle: 'Quick themes', children: [ui.el('p', { text: 'body' })], onToggle: (o) => states.push(o) }));
  const btn = sec.querySelector('button');
  const body = sec.children[1];
  assert.equal(btn.getAttribute('aria-expanded'), 'false');
  assert.equal(btn.getAttribute('aria-controls'), body.id);
  assert.equal(body.hidden, true, 'starts collapsed');
  assert.match(btn.textContent, /Colors/);
  btn.click();
  assert.equal(btn.getAttribute('aria-expanded'), 'true');
  assert.equal(body.hidden, false);
  assert.ok(sec.classList.contains('is-open'));
  sec.setOpen(false);
  assert.equal(body.hidden, true);
  assert.deepEqual(states, [true, false]);
  const open = ui.collapsibleSection({ title: 'Open', open: true });
  assert.equal(open.children[1].hidden, false);
});

test('toggleButton: label and aria-expanded follow the state', () => {
  const seen = [];
  const b = ui.toggleButton({ labels: ['Edit settings', 'Show summary'], controls: 'x1', onToggle: (o) => seen.push(o) });
  assert.equal(b.textContent, 'Edit settings');
  assert.equal(b.getAttribute('aria-expanded'), 'false');
  assert.equal(b.getAttribute('aria-controls'), 'x1');
  b.click();
  assert.equal(b.textContent, 'Show summary');
  assert.equal(b.getAttribute('aria-expanded'), 'true');
  b.setExpanded(false);
  assert.equal(b.textContent, 'Edit settings');
  assert.deepEqual(seen, [true]);
});

test('toggleButton with an icon: icon-only, named by its labels, the icon survives toggling', () => {
  const icon = ui.el('span', { class: 'tc-toggletip-icon', 'aria-hidden': 'true' });
  const b = ui.toggleButton({ labels: ['Why: Deploys to your group', 'Why: Deploys to your group'], icon, controls: 'x2' });
  assert.equal(b.getAttribute('aria-label'), 'Why: Deploys to your group');
  assert.equal(b.textContent, '');
  b.click();
  assert.equal(b.getAttribute('aria-expanded'), 'true');
  assert.equal(b.childNodes[0], icon);
  assert.equal(b.classList.contains('tc-stable-width'), false);
});

test('template tags: the "Deploys to your group" note opens on click only, floats over the card and closes by itself', () => {
  const src = appJs.slice(appJs.indexOf('let whySeq = 0;'), appJs.indexOf('/**\n * A small "Why?" link'));
  let outside = null; // the page's click listener, there only while the note is open
  const page = { addEventListener: (type, fn) => { outside = fn; }, removeEventListener: () => { outside = null; } };
  const whyTag = new Function('el', 'ui', 'iconSpan', 'CARBON_UI_ICONS', 'document', `${src}\nreturn whyTag;`)(ui.el, ui, () => ui.el('span'), {}, page);
  const tag = whyTag('Deploys to your group', 'Workplane fills its resource group input.');
  const deploy = ui.el('button', { type: 'button', text: 'Deploy' });
  mount(ui.el('div', {}, [tag, deploy]));
  const btn = tag.querySelector('button');
  const note = tag.querySelector('.tc-toggletip');
  const state = () => [note.hidden, btn.getAttribute('aria-expanded')];
  for (const type of ['mouseenter', 'mouseover', 'pointerenter', 'focus']) for (const n of [tag, btn]) n.dispatchEvent(new Event(type));
  assert.deepEqual(state(), [true, 'false'], 'hover and focus leave it closed');
  btn.click();
  assert.deepEqual(state(), [false, 'true']);
  btn.click();
  assert.deepEqual(state(), [true, 'false']);
  btn.click();
  const esc = new Event('keydown', { bubbles: true });
  esc.key = 'Escape';
  btn.dispatchEvent(esc);
  assert.deepEqual(state(), [true, 'false'], 'Escape closes it');
  btn.click();
  outside({ target: note });
  assert.deepEqual(state(), [false, 'true'], 'a click on the note keeps it');
  const leave = (to) => { const e = new Event('focusout', { bubbles: true }); e.relatedTarget = to; btn.dispatchEvent(e); };
  leave(tag.parentNode);
  assert.deepEqual(state(), [false, 'true'], 'so does focus landing on the card around it');
  leave(deploy);
  assert.deepEqual(state(), [true, 'false'], 'tabbing away closes it');
  btn.click();
  outside({ target: deploy });
  assert.deepEqual([...state(), outside], [true, 'false', null], 'a click elsewhere closes it');
  // Out of the flow, above the tags: opening it can't move the Deploy button under them, or cover it.
  assert.match(stylesCss, /\.tc-toggletip \{ position: absolute; bottom: calc\(100% \+ 4px\);/);
  assert.match(stylesCss, /\.tc-tag-group:has\(\.tc-tag-why\) \{ position: relative; \}/);
  assert.doesNotMatch(stylesCss, /\.tc-tag-why[^{]*(?:expanded|:hover)/, 'the tag keeps its size while the note is open');
  assert.doesNotMatch(src, /mouse(?:enter|over)|pointerenter/);
});

test('tabs: role=tab, aria-selected, roving tabindex, arrows/Home/End, tabpanel link, labels update', () => {
  const changes = [];
  const panel = ui.el('div');
  const t = ui.tabs({ items: [{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }, { key: 'c', label: 'C' }], value: 'a', panel, label: 'Sets', onChange: (k) => changes.push(k) });
  mount(t.element);
  const tabsEls = t.element.children;
  assert.equal(t.element.getAttribute('role'), 'tablist');
  assert.equal(t.element.getAttribute('aria-label'), 'Sets');
  assert.deepEqual(tabsEls.map((b) => b.getAttribute('role')), ['tab', 'tab', 'tab']);
  assert.deepEqual(tabsEls.map((b) => b.getAttribute('aria-selected')), ['true', 'false', 'false']);
  assert.deepEqual(tabsEls.map((b) => b.tabIndex), [0, -1, -1]);
  assert.equal(panel.getAttribute('role'), 'tabpanel');
  assert.equal(panel.getAttribute('aria-labelledby'), tabsEls[0].id);
  tabsEls[1].click();
  assert.equal(t.value, 'b');
  key(t.element, 'ArrowRight');
  assert.equal(t.value, 'c');
  assert.equal(doc.activeElement, tabsEls[2], 'focus follows the arrow');
  key(t.element, 'ArrowRight');
  assert.equal(t.value, 'a', 'wraps');
  key(t.element, 'End');
  assert.equal(t.value, 'c');
  key(t.element, 'Home');
  assert.equal(t.value, 'a');
  assert.deepEqual(changes, ['b', 'c', 'a', 'c', 'a']);
  t.select('b', { silent: true });
  assert.equal(changes.length, 5, 'silent select does not call onChange');
  t.setLabel('b', 'B (3)');
  assert.equal(tabsEls[1].textContent, 'B (3)');
  for (const [variant, cls] of [['tabs', 'tc-tab'], ['subtabs', 'tc-subtab'], ['switcher', 'tc-switch']]) {
    const t2 = ui.tabs({ variant, items: [{ key: 'x', label: 'X' }] });
    assert.ok(t2.element.children[0].classList.contains(cls));
    assert.ok(t2.element.classList.contains('tc-scroll-fade-x'), `${variant} scrolls sideways with ScrollFade (no "…")`);
  }
  assert.doesNotMatch(stylesCss, /\.tc-switch \{[^}]*text-overflow: ellipsis/, 'switcher labels are never cut short');
  assert.match(stylesCss, /\.tc-content-switcher \{[^}]*overflow-x: auto;[^}]*scroll-snap-type: x proximity/);
  assert.match(componentsJs, /btn\?\.scrollIntoView\?\.\(\{ block: 'nearest', inline: 'nearest' \}\)/, 'the active tab scrolls into view');
});

test('confirmButton: first click arms, second runs once; it disarms after the timeout, on Esc and on blur', async () => {
  let runs = 0;
  const b = mount(ui.confirmButton({ text: 'Delete skill', confirmText: 'Click again to delete', timeout: 20, onConfirm: async () => { runs++; } }));
  b.click();
  assert.equal(b.textContent, 'Click again to delete');
  assert.ok(b.classList.contains('is-armed'));
  assert.equal(runs, 0);
  b.click();
  await tick();
  assert.equal(runs, 1);
  assert.equal(b.textContent, 'Delete skill');
  assert.equal(b.disabled, false);
  b.click();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(b.textContent, 'Delete skill', 'times out');
  b.click();
  key(b, 'Escape');
  assert.equal(b.classList.contains('is-armed'), false, 'Esc disarms');
  b.click();
  b.dispatchEvent(new Event('blur'));
  assert.equal(b.classList.contains('is-armed'), false, 'blur disarms');
  assert.equal(runs, 1);
});

test('scrollFade: sets edge classes only toward hidden content, on both axes', () => {
  const y = ui.el('div');
  Object.assign(y, { scrollHeight: 500, clientHeight: 200, scrollTop: 0 });
  ui.scrollFade(y, { axis: 'y' });
  assert.ok(y.classList.contains('tc-scroll-fade-y'));
  assert.equal(y.classList.contains('has-more-top'), false);
  assert.ok(y.classList.contains('has-more-bottom'));
  y.scrollTop = 300;
  y.dispatchEvent(new Event('scroll'));
  assert.ok(y.classList.contains('has-more-top'));
  assert.equal(y.classList.contains('has-more-bottom'), false);
  const x = ui.el('div');
  Object.assign(x, { scrollWidth: 100, clientWidth: 100 });
  ui.scrollFade(x);
  assert.equal(x.classList.contains('has-more-left') || x.classList.contains('has-more-right'), false, 'content that fits gets no fade');
  // The CSS draws them with a mask (never an overlay that could catch clicks) at the same subtle strength.
  assert.match(stylesCss, /\.tc-scroll-fade-y:is\(\.has-more-top, \.has-more-bottom\) \{[^}]*mask-image/);
  assert.match(stylesCss, /\.tc-scroll-fade-x:is\(\.has-more-left, \.has-more-right\) \{[^}]*mask-image/);
});

test('scrollFade (horizontal): start shows only the right fade, middle both, end only the left; tolerant of fractions and RTL', () => {
  const row = ui.el('div');
  const at = (left) => {
    row.scrollLeft = left;
    row.dispatchEvent(new Event('scroll'));
    return [row.classList.contains('has-more-left'), row.classList.contains('has-more-right')];
  };
  Object.assign(row, { scrollWidth: 600, clientWidth: 300, scrollLeft: 0 });
  ui.scrollFade(row);
  assert.deepEqual(at(0), [false, true], 'start: no left fade by default');
  assert.deepEqual(at(0.6), [false, true], 'sub-pixel scroll is still the start');
  assert.deepEqual(at(150), [true, true], 'middle');
  assert.deepEqual(at(299.4), [true, false], 'end (fractional, rounded up)');
  assert.deepEqual(at(-150), [true, true], 'right-to-left rows scroll negative');
  // A tab row gets the same behaviour from ui.tabs.
  assert.ok(ui.tabs({ items: [{ key: 'a', label: 'A' }] }).element.classList.contains('tc-scroll-fade-x'));
});

test('filterChips: radiogroup with roving tabindex and arrow keys; hidden with one option', () => {
  const picks = [];
  const c = ui.filterChips({ options: [['all', 'All'], ['dev', 'Developer']], onChange: (v) => picks.push(v) });
  const row = c.element.children[0];
  assert.equal(row.getAttribute('role'), 'radiogroup');
  assert.equal(row.children[0].getAttribute('aria-checked'), 'true');
  key(row, 'ArrowRight');
  assert.equal(c.value, 'dev');
  assert.deepEqual(picks, ['dev']);
  assert.equal(ui.filterChips({ options: [['all', 'All']] }).element.hidden, true);
});

test('emptyState / errorState / skeletonLines: status role, text, at most one action, retry', async () => {
  let acted = 0;
  const e = ui.emptyState({ title: 'No projects yet', text: 'Start one.', action: { label: 'Start a project', onClick: () => acted++ } });
  assert.equal(e.getAttribute('role'), 'status');
  assert.equal(e.querySelectorAll('button').length, 1);
  e.querySelector('button').click();
  assert.equal(acted, 1);
  assert.ok(ui.emptyState({ text: 'x', compact: true }).classList.contains('is-compact'));
  let retried = 0;
  const err = ui.errorState({ title: 'Can’t load', onRetry: async () => { retried++; } });
  err.querySelector('button').click();
  await tick();
  assert.equal(retried, 1);
  assert.equal(ui.skeletonLines([50]).getAttribute('aria-hidden'), 'true');
});

test('lockBadge, switchField, actionRow, notice, keyRow', () => {
  assert.equal(ui.lockBadge(false), null);
  assert.equal(ui.lockBadge(true).textContent, 'Locked by Platform Team');
  const changes = [];
  const sw = ui.switchField({ label: 'Allow broadcast banners', help: 'Saved at once.', onChange: (on) => changes.push(on) });
  assert.equal(sw.input.getAttribute('role'), 'switch');
  const helpId = sw.input.getAttribute('aria-describedby');
  assert.ok(helpId && sw.querySelector(`#${helpId}`).textContent === 'Saved at once.');
  sw.input.checked = true;
  sw.input.dispatchEvent(new Event('change'));
  assert.deepEqual(changes, [true]);
  const save = ui.el('button', { text: 'Save' });
  const del = ui.el('button', { text: 'Delete' });
  const row = ui.actionRow({ start: [save, null], end: [del] });
  assert.equal(row.children[0].children[0], save, 'primary actions on the left');
  assert.ok(row.children[1].classList.contains('tc-action-row-end'), 'destructive action on the right');
  assert.equal(ui.actionRow({ start: [save] }).children.length, 1);
  const n = ui.notice({ tone: 'warning', title: 'Not applied', text: 'Bad file' });
  assert.ok(n.classList.contains('tc-info-callout') && n.classList.contains('is-warning'));
  assert.match(n.textContent, /Not applied.*Bad file/);
  const k = ui.keyRow({ label: 'laptop', meta: 'tc_mcp_ab · expires', status: { text: 'Not used yet', tone: 'idle' }, actions: [ui.el('button', { text: 'Revoke' })] });
  assert.ok(k.classList.contains('tc-token-row'));
  assert.ok(k.querySelector('.tc-agent-dot.is-idle'));
});

test('sortable: the whole item drags (explicit reorder lists add a visible handle); a press on an interactive child does not; cursors resolve per child', () => {
  assert.equal(ui.dragHandle, undefined, 'no drag-handle component');
  const tile = ui.el('a', { href: 'https://cloud.ibm.com', text: 'Code Engine' });
  ui.sortable(tile, { id: 'code-engine', type: 'application/x-tc-app', onReorder() {} });
  assert.equal(tile.getAttribute('draggable'), 'true');
  assert.ok(tile.classList.contains('tc-sortable'));
  assert.equal(tile.querySelector('svg'), null, 'no overlay icon');
  const row = ui.el('li', {}, [ui.el('input', { type: 'text' }), ui.el('span', { text: 'Apps' })]);
  ui.sortable(row, { id: 'apps', type: 'application/x-tc-layout', onReorder() {} });
  const press = (target) => { const e = new Event('pointerdown', { bubbles: true }); target.dispatchEvent(e); };
  press(row.querySelector('input'));
  assert.equal(row.getAttribute('draggable'), 'false', 'typing in a field never starts a drag');
  press(row.querySelector('span'));
  assert.equal(row.getAttribute('draggable'), 'true');
  // A press on the item arms the grab cursor only after a hold or movement; release disarms it.
  row.dispatchEvent(Object.assign(new Event('pointerdown', { bubbles: true }), { button: 0, clientX: 10, clientY: 10 }));
  assert.ok(!row.classList.contains('is-grab-armed'), 'no grab cursor on a plain press');
  row.dispatchEvent(Object.assign(new Event('pointermove', { bubbles: true }), { clientX: 20, clientY: 10 }));
  assert.ok(row.classList.contains('is-grab-armed'), 'moving while pressed shows the grab cursor');
  row.dispatchEvent(new Event('pointerup', { bubbles: true }));
  assert.ok(!row.classList.contains('is-grab-armed'), 'release puts the normal cursor back');
  // CSS: normal cursor on hover (no grab on the item), grabbing once armed or dragging, pointer over links/buttons,
  // text over fields; explicit drag handles grab on hover.
  assert.match(stylesCss, /\.tc-sortable \{ position: relative; \}/);
  assert.doesNotMatch(stylesCss, /\.tc-sortable \{[^}]*cursor: grab/);
  assert.match(stylesCss, /\.tc-sortable\.is-grab-armed, \.tc-sortable\.is-grab-armed \* \{ cursor: grabbing; \}/);
  assert.match(stylesCss, /body\.tc-is-dragging, body\.tc-is-dragging \*, \.tc-sortable\.is-dragging \{ cursor: grabbing; \}/);
  assert.match(stylesCss, /\.tc-sortable :is\(a\[href\], button, \[role="button"\], summary, \.tc-code-inline-copy, \.tc-copy-btn\) \{ cursor: pointer; \}/);
  assert.match(stylesCss, /\.tc-sortable :is\(input:not\(\[type="checkbox"\]\):not\(\[type="radio"\]\), textarea, \[contenteditable\], \.tc-copy-field-text\) \{ cursor: text; \}/);
  assert.doesNotMatch(stylesCss, /has-overlay-handle/);
  assert.match(stylesCss, /\.tc-drag-handle \{ cursor: grab; \}/);
});

test('sortable: the drag image is a clone of just the item (rounded pill or tile), never its row; cursor rule covers apps, projects and shortcuts', () => {
  const list = ui.el('div', {});
  const pill = ui.el('a', { href: 'https://cloud.ibm.com', class: 'tc-shortcut-pill', text: 'Console' });
  list.appendChild(pill);
  document.body.appendChild(list);
  ui.sortable(pill, { id: 's1', type: 'application/x-tc-shortcut', onReorder() {} });
  pill.getBoundingClientRect = () => ({ left: 10, top: 20, width: 120, height: 44 });
  pill.cloneNode = () => ui.el('a', { class: 'tc-shortcut-pill tc-sortable', text: 'Console' });
  let image = null;
  const e = new Event('dragstart', { bubbles: true });
  Object.assign(e, { clientX: 30, clientY: 40, dataTransfer: { setData() {}, setDragImage: (node, x, y) => { image = { node, x, y }; }, types: [] } });
  pill.dispatchEvent(e);
  assert.ok(image, 'a custom drag image is set');
  assert.ok(image.node.classList.contains('tc-drag-preview') && image.node.classList.contains('tc-shortcut-pill'), 'the image is the pill itself');
  assert.equal(image.node.parentNode?.className, 'tc-drag-preview-holder', 'on a transparent holder, not the row');
  assert.deepEqual([image.x, image.y], [20, 20], 'grabbed where the pointer pressed');
  assert.match(stylesCss, /\.tc-drag-preview-holder \{[^}]*background: transparent;/);
  pill.dispatchEvent(new Event('dragend', { bubbles: true }));
  // Apps, projects and shortcuts all drag through ui.sortable, so the hover/press cursor rule applies to each.
  for (const mime of ['application/x-tc-app', 'application/x-tc-project', 'application/x-tc-shortcut']) assert.ok(appJs.includes(`'${mime}'`), `${mime} uses attachDragReorder`);
  assert.doesNotMatch(stylesCss, /tc-shortcut-pill:active \{ cursor: grabbing/, 'no grabbing cursor on a plain click');
});

test('guard: every drag reorder uses ui.sortable with the shared handle', () => {
  assert.doesNotMatch(appJs, /addEventListener\('dragstart'/, 'drag wiring lives in components.js');
  assert.doesNotMatch(appJs, /⋮⋮/, 'no text drag glyphs');
  // The visible handle only sits in explicit reorder lists (layout, skills, custom apps, shortcuts), never on Home tiles.
  assert.equal((appJs.match(/dragHandle\(/g) || []).length, 5);
  for (const m of appJs.matchAll(/attachDragReorder\(/g)) {
    if (appJs.slice(m.index - 9, m.index) === 'function ') continue;
    const next = appJs.indexOf('attachDragReorder(', m.index + 1);
    const call = appJs.slice(m.index, Math.min(next < 0 ? Infinity : next, m.index + 1500));
    assert.match(call, /label: /, 'each sortable names its item for "Reorder <name>"');
  }
});

test('tile: a pressable card for pick-several choices', () => {
  const seen = [];
  const t = ui.tile({ title: 'Data & AI', text: 'Models, agents, data and governance.', meta: 'watsonx.ai · Code Engine', onToggle: (on) => seen.push(on) });
  assert.equal(t.getAttribute('aria-pressed'), 'false');
  t.click();
  assert.equal(t.getAttribute('aria-pressed'), 'true');
  assert.ok(t.classList.contains('is-selected'));
  t.click();
  assert.deepEqual(seen, [true, false]);
});

test('cardHeader / sectionHeader: title left, actions right, every action a headerButton', () => {
  const edit = ui.headerButton({ text: 'Edit', id: 'x-edit' });
  const card = ui.cardHeader({ title: 'Team notes', titleId: 'x-h', actions: [edit, null] });
  assert.ok(card.classList.contains('tc-card-head'));
  assert.equal(card.children[0].tagName, 'H2');
  assert.ok(card.children[1].classList.contains('tc-head-actions'));
  assert.equal(edit.className, 'tc-head-btn');
  const sec = ui.sectionHeader({ title: 'Apps', actions: [ui.headerButton({ text: 'Manage apps' })] });
  assert.ok(sec.classList.contains('tc-section-head'));
  assert.equal(ui.headerButton({ text: 'Show all', pressed: false }).getAttribute('aria-pressed'), 'false');
});

test('guard: every header button on Home is one size and style (tc-head-btn inside tc-head-actions)', async () => {
  const html = await read('index.html');
  let heads = 0;
  for (const m of html.matchAll(/<div class="tc-(?:card|section)-head">/g)) {
    // The head block, up to its matching </div>.
    let depth = 0;
    let end = m.index;
    const re = /<div\b|<\/div>/g;
    re.lastIndex = m.index;
    for (let t = re.exec(html); t; t = re.exec(html)) {
      depth += t[0] === '</div>' ? -1 : 1;
      if (depth === 0) { end = t.index; break; }
    }
    const block = html.slice(m.index, end);
    heads += 1;
    for (const b of block.matchAll(/<button\b[^>]*>/g)) {
      assert.match(b[0], /class="tc-head-btn"/, `header button uses the one header style: ${b[0]}`);
      assert.ok(block.indexOf('<div class="tc-head-actions">') < b.index, 'inside tc-head-actions');
    }
  }
  assert.ok(heads >= 5, 'Team notes, Status pulse, Apps, Projects and Shortcuts headers');
  // One height, padding, type and radius; a 44px hit area on touch; actions wrap under the title when narrow.
  assert.match(stylesCss, /\.tc-head-btn \{[^}]*height: 32px;[^}]*padding: 0 0\.75rem;[^}]*font-size: 0\.8rem;/);
  assert.match(stylesCss, /@media \(pointer: coarse\) \{ \.tc-head-btn::after/);
  assert.match(stylesCss, /\.tc-card-head, \.tc-section-head \{[^}]*flex-wrap: wrap;/);
  assert.doesNotMatch(appJs, /tc-section-actions|tc-card-head-actions/);
});

test('toast: message, one action, live region host', () => {
  const host = mount(ui.el('div', { hidden: true }));
  let retried = 0;
  ui.toast(host, 'Saved', { action: { label: 'Retry', onClick: () => retried++ } });
  assert.equal(host.hidden, false);
  assert.match(host.textContent, /Saved/);
  host.querySelector('button').click();
  assert.equal(retried, 1);
});

test('createDrawer: one shell; opens at the top, focuses close, traps Tab, gives focus back on close', async () => {
  const opener = mount(ui.el('button', { text: 'Open' }));
  const drawer = mount(ui.el('aside', { hidden: true }));
  const backdrop = mount(ui.el('div', { hidden: true }));
  const title = drawer.appendChild(ui.el('h2'));
  const subtitle = drawer.appendChild(ui.el('p'));
  const closeBtn = drawer.appendChild(ui.el('button', { text: '✕' }));
  const body = drawer.appendChild(ui.el('div'));
  const shell = ui.createDrawer({ drawer, backdrop, body, title, subtitle, closeBtn });
  opener.focus();
  body.scrollTop = 120;
  let last = null;
  shell.open('team', 'Team', 'Members', 460, (b) => { last = b.appendChild(ui.el('button', { text: 'Last' })); });
  assert.equal(shell.key, 'team');
  assert.equal(drawer.hidden, false);
  assert.equal(title.textContent, 'Team');
  assert.equal(body.scrollTop, 0, 'opens at the top');
  assert.equal(doc.activeElement, closeBtn);
  assert.ok(body.classList.contains('tc-scroll-fade-y'), 'drawer body gets the vertical scroll fade');
  last.focus();
  key(drawer, 'Tab');
  assert.equal(doc.activeElement, closeBtn, 'Tab wraps to the first control');
  shell.close();
  assert.equal(shell.key, null);
  assert.equal(doc.activeElement, opener, 'focus returns to the opener');
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(drawer.hidden, true);
});

/* ---------- Empty states: every listed widget has friendly, role-aware copy ---------- */

test('every empty widget renders an EmptyState with non-empty, plain copy for Admins and members', () => {
  const widgets = ['projects', 'notes', 'status', 'activity', 'agentRequestsPending', 'agentActions', 'broadcastHistory', 'teamCatalog', 'catalogNoMatch', 'teamSkills', 'starterSkills', 'mcpKeys', 'apps', 'shortcuts', 'teamSearch', 'sandboxes'];
  for (const w of widgets) assert.ok(EMPTY_STATE_KEYS.includes(w), `${w} is a known empty state`);
  for (const k of EMPTY_STATE_KEYS) {
    for (const admin of [true, false]) {
      for (const ctx of [{}, { query: 'zzz' }, { mode: 'one-click' }, { readOnly: true }]) {
        const copy = emptyCopy(k, { admin, ...ctx });
        assert.ok(copy.text && copy.text.trim().length > 10, `${k} (${admin ? 'Admin' : 'member'}) has text`);
        assert.doesNotMatch(copy.text, /Team Console/i, `${k}: product name is Workplane`);
        assert.ok((copy.text.match(/!/g) || []).length === 0, `${k}: calm tone, no exclamation marks`);
        assert.ok(copy.text.split(/(?<=[.?])\s/).length <= 3, `${k}: short`);
        const node = ui.emptyState({ title: copy.title, text: copy.text, action: copy.actionLabel ? { label: copy.actionLabel, onClick() {} } : null });
        assert.ok(node.textContent.includes(copy.text));
        assert.ok(node.querySelectorAll('button').length <= 1, `${k}: at most one action`);
      }
    }
    assert.ok(new RegExp(`emptyView\\('${k}'|emptyCopy\\('${k}'`).test(appJs + agentJs), `app uses the ${k} empty state`);
  }
  // Role-aware where the roles differ.
  assert.notEqual(emptyCopy('teamCatalog', { admin: true }).text, emptyCopy('teamCatalog', { admin: false }).text);
  assert.match(emptyCopy('teamCatalog', { admin: false }).text, /Ask an Admin/);
  assert.match(emptyCopy('notes', { readOnly: true }).text, /Only Admins/);
  assert.match(emptyCopy('catalogNoMatch', { mode: 'one-click' }).text, /one click deploy/i);
  assert.match(emptyCopy('status').text, /each time Home loads/);
});

/* ---------- Guards: no hand-rolled copies of a component outside components.js ---------- */

/** Name of the top-level function a match sits in, for the allowlists below. */
function enclosingFunction(src, index) {
  return [...src.slice(0, index).matchAll(/^(?:export )?(?:async )?function (\w+)/gm)].at(-1)?.[1] || '';
}

test('guard: aria-expanded toggles come from components.js (popovers and the combobox are allowlisted)', () => {
  // Popovers and menus are not disclosures: they open over the page and close on outside click.
  const ALLOW = {
    closeViewMenu: 'role chip view menu (popover menu)',
    openViewMenu: 'role chip view menu (popover menu)',
    attachSkillPicker: 'slash-command combobox (aria-expanded belongs on the input)',
    closeAiPopover: 'AI usage popover',
    closeProjectStatusPopover: 'project status popover (aria-haspopup=dialog)',
    openProjectStatusPopover: 'project status popover (aria-haspopup=dialog)',
    renderProjects: 'project status pill that opens the status popover',
    wireEvents: 'AI usage meter popover button'
  };
  for (const [name, src] of [['app.js', appJs], ['agentActions.js', agentJs]]) {
    for (const m of src.matchAll(/aria-expanded/g)) {
      const fn = enclosingFunction(src, m.index);
      assert.ok(ALLOW[fn], `${name}: hand-rolled aria-expanded in ${fn || 'top level'}; use ui.disclosure / ui.collapsibleSection / ui.toggleButton`);
    }
  }
  assert.doesNotMatch(appJs, /el\('details'/, 'every expandable bar is a button');
  assert.doesNotMatch(appJs + stylesCss, /tc-settings-fold|foldSections/, 'one kind of collapsible section');
});

test('guard: two-click confirms are ui.confirmButton; no window.confirm', () => {
  for (const src of [appJs, agentJs]) {
    assert.doesNotMatch(src, /dataset\.confirm/);
    assert.doesNotMatch(src, /\bconfirm\(/);
    for (const m of src.matchAll(/'Click again[^']*'/g)) {
      const line = src.slice(src.lastIndexOf('\n', m.index) + 1, src.indexOf('\n', m.index));
      assert.match(line, /confirmText:/, `"${m[0]}" belongs to a ui.confirmButton`);
    }
  }
});

test('guard: one drawer shell, one tabs builder, one notice, one empty state', () => {
  for (const src of [appJs, agentJs]) {
    assert.doesNotMatch(src, /trapDrawerFocus|const FOCUSABLE|drawerOpener/, 'the drawer shell is ui.createDrawer');
    assert.doesNotMatch(src, /role: 'tab'|'tablist'/, 'tabs come from ui.tabs');
    assert.doesNotMatch(src, /class: 'tc-info-callout/, 'callouts are ui.notice');
    assert.doesNotMatch(src, /class: '[^']*tc-empty-state/, 'empty widgets use ui.emptyState / ui.errorState');
    assert.doesNotMatch(src, /class: 'tc-token-row'/, 'key rows are ui.keyRow');
    assert.doesNotMatch(src, /function updateTopFade|has-more-top/, 'vertical fades are ui.scrollFade');
  }
  // The only dialog role outside the drawer markup is the status popover.
  for (const m of appJs.matchAll(/role: 'dialog'/g)) assert.equal(enclosingFunction(appJs, m.index), 'openProjectStatusPopover');
  assert.equal((appJs.match(/\$\('tc-drawer'\)/g) || []).length, 1, 'app.js wires the drawer markup once');
  assert.match(componentsJs, /export function createDrawer\(/);
});

test('components.js is served with the cache-busting version like the other modules', async () => {
  const server = await fs.readFile(new URL('../src/server.js', import.meta.url), 'utf8');
  assert.match(server, /'components\.js', 'emptyStates\.js', 'activityText\.js', 'starterNotes\.js', 'notificationsPanel\.js', 'notificationEvents\.js', 'memberCapabilities\.js'\]/);
  assert.match(server, /\|components\|emptyStates\|activityText\|starterNotes\|notificationsPanel\|notificationEvents\|memberCapabilities\)\\\.js';/);
  assert.match(appJs, /from '\.\/components\.js';/);
  assert.doesNotMatch(componentsJs, /\.innerHTML\s*=/, 'components never parse HTML');
});

test('copy lint: feature names are lowercase mid-sentence in UI strings (sentence case only at the start)', () => {
  const TERMS = ['Team skills?', 'Team Skills?', 'Starter [Ss]kills?', 'Team [Nn]otes', 'Team [Cc]atalog', 'Status [Pp]ulse', 'Self-destruct timers?', 'Agent requests', 'Demo [Mm]ode', 'One click deploy', 'Broadcast banners?', 'Agent actions', 'Connected agents'];
  const midSentence = new RegExp(`[a-z0-9,;)] (?:${TERMS.join('|')})\\b`);
  const titleCase = /\b(?:Team Skills?|Team Notes|Team Catalog|Status Pulse|Starter Skills?|Demo Mode)\b/;
  const bad = [];
  for (const [name, src] of [['app.js', appJs], ['agentActions.js', agentJs], ['emptyStates.js', emptyCopy.toString() + EMPTY_STATE_KEYS.map((k) => emptyCopy(k, {}).text).join('\n')]]) {
    for (const m of src.matchAll(/'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g)) {
      const str = m[0];
      if (midSentence.test(str) || titleCase.test(str)) bad.push(`${name}: ${str.slice(0, 90)}`);
    }
  }
  assert.deepEqual(bad, [], 'write "team notes", "team catalog", "status pulse"… in running text; "Team notes" only to start a sentence or label');
});

test('Start a project: members get the Team catalog (with import) only; IBM Cloud catalog is Admin-only', () => {
  assert.match(appJs, /isAdmin\(\) \? \{ key: 'ibm', label: 'IBM Cloud catalog' \} : null/);
  assert.match(appJs, /async function loadPublic\(\{ append = false \} = \{\}\) \{\n\s*if \(!isAdmin\(\)\) return;/);
});

test('Customize has no header gear: Admin view → Customize is the entry, and the header keeps no empty slot for it', async () => {
  const html = await (await import('node:fs/promises')).readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /tc-btn-settings|tc-icon-settings/);
  assert.doesNotMatch(appJs, /tc-btn-settings/);
  assert.match(appJs, /const customizeBtn = el\('button', \{ type: 'button', class: 'tc-view-option tc-view-action' \}/);
  assert.match(appJs, /el\('span', \{ class: 'tc-view-option-title', text: 'Customize' \}\)/);
  assert.match(appJs, /customizeBtn\.addEventListener\('click', \(\) => \{ closeViewMenu\(\); openSettingsDrawer\(\); \}\);/);
  assert.match(appJs, /customizeBtn\.tabIndex = adminOn \? 0 : -1;/, 'keyboard reachable in Admin view');
  assert.match(appJs, /function createSettingsLink\(/, 'in-page links still open Customize');
});

test('copyButton: code blocks and inline code in notes and chat copy their exact text, with Copied feedback and an announcement', () => {
  assert.match(componentsJs, /export function copyButton\(/);
  assert.match(componentsJs, /export function codeBlock\(/);
  assert.match(componentsJs, /export function copyableCode\(/);
  assert.match(componentsJs, /'aria-live': 'polite'/);
  assert.match(componentsJs, /navigator\.clipboard\.writeText\(String\(text\)\)/);
  assert.match(appJs, /container\.appendChild\(ui\.copyableCode\(tok\.slice\(1, -1\)\)\);/, 'inline code (renderMarkdownInto: notes and chat)');
  assert.match(appJs, /container\.appendChild\(ui\.codeBlock\(code\.join\('\\n'\)\)\);/, 'fenced code blocks');
  assert.match(appJs, /await ui\.copyToClipboard\(text\)/, 'copyText (prompts, URLs, keys) uses the same copy');
});

test('the Ask skill row ends with a Manage skills chip for people who can manage skills', () => {
  assert.match(appJs, /if \(canManageSkills\(\)\) row\.appendChild\(manageSkillsChip\(\)\);\n\s*updateScrollFade\(row\);/);
  assert.match(appJs, /const canManageSkills = \(\) => isAdmin\(\);/);
  assert.match(appJs, /openConnectAiDrawer\('team'\)/);
});

test('view switch after an Admin edit: the reload waits for in-flight saves and re-derives Home from current config', () => {
  assert.match(appJs, /async function loadWorkspace\(\) \{[\s\S]{0,200}await settleSaves\(\);/);
  assert.match(appJs, /async function switchView\(target\) \{[\s\S]*?await loadWorkspace\(\);/);
  assert.match(appJs, /pendingSaves\.add\(pending\);/);
  assert.match(appJs, /pendingSaves\.delete\(pending\);\n\s*settle\(\);/, 'every save leaves the pending set, success or failure');
  assert.match(appJs, /const shortcuts = \(state\.config\?\.shortcuts \|\| \[\]\)\.filter\(\(s\) => admin \|\| !s\.adminOnly\);/, 'User view hides Admin-only shortcuts');
  assert.match(appJs, /refreshSharedState\(\); \} \}, 60_000\)/, 'other sessions pick changes up on the minute poll');
  assert.match(appJs, /function sortByOrder\(items, orderIds\)[\s\S]*?Number\.MAX_SAFE_INTEGER/, 'items missing from a personal order are appended');
});

test('Ask placeholders lead with the skill hint, skip IBM jargon, and have a short form for narrow screens', async () => {
  const html = await (await import('node:fs/promises')).readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /placeholder="Ask anything, or type \/ for a skill, @ for a project, app or person" data-placeholder-short="Ask, or type \/ for skills, @ to search"/);
  assert.doesNotMatch(html, /DAs|deployable architectures|Schematics/);
  assert.match(appJs, /function syncAskPlaceholder\(\)/);
  assert.match(appJs, /narrowPlaceholder\(\) \? 'Ask, or type \/ for skills, @ to search'/);
});

test('Manage team: People and Invite tabs, last-Admin guard, one agents line to Access, compact footer, access-group links, revoke', () => {
  const start = appJs.indexOf('function openTeamDrawer(');
  const drawer = appJs.slice(start, appJs.indexOf('\n/* ', start + 10));
  assert.match(drawer, /placeholder: 'Filter by name, email or role'/);
  assert.match(drawer, /items: admin \? \[\{ key: 'people', label: peopleLabel\(\) \}, \.\.\.\(withAccess \? \[\{ key: 'signin', label: 'Sign-in' \}\] : \[\]\), \{ key: 'invite', label: 'Invite' \}\] : \[\{ key: 'people', label: peopleLabel\(\) \}\]/, 'members see People only; Admins also Sign-in with passkeys');
  assert.match(drawer, /const withAccess = admin && byPasskey\(\);/);
  assert.match(drawer, /const peopleLabel = \(\) => `People \(\$\{\(state\.team\?\.members \|\| \[\]\)\.length\}\)`/);
  assert.match(appJs, /function openTeamDrawer\(\{ tab = 'people', focusEmail = '', capability = '' \} = \{\}\)/);
  assert.match(drawer, /drawMembers\(\);\n\s*showTeamTab\('people'\);/, 'a successful invite returns to People');
  assert.match(drawer, /const lastAdminReason = "The last Admin can't be demoted or removed";/);
  assert.match(drawer, /disabled: busy \|\| fixed \|\| lastAdmin/);
  assert.match(drawer, /disabled: busy \|\| lastAdmin/);
  assert.doesNotMatch(drawer, /Connected agents \(/, 'no agents section in Manage team');
  assert.doesNotMatch(drawer, /text: ag\.lastClientName/, 'no raw "mcp" client tags');
  // One place manages access: Manage team summarizes and links to Work with AI → Access (no second set of controls).
  assert.match(drawer, /text: 'Manage in Work with AI → Access', onClick: \(\) => openConnectAiDrawer\('access'\)/);
  assert.doesNotMatch(drawer, /agentRows\(/);
  const rows = appJs.slice(appJs.indexOf('async function renderAccessTab('), appJs.indexOf('\nfunction openConnectAiDrawer('));
  assert.match(rows, /agentClientFor\(t\.lastClientName, t\.clientName, t\.label\)/, 'known clients only, as icon + product name');
  assert.match(rows, /t\.access === 'write' \? 'Read and write' : 'Read-only'/);
  assert.match(rows, /expiryInfo\(t\.expiresAt/);
  assert.match(rows, /confirmText: 'Click again to revoke'/);
  assert.match(rows, /api\(`\/api\/mcp-tokens\/\$\{encodeURIComponent\(t\.id\)\}`, \{ method: 'DELETE' \}\)/);
  assert.match(rows, /text: oauthRow \? 'Signed in' : 'Key'/, 'type badge');
  assert.match(drawer, /'IAM users ↗'/);
  assert.match(drawer, /https:\/\/cloud\.ibm\.com\/iam\/groups\/\$\{encodeURIComponent\(id\)\}/);
  assert.match(appJs, /'Backed by IAM access groups \(Users & Admins\)'/);
});

test('disclosure bodies use the helper text size by default (skills explainer and every other expandable)', async () => {
  const css = await (await import('node:fs/promises')).readFile(new URL('../public/styles.css', import.meta.url), 'utf8');
  assert.match(componentsJs, /class: `tc-disclosure-body\$\{bodyClass \? ` \$\{bodyClass\}` : ''\}`/);
  assert.match(css, /\.tc-disclosure-body:not\([^)]*\) \{ font-size: 0\.79rem; line-height: 1\.45;/);
});

test('reorderable rows: toggle and name left, handle and Move up / Move down (44px, labelled) right', async () => {
  const css = await (await import('node:fs/promises')).readFile(new URL('../public/styles.css', import.meta.url), 'utf8');
  assert.match(componentsJs, /export function reorderControls\(/);
  assert.match(componentsJs, /'aria-label': `Move \$\{label\} \$\{dir\}`/);
  assert.match(componentsJs, /disabled: disabled \|\| \(dir === 'up' \? index <= 0 : index >= total - 1\)/);
  assert.match(css, /\.tc-reorder-btn \{ min-width: 44px; min-height: 44px;/);
  assert.match(appJs, /el\('label', \{ class: 'tc-skill-card-toggle' \}[\s\S]{0,400}\]\),\n\s*orderControls\n/, 'skills: order controls come after the toggle and name');
  assert.ok((appJs.match(/ui\.reorderControls\(/g) || []).length >= 3, 'skills, custom apps and shortcuts share it');
});

test('unsaved changes: explicit-save panels ask (in page) before closing, switching Customize tabs or opening another drawer; beforeunload only while dirty', () => {
  assert.match(componentsJs, /export function unsavedPrompt\(/);
  assert.match(componentsJs, /role: 'alertdialog'/);
  assert.match(componentsJs, /You have unsaved changes in \$\{section\}\./);
  assert.match(componentsJs, /text: 'Keep editing'/);
  assert.doesNotMatch(appJs, /window\.confirm\(|[^.\w]confirm\(['"`]/, 'never window.confirm');
  assert.match(appJs, /function closeOverlays\(\) \{\n\s*if \(drawerReturn\) \{[\s\S]*?\n  \}\n\s*guardUnsaved\(/, 'X, Escape and the overlay all go through closeOverlays');
  assert.match(appJs, /if \(state\.activeDrawer && isDirty\(\)\) \{\n\s*guardUnsaved\(\(\) => openDrawer\(/);
  assert.match(appJs, /'data-dirty-section': 'Customize'/);
  assert.match(appJs, /'data-dirty-section': 'the skill editor'/);
  assert.match(appJs, /'data-dirty-section': 'the template inputs'/);
  assert.match(appJs, /guardUnsaved\(\(\) => \{ tabs\.select\(key, \{ silent: true \}\); selectTab\(key\); \}\)/);
  assert.match(appJs, /window\.addEventListener\('beforeunload', \(e\) => \{\n\s*if \(!isDirty\(\) && !keptPanel\?\.dirty\.section && !state\.notesEditing\) return;/);
});

test('loading skeletons: shared helpers that wait ~150ms and stop pulsing for reduced motion; every fetch-driven panel uses one', async () => {
  const fsp = await import('node:fs/promises');
  const css = await fsp.readFile(new URL('../public/styles.css', import.meta.url), 'utf8');
  const agentJs = await fsp.readFile(new URL('../public/agentActions.js', import.meta.url), 'utf8');
  for (const name of ['skeletonLines', 'skeletonTile', 'skeletonCardHeader', 'skeletonList', 'skeletonTable', 'skeletonForm', 'skeletonChips']) {
    assert.match(componentsJs, new RegExp(`export function ${name}\\(`));
  }
  assert.match(css, /\.tc-skel-wrap \{ visibility: hidden; animation: tc-skel-appear 0s linear 150ms forwards; \}/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{ \.tc-skel \{ animation: none; \} \}/);
  // Guard: an open*/render* function that GETs from /api shows a skeleton first, unless allowlisted with a reason.
  const ALLOW = {
    openChatDrawer: 'loads a skill on demand inside a sent message; the chat shows its typing indicator',
    openConnectAiDrawer: 'fetches only the MCP key count for a tab badge; the panels themselves (renderAccessTab, renderSkillsTab) show skeletons',
    openProjectOutputsDrawer: 'fetches only the notices strip, hidden until it arrives; the Architecture preview shows its own skeleton'
  };
  const missing = [];
  for (const chunk of appJs.split(/\n(?=(?:async )?function )/)) {
    const m = chunk.match(/^(?:async )?function (\w+)/);
    if (!m || !/^(open|render)/.test(m[1])) continue;
    if (/api\((['`])\/api\/[^'`]*\1\)/.test(chunk) && !/skeleton\w*\(/.test(chunk) && !ALLOW[m[1]]) missing.push(m[1]);
  }
  assert.deepEqual(missing, [], 'add a ui.skeleton*() before the data arrives, or allowlist with a reason');
  assert.match(agentJs, /wrap\.replaceChildren\(ui\.skeletonList\(\{ rows: 3 \}\)\);/, 'agent requests');
  for (const fn of ['renderSkillsTab', 'renderAccessTab']) {
    const start = appJs.indexOf(`async function ${fn}(`);
    assert.match(appJs.slice(start, start + 1500), /ui\.skeleton(List|Chips)\(/, fn);
  }
});

test('Manage team: a successful add returns to the cleared list with the new row highlighted and tagged New; a failure stays with an inline error', () => {
  const start = appJs.indexOf('function openTeamDrawer(');
  const drawer = appJs.slice(start, appJs.indexOf('\n/* ', start + 10));
  assert.match(drawer, /recentlyAdded\.set\(submittedEmail\.toLowerCase\(\), Date\.now\(\)\);\n\s*teamQuery = '';\n\s*searchIn\.value = '';\n\s*emailIn\.value = '';\n\s*drawMembers\(\);/);
  assert.match(drawer, /showToast\(`Added \$\{who\} as \$\{selectedRole === 'admin' \? 'Admin' : 'User'\}`\)/);
  assert.match(drawer, /isNew \? el\('span', \{ class: 'tc-tag tc-tag-blue', text: 'New' \}\) : null/);
  assert.match(drawer, /addError\.replaceChildren\(ui\.notice\(\{ tone: 'warning', title: 'Not added'/);
  assert.match(drawer, /scrollTo\?\.\(\{ top: 0 \}\)/);
});

test('Customize → AI → Agent actions: next-steps notices for write keys and high-impact actions, and a no-write-keys status', async () => {
  const agentJs = await (await import('node:fs/promises')).readFile(new URL('../public/agentActions.js', import.meta.url), 'utf8');
  assert.match(agentJs, /HIGH_IMPACT_ACTIONS = \['start_project_from_team_catalog', 'post_broadcast', 'clear_broadcast'\]/);
  assert.match(agentJs, /Agents still use read-only keys\. Create a write key in Work with AI → Connect \(1 or 7 days\) and give it to your agent\./);
  assert.match(agentJs, /Consider 'Needs approval' for actions that create IBM Cloud resources/);
  assert.match(agentJs, /text: 'Use Needs approval'/);
  assert.match(agentJs, /for \(const k of risky\) selects\[k\]\.value = 'approval';/);
  assert.match(agentJs, /keyStatus\.textContent = 'No write keys yet';/);
  assert.match(agentJs, /preferWriteKey = true; h\.openConnectAiDrawer\?\.\('connect'\);/);
  assert.match(agentJs, /el\('option', \{ value: 'write', text: 'Write: agent actions \(1 or 7 days\)', selected: write \}\)/, 'the write key type is preselected');
  assert.match(agentJs, /enabledChk\.addEventListener\('change', drawNextSteps\);/);
  assert.match(agentJs, /closest\('\.tc-info-callout'\)\?\.remove\(\)/, 'dismissible');
  assert.match(appJs, /initAgentUi\(\{[^}]*openConnectAiDrawer \}\)/);
});

test('band: a tinted strip with no inner border, used for the AI allowance estimate and the font preview', () => {
  const b = ui.band([ui.el('p', { text: 'x' })], { className: 'tc-cap-math', label: 'Estimate' });
  assert.equal(b.className, 'tc-band tc-cap-math');
  assert.equal(b.getAttribute('aria-label'), 'Estimate');
  assert.match(stylesCss, /\.tc-band,[\s\S]*?border: 0;\s*border-radius: 0;/);
  assert.match(appJs, /uiBand\(\[\n\s*el\('div', \{ class: 'tc-cap-bar'/);
  assert.match(appJs, /className: 'tc-font-preview'/);
  assert.doesNotMatch(appJs, /head: \[el\('span', \{ text: 'Audit log' \}\)\]/, 'repo events live in Activity');
});

test('linkPreview: icon or fallback, name, host, note; loading state', () => {
  const fallback = ui.el('span', { class: 'fb' });
  const t = ui.linkPreview({ name: 'Acme', hostname: 'acme.example', note: 'Using the standard icon.', fallback });
  assert.equal(t.getAttribute('role'), 'status');
  assert.match(t.textContent, /Acme.*acme\.example.*standard icon/);
  assert.ok(t.querySelector('.fb'));
  assert.match(ui.linkPreview({ hostname: 'a.example', loading: true }).textContent, /reading the page/);
});

test('empty Admin Home: one-click use-case tiles with Undo; apps cap at two rows then scroll sideways', () => {
  assert.match(appJs, /Pick the use case closest to your team — we’ll add its apps\. You can change or undo it anytime\./);
  const home = appJs.slice(appJs.indexOf('function renderStarterSets('), appJs.indexOf('function renderApps()'));
  assert.match(home, /starterSetPreview\(set, byId\)/, 'first app icons + "+N more"');
  assert.match(home, /class: 'tc-starter-see'[^\n]*openAppsDrawer\('ibm', \{ category: set\.category \}\) \}, \[starterSetPreview/, 'the app icons open Manage apps filtered to the use case');
  assert.doesNotMatch(home, /text: 'See apps'/);
  assert.match(home, /saveAppsWithUndo\(withAppsAdded\(state\.config\?\.apps \|\| \[\], set\.apps\)/);
  assert.match(appJs, /action: \{ label: 'Undo', onClick: \(\) => saveConfigPatch\(\{ apps: before \}/, 'a toast offers Undo');
  assert.doesNotMatch(appJs, /appStarter\b|tc-apps-from|Start from a use case/, 'no "From <use case> · Change" line and no second picker');
  assert.match(appJs, /grid\.appendChild\(renderStarterSets\(allApps\)\)/);
  assert.match(appJs, /const APP_ROWS_CAP = 2;/);
});

test('el() refuses a plain object child instead of printing "[object Object]"', () => {
  assert.throws(() => ui.el('div', {}, [{ element: ui.el('span') }]), /not a Node/);
  const chips = ui.filterChips({ options: [['all', 'All'], ['people', 'People']] });
  const box = ui.el('div', {}, [chips.element, 3]);
  assert.ok(!box.textContent.includes('[object Object]'));
});

test('Activity drawer: filter chips appended as a node, plain labels, Admin actor links open Manage team', () => {
  const drawer = appJs.slice(appJs.indexOf('function openActivityDrawer'), appJs.indexOf('function outOfTokensActions'));
  for (const m of drawer.matchAll(/ui\.filterChips\(\{[\s\S]*?\}\)(\.element)?/g)) assert.ok(m[1], 'filterChips() must append .element');
  assert.ok(!/Rollback…/.test(drawer));
  assert.match(drawer, /openTeamMember\(/);
  assert.match(appJs, /function openTeamDrawer\(\{ tab = 'people', focusEmail = '', capability = '' \} = \{\}\)/);
  assert.match(appJs, /isn’t on the team anymore/);
  assert.match(appJs, /scrollIntoView\?\.\(\{ block: 'center'/);
});

test('filtersUseful: catalog filter chips only with 6+ items that a filter actually splits', () => {
  const oc = (n, k) => Array.from({ length: n }, (_, i) => ({ oneClick: i < k }));
  const pred = { predicates: [(d) => Boolean(d.oneClick)] };
  assert.equal(ui.filtersUseful(oc(1, 1), pred), false, 'one template: just the list');
  assert.equal(ui.filtersUseful(oc(5, 2), pred), false, 'fewer than 6');
  assert.equal(ui.filtersUseful(oc(8, 8), pred), false, 'every item one click: the filter changes nothing');
  assert.equal(ui.filtersUseful(oc(8, 0), pred), false);
  assert.equal(ui.filtersUseful(oc(8, 3), pred), true);
  assert.equal(ui.filtersUseful(oc(3, 3), { ...pred, total: 40 }), false, 'a loaded page of a bigger set with no split stays plain');
  assert.equal(ui.filtersUseful(oc(3, 1), { ...pred, total: 40 }), true, 'a page of a bigger set that the filter splits');
  assert.equal(ui.filtersUseful(oc(6, 2), { ...pred, total: 3 }), false, 'a tiny search result set');
  const cats = Array.from({ length: 7 }, (_, i) => ({ categories: [i < 3 ? 'dev' : 'ops'] }));
  assert.equal(ui.filtersUseful(cats), true, 'two categories split the set');
  assert.equal(ui.filtersUseful(cats.map(() => ({ categories: ['dev'] }))), false, 'all in one category');
  // Start a project uses the rule on all three tabs, and a hidden filter never hides templates.
  for (const v of ['showTeamChips', 'showPubChips', 'showCommChips']) assert.match(appJs, new RegExp(`const ${v} = ui\\.filtersUseful\\(`));
  assert.match(appJs, /if \(!showTeamChips\) teamFilter = 'all';/);
  assert.match(appJs, /if \(!showPubChips\) recCategory = 'all';/);
  assert.match(appJs, /if \(!showCommChips\) commFilter = 'all';/);
});

test('use case apps: added in order of use, apps already on keep their places; Add all is per use case, Clear all is everything', () => {
  const fn = (name) => { const i = appJs.indexOf(`function ${name}(`); return appJs.slice(i, appJs.indexOf('\n}\n', i) + 2); };
  const withAppsAdded = new Function('normalizeVisibility', `${fn('withAppsAdded')}; return withAppsAdded;`)((v) => v || 'excluded');
  const app = (id, visibility = 'excluded') => ({ id, visibility });
  const ids = (list) => list.filter((a) => a.visibility !== 'excluded').map((a) => a.id);
  const fresh = [app('a'), app('b'), app('c'), app('partner-center')];
  assert.deepEqual(ids(withAppsAdded(fresh, ['partner-center', 'b'])), ['partner-center', 'b'], 'the use case order wins on an empty Home');
  const onHome = (list) => list.filter((a) => a.visibility === 'included').map((a) => a.id);
  const some = [app('c', 'included'), app('a', 'included'), app('b', 'available'), app('d'), app('partner-center')];
  const next = withAppsAdded(some, ['partner-center', 'b', 'a', 'missing']);
  assert.deepEqual(onHome(next), ['c', 'a', 'partner-center', 'b'], 'apps on Home keep their places; the rest follow in order of use');
  // Home is empty for everyone while every app is only "Members can add it": picking a use case must still fill it.
  const allOptional = ['a', 'b', 'partner-center'].map((id) => app(id, 'available'));
  const filled = withAppsAdded(allOptional, ['partner-center', 'a']);
  assert.deepEqual(onHome(filled), ['partner-center', 'a']);
  assert.equal(filled.find((a) => a.id === 'b').visibility, 'available', 'apps outside the use case are left alone');
  assert.equal(next.length, some.length, 'no app is lost');
  const sets = appJs.slice(appJs.indexOf('const APP_STARTER_SETS = ['), appJs.indexOf('function starterSets('));
  assert.match(sets, /id: 'partner'[^\n]*apps: \['partner-center', 'partner-plus'/);
  const drawer = appJs.slice(appJs.indexOf('function openAppsDrawer('), appJs.indexOf('function showTab()', appJs.indexOf('function openAppsDrawer(')));
  assert.match(drawer, /const scope = category === 'all' \? \[\]/, 'Add all only within a use case');
  assert.match(drawer, /useCaseOrder\(\) \? useCaseOrder\(\)\.includes\(a\.id\)/, 'the filter lists exactly what the Home tile counts');
  assert.match(drawer, /text: 'Clear all'/);
});

test('Ask: your own message uses the theme\'s button pair, which every theme keeps at AA contrast', async () => {
  const css = await (await import('node:fs/promises')).readFile(new URL('../public/styles.css', import.meta.url), 'utf8');
  const rule = css.slice(css.indexOf('.tc-chat-msg.user {'), css.indexOf('}', css.indexOf('.tc-chat-msg.user {')));
  assert.match(rule, /background: var\(--tc-cta-bg\);/);
  assert.match(rule, /color: var\(--tc-cta-ink\);/);
});
