// Cards on the page: drawing a result, the Cards section on Home, and the full card behind a micro one. app.js passes
// its helpers in with initCards(). Every value is set as text, so nothing in a card or its data can become markup.
import { saysState } from './cardPhrases.js';
import { CARD_SOURCES, CARD_STATES, pinKey } from './cardTypes.js';

let h = null;
export function initCards(helpers) {
  h = helpers;
}

/** Cards people see: { enabled, cards, pins } from /api/cards, kept for the / menu and the panel. */
export const cardState = { list: null, home: null, homeError: false };

/** A shape of its own per state, so color never carries the meaning alone. */
const svg = (body) => `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">${body}</svg>`;
const STATE_ICONS = {
  good: svg('<circle cx="8" cy="8" r="7" fill="currentColor"/><path d="M4.6 8.3l2.3 2.3 4.5-4.8" fill="none" stroke="var(--tc-card-cut)" stroke-width="1.7"/>'),
  warning: svg('<path d="M8 1l7.4 13.4H.6z" fill="currentColor"/><path d="M8 5.6v4.2M8 11.3v1.5" stroke="var(--tc-card-cut)" stroke-width="1.6"/>'),
  bad: svg('<path d="M5 1h6l4 4v6l-4 4H5l-4-4V5z" fill="currentColor"/><path d="M5.4 5.4l5.2 5.2M10.6 5.4l-5.2 5.2" stroke="var(--tc-card-cut)" stroke-width="1.7"/>'),
  neutral: svg('<rect x="1.5" y="1.5" width="13" height="13" rx="3" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M4.8 8h6.4" stroke="currentColor" stroke-width="1.7"/>'),
  unknown: svg('<circle cx="8" cy="8" r="6.6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="2.6 2"/><path d="M6.2 6.2a1.9 1.9 0 1 1 2.6 1.8c-.6.3-.8.6-.8 1.3M8 11v1.2" fill="none" stroke="currentColor" stroke-width="1.4"/>')
};
/** A result this old (the page couldn't refresh it) no longer says how things are. */
const OLD_MS = 15 * 60_000;

const number = (v, unit = '') => `${Number(v).toLocaleString('en-US')}${unit}`;
const clock = (iso) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const day = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString([], { month: 'short', day: 'numeric', timeZone: 'UTC' });

export const isOld = (result, now = Date.now()) => now - Date.parse(result.asOf) > OLD_MS;
/**
 * What a chip shows now: its state, and its words as [before, number, after] or [words]. A known value is a phrase
 * Workplane made ("3 failed deploys"); anything else names the card and says what's wrong ("Failed deploys: unknown").
 * `word` is the state in words when those don't already tell it.
 */
export function microView(result, now = Date.now()) {
  const old = isOld(result, now);
  const state = old || !CARD_STATES[result.state] ? 'unknown' : result.state;
  const word = old ? 'Out of date' : result.word || 'Unknown';
  const parts = !old && state !== 'unknown' && result.phrase ? result.phrase : [`${result.title}: ${word.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())}`];
  return { state, parts, word: result.phrase && state !== 'unknown' && !saysState(parts.join(''), state, word) ? word : '', asOf: old ? clock(result.asOf) : '' };
}

function cellText(value, col) {
  if (value === null || value === undefined || value === '') return '–';
  if (col.kind === 'time') return new Date(value).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  if (col.kind === 'boolean') return value ? 'Yes' : 'No';
  if (col.kind === 'number') return number(value, col.unit);
  return String(value);
}

/** Where selecting a card leads: the project, Activity, or the card's own rows. */
export function openCard(result) {
  const to = result.opens?.to;
  if (to === 'project' && h.openProject(result.opens.id)) return;
  if (to === 'activity' && h.canSeeActivity()) return h.openActivity();
  openFullCard(result);
}

