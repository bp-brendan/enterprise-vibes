// Live architecture diagrams: the diagram style (Carbon / IBM Cloud technical diagram defaults, overridable by the
// `carbon-diagram-style` team skill), a deterministic layout (function lanes left to right, a security and
// observability rail below, orthogonal connectors) and the exports (SVG, Mermaid, text alternative).
// Pure: no DOM, no network. The browser viewer (architecture.js) and the server (snapshots, MCP) share it, so the
// same graph always draws the same picture.
import { PICKER_ICONS } from './pickerIcons.js';

/** Every function lane a resource can sit in. Lanes are named by function, never by product. */
export const LANE_IDS = ['Networking', 'Compute', 'Storage', 'AI', 'Integration', 'Security', 'Observability', 'Other'];

/** Words that name a product or brand: a lane may not be called this (product names belong on nodes). */
const BRAND_WORDS = /\b(cos|code engine|object storage|vpc|kubernetes|iks|openshift|roks|watsonx(\.\w+)?|cloudant|key protect|hpcs|hyper protect|secrets manager|app id|event streams|schematics|db2|postgres(ql)?|redis|mongodb|elasticsearch|mysql|cloud logs|activity tracker|sysdig|logdna|ibm( cloud)?|transit gateway|direct link|power virtual server|satellite)\b/i;

/** The IBM Design Language technical diagram guidance these defaults follow. */
export const DIAGRAM_GUIDANCE_URL = 'https://www.ibm.com/design/language/infographics/technical-diagrams/design/';

/**
 * Carbon swatches a function group may use (IBM Design Language: primary colours are Color 50–80 or Black in light and
 * Color 30–50 or White in dark; fills are Color 10 and Color 90). Red, magenta, orange and yellow are left out on
 * purpose: they mean status (failed, incident, drift), or look like it.
 */
export const SWATCHES = Object.freeze({
  blue: { 10: '#edf5ff', 30: '#a6c8ff', 40: '#78a9ff', 50: '#4589ff', 60: '#0f62fe', 70: '#0043ce', 80: '#002d9c', 90: '#001d6c' },
  cyan: { 10: '#e5f6ff', 30: '#82cfff', 40: '#33b1ff', 50: '#1192e8', 60: '#0072c3', 70: '#00539a', 80: '#003a6d', 90: '#012749' },
  teal: { 10: '#d9fbfb', 30: '#3ddbd9', 40: '#08bdba', 50: '#009d9a', 60: '#007d79', 70: '#005d5d', 80: '#004144', 90: '#022b30' },
  green: { 10: '#defbe6', 30: '#6fdc8c', 40: '#42be65', 50: '#24a148', 60: '#198038', 70: '#0e6027', 80: '#044317', 90: '#022d0d' },
  purple: { 10: '#f6f2ff', 30: '#d4bbff', 40: '#be95ff', 50: '#a56eff', 60: '#8a3ffc', 70: '#6929c4', 80: '#491d8b', 90: '#31135e' },
  gray: { 10: '#f4f4f4', 30: '#c6c6c6', 40: '#a8a8a8', 50: '#8d8d8d', 60: '#6f6f6f', 70: '#525252', 80: '#393939', 90: '#262626' }
});
const RESERVED_SWATCH = /^(red|magenta|orange|yellow)\b/;
const RESERVED_TEXT = 'red, magenta, orange and yellow are kept for status';
/** How far (colorDistance) a group colour must stay from the failed, incident and drift colours, in every look. */
export const MIN_STATUS_DISTANCE = 15;
const STEPS = { light: [50, 60, 70, 80], dark: [30, 40, 50] };

/** The icon beside each group's name (generic Carbon glyphs, redrawn by the team's icon pack like node icons). */
export const LANE_ICONS = Object.freeze({
  Networking: 'network--3', Compute: 'chip', Storage: 'data--base', AI: 'machine-learning-model', Integration: 'flow', Security: 'security', Observability: 'activity', Other: 'cloud'
});

export const DEFAULT_DIAGRAM_STYLE = Object.freeze({
  lanes: ['Networking', 'Compute', 'Storage', 'AI', 'Integration', 'Other'],
  rail: ['Security', 'Observability'],
  names: Object.freeze(Object.fromEntries(LANE_IDS.map((l) => [l, l]))),
  types: Object.freeze({}),
  font: "'IBM Plex Sans', 'Helvetica Neue', Arial, sans-serif",
  icon: 24,
  corners: 'square',
  // One Carbon swatch per function, light then dark. Networking, compute, storage (databases included), AI and
  // observability follow IBM Cloud's published reference architectures. Those draw security in red, which is kept for
  // status here, so security is Black (White in dark); integration has no settled colour there and is Purple 80.
  palette: Object.freeze({
    Networking: Object.freeze({ light: 'cyan 50', dark: 'cyan 30' }),
    Compute: Object.freeze({ light: 'green 60', dark: 'green 50' }),
    Storage: Object.freeze({ light: 'blue 60', dark: 'blue 50' }),
    AI: Object.freeze({ light: 'purple 50', dark: 'purple 50' }),
    Integration: Object.freeze({ light: 'purple 80', dark: 'purple 30' }),
    Security: Object.freeze({ light: 'black', dark: 'white' }),
    Observability: Object.freeze({ light: 'teal 50', dark: 'teal 40' }),
    Other: Object.freeze({ light: 'gray 60', dark: 'gray 50' })
  }),
  // Light theme: White canvas and nodes, Black text, connectors and neutral outlines in Gray 60–70. Group outlines,
  // bars, colour blocks and fills come from the palette (lane and rail replace the group fill only when a team changes
  // them). Status colours are Carbon support tokens, always with a word.
  tokens: Object.freeze({
    background: '#ffffff',
    lane: '#f4f4f4',
    rail: '#f4f4f4',
    node: '#ffffff',
    selected: '#edf5ff',
    border: '#6f6f6f',
    iconBg: '#ffffff',
    text: '#161616',
    muted: '#161616',
    edge: '#525252',
    accent: '#0f62fe',
    danger: '#da1e28',
    dangerInk: '#ffffff',
    warning: '#f1c21b',
    warningInk: '#161616'
  }),
  // Dark theme: Gray 100 canvas and nodes, White text, connectors and neutral outlines in Gray 40–50.
  darkTokens: Object.freeze({
    background: '#161616',
    lane: '#262626',
    rail: '#262626',
    node: '#161616',
    selected: '#001d6c',
    border: '#8d8d8d',
    iconBg: '#161616',
    text: '#ffffff',
    muted: '#ffffff',
    edge: '#a8a8a8',
    accent: '#78a9ff',
    danger: '#fa4d56',
    dangerInk: '#000000',
    warning: '#f1c21b',
    warningInk: '#000000'
  })
});

const TOKEN_KEYS = Object.keys(DEFAULT_DIAGRAM_STYLE.tokens);

