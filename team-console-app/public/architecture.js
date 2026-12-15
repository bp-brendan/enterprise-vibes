// Live architecture viewer: a large panel (or full screen) with the project's diagram, pan and zoom (drag, scroll,
// arrow keys, wheel and pinch, + and -), Fit, Reset, a minimap, an inspect panel, downloads (SVG, PNG 2×, Mermaid,
// JSON, text description, IBM Cloud catalog SVG), keyboard-focusable resources and a visually hidden text description. app.js passes its helpers in with initArchitectureUi(), so
// this module adds no globals. The picture comes from architectureLayout.js, the same renderer the server uses.
import { catalogFit, catalogLayout, catalogSvgProblems, catalogSvgWarnings, diagramTokens, layoutGraph, nodeBadges, nodeLabel, nodeTitle, OVERVIEW_MIN_NODES, overviewGraph, renderSvg, toCatalogSvg, toMermaid, toText } from './architectureLayout.js';
import { shownAppearance } from './brandTokens.js';
import { activeIconPackGlyphs } from './icons.js';

let h = null;
/** Helpers from app.js: { api, ui, el, openDrawer, isAdmin, showToast, createExternalLink, skeletonLines, getProject, drawerEl, diagramIcon } */
export function initArchitectureUi(helpers) {
  h = helpers;
}

const MIN_ZOOM = 0.2;
const MAX_ZOOM = 3;
const FIT_MIN = 0.7;
const fileSafe = (s) => String(s || 'project').replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 60);

