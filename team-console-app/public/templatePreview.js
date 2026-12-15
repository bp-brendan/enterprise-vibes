// A template's preview in Start a project, before anyone deploys: the publisher's own diagram ("From the publisher")
// and the published cost estimate drawn in Workplane's style ("What you'll get"), each opening the full viewer and
// coming back to the panel as it was. It loads when it's opened, and the drawer keeps the answers it already has.
import { diagramPicker, estimatePicture, estimateSummary, openEstimate, openPublisherDiagram, publisherImage, watchAppearance } from './architecture.js';

const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();

/**
 * What a preview is about: { key, flavor, label, variations, starts, others }. On the start form (`form`) that's the
 * variation the form submits, whatever was looked at on the tile, so it has its own remembered view and no picker. On a
 * tile, `variations` can be switched between, and `starts` is the one a team tile's button starts.
 */
export function previewTarget(item, { form = false, fromPublic = false, start = '' } = {}) {
  const held = (item.privateVersions || []).map((v) => ({ name: v.flavor || v.label, label: v.label || v.flavor }));
  // The same choice the server makes for a start (POST /api/projects).
  const mine = held.find((v) => same(v.name, item.flavor) || same(v.label, item.flavor)) || held[0] || { name: item.flavor || '', label: item.flavor || '' };
  if (form) return { key: `form|${item.id}|${mine.name}`, flavor: mine.name, label: mine.label, variations: [], starts: '', others: held.filter((v) => v !== mine).map((v) => v.label) };
  const variations = fromPublic ? item.variationInfo || [] : item.variation ? [] : held;
  return { key: `${fromPublic ? 'public' : 'team'}|${item.id}`, flavor: (fromPublic ? start : mine.name) || '', label: mine.label, variations, starts: !fromPublic && variations.length > 1 ? mine.label : '', others: [] };
}

/** The cache key of an answer: the template, the variation and the exact versions it has now, so an update asks again. */
export function previewKey(item, { fromPublic = false, flavor = '' } = {}) {
  return JSON.stringify([fromPublic ? 'public' : 'team', item.id, flavor || '', item.version || '', item.versionLocator || '', ...(item.privateVersions || []).map((v) => v.locator)]);
}

/**
 * `item`: the catalog tile. `variations`: [{ name, label }] the person may switch between (none or one: no picker).
 * `view`: what's shown, kept by the caller so a redraw keeps it: { flavor, tab, index }. `cache`: a Map for the answers.
 * `starts`: on a team tile with several variations, the label of the one its button starts.
 * `fromPublic`: the tile is from the IBM Cloud catalog or Community tab, not the team catalog. `stack(open)`: opens a
 * viewer over this panel and puts the panel back afterwards.
 */