export function microCard(result, { onSelect = () => openCard(result) } = {}) {
  const { el } = h;
  const v = microView(result);
  const icon = el('span', { class: 'tc-micro-icon' });
  icon.innerHTML = STATE_ICONS[v.state]; // fixed drawings from this file, never card content
  // Its own text is its accessible name. The icon's shape shows the state; it's also heard when the words don't say it.
  const hidden = (text) => el('span', { class: 'tc-sr-only', text });
  const [before, value, after] = v.parts;
  return el('button', { type: 'button', class: `tc-micro is-${v.state}`, onClick: onSelect }, [
    icon,
    el('span', { class: 'tc-micro-text' }, value === undefined ? [before] : [before, el('strong', { text: value }), after].filter((t) => t !== '')),
    v.word ? hidden(`, ${v.word}`) : null,
    v.asOf ? hidden(`, as of ${v.asOf}`) : null
  ]);
}

/** One simple bar or line chart. The figures are also there as a table for screen readers. */
function chart(result) {
  const { el } = h;
  const NS = 'http://www.w3.org/2000/svg';
  const draw = (tag, attrs, textContent = '') => {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    if (textContent) n.textContent = textContent;
    return n;
  };
  const label = (p) => (result.dates ? day(p.label) : p.label.charAt(0).toUpperCase() + p.label.slice(1));
  const points = result.points;
  const max = Math.max(1, ...points.map((p) => p.value));
  const table = el('table', { class: 'tc-sr-only' }, [
    el('caption', { text: result.title }),
    el('thead', {}, [el('tr', {}, [el('th', { scope: 'col', text: result.groupLabel }), el('th', { scope: 'col', text: 'Count' })])]),
    el('tbody', {}, points.map((p) => el('tr', {}, [el('th', { scope: 'row', text: label(p) }), el('td', { text: String(p.value) })])))
  ]);
  if (!result.dates) {
    // Named groups read best as rows: the name, its bar and its figure, at any width.
    return el('div', { class: 'tc-cardchart' }, [table, el('div', { class: 'tc-cardbars', 'aria-hidden': 'true' }, points.flatMap((p) => [
      el('span', { class: 'tc-cardbars-name', text: label(p) }),
      el('span', { class: 'tc-cardbars-track' }, [el('span', { class: 'tc-cardbars-bar', style: `width:${(p.value / max) * 100}%` })]),
      el('span', { class: 'tc-cardbars-value', text: String(p.value) })
    ]))]);
  }
  const W = 320;
  const H = 120;
  const root = draw('svg', { viewBox: `0 0 ${W} ${H + 18}`, 'aria-hidden': 'true', focusable: 'false', class: 'tc-cardchart-svg' });
  const step = W / points.length;
  const y = (v) => H - (v / max) * (H - 14);
  root.append(draw('line', { x1: 0, x2: W, y1: H, y2: H, class: 'tc-cardchart-axis' }));
  if (result.style === 'line') root.append(draw('polyline', { points: points.map((p, i) => `${(i + 0.5) * step},${y(p.value)}`).join(' '), class: 'tc-cardchart-line' }));
  points.forEach((p, i) => {
    if (result.style === 'line') root.append(draw('circle', { cx: (i + 0.5) * step, cy: y(p.value), r: 2.5, class: 'tc-cardchart-dot' }));
    else if (p.value) root.append(draw('rect', { x: i * step + step * 0.15, width: step * 0.7, y: y(p.value), height: H - y(p.value), class: 'tc-cardchart-bar' }));
  });
  root.append(draw('text', { x: 0, y: 10, class: 'tc-cardchart-text' }, String(max)), draw('text', { x: 0, y: H + 14, class: 'tc-cardchart-text' }, day(points[0].label)), draw('text', { x: W, y: H + 14, 'text-anchor': 'end', class: 'tc-cardchart-text' }, day(points[points.length - 1].label)));
  return el('div', { class: 'tc-cardchart' }, [table, root]);
}

/** Nothing to list is only good news when everything could be read. */
const emptyText = (result) => (result.partial ? 'Unknown: some of this couldn’t be read.' : result.empty);