function luminance(hex) {
  const n = String(hex).replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(n.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** WCAG contrast ratio of two #rrggbb colours. */
export function contrastRatio(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/** "Cyan 50", "cyan-50", "Black" → the canonical swatch name, or { error } saying why it can't colour a group. */
function parseSwatch(value, mode) {
  const v = String(value || '').trim().toLowerCase().replace(/[-_\s]+/g, ' ');
  const neutral = mode === 'dark' ? 'white' : 'black';
  if (v === neutral) return { swatch: v };
  if (RESERVED_SWATCH.test(v)) return { error: RESERVED_TEXT };
  const m = /^([a-z]+) (\d+)$/.exec(v);
  if (!m || !Object.hasOwn(SWATCHES, m[1])) return { error: `use a Carbon swatch (${Object.keys(SWATCHES).join(', ')}) and a step, such as "cyan 50", or ${neutral}` };
  if (!STEPS[mode].includes(Number(m[2]))) return { error: `the ${mode} theme uses steps ${STEPS[mode].join(', ')} or ${neutral}` };
  const tokens = mode === 'dark' ? DEFAULT_DIAGRAM_STYLE.darkTokens : DEFAULT_DIAGRAM_STYLE.tokens;
  if (looksLikeStatus(swatchHex(v, mode), tokens) || looksLikeStatus(swatchHex(v, mode, true), HIGH_CONTRAST[mode])) return { error: `it looks too much like a status colour; ${RESERVED_TEXT}` };
  return { swatch: v };
}

/** High contrast: text, lines and status at 7:1 or more, in both themes. Group colours get darker (lighter in dark). */
export const HIGH_CONTRAST = Object.freeze({
  light: Object.freeze({ background: '#ffffff', node: '#ffffff', selected: '#ffffff', border: '#000000', iconBg: '#ffffff', text: '#000000', muted: '#000000', edge: '#000000', accent: '#0043ce', danger: '#a2191f', dangerInk: '#ffffff', warning: '#f1c21b', warningInk: '#000000' }),
  dark: Object.freeze({ background: '#000000', node: '#000000', selected: '#000000', border: '#ffffff', iconBg: '#000000', text: '#ffffff', muted: '#ffffff', edge: '#ffffff', accent: '#a6c8ff', danger: '#ff8389', dangerInk: '#000000', warning: '#f1c21b', warningInk: '#000000' })
});

/** The tokens a theme draws with ('light' or 'dark'), with the high contrast set on top when asked for. */
export function diagramTokens(style = DEFAULT_DIAGRAM_STYLE, { theme = 'light', contrast = '' } = {}) {
  const mode = theme === 'dark' ? 'dark' : 'light';
  const key = mode === 'dark' ? 'darkTokens' : 'tokens';
  return { ...DEFAULT_DIAGRAM_STYLE[key], ...(style?.[key] || {}), ...(contrast === 'high' ? HIGH_CONTRAST[mode] : {}) };
}

/**
 * The colours of one function group: `primary` (outline, bar, colour block: Color 50–80 or Black, in dark Color 30–50
 * or White), `fill` (Color 10, in dark Color 90) and `ink` (the White or Black icon on the colour block). A saved style
 * with no palette, or a swatch that isn't valid, uses the defaults.
 */
export function laneColors(lane, style = DEFAULT_DIAGRAM_STYLE, { theme = 'light', contrast = '' } = {}) {
  const mode = theme === 'dark' ? 'dark' : 'light';
  const id = LANE_IDS.includes(lane) ? lane : 'Other';
  const swatch = parseSwatch(style?.palette?.[id]?.[mode], mode).swatch || DEFAULT_DIAGRAM_STYLE.palette[id][mode];
  const high = contrast === 'high';
  const primary = swatchHex(swatch, mode, high);
  let fill = (SWATCHES[swatch.split(' ')[0]] || SWATCHES.gray)[mode === 'dark' ? 90 : 10];
  const key = mode === 'dark' ? 'darkTokens' : 'tokens';
  const token = (style?.rail || []).includes(id) ? 'rail' : 'lane';
  const own = style?.[key]?.[token];
  if (!high && own && own !== DEFAULT_DIAGRAM_STYLE[key][token] && contrastRatio(primary, own) >= 3) fill = own;
  // IBM draws White icons on light-theme blocks and Black ones on dark-theme blocks; the other one when that's too faint.
  const [first, second] = mode === 'dark' ? ['#000000', '#ffffff'] : ['#ffffff', '#000000'];
  return { primary, fill, ink: contrastRatio(first, primary) >= 3 ? first : second };
}

/** OKLab distance ×100 of two #rrggbb colours: how different they look (about 2 is just noticeable). */
export function colorDistance(a, b) {
  const lab = (hex) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    const [l, m, s] = [0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * bl, 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * bl, 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * bl].map(Math.cbrt);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
  };
  const [x, y] = [lab(a), lab(b)];
  return 100 * Math.hypot(...x.map((v, i) => v - y[i]));
}
const looksLikeStatus = (hex, t) => ['danger', 'warning'].some((k) => colorDistance(hex, t[k]) < MIN_STATUS_DISTANCE);

/** The colour of a valid swatch ("cyan 50", "black") in a theme; high contrast goes darker in light, lighter in dark. */
function swatchHex(swatch, mode, high) {
  const [family, step] = swatch.split(' ');
  if (!step) return family === 'black' ? '#000000' : '#ffffff';
  const n = Number(step);
  return SWATCHES[family][high ? (mode === 'dark' ? Math.min(n, 40) : Math.max(n, 70)) : n];
}

/** The fenced ```diagram-style block of a skill, or ''. */
export function diagramStyleBlock(markdown) {
  const m = String(markdown || '').match(/```diagram-style[^\n]*\n([\s\S]*?)```/);
  return m ? m[1] : '';
}

const laneId = (v) => LANE_IDS.find((l) => l.toLowerCase() === String(v || '').trim().toLowerCase()) || '';

/**
 * The diagram style from a `carbon-diagram-style` SKILL.md (its ```diagram-style block of `key: value` lines), merged
 * over the Carbon defaults. Anything invalid is dropped with a warning: unknown lanes, lane names that are product
 * or brand names, colours that fail WCAG contrast, malformed type patterns. Returns { style, warnings, source }.
 */
export function parseDiagramStyle(markdown) {
  const warnings = [];
  const block = diagramStyleBlock(markdown);
  const style = { ...DEFAULT_DIAGRAM_STYLE, names: { ...DEFAULT_DIAGRAM_STYLE.names }, types: {}, palette: { ...DEFAULT_DIAGRAM_STYLE.palette }, tokens: { ...DEFAULT_DIAGRAM_STYLE.tokens }, darkTokens: { ...DEFAULT_DIAGRAM_STYLE.darkTokens } };
  if (!block) return { style, warnings: markdown ? ['No diagram-style block found; using the built-in Carbon defaults.'] : [], source: 'default' };
  const tokens = { ...style.tokens };
  const dark = { ...style.darkTokens };
  for (const raw of block.split('\n').slice(0, 200)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf(':');
    if (i < 1) continue;
    const key = line.slice(0, i).trim();
    const value = line.slice(i + 1).trim();
    if (key === 'lanes' || key === 'rail') {
      const list = value.split(',').map((v) => v.trim()).filter(Boolean);
      const ids = [];
      for (const v of list) {
        const id = laneId(v);
        if (id && !ids.includes(id)) ids.push(id);
        else if (!id) warnings.push(`Unknown lane "${v.slice(0, 40)}" ignored. Lanes: ${LANE_IDS.join(', ')}.`);
      }
      if (ids.length) style[key] = ids;
    } else if (key.startsWith('name.')) {
      const id = laneId(key.slice(5));
      const name = value.replace(/[<>"&]/g, '').slice(0, 40).trim();
      if (!id) warnings.push(`Unknown lane in "${key.slice(0, 40)}".`);
      else if (!name) warnings.push(`Empty name for ${id}.`);
      else if (BRAND_WORDS.test(name)) warnings.push(`Lane names say what a group does, not which product it is: "${name}" kept as "${style.names[id]}".`);
      else style.names[id] = name;
    } else if (key.startsWith('type.')) {
      const pattern = key.slice(5).trim().toLowerCase();
      const id = laneId(value);
      if (!/^[a-z0-9_-]+\*?$/.test(pattern) || !id) warnings.push(`Type override "${key.slice(0, 60)}" ignored.`);
      else style.types[pattern] = id;
    } else if (key.startsWith('color.')) {
      const id = laneId(key.slice(6));
      if (!id) {
        warnings.push(`Unknown lane in "${key.slice(0, 40)}".`);
        continue;
      }
      const [light, night] = value.split(',');
      const next = { ...style.palette[id] };
      for (const [mode, v] of [['light', light], ['dark', night]]) {
        if (v === undefined) continue;
        const { swatch, error } = parseSwatch(v, mode);
        if (swatch) next[mode] = swatch;
        else warnings.push(`Color "${v.trim().slice(0, 30)}" for ${id} kept as ${next[mode]}: ${error}.`);
      }
      style.palette[id] = next;
    } else if (key.startsWith('token.') || key.startsWith('dark.')) {
      const isDark = key.startsWith('dark.');
      const name = key.slice(isDark ? 5 : 6).trim();
      if (!TOKEN_KEYS.includes(name)) warnings.push(`Unknown token "${name.slice(0, 30)}".`);
      else if (!/^#[0-9a-f]{6}$/i.test(value)) warnings.push(`Token ${name} must be a #rrggbb colour.`);
      else (isDark ? dark : tokens)[name] = value.toLowerCase();
    } else if (key === 'corners') {
      const v = value.toLowerCase();
      if (v === 'square' || v === 'rounded') style.corners = v;
      else warnings.push('Corners are square or rounded (8px elbows); kept square.');
    } else if (key === 'grid') {
      if (Number.parseInt(value, 10) !== 8) warnings.push('Technical diagrams snap to an 8px grid; grid kept at 8.');
    } else if (key === 'connectors') {
      if (value.toLowerCase() !== 'orthogonal') warnings.push('Connectors are drawn orthogonally on the grid; kept orthogonal.');
    } else if (key === 'legend') {
      if (!/^(on|always|true)$/i.test(value)) warnings.push('A legend is always shown (the guidance asks for one).');
    } else if (['guidance', 'node', 'group', 'line', 'arrow', 'bundle', 'type', 'dashed', 'solid'].includes(key)) {
      // Descriptive keys for people and agents; the renderer applies these rules itself.
    } else if (key === 'font') {
      const font = value.replace(/[;{}<>"\\]/g, '').slice(0, 120).trim();
      if (font) style.font = /plex/i.test(font) && !/,/.test(font) ? `'${font.replace(/'/g, '')}', 'Helvetica Neue', Arial, sans-serif` : font;
    } else if (key === 'icon') {
      const n = Number.parseInt(value, 10);
      if (n !== 24) warnings.push('Icons in technical diagram nodes are 24px; icon size kept at 24.');
    }
  }
  // Every lane appears exactly once: in the rail if listed there, otherwise in the main flow (Other always last).
  const listed = style.lanes.filter((l) => !style.rail.includes(l));
  const missing = LANE_IDS.filter((l) => !listed.includes(l) && !style.rail.includes(l));
  const other = [...listed, ...missing].includes('Other') ? ['Other'] : [];
  style.lanes = [...listed, ...missing].filter((l) => l !== 'Other').concat(other);
  settleTokens(style, tokens, dark, warnings);
  return { style, warnings, source: 'skill' };
}

/**
 * Check a team's tokens and put back only those that fail, so one bad value never costs the others. Text needs 4.5:1,
 * outlines and connectors 3:1, status colours must stay apart from the group colours, and each group colour needs 3:1
 * on the canvas and nodes. A group fill (lane, rail) is dropped only for the groups whose colour it hides (laneColors).
 */
function settleTokens(style, light, dark, warnings) {
  const pairs = [['text', 'node', 4.5], ['muted', 'node', 4.5], ['text', 'lane', 4.5], ['text', 'rail', 4.5], ['muted', 'rail', 4.5], ['text', 'selected', 4.5], ['text', 'background', 4.5], ['text', 'iconBg', 3], ['edge', 'background', 3], ['edge', 'lane', 3], ['edge', 'rail', 3], ['border', 'background', 3], ['dangerInk', 'danger', 4.5], ['warningInk', 'warning', 4.5]];
  for (const [mode, key, set, label] of [['light', 'tokens', light, 'Token'], ['dark', 'darkTokens', dark, 'Dark token']]) {
    const base = DEFAULT_DIAGRAM_STYLE[key];
    const own = (k) => set[k] !== base[k];
    const reset = (k, why) => {
      if (!own(k)) return false;
      warnings.push(`${label} ${k} (${set[k]}) kept at the Carbon default: ${why}.`);
      set[k] = base[k];
      return true;
    };
    const colors = LANE_IDS.map((id) => [id, laneColors(id, style, { theme: mode }).primary]);
    // One problem at a time until none is left: putting a token back can settle, or uncover, another pair.
    const fixOne = () => {
      for (const on of ['background', 'node']) {
        const hidden = colors.find(([, c]) => contrastRatio(c, set[on]) < 3);
        if (hidden && reset(on, `${hidden[0]} color on ${on} is under 3:1`)) return true;
      }
      for (const k of ['danger', 'warning']) {
        const near = colors.find(([, c]) => colorDistance(c, set[k]) < MIN_STATUS_DISTANCE);
        if (near && reset(k, `it looks too much like the ${near[0]} color`)) return true;
      }
      // The fill is put back before the ink: a team's text colour is used on more than one fill.
      return pairs.some(([a, b, min]) => contrastRatio(set[a], set[b]) < min && (reset(b, `${a} on ${b} is under ${min}:1`) || reset(a, `${a} on ${b} is under ${min}:1`)));
    };
    while (fixOne()); // ends: every pass puts one token back
    style[key] = set;
    for (const fill of ['lane', 'rail']) {
      if (!own(fill)) continue;
      const hidden = colors.filter(([id, c]) => (style.rail.includes(id) ? 'rail' : 'lane') === fill && contrastRatio(c, set[fill]) < 3).map(([id]) => id);
      if (hidden.length) warnings.push(`${label} ${fill} (${set[fill]}) isn't used for ${hidden.join(', ')}: the group color on it is under 3:1.`);
    }
  }
}

/** The lane for a Terraform type from the style's type overrides (exact, then the longest `prefix*`), or ''. */
export function laneOverride(type, style = DEFAULT_DIAGRAM_STYLE) {
  const t = String(type || '').toLowerCase();
  const types = style?.types || {};
  if (types[t]) return types[t];
  let best = '';
  let lane = '';
  for (const [p, l] of Object.entries(types)) {
    if (p.endsWith('*') && t.startsWith(p.slice(0, -1)) && p.length > best.length) {
      best = p;
      lane = l;
    }
  }
  return lane;
}

/* ---------- icons: generic Carbon glyphs (Apache-2.0), keyed by neutral name ---------- */

// Nodes name their icon by a neutral name from the icon picker set (pickerIcons.js: "data--base", "router",
// "kubernetes--pod"…), so a team icon pack (iconPacks.js) redraws the ones it maps and Carbon draws the rest. These
// are generic service glyphs, not IBM product marks. The older lane names below still resolve, for saved graphs.
const LEGACY_ICONS = {
  compute: 'chip', storage: 'data--base', network: 'network--3', internet: 'globe', security: 'security', observability: 'activity',
  ai: 'machine-learning-model', integration: 'flow', other: 'cloud', kubernetes: 'kubernetes--pod', registry: 'package', automation: 'deploy',
  infrastructure: 'virtual-machine'
};
const PICKER_BODIES = new Map(PICKER_ICONS.map((i) => [i.key.slice(2), i.body]));
/** The neutral icon name a node's icon resolves to ('cloud' when unknown). */
export function iconName(name) {
  const n = String(name || '');
  if (PICKER_BODIES.has(n)) return n;
  return LEGACY_ICONS[n] || 'cloud';
}
/** The inner markup of a node icon's Carbon glyph (32×32 viewBox). */
export function iconMarkup(name) {
  return PICKER_BODIES.get(iconName(name)) || '';
}
/** Every icon name a node may use. */
export const ICON_NAMES = [...PICKER_BODIES.keys()];

/** A node icon as a nested <svg>: the team pack's glyph when `pack` ({ attrs, icons }) maps it, else Carbon. */
function iconSvg(name, { x, y, size, color, pack }) {
  const key = iconName(name);
  const packed = pack?.icons?.[key];
  if (packed && /viewBox="0 0 \d+ \d+"/.test(pack.attrs || '')) {
    return `<svg x="${x}" y="${y}" width="${size}" height="${size}" color="${color}" ${String(pack.attrs).replace(/currentColor/g, color)} aria-hidden="true" data-icon="${escapeXml(key)}">${packed}</svg>`;
  }
  return `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 32 32" fill="${color}" aria-hidden="true" data-icon="${escapeXml(key)}">${iconMarkup(key)}</svg>`;
}

/* ---------- layout ---------- */

// IBM Design Language technical diagrams (https://www.ibm.com/design/language/infographics/technical-diagrams/design/):
// everything snaps to an 8px grid; large nodes with a 24px icon, 16px text margins and a 1px outline; connectors drawn
// orthogonally on the grid. Nodes are 64px tall (the 48px default, expanded for a primary and a secondary line).
export const LAYOUT = Object.freeze({ grid: 8, track: 16, nodeW: 224, nodeH: 64, icon: 24, block: 48, bar: 4, pad: 16, head: 48, rowGap: 24, colGap: 32, margin: 32, laneGap: 32, edge: 1.5 });
/** Where connectors meet a node (y offsets on the 8px grid): exits and entries never share a line in a channel. */
export const PORTS = Object.freeze({ outRight: 16, outLeft: 24, inLeft: 40, inRight: 48, accessOut: 8, accessIn: 56 });
/** Exit ports of the `apart` layout: none is a port a connector arrives at, and left and right never match. */
const APART_PORTS = Object.freeze({ right: [12, 20, 28, 36, 4, 44, 52, 60], left: [16, 24, 32, 8, 2, 30, 22, 14] });

const EDGE_DATA_WIDTH = 3;
const EDGE_DASH = '6 4';
/** Edge kinds, each with its own line: depends on (solid), data (reads or writes, heavier), access (IAM, dashed). */
export const EDGE_KINDS = Object.freeze(['depends', 'data', 'access']);
const DATA_TARGET = /Event Streams|MQ|messaging|topic/i;
/**
 * "data" when a workload, pipeline or log route depends on a store or a stream (it reads or writes it), else
 * "depends" (placement, keys, configuration). Derived from the lanes only, so it never guesses beyond the graph.
 */
export function edgeKind(from, to) {
  if (!from || !to) return 'depends';
  const src = ['Compute', 'AI', 'Integration', 'Observability'].includes(from.lane);
  const store = to.lane === 'Storage' || (to.lane === 'Integration' && DATA_TARGET.test(`${to.product || ''} ${to.service || ''}`));
  return src && store && from.lane !== to.lane ? 'data' : 'depends';
}

/**
 * Transitive reduction, deterministic: an edge a → c is dropped when a path a → … → c of two or more other edges
 * remains (checked edge by edge in a stable order, so reachability never changes, cycles included). A "depends"
 * edge may be implied by any non-access path; "data" and "access" edges only by a path of their own kind, so a
 * workload's data and a policy's grant are never hidden behind a placement chain.
 */
export function reduceEdges(edges) {
  const list = [...(edges || [])].sort((a, b) => byText(`${a.from}>${a.to}`, `${b.from}>${b.to}`));
  const alive = new Set(list.map((_, i) => i));
  const out = new Map();
  list.forEach((e, i) => {
    if (!out.has(e.from)) out.set(e.from, []);
    out.get(e.from).push(i);
  });
  const ok = (k, path) => (k === 'depends' || !k ? path !== 'access' : path === k);
  for (let i = 0; i < list.length; i += 1) {
    const e = list[i];
    const k = e.kind || 'depends';
    // Breadth-first from e.from without e itself; found e.to through 2+ edges → implied.
    const seen = new Set([e.from]);
    const queue = [e.from];
    let implied = false;
    while (queue.length && !implied) {
      const cur = queue.shift();
      for (const j of out.get(cur) || []) {
        if (j === i || !alive.has(j) || !ok(k, list[j].kind || 'depends')) continue;
        const t = list[j].to;
        if (t === e.to) {
          implied = cur !== e.from;
          if (implied) break;
          continue;
        }
        if (!seen.has(t)) { seen.add(t); queue.push(t); }
      }
    }
    if (implied) alive.delete(i);
  }
  return list.filter((_, i) => alive.has(i));
}

/** Longest dependency chain under each node (0 = depends on nothing), cycle-safe. */
function depths(nodes, edges) {
  const deps = new Map(nodes.map((n) => [n.id, []]));
  for (const e of edges) if (deps.has(e.from) && deps.has(e.to)) deps.get(e.from).push(e.to);
  const memo = new Map();
  const visit = (id, stack) => {
    if (memo.has(id)) return memo.get(id);
    if (stack.has(id)) return 0;
    stack.add(id);
    let d = 0;
    for (const to of deps.get(id) || []) d = Math.max(d, 1 + visit(to, stack));
    stack.delete(id);
    memo.set(id, d);
    return d;
  };
  for (const n of nodes) visit(n.id, new Set());
  return memo;
}

const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const G = LAYOUT.grid;
// Parallel connector tracks sit 16px apart (two grid steps), so neighbouring lines and their junction dots never touch.
const TR = LAYOUT.track;

/** Tracks for a channel or corridor: keys in a stable order, each a grid step apart. */
function trackMap() {
  const m = new Map();
  return { add: (key, sort) => { if (!m.has(key)) m.set(key, sort); }, keys: () => [...m.entries()].sort((a, b) => byText(a[1], b[1]) || byText(a[0], b[0])).map(([k]) => k) };
}

/** A lane's nodes in blocks: ungrouped ones first, then each expanded overview group on rows of its own. */
function laneBlocks(list) {
  const m = new Map([['', []]]);
  for (const n of list) {
    const k = (!n.members && n.groupKey) || ''; // a closed group is one box, not a container
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(n);
  }
  return [...m.entries()].filter(([, l]) => l.length).sort((a, b) => byText(a[0], b[0]));
}

/** Rows a main lane may grow to before it wraps into another column: about 1.25× the average lane, at least 6. */
function wrapRows(sizes) {
  const total = sizes.reduce((a, b) => a + b, 0);
  return Math.max(6, Math.ceil((1.25 * total) / Math.max(1, sizes.length)));
}

/**
 * Crossing estimate for an ordering: pairs of connectors between the same two lanes whose ends are in opposite
 * order (the classic layered count), so sweeps can keep the best ordering they find.
 */
function crossingEstimate(edges, cell, laneOfId) {
  const groups = new Map();
  for (const e of edges) {
    const [a, b] = [cell.get(e.from), cell.get(e.to)];
    if (!a || !b) continue;
    const [la, lb] = [laneOfId(e.from), laneOfId(e.to)];
    if (la === lb) continue;
    const key = la < lb ? `${la}|${lb}` : `${lb}|${la}`;
    const pair = la < lb ? [a.row + a.col * 1e-3, b.row + b.col * 1e-3] : [b.row + b.col * 1e-3, a.row + a.col * 1e-3];
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(pair);
  }
  let n = 0;
  for (const list of groups.values()) {
    for (let i = 0; i < list.length; i += 1) for (let j = i + 1; j < list.length; j += 1) if ((list[i][0] - list[j][0]) * (list[i][1] - list[j][1]) < 0) n += 1;
  }
  return n;
}

/**
 * Place a band's nodes on `cols` columns near what they connect to: each node prefers the mean column of its
 * placed neighbours (else `fallback(i)`), and takes the nearest column with room (ties to the left). Returns the rows used.
 */
function placeBand(list, { cols, start, cell, nbrs, fallback }) {
  const rows = Math.max(1, Math.ceil(list.length / cols));
  const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const pref = new Map();
  list.forEach((n) => {
    const cs = nbrs.get(n.id).map((id) => cell.get(id)).filter(Boolean).map((p) => p.col);
    if (cs.length) pref.set(n.id, mean(cs));
  });
  // Unplaced neighbours in the same band lend their preference (a route next to its target), then the fallback.
  list.forEach((n, i) => {
    if (pref.has(n.id)) return;
    const ps = nbrs.get(n.id).filter((id) => pref.has(id)).map((id) => pref.get(id));
    pref.set(n.id, ps.length ? mean(ps) : fallback(i));
  });
  const used = new Array(cols).fill(0);
  const ordered = list.map((n, i) => [n, i]).sort((a, b) => (pref.get(a[0].id) - pref.get(b[0].id)) || (a[1] - b[1]));
  for (const [n] of ordered) {
    const p = Math.min(cols - 1, Math.max(0, pref.get(n.id)));
    let best = -1;
    for (let c = 0; c < cols; c += 1) {
      if (used[c] >= rows) continue;
      if (best < 0 || Math.abs(c - p) < Math.abs(best - p) - 1e-9) best = c;
    }
    cell.set(n.id, { col: best, row: start + used[best] });
    used[best] += 1;
  }
  return rows;
}

/**
 * Place every node on one grid of columns and rows: main lanes are columns left to right (in the style's order, empty
 * lanes skipped), each sorted top to bottom by its own dependencies (foundations first), then by the mean row of
 * what it connects to (barycentre sweeps that keep the ordering with the fewest crossings), then name and id; a lane
 * much taller than the others wraps into more columns. The rail lanes (security, observability) are bands of rows
 * under them on the same columns, each resource under the columns of what it connects to; collapsed access plumbing
 * is a side group on the right. An expanded overview group is a container nested in its lane. `compact: { cols }` (catalog export) draws every lane as a band on that many
 * columns, so a wide diagram fits a fixed artboard. Connectors are routed orthogonally through the channels between
 * columns and the corridors between rows, and bundled: every connector of one kind into the same resource shares one
 * trunk (one track in its channel and corridor) and joins it at a junction, and connectors out of the same resource
 * share their first run, so nothing is drawn as parallel lines side by side. Different targets always get different
 * tracks, so lines that overlap always share an end. Same graph and style in, same coordinates out.
 */
export function layoutGraph(graph, style = DEFAULT_DIAGRAM_STYLE, { compact = null } = {}) {
  const L = LAYOUT;
  const nodes = [...(graph?.nodes || [])].sort((a, b) => byText(a.id, b.id));
  const ids = new Set(nodes.map((n) => n.id));
  const seen = new Set();
  const edges = [...(graph?.edges || [])]
    .filter((e) => ids.has(e.from) && ids.has(e.to) && e.from !== e.to)
    .sort((a, b) => byText(`${a.from}>${a.to}`, `${b.from}>${b.to}`))
    .filter((e) => (seen.has(`${e.from}>${e.to}`) ? false : seen.add(`${e.from}>${e.to}`)));
  const laneOf = (n) => (LANE_IDS.includes(n.lane) ? n.lane : 'Other');
  const laneById = new Map(nodes.map((n) => [n.id, laneOf(n)]));
  // Foundations first, by the dependencies inside each lane (cross-lane chains don't push a resource down).
  const depth = depths(nodes, edges.filter((e) => laneById.get(e.from) === laneById.get(e.to)));
  const order = (a, b) => (depth.get(a.id) - depth.get(b.id)) || byText(String(a.name || ''), String(b.name || '')) || byText(a.id, b.id);
  const cols0 = compact ? Math.max(1, Math.floor(compact.cols || 1)) : 0;
  const railStyle = compact ? [...(style.lanes || []), ...LANE_IDS.filter((l) => !(style.lanes || []).includes(l) && !(style.rail || []).includes(l)), ...(style.rail || [])] : (style.rail || []);
  const rail = railStyle.filter((l, i, a) => a.indexOf(l) === i && nodes.some((n) => laneOf(n) === l));
  const main = compact ? [] : [...(style.lanes || []), ...LANE_IDS.filter((l) => !(style.lanes || []).includes(l) && !(style.rail || []).includes(l))].filter((l) => !rail.includes(l) && nodes.some((n) => laneOf(n) === l));
  const name = (l) => style.names?.[l] || l;
  const plumbing = graph?.plumbing?.count ? graph.plumbing : null;
  const sideLines = plumbing ? (plumbing.groups || []).slice(0, 6) : [];
  const nbrs = new Map(nodes.map((n) => [n.id, []]));
  for (const e of edges) {
    nbrs.get(e.from).push(e.to);
    nbrs.get(e.to).push(e.from);
  }

  // ----- cells: (column, row) for every node; rows are global so lanes line up -----
  const cell = new Map();
  const bands = [];
  const laneCols = new Map(); // main lane → { start, k }
  let row = 0;
  let mainCols = 0;
  if (main.length || (plumbing && !compact)) {
    const lists = main.map((lane) => nodes.filter((n) => laneOf(n) === lane).sort(order));
    const maxRows = wrapRows(lists.map((l) => l.length));
    let c0 = 0;
    const shape = lists.map((list) => {
      const k = Math.max(1, Math.ceil(list.length / maxRows));
      const rowsPer = laneBlocks(list).reduce((a, [, l]) => a + Math.ceil(l.length / k), 0);
      const out = { start: c0, k, rowsPer };
      c0 += k;
      return out;
    });
    main.forEach((lane, i) => laneCols.set(lane, shape[i]));
    mainCols = c0 + (plumbing ? 1 : 0);
    const place = () => lists.forEach((list, i) => {
      let r = row;
      for (const [, block] of laneBlocks(list)) {
        const per = Math.ceil(block.length / shape[i].k);
        block.forEach((n, j) => cell.set(n.id, { col: shape[i].start + Math.floor(j / per), row: r + (j % per) }));
        r += per;
      }
    });
    place();
    // Fewer crossings: within the same depth, order each lane by the mean row of its neighbours in other lanes.
    // Deterministic sweeps; the ordering with the lowest crossing estimate wins.
    let best = { score: crossingEstimate(edges, cell, (id) => laneById.get(id)), orders: lists.map((l) => l.map((n) => n.id)) };
    for (let sweep = 0; sweep < 8; sweep += 1) {
      lists.forEach((list, i) => {
        const bary = new Map(list.map((n) => {
          const p0 = cell.get(n.id);
          const rs = nbrs.get(n.id).filter((id) => laneById.get(id) !== main[i]).map((id) => cell.get(id)).filter(Boolean).map((p) => p.row);
          return [n.id, rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : p0.row];
        }));
        list.sort((a, b) => (depth.get(a.id) - depth.get(b.id)) || (bary.get(a.id) - bary.get(b.id)) || order(a, b));
      });
      place();
      const score = crossingEstimate(edges, cell, (id) => laneById.get(id));
      if (score < best.score) best = { score, orders: lists.map((l) => l.map((n) => n.id)) };
    }
    const byId = new Map(nodes.map((n) => [n.id, n]));
    best.orders.forEach((ids2, i) => { lists[i] = ids2.map((id) => byId.get(id)); });
    place();
    let rows = Math.max(1, ...shape.map((s) => s.rowsPer));
    if (plumbing) rows = Math.max(rows, Math.ceil((sideLines.length * 24 + L.pad) / (L.nodeH + L.rowGap)));
    bands.push({ kind: 'main', start: row, rows });
    row += rows;
  }
  const perRow = compact ? cols0 : Math.max(mainCols, 3);
  for (const lane of rail) {
    const list = nodes.filter((n) => laneOf(n) === lane).sort(order);
    // Each rail resource sits under the columns of what it connects to; unconnected ones fill from the right
    // (row by row from the left when nothing in the diagram has a connector)
    // (compact: row by row from the left).
    let rows = 0;
    for (const [, block] of laneBlocks(list)) rows += placeBand(block, { cols: perRow, start: row + rows, cell, nbrs, fallback: compact || !edges.length ? (i) => i % perRow : () => perRow - 1 });
    bands.push({ kind: 'rail', lane, start: row, rows });
    row += rows;
  }
  if (compact && plumbing) {
    const rows = Math.max(1, Math.ceil((sideLines.length * 24 + L.pad) / (L.nodeH + L.rowGap)));
    bands.push({ kind: 'side', start: row, rows });
    row += rows;
  }
  const totalRows = row;
  const totalCols = Math.max(mainCols, compact ? perRow : 1, ...[...cell.values()].map((p) => p.col + 1));
  const bandOfRow = (r) => bands.find((b) => r >= b.start && r < b.start + b.rows);

  // ----- containers: the cells of each expanded overview group, per lane (its rows hold nothing else in that lane) -----
  const boxes = [];
  for (const lane of [...main, ...rail]) {
    for (const [key, block] of laneBlocks(nodes.filter((n) => laneOf(n) === lane))) {
      if (!key) continue;
      const cs = block.map((n) => cell.get(n.id));
      const [cols, rows] = [cs.map((p) => p.col), cs.map((p) => p.row)];
      boxes.push({ lane, key, name: block[0].groupName || key, icon: block[0].groupIcon || LANE_ICONS[lane], count: block.length, c0: Math.min(...cols), c1: Math.max(...cols), r0: Math.min(...rows), r1: Math.max(...rows) });
    }
  }
  // A column with a container in it is one margin wider on each side, so nested nodes keep their 16px.
  const inset = (c) => (boxes.some((b) => c >= b.c0 && c <= b.c1) ? 2 * L.pad : L.pad);
  const colW = (c) => L.nodeW + 2 * inset(c);

  // ----- routing plan: trunks per target and side, stubs per source and side, corridor tracks per target -----
  const chans = Array.from({ length: totalCols + 1 }, trackMap);
  const cors = Array.from({ length: totalRows }, trackMap);
  const plans = new Map();
  const into = new Map();
  const kindOf = (e) => (EDGE_KINDS.includes(e.kind) ? e.kind : 'depends');
  // Bundles never mix kinds: each kind of connector into a resource has its own trunk.
  for (const e of edges) {
    const k = `${e.to}\u0000${kindOf(e)}`;
    if (!into.has(k)) into.set(k, []);
    into.get(k).push(e);
  }
  // `apart`: every connector leaves by its own port and track, so connectors share a line only on the way to one target
  // and a join can't be read as a call to something else (the Connections view).
  const apart = Boolean(graph?.apart);
  const pad2 = (v) => String(v).padStart(4, '0');
  for (const [tk, list] of [...into.entries()].sort((a, b) => byText(a[0], b[0]))) {
    const to = list[0].to;
    const kind = kindOf(list[0]);
    const tc = cell.get(to);
    for (const side of ['left', 'right']) {
      const group = list.filter((e) => (side === 'left' ? cell.get(e.from).col <= tc.col : cell.get(e.from).col > tc.col));
      if (!group.length) continue;
      const trunkCh = side === 'left' ? tc.col : tc.col + 1;
      const key = `t:${to}:${side}:${kind}`;
      chans[trunkCh].add(key, `1:${pad2(tc.row)}:${to}`);
      const far = group.filter((e) => {
        const sc = cell.get(e.from).col;
        return side === 'left' ? !(sc === tc.col - 1 || sc === tc.col) : sc !== tc.col + 1;
      });
      let cor = -1;
      if (far.length) {
        const avg = far.reduce((s, e) => s + cell.get(e.from).row, 0) / far.length;
        const below = tc.row + 1 < totalRows && bandOfRow(tc.row + 1) === bandOfRow(tc.row);
        cor = avg > tc.row && below ? tc.row + 1 : tc.row;
        cors[cor].add(key, tk);
      }
      for (const e of group) {
        const sc = cell.get(e.from).col;
        if (!far.includes(e)) {
          plans.set(e, { side, trunkCh, key, exit: sc < tc.col ? 'right' : 'left' });
          continue;
        }
        const exit = sc < tc.col ? 'right' : 'left';
        const stubCh = exit === 'right' ? sc + 1 : sc;
        const stub = `s:${e.from}:${exit}:${kind}${apart ? `:${e.to}` : ''}`;
        chans[stubCh].add(stub, `0:${pad2(cell.get(e.from).row)}:${e.from}`);
        plans.set(e, { side, trunkCh, key, exit, stubCh, stub, cor });
      }
    }
  }
  const chanKeys = chans.map((c) => c.keys());
  const corKeys = cors.map((c) => c.keys());

  // ----- geometry: channel widths and corridor heights grow with their tracks, all on the 8px grid -----
  const chW = chanKeys.map((k, c) => Math.max(c === 0 || c === totalCols ? 0 : L.colGap, TR * (k.length + 1)));
  const chX = [];
  const colX = [];
  let x = L.margin;
  for (let c = 0; c <= totalCols; c += 1) {
    chX[c] = x;
    x += chW[c];
    if (c < totalCols) {
      colX[c] = x;
      x += colW(c);
    }
  }
  const trackX = (c, key) => {
    const keys = chanKeys[c];
    const i = keys.indexOf(key);
    const start = chX[c] + G * Math.floor((chW[c] - TR * (keys.length - 1)) / (2 * G));
    return start + i * TR;
  };
  const corY = [];
  const rowY = [];
  const lanes = [];
  let side = null;
  let y = L.margin;
  for (const b of bands) {
    const top = y;
    y += L.head;
    for (let r = b.start; r < b.start + b.rows; r += 1) {
      corY[r] = y;
      y += Math.max(r === b.start ? G : L.rowGap, TR * (corKeys[r].length + 1));
      if (boxes.some((v) => v.r0 === r)) y += L.head + G;
      rowY[r] = y;
      y += L.nodeH;
      if (boxes.some((v) => v.r1 === r)) y += L.pad;
    }
    const bottom = y + L.pad;
    if (b.kind === 'main') {
      for (const lane of main) {
        const { start: c, k } = laneCols.get(lane);
        lanes.push({ id: lane, name: name(lane), x: colX[c], y: top, w: colX[c + k - 1] + colW(c + k - 1) - colX[c], h: bottom - top, rail: false, cols: k });
      }
      if (plumbing) side = { x: colX[mainCols - 1], y: top, w: colW(mainCols - 1), h: bottom - top, title: 'Access and policies', count: plumbing.count, lines: sideLines };
    } else if (b.kind === 'side') {
      side = { x: colX[0], y: top, w: colX[totalCols - 1] + colW(totalCols - 1) - colX[0], h: bottom - top, title: 'Access and policies', count: plumbing.count, lines: sideLines };
    } else {
      lanes.push({ id: b.lane, name: name(b.lane), x: colX[0], y: top, w: colX[totalCols - 1] + colW(totalCols - 1) - colX[0], h: bottom - top, rail: true });
    }
    y = bottom + L.laneGap;
  }
  const corTrackY = (r, key) => corY[r] + TR * (corKeys[r].indexOf(key) + 1);
  const contentBottom = bands.length ? y - L.laneGap : L.margin;
  const outNodes = nodes.map((n) => {
    const c = cell.get(n.id);
    return { ...n, x: colX[c.col] + inset(c.col), y: rowY[c.row], w: L.nodeW, h: L.nodeH, lane: n.lane, col: c.col, row: c.row, rail: rail.includes(laneOf(n)) };
  });
  const containers = boxes.map(({ c0, c1, r0, r1, ...b }) => ({ ...b, x: colX[c0] + L.pad, y: rowY[r0] - L.head - G, w: colX[c1] + colW(c1) - colX[c0] - 2 * L.pad, h: rowY[r1] + L.nodeH + L.pad - (rowY[r0] - L.head - G) }));
  const at = new Map(outNodes.map((n) => [n.id, n]));

  // ----- points -----
  const portOf = new Map();
  if (apart) {
    const sides = new Map();
    for (const e of edges) {
      const k = `${e.from}\u0000${plans.get(e).exit}`;
      if (!sides.has(k)) sides.set(k, []);
      sides.get(k).push(e);
    }
    for (const list of sides.values()) {
      const right = plans.get(list[0]).exit === 'right';
      // Higher targets leave higher. The ports avoid every arriving line and the ones used across the same channel.
      list.sort((a, b) => cell.get(a.to).row - cell.get(b.to).row || byText(a.to, b.to));
      const ports = right ? APART_PORTS.right : APART_PORTS.left;
      list.forEach((e, i) => portOf.set(e, ports[i % ports.length]));
    }
  }
  const outEdges = edges.map((e) => {
    const s = at.get(e.from);
    const t = at.get(e.to);
    const p = plans.get(e);
    // Granted access leaves and enters on its own ports, so a dashed line never runs over a solid one.
    const access = kindOf(e) === 'access';
    const sp = portOf.has(e) ? [p.exit === 'right' ? s.x + s.w : s.x, s.y + portOf.get(e)] : p.exit === 'right' ? [s.x + s.w, s.y + (access ? PORTS.accessOut : PORTS.outRight)] : [s.x, s.y + (access ? PORTS.accessOut : PORTS.outLeft)];
    const tp = p.side === 'left' ? [t.x, t.y + (access ? PORTS.accessIn : PORTS.inLeft)] : [t.x + t.w, t.y + (access ? PORTS.accessIn : PORTS.inRight)];
    const tx = trackX(p.trunkCh, p.key);
    const pts = p.stub
      ? [sp, [trackX(p.stubCh, p.stub), sp[1]], [trackX(p.stubCh, p.stub), corTrackY(p.cor, p.key)], [tx, corTrackY(p.cor, p.key)], [tx, tp[1]], tp]
      : [sp, [tx, sp[1]], [tx, tp[1]], tp];
    return { ...e, points: simplify(pts) };
  });

  // ----- legend: always shown (the guidance asks for one), listing only what this diagram uses -----
  const junctions = findJunctions(outEdges, apart);
  const items = [];
  // Colours first: one entry per function drawn (the access group is drawn in the security colour).
  const drawn = [...main, ...rail];
  if (plumbing && !drawn.includes('Security')) drawn.push('Security');
  const colors = drawn.map((lane) => ({ kind: 'color', lane, text: fitText(name(lane), '', { px: LEGEND_NAME_PX, size: 12 }) }));
  // A view of something other than dependencies (Connections) brings its own words for the lines.
  const words = { depends: 'Depends on (arrow points to the dependency)', data: 'Reads or writes data (heavier line)', access: 'Access granted by an IAM policy (dashed)', ...(graph?.lineWords || {}) };
  if (outEdges.some((e) => kindOf(e) === 'depends' && !e.plain)) items.push({ kind: 'edge', text: words.depends });
  if (outEdges.some((e) => e.plain)) items.push({ kind: 'plain', text: words.plain });
  if (outEdges.some((e) => kindOf(e) === 'data')) items.push({ kind: 'data', text: words.data });
  if (outEdges.some((e) => kindOf(e) === 'access')) items.push({ kind: 'access', text: words.access });
  if (junctions.length) items.push({ kind: 'junction', text: 'Lines merge: shared route to one resource' });
  if (outNodes.some((n) => nodeBadges(n).some((b) => b.kind === 'failed'))) items.push({ kind: 'failed', text: 'Failed or to be replaced (red dashed outline)' });
  if (outNodes.some((n) => n.drift)) items.push({ kind: 'drift', text: 'Drift: differs from the configuration' });
  if (outNodes.some((n) => n.incident)) items.push({ kind: 'incident', text: 'Incident: affected by an IBM Cloud incident' });
  if (outNodes.some((n) => n.count > 1)) items.push({ kind: 'multi', text: 'Several instances (×N)' });
  if (outNodes.some((n) => n.foldedCount)) items.push({ kind: 'folded', text: '+N: rules, keys, records… folded in (select to list)' });
  if (outNodes.some((n) => n.members)) items.push({ kind: 'overview', text: 'Overview: one box per group (side bar, select to expand)' });
  if (containers.length) items.push({ kind: 'container', text: 'Expanded group, nested in its function' });
  if (plumbing) items.push({ kind: 'collapsed', text: 'Collapsed group (dashed)' });
  items.push({ kind: 'group', text: 'Group: resources by function' });
  let width = Math.max(x + L.margin, 640);
  const legendTop = contentBottom + L.laneGap;
  const lx = L.margin + L.pad;
  let ly = legendTop + L.head + G;
  // Two blocks, each on its own even columns: the colours, then the shapes, lines and badges.
  const placedItems = [];
  for (const list of [colors, items]) {
    if (!list.length) continue;
    const w = Math.max(...list.map((it) => 40 + Math.ceil(Math.max(it.text.length * 6.4, textWidth(it.text, 12)) / G) * G + 24));
    const per = Math.max(1, Math.floor((width - 2 * lx + 24) / w));
    list.forEach((it, k) => placedItems.push({ ...it, x: lx + (k % per) * w, y: ly + Math.floor(k / per) * 24 }));
    ly += Math.ceil(list.length / per) * 24 + G;
  }
  // What a picture must say about itself wherever it's saved or pasted (a cost estimate's limits), wrapped to the width.
  const notes = [];
  for (const note of (Array.isArray(graph?.notes) ? graph.notes : []).slice(0, 8)) {
    let line = '';
    for (const word of String(note).slice(0, 600).split(' ')) {
      if (line && textWidth(`${line} ${word}`, 12) > width - 2 * lx) {
        notes.push(line);
        line = word;
      } else line = line ? `${line} ${word}` : word;
    }
    if (line) notes.push(line);
  }
  const placedNotes = notes.map((text, k) => ({ text, x: lx, y: ly + 4 + k * 20 }));
  if (notes.length) ly += notes.length * 20 + G + 4;
  const legend = { x: L.margin, y: legendTop, w: width - 2 * L.margin, h: ly - legendTop, items: placedItems, ...(placedNotes.length ? { notes: placedNotes } : {}) };
  const height = legend.y + legend.h + L.margin;
  width = Math.round(width);
  return { width, height: Math.round(height), lanes, containers, nodes: outNodes, edges: outEdges, side, junctions, legend };
}

/** Drop repeated and collinear middle points so each run is one segment. */
function simplify(pts) {
  const out = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (last && last[0] === p[0] && last[1] === p[1]) continue;
    if (out.length >= 2) {
      const a = out[out.length - 2];
      if ((a[0] === last[0] && last[0] === p[0]) || (a[1] === last[1] && last[1] === p[1])) out.pop();
    }
    out.push(p);
  }
  return out;
}

/** Every segment of a connector as [x1, y1, x2, y2] with x1 ≤ x2 and y1 ≤ y2. */
export function edgeSegments(e) {
  const out = [];
  for (let i = 1; i < e.points.length; i += 1) {
    const [a, b] = [e.points[i - 1], e.points[i]];
    out.push([Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])]);
  }
  return out;
}
const onSeg = ([x1, y1, x2, y2], [px, py]) => px >= x1 && px <= x2 && py >= y1 && py <= y2 && (x1 === x2 ? px === x1 : py === y1);

/**
 * Points where a bundle branches: three or more directions meet among connectors that share an end (the same target,
 * or the same source). Lines that merely cross never make a dot, so each dot means exactly one shared route.
 */
function findJunctions(edges, apart = false) {
  const groups = new Map();
  for (const e of edges) {
    for (const k of [`to:${e.to}:${e.kind || ''}`, ...(apart ? [] : [`from:${e.from}:${e.kind || ''}`])]) {
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(e);
    }
  }
  const out = new Map();
  for (const list of groups.values()) if (list.length > 1) for (const p of bundleJunctions(list)) out.set(`${p[0]},${p[1]}`, p);
  return [...out.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

function bundleJunctions(edges) {
  const dirs = new Map();
  const add = (p, d) => {
    const k = `${p[0]},${p[1]}`;
    if (!dirs.has(k)) dirs.set(k, { p, d: new Set() });
    dirs.get(k).d.add(d);
  };
  const corners = new Set(edges.flatMap((e) => e.points.slice(1, -1).map((p) => `${p[0]},${p[1]}`)));
  for (const e of edges) {
    for (let i = 1; i < e.points.length; i += 1) {
      const [a, b] = [e.points[i - 1], e.points[i]];
      const d = a[0] === b[0] ? (b[1] > a[1] ? 'S' : 'N') : (b[0] > a[0] ? 'E' : 'W');
      const back = { N: 'S', S: 'N', E: 'W', W: 'E' }[d];
      add(a, d);
      add(b, back);
      // A corner of another connector lying inside this segment is a pass-through point here.
      for (const k of corners) {
        const [px, py] = k.split(',').map(Number);
        if ((px !== a[0] || py !== a[1]) && (px !== b[0] || py !== b[1]) && onSeg(edgeSegments({ points: [a, b] })[0], [px, py])) {
          add([px, py], d);
          add([px, py], back);
        }
      }
    }
  }
  return [...dirs.values()].filter((v) => v.d.size >= 3).map((v) => v.p).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

/* ---------- exports ---------- */

export function escapeXml(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);
}
const clip = (v, n) => {
  const s = String(v ?? '');
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
};
const num = (v) => Math.round(v * 10) / 10;

/** Status cues for a node: each a short word with a colour, so status never relies on colour alone. */
export function nodeBadges(n) {
  const out = [];
  if (/fail|error/i.test(n.status || '')) out.push({ kind: 'failed', text: 'Failed' });
  else if (/taint/i.test(n.status || '')) out.push({ kind: 'failed', text: 'Replace' });
  if (n.drift) out.push({ kind: 'drift', text: 'Drift' });
  if (n.incident) out.push({ kind: 'incident', text: 'Incident' });
  return out;
}

// Advance widths of IBM Plex Sans SemiBold in em, by character (Regular is a little narrower).
const GLYPH_EM = [[0.31, " '!,.:;ijl"], [0.37, '()[]ft{}Ir|-'], [0.47, '"/\\?Lcsvyz·'], [0.57, '*J_aegkox'], [0.62, '$+<=>EFSTZ^`bdhnpqu~0123456789×'], [0.67, '#ABCPRVXY'], [0.72, '&DGHKNOQU'], [0.82, 'Mw'], [0.92, '@m…'], [0.97, '%W']];
const EM = new Map(GLYPH_EM.flatMap(([w, chars]) => [...chars].map((c) => [c, w])));
/** About how wide a text is in px (never much under), without a browser: the same on the server. */
export function textWidth(text, size = 14) {
  return [...String(text ?? '')].reduce((w, c) => w + (EM.get(c) ?? (c.codePointAt(0) < 0x2e80 ? 0.72 : 1.05)), 0) * size;
}
/**
 * `head` + `tail` within `px` (and `max` characters), shortening the head first with "…" so the tail (qualifier, ×N)
 * always shows.
 */
export function fitText(head, tail, { px, size, max = Infinity }) {
  const h = [...String(head ?? '')];
  const fits = (s) => [...s].length <= max && textWidth(s, size) <= px;
  if (fits(h.join('') + tail)) return h.join('') + tail;
  for (let n = h.length - 1; n > 0; n -= 1) {
    const s = `${h.slice(0, n).join('').trimEnd()}…${tail}`;
    if (fits(s)) return s;
  }
  return `…${tail}`;
}
/** The widest a group name may be in the legend. */
const LEGEND_NAME_PX = 160;
// What a colour block node leaves for text: its width less the block, the 16px margin and 8px on the right.
const NODE_TEXT_PX = LAYOUT.nodeW - LAYOUT.block - LAYOUT.pad - LAYOUT.grid;

/**
 * The two lines of a node: its name (with "×N" for several instances, the guidance's multi-instance mark) and its
 * product, with the qualifier that tells same-named nodes apart (drawn at 12px). Names stop at 18 characters, sooner
 * when they are wide (capitals); the qualifier and count survive clipping.
 */
export function nodeLines(n) {
  const count = n.count > 1 ? ` ×${n.count}` : '';
  const q = n.qualifier ? ` · ${fitText(n.qualifier, '', { px: 84, size: 12, max: 12 })}` : '';
  return [fitText(n.name, count, { px: NODE_TEXT_PX, size: 14, max: 18 }), fitText(n.product || n.type, q, { px: NODE_TEXT_PX, size: q ? 12 : 14, max: q ? 25 : 22 })];
}

/** The name a person reads for a node: name, its qualifier when one is needed, product. */
export function nodeTitle(n) {
  return `${n.name}${n.qualifier ? ` · ${n.qualifier}` : ''}`;
}

/** What a node has folded in, in words: "6 Security group rules, 1 IAM policy". */
export function foldedText(n) {
  return (n.folded || []).map((f) => `${f.count} ${f.label}`).join(', ');
}

/** Accessible name for a node: name, qualifier, product, lane, region, status. */
export function nodeLabel(n, style = DEFAULT_DIAGRAM_STYLE) {
  const parts = [nodeTitle(n), n.product || n.type, `${style.names?.[n.lane] || n.lane} group`];
  if (n.count > 1) parts.push(`${n.count} instances`);
  if (n.members) parts.push(`group of ${n.members} resources`);
  if (n.foldedCount) parts.push(`includes ${foldedText(n)}`);
  if (n.region && n.region !== 'global') parts.push(n.region);
  for (const b of nodeBadges(n)) parts.push(b.text);
  return parts.filter(Boolean).join(', ');
}

/** An SVG path through orthogonal points: square elbows, or 8px rounded elbows when the style asks for them. */
function pathData(points, corners) {
  if (corners !== 'rounded' || points.length < 3) return points.map(([x, y], i) => `${i ? 'L' : 'M'}${num(x)},${num(y)}`).join(' ');
  const r = 8;
  let d = `M${num(points[0][0])},${num(points[0][1])}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const [p, c, n] = [points[i - 1], points[i], points[i + 1]];
    const k1 = Math.min(r, Math.hypot(c[0] - p[0], c[1] - p[1]) / 2);
    const k2 = Math.min(r, Math.hypot(n[0] - c[0], n[1] - c[1]) / 2);
    const a = [c[0] - Math.sign(c[0] - p[0]) * k1, c[1] - Math.sign(c[1] - p[1]) * k1];
    const b = [c[0] + Math.sign(n[0] - c[0]) * k2, c[1] + Math.sign(n[1] - c[1]) * k2];
    d += ` L${num(a[0])},${num(a[1])} Q${num(c[0])},${num(c[1])} ${num(b[0])},${num(b[1])}`;
  }
  const last = points[points.length - 1];
  return `${d} L${num(last[0])},${num(last[1])}`;
}

/**
 * The whole diagram as a standalone SVG document (all text escaped). `selected` rings one node and fades the
 * connectors that aren't its own; `theme: 'dark'`
 * uses the dark colours (Gray 100 canvas); `contrast: 'high'` the high contrast ones with 2px outlines; `interactive`
 * makes each node a named, focusable button for the viewer.
 *
 * IBM Design Language large nodes: a group is an expanded side bar node (1px outline, 4px bar over its 48px head, a
 * 24px icon and its name on a Color 10 fill), a resource a colour block node (a 48px block with a White or Black icon)
 * on White, and an overview box a side bar node, because it is a closed group. Each is drawn in one colour.
 */
export function renderSvg(layout, style = DEFAULT_DIAGRAM_STYLE, { title = 'Architecture', description = '', selected = '', theme = 'light', contrast = '', interactive = false, iconPack = null } = {}) {
  const T = diagramTokens(style, { theme, contrast });
  const C = Object.fromEntries(LANE_IDS.map((l) => [l, laneColors(l, style, { theme, contrast })]));
  const colorsOf = (lane) => C[lane] || C.Other;
  const line = contrast === 'high' ? 2 : 1;
  const L = LAYOUT;
  const out = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${layout.width} ${layout.height}" width="${layout.width}" height="${layout.height}" role="img" aria-labelledby="arch-title arch-desc" font-family="${escapeXml(style.font)}" data-theme="${theme === 'dark' ? 'dark' : 'light'}"${contrast === 'high' ? ' data-contrast="high"' : ''}>`);
  out.push(`<title id="arch-title">${escapeXml(title)}</title><desc id="arch-desc">${escapeXml(description)}</desc>`);
  out.push(`<defs><marker id="arch-arrow" viewBox="0 0 8 8" refX="8" refY="4" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0,0 L8,4 L0,8 z" fill="${T.edge}"/></marker></defs>`);
  out.push(`<rect width="100%" height="100%" fill="${T.background}"/>`);
  // A group: outline, fill, the bar over its head, its icon and its name.
  const group = (g, { colors, fill, icon, text, dashed = false }) => `<rect x="${g.x}" y="${g.y}" width="${g.w}" height="${g.h}" fill="${fill}" stroke="${colors.primary}" stroke-width="${line}"${dashed ? ' stroke-dasharray="4 4"' : ''}/><rect class="arch-bar" x="${g.x}" y="${g.y}" width="${L.bar}" height="${L.head}" fill="${colors.primary}"/>${iconSvg(icon, { x: g.x + L.pad, y: g.y + (L.head - L.icon) / 2, size: L.icon, color: T.text, pack: iconPack })}<text x="${g.x + 2 * L.pad + L.icon}" y="${g.y + 29}" font-size="14" font-weight="600" fill="${T.text}">${escapeXml(fitText(text, '', { px: g.w - 3 * L.pad - L.icon, size: 14 }))}</text>`;
  for (const l of layout.lanes) {
    out.push(`<g class="arch-lane" data-lane="${escapeXml(l.id)}">${group(l, { colors: colorsOf(l.id), fill: colorsOf(l.id).fill, icon: LANE_ICONS[l.id] || LANE_ICONS.Other, text: l.name })}</g>`);
  }
  // Expanded groups: White inside their lane's Color 10, so nesting alternates.
  for (const c of layout.containers || []) {
    out.push(`<g class="arch-container" data-lane="${escapeXml(c.lane)}" data-group="${escapeXml(c.key)}">${group(c, { colors: colorsOf(c.lane), fill: T.node, icon: c.icon, text: `${c.name} (${c.count})` })}</g>`);
  }
  if (layout.side) {
    const s = layout.side;
    out.push(`<g class="arch-side">${group(s, { colors: C.Security, fill: C.Security.fill, icon: 'user--admin', text: `${s.title} (${s.count})`, dashed: true })}`);
    s.lines.forEach((g, i) => out.push(`<text x="${s.x + L.pad}" y="${s.y + L.head + 16 + i * 24}" font-size="12" fill="${T.muted}">${escapeXml(clip(`${g.count} × ${g.label}`, 34))}</text>`));
    out.push('</g>');
  }
  // With a resource selected, its own connectors stand out: the others fade and go underneath.
  const ownEdge = (e) => e.from === selected || e.to === selected;
  const focused = Boolean(selected) && layout.edges.some(ownEdge);
  const faded = (dim) => (focused && dim ? ` opacity="${contrast === 'high' ? 0.35 : 0.2}"` : '');
  const ownRuns = focused ? layout.edges.filter(ownEdge).flatMap(edgeSegments) : [];
  // Heavier data lines first, so a thinner line that meets one stays visible.
  const edgeRank = (e) => (focused && ownEdge(e) ? 3 : 0) + (e.kind === 'data' ? 0 : e.kind === 'access' ? 2 : 1);
  for (const e of [...layout.edges].sort((a, b) => edgeRank(a) - edgeRank(b))) {
    const kind = EDGE_KINDS.includes(e.kind) ? e.kind : 'depends';
    out.push(`<path class="arch-edge" data-kind="${kind}" data-from="${escapeXml(e.from)}" data-to="${escapeXml(e.to)}" d="${pathData(e.points, style.corners)}" fill="none" stroke="${T.edge}" stroke-width="${kind === 'data' ? EDGE_DATA_WIDTH : L.edge}"${kind === 'access' ? ` stroke-dasharray="${EDGE_DASH}"` : ''} stroke-linejoin="miter"${e.plain ? '' : ' marker-end="url(#arch-arrow)"'}${faded(!ownEdge(e))}/>`);
  }
  for (const [jx, jy] of layout.junctions || []) out.push(`<circle class="arch-junction" cx="${jx}" cy="${jy}" r="4" fill="${T.edge}"${faded(!ownRuns.some((s) => onSeg(s, [jx, jy])))}/>`);
  for (const n of layout.nodes) {
    const badges = nodeBadges(n);
    const failed = badges.some((b) => b.kind === 'failed');
    const sel = n.id === selected;
    const label = nodeLabel(n, style);
    const attrs = interactive ? ` tabindex="-1" role="button" aria-label="${escapeXml(n.members ? `${label}, select to expand` : label)}"${sel ? ' aria-current="true"' : ''}${n.members ? ' aria-expanded="false"' : ''}` : '';
    out.push(`<g class="arch-node${sel ? ' is-selected' : ''}" data-node-id="${escapeXml(n.id)}" transform="translate(${n.x},${n.y})"${attrs}><title>${escapeXml(label)}</title>`);
    const colors = colorsOf(n.lane);
    // Inside an expanded group (White) a node takes the Color 10 fill, so nesting alternates.
    const fill = n.groupKey && !n.members ? colors.fill : T.node;
    // Selection is a ring around the node, so the node keeps its one colour.
    if (sel) out.push(`<rect class="arch-ring" x="-5" y="${n.count > 1 ? -13 : -5}" width="${n.w + (n.count > 1 ? 18 : 10)}" height="${n.h + (n.count > 1 ? 18 : 10)}" fill="${T.selected}" stroke="${T.accent}" stroke-width="3"/>`);
    // Several instances: two offset outlines behind the node, the count after the name.
    if (n.count > 1) for (const o of [8, 4]) out.push(`<rect x="${o}" y="${-o}" width="${n.w}" height="${n.h}" fill="${fill}" stroke="${colors.primary}" stroke-width="${line}"/>`);
    out.push(`<rect class="arch-box" width="${n.w}" height="${n.h}" fill="${fill}" stroke="${colors.primary}" stroke-width="${line}"/>`);
    const block = !n.members;
    out.push(`<rect class="${block ? 'arch-block' : 'arch-bar'}" width="${block ? L.block : L.bar}" height="${n.h}" fill="${colors.primary}"/>`);
    // Failed: a red dashed outline over the whole box, with the word on its badge.
    if (failed) out.push(`<rect class="arch-failed" width="${n.w}" height="${n.h}" fill="none" stroke="${T.node}" stroke-width="3"/><rect width="${n.w}" height="${n.h}" fill="none" stroke="${T.danger}" stroke-width="2" stroke-dasharray="6 3"/>`);
    out.push(iconSvg(n.icon, { x: block ? (L.block - L.icon) / 2 : L.pad, y: (n.h - L.icon) / 2, size: L.icon, color: block ? colors.ink : T.text, pack: iconPack }));
    const tx = block ? L.block + L.pad : L.pad * 2 + L.icon;
    const [line1, line2] = nodeLines(n);
    out.push(`<text x="${tx}" y="28" font-size="14" font-weight="600" fill="${T.text}">${escapeXml(line1)}</text>`);
    // A qualified product line ("Subnet · management") drops to 12px, the smallest diagram text, to fit both.
    out.push(`<text x="${tx}" y="46" font-size="${n.qualifier ? 12 : 14}" fill="${T.muted}">${escapeXml(line2)}</text>`);
    // Folded children: a "+N" tab on the bottom edge (the inspect panel lists them).
    if (n.foldedCount) {
      const t = `+${n.foldedCount}`;
      const w = Math.ceil((t.length * 7 + 12) / 2) * 2;
      out.push(`<g class="arch-fold"><rect x="${n.w - 8 - w}" y="${n.h - 8}" width="${w}" height="16" fill="${T.node}" stroke="${colors.primary}" stroke-width="${line}"/><text x="${n.w - 8 - w / 2}" y="${n.h + 4}" font-size="12" text-anchor="middle" fill="${T.text}">${escapeXml(t)}</text></g>`);
    }
    let bx = n.w - 8;
    for (const b of badges.slice(0, 2).reverse()) {
      const w = Math.ceil((b.text.length * 6.6 + 16) / 2) * 2;
      bx -= w;
      const tone = b.kind === 'drift' ? T.warning : T.danger;
      const ink = b.kind === 'drift' ? T.warningInk : T.dangerInk;
      out.push(`<g class="arch-badge"><rect x="${num(bx)}" y="-8" width="${num(w)}" height="16" rx="8" fill="${tone}" stroke="${b.kind === 'drift' ? ink : tone}" stroke-width="1"/><text x="${num(bx + w / 2)}" y="4" font-size="12" text-anchor="middle" fill="${ink}">${escapeXml(b.text)}</text></g>`);
      bx -= 4;
    }
    out.push('</g>');
  }
  if (layout.legend) out.push(renderLegend(layout.legend, T, colorsOf));
  out.push('</svg>');
  return out.join('');
}

/* ---------- IBM Cloud catalog export ---------- */

/**
 * Limits for the catalog SVG. IBM Cloud's architecture diagram guidance (github.com/IBM-Cloud/architecture-icons:
 * export as SVG, page size, embed images and fonts, a set background colour, not transparent) documents no size
 * limit, so Workplane keeps a conservative one: under 1 MB, at most the widest IBM Design Language artboard
 * (1584px), self-contained (no scripts, event handlers, external links or foreignObject).
 */
export const CATALOG_SVG_LIMITS = Object.freeze({ maxBytes: 1024 * 1024, maxWidth: 1584, maxHeight: 4096 });

/**
 * A catalog-ready SVG (Catalog Management → your offering → Architecture): the light Carbon diagram on a solid White
 * background, an accessible <title> and <desc> (the full text description), IBM Plex Sans embedded as base64 WOFF2
 * when given (`fonts.regular`, `fonts.semibold`; otherwise web-safe fallbacks), no interactivity, scaled to fit the
 * 1584px artboard.
 */
export function toCatalogSvg(layout, style = DEFAULT_DIAGRAM_STYLE, { title = 'Architecture', description = '', fonts = {} } = {}) {
  const lightStyle = { ...style, font: "'IBM Plex Sans', 'Helvetica Neue', Arial, sans-serif" };
  let svg = renderSvg(layout, lightStyle, { title, description: String(description).slice(0, 4000), theme: 'light' });
  const { scale } = catalogFit(layout);
  const w = Math.round(layout.width * scale);
  const hgt = Math.round(layout.height * scale);
  svg = svg.replace(`width="${layout.width}" height="${layout.height}"`, `width="${w}" height="${hgt}"`);
  const face = (b64, weight) => (/^[A-Za-z0-9+/=]+$/.test(String(b64 || '')) && b64 ? `@font-face{font-family:'IBM Plex Sans';font-weight:${weight};font-style:normal;src:url(data:font/woff2;base64,${b64}) format('woff2');}` : '');
  const css = face(fonts.regular, 400) + face(fonts.semibold, 600);
  if (css) svg = svg.replace('<defs>', `<defs><style>/* IBM Plex Sans, SIL Open Font License 1.1 */${css}</style>`);
  return svg;
}

/** The smallest text in a diagram (legend, side group) in px, before any scaling. */
export const MIN_DIAGRAM_TEXT = 12;

/**
 * How a layout fits the catalog artboard: the scale, the smallest text size after scaling, and whether that stays
 * readable (at least 12px). When it doesn't, the viewer offers the overview (overviewGraph) instead.
 */
export function catalogFit(layout) {
  const scale = Math.min(1, CATALOG_SVG_LIMITS.maxWidth / layout.width, CATALOG_SVG_LIMITS.maxHeight / layout.height);
  const minText = Math.round(MIN_DIAGRAM_TEXT * scale * 10) / 10;
  return { scale, minText, readable: minText >= MIN_DIAGRAM_TEXT };
}

/** Above this many resources the viewer opens on the overview (one box per group). */
export const OVERVIEW_MIN_NODES = 40;
export const OVERVIEW_GROUPINGS = Object.freeze(['service', 'module']);

/** The last module call of a module path in words: module.lz.module.vpc["workload"] → "vpc workload" ("root" when none). */
export function moduleLabel(module) {
  const segs = String(module || '').match(/module\.[A-Za-z0-9_-]+(?:\["[^"]*"\])?/g) || [];
  const last = segs.pop();
  if (!last) return 'root';
  const m = /^module\.([^[]+)(?:\["([^"]*)"\])?$/.exec(last);
  return m ? [m[1], m[2]].filter(Boolean).join(' ') : 'module';
}

/** The overview group a node belongs to: its service in its lane (VPC, Code Engine…), or its module instance. */
export function overviewKey(n, by = 'service') {
  const cfg = n.config ? `${n.config}:` : '';
  return by === 'module' ? `${cfg}module:${n.module || ''}` : `${cfg}${n.lane}:${n.service || n.product || n.type}`;
}

const mostCommon = (values, rank = () => 0) => {
  const m = new Map();
  values.forEach((v) => m.set(v, (m.get(v) || 0) + 1));
  return [...m.entries()].sort((a, b) => b[1] - a[1] || rank(a[0]) - rank(b[0]) || byText(String(a[0]), String(b[0])))[0]?.[0];
};

/**
 * The overview of a graph: one node per group (by service in each lane, or by module instance) with the number of
 * resources it holds (`members`, `memberIds`, `groupKey`); a group of one stays the resource itself, and groups in
 * `expanded` (keys) show their resources in place. Edges are merged between groups and reduced again. Same shape as
 * a graph, so it lays out and exports the same way.
 */
export function overviewGraph(graph, { by = 'service', expanded = [] } = {}) {
  const open = new Set(expanded);
  const buckets = new Map();
  const groupName = (n) => (by === 'module' ? moduleLabel(n.module) : (n.service || n.product || n.type));
  for (const n of [...(graph?.nodes || [])].sort((x, y) => byText(x.id, y.id))) {
    const key = overviewKey(n, by);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(n);
  }
  const nodes = [];
  const groupOf = new Map();
  for (const [key, members] of [...buckets.entries()].sort((a, b) => byText(a[0], b[0]))) {
    if (members.length < 2 || open.has(key)) {
      for (const n of members) {
        nodes.push(members.length > 1 ? { ...n, groupKey: key, groupName: groupName(members[0]), groupIcon: mostCommon(members.map((m) => m.icon)) } : n);
        groupOf.set(n.id, n.id);
      }
      continue;
    }
    const first = members[0];
    const id = `overview:${key}`;
    const lane = mostCommon(members.map((n) => n.lane), (l) => LANE_IDS.indexOf(l));
    const failed = members.find((n) => nodeBadges(n).some((b) => b.kind === 'failed'));
    const g = {
      id,
      address: key,
      type: by === 'module' ? 'module' : first.type,
      name: groupName(first),
      product: `${by === 'module' ? 'Module · ' : ''}${members.length} resources`,
      lane,
      icon: mostCommon(members.map((n) => n.icon)),
      region: members.every((n) => n.region === first.region) ? first.region : 'global',
      count: 1,
      members: members.length,
      instances: members.reduce((a, n) => a + (n.count || 1), 0),
      memberIds: members.map((n) => n.id),
      groupKey: key,
      status: failed ? failed.status : 'active',
      ...(first.config ? { config: first.config } : {}),
      ...(by === 'module' && first.module ? { module: first.module } : {})
    };
    const drift = members.find((n) => n.drift);
    const incident = members.find((n) => n.incident);
    if (drift) g.drift = drift.drift;
    if (incident) g.incident = incident.incident;
    const noticeIds = [...new Set(members.flatMap((n) => n.noticeIds || []))];
    if (noticeIds.length) g.noticeIds = noticeIds;
    nodes.push(g);
    for (const n of members) groupOf.set(n.id, id);
  }
  const rank = { data: 3, depends: 2, access: 1 };
  const edges = new Map();
  for (const e of [...(graph?.edges || [])].sort((x, y) => byText(`${x.from}>${x.to}`, `${y.from}>${y.to}`))) {
    const [from, to] = [groupOf.get(e.from), groupOf.get(e.to)];
    if (!from || !to || from === to) continue;
    const k = `${from}>${to}`;
    const prev = edges.get(k);
    const kind = e.kind || 'depends';
    if (!prev || rank[kind] > rank[prev.kind]) edges.set(k, { from, to, kind });
  }
  return { ...graph, nodes, edges: reduceEdges([...edges.values()]).map(({ from, to, kind }) => ({ from, to, kind })), overview: true, overviewBy: by };
}

/**
 * The layout for the catalog export: the normal layout when its text stays readable on the 1584px artboard, else the
 * compact layout (every lane a band) with the most columns that keeps text at 12px or more, else the most readable.
 */
export function catalogLayout(graph, style = DEFAULT_DIAGRAM_STYLE) {
  const full = layoutGraph(graph, style);
  if (catalogFit(full).readable) return full;
  let best = full;
  for (let cols = 6; cols >= 2; cols -= 1) {
    const l = layoutGraph(graph, style, { compact: { cols } });
    if (catalogFit(l).readable) return l;
    if (catalogFit(l).minText > catalogFit(best).minText) best = l;
  }
  return best;
}

/**
 * Soft problems with a catalog SVG that still let it download: IBM Plex Sans not embedded (the viewer's machine
 * would substitute a font), or text scaled under 12px.
 */
export function catalogSvgWarnings(svg, layout) {
  const out = [];
  if (!/@font-face\{font-family:'IBM Plex Sans'/.test(String(svg || ''))) out.push('IBM Plex Sans couldn’t be embedded, so viewers may see a substitute font');
  const fitInfo = layout ? catalogFit(layout) : null;
  if (fitInfo && !fitInfo.readable) out.push(`at catalog size the smallest text is ${fitInfo.minText}px, under ${MIN_DIAGRAM_TEXT}px`);
  return out;
}

/** Why an SVG would not be catalog-ready ([] when it is): size, dimensions, self-containment, title, background. */
export function catalogSvgProblems(svg) {
  const s = String(svg || '');
  const out = [];
  const bytes = typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(s).length : s.length;
  if (!/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/.test(s)) out.push('it must start with an <svg> element in the SVG namespace');
  if (bytes > CATALOG_SVG_LIMITS.maxBytes) out.push(`it is ${Math.round(bytes / 1024)} KB, over ${CATALOG_SVG_LIMITS.maxBytes / 1024} KB`);
  const m = s.match(/^<svg[^>]*\swidth="(\d+)" height="(\d+)"/);
  if (!m) out.push('it needs a width and height');
  else if (Number(m[1]) > CATALOG_SVG_LIMITS.maxWidth || Number(m[2]) > CATALOG_SVG_LIMITS.maxHeight) out.push(`it is ${m[1]}×${m[2]}, over ${CATALOG_SVG_LIMITS.maxWidth}×${CATALOG_SVG_LIMITS.maxHeight}`);
  if (!/viewBox="0 0 \d+ \d+"/.test(s)) out.push('it needs a viewBox');
  if (!/<title[^>]*>[^<]+<\/title>/.test(s)) out.push('it needs a <title>');
  if (!/<desc[^>]*>[^<]*<\/desc>/.test(s)) out.push('it needs a <desc>');
  if (/<script|<foreignObject|<iframe|<embed|<object/i.test(s)) out.push('it must not contain scripts or embedded documents');
  if (/\son[a-z]+\s*=/i.test(s)) out.push('it must not contain event handlers');
  if (/(href|src)\s*=\s*"(?!#|data:)/i.test(s) || /url\((?!#|data:)/i.test(s) || /@import/i.test(s)) out.push('it must not reference external files');
  if (/tabindex|role="button"/.test(s)) out.push('it must not be interactive');
  if (!/<rect width="100%" height="100%" fill="#ffffff"\/>/.test(s)) out.push('it needs a solid White background');
  return out;
}

/** The legend: each line style, outline, badge and group the diagram uses, with a word for each. */
function renderLegend(lg, T, colorsOf) {
  const out = [`<g class="arch-legend"><rect x="${lg.x}" y="${lg.y}" width="${lg.w}" height="${lg.h}" fill="${T.background}" stroke="${T.border}" stroke-width="1"/><text x="${lg.x + LAYOUT.pad}" y="${lg.y + 28}" font-size="14" font-weight="600" fill="${T.text}">Legend</text>`];
  for (const it of lg.items) {
    const { x, y } = it;
    const c = it.kind === 'color' ? colorsOf(it.lane) : null;
    const bar = `<rect x="${x}" y="${y - 8}" width="${LAYOUT.bar}" height="10" fill="${T.border}"/>`;
    const sw = {
      color: c && `<rect x="${x}" y="${y - 8}" width="28" height="16" fill="${c.fill}" stroke="${c.primary}"/><rect x="${x}" y="${y - 8}" width="12" height="16" fill="${c.primary}"/>`,
      edge: `<path d="M${x},${y} L${x + 28},${y}" stroke="${T.edge}" stroke-width="${LAYOUT.edge}" marker-end="url(#arch-arrow)"/>`,
      plain: `<path d="M${x},${y} L${x + 28},${y}" stroke="${T.edge}" stroke-width="${LAYOUT.edge}"/>`,
      junction: `<path d="M${x},${y} L${x + 28},${y} M${x + 14},${y} L${x + 14},${y + 10}" stroke="${T.edge}" stroke-width="${LAYOUT.edge}" fill="none"/><circle cx="${x + 14}" cy="${y}" r="3" fill="${T.edge}"/>`,
      failed: `<rect x="${x}" y="${y - 8}" width="28" height="16" fill="${T.node}" stroke="${T.danger}" stroke-width="2" stroke-dasharray="6 3"/>`,
      drift: `<rect x="${x}" y="${y - 8}" width="28" height="16" rx="8" fill="${T.warning}" stroke="${T.warningInk}"/>`,
      incident: `<rect x="${x}" y="${y - 8}" width="28" height="16" rx="8" fill="${T.danger}"/>`,
      data: `<path d="M${x},${y} L${x + 28},${y}" stroke="${T.edge}" stroke-width="${EDGE_DATA_WIDTH}" marker-end="url(#arch-arrow)"/>`,
      access: `<path d="M${x},${y} L${x + 28},${y}" stroke="${T.edge}" stroke-width="${LAYOUT.edge}" stroke-dasharray="${EDGE_DASH}" marker-end="url(#arch-arrow)"/>`,
      folded: `<rect x="${x}" y="${y - 8}" width="28" height="16" fill="${T.node}" stroke="${T.border}"/><text x="${x + 14}" y="${y + 4}" font-size="12" text-anchor="middle" fill="${T.text}">+N</text>`,
      overview: `<rect x="${x}" y="${y - 8}" width="28" height="16" fill="${T.node}" stroke="${T.border}"/><rect x="${x}" y="${y - 8}" width="${LAYOUT.bar}" height="16" fill="${T.border}"/>`,
      container: `<rect x="${x}" y="${y - 8}" width="28" height="16" fill="${T.background}" stroke="${T.border}"/>${bar}<rect x="${x + 8}" y="${y - 2}" width="16" height="6" fill="none" stroke="${T.border}"/>`,
      multi: `<rect x="${x + 6}" y="${y - 12}" width="20" height="14" fill="${T.node}" stroke="${T.border}"/><rect x="${x + 3}" y="${y - 9}" width="20" height="14" fill="${T.node}" stroke="${T.border}"/><rect x="${x}" y="${y - 6}" width="20" height="14" fill="${T.node}" stroke="${T.border}"/>`,
      collapsed: `<rect x="${x}" y="${y - 8}" width="28" height="16" fill="${T.background}" stroke="${T.border}" stroke-dasharray="4 4"/>${bar}`,
      group: `<rect x="${x}" y="${y - 8}" width="28" height="16" fill="${T.background}" stroke="${T.border}"/>${bar}`
    }[it.kind];
    out.push(`<g class="arch-legend-item" data-kind="${it.kind}"${it.lane ? ` data-lane="${escapeXml(it.lane)}"` : ''}>${sw}<text x="${x + 40}" y="${y + 4}" font-size="12" fill="${T.text}">${escapeXml(it.text)}</text></g>`);
  }
  for (const n of lg.notes || []) out.push(`<text class="arch-note" x="${n.x}" y="${n.y}" font-size="12" fill="${T.text}">${escapeXml(n.text)}</text>`);
  out.push('</g>');
  return out.join('');
}

/** A Mermaid flowchart (left to right, one subgraph per lane, product names on nodes). */
export function toMermaid(graph, style = DEFAULT_DIAGRAM_STYLE) {
  const q = (s) => String(s ?? '').replace(/["\\]/g, "'").replace(/[\r\n]+/g, ' ').replace(/[<>]/g, '');
  const nodes = [...(graph?.nodes || [])].sort((a, b) => byText(a.id, b.id));
  const key = new Map(nodes.map((n, i) => [n.id, `n${i}`]));
  const lines = ['flowchart LR'];
  for (const lane of [...(style.lanes || []), ...(style.rail || [])]) {
    const list = nodes.filter((n) => (LANE_IDS.includes(n.lane) ? n.lane : 'Other') === lane);
    if (!list.length) continue;
    lines.push(`  subgraph lane_${lane}["${q(style.names?.[lane] || lane)}"]`);
    for (const n of list) lines.push(`    ${key.get(n.id)}["${q(nodeTitle(n))}${n.count > 1 ? ` ×${n.count}` : ''}${n.foldedCount ? ` +${n.foldedCount}` : ''}<br/>${q(n.product || n.type)}"]`);
    lines.push('  end');
  }
  if (graph?.plumbing?.count) lines.push(`  plumbing[["Access and policies (${graph.plumbing.count})"]]`);
  for (const e of [...(graph?.edges || [])].sort((a, b) => byText(`${a.from}>${a.to}`, `${b.from}>${b.to}`))) {
    if (key.has(e.from) && key.has(e.to)) lines.push(`  ${key.get(e.from)} ${e.kind === 'access' ? '-.->' : e.kind === 'data' ? '==>' : '-->'} ${key.get(e.to)}`);
  }
  return `${lines.join('\n')}\n`;
}

/** A module path in words: module.landing_zone.module.vpc["workload"] → landing_zone › vpc["workload"]. */
function moduleText(m) {
  return String(m || '').split(/\.?module\./).filter(Boolean).join(' › ');
}

/**
 * The text alternative: every lane, node (name, the qualifier that tells same-named nodes apart, product, Terraform
 * type, module, instance count, region, status) and what it depends on, in reading order; resources with no
 * connection either way are flagged.
 */
export function toText(graph, style = DEFAULT_DIAGRAM_STYLE) {
  const nodes = graph?.nodes || [];
  const edges = graph?.edges || [];
  const name = new Map(nodes.map((n) => [n.id, `${nodeTitle(n)}${n.product ? ` (${n.product})` : ''}`]));
  const linked = new Set(edges.flatMap((e) => [e.from, e.to]));
  const lonely = nodes.filter((n) => !linked.has(n.id));
  const laneOfN = (n) => (LANE_IDS.includes(n.lane) ? n.lane : 'Other');
  const lanes = [...(style.lanes || []), ...(style.rail || [])].filter((l) => nodes.some((n) => laneOfN(n) === l));
  const out = [`${graph?.project?.name || 'Project'} architecture: ${nodes.length} resource${nodes.length === 1 ? '' : 's'} in ${lanes.length} lane${lanes.length === 1 ? '' : 's'}${edges.length ? `, ${edges.length} dependenc${edges.length === 1 ? 'y' : 'ies'}` : ''}${lonely.length && edges.length ? `; ${lonely.length} not connected to anything` : ''}.`];
  for (const lane of lanes) {
    out.push('', `${style.names?.[lane] || lane}:`);
    for (const n of nodes.filter((x) => laneOfN(x) === lane).sort((a, b) => byText(nodeTitle(a), nodeTitle(b)))) {
      const rel = (kind) => edges.filter((e) => e.from === n.id && (e.kind || 'depends') === kind).map((e) => name.get(e.to)).filter(Boolean);
      const [deps, data, access] = [rel('depends'), rel('data'), rel('access')];
      const facts = [n.type, n.module ? `module ${moduleText(n.module)}` : '', n.count > 1 ? `${n.count} instances` : '', n.members ? `${n.members} resources` : '', n.region && n.region !== 'global' ? n.region : '', ...nodeBadges(n).map((b) => b.text)].filter(Boolean);
      out.push(`- ${name.get(n.id)}, ${facts.join(', ')}${n.foldedCount ? `; includes ${foldedText(n)}` : ''}${deps.length ? `; depends on ${deps.join(', ')}` : ''}${data.length ? `; reads or writes ${data.join(', ')}` : ''}${access.length ? `; has access to ${access.join(', ')}` : ''}${edges.length && !linked.has(n.id) ? '; not connected' : ''}`);
    }
  }
  if (graph?.plumbing?.count) out.push('', `Access and policies (${graph.plumbing.count}): ${(graph.plumbing.groups || []).map((g) => `${g.label} (${g.count})`).join(', ')}.`);
  return out.join('\n');
}
