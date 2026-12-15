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

export const DEFAULT_DIAGRAM_STYLE = Object.freeze({
  lanes: ['Networking', 'Compute', 'Storage', 'AI', 'Integration', 'Other'],
  rail: ['Security', 'Observability'],
  names: Object.freeze(Object.fromEntries(LANE_IDS.map((l) => [l, l]))),
  types: Object.freeze({}),
  font: "'IBM Plex Sans', 'Helvetica Neue', Arial, sans-serif",
  icon: 24,
  corners: 'square',
  // Light theme: White canvas, Gray 10 groups (alternating fills for nesting), White nodes with a Gray 60 outline,
  // Black text and icons, connectors in Gray 70. Status colours are Carbon support tokens, always with a word.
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
  // Dark theme: Gray 100 canvas, Gray 90 groups, Gray 100 nodes, outlines and connectors in Gray 30–50, White text.
  darkTokens: Object.freeze({
    background: '#161616',
    lane: '#262626',
    rail: '#262626',
    node: '#161616',
    selected: '#001d6c',
    border: '#8d8d8d',
    iconBg: '#161616',
    text: '#f4f4f4',
    muted: '#f4f4f4',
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
  const style = { ...DEFAULT_DIAGRAM_STYLE, names: { ...DEFAULT_DIAGRAM_STYLE.names }, types: {}, tokens: { ...DEFAULT_DIAGRAM_STYLE.tokens }, darkTokens: { ...DEFAULT_DIAGRAM_STYLE.darkTokens } };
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
    } else if (['guidance', 'node', 'line', 'arrow', 'bundle', 'type', 'dashed', 'solid'].includes(key)) {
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
  // WCAG: text 4.5:1 on nodes, lanes and rail; connectors and borders 3:1 on the background.
  // Primary colours (outlines, connectors) at 3:1 or more on the canvas and fills.
  const checks = [['text', 'node', 4.5], ['muted', 'node', 4.5], ['text', 'lane', 4.5], ['text', 'rail', 4.5], ['text', 'selected', 4.5], ['text', 'iconBg', 3], ['edge', 'background', 3], ['edge', 'lane', 3], ['border', 'background', 3], ['border', 'lane', 3], ['dangerInk', 'danger', 4.5], ['warningInk', 'warning', 4.5]];
  for (const [set, label, apply] of [[tokens, 'Colours', (t) => { style.tokens = t; }], [dark, 'Dark colours', (t) => { style.darkTokens = t; }]]) {
    const failed = checks.filter(([a, b, min]) => contrastRatio(set[a], set[b]) < min);
    if (failed.length) warnings.push(`${label} kept at the Carbon defaults: ${failed.map(([a, b, min]) => `${a} on ${b} is under ${min}:1`).join('; ')}.`);
    else apply(set);
  }
  return { style, warnings, source: 'skill' };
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
export const LAYOUT = Object.freeze({ grid: 8, track: 16, nodeW: 224, nodeH: 64, icon: 24, pad: 16, head: 48, rowGap: 24, colGap: 32, margin: 32, laneGap: 32, edge: 1.5 });
/** Where connectors meet a node (y offsets on the 8px grid): exits and entries never share a line in a channel. */
export const PORTS = Object.freeze({ outRight: 16, outLeft: 24, inLeft: 40, inRight: 48 });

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

/**
 * Place every node on one grid of columns and rows: main lanes are columns left to right (in the style's order, empty
 * lanes skipped), each dependency-sorted top to bottom (foundations first), then name, then id; the rail lanes
 * (security, observability) are bands of rows under them on the same columns; collapsed access plumbing is a side
 * group on the right. Connectors are routed orthogonally through the channels between columns and the corridors
 * between rows, and bundled: every connector into the same resource shares one trunk (one track in its channel and
 * corridor) and joins it at a junction, and connectors out of the same resource share their first run, so nothing
 * is drawn as parallel lines side by side. Different targets always get different tracks, so lines that overlap
 * always share an end. Same graph and style in, same coordinates out.
 */
export function layoutGraph(graph, style = DEFAULT_DIAGRAM_STYLE) {
  const L = LAYOUT;
  const nodes = [...(graph?.nodes || [])].sort((a, b) => byText(a.id, b.id));
  const ids = new Set(nodes.map((n) => n.id));
  const seen = new Set();
  const edges = [...(graph?.edges || [])]
    .filter((e) => ids.has(e.from) && ids.has(e.to) && e.from !== e.to)
    .sort((a, b) => byText(`${a.from}>${a.to}`, `${b.from}>${b.to}`))
    .filter((e) => (seen.has(`${e.from}>${e.to}`) ? false : seen.add(`${e.from}>${e.to}`)));
  const depth = depths(nodes, edges);
  const order = (a, b) => (depth.get(a.id) - depth.get(b.id)) || byText(String(a.name || ''), String(b.name || '')) || byText(a.id, b.id);
  const laneOf = (n) => (LANE_IDS.includes(n.lane) ? n.lane : 'Other');
  const rail = (style.rail || []).filter((l) => nodes.some((n) => laneOf(n) === l));
  const main = [...(style.lanes || []), ...LANE_IDS.filter((l) => !(style.lanes || []).includes(l) && !(style.rail || []).includes(l))].filter((l) => !rail.includes(l) && nodes.some((n) => laneOf(n) === l));
  const name = (l) => style.names?.[l] || l;
  const colW = L.nodeW + 2 * L.pad;
  const plumbing = graph?.plumbing?.count ? graph.plumbing : null;
  const sideLines = plumbing ? (plumbing.groups || []).slice(0, 6) : [];

  // ----- cells: (column, row) for every node; rows are global so lanes line up -----
  const cell = new Map();
  const bands = [];
  let row = 0;
  if (main.length || plumbing) {
    let rows = 0;
    const lists = main.map((lane) => nodes.filter((n) => laneOf(n) === lane).sort(order));
    const place = () => lists.forEach((list, c) => list.forEach((n, j) => cell.set(n.id, { col: c, row: row + j })));
    place();
    // Fewer crossings: within the same dependency depth, order each lane by the mean row of its neighbours in other
    // lanes (a few barycentre sweeps), so connected resources line up. Foundations still come first.
    const nbrs = new Map(nodes.map((n) => [n.id, []]));
    for (const e of edges) {
      nbrs.get(e.from).push(e.to);
      nbrs.get(e.to).push(e.from);
    }
    for (let sweep = 0; sweep < 4; sweep += 1) {
      lists.forEach((list, c) => {
        const bary = new Map(list.map((n, j) => {
          const rs = nbrs.get(n.id).map((id) => cell.get(id)).filter((p) => p && p.col !== c).map((p) => p.row);
          return [n.id, rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : row + j];
        }));
        list.sort((a, b) => (depth.get(a.id) - depth.get(b.id)) || (bary.get(a.id) - bary.get(b.id)) || order(a, b));
      });
      place();
    }
    for (const list of lists) rows = Math.max(rows, list.length);
    if (plumbing) rows = Math.max(rows, Math.ceil((sideLines.length * 24 + L.pad) / (L.nodeH + L.rowGap)));
    rows = Math.max(rows, 1);
    bands.push({ kind: 'main', start: row, rows });
    row += rows;
  }
  const mainCols = main.length + (plumbing ? 1 : 0);
  const perRow = Math.max(mainCols, 3);
  let railCols = 0;
  const colOf = (id) => cell.get(id)?.col;
  for (const lane of rail) {
    // Rail resources are ordered by the mean column of what they connect to, so they sit nearer those lanes.
    const meanCol = (n) => {
      const cs = (edges.filter((e) => e.from === n.id || e.to === n.id).map((e) => colOf(e.from === n.id ? e.to : e.from))).filter((c) => c !== undefined);
      return cs.length ? cs.reduce((a, b) => a + b, 0) / cs.length : perRow;
    };
    const mc = new Map(nodes.filter((n) => laneOf(n) === lane).map((n) => [n.id, meanCol(n)]));
    const list = nodes.filter((n) => laneOf(n) === lane).sort((a, b) => (mc.get(a.id) - mc.get(b.id)) || order(a, b));
    list.forEach((n, j) => cell.set(n.id, { col: j % perRow, row: row + Math.floor(j / perRow) }));
    const rows = Math.ceil(list.length / perRow);
    railCols = Math.max(railCols, Math.min(list.length, perRow));
    bands.push({ kind: 'rail', lane, start: row, rows });
    row += rows;
  }
  const totalRows = row;
  const totalCols = Math.max(mainCols, railCols, 1);
  const bandOfRow = (r) => bands.find((b) => r >= b.start && r < b.start + b.rows);

  // ----- routing plan: trunks per target and side, stubs per source and side, corridor tracks per target -----
  const chans = Array.from({ length: totalCols + 1 }, trackMap);
  const cors = Array.from({ length: totalRows }, trackMap);
  const plans = new Map();
  const into = new Map();
  for (const e of edges) {
    if (!into.has(e.to)) into.set(e.to, []);
    into.get(e.to).push(e);
  }
  const pad2 = (v) => String(v).padStart(4, '0');
  for (const [to, list] of [...into.entries()].sort((a, b) => byText(a[0], b[0]))) {
    const tc = cell.get(to);
    for (const side of ['left', 'right']) {
      const group = list.filter((e) => (side === 'left' ? cell.get(e.from).col <= tc.col : cell.get(e.from).col > tc.col));
      if (!group.length) continue;
      const trunkCh = side === 'left' ? tc.col : tc.col + 1;
      const key = `t:${to}:${side}`;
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
        cors[cor].add(key, `${to}`);
      }
      for (const e of group) {
        const sc = cell.get(e.from).col;
        if (!far.includes(e)) {
          plans.set(e, { side, trunkCh, key, exit: sc < tc.col ? 'right' : 'left' });
          continue;
        }
        const exit = sc < tc.col ? 'right' : 'left';
        const stubCh = exit === 'right' ? sc + 1 : sc;
        const stub = `s:${e.from}:${exit}`;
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
      x += colW;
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
      rowY[r] = y;
      y += L.nodeH;
    }
    const bottom = y + L.pad;
    if (b.kind === 'main') {
      main.forEach((lane, c) => lanes.push({ id: lane, name: name(lane), x: colX[c], y: top, w: colW, h: bottom - top, rail: false }));
      if (plumbing) side = { x: colX[main.length], y: top, w: colW, h: bottom - top, title: 'Access and policies', count: plumbing.count, lines: sideLines };
    } else {
      lanes.push({ id: b.lane, name: name(b.lane), x: colX[0], y: top, w: colX[totalCols - 1] + colW - colX[0], h: bottom - top, rail: true });
    }
    y = bottom + L.laneGap;
  }
  const corTrackY = (r, key) => corY[r] + TR * (corKeys[r].indexOf(key) + 1);
  const contentBottom = bands.length ? y - L.laneGap : L.margin;
  const outNodes = nodes.map((n) => {
    const c = cell.get(n.id);
    return { ...n, x: colX[c.col] + L.pad, y: rowY[c.row], w: L.nodeW, h: L.nodeH, lane: n.lane, col: c.col, row: c.row, rail: rail.includes(laneOf(n)) };
  });
  const at = new Map(outNodes.map((n) => [n.id, n]));

  // ----- points -----
  const outEdges = edges.map((e) => {
    const s = at.get(e.from);
    const t = at.get(e.to);
    const p = plans.get(e);
    const sp = p.exit === 'right' ? [s.x + s.w, s.y + PORTS.outRight] : [s.x, s.y + PORTS.outLeft];
    const tp = p.side === 'left' ? [t.x, t.y + PORTS.inLeft] : [t.x + t.w, t.y + PORTS.inRight];
    const tx = trackX(p.trunkCh, p.key);
    const pts = p.stub
      ? [sp, [trackX(p.stubCh, p.stub), sp[1]], [trackX(p.stubCh, p.stub), corTrackY(p.cor, p.key)], [tx, corTrackY(p.cor, p.key)], [tx, tp[1]], tp]
      : [sp, [tx, sp[1]], [tx, tp[1]], tp];
    return { ...e, points: simplify(pts) };
  });

  // ----- legend: always shown (the guidance asks for one), listing only what this diagram uses -----
  const junctions = findJunctions(outEdges);
  const items = [];
  if (outEdges.length) items.push({ kind: 'edge', text: 'Depends on (arrow points to the dependency)' });
  if (junctions.length) items.push({ kind: 'junction', text: 'Lines merge: shared route to one resource' });
  if (outNodes.some((n) => nodeBadges(n).some((b) => b.kind === 'failed'))) items.push({ kind: 'failed', text: 'Failed or to be replaced (dashed outline)' });
  if (outNodes.some((n) => n.drift)) items.push({ kind: 'drift', text: 'Drift: differs from the configuration' });
  if (outNodes.some((n) => n.incident)) items.push({ kind: 'incident', text: 'Incident: affected by an IBM Cloud incident' });
  if (outNodes.some((n) => n.count > 1)) items.push({ kind: 'multi', text: 'Several instances (×N)' });
  if (plumbing) items.push({ kind: 'collapsed', text: 'Collapsed group (dashed)' });
  items.push({ kind: 'group', text: 'Group: resources by function' });
  let width = Math.max(x + L.margin, 640);
  const legendTop = contentBottom + L.laneGap;
  let lx = L.margin;
  let ly = legendTop + L.head;
  const placedItems = items.map((it) => {
    const w = 40 + Math.ceil(it.text.length * 6.8 / G) * G + 24;
    if (lx + w > width - L.margin && lx > L.margin) {
      lx = L.margin;
      ly += 32;
    }
    const out = { ...it, x: lx, y: ly };
    lx += w;
    return out;
  });
  const legend = { x: L.margin, y: legendTop, w: width - 2 * L.margin, h: ly + 32 - legendTop, items: placedItems };
  const height = legend.y + legend.h + L.margin;
  width = Math.round(width);
  return { width, height: Math.round(height), lanes, nodes: outNodes, edges: outEdges, side, junctions, legend };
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
function findJunctions(edges) {
  const groups = new Map();
  for (const e of edges) {
    for (const k of [`to:${e.to}`, `from:${e.from}`]) {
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

/** Fit `head` + `tail` into `max` characters, shortening the head first so the tail (qualifier, ×N) always shows. */
function fit(head, tail, max) {
  const h = String(head ?? '');
  if (h.length + tail.length <= max) return h + tail;
  const room = max - tail.length;
  return room >= 4 ? `${h.slice(0, room - 1)}…${tail}` : clip(h + tail, max);
}

/**
 * The two lines of a node: its name (with "×N" for several instances, the guidance's multi-instance mark) and its
 * product, with the qualifier that tells same-named nodes apart (drawn at 12px). Each fits the box; the qualifier
 * and count survive clipping.
 */
export function nodeLines(n) {
  const count = n.count > 1 ? ` ×${n.count}` : '';
  const q = n.qualifier ? ` · ${clip(n.qualifier, 12)}` : '';
  return [fit(n.name, count, 20), fit(n.product || n.type, q, q ? 27 : 22)];
}

/** The name a person reads for a node: name, its qualifier when one is needed, product. */
export function nodeTitle(n) {
  return `${n.name}${n.qualifier ? ` · ${n.qualifier}` : ''}`;
}

/** Accessible name for a node: name, qualifier, product, lane, region, status. */
export function nodeLabel(n, style = DEFAULT_DIAGRAM_STYLE) {
  const parts = [nodeTitle(n), n.product || n.type, `${style.names?.[n.lane] || n.lane} group`];
  if (n.count > 1) parts.push(`${n.count} instances`);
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
 * The whole diagram as a standalone SVG document (all text escaped). `selected` outlines one node; `theme: 'dark'`
 * uses the dark tokens (Gray 100 canvas); `interactive` makes each node a named, focusable button for the viewer.
 */
export function renderSvg(layout, style = DEFAULT_DIAGRAM_STYLE, { title = 'Architecture', description = '', selected = '', theme = 'light', interactive = false, iconPack = null } = {}) {
  const T = (theme === 'dark' ? style.darkTokens : style.tokens) || (theme === 'dark' ? DEFAULT_DIAGRAM_STYLE.darkTokens : DEFAULT_DIAGRAM_STYLE.tokens);
  const L = LAYOUT;
  const out = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${layout.width} ${layout.height}" width="${layout.width}" height="${layout.height}" role="img" aria-labelledby="arch-title arch-desc" font-family="${escapeXml(style.font)}" data-theme="${theme === 'dark' ? 'dark' : 'light'}">`);
  out.push(`<title id="arch-title">${escapeXml(title)}</title><desc id="arch-desc">${escapeXml(description)}</desc>`);
  out.push(`<defs><marker id="arch-arrow" viewBox="0 0 8 8" refX="8" refY="4" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0,0 L8,4 L0,8 z" fill="${T.edge}"/></marker></defs>`);
  out.push(`<rect width="100%" height="100%" fill="${T.background}"/>`);
  for (const l of layout.lanes) {
    out.push(`<g class="arch-lane" data-lane="${escapeXml(l.id)}"><rect x="${l.x}" y="${l.y}" width="${l.w}" height="${l.h}" fill="${l.rail ? T.rail : T.lane}" stroke="${T.border}" stroke-width="1"/><text x="${l.x + L.pad}" y="${l.y + 28}" font-size="14" font-weight="600" fill="${T.text}">${escapeXml(l.name)}</text></g>`);
  }
  if (layout.side) {
    const s = layout.side;
    out.push(`<g class="arch-side"><rect x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}" fill="${T.lane}" stroke="${T.border}" stroke-dasharray="4 4"/><text x="${s.x + L.pad}" y="${s.y + 28}" font-size="14" font-weight="600" fill="${T.text}">${escapeXml(`${s.title} (${s.count})`)}</text>`);
    s.lines.forEach((g, i) => out.push(`<text x="${s.x + L.pad}" y="${s.y + L.head + 16 + i * 24}" font-size="12" fill="${T.muted}">${escapeXml(clip(`${g.count} × ${g.label}`, 34))}</text>`));
    out.push('</g>');
  }
  for (const e of layout.edges) {
    out.push(`<path class="arch-edge" data-from="${escapeXml(e.from)}" data-to="${escapeXml(e.to)}" d="${pathData(e.points, style.corners)}" fill="none" stroke="${T.edge}" stroke-width="${L.edge}" stroke-linejoin="miter" marker-end="url(#arch-arrow)"/>`);
  }
  for (const [jx, jy] of layout.junctions || []) out.push(`<circle class="arch-junction" cx="${jx}" cy="${jy}" r="4" fill="${T.edge}"/>`);
  for (const n of layout.nodes) {
    const badges = nodeBadges(n);
    const failed = badges.some((b) => b.kind === 'failed');
    const sel = n.id === selected;
    const label = nodeLabel(n, style);
    const attrs = interactive ? ` tabindex="-1" role="button" aria-label="${escapeXml(label)}"${sel ? ' aria-current="true"' : ''}` : '';
    out.push(`<g class="arch-node${sel ? ' is-selected' : ''}" data-node-id="${escapeXml(n.id)}" transform="translate(${n.x},${n.y})"${attrs}><title>${escapeXml(label)}</title>`);
    // Several instances: two offset outlines behind the node, the count in brackets after the name.
    if (n.count > 1) for (const o of [8, 4]) out.push(`<rect x="${o}" y="${-o}" width="${n.w}" height="${n.h}" fill="${T.node}" stroke="${T.border}" stroke-width="1"/>`);
    out.push(`<rect class="arch-box" width="${n.w}" height="${n.h}" fill="${sel ? T.selected : T.node}" stroke="${sel ? T.accent : failed ? T.danger : T.border}" stroke-width="${sel ? 2 : 1}"${failed && !sel ? ' stroke-dasharray="6 3"' : ''}/>`);
    out.push(iconSvg(n.icon, { x: L.pad, y: (n.h - L.icon) / 2, size: L.icon, color: T.text, pack: iconPack }));
    const tx = L.pad * 2 + L.icon;
    const [line1, line2] = nodeLines(n);
    out.push(`<text x="${tx}" y="28" font-size="14" font-weight="600" fill="${T.text}">${escapeXml(line1)}</text>`);
    // A qualified product line ("Subnet · management") drops to 12px, the smallest diagram text, to fit both.
    out.push(`<text x="${tx}" y="46" font-size="${n.qualifier ? 12 : 14}" fill="${T.muted}">${escapeXml(line2)}</text>`);
    let bx = n.w - 8;
    for (const b of badges.slice(0, 2).reverse()) {
      const w = Math.ceil((b.text.length * 6.6 + 16) / 2) * 2;
      bx -= w;
      const fill = b.kind === 'drift' ? T.warning : T.danger;
      const ink = b.kind === 'drift' ? T.warningInk : T.dangerInk;
      out.push(`<g class="arch-badge"><rect x="${num(bx)}" y="-8" width="${num(w)}" height="16" rx="8" fill="${fill}"/><text x="${num(bx + w / 2)}" y="4" font-size="12" text-anchor="middle" fill="${ink}">${escapeXml(b.text)}</text></g>`);
      bx -= 4;
    }
    out.push('</g>');
  }
  if (layout.legend) out.push(renderLegend(layout.legend, T));
  out.push('</svg>');
  return out.join('');
}

/* ---------- IBM Cloud catalog export ---------- */

/**
 * Limits for the catalog SVG. IBM Cloud's architecture diagram guidance (github.com/IBM-Cloud/architecture-icons:
 * export as SVG, page size, embed images and fonts, a set background colour, not transparent) documents no size
 * limit, so Teamspace keeps a conservative one: under 1 MB, at most the widest IBM Design Language artboard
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

/**
 * An overview of a graph for small exports: one node per service (VPC, Code Engine…) in each lane (instances added up, "×N"), edges
 * merged between them, the access group kept. Same shape as a graph, so it lays out and exports the same way.
 */
export function overviewGraph(graph) {
  const groups = new Map();
  const groupOf = new Map();
  for (const n of graph?.nodes || []) {
    const product = n.service || n.product || n.type;
    const key = `${n.config ? `${n.config}:` : ''}${n.lane}:${product}`;
    if (!groups.has(key)) groups.set(key, { id: `overview:${key}`, address: key, type: n.type, name: product, product: '', lane: n.lane, icon: n.icon, region: n.region, count: 0, members: 0, status: 'active' });
    const g = groups.get(key);
    g.count += n.count || 1;
    g.members += 1;
    if (g.region !== n.region) g.region = 'global';
    if (nodeBadges(n).some((b) => b.kind === 'failed')) g.status = n.status;
    groupOf.set(n.id, g.id);
  }
  for (const g of groups.values()) g.product = `${g.members} resource${g.members === 1 ? '' : 's'}`;
  const edges = new Map();
  for (const e of graph?.edges || []) {
    const [from, to] = [groupOf.get(e.from), groupOf.get(e.to)];
    if (from && to && from !== to) edges.set(`${from}>${to}`, { from, to });
  }
  return { ...graph, nodes: [...groups.values()], edges: [...edges.values()], overview: true };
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
function renderLegend(lg, T) {
  const out = [`<g class="arch-legend"><rect x="${lg.x}" y="${lg.y}" width="${lg.w}" height="${lg.h}" fill="${T.background}" stroke="${T.border}" stroke-width="1"/><text x="${lg.x + LAYOUT.pad}" y="${lg.y + 28}" font-size="14" font-weight="600" fill="${T.text}">Legend</text>`];
  for (const it of lg.items) {
    const { x, y } = it;
    const sw = {
      edge: `<path d="M${x},${y} L${x + 28},${y}" stroke="${T.edge}" stroke-width="${LAYOUT.edge}" marker-end="url(#arch-arrow)"/>`,
      junction: `<path d="M${x},${y} L${x + 28},${y} M${x + 14},${y} L${x + 14},${y + 10}" stroke="${T.edge}" stroke-width="${LAYOUT.edge}" fill="none"/><circle cx="${x + 14}" cy="${y}" r="3" fill="${T.edge}"/>`,
      failed: `<rect x="${x}" y="${y - 8}" width="28" height="16" fill="${T.node}" stroke="${T.danger}" stroke-dasharray="6 3"/>`,
      drift: `<rect x="${x}" y="${y - 8}" width="28" height="16" rx="8" fill="${T.warning}"/>`,
      incident: `<rect x="${x}" y="${y - 8}" width="28" height="16" rx="8" fill="${T.danger}"/>`,
      multi: `<rect x="${x + 6}" y="${y - 12}" width="20" height="14" fill="${T.node}" stroke="${T.border}"/><rect x="${x + 3}" y="${y - 9}" width="20" height="14" fill="${T.node}" stroke="${T.border}"/><rect x="${x}" y="${y - 6}" width="20" height="14" fill="${T.node}" stroke="${T.border}"/>`,
      collapsed: `<rect x="${x}" y="${y - 8}" width="28" height="16" fill="${T.lane}" stroke="${T.border}" stroke-dasharray="4 4"/>`,
      group: `<rect x="${x}" y="${y - 8}" width="28" height="16" fill="${T.lane}" stroke="${T.border}"/>`
    }[it.kind];
    out.push(`<g class="arch-legend-item" data-kind="${it.kind}">${sw}<text x="${x + 40}" y="${y + 4}" font-size="12" fill="${T.text}">${escapeXml(it.text)}</text></g>`);
  }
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
    for (const n of list) lines.push(`    ${key.get(n.id)}["${q(nodeTitle(n))}${n.count > 1 ? ` ×${n.count}` : ''}<br/>${q(n.product || n.type)}"]`);
    lines.push('  end');
  }
  if (graph?.plumbing?.count) lines.push(`  plumbing[["Access and policies (${graph.plumbing.count})"]]`);
  for (const e of [...(graph?.edges || [])].sort((a, b) => byText(`${a.from}>${a.to}`, `${b.from}>${b.to}`))) {
    if (key.has(e.from) && key.has(e.to)) lines.push(`  ${key.get(e.from)} --> ${key.get(e.to)}`);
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
      const deps = edges.filter((e) => e.from === n.id).map((e) => name.get(e.to)).filter(Boolean);
      const facts = [n.type, n.module ? `module ${moduleText(n.module)}` : '', n.count > 1 ? `${n.count} instances` : '', n.region && n.region !== 'global' ? n.region : '', ...nodeBadges(n).map((b) => b.text)].filter(Boolean);
      out.push(`- ${name.get(n.id)}, ${facts.join(', ')}${deps.length ? `; depends on ${deps.join(', ')}` : ''}${edges.length && !linked.has(n.id) ? '; not connected' : ''}`);
    }
  }
  if (graph?.plumbing?.count) out.push('', `Access and policies (${graph.plumbing.count}): ${(graph.plumbing.groups || []).map((g) => `${g.label} (${g.count})`).join(', ')}.`);
  return out.join('\n');
}