/** What a card shows, without its frame. */
export function cardBody(result) {
  const { el, ui } = h;
  if (result.unavailable) return ui.emptyState({ compact: true, text: result.unavailable });
  if (result.type === 'micro') return microCard(result);
  if (result.type === 'number') {
    const known = result.value !== null && result.value !== undefined;
    return el('p', { class: 'tc-cardnumber' }, [el('strong', { text: known ? number(result.value, result.unit) : 'Unknown' }), result.caption ? el('span', { class: 'tc-muted-sm', text: ` ${result.caption}` }) : null]);
  }
  if (result.type === 'chart') return result.points.length ? chart(result) : ui.emptyState({ compact: true, text: emptyText(result) });
  if (!result.rows.length) return ui.emptyState({ compact: true, text: emptyText(result) });
  const first = (row) => {
    const text = cellText(row.cells[0], result.columns[0]);
    return row.projectId && result.columns[0].key === 'project' ? el('button', { type: 'button', class: 'tc-link-btn', text, onClick: () => h.openProject(row.projectId) }) : text;
  };
  const more = result.total > result.rows.length ? el('p', { class: 'tc-muted-sm', text: `${result.rows.length} of ${result.total}` }) : null;
  if (result.type === 'list') {
    return el('div', {}, [el('ul', { class: 'tc-cardlist' }, result.rows.map((row) => el('li', {}, [
      el('strong', {}, [first(row)]),
      el('span', { class: 'tc-muted-sm', text: row.cells.slice(1).map((c, i) => cellText(c, result.columns[i + 1])).filter((t) => t !== '–').join(' · ') })
    ]))), more]);
  }
  return el('div', {}, [
    el('div', { class: 'tc-cardtable-wrap', role: 'region', 'aria-label': `${result.title}, table`, tabindex: '0' }, [
      el('table', { class: 'tc-cardtable' }, [
        el('thead', {}, [el('tr', {}, result.columns.map((c) => el('th', { scope: 'col', text: c.label })))]),
        el('tbody', {}, result.rows.map((row) => el('tr', {}, row.cells.map((c, i) => (i ? el('td', { text: cellText(c, result.columns[i]) }) : el('th', { scope: 'row' }, [first(row)]))))))
      ])
    ]),
    more
  ]);
}

/**
 * A card in its frame: title, what narrows it, the content, and the caller's actions. A micro card needs no frame, as it
 * carries its own name; in a preview (`still`) it isn't a button either.
 */
export function cardView(result, { actions = [], badge = '', still = false } = {}) {
  const { el } = h;
  if (result.type === 'micro') return el('div', { class: 'tc-micro-row' }, [still ? microStatic(result) : microCard(result), ...actions.filter(Boolean)]);
  const notes = [result.filters, result.partial ? 'Some projects couldn’t be read' : '', isOld(result) ? `Out of date, as of ${clock(result.asOf)}` : ''].filter(Boolean);
  return el('article', { class: `tc-dcard is-${result.type}`, 'aria-label': result.title }, [
    el('div', { class: 'tc-dcard-head' }, [
      el('div', { class: 'tc-dcard-title' }, [el('h3', { text: result.title }), badge ? el('span', { class: 'tc-muted-sm', text: badge }) : null]),
      actions.filter(Boolean).length ? el('div', { class: 'tc-dcard-actions' }, actions) : null
    ]),
    notes.length ? el('p', { class: 'tc-muted-sm tc-dcard-note', text: notes.join(' · ') }) : null,
    cardBody(result)
  ]);
}

/* ---------- Pins ---------- */
const pinOf = (result, filters) => ({ card: result.name, ...(filters?.where && Object.keys(filters.where).length ? { where: filters.where } : {}), ...(filters?.within ? { within: filters.within } : {}) });
export const isPinned = (pin) => (cardState.list?.pins.mine || []).some((p) => pinKey(p) === pinKey(pin));
export const isTeamPinned = (pin) => (cardState.list?.pins.team || []).some((p) => pinKey(p) === pinKey(pin));

