// Icon picker for custom apps: a button that opens a searchable, keyboard-navigable grid of generic Carbon icons
// (Apache-2.0, icons/NOTICE.md), grouped by category, drawn in the team's icon pack (Carbon fills any gaps). Product icons are never offered (PRODUCT_ICON_KEYS); a custom
// app saved with one keeps it and it still shows as the current choice.
import { el } from './components.js';
import { activeIconPack, APP_ICONS, DEFAULT_CUSTOM_ICON, loadPickerIcons, pickerIconSvg } from './icons.js';
import { ICON_PACKS } from './iconPacks.js';

/** Case-insensitive match on label, keywords, category and key; every word must match. */
export function filterPickerIcons(list, query) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return list.slice();
  return list.filter((i) => {
    const hay = `${i.label} ${i.keywords} ${i.category} ${i.key.slice(2).replace(/-+/g, ' ')}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

let seq = 0;

export function createIconPicker({ value = DEFAULT_CUSTOM_ICON, label = 'Icon' } = {}) {
  const id = `tc-icon-picker-${++seq}`;
  let current = value;
  let icons = null;
  const swatch = el('span', { class: 'tc-icon-picker-swatch', 'aria-hidden': 'true' });
  const name = el('span', { class: 'tc-icon-picker-name' });
  const toggle = el('button', { type: 'button', class: 'tc-btn-subtle tc-icon-picker-toggle', 'aria-expanded': 'false', 'aria-controls': `${id}-panel` }, [swatch, name]);
  const search = el('input', { type: 'search', class: 'tc-input', placeholder: 'Search icons', 'aria-label': 'Search icons', 'aria-controls': `${id}-grid` });
  const status = el('div', { class: 'tc-sr-only', role: 'status', 'aria-live': 'polite' });
  const grid = el('div', { class: 'tc-icon-picker-grid', id: `${id}-grid`, role: 'listbox', 'aria-label': `${label} choices` });
  const packNote = el('div', { class: 'tc-muted-sm tc-icon-picker-pack' });
  const panel = el('div', { class: 'tc-icon-picker-panel', id: `${id}-panel`, hidden: true }, [search, packNote, grid]);
  // The live region sits outside the panel, so "Icon set to …" is still read after the panel closes.
  const root = el('div', { class: 'tc-icon-picker' }, [el('span', { class: 'tc-muted-sm', id: `${id}-label`, text: label }), toggle, status, panel]);
  toggle.setAttribute('aria-describedby', `${id}-label`);

  const entryFor = (k) => icons?.find((i) => i.key === k);
  function paintCurrent() {
    const entry = entryFor(current);
    swatch.innerHTML = entry ? pickerIconSvg(entry) : (APP_ICONS[current] || '');
    name.textContent = entry ? entry.label : (APP_ICONS[current] ? current : 'Choose an icon');
    toggle.setAttribute('aria-label', `${label}: ${name.textContent}. Change icon`);
  }

  const options = () => [...grid.querySelectorAll('[role="option"]')];
  function focusOption(opt) {
    for (const o of options()) o.tabIndex = -1;
    if (opt) { opt.tabIndex = 0; opt.focus(); }
  }
  /** Pick an icon: apply it, close the panel, return focus to the trigger and announce the choice. */
  function choose(k) {
    current = k;
    for (const o of options()) o.setAttribute('aria-selected', String(o.dataset.key === k));
    paintCurrent();
    root.dispatchEvent(new Event('change', { bubbles: true }));
    setOpen(false);
    toggle.focus();
    status.textContent = `Icon set to ${name.textContent}`;
  }

  function render() {
    const shown = filterPickerIcons(icons || [], search.value);
    grid.replaceChildren();
    const cats = [...new Set(shown.map((i) => i.category))];
    for (const cat of cats) {
      const items = shown.filter((i) => i.category === cat).map((i) => {
        const opt = el('div', { role: 'option', class: 'tc-icon-picker-option', 'data-key': i.key, 'aria-selected': String(i.key === current), 'aria-label': i.label, title: i.label, tabindex: '-1' });
        opt.innerHTML = pickerIconSvg(i);
        return opt;
      });
      grid.appendChild(el('div', { role: 'group', class: 'tc-icon-picker-group', 'aria-label': cat }, [
        el('div', { class: 'tc-icon-picker-cat', 'aria-hidden': 'true', text: cat }),
        el('div', { class: 'tc-icon-picker-items' }, items)
      ]));
    }
    status.textContent = shown.length ? `${shown.length} icons` : 'No icons match';
    const pack = ICON_PACKS[activeIconPack()];
    packNote.textContent = `Icons from ${pack.name} (${pack.licence})${activeIconPack() === 'carbon' ? '' : ', Carbon where it has no match'}. The team's pack is set in Customize → Style.`;
    const first = options().find((o) => o.dataset.key === current) || options()[0];
    if (first) first.tabIndex = 0;
  }

  function columns(list, i) {
    const top = list[i].offsetTop;
    let n = 0;
    for (const o of list) if (o.parentNode === list[i].parentNode && o.offsetTop === top) n++;
    return Math.max(1, n);
  }

  grid.addEventListener('click', (e) => {
    const opt = e.target.closest?.('[role="option"]');
    if (opt) choose(opt.dataset.key);
  });
  grid.addEventListener('keydown', (e) => {
    const list = options();
    const i = list.indexOf(document.activeElement);
    if (i < 0) return;
    let next = null;
    if (e.key === 'ArrowRight') next = i + 1;
    else if (e.key === 'ArrowLeft') next = i - 1;
    else if (e.key === 'ArrowDown') next = i + columns(list, i);
    else if (e.key === 'ArrowUp') next = i - columns(list, i);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = list.length - 1;
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(list[i].dataset.key); return; }
    else if (e.key === 'Escape') { e.preventDefault(); setOpen(false); toggle.focus(); return; }
    else return;
    e.preventDefault();
    focusOption(list[Math.min(list.length - 1, Math.max(0, next))]);
  });
  search.addEventListener('input', render);
  search.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); focusOption(options().find((o) => o.tabIndex === 0) || options()[0]); }
    else if (e.key === 'Escape') { e.preventDefault(); setOpen(false); toggle.focus(); }
  });

  async function ensureIcons() {
    if (!icons) { icons = await loadPickerIcons(); paintCurrent(); }
  }
  async function setOpen(open) {
    toggle.setAttribute('aria-expanded', String(open));
    panel.hidden = !open;
    if (open) { await ensureIcons(); render(); search.focus(); }
  }
  toggle.addEventListener('click', () => setOpen(panel.hidden));

  Object.defineProperty(root, 'value', {
    get: () => current,
    set: (k) => { current = k || DEFAULT_CUSTOM_ICON; paintCurrent(); if (!panel.hidden) render(); if (current.startsWith('c-')) ensureIcons(); }
  });
  root.open = setOpen;
  root.ready = ensureIcons;
  paintCurrent();
  if (current.startsWith('c-')) ensureIcons();
  return root;
}