export function templatePreview({ el, ui, api, createExternalLink }, { item, variations = [], view, cache, fromPublic = false, starts = '', stack }) {
  // Looking isn't editing: choices in here never mark the form around it as changed.
  const box = el('div', { class: 'tc-da-preview', 'data-no-dirty': '' });
  // A template lists a variation once per label it has had over its versions: one choice each, labelled as its newest
  // version labels it once that's known (view.labels).
  const choices = variations.filter((v, i) => variations.findIndex((x) => x.name === v.name) === i);
  view.labels ||= {};
  const name = item.templateLabel || item.label;

  async function load() {
    const key = previewKey(item, { fromPublic, flavor: view.flavor });
    if (!cache.has(key)) {
      box.setAttribute('aria-busy', 'true');
      box.replaceChildren(...[picker(), el('span', { class: 'tc-skel tc-skel-diagram', 'aria-hidden': 'true' })].filter(Boolean));
      const qs = new URLSearchParams({ id: item.id, ...(view.flavor ? { flavor: view.flavor } : {}), ...(fromPublic ? { from: 'public' } : {}) });
      try {
        cache.set(key, await api(`/api/catalog/architecture-preview?${qs}`));
      } catch (err) {
        box.removeAttribute('aria-busy');
        box.replaceChildren(ui.errorState({ compact: true, title: 'Can’t load this preview right now', text: err.message || 'Try again in a moment.', onRetry: load }));
        return;
      }
      box.removeAttribute('aria-busy');
      // Another variation was picked while this one loaded: that load draws.
      if (key !== previewKey(item, { fromPublic, flavor: view.flavor })) return;
    }
    draw(cache.get(key));
  }

  /** Which variation the preview is for (the version and its estimate are that variation's). */
  function picker() {
    if (choices.length < 2) return null;
    const select = el('select', { class: 'tc-select' }, choices.map((v) => el('option', { value: v.name, text: view.labels[v.name] || v.label || v.name, ...(v.name === view.flavor ? { selected: true } : {}) })));
    select.addEventListener('change', () => {
      Object.assign(view, { flavor: select.value, index: 0 });
      load().then(() => box.querySelector('.tc-pub-pick select')?.focus());
    });
    return el('label', { class: 'tc-pub-pick' }, [el('span', { class: 'tc-label', text: 'Variation' }), select]);
  }

  function draw(data) {
    const diagrams = (data.architecture?.diagrams || []).filter((d) => /^https:\/\//i.test(d.url));
    const { estimate, style } = data;
    if (view.flavor && data.architecture?.flavor) view.labels[view.flavor] = data.architecture.flavor;
    const tabs = [diagrams.length ? ['publisher', 'Publisher’s diagram'] : null, estimate ? ['estimate', 'What you’ll get'] : null].filter(Boolean);
    const tab = tabs.some(([k]) => k === view.tab) ? view.tab : tabs[0]?.[0] || '';
    const version = data.architecture?.version ? `${data.architecture.flavor ? `${data.architecture.flavor} · ` : ''}version ${data.architecture.version}` : '';
    const switcher = tabs.length > 1 ? el('div', { class: 'tc-content-switcher', role: 'group', 'aria-label': `${name} preview` }, tabs.map(([k, t]) => el('button', {
      type: 'button', class: `tc-switch${k === tab ? ' is-active' : ''}`, 'aria-pressed': String(k === tab), 'data-preview-tab': k, text: t,
      onClick: () => {
        if (k === tab) return;
        view.tab = k;
        draw(data);
        box.querySelector(`[data-preview-tab="${k}"]`)?.focus();
      }
    }))) : null;
    const content = tab === 'publisher' ? publisher(diagrams, version) : tab === 'estimate' ? whatYouGet(estimate, style, version) : [el('p', { class: 'tc-muted-sm', text: 'The publisher gives no architecture diagram or cost estimate for this one.' })];
    box.replaceChildren(...[picker(), switcher, ...content].filter(Boolean));
  }

  const openButton = (label, picture, onOpen) => el('button', { type: 'button', class: 'tc-arch-preview-btn', 'data-return-focus': `preview:${item.id}`, 'aria-label': label, title: label, onClick: (e) => onOpen(e.currentTarget) }, [picture]);

  function publisher(diagrams, version) {
    const at = Math.min(view.index || 0, diagrams.length - 1);
    const d = diagrams[at];
    const open = (btn) => stack((returnTo) => openPublisherDiagram({ diagrams, index: at, name, subtitle: version, returnTo, from: btn.getBoundingClientRect(), onPick: (i) => { view.index = i; } }), { onReturn: () => { if ((view.index || 0) !== at) load(); } });
    const img = publisherImage(d, name, { loading: 'lazy', alt: '' });
    const btn = openButton(`Open the publisher’s diagram${d.caption ? `: ${d.caption}` : ''}`, img, open);
    btn.classList.add('tc-pub-thumb');
    const failed = el('div', { class: 'tc-pub-failed', hidden: true }, [
      el('p', { class: 'tc-muted-sm', text: 'The publisher’s diagram didn’t load. It may have moved, or your network may block that site.' }),
      createExternalLink(d.url, 'Open original ↗', { className: 'tc-btn-subtle tc-btn-sm' })
    ]);
    img.addEventListener('error', () => { btn.hidden = true; failed.hidden = false; });
    return [
      diagrams.length > 1 ? diagramPicker(diagrams, at, (i) => { view.index = i; load(); }) : null,
      btn,
      failed,
      el('div', { class: 'tc-pub-head' }, [el('span', { class: 'tc-tag tc-tag-quiet', text: 'From the publisher' }), el('strong', { class: 'tc-pub-caption', text: d.caption || `${name} architecture` })]),
      d.description ? el('p', { class: 'tc-muted-sm tc-pub-desc', text: d.description }) : null,
      version ? el('p', { class: 'tc-muted-sm', text: `For ${version}.${startsNote()}` }) : null
    ];
  }

  /** On a tile with several variations: which one its button starts, when that isn't the one being looked at. */
  function startsNote() {
    const shown = choices.find((v) => v.name === view.flavor);
    return starts && ![view.flavor, shown?.label, view.labels[view.flavor]].some((l) => same(l, starts)) ? ` The button on this tile starts ${starts}.` : '';
  }

  function whatYouGet(estimate, style, version) {
    const open = (b) => stack((returnTo) => openEstimate({ estimate, style, name, subtitle: version, returnTo, from: b.getBoundingClientRect() }), { onReturn: follow });
    const btn = openButton('Open what you’ll get: services and their estimated cost', estimatePicture(estimate, style, name), open);
    const paint = () => btn.replaceChildren(estimatePicture(estimate, style, name));
    let stop = watchAppearance(btn, paint);
    // The page may have turned light or dark while the viewer covered this panel: draw again on the way back.
    function follow() {
      stop();
      paint();
      stop = watchAppearance(btn, paint);
    }
    return [estimateSummary(estimate), btn, version ? el('p', { class: 'tc-muted-sm', text: `For ${version}. Select the diagram to see each service’s cost parts.${startsNote()}` }) : null];
  }

  load();
  return box;
}