export async function setPin(pin, on) {
  const mine = (cardState.list?.pins.mine || []).filter((p) => pinKey(p) !== pinKey(pin));
  const { pins } = await h.api('/api/me/card-pins', { method: 'PUT', body: JSON.stringify({ pins: on ? [...mine, pin] : mine }) });
  if (cardState.list) cardState.list.pins.mine = pins;
  await loadHomeCards();
}
/** Admins: show a card on everyone's Home, or take it off. Goes through Customize's own save, so governance and locks apply. */
export async function setTeamPin(pin, on) {
  const team = (cardState.list?.pins.team || []).filter((p) => pinKey(p) !== pinKey(pin));
  const teamPins = on ? [...team, pin] : team;
  const r = await h.saveConfigPatch({ cards: { ...(h.state.config?.cards || {}), teamPins } }, { key: 'cards', saved: on ? 'On everyone’s Home' : 'Off everyone’s Home' });
  if (!r?.ok) return false;
  if (cardState.list) cardState.list.pins.team = h.state.config?.cards?.teamPins || [];
  await loadHomeCards();
  return true;
}

/** "Pin chip to Home" / "Unpin chip", said by its text and not only by a pressed state. Null when the card has no chip. */
export function pinButton(result, filters = null, { onChange = null } = {}) {
  if (!result.pinnable || !result.name) return null;
  const pin = pinOf(result, filters);
  // Everyone's Home has it already, so a pin of one's own would change nothing.
  if (isTeamPinned(pin) && !isPinned(pin)) return h.el('span', { class: 'tc-muted-sm', text: 'On everyone’s Home' });
  const btn = h.el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs' });
  const draw = () => {
    const on = isPinned(pin);
    btn.textContent = on ? 'Unpin chip' : 'Pin chip to Home';
    btn.setAttribute('aria-label', on ? `Unpin chip: ${result.title}, from Home` : `Pin chip to Home: ${result.title}`);
  };
  btn.addEventListener('click', async () => {
    const on = !isPinned(pin);
    btn.disabled = true;
    try {
      await setPin(pin, on);
      h.showToast(on ? `The ${result.title} chip is on your Home` : `The ${result.title} chip is off your Home`);
      onChange?.();
    } catch (err) {
      h.showError(err);
    }
    btn.disabled = false;
    draw();
  });
  draw();
  return btn;
}

/* ---------- The full card ---------- */
export function openFullCard(result, filters = null) {
  const { el, ui } = h;
  h.openDrawer('card', result.title, `From ${CARD_SOURCES[result.source].label}`, 460, async (body) => {
    const wrap = el('div', { class: 'tc-cards-panel', 'aria-busy': 'true' }, [ui.skeletonTable({ rows: 4, cols: 3 })]);
    body.append(wrap);
    const load = async () => {
      try {
        const data = result.draft ? (await h.api('/api/cards/preview', { method: 'POST', body: JSON.stringify({ card: result.draft, full: true }) })).result : await fetchCard(result.name, filters || result.asked, { full: true });
        wrap.replaceChildren(...[
          result.type === 'micro' ? el('div', { class: 'tc-micro-row' }, [microStatic(result)]) : null,
          // A number or chart: the card itself, then the rows behind it.
          data.view ? cardView(data.view) : null,
          cardView(data.view ? { ...data, title: 'What’s behind it' } : data, { badge: result.draft ? 'Only you' : '', actions: result.draft ? [] : [pinButton(data, filters || result.asked)] }),
          el('p', { class: 'tc-muted-sm', text: `Read at ${clock(data.asOf)}.` })
        ].filter(Boolean));
      } catch (err) {
        wrap.replaceChildren(ui.errorState({ compact: true, title: 'Couldn’t load this card', text: err.message, onRetry: load }));
      }
      wrap.removeAttribute('aria-busy');
    };
    await load();
  });
}
/** The micro card at the top of its own full view: the same look, but not a button. */
function microStatic(result) {
  const btn = microCard(result);
  const span = h.el('span', { class: btn.className });
  span.append(...btn.childNodes);
  return span;
}