function download(name, blob) {
  const url = URL.createObjectURL(blob);
  const a = h.el('a', { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

let arrowSeq = 0;
/** The SVG as a DOM node: decorative (minimap), or for the viewer a group whose resources are named buttons. */
function parseSvg(markup, { interactive = false } = {}) {
  const doc = new DOMParser().parseFromString(markup, 'image/svg+xml');
  const svg = document.importNode(doc.documentElement, true);
  svg.setAttribute('focusable', 'false');
  svg.removeAttribute('aria-labelledby');
  // IDs would repeat (canvas, minimap, preview), so they go, except the arrowhead: it gets its own name per picture.
  const arrow = `arch-arrow-${(arrowSeq += 1)}`;
  for (const n of svg.querySelectorAll('[marker-end]')) n.setAttribute('marker-end', `url(#${arrow})`);
  for (const n of svg.querySelectorAll('[id]')) {
    if (n.id === 'arch-arrow') n.id = arrow;
    else n.removeAttribute('id');
  }
  if (interactive) {
    svg.setAttribute('role', 'group');
    svg.setAttribute('aria-label', 'Resources');
    for (const t of svg.querySelectorAll('svg > title, svg > desc')) t.remove();
  } else {
    svg.setAttribute('aria-hidden', 'true');
    svg.removeAttribute('role');
  }
  return svg;
}

/** PNG at twice the diagram's size, drawn from the SVG (a data: URL, which the page's image policy allows). */
async function pngBlob(svgMarkup, width, height) {
  const img = new Image();
  img.decoding = 'async';
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = width * 2;
  canvas.height = height * 2;
  const ctx = canvas.getContext('2d');
  ctx.scale(2, 2);
  ctx.drawImage(img, 0, 0, width, height);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}

// Zoom transition between the details-panel preview and the viewer (FLIP: scale/translate from one rect to the
// other, 220ms, Carbon productive easing). Instant under reduced motion or when the preview is off screen.
const FLIP_MS = 220;
const FLIP_EASE = 'cubic-bezier(0.2, 0, 0.38, 0.9)';
let flipFrom = null; // preview rect, when the viewer was opened from a visible preview
let returning = null; // { top, rect }: the panel being restored after the viewer closes
const onScreen = (r) => r && r.width > 0 && r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth;
const canAnimate = () => !h.ui.motionReduced?.() && typeof Element.prototype.animate === 'function';
/** Animate `node` from rect `from` to where it is now; resolves when done (at once when it doesn't animate). */
function flip(node, from) {
  const to = node.getBoundingClientRect();
  if (!from || !onScreen(from) || !onScreen(to) || !canAnimate()) return Promise.resolve();
  const sx = from.width / to.width;
  const sy = from.height / to.height;
  const a = node.animate(
    [
      { transformOrigin: '0 0', transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${sx}, ${sy})`, opacity: 0.6 },
      { transformOrigin: '0 0', transform: 'none', opacity: 1 }
    ],
    { duration: FLIP_MS, easing: FLIP_EASE }
  );
  node.dataset.flipping = 'true';
  return a.finished.catch(() => {}).finally(() => { delete node.dataset.flipping; });
}
/** For app.js: remember the panel's scroll and the viewer's rect, so the preview can zoom back and take focus. */
export function noteReturn(top) {
  const c = document.querySelector('#tc-drawer-body .tc-arch-canvas');
  returning = { top, rect: c ? c.getBoundingClientRect() : null };
}

/** Open the viewer for a project from its details panel (the Architecture preview) or a deep link. */
export function openArchitecture(projectId, { returnTo = null, from = null } = {}) {
  flipFrom = from && onScreen(from) ? from : null;
  const proj = h.getProject(projectId);
  const name = proj?.name || projectId;
  h.openDrawer(`architecture:${projectId}`, `${name} architecture`, 'Live from the latest deploy · sensitive values never shown', 1200, (body) => renderViewer(body, projectId, name), { returnTo: returnTo ? returnTo() : null });
  // The diagram icon, in the panel header.
  const t = document.getElementById('tc-drawer-title');
  if (t && h.diagramIcon && !t.querySelector('.tc-arch-head-icon')) {
    const icon = h.el('span', { class: 'tc-arch-head-icon', 'aria-hidden': 'true' });
    icon.innerHTML = typeof h.diagramIcon === 'function' ? h.diagramIcon() : h.diagramIcon;
    t.prepend(icon, ' ');
  }
}

/**
 * A read-only, fit-to-width preview of a project's live diagram for its details panel: a skeleton while loading,
 * then the diagram as one button that opens the full viewer; "Diagram unavailable" with the reason when it can't load.
 */
export function architecturePreview(projectId, projectName, { returnTo = null } = {}) {
  const { el, ui } = h;
  const box = el('div', { class: 'tc-arch-preview', 'aria-label': `${projectName} architecture`, 'aria-busy': 'true' }, [h.skeletonLines([90, 70, 80])]);
  (async () => {
    let data;
    try {
      data = await h.api(`/api/projects/${encodeURIComponent(projectId)}/architecture`);
    } catch (err) {
      box.removeAttribute('aria-busy');
      box.replaceChildren(ui.emptyState({ title: 'Diagram unavailable', text: err.message || 'The architecture couldn’t be read right now. Try again in a moment.', compact: true }));
      settleReturn(box);
      return;
    }
    box.removeAttribute('aria-busy');
    if (!data.nodes?.length) {
      const reason = data.source === 'none' && data.admin?.errors?.length ? `The Terraform state couldn’t be read: ${data.admin.errors[0]}` : 'Nothing deployed yet. Deploy a configuration and its resources show here.';
      box.replaceChildren(ui.emptyState({ title: data.admin?.errors?.length ? 'Diagram unavailable' : 'Nothing deployed yet', text: reason, compact: true }));
      settleReturn(box);
      return;
    }
    const style = data.style;
    // A large project previews as its overview (one box per service); the viewer opens on it too.
    const big = data.nodes.length > OVERVIEW_MIN_NODES;
    const layout = layoutGraph(big ? overviewGraph(data) : data, style);
    const title = `${projectName} architecture`;
    const picture = () => {
      const node = parseSvg(renderSvg(layout, style, { title, ...appearanceNow(), iconPack: activeIconPackGlyphs() }));
      node.removeAttribute('width');
      node.removeAttribute('height');
      node.setAttribute('preserveAspectRatio', 'xMidYMin meet');
      return node;
    };
    let svg = picture();
    const text = toText(data, style);
    const summary = text.split('\n')[0];
    const noteId = `tc-arch-preview-note-${projectId}`.replace(/[^A-Za-z0-9_-]/g, '-');
    const open = el('button', { type: 'button', class: 'tc-arch-preview-btn', 'aria-label': 'Open architecture diagram', 'aria-describedby': noteId, title: 'Open architecture diagram' }, [svg]);
    open.addEventListener('click', () => openArchitecture(projectId, { returnTo, from: svg.getBoundingClientRect() }));
    const catalogDownload = async () => {
      const [regular, semibold] = await Promise.all([fileBase64('/fonts/plex-sans/400.woff2'), fileBase64('/fonts/plex-sans/600.woff2')]);
      const full = catalogLayout(data, style);
      const ov = catalogFit(full).readable ? null : overviewGraph(data);
      const out = toCatalogSvg(ov ? catalogLayout(ov, style) : full, style, { title: ov ? `${title} (overview)` : title, description: ov ? toText(ov, style) : text, fonts: { regular, semibold } });
      const problems = catalogSvgProblems(out);
      if (problems.length) {
        h.showToast(`Couldn’t make a catalog-ready SVG: ${problems[0]}`);
        return;
      }
      download(`${fileSafe(projectName)}-architecture.svg`, new Blob([out], { type: 'image/svg+xml' }));
      h.showToast(`Saved${ov ? ' as an overview, so its text stays readable' : ''}. Upload it in Catalog Management → your offering → Architecture.`);
    };
    const actions = el('div', { class: 'tc-drawer-actions' }, [
      el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-sm tc-arch-open-full', text: 'Open full viewer', onClick: () => openArchitecture(projectId, { returnTo, from: svg.getBoundingClientRect() }) }),
      el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-sm', text: 'Download catalog SVG', title: 'IBM Cloud catalog-ready SVG', onClick: catalogDownload })
    ]);
    watchAppearance(open, () => {
      svg = picture();
      open.replaceChildren(svg);
    });
    box.replaceChildren(open, el('p', { class: 'tc-muted-sm tc-arch-preview-note', id: noteId, text: `${summary} Select the diagram to pan, zoom and inspect resources.` }), actions);
    settleReturn(box);
  })();
  return box;
}

/** After the viewer closes: the panel scrolls back, the preview zooms back from the viewer, then focus returns. */
async function settleReturn(box) {
  if (!returning || !box.isConnected) return;
  const { top, rect } = returning;
  returning = null;
  const body = document.getElementById('tc-drawer-body');
  if (body) body.scrollTop = top;
  const svg = box.querySelector('.tc-arch-preview-btn svg');
  if (svg) await flip(svg, rect);
  (box.querySelector('.tc-arch-open-full') || document.getElementById('tc-drawer-close'))?.focus({ preventScroll: true });
}

/** Base64 of a same-origin file (IBM Plex Sans for the catalog export), or '' if it can't be read. */
async function fileBase64(url) {
  try {
    const res = await fetch(url);
    if (!res.ok) return '';
    const bytes = new Uint8Array(await res.arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  } catch {
    return '';
  }
}

const APPEARANCE_QUERIES = ['(prefers-color-scheme: dark)', '(prefers-contrast: more)', '(forced-colors: active)'];
/** { theme, contrast } of the page as it is shown now: the diagram on screen follows it; exports choose their own. */
function appearanceNow() {
  const css = getComputedStyle(document.documentElement);
  return shownAppearance((k) => css.getPropertyValue(k), { moreContrast: APPEARANCE_QUERIES.slice(1).some((q) => window.matchMedia?.(q).matches) });
}
/**
 * Call `onChange` when the page's appearance changes while `node` is on the page: the system setting (media queries)
 * or the workspace theme (app.js rewrites #tc-dynamic-tokens). Stops by itself once the node is gone.
 */
export function watchAppearance(node, onChange, now = appearanceNow) {
  let last = JSON.stringify(now());
  const queries = APPEARANCE_QUERIES.map((q) => window.matchMedia?.(q)).filter((m) => m?.addEventListener);
  const check = () => {
    if (!node.isConnected) return stop();
    const next = JSON.stringify(now());
    if (next === last) return undefined;
    last = next;
    return onChange();
  };
  const tokens = document.getElementById('tc-dynamic-tokens');
  const observer = tokens && typeof MutationObserver !== 'undefined' ? new MutationObserver(check) : null;
  function stop() {
    for (const m of queries) m.removeEventListener('change', check);
    observer?.disconnect();
  }
  for (const m of queries) m.addEventListener('change', check);
  observer?.observe(tokens, { childList: true, characterData: true, subtree: true });
  return stop;
}

async function renderViewer(body, projectId, projectName) {
  const { el, ui } = h;
  const root = el('div', { class: 'tc-arch', 'aria-busy': 'true' }, [h.skeletonLines([70, 90, 60, 80])]);
  body.appendChild(root);
  let data;
  const load = async (refresh = false) => {
    data = await h.api(`/api/projects/${encodeURIComponent(projectId)}/architecture${refresh ? '?refresh=1' : ''}`);
  };
  try {
    await load();
  } catch (err) {
    root.removeAttribute('aria-busy');
    root.replaceChildren(ui.errorState({ title: 'Can’t load this architecture right now', text: err.message || 'Try again in a moment.', onRetry: () => { root.remove(); renderViewer(body, projectId, projectName); } }));
    return;
  }
  root.removeAttribute('aria-busy');
  // View state that survives a redraw: full diagram or overview, its grouping, the groups opened in place, and what
  // takes focus after the redraw. A large project opens on the overview.
  const vs = { mode: data.nodes.length > OVERVIEW_MIN_NODES ? 'overview' : 'full', by: 'service', expanded: new Set(), focusNode: '', focusCtl: '' };
  let recolor = () => {};
  draw();
  watchAppearance(root, () => recolor());

  function redraw() {
    root.replaceChildren();
    draw();
  }

  function draw() {
    const style = data.style;
    const canOverview = ['service', 'module'].some((by) => overviewGraph(data, { by }).nodes.length < data.nodes.length);
    const overview = vs.mode === 'overview' && canOverview;
    // What the canvas shows: the full graph, or the overview with the opened groups in place.
    const shown = overview ? overviewGraph(data, { by: vs.by, expanded: [...vs.expanded] }) : data;
    const layout = layoutGraph(shown, style);
    const title = `${data.project?.name || projectName} architecture`;
    const text = toText(data, style);
    const view = { s: 1, tx: 0, ty: 0 };
    let selected = '';
    let { theme, contrast } = appearanceNow();

    const uid = Math.random().toString(36).slice(2, 8);
    const summaryId = `tc-arch-summary-${uid}`;
    const helpId = `${summaryId}-help`;
    const descId = `${summaryId}-desc`;
    const sourceText = data.source === 'terraform-state' ? 'From the latest Terraform state' : data.source === 'projects-resources' ? 'From the IBM Cloud Projects resource list (no dependency lines: the Terraform state couldn’t be read)' : 'Nothing deployed yet';
    const badgeBits = [];
    if (data.badges?.drift) badgeBits.push(`${data.badges.drift.count} drift alert${data.badges.drift.count === 1 ? '' : 's'}`);
    if (data.badges?.incidents) badgeBits.push(`${data.badges.incidents} resource${data.badges.incidents === 1 ? '' : 's'} affected by an IBM Cloud incident`);
    const groups = shown.nodes.filter((n) => n.members).length;
    const overviewText = overview ? ` Overview by ${vs.by}: ${groups} group${groups === 1 ? '' : 's'}; select one to expand it.` : '';
    const summary = el('p', { class: 'tc-arch-summary', id: summaryId, text: `${text.split('\n')[0]} ${sourceText}.${badgeBits.length ? ` ${badgeBits.join(' · ')}.` : ''}${overviewText}` });

    // Full diagram or overview, and the overview's grouping (by service or by module), as content switchers.
    const seg = (label, ctl, items, current, onPick) => el('div', { class: 'tc-content-switcher', role: 'group', 'aria-label': label }, items.map(([v, t]) => el('button', {
      type: 'button', class: `tc-switch${v === current ? ' is-active' : ''}`, 'aria-pressed': String(v === current), 'data-ctl': `${ctl}:${v}`, text: t,
      onClick: () => {
        if (v === current) return;
        onPick(v);
        vs.expanded.clear();
        vs.focusCtl = `${ctl}:${v}`;
        redraw();
        ui.announce(ctl === 'mode' ? (v === 'overview' ? 'Showing the overview' : 'Showing the full diagram') : `Grouped by ${v}`);
      }
    })));
    const modes = canOverview ? el('div', { class: 'tc-arch-modes' }, [
      seg('Diagram view', 'mode', [['full', 'Full diagram'], ['overview', 'Overview']], overview ? 'overview' : 'full', (v) => { vs.mode = v; }),
      overview ? seg('Group the overview', 'by', [['service', 'By service'], ['module', 'By module']], vs.by, (v) => { vs.by = v; }) : null
    ].filter(Boolean)) : null;

    // The text alternative, visually hidden: every group, resource, status and dependency in reading order.
    const lanesInUse = [...(style.lanes || []), ...(style.rail || [])].filter((l) => data.nodes.some((n) => n.lane === l));
    const srDesc = el('section', { class: 'tc-sr-only', id: descId, 'aria-label': `${title}: text description` }, [
      el('h3', { text: `${title}: text description` }),
      ...lanesInUse.flatMap((lane) => [
        el('h4', { text: style.names?.[lane] || lane }),
        el('ul', {}, data.nodes.filter((n) => n.lane === lane).sort((a, b) => String(a.name).localeCompare(String(b.name))).map((n) => {
          const deps = data.edges.filter((e) => e.from === n.id).map((e) => data.nodes.find((x) => x.id === e.to)).filter(Boolean).map(nodeTitle);
          const lonely = data.edges.length && !data.edges.some((e) => e.from === n.id || e.to === n.id);
          return el('li', { text: `${nodeLabel(n, style)}, ${n.type}${n.module ? `, module ${n.module}` : ''}${deps.length ? `; depends on ${deps.join(', ')}` : ''}${lonely ? '; not connected' : ''}` });
        }))
      ]),
      data.plumbing?.count ? el('p', { text: `Access and policies (${data.plumbing.count}): ${data.plumbing.groups.map((g) => `${g.label} (${g.count})`).join(', ')}.` }) : null
    ].filter(Boolean));

    // ----- toolbar -----
    const world = el('div', { class: 'tc-arch-world' });
    const canvas = el('div', {
      class: 'tc-arch-canvas',
      tabindex: '0',
      role: 'group',
      'aria-roledescription': 'diagram',
      'aria-label': `${title}. Arrow keys pan, plus and minus zoom, 0 fits. Tab to the resources, then arrow keys move between them, Enter selects, Escape clears.`,
      'aria-describedby': `${summaryId} ${helpId}`
    }, [world]);
    const miniWorld = el('div', { class: 'tc-arch-mini-world' });
    const miniView = el('div', { class: 'tc-arch-mini-view' });
    const minimap = el('div', { class: 'tc-arch-minimap', 'aria-hidden': 'true', title: 'Minimap: click to move there' }, [miniWorld, miniView]);
    // The navigator (bottom right of the canvas): zoom controls along its top edge, the minimap under them.
    const navTools = el('div', { class: 'tc-arch-nav-tools', role: 'toolbar', 'aria-label': 'Zoom' });
    const navigator = el('div', { class: 'tc-arch-nav' }, [navTools, minimap]);
    const stage = el('div', { class: 'tc-arch-stage' }, [canvas, navigator]);
    const inspect = el('section', { class: 'tc-arch-inspect', 'aria-label': 'Selected resource', 'aria-live': 'polite' });
    const diagramView = el('div', { class: 'tc-arch-diagram' }, [stage, inspect]);
    const help = el('p', { class: 'tc-muted-sm tc-arch-help', id: helpId, text: 'Drag or scroll to pan; pinch or Ctrl + scroll to zoom. Click a resource to see its details; Escape clears.' });

    const btn = (label, aria, onClick, extra = {}) => el('button', { type: 'button', class: 'tc-btn-subtle tc-arch-btn', text: label, 'aria-label': aria, title: aria, onClick, ...extra });
    const zoomLabel = el('span', { class: 'tc-arch-zoom', 'aria-live': 'off', text: '100%' });
    const iconBtn = (glyph, aria, onClick, extra = {}) => btn(glyph, aria, onClick, { class: 'tc-btn-subtle tc-arch-btn tc-arch-icon-btn', ...extra });
    const fullBtn = iconBtn('⤢', 'Full screen', () => {
      const d = h.drawerEl();
      const on = !d.classList.contains('tc-drawer-full');
      d.classList.toggle('tc-drawer-full', on);
      fullBtn.textContent = on ? '⤡' : '⤢';
      fullBtn.setAttribute('aria-label', on ? 'Exit full screen' : 'Full screen');
      fullBtn.title = on ? 'Exit full screen' : 'Full screen';
      fullBtn.setAttribute('aria-pressed', String(on));
      requestAnimationFrame(fit);
    }, { 'aria-pressed': 'false' });
    const fileBase = fileSafe(data.project?.name);
    // IBM Plex Sans is always embedded (fetched once); a diagram too big for the 1584px artboard would scale its text
    // under 12px, so the viewer says so and offers the overview (one box per product) or the full diagram anyway.
    let plex = null;
    const catalogSvgFor = async (g, l) => {
      plex ||= await Promise.all([fileBase64('/fonts/plex-sans/400.woff2'), fileBase64('/fonts/plex-sans/600.woff2')]);
      return toCatalogSvg(l, style, { title: g.overview ? `${title} (overview)` : title, description: toText(g, style), fonts: { regular: plex[0], semibold: plex[1] } });
    };
    const saveCatalog = async (overview) => {
      const g = overview ? overviewGraph(data) : data;
      const l = catalogLayout(g, style);
      const svg = await catalogSvgFor(g, l);
      const problems = catalogSvgProblems(svg);
      if (problems.length) {
        h.showToast(`Couldn’t make a catalog-ready SVG: ${problems[0]}`);
        return;
      }
      download(`${fileBase}-architecture${overview ? '-overview' : ''}.svg`, new Blob([svg], { type: 'image/svg+xml' }));
      const warn = catalogSvgWarnings(svg, l);
      h.showToast(warn.length ? `Saved, but ${warn.join('; ')}.` : 'Saved. Upload it in Catalog Management → your offering → Architecture.');
    };
    const catalogNote = el('div', { class: 'tc-arch-catalog-note', hidden: true });
    const catalogDownload = async () => {
      const fitInfo = catalogFit(catalogLayout(data, style));
      if (fitInfo.readable) return saveCatalog(false);
      const ov = catalogFit(catalogLayout(overviewGraph(data), style));
      catalogNote.replaceChildren(ui.notice({
        tone: 'warning',
        title: 'Text would be too small in the catalog',
        text: `Scaled to the catalog’s 1584px width, this diagram’s smallest text would be ${fitInfo.minText}px (under 12px). The overview groups resources by product${ov.readable ? ' and stays readable' : `, with ${ov.minText}px text`}.`,
        children: [el('div', { class: 'tc-btn-group' }, [
          el('button', { type: 'button', class: 'tc-btn-primary tc-btn-sm', text: 'Download the overview', onClick: () => { catalogNote.hidden = true; saveCatalog(true); } }),
          el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-sm', text: 'Download full diagram anyway', onClick: () => { catalogNote.hidden = true; saveCatalog(false); } })
        ])]
      }));
      catalogNote.hidden = false;
      catalogNote.querySelector('button')?.focus();
    };
    const downloads = ui.overflowMenu({
      label: 'Download',
      className: 'tc-arch-download',
      items: [
        { text: 'For IBM Cloud catalog (SVG)', onSelect: catalogDownload },
        { text: 'SVG', onSelect: () => download(`${fileBase}-architecture.svg`, new Blob([svgFor('', { theme: 'light', contrast: '' })], { type: 'image/svg+xml' })) },
        { text: 'PNG (2×)', onSelect: async () => {
          try { download(`${fileBase}-architecture.png`, await pngBlob(svgFor('', { theme: 'light', contrast: '' }), layout.width, layout.height)); } catch { h.showToast('Couldn’t make the PNG. Download the SVG instead.'); }
        } },
        { text: 'Mermaid', onSelect: () => download(`${fileBase}-architecture.mmd`, new Blob([toMermaid(data, style)], { type: 'text/plain' })) },
        { text: 'JSON', onSelect: () => download(`${fileBase}-architecture.json`, new Blob([JSON.stringify(exportJson(), null, 2)], { type: 'application/json' })) },
        { text: 'Text description', onSelect: () => download(`${fileBase}-architecture.txt`, new Blob([text], { type: 'text/plain' })) }
      ]
    });
    const dlBtn = downloads.querySelector('.tc-overflow-btn');
    dlBtn.textContent = 'Download ▾';
    dlBtn.classList.add('tc-btn-subtle', 'tc-arch-btn');
    dlBtn.title = 'Download: IBM Cloud catalog SVG, SVG, PNG, Mermaid, JSON or the text description';
    navTools.append(
      iconBtn('−', 'Zoom out', () => zoomBy(1 / 1.25)),
      zoomLabel,
      iconBtn('+', 'Zoom in', () => zoomBy(1.25)),
      btn('Fit', 'Fit to view', fit, { class: 'tc-btn-subtle tc-arch-btn tc-arch-icon-btn' }),
      btn('1:1', 'Reset to 100%', reset, { class: 'tc-btn-subtle tc-arch-btn tc-arch-icon-btn' })
    );
    const refreshBtn = iconBtn('↻', 'Refresh from IBM Cloud', async () => {
      refreshBtn.disabled = true;
      try {
        await load(true);
        root.replaceChildren();
        draw();
        ui.announce('Architecture refreshed');
      } catch (err) {
        h.showToast(err.message || 'Refresh failed');
        refreshBtn.disabled = false;
      }
    });
    const consoleLink = data.project?.consoleUrl ? h.createExternalLink(data.project.consoleUrl, '↗', { className: 'tc-btn-subtle tc-arch-btn tc-arch-icon-btn' }) : null;
    if (consoleLink) {
      consoleLink.setAttribute('aria-label', 'Open the project in IBM Cloud (new tab)');
      consoleLink.title = 'Open in IBM Cloud';
    }
    // Viewer actions live in the panel header, right-aligned just left of Close (openDrawer clears them for others).
    const headActions = el('div', { class: 'tc-drawer-head-actions tc-arch-head-actions', role: 'toolbar', 'aria-label': 'Diagram actions' }, [refreshBtn, consoleLink, fullBtn, downloads].filter(Boolean));
    const head = h.drawerEl().querySelector('.tc-drawer-head');
    head?.querySelector('.tc-drawer-head-actions')?.remove();
    head?.insertBefore(headActions, head.querySelector('#tc-drawer-close'));

    root.replaceChildren(...[summary, ...(styleNotes()), catalogNote, modes, help, diagramView, srDesc, ...(h.isAdmin() ? [adminSection()] : [])].filter(Boolean));

    // ----- drawing -----
    function svgFor(sel, { theme: th = theme, contrast: con = contrast, interactive = false } = {}) {
      return renderSvg(layout, style, { title, description: text.split('\n')[0], selected: sel, theme: th, contrast: con, interactive, iconPack: activeIconPackGlyphs() });
    }
    const nodeEl = (id) => [...world.querySelectorAll('[data-node-id]')].find((n) => n.getAttribute('data-node-id') === id);
    function paint() {
      const svg = parseSvg(svgFor(selected, { interactive: true }), { interactive: true });
      world.replaceChildren(svg);
      world.style.width = `${layout.width}px`;
      world.style.height = `${layout.height}px`;
      // Roving tab stop: the selected resource, or the first one.
      const stop = nodeEl(selected) || world.querySelector('[data-node-id]');
      if (stop) stop.setAttribute('tabindex', '0');
    }
    function paintAll() {
      const { background } = diagramTokens(style, { theme, contrast });
      canvas.style.background = background;
      minimap.style.background = background;
      miniWorld.replaceChildren(parseSvg(svgFor('')));
      paint();
    }
    paintAll();
    // The page turned light, dark or high contrast: new colours, same place, zoom, selection and keyboard focus.
    recolor = () => {
      ({ theme, contrast } = appearanceNow());
      const focused = world.contains(document.activeElement) ? document.activeElement.getAttribute('data-node-id') : '';
      paintAll();
      if (focused) nodeEl(focused)?.focus({ preventScroll: true });
    };
    renderInspect();

    function applyView() {
      world.style.transform = `translate(${view.tx}px, ${view.ty}px) scale(${view.s})`;
      zoomLabel.textContent = `${Math.round(view.s * 100)}%`;
      const mw = minimap.clientWidth || 180;
      const ms = mw / layout.width;
      miniWorld.style.transform = `scale(${ms})`;
      minimap.style.height = `${Math.round(layout.height * ms)}px`;
      const cw = canvas.clientWidth;
      const ch = canvas.clientHeight;
      Object.assign(miniView.style, {
        left: `${Math.max(0, -view.tx / view.s) * ms}px`,
        top: `${Math.max(0, -view.ty / view.s) * ms}px`,
        width: `${Math.min(layout.width, cw / view.s) * ms}px`,
        height: `${Math.min(layout.height, ch / view.s) * ms}px`
      });
    }
    function clampZoom(s) {
      return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, s));
    }
    function zoomAt(s, cx, cy) {
      const next = clampZoom(s);
      view.tx = cx - ((cx - view.tx) / view.s) * next;
      view.ty = cy - ((cy - view.ty) / view.s) * next;
      view.s = next;
      applyView();
    }
    function zoomBy(f) {
      zoomAt(view.s * f, canvas.clientWidth / 2, canvas.clientHeight / 2);
    }
    function fit() {
      const cw = canvas.clientWidth || 800;
      const ch = canvas.clientHeight || 500;
      // Fit, but never so small that a resource is under a 44px target (64px nodes at 0.7 are 45px): a larger
      // diagram starts at its top left and pans, with the minimap showing the rest.
      const want = Math.min(cw / layout.width, ch / layout.height, 1.25) * 0.96;
      view.s = clampZoom(Math.max(FIT_MIN, want));
      view.tx = want >= FIT_MIN ? (cw - layout.width * view.s) / 2 : 16;
      view.ty = want >= FIT_MIN ? (ch - layout.height * view.s) / 2 : 16;
      applyView();
    }
    function reset() {
      view.s = 1;
      view.tx = 0;
      view.ty = 0;
      applyView();
    }
    function panBy(dx, dy) {
      view.tx += dx;
      view.ty += dy;
      applyView();
    }
    /**
     * The height of the canvas, from its top, that the details panel leaves clear. On phones the panel is a sheet over
     * the bottom of the drawer: when less than `need` px stays clear, the drawer scrolls the canvas up to make room.
     */
    function clearHeight(need) {
      const clear = () => {
        const [c, i] = [canvas.getBoundingClientRect(), inspect.getBoundingClientRect()];
        const below = i.height && i.top < c.bottom && i.bottom > c.top && i.left < c.right && i.right > c.left;
        return Math.min(canvas.clientHeight, below ? i.top - c.top : canvas.clientHeight);
      };
      const scroller = document.getElementById('tc-drawer-body');
      if (clear() < need && scroller) scroller.scrollTop += canvas.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 8;
      const h2 = clear();
      return h2 >= need ? h2 : canvas.clientHeight;
    }
    /** Tabbing to a resource makes the browser scroll the canvas box itself; turn that into panning. */
    function scrollToPan() {
      const [x, y] = [canvas.scrollLeft, canvas.scrollTop];
      if (!x && !y) return;
      canvas.scrollLeft = 0;
      canvas.scrollTop = 0;
      panBy(-x, -y);
    }
    canvas.addEventListener('scroll', scrollToPan);
    function ensureVisible(id) {
      scrollToPan();
      const n = layout.nodes.find((x) => x.id === id);
      if (!n) return;
      const cw = canvas.clientWidth;
      const ch = clearHeight(n.h * view.s + 32);
      const [l, t, r, b] = [n.x * view.s + view.tx, n.y * view.s + view.ty, (n.x + n.w) * view.s + view.tx, (n.y + n.h) * view.s + view.ty];
      if (l >= 0 && t >= 0 && r <= cw && b <= ch) return;
      view.tx = cw / 2 - (n.x + n.w / 2) * view.s;
      view.ty = ch / 2 - (n.y + n.h / 2) * view.s;
      applyView();
    }
    /** Select a resource (or clear with ''), fill the details panel, and keep keyboard focus on it. */
    function select(id, { focus = false } = {}) {
      const hadFocus = focus || Boolean(document.activeElement?.closest?.('[data-node-id]') && world.contains(document.activeElement));
      selected = id;
      paint();
      renderInspect();
      if (id) {
        ensureVisible(id);
        if (hadFocus) nodeEl(id)?.focus({ preventScroll: true });
      }
    }
    requestAnimationFrame(() => {
      fit();
      const from = flipFrom;
      flipFrom = null;
      if (from) flip(canvas, from);
      // After a redraw: the resource that was opened or collapsed, or the switch that was pressed, keeps focus.
      if (vs.focusNode) {
        const id = vs.focusNode;
        vs.focusNode = '';
        if (layout.nodes.some((n) => n.id === id)) select(id, { focus: true });
      } else if (vs.focusCtl) {
        root.querySelector(`[data-ctl="${vs.focusCtl}"]`)?.focus();
        vs.focusCtl = '';
      }
    });
    /** An overview group opens in place (its resources replace it); anything else is selected. */
    function activate(id) {
      const g = shown.nodes.find((n) => n.id === id && n.members);
      if (!g) return select(id, { focus: true });
      vs.expanded.add(g.groupKey);
      vs.focusNode = g.memberIds[0];
      redraw();
      ui.announce(`Expanded ${g.name}: ${g.members} resources`);
    }
    function collapse(key) {
      vs.expanded.delete(key);
      vs.focusNode = `overview:${key}`;
      redraw();
      ui.announce('Group collapsed');
    }

    // Pointer: drag pans; a press that moves under 4px is a click (the target is kept from pointerdown, because
    // pointer capture retargets the later events to the canvas). Two fingers pinch.
    const pointers = new Map();
    let press = null;
    let pinch = null;
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      press = pointers.size === 1 ? { id: e.target.closest?.('[data-node-id]')?.getAttribute('data-node-id') || '', x: e.clientX, y: e.clientY, moved: false } : null;
      canvas.setPointerCapture?.(e.pointerId);
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), s: view.s };
      }
    });
    canvas.addEventListener('pointermove', (e) => {
      const prev = pointers.get(e.pointerId);
      if (!prev) return;
      const cur = { x: e.clientX, y: e.clientY };
      pointers.set(e.pointerId, cur);
      if (pinch && pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const r = canvas.getBoundingClientRect();
        zoomAt(pinch.s * (Math.hypot(a.x - b.x, a.y - b.y) / (pinch.d || 1)), (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top);
        if (press) press.moved = true;
        return;
      }
      if (press && !press.moved && Math.hypot(cur.x - press.x, cur.y - press.y) < 4) return;
      if (press) press.moved = true;
      canvas.classList.add('is-panning');
      panBy(cur.x - prev.x, cur.y - prev.y);
    });
    const endPointer = (e) => {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
      canvas.classList.remove('is-panning');
    };
    canvas.addEventListener('pointerup', (e) => {
      const p = press;
      endPointer(e);
      press = null;
      if (p && !p.moved && pointers.size === 0) {
        if (p.id) activate(p.id);
        else if (selected) select('');
      }
    });
    canvas.addEventListener('pointercancel', (e) => {
      press = null;
      endPointer(e);
    });
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) zoomAt(view.s * Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
      else panBy(-e.deltaX, -e.deltaY);
    }, { passive: false });

    /** The nearest resource from `from` in an arrow's direction (by grid position), for keyboard moves. */
    function neighbour(from, key) {
      const a = layout.nodes.find((n) => n.id === from);
      if (!a) return layout.nodes[0]?.id || '';
      const [dx, dy] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key];
      let best = null;
      for (const n of layout.nodes) {
        if (n.id === a.id) continue;
        const ox = n.x - a.x;
        const oy = n.y - a.y;
        const along = ox * dx + oy * dy;
        if (along <= 0) continue;
        const across = Math.abs(dx ? oy : ox);
        const score = along + across * 2;
        if (!best || score < best.score) best = { id: n.id, score };
      }
      return best?.id || a.id;
    }
    canvas.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const onNode = e.target.closest?.('[data-node-id]')?.getAttribute('data-node-id') || '';
      const order = layout.nodes.map((n) => n.id);
      const step = e.shiftKey ? 160 : 40;
      let act = null;
      if (onNode && /^Arrow/.test(e.key)) act = () => select(neighbour(onNode, e.key), { focus: true });
      else if (onNode && (e.key === 'Enter' || e.key === ' ')) act = () => activate(onNode);
      else if (e.key === 'Escape' && selected) {
        act = () => {
          select('');
          canvas.focus();
        };
      } else {
        act = {
          ArrowLeft: () => panBy(step, 0),
          ArrowRight: () => panBy(-step, 0),
          ArrowUp: () => panBy(0, step),
          ArrowDown: () => panBy(0, -step),
          '+': () => zoomBy(1.25),
          '=': () => zoomBy(1.25),
          '-': () => zoomBy(1 / 1.25),
          _: () => zoomBy(1 / 1.25),
          0: fit,
          1: reset,
          ']': () => order.length && select(order[(order.indexOf(selected) + 1) % order.length], { focus: true }),
          '[': () => order.length && select(order[(order.indexOf(selected) - 1 + order.length) % order.length], { focus: true })
        }[e.key];
      }
      if (!act) return;
      e.preventDefault();
      e.stopPropagation();
      act();
    });
    minimap.addEventListener('click', (e) => {
      const r = minimap.getBoundingClientRect();
      const ms = r.width / layout.width;
      view.tx = canvas.clientWidth / 2 - ((e.clientX - r.left) / ms) * view.s;
      view.ty = canvas.clientHeight / 2 - ((e.clientY - r.top) / ms) * view.s;
      applyView();
    });
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => applyView()).observe(canvas);

    // ----- details panel -----
    function renderInspect() {
      const n = shown.nodes.find((x) => x.id === selected);
      inspect.classList.toggle('has-selection', Boolean(n));
      if (!n) {
        inspect.replaceChildren(...[
          el('h3', { class: 'tc-arch-inspect-title', text: 'Details' }),
          el('p', { class: 'tc-muted-sm', text: data.nodes.length ? 'Select a resource to see its details.' : 'Nothing deployed yet. Deploy a configuration from IBM Cloud Projects and its resources show here.' }),
          data.plumbing?.count ? el('p', { class: 'tc-muted-sm', text: `Access and policies (${data.plumbing.count}): ${data.plumbing.groups.map((g) => `${g.label} (${g.count})`).join(', ')}. Collapsed so the flow stays readable.` }) : null
        ].filter(Boolean));
        return;
      }
      const deps = shown.edges.filter((e) => e.from === n.id).map((e) => shown.nodes.find((x) => x.id === e.to)).filter(Boolean);
      const users = shown.edges.filter((e) => e.to === n.id).map((e) => shown.nodes.find((x) => x.id === e.from)).filter(Boolean);
      // Folded children ("+N" on the node): one disclosure per kind, listing each resource.
      const folded = n.folded?.length ? el('div', { class: 'tc-arch-rel tc-arch-folded' }, [
        el('h4', { class: 'tc-label', text: `Folded in (${n.foldedCount})` }),
        ...n.folded.map((f) => el('details', { class: 'tc-arch-fold' }, [
          el('summary', { text: `${f.count} ${f.label}` }),
          el('ul', { class: 'tc-arch-fold-list' }, f.items.map((it) => el('li', { text: `${it.name}${it.count > 1 ? ` ×${it.count}` : ''}${it.status ? ` (${it.status})` : ''}` })))
        ]))
      ]) : null;
      const groupKey = overview && n.groupKey && vs.expanded.has(n.groupKey) ? n.groupKey : '';
      const row = (k, v) => (v ? [el('dt', { text: k }), el('dd', { text: v })] : []);
      const jump = (list, label) => list.length ? el('div', { class: 'tc-arch-rel' }, [
        el('h4', { class: 'tc-label', text: label }),
        el('ul', { class: 'tc-arch-rel-list' }, list.map((x) => el('li', {}, [el('button', { type: 'button', class: 'tc-btn-subtle tc-arch-btn', text: x.name, 'aria-label': `Select ${nodeLabel(x, data.style)}`, onClick: () => select(x.id) })])))
      ]) : null;
      const badges = nodeBadges(n);
      inspect.replaceChildren(...[
        el('div', { class: 'tc-arch-inspect-head' }, [
          el('h3', { class: 'tc-arch-inspect-title', text: nodeTitle(n) }),
          el('button', { type: 'button', class: 'tc-btn-subtle tc-arch-btn', text: 'Clear', 'aria-label': 'Clear selection', onClick: () => { select(''); canvas.focus(); } })
        ]),
        el('p', { class: 'tc-arch-inspect-type', text: n.product || n.type }),
        badges.length ? el('div', { class: 'tc-arch-badges' }, badges.map((b) => el('span', { class: `tc-state-pill tone-${b.kind === 'drift' ? 'yellow' : 'red'}`, text: b.text }))) : null,
        el('dl', { class: 'tc-arch-dl' }, [
          ...row('Type', n.product && n.product !== n.type ? `${n.product} (${n.type})` : n.type),
          ...row('Resource name', n.name),
          ...row('Function', data.style.names?.[n.lane] || n.lane),
          ...row('Region', n.region),
          ...row('Status', n.status || 'Deployed'),
          ...row('Instances', n.count > 1 ? String(n.count) : ''),
          ...row('Configuration', n.config),
          ...row('Module', n.module),
          ...row('Module instance', n.instance),
          ...row('Drift', n.drift),
          ...row('Incident', n.incident?.title)
        ]),
        el('div', { class: 'tc-btn-group' }, [
          n.consoleUrl ? h.createExternalLink(n.consoleUrl, 'Open in IBM Cloud ↗', { className: 'tc-btn-subtle tc-arch-btn' }) : null,
          n.incident?.url ? h.createExternalLink(n.incident.url, 'IBM Cloud status ↗', { className: 'tc-btn-subtle tc-arch-btn' }) : null
        ].filter(Boolean)),
        folded,
        n.members ? el('button', { type: 'button', class: 'tc-btn-subtle tc-arch-btn tc-arch-expand', text: `Expand in place (${n.members})`, onClick: () => activate(n.id) }) : null,
        groupKey ? el('button', { type: 'button', class: 'tc-btn-subtle tc-arch-btn tc-arch-collapse', text: 'Collapse this group', onClick: () => collapse(groupKey) }) : null,
        jump(deps, `Depends on (${deps.length})`),
        jump(users, `Used by (${users.length})`)
      ].filter(Boolean));
    }

    function styleNotes() {
      const out = [];
      if (h.isAdmin() && data.styleWarnings?.length) out.push(ui.notice({ tone: 'warning', title: 'Diagram style: some rules were not applied', text: data.styleWarnings.slice(0, 3).join(' ') }));
      if (data.truncated) out.push(ui.notice({ tone: 'info', text: `Showing the first ${data.nodes.length} resources; ${data.truncated} more are in the JSON download.` }));
      return out;
    }

    function exportJson() {
      const { admin, style: s, styleWarnings, ...rest } = data;
      return { ...rest, style: { lanes: s.lanes, rail: s.rail, names: s.names } };
    }

    // ----- Admin: workspaces and snapshots -----
    function adminSection() {
      const a = data.admin || {};
      const body = [];
      if (a.workspaces?.length) {
        body.push(el('h4', { class: 'tc-label', text: 'Schematics workspaces' }), el('ul', { class: 'tc-arch-rel-list' }, a.workspaces.map((w) => el('li', {}, [h.createExternalLink(w.url, `${w.config}${w.serial !== null ? ` · state serial ${w.serial}` : ''} ↗`, { className: 'tc-arch-link' })]))));
      }
      if (a.errors?.length) body.push(ui.notice({ tone: 'warning', title: 'Some Terraform state couldn’t be read', text: a.errors.join(' · ') }));
      body.push(el('h4', { class: 'tc-label', text: 'Snapshots (last 10 deploys)' }));
      body.push(a.snapshots?.length
        ? el('ul', { class: 'tc-arch-rel-list' }, a.snapshots.map((s) => el('li', { class: 'tc-arch-snap' }, [
          el('span', { text: new Date(s.at).toLocaleString() }),
          el('a', { class: 'tc-btn-subtle tc-arch-btn', href: `/api/projects/${encodeURIComponent(projectId)}/architecture/snapshots/${s.id}.svg`, download: '', text: 'SVG', 'aria-label': `Download SVG snapshot from ${new Date(s.at).toLocaleString()}` }),
          el('a', { class: 'tc-btn-subtle tc-arch-btn', href: `/api/projects/${encodeURIComponent(projectId)}/architecture/snapshots/${s.id}.json`, download: '', text: 'JSON', 'aria-label': `Download JSON snapshot from ${new Date(s.at).toLocaleString()}` })
        ])))
        : el('p', { class: 'tc-muted-sm', text: 'A snapshot is kept after each deploy Workplane sees.' }));
      return ui.collapsibleSection({ title: 'Admin', subtitle: 'Workspaces and snapshots', children: body });
    }
  }
}
