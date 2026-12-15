// Customize → Style → Icons: choose the team's icon pack (iconPacks.js). A native radio group, so arrow keys, forced
// colors and screen readers work as for any radio set. Only the chosen pack loads; the sample row below the choices
// is drawn in whichever pack is active, so picking one previews it (with the rest of the page) at once.
import { el } from './components.js';
import { loadPickerIcons, pickerIconSvg } from './icons.js';
import { ICON_PACK_IDS, ICON_PACKS, normalizeIconPack } from './iconPacks.js';

const SAMPLE = ['dashboard', 'chat', 'code', 'cloud', 'security', 'settings', 'rocket', 'calendar'];
let seq = 0;

export function createIconPackPicker({ value, locked = false, legend = ['Icon pack'], onChange = () => {} } = {}) {
  const name = `tc-icon-pack-${++seq}`;
  let current = normalizeIconPack(value);
  const cards = ICON_PACK_IDS.map((id) => {
    const p = ICON_PACKS[id];
    const input = el('input', { type: 'radio', name, value: id, class: 'tc-icon-pack-radio', disabled: locked });
    input.checked = id === current;
    input.addEventListener('change', () => {
      if (!input.checked) return;
      current = id;
      paint();
      onChange(id);
    });
    const card = el('label', { class: 'tc-icon-pack-card' }, [
      input,
      el('span', { class: 'tc-icon-pack-text' }, [
        el('span', { class: 'tc-icon-pack-name', text: p.name }),
        el('span', { class: 'tc-muted-sm', text: `${p.style} · ${p.licence}` })
      ])
    ]);
    return { id, card };
  });
  const sample = el('div', { class: 'tc-icon-pack-sample', 'aria-hidden': 'true' });
  loadPickerIcons().then((list) => {
    sample.innerHTML = SAMPLE.map((k) => list.find((i) => i.key === `c-${k}`)).filter(Boolean).map((i) => pickerIconSvg(i)).join('');
  }).catch(() => {});
  function paint() {
    for (const { id, card } of cards) card.classList.toggle('is-active', id === current);
  }
  paint();
  const root = el('fieldset', { class: 'tc-field tc-icon-pack-picker' }, [
    el('legend', { class: 'tc-label' }, legend),
    el('div', { class: 'tc-icon-pack-grid' }, cards.map((c) => c.card)),
    sample
  ]);
  Object.defineProperty(root, 'value', { get: () => current });
  return root;
}