export async function fetchCard(name, filters = null, { full = false } = {}) {
  const q = new URLSearchParams();
  if (filters && Object.keys(filters).length) q.set('filters', JSON.stringify(filters));
  if (full) q.set('full', '1');
  const { result } = await h.api(`/api/cards/${encodeURIComponent(name)}/data${q.size ? `?${q}` : ''}`);
  return { ...result, asked: filters };
}

/* ---------- Home ---------- */
export async function loadCardList() {
  cardState.list = await h.api('/api/cards').catch(() => cardState.list);
  return cardState.list;
}

// Cards read projects from IBM Cloud, so an open Home refreshes them every five minutes, not on the minute poll. A hidden
// page doesn't ask at all, so Workplane can still scale to zero.
const REFRESH_MS = 5 * 60_000;
let refresher = null;

export async function loadHomeCards() {
  refresher ||= setInterval(() => { if (!document.hidden) loadHomeCards(); }, REFRESH_MS);
  try {
    cardState.home = await h.api('/api/cards/home');
    cardState.homeError = false;
  } catch {
    cardState.homeError = true; // what's shown stays, and says when it's old
  }
  renderHomeCards();
}

/** Home's cards: chips only, in one row that wraps. Selecting one opens the full card. With no chips there's no row and
 * no heading: cards are still in Ask, and Choose cards is in its / menu. */
export function renderHomeCards() {
  const host = document.getElementById('tc-cards');
  const section = host?.closest('[data-home-section]');
  if (!host) return;
  const { el, ui } = h;
  const home = cardState.home;
  const config = h.state.config || {};
  const expected = config.cards?.enabled !== false && (config.cards?.teamPins?.length > 0 || config.userHasChips === true);
  section.hidden = home ? !home.enabled || !home.cards.length : !expected;
  if (section.hidden) return host.replaceChildren();
  if (!home) {
    host.replaceChildren(cardState.homeError ? ui.errorState({ compact: true, title: 'Couldn’t load your cards', text: 'The rest of Home is fine.', onRetry: loadHomeCards }) : ui.skeletonChips({ count: 3, height: 44 }));
    return;
  }
  const focused = host.contains(document.activeElement) ? document.activeElement.getAttribute('data-card-focus') : null;
  host.replaceChildren(el('ul', { class: 'tc-micro-row' }, home.cards.map((c) => {
    const result = { ...c.result, asked: { where: c.pin.where, within: c.pin.within }, ...(c.card ? { draft: c.card } : {}) };
    const btn = microCard(result, { onSelect: () => openFullCard(result) });
    btn.setAttribute('data-card-focus', c.card ? `own-${c.own}` : pinKey(c.pin));
    return el('li', {}, [btn]);
  })));
  if (focused) [...host.querySelectorAll('[data-card-focus]')].find((n) => n.getAttribute('data-card-focus') === focused)?.focus();
}

/* ---------- Ask ---------- */
/** Cards in a chat: every type as it is, with what saves it. `onEdit(card, name)` opens the form on the one shown. */
export function chatCards(results, { onEdit = null } = {}) {
  const { el } = h;
  return el('div', { class: 'tc-chat-cards' }, results.map((r) => (r.card ? answerCard(r, onEdit) : cardView(r, { actions: [pinButton(r, r.asked)] }))));
}

