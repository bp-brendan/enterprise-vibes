// Live architecture viewer: a large panel (or full screen) with the project's diagram, pan and zoom (drag, scroll,
// arrow keys, wheel and pinch, + and -), Fit, Reset, a minimap, an inspect panel, downloads (SVG, PNG 2×, Mermaid,
// JSON, text alternative) and an accessible list view. app.js passes its helpers in with initArchitectureUi(), so
// this module adds no globals. The picture comes from architectureLayout.js, the same renderer the server uses.
import { layoutGraph, nodeBadges, nodeLabel, renderSvg, toMermaid, toText } from './architectureLayout.js';

let h = null;
/** Helpers from app.js: { api, ui, el, openDrawer, isAdmin, showToast, saveConfigPatch, policyLocked, policyLockBadge, createExternalLink, skeletonLines, getProject, drawerEl } */
export function initArchitectureUi(helpers) {
  h = helpers;
}

const MIN_ZOOM = 0.2;
const MAX_ZOOM = 3;
const fileSafe = (s) => String(s || 'project').replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 60);

function download(name, blob) {
  const url = URL.createObjectURL(blob);
  const a = h.el('a', { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function parseSvg(markup) {
  const doc = new DOMParser().parseFromString(markup, 'image/svg+xml');
  const svg = document.importNode(doc.documentElement, true);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.removeAttribute('role');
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

/** Open the viewer for a project from a tile's ⋯ menu, its details panel, a Status pulse item or a deep link. */
export function openArchitecture(projectId) {
  const proj = h.getProject(projectId);
  const name = proj?.name || projectId;
  h.openDrawer(`architecture:${projectId}`, `${name} architecture`, 'Live from the latest deploy · sensitive values never shown', 1200, (body) => renderViewer(body, projectId, name));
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
  draw();

  function draw() {
    const style = data.style;
    const layout = layoutGraph(data, style);
    const title = `${data.project?.name || projectName} architecture`;
    const text = toText(data, style);
    const view = { s: 1, tx: 0, ty: 0 };
    let selected = '';
    let mode = 'diagram';

    const summaryId = `tc-arch-summary-${Math.random().toString(36).slice(2, 8)}`;
    const helpId = `${summaryId}-help`;
    const sourceText = data.source === 'terraform-state' ? 'From the latest Terraform state' : data.source === 'projects-resources' ? 'From the IBM Cloud Projects resource list (no dependency lines: the Terraform state couldn’t be read)' : 'Nothing deployed yet';
    const badgeBits = [];
    if (data.badges?.drift) badgeBits.push(`${data.badges.drift.count} drift alert${data.badges.drift.count === 1 ? '' : 's'}`);
    if (data.badges?.incidents) badgeBits.push(`${data.badges.incidents} resource${data.badges.incidents === 1 ? '' : 's'} affected by an IBM Cloud incident`);
    const summary = el('p', { class: 'tc-arch-summary', id: summaryId, text: `${text.split('\n')[0]} ${sourceText}.${badgeBits.length ? ` ${badgeBits.join(' · ')}.` : ''}` });

    // ----- toolbar -----
    const world = el('div', { class: 'tc-arch-world' });
    const canvas = el('div', {
      class: 'tc-arch-canvas',
      tabindex: '0',
      role: 'group',
      'aria-roledescription': 'diagram',
      'aria-label': `${title}. Arrow keys pan, plus and minus zoom, 0 fits, ] and [ step through resources.`,
      'aria-describedby': `${summaryId} ${helpId}`
    }, [world]);
    const miniWorld = el('div', { class: 'tc-arch-mini-world' });
    const miniView = el('div', { class: 'tc-arch-mini-view' });
    const minimap = el('div', { class: 'tc-arch-minimap', 'aria-hidden': 'true', title: 'Minimap: click to move there' }, [miniWorld, miniView]);
    const stage = el('div', { class: 'tc-arch-stage' }, [canvas, minimap]);
    const inspect = el('section', { class: 'tc-arch-inspect', 'aria-label': 'Selected resource', 'aria-live': 'polite' });
    const listView = el('div', { class: 'tc-arch-list', hidden: true });
    const diagramView = el('div', { class: 'tc-arch-diagram' }, [stage, inspect]);
    const help = el('p', { class: 'tc-muted-sm tc-arch-help', id: helpId, text: 'Drag or scroll to pan; pinch or Ctrl + scroll to zoom. Click a resource to inspect it.' });

    const btn = (text, label, onClick, extra = {}) => el('button', { type: 'button', class: 'tc-btn-subtle tc-arch-btn', text, 'aria-label': label, title: label, onClick, ...extra });
    const zoomLabel = el('span', { class: 'tc-arch-zoom', 'aria-live': 'off', text: '100%' });
    const fullBtn = btn('Full screen', 'Full screen', () => {
      const d = h.drawerEl();
      const on = !d.classList.contains('tc-drawer-full');
      d.classList.toggle('tc-drawer-full', on);
      fullBtn.textContent = on ? 'Exit full screen' : 'Full screen';
      fullBtn.setAttribute('aria-pressed', String(on));
      requestAnimationFrame(fit);
    }, { 'aria-pressed': 'false' });
    const downloads = ui.overflowMenu({
      label: 'Download',
      className: 'tc-arch-download',
      items: [
        { text: 'SVG', onSelect: () => download(`${fileSafe(data.project?.name)}-architecture.svg`, new Blob([svgFor('')], { type: 'image/svg+xml' })) },
        { text: 'PNG (2×)', onSelect: async () => {
          try { download(`${fileSafe(data.project?.name)}-architecture.png`, await pngBlob(svgFor(''), layout.width, layout.height)); } catch { h.showToast('Couldn’t make the PNG. Download the SVG instead.'); }
        } },
        { text: 'Mermaid', onSelect: () => download(`${fileSafe(data.project?.name)}-architecture.mmd`, new Blob([toMermaid(data, style)], { type: 'text/plain' })) },
        { text: 'JSON', onSelect: () => download(`${fileSafe(data.project?.name)}-architecture.json`, new Blob([JSON.stringify(exportJson(), null, 2)], { type: 'application/json' })) },
        { text: 'Text alternative', onSelect: () => download(`${fileSafe(data.project?.name)}-architecture.txt`, new Blob([text], { type: 'text/plain' })) }
      ]
    });
    downloads.querySelector('.tc-overflow-btn').textContent = 'Download ▾';
    downloads.querySelector('.tc-overflow-btn').classList.add('tc-btn-subtle', 'tc-arch-btn');
    const diagramTools = el('div', { class: 'tc-arch-tools', role: 'toolbar', 'aria-label': 'Diagram controls' }, [
      btn('−', 'Zoom out', () => zoomBy(1 / 1.25)),
      zoomLabel,
      btn('+', 'Zoom in', () => zoomBy(1.25)),
      btn('Fit', 'Fit to view', fit),
      btn('Reset', 'Reset to 100%', reset),
      fullBtn
    ]);
    const refreshBtn = btn('Refresh', 'Refresh from IBM Cloud', async () => {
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
    const switcher = ui.tabs({
      items: [{ key: 'diagram', label: 'Diagram' }, { key: 'list', label: 'List' }],
      value: 'diagram',
      variant: 'switcher',
      label: 'Architecture view',
      onChange: (key) => {
        mode = key;
        diagramView.hidden = key !== 'diagram';
        diagramTools.hidden = key !== 'diagram';
        listView.hidden = key !== 'list';
        if (key === 'diagram') requestAnimationFrame(applyView);
      }
    });
    const bar = el('div', { class: 'tc-arch-bar' }, [switcher.element, diagramTools, el('div', { class: 'tc-arch-bar-end' }, [refreshBtn, downloads])]);

    root.replaceChildren(summary, ...(styleNotes()), bar, help, diagramView, listView, ...(h.isAdmin() ? [adminSection()] : []));

    // ----- drawing -----
    function svgFor(sel) {
      return renderSvg(layout, style, { title, description: text.split('\n')[0], selected: sel });
    }
    function paint() {
      world.replaceChildren(parseSvg(svgFor(selected)));
      world.style.width = `${layout.width}px`;
      world.style.height = `${layout.height}px`;
    }
    miniWorld.replaceChildren(parseSvg(svgFor('')));
    paint();
    renderInspect();
    renderList();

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
      view.s = clampZoom(Math.min(cw / layout.width, ch / layout.height, 1.25) * 0.96);
      view.tx = (cw - layout.width * view.s) / 2;
      view.ty = (ch - layout.height * view.s) / 2;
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
    function centerOn(id) {
      const n = layout.nodes.find((x) => x.id === id);
      if (!n) return;
      view.tx = canvas.clientWidth / 2 - (n.x + n.w / 2) * view.s;
      view.ty = canvas.clientHeight / 2 - (n.y + n.h / 2) * view.s;
      applyView();
    }
    function select(id, { center = false } = {}) {
      selected = id;
      paint();
      renderInspect();
      if (center) centerOn(id);
    }
    requestAnimationFrame(fit);

    // Pointer: drag pans (a press that doesn't move is a click on a resource); two fingers pinch.
    const pointers = new Map();
    let moved = false;
    let pinch = null;
    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture?.(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      moved = false;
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
        moved = true;
        return;
      }
      if (Math.abs(cur.x - prev.x) + Math.abs(cur.y - prev.y) > 0) {
        if (!moved && Math.hypot(cur.x - prev.x, cur.y - prev.y) < 3) return;
        moved = true;
        canvas.classList.add('is-panning');
        panBy(cur.x - prev.x, cur.y - prev.y);
      }
    });
    const endPointer = (e) => {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
      canvas.classList.remove('is-panning');
    };
    canvas.addEventListener('pointerup', (e) => {
      if (!moved && pointers.size === 1) {
        const hit = e.target.closest?.('[data-node-id]');
        if (hit) select(hit.getAttribute('data-node-id'));
      }
      endPointer(e);
    });
    canvas.addEventListener('pointercancel', endPointer);
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) zoomAt(view.s * Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
      else panBy(-e.deltaX, -e.deltaY);
    }, { passive: false });
    canvas.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 160 : 40;
      const order = layout.nodes.map((n) => n.id);
      const act = {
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
        ']': () => order.length && select(order[(order.indexOf(selected) + 1) % order.length], { center: true }),
        '[': () => order.length && select(order[(order.indexOf(selected) - 1 + order.length) % order.length], { center: true })
      }[e.key];
      if (!act || e.metaKey || e.ctrlKey || e.altKey) return;
      e.preventDefault();
      act();
    });
    minimap.addEventListener('click', (e) => {
      const r = minimap.getBoundingClientRect();
      const ms = r.width / layout.width;
      view.tx = canvas.clientWidth / 2 - ((e.clientX - r.left) / ms) * view.s;
      view.ty = canvas.clientHeight / 2 - ((e.clientY - r.top) / ms) * view.s;
      applyView();
    });
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => mode === 'diagram' && applyView()).observe(canvas);

    // ----- inspect panel -----
    function renderInspect() {
      const n = data.nodes.find((x) => x.id === selected);
      if (!n) {
        inspect.replaceChildren(...[
          el('h3', { class: 'tc-arch-inspect-title', text: 'Inspect' }),
          el('p', { class: 'tc-muted-sm', text: data.nodes.length ? 'Select a resource in the diagram (or press ] in it) to see its type, region, status and links.' : 'Nothing deployed yet. Deploy a configuration from IBM Cloud Projects and its resources show here.' }),
          data.plumbing?.count ? el('p', { class: 'tc-muted-sm', text: `Access and policies (${data.plumbing.count}): ${data.plumbing.groups.map((g) => `${g.label} (${g.count})`).join(', ')}. Collapsed so the flow stays readable.` }) : null
        ].filter(Boolean));
        return;
      }
      const deps = data.edges.filter((e) => e.from === n.id).map((e) => data.nodes.find((x) => x.id === e.to)).filter(Boolean);
      const users = data.edges.filter((e) => e.to === n.id).map((e) => data.nodes.find((x) => x.id === e.from)).filter(Boolean);
      const row = (k, v) => (v ? [el('dt', { text: k }), el('dd', { text: v })] : []);
      const jump = (list, label) => list.length ? el('div', { class: 'tc-arch-rel' }, [
        el('h4', { class: 'tc-label', text: label }),
        el('ul', { class: 'tc-arch-rel-list' }, list.map((x) => el('li', {}, [el('button', { type: 'button', class: 'tc-btn-subtle tc-arch-btn', text: x.name, 'aria-label': `Inspect ${nodeLabel(x, data.style)}`, onClick: () => select(x.id, { center: true }) })])))
      ]) : null;
      const badges = nodeBadges(n);
      inspect.replaceChildren(...[
        el('h3', { class: 'tc-arch-inspect-title', text: n.name }),
        badges.length ? el('div', { class: 'tc-arch-badges' }, badges.map((b) => el('span', { class: `tc-state-pill tone-${b.kind === 'drift' ? 'yellow' : 'red'}`, text: b.text }))) : null,
        el('dl', { class: 'tc-arch-dl' }, [
          ...row('Product', n.product),
          ...row('Type', n.type),
          ...row('Lane', data.style.names?.[n.lane] || n.lane),
          ...row('Region', n.region),
          ...row('Status', n.status),
          ...row('Instances', n.count > 1 ? String(n.count) : ''),
          ...row('Configuration', n.config),
          ...row('Module', n.module),
          ...row('Drift', n.drift),
          ...row('Incident', n.incident?.title)
        ]),
        el('div', { class: 'tc-btn-group' }, [
          h.createExternalLink(n.consoleUrl, 'Open in IBM Cloud ↗', { className: 'tc-btn-subtle tc-arch-btn' }),
          n.incident?.url ? h.createExternalLink(n.incident.url, 'IBM Cloud status ↗', { className: 'tc-btn-subtle tc-arch-btn' }) : null
        ]),
        jump(deps, 'Depends on'),
        jump(users, 'Used by')
      ].filter(Boolean));
    }

    // ----- list view: the same graph as headed lists, and the text alternative -----
    function renderList() {
      const lanes = [...(style.lanes || []), ...(style.rail || [])].filter((l) => data.nodes.some((n) => n.lane === l));
      const parts = [];
      if (!data.nodes.length) parts.push(ui.emptyState({ title: 'Nothing deployed yet', text: 'Deploy a configuration from IBM Cloud Projects and its resources show here.', compact: true }));
      for (const lane of lanes) {
        parts.push(el('h3', { class: 'tc-arch-list-lane', text: style.names?.[lane] || lane }));
        parts.push(el('ul', { class: 'tc-arch-list-items' }, data.nodes.filter((n) => n.lane === lane).sort((a, b) => String(a.name).localeCompare(String(b.name))).map((n) => {
          const deps = data.edges.filter((e) => e.from === n.id).map((e) => data.nodes.find((x) => x.id === e.to)?.name).filter(Boolean);
          return el('li', {}, [
            el('button', { type: 'button', class: 'tc-arch-list-btn', 'aria-label': `${nodeLabel(n, style)}. Show in diagram`, onClick: () => { switcher.select('diagram'); requestAnimationFrame(() => { select(n.id, { center: true }); canvas.focus(); }); } }, [
              el('strong', { text: n.name }),
              el('span', { class: 'tc-muted-sm', text: ` ${n.product || n.type}${n.region && n.region !== 'global' ? ` · ${n.region}` : ''}` }),
              ...nodeBadges(n).map((b) => el('span', { class: `tc-state-pill tone-${b.kind === 'drift' ? 'yellow' : 'red'}`, text: b.text }))
            ]),
            deps.length ? el('p', { class: 'tc-muted-sm tc-arch-deps', text: `Depends on ${deps.join(', ')}` }) : null
          ]);
        })));
      }
      if (data.plumbing?.count) parts.push(el('h3', { class: 'tc-arch-list-lane', text: `Access and policies (${data.plumbing.count})` }), el('p', { class: 'tc-muted-sm', text: data.plumbing.groups.map((g) => `${g.label} (${g.count})`).join(', ') }));
      parts.push(ui.disclosure({ head: [el('span', { text: 'Text alternative' })], body: [el('pre', { class: 'tc-arch-text', text })] }));
      listView.replaceChildren(...parts);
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

    // ----- Admin: description link, workspaces, snapshots -----
    function adminSection() {
      const a = data.admin || {};
      const dl = a.descriptionLink || {};
      const locked = h.policyLocked('architectureDescriptionLink');
      const writeBtn = el('button', {
        type: 'button',
        class: 'tc-btn-subtle tc-arch-btn',
        text: 'Add link to the IBM Cloud project description',
        disabled: !dl.enabled || Boolean(h.getProject(projectId)?.sample),
        onClick: async () => {
          writeBtn.disabled = true;
          try {
            const r = await h.api(`/api/projects/${encodeURIComponent(projectId)}/architecture/description-link`, { method: 'POST', body: '{}' });
            h.showToast(r.unchanged ? 'The project description already has this link' : 'Link added to the project description');
          } catch (err) {
            h.showToast(err.message || 'Couldn’t update the description');
          } finally {
            writeBtn.disabled = !dl.enabled;
          }
        }
      });
      const body = [
        ui.switchField({
          label: 'Link in project descriptions',
          help: `Admins can add one line, "Live architecture: <link>", to the IBM Cloud project's description. Other text is kept, and each change shows in Activity.`,
          checked: dl.enabled === true,
          disabled: locked,
          badge: h.policyLockBadge('architectureDescriptionLink'),
          onChange: async (on) => {
            dl.enabled = on;
            writeBtn.disabled = !on;
            await h.saveConfigPatch({ architectureDescriptionLink: on }, { key: 'architecture-link', saved: on ? 'Description links on' : 'Description links off' });
          }
        }),
        writeBtn
      ];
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
        : el('p', { class: 'tc-muted-sm', text: 'A snapshot is kept after each deploy Teamspace sees.' }));
      return ui.collapsibleSection({ title: 'Admin', subtitle: 'Description link, workspaces and snapshots', children: body });
    }
  }
}
