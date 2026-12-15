// Team icon packs (Customize → Style → Icons). One pack per team; Carbon is the default and the fallback for any
// icon a pack doesn't map. Only the active pack's subset (public/iconPacks/<id>.js) is loaded. Licences and sources:
// icons/NOTICE.md and icons/licenses/. Shared by the server (schemas, store, first paint) and the page.

export const DEFAULT_ICON_PACK = 'carbon';

export const ICON_PACKS = {
  carbon: { name: 'Carbon', licence: 'Apache-2.0', style: 'Filled glyphs on a 32 px grid (default)' },
  lucide: { name: 'Lucide', licence: 'ISC', style: 'Rounded outlines' },
  phosphor: { name: 'Phosphor', licence: 'MIT', style: 'Soft outlines, regular weight' },
  tabler: { name: 'Tabler', licence: 'MIT', style: 'Even outlines' }
};
export const ICON_PACK_IDS = Object.keys(ICON_PACKS);

export function normalizeIconPack(id) {
  return Object.hasOwn(ICON_PACKS, String(id)) ? String(id) : DEFAULT_ICON_PACK;
}

// UI icons (icons.js UI_ICONS keys) that follow the pack, by neutral name. Others (the AI label, brand logos,
// IBM product tiles) stay Carbon.
export const UI_NEUTRAL = {
  terminal: 'terminal',
  code: 'code',
  activity: 'activity',
  team: 'user--multiple',
  connect: 'lightning',
  settings: 'settings',
  copy: 'copy',
  pin: 'pin',
  pinFilled: 'pin-filled',
  check: 'checkmark',
  pencil: 'edit',
  // The architecture diagram entry point (Carbon network--3; each pack's own network/topology icon).
  diagram: 'network--3'
};
