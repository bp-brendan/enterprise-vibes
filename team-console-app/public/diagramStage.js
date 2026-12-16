// The diagram stage every viewer shares (project architecture, a template's "What you'll get" and the publisher's own
// picture): a canvas that pans and zooms by drag, scroll, pinch and keyboard, with a navigator (zoom, Fit, 1:1 and a
// minimap) at its bottom right. It knows nothing about what's drawn: the caller fills `world` and `miniWorld` and says
// how big the picture is.

const MIN_ZOOM = 0.2;
const MAX_ZOOM = 3;

/**
 * `size`: { width, height } of the picture, changeable later with resize(). `fitMin`: Fit never goes under this zoom (a
 * larger picture starts at its top left and pans); `minZoom` for the zoom buttons. `panel()`: a details panel that may
 * cover the canvas (a sheet on phones). `hitId(target)`: what is under a press; `onTap(id)`: a press that didn't move.
 * `onKey(event)`: returns a function to run for a key the caller handles, else null for the stage's own keys.
 */
export function createStage({ el, label, describedBy = '', size, fitMin = 0, fitMax = 1.25, minZoom = MIN_ZOOM, panel = () => null, hitId = () => '', onTap = () => {}, onKey = () => null }) {
  let box = { ...size };
  const view = { s: 1, tx: 0, ty: 0 };
  const world = el('div', { class: 'tc-arch-world' });
  const canvas = el('div', { class: 'tc-arch-canvas', tabindex: '0', role: 'group', 'aria-roledescription': 'diagram', 'aria-label': label, ...(describedBy ? { 'aria-describedby': describedBy } : {}) }, [world]);
  const miniWorld = el('div', { class: 'tc-arch-mini-world' });
  const miniView = el('div', { class: 'tc-arch-mini-view' });
  const minimap = el('div', { class: 'tc-arch-minimap', 'aria-hidden': 'true', title: 'Minimap: click to move there' }, [miniWorld, miniView]);
  const zoomLabel = el('span', { class: 'tc-arch-zoom', 'aria-live': 'off', text: '100%' });
  const tool = (text, aria, onClick) => el('button', { type: 'button', class: 'tc-btn-subtle tc-arch-btn tc-arch-icon-btn', text, 'aria-label': aria, title: aria, onClick });
  // The navigator: zoom controls along its top edge, the minimap under them.
  const navTools = el('div', { class: 'tc-arch-nav-tools', role: 'toolbar', 'aria-label': 'Zoom' }, [
    tool('−', 'Zoom out', () => zoomBy(1 / 1.25)), zoomLabel, tool('+', 'Zoom in', () => zoomBy(1.25)), tool('Fit', 'Fit to view', () => fit()), tool('1:1', 'Reset to 100%', () => reset())
  ]);
  const node = el('div', { class: 'tc-arch-stage' }, [canvas, el('div', { class: 'tc-arch-nav' }, [navTools, minimap])]);

  function applyView() {
    world.style.transform = `translate(${view.tx}px, ${view.ty}px) scale(${view.s})`;
    zoomLabel.textContent = `${Math.round(view.s * 100)}%`;
    const ms = (minimap.clientWidth || 180) / box.width;
    miniWorld.style.transform = `scale(${ms})`;
    minimap.style.height = `${Math.round(box.height * ms)}px`;
    Object.assign(miniView.style, {
      left: `${Math.max(0, -view.tx / view.s) * ms}px`,
      top: `${Math.max(0, -view.ty / view.s) * ms}px`,
      width: `${Math.min(box.width, canvas.clientWidth / view.s) * ms}px`,
      height: `${Math.min(box.height, canvas.clientHeight / view.s) * ms}px`
    });
  }
  function zoomAt(s, cx, cy) {
    const next = Math.min(MAX_ZOOM, Math.max(Math.min(minZoom, view.s), s));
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
    const want = Math.min(cw / box.width, ch / box.height, fitMax) * 0.96;
    const whole = want >= fitMin;
    view.s = Math.min(MAX_ZOOM, Math.max(fitMin, want));
    view.tx = whole ? (cw - box.width * view.s) / 2 : 16;
    view.ty = whole ? (ch - box.height * view.s) / 2 : 16;
    applyView();
  }
  function reset() {
    Object.assign(view, { s: 1, tx: 0, ty: 0 });
    applyView();
  }
  function panBy(dx, dy) {
    view.tx += dx;
    view.ty += dy;
    applyView();
  }
  function resize(next) {
    box = { ...next };
    applyView();
  }
  /**
   * The height of the canvas, from its top, that the details panel leaves clear. On phones the panel is a sheet over
   * the bottom of the drawer: when less than `need` px stays clear, the drawer scrolls the canvas up to make room.
   */
  function clearHeight(need) {
    const clear = () => {
      const c = canvas.getBoundingClientRect();
      const i = panel()?.getBoundingClientRect();
      const below = i?.height && i.top < c.bottom && i.bottom > c.top && i.left < c.right && i.right > c.left;
      return Math.min(canvas.clientHeight, below ? i.top - c.top : canvas.clientHeight);
    };
    const scroller = document.getElementById('tc-drawer-body');
    if (clear() < need && scroller) scroller.scrollTop += canvas.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 8;
    const now = clear();
    return now >= need ? now : canvas.clientHeight;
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
  /** Pan so a box of the picture ({ x, y, w, h }) is in view, clear of the details panel. */
  function show(n) {
    scrollToPan();
    if (!n) return;
    const cw = canvas.clientWidth;
    const ch = clearHeight(n.h * view.s + 32);
    const [l, t, r, b] = [n.x * view.s + view.tx, n.y * view.s + view.ty, (n.x + n.w) * view.s + view.tx, (n.y + n.h) * view.s + view.ty];
    if (l >= 0 && t >= 0 && r <= cw && b <= ch) return;
    view.tx = cw / 2 - (n.x + n.w / 2) * view.s;
    view.ty = ch / 2 - (n.y + n.h / 2) * view.s;
    applyView();
  }

  // Pointer: drag pans; a press that moves under 4px is a click (the target is kept from pointerdown, because
  // pointer capture retargets the later events to the canvas). Two fingers pinch.
  const pointers = new Map();
  let press = null;
  let pinch = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
    // A link or button on the canvas (a message with Try again) keeps its own click: capturing the pointer would take it.
    if (e.target.closest?.('a, button, select, input, summary')) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    press = pointers.size === 1 ? { id: hitId(e.target), x: e.clientX, y: e.clientY, moved: false } : null;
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
    if (p && !p.moved && pointers.size === 0) onTap(p.id);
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
  canvas.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const step = e.shiftKey ? 160 : 40;
    const act = onKey(e) || {
      ArrowLeft: () => panBy(step, 0),
      ArrowRight: () => panBy(-step, 0),
      ArrowUp: () => panBy(0, step),
      ArrowDown: () => panBy(0, -step),
      '+': () => zoomBy(1.25),
      '=': () => zoomBy(1.25),
      '-': () => zoomBy(1 / 1.25),
      _: () => zoomBy(1 / 1.25),
      0: fit,
      1: reset
    }[e.key];
    if (!act) return;
    e.preventDefault();
    e.stopPropagation();
    act();
  });
  minimap.addEventListener('click', (e) => {
    const r = minimap.getBoundingClientRect();
    const ms = r.width / box.width;
    view.tx = canvas.clientWidth / 2 - ((e.clientX - r.left) / ms) * view.s;
    view.ty = canvas.clientHeight / 2 - ((e.clientY - r.top) / ms) * view.s;
    applyView();
  });
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => applyView()).observe(canvas);

  return {
    node,
    canvas,
    world,
    miniWorld,
    view,
    fit,
    resize,
    show,
    setBackground: (color) => { canvas.style.background = color; minimap.style.background = color; }
  };
}