/** A card that answers a question: the card, how its chip reads, and one press to keep it. */
function answerCard(r, onEdit) {
  const { el } = h;
  const acts = el('div', { class: 'tc-cards-acts' });
  const chipText = r.chip?.phrase ? r.chip.phrase.join('') : '';
  const draw = (said = '') => {
    const name = r.name && !r.filters ? r.name : '';
    const canTeam = h.isAdmin() && !h.repoReadOnly() && !h.policyLocked('cards.teamPins') && r.on !== 'team' && !r.pending;
    const add = (where, text, cls) => el('button', { type: 'button', class: `${cls} tc-btn-xs`, text, onClick: (e) => keep(r, where, e.currentTarget, draw) });
    acts.replaceChildren(...[
      r.on === 'team' || r.on === 'mine' || said ? el('span', { class: 'tc-muted-sm', role: said ? 'status' : null, text: said || (r.on === 'team' ? 'On everyone’s Home' : 'On your Home') }) : null,
      r.on ? null : add('mine', 'Add to my Home', 'tc-pill-cta'),
      canTeam ? add('team', 'Add to everyone’s Home', 'tc-btn-subtle') : null,
      r.on || r.pending || !onEdit ? null : el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs', text: 'Edit the words', onClick: () => onEdit(r.card, name) })
    ].filter(Boolean));
  };
  draw();
  return el('div', { class: 'tc-chat-answer' }, [cardView(r), chipText && !r.on ? el('p', { class: 'tc-muted-sm tc-chat-chipline', text: `As a chip: ${chipText}` }) : null, acts]);
}

/** What a team pin did, in words: an Admin may have hidden the whole row (Customize → Home). */
export const onTeamHome = () => (h.state.config?.homeLayout?.hidden?.includes('cards') ? 'Saved for everyone’s Home, but Cards is hidden there. Show it in Customize.' : 'On everyone’s Home');

/** Put the card shown on Home. The server finds a saved card that counts the same, or saves this one. */
async function keep(r, where, btn, draw) {
  btn.disabled = true;
  let said = '';
  try {
    const body = { for: where === 'team' ? 'team' : 'me', ...(r.name ? { name: r.name, filters: r.asked || {} } : { card: r.draft }) };
    const saved = await h.api('/api/cards/keep', { method: 'POST', body: JSON.stringify(body) });
    if (saved.pendingReview) {
      await h.afterRepoEdit(saved);
      r.pending = saved.pendingReview.number;
      said = `In pull request #${r.pending}. It’s on everyone’s Home once that’s merged.`;
      h.showToast(said);
    } else {
      r.on = saved.on;
      await afterTeamSave();
      const text = saved.on === 'team' ? onTeamHome() : 'On your Home';
      h.showToast(text, saved.already ? {} : { action: { label: 'Undo', onClick: () => undo(r, saved, draw) } });
    }
  } catch (err) {
    h.showError(err);
  }
  btn.disabled = false;
  draw(said);
}
async function undo(r, saved, draw) {
  try {
    if (saved.on === 'team') {
      if (!(await setTeamPin(saved.pin, false))) return;
    } else if (saved.pin) await setPin(saved.pin, false);
    else {
      const own = (cardState.list?.own || []).filter((_, i) => i !== saved.own);
      await h.api('/api/me/cards', { method: 'PUT', body: JSON.stringify({ cards: own }) });
      await loadCardList();
      await loadHomeCards();
    }
    r.on = '';
    if (saved.on !== 'team') h.showToast('Off your Home');
  } catch (err) {
    h.showError(err);
  }
  draw();
}

/** The team's pins changed on the server: the page's own copies follow, then Home. */
export async function afterTeamSave() {
  await loadCardList();
  const team = cardState.list?.pins.team;
  if (team && h.state.config) h.state.config = { ...h.state.config, cards: { ...(h.state.config.cards || {}), teamPins: team } };
  await loadHomeCards();
}

/**
 * The / menu's cards for what's typed: cards this person can use, then Choose cards. Admins get that one with cards
 * turned off too, as it's where they turn them back on.
 */
export function cardMenuItems(query, onPick, onChoose) {
  const list = cardState.list;
  const on = list?.enabled === true;
  const items = (on ? list.cards : []).filter((c) => c.enabled && (c.name.includes(query) || c.card.title.toLowerCase().includes(query)))
    .map((c) => ({ text: c.card.title, tag: 'card', secondary: `${CARD_SOURCES[c.card.source].label}. No tokens used`, run: () => onPick(c.name) }));
  if ((on || h.isAdmin()) && 'choose-cards'.includes(query)) items.push({ text: 'Choose cards', tag: '/choose-cards', secondary: 'Pin chips to Home, or add a card', run: onChoose });
  return items;
}
