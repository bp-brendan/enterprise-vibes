// Live architecture diagrams: the diagram style (Carbon / IBM Cloud technical diagram defaults, overridable by the
// `carbon-diagram-style` team skill), a deterministic layout (function lanes left to right, a security and
// observability rail below, orthogonal connectors) and the exports (SVG, Mermaid, text alternative).
// Pure: no DOM, no network. The browser viewer (architecture.js) and the server (snapshots, MCP) share it, so the
// same graph always draws the same picture.
import { APP_ICONS } from './icons.js';

/** Every function lane a resource can sit in. Lanes are named by function, never by product. */
export const LANE_IDS = ['Networking', 'Compute', 'Storage', 'AI', 'Integration', 'Security', 'Observability', 'Other'];

/** Words that name a product or brand: a lane may not be called this (product names belong on nodes). */
const BRAND_WORDS = /\b(cos|code engine|object storage|vpc|kubernetes|iks|openshift|roks|watsonx(\.\w+)?|cloudant|key protect|hpcs|hyper protect|secrets manager|app id|event streams|schematics|db2|postgres(ql)?|redis|mongodb|elasticsearch|mysql|cloud logs|activity tracker|sysdig|logdna|ibm( cloud)?|transit gateway|direct link|power virtual server|satellite)\b/i;

export const DEFAULT_DIAGRAM_STYLE = Object.freeze({
  lanes: ['Networking', 'Compute', 'Storage', 'AI', 'Integration', 'Other'],
  rail: ['Security', 'Observability'],
  names: Object.freeze(Object.fromEntries(LANE_IDS.map((l) => [l, l]))),
  types: Object.freeze({}),
  font: "'IBM Plex Sans', 'Helvetica Neue', Arial, sans-serif",
  icon: 48,
  // Carbon neutral layers (White theme): background, layer 01/02, borders and text; status colours are support tokens.
  tokens: Object.freeze({
    background: '#ffffff',
    lane: '#f4f4f4',
    rail: '#e8e8e8',
    node: '#ffffff',
    border: '#8d8d8d',
    iconBg: '#e0e0e0',
    text: '#161616',
    muted: '#525252',
    edge: '#525252',
    accent: '#0f62fe',
    danger: '#da1e28',
    warning: '#f1c21b'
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
  const style = { ...DEFAULT_DIAGRAM_STYLE, names: { ...DEFAULT_DIAGRAM_STYLE.names }, types: {}, tokens: { ...DEFAULT_DIAGRAM_STYLE.tokens } };
  if (!block) return { style, warnings: markdown ? ['No diagram-style block found; using the built-in Carbon defaults.'] : [], source: 'default' };
  const tokens = { ...style.tokens };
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
    } else if (key.startsWith('token.')) {
      const name = key.slice(6).trim();
      if (!TOKEN_KEYS.includes(name)) warnings.push(`Unknown token "${name.slice(0, 30)}".`);
      else if (!/^#[0-9a-f]{6}$/i.test(value)) warnings.push(`Token ${name} must be a #rrggbb colour.`);
      else tokens[name] = value.toLowerCase();
    } else if (key === 'font') {
      const font = value.replace(/[;{}<>"\\]/g, '').slice(0, 120).trim();
      if (font) style.font = /plex/i.test(font) && !/,/.test(font) ? `'${font.replace(/'/g, '')}', 'Helvetica Neue', Arial, sans-serif` : font;
    } else if (key === 'icon') {
      const n = Number.parseInt(value, 10);
      if (n !== 48) warnings.push('Carbon diagram icons sit in 48×48 containers; icon size kept at 48.');
    }
  }
  // Every lane appears exactly once: in the rail if listed there, otherwise in the main flow (Other always last).
  const listed = style.lanes.filter((l) => !style.rail.includes(l));
  const missing = LANE_IDS.filter((l) => !listed.includes(l) && !style.rail.includes(l));
  const other = [...listed, ...missing].includes('Other') ? ['Other'] : [];
  style.lanes = [...listed, ...missing].filter((l) => l !== 'Other').concat(other);
  // WCAG: text 4.5:1 on nodes, lanes and rail; connectors and borders 3:1 on the background.
  const checks = [['text', 'node', 4.5], ['muted', 'node', 4.5], ['text', 'lane', 4.5], ['text', 'rail', 4.5], ['text', 'iconBg', 3], ['edge', 'background', 3], ['border', 'background', 3]];
  const failed = checks.filter(([a, b, min]) => contrastRatio(tokens[a], tokens[b]) < min);
  if (failed.length) warnings.push(`Colours kept at the Carbon defaults: ${failed.map(([a, b, min]) => `${a} on ${b} is under ${min}:1`).join('; ')}.`);
  else style.tokens = tokens;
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

/* ---------- icons: Carbon glyphs (Apache-2.0) from icons.js, keyed by name ---------- */

const ICON_SOURCE = {
  compute: 'codeengine',
  storage: 'storage',
  network: 'transit',
  internet: 'internet',
  security: 'security',
  observability: 'observability',
  ai: 'watsonx',
  integration: 'events',
  other: 'projects',
  kubernetes: 'kubernetes',
  registry: 'registry',
  automation: 'schematics',
  infrastructure: 'infrastructure'
};
const iconCache = new Map();
/** The inner markup of a Carbon icon (32×32 viewBox), stripped of comments, styles, titles and spacer rects. */
export function iconMarkup(name) {
  const key = ICON_SOURCE[name] ? name : 'other';
  if (iconCache.has(key)) return iconCache.get(key);
  const raw = String(APP_ICONS[ICON_SOURCE[key]] || '');
  const inner = raw
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^[\s\S]*?<svg[^>]*>/, '')
    .replace(/<\/svg>\s*$/, '')
    .replace(/<defs>[\s\S]*?<\/defs>/g, '')
    .replace(/<style[\s\S]*?<\/style>/g, '')
    .replace(/<title>[\s\S]*?<\/title>/g, '')
    .replace(/<rect[^>]*class="(cls-1|st0)"[^>]*\/>/g, '')
    .replace(/ (id|data-name|class)="[^"]*"/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  iconCache.set(key, inner);
  return inner;
}
export const ICON_NAMES = Object.keys(ICON_SOURCE);

/* ---------- layout ---------- */

export const LAYOUT = Object.freeze({ nodeW: 216, nodeH: 72, icon: 48, pad: 16, head: 40, gap: 16, colGap: 56, margin: 40, railGap: 40 });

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

/**
 * Place every node: main lanes as columns left to right (in the style's order, empty lanes skipped), each column
 * dependency-sorted top to bottom (foundations first), then name, then id; the rail lanes (security, observability)
 * as rows under the columns; collapsed access plumbing as a side group on the right. Edges are orthogonal polylines.
 * Same graph and style in, same coordinates out.
 */
export function layoutGraph(graph, style = DEFAULT_DIAGRAM_STYLE) {
  const L = LAYOUT;
  const nodes = [...(graph?.nodes || [])].sort((a, b) => byText(a.id, b.id));
  const ids = new Set(nodes.map((n) => n.id));
  const edges = [...(graph?.edges || [])].filter((e) => ids.has(e.from) && ids.has(e.to) && e.from !== e.to).sort((a, b) => byText(`${a.from}>${a.to}`, `${b.from}>${b.to}`));
  const depth = depths(nodes, edges);
  const order = (a, b) => (depth.get(a.id) - depth.get(b.id)) || byText(String(a.name || ''), String(b.name || '')) || byText(a.id, b.id);
  const laneOf = (n) => (LANE_IDS.includes(n.lane) ? n.lane : 'Other');
  const rail = (style.rail || []).filter((l) => nodes.some((n) => laneOf(n) === l));
  const main = [...(style.lanes || []), ...LANE_IDS.filter((l) => !(style.lanes || []).includes(l) && !(style.rail || []).includes(l))].filter((l) => !rail.includes(l) && nodes.some((n) => laneOf(n) === l));
  const name = (l) => style.names?.[l] || l;
  const colW = L.nodeW + 2 * L.pad;
  const placed = new Map();
  const lanes = [];
  let colH = 0;
  main.forEach((lane, i) => {
    const list = nodes.filter((n) => laneOf(n) === lane).sort(order);
    const x = L.margin + i * (colW + L.colGap);
    list.forEach((n, j) => placed.set(n.id, { x: x + L.pad, y: L.margin + L.head + j * (L.nodeH + L.gap), lane, rail: false }));
    colH = Math.max(colH, L.head + list.length * (L.nodeH + L.gap) - L.gap + L.pad);
    lanes.push({ id: lane, name: name(lane), x, y: L.margin, w: colW, h: 0, rail: false });
  });
  for (const l of lanes) l.h = colH;
  const plumbing = graph?.plumbing?.count ? graph.plumbing : null;
  let width = L.margin + main.length * (colW + L.colGap) - (main.length ? L.colGap : 0);
  let side = null;
  if (plumbing) {
    const lines = (plumbing.groups || []).slice(0, 6);
    const x = main.length ? width + L.colGap : L.margin;
    side = { x, y: L.margin, w: colW, h: L.head + Math.max(1, lines.length) * 22 + L.pad, title: 'Access and policies', count: plumbing.count, lines };
    colH = Math.max(colH, side.h);
    width = x + colW;
  }
  const minW = L.margin + 2 * L.pad + 3 * (L.nodeW + L.gap);
  const railNodes = rail.map((lane) => nodes.filter((n) => laneOf(n) === lane).sort(order));
  const railNeed = Math.max(0, ...railNodes.map((list) => L.margin + 2 * L.pad + Math.min(list.length, 4) * (L.nodeW + L.gap) - L.gap));
  width = Math.max(width, minW, railNeed) + L.margin;
  let y = (main.length || side ? L.margin + colH + L.railGap : L.margin);
  const busY = y - L.railGap / 2;
  rail.forEach((lane, i) => {
    const list = railNodes[i];
    const perRow = Math.max(1, Math.floor((width - 2 * L.margin - 2 * L.pad + L.gap) / (L.nodeW + L.gap)));
    const rows = Math.ceil(list.length / perRow);
    list.forEach((n, j) => placed.set(n.id, { x: L.margin + L.pad + (j % perRow) * (L.nodeW + L.gap), y: y + L.head + Math.floor(j / perRow) * (L.nodeH + L.gap), lane, rail: true }));
    const h = L.head + rows * (L.nodeH + L.gap) - L.gap + L.pad;
    lanes.push({ id: lane, name: name(lane), x: L.margin, y, w: width - 2 * L.margin, h, rail: true });
    y += h + L.gap;
  });
  const height = Math.max(y - (rail.length ? L.gap : 0), L.margin + colH) + L.margin;
  const laneRect = new Map(lanes.map((l) => [l.id, l]));
  const outNodes = nodes.map((n) => ({ ...n, ...placed.get(n.id), w: L.nodeW, h: L.nodeH }));
  const at = new Map(outNodes.map((n) => [n.id, n]));
  const outEdges = edges.map((e, k) => ({ ...e, points: route(at.get(e.from), at.get(e.to), laneRect, busY, k) }));
  return { width: Math.round(width), height: Math.round(height), lanes, nodes: outNodes, edges: outEdges, side, busY };
}

/** Orthogonal route from a dependent node to what it depends on, through the channels between lanes. */
function route(s, t, laneRect, busY, k) {
  const L = LAYOUT;
  const off = (k % 5) * 4 - 8;
  const cy = (n) => n.y + n.h / 2;
  const cx = (n) => n.x + n.w / 2;
  const sl = laneRect.get(s.lane);
  const tl = laneRect.get(t.lane);
  if (!s.rail && !t.rail) {
    if (s.lane === t.lane) {
      // Within a lane: the channel on its left, so these never mix with the lines between lanes.
      const x = sl.x - L.margin / 2 + off / 2;
      return [[s.x, cy(s)], [x, cy(s)], [x, cy(t)], [t.x, cy(t)]];
    }
    if (tl.x > sl.x) {
      const x = tl.x - L.colGap / 2 + off;
      return [[s.x + s.w, cy(s)], [x, cy(s)], [x, cy(t)], [t.x, cy(t)]];
    }
    const x = tl.x + tl.w + L.colGap / 2 + off;
    return [[s.x, cy(s)], [x, cy(s)], [x, cy(t)], [t.x + t.w, cy(t)]];
  }
  if (!s.rail && t.rail) {
    const x = sl.x + sl.w + L.colGap / 2 + off;
    return [[s.x + s.w, cy(s)], [x, cy(s)], [x, busY + off], [cx(t), busY + off], [cx(t), t.y]];
  }
  if (s.rail && !t.rail) {
    const x = tl.x - L.colGap / 2 + off;
    return [[cx(s), s.y], [cx(s), busY + off], [x, busY + off], [x, cy(t)], [t.x, cy(t)]];
  }
  const y = Math.min(s.y, t.y) - L.gap / 2 - (k % 3) * 3;
  return [[cx(s), s.y], [cx(s), y], [cx(t), y], [cx(t), t.y]];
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

/** Accessible name for a node: name, product, lane, region, status. */
export function nodeLabel(n, style = DEFAULT_DIAGRAM_STYLE) {
  const parts = [n.name, n.product || n.type, `${style.names?.[n.lane] || n.lane} lane`];
  if (n.region && n.region !== 'global') parts.push(n.region);
  for (const b of nodeBadges(n)) parts.push(b.text);
  return parts.filter(Boolean).join(', ');
}

/** The whole diagram as a standalone SVG document (all text escaped). `selected` outlines one node. */
export function renderSvg(layout, style = DEFAULT_DIAGRAM_STYLE, { title = 'Architecture', description = '', selected = '' } = {}) {
  const T = style.tokens || DEFAULT_DIAGRAM_STYLE.tokens;
  const L = LAYOUT;
  const out = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${layout.width} ${layout.height}" width="${layout.width}" height="${layout.height}" role="img" aria-labelledby="arch-title arch-desc" font-family="${escapeXml(style.font)}">`);
  out.push(`<title id="arch-title">${escapeXml(title)}</title><desc id="arch-desc">${escapeXml(description)}</desc>`);
  out.push(`<defs><marker id="arch-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${T.edge}"/></marker></defs>`);
  out.push(`<rect width="100%" height="100%" fill="${T.background}"/>`);
  for (const l of layout.lanes) {
    out.push(`<g class="arch-lane" data-lane="${escapeXml(l.id)}"><rect x="${l.x}" y="${l.y}" width="${l.w}" height="${l.h}" fill="${l.rail ? T.rail : T.lane}" stroke="${T.border}" stroke-width="1"/><text x="${l.x + L.pad}" y="${l.y + 26}" font-size="14" font-weight="600" fill="${T.text}">${escapeXml(l.name)}</text></g>`);
  }
  if (layout.side) {
    const s = layout.side;
    out.push(`<g class="arch-side"><rect x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}" fill="${T.lane}" stroke="${T.border}" stroke-dasharray="4 3"/><text x="${s.x + L.pad}" y="${s.y + 26}" font-size="14" font-weight="600" fill="${T.text}">${escapeXml(`${s.title} (${s.count})`)}</text>`);
    s.lines.forEach((g, i) => out.push(`<text x="${s.x + L.pad}" y="${s.y + L.head + 14 + i * 22}" font-size="12" fill="${T.muted}">${escapeXml(clip(`${g.count} × ${g.label}`, 34))}</text>`));
    out.push('</g>');
  }
  for (const e of layout.edges) {
    const d = e.points.map(([x, y], i) => `${i ? 'L' : 'M'}${num(x)},${num(y)}`).join(' ');
    out.push(`<path class="arch-edge" data-from="${escapeXml(e.from)}" data-to="${escapeXml(e.to)}" d="${d}" fill="none" stroke="${T.edge}" stroke-width="1.5" marker-end="url(#arch-arrow)"/>`);
  }
  for (const n of layout.nodes) {
    const badges = nodeBadges(n);
    const failed = badges.some((b) => b.kind === 'failed');
    const sel = n.id === selected;
    out.push(`<g class="arch-node${sel ? ' is-selected' : ''}" data-node-id="${escapeXml(n.id)}" transform="translate(${n.x},${n.y})"><title>${escapeXml(nodeLabel(n, style))}</title>`);
    out.push(`<rect width="${n.w}" height="${n.h}" fill="${T.node}" stroke="${sel ? T.accent : failed ? T.danger : T.border}" stroke-width="${sel ? 3 : failed ? 2 : 1}"${failed && !sel ? ' stroke-dasharray="6 3"' : ''}/>`);
    out.push(`<rect x="12" y="12" width="${L.icon}" height="${L.icon}" fill="${T.iconBg}"/><svg x="20" y="20" width="32" height="32" viewBox="0 0 32 32" fill="${T.text}" aria-hidden="true">${iconMarkup(n.icon)}</svg>`);
    out.push(`<text x="72" y="31" font-size="14" font-weight="600" fill="${T.text}">${escapeXml(clip(n.name, 18))}</text>`);
    out.push(`<text x="72" y="51" font-size="12" fill="${T.muted}">${escapeXml(clip(n.product || n.type, 22))}${n.count > 1 ? ` ×${n.count}` : ''}</text>`);
    let bx = n.w - 6;
    for (const b of badges.slice(0, 2).reverse()) {
      const w = b.text.length * 6.6 + 12;
      bx -= w;
      const fill = b.kind === 'drift' ? T.warning : T.danger;
      const ink = b.kind === 'drift' ? '#161616' : '#ffffff';
      out.push(`<g class="arch-badge"><rect x="${num(bx)}" y="-9" width="${num(w)}" height="18" rx="9" fill="${fill}"/><text x="${num(bx + w / 2)}" y="4" font-size="11" font-weight="600" text-anchor="middle" fill="${ink}">${escapeXml(b.text)}</text></g>`);
      bx -= 4;
    }
    out.push('</g>');
  }
  out.push('</svg>');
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
    for (const n of list) lines.push(`    ${key.get(n.id)}["${q(n.name)}<br/>${q(n.product || n.type)}"]`);
    lines.push('  end');
  }
  if (graph?.plumbing?.count) lines.push(`  plumbing[["Access and policies (${graph.plumbing.count})"]]`);
  for (const e of [...(graph?.edges || [])].sort((a, b) => byText(`${a.from}>${a.to}`, `${b.from}>${b.to}`))) {
    if (key.has(e.from) && key.has(e.to)) lines.push(`  ${key.get(e.from)} --> ${key.get(e.to)}`);
  }
  return `${lines.join('\n')}\n`;
}

/** The text alternative: every lane, node, its status and what it depends on, in reading order. */
export function toText(graph, style = DEFAULT_DIAGRAM_STYLE) {
  const nodes = graph?.nodes || [];
  const name = new Map(nodes.map((n) => [n.id, `${n.name}${n.product ? ` (${n.product})` : ''}`]));
  const lanes = [...(style.lanes || []), ...(style.rail || [])].filter((l) => nodes.some((n) => (LANE_IDS.includes(n.lane) ? n.lane : 'Other') === l));
  const out = [`${graph?.project?.name || 'Project'} architecture: ${nodes.length} resource${nodes.length === 1 ? '' : 's'} in ${lanes.length} lane${lanes.length === 1 ? '' : 's'}${graph?.edges?.length ? `, ${graph.edges.length} dependenc${graph.edges.length === 1 ? 'y' : 'ies'}` : ''}.`];
  for (const lane of lanes) {
    out.push('', `${style.names?.[lane] || lane}:`);
    for (const n of nodes.filter((x) => (LANE_IDS.includes(x.lane) ? x.lane : 'Other') === lane).sort((a, b) => byText(String(a.name), String(b.name)))) {
      const deps = (graph.edges || []).filter((e) => e.from === n.id).map((e) => name.get(e.to)).filter(Boolean);
      const cues = nodeBadges(n).map((b) => b.text);
      out.push(`- ${name.get(n.id)}${n.region && n.region !== 'global' ? `, ${n.region}` : ''}${cues.length ? `, ${cues.join(', ')}` : ''}${deps.length ? `; depends on ${deps.join(', ')}` : ''}`);
    }
  }
  if (graph?.plumbing?.count) out.push('', `Access and policies (${graph.plumbing.count}): ${(graph.plumbing.groups || []).map((g) => `${g.label} (${g.count})`).join(', ')}.`);
  return out.join('\n');
}
