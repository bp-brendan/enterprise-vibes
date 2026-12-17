import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { installDom } from './dom-shim.js';

const doc = installDom();
const ui = await import('../public/components.js');
const { cardMenuItems, cardState, cardView, chatCards, initCards, microCard, renderHomeCards } = await import('../public/cards.js');
const { fromCard, toCard } = await import('../public/cardsPanel.js');
const { chipOf, isCardName, pinsWithoutChip } = await import('../public/cardTypes.js');
const { runCard } = await import('../src/cards/run.js');
const { buildDefaultConfig } = await import('../src/defaults.js');
const { STARTER_CARDS } = await import('../src/cards/starters.js');
const { cardErrors, cardFileText } = await import('../src/repo/schemas.js');
const { modelFromFiles } = await import('../src/repo/export.js');
const { fakeGithub, fakeIamService, loadRepoFixture, PROD_ENV, repoEnv, startServer } = await import('./helpers.js');

const ADMIN = 'admin@corp.example';
const ME = 'user@corp.example';
const CHART = 'projects-by-status'; // the starter with no single value
const PROJECTS = [
  { id: 'p1', name: 'web', region: 'eu-de', statusTone: 'yellow', statusLabel: 'Needs attention', outputs: [] },
  { id: 'p2', name: 'api', region: 'us-south', statusTone: 'yellow', statusLabel: 'Drift', outputs: [] },
  { id: 'p3', name: 'old', region: 'us-south', statusTone: 'green', statusLabel: 'Deployed', outputs: [] }
];

async function withServer(fn, { projects = PROJECTS, env = {} } = {}) {
  const projectsService = { listProjects: async () => structuredClone(projects), listSuggestions: async () => ({ enabled: false, suggestions: [] }) };
  const srv = await startServer({ ...PROD_ENV, ...env }, { iamService: fakeIamService(), projectsService });
  const call = async (email, path, method = 'GET', body) => {
    const r = await fetch(`${srv.baseUrl}${path}`, { method, headers: { Cookie: srv.cookieFor(email, email === ADMIN ? 'admin' : 'user'), 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, data: await r.json() };
  };
  try { await fn({ srv, call }); } finally { await srv.close(); }
}

test('a chip comes from a card’s own data: its measure or its rows, with its state rules; without rules there is none', () => {
  const rows = [{ status: 'attention', project: 'web' }, { status: 'attention', project: 'api' }, { status: 'healthy', project: 'old' }];
  const of = (card, data = { rows }) => { const r = runCard(chipOf(card), data); return [r.type, r.title, r.value, r.state, r.word]; };
  assert.deepEqual(of(STARTER_CARDS['needs-attention']), ['micro', 'Needs attention', 2, 'warning', 'Needs a look'], 'a list counts its rows, not only those it shows');
  assert.deepEqual(of({ ...STARTER_CARDS['needs-attention'], limit: 1 })[2], 2);
  const left = { title: 'Team tokens left', type: 'number', source: 'allowance', where: { whose: 'team' }, measure: 'percentLeft', states: [{ when: { lt: 10 }, state: 'bad' }], otherwise: { state: 'good' } };
  assert.deepEqual(cardErrors(left), []);
  assert.deepEqual(of(left, { rows: [{ whose: 'team', percentLeft: 4 }] }), ['micro', 'Team tokens left', 4, 'bad', 'Needs attention']);
  assert.equal(chipOf(STARTER_CARDS['failed-deploys']), STARTER_CARDS['failed-deploys'], 'a micro card is its own chip');
  assert.equal(chipOf(STARTER_CARDS[CHART]), null);
  // What can't be read is Unknown here too, and only what's bad stays.
  assert.deepEqual(of(STARTER_CARDS['needs-attention'], { rows: [], unavailable: 'No.' }).slice(2), [null, 'unknown', 'Unknown']);
  assert.equal(of(STARTER_CARDS['needs-attention'], { rows: [], partial: true })[3], 'unknown');
  assert.deepEqual(pinsWithoutChip([{ card: CHART }, { card: 'gone' }, { card: 'constructor' }], { [CHART]: { card: STARTER_CARDS[CHART] } }), [{ index: 0, card: CHART }]);
  assert.equal(isCardName('constructor'), false);
});

test('the server refuses a pin without a chip, personal or team, and Home only ever sends chips', async () => {
  await withServer(async ({ srv, call }) => {
    const mine = await call(ME, '/api/me/card-pins', 'PUT', { pins: [{ card: CHART }] });
    assert.deepEqual([mine.status, /Projects by status has no chip/.test(mine.data.error)], [400, true]);
    const team = await call(ADMIN, '/api/config', 'PUT', { cards: { teamPins: [{ card: CHART }] } });
    assert.deepEqual([team.status, /has no chip/.test(team.data.error)], [400, true]);
    assert.equal((await call(ME, '/api/me/cards', 'PUT', { cards: [{ title: 'Mine', type: 'number', source: 'projects' }] })).status, 400);

    await call(ADMIN, '/api/config', 'PUT', { cards: { teamPins: [{ card: 'needs-attention' }] } });
    await call(ME, '/api/me/card-pins', 'PUT', { pins: [{ card: 'needs-attention', where: { region: 'eu-de' } }] });
    // Written straight to storage, as an old pin would be: Home still leaves it out.
    await srv.store.updateUserPrefs(ME, { cardPins: [{ card: 'needs-attention', where: { region: 'eu-de' } }, { card: CHART }] });
    const home = (await call(ME, '/api/cards/home')).data.cards;
    assert.deepEqual(home.map((c) => [c.result.type, c.result.value, c.result.state]), [['micro', 2, 'warning'], ['micro', 1, 'warning']]);

    const list = (await call(ME, '/api/cards')).data.cards;
    assert.deepEqual(list.filter((c) => !c.pinnable).map((c) => c.name), [CHART]);
    const full = (await call(ME, `/api/cards/${CHART}/data?full=1`)).data.result;
    assert.deepEqual([full.pinnable, full.view.type, full.type], [false, 'chart', 'table'], 'the full card has the chart and its rows');
    const preview = (await call(ME, '/api/cards/preview', 'POST', { card: STARTER_CARDS['needs-attention'] })).data;
    assert.deepEqual([preview.result.type, preview.chip.type], ['list', 'micro']);
    assert.equal((await call(ME, '/api/cards/preview', 'POST', { card: STARTER_CARDS[CHART] })).data.chip, null);
  });
});

test('a card on everyone’s Home can’t lose its chip', async () => {
  await withServer(async ({ call }) => {
    const card = { title: 'In Frankfurt', type: 'list', source: 'projects', where: { region: 'eu-de' }, fields: ['project'] };
    const ruled = { ...card, otherwise: { state: 'neutral' } };
    assert.equal((await call(ADMIN, '/api/cards/fra', 'PUT', { card: ruled })).status, 200);
    assert.equal((await call(ADMIN, '/api/config', 'PUT', { cards: { teamPins: [{ card: 'fra' }] } })).status, 200);
    const lost = await call(ADMIN, '/api/cards/fra', 'PUT', { card, replace: true });
    assert.deepEqual([lost.status, /on everyone’s Home as a chip/.test(lost.data.error)], [400, true]);
    await call(ADMIN, '/api/config', 'PUT', { cards: { teamPins: [] } });
    assert.equal((await call(ADMIN, '/api/cards/fra', 'PUT', { card, replace: true })).status, 200);
  });
});

test('repo import: a team pin to a card without a chip is an error in console.json, and nothing is applied', async () => {
  const fixture = await loadRepoFixture('valid');
  const key = 'workplane/console.json';
  const pinned = (card) => ({ ...fixture, [key]: JSON.stringify({ ...JSON.parse(fixture[key]), cards: { teamPins: [{ card: 'failed-deploys' }, { card }] } }) });
  const github = fakeGithub({ files: pinned(CHART) });
  const srv = await startServer(repoEnv(), { iamService: fakeIamService(), githubFetch: github.fetch, repoSyncDelayMs: 0 });
  try {
    assert.equal((await srv.repoSync.importNow()).ok, false);
    assert.deepEqual((await srv.store.getConfig()).cards.teamPins, []);
  } finally {
    await srv.close();
  }
  const files = (card, extra = {}) => new Map(Object.entries({ ...pinned(card), ...extra }).map(([p, c]) => [p.replace(/^workplane\//, ''), c]));
  assert.deepEqual(modelFromFiles(files(CHART)).errors.map((e) => [e.file, e.path]), [['console.json', '/cards/teamPins/1']]);
  // A team file of the same name that does have a chip makes the pin fine.
  const ruled = cardFileText({ ...STARTER_CARDS[CHART], otherwise: { state: 'neutral' } });
  assert.deepEqual(modelFromFiles(files(CHART, { [`workplane/cards/${CHART}.json`]: ruled })).errors, []);
});

test('fleet policy: a pin without a chip is left off Home and named in Activity; the rest applies', async () => {
  for (const locked of [[], ['cards.teamPins']]) {
    const FLEET_POLICY = JSON.stringify({ defaults: { title: 'Fleet', 'cards.teamPins': [{ card: CHART }, { card: 'needs-attention' }] }, locked });
    await withServer(async ({ srv, call }) => {
      await srv.fleetPolicyReady;
      assert.equal((await srv.store.getConfig()).title, 'Fleet');
      assert.deepEqual((await call(ME, '/api/cards/home')).data.cards.map((c) => [c.result.name, c.result.type]), [['needs-attention', 'micro']]);
      assert.ok((await srv.store.getAuditLog(20)).some((e) => /have no chip: projects-by-status/.test(e.detail)));
    }, { env: { FLEET_POLICY } });
  }
});

/** A chip's text as people see it: without what's only there for screen readers. */
const seen = (chip) => [...chip.childNodes].filter((n) => n.nodeType === 3 || !/tc-sr-only/.test(n.getAttribute?.('class') || '')).map((n) => n.textContent).join('').replace(/\s+/g, ' ').trim();

test('on screen: Home is one row of chips that open the full card; Ask keeps every type and offers a pin only with a chip', () => {
  const opened = [];
  initCards({ el: ui.el, ui, api: async () => ({}), state: {}, openDrawer: (key, title) => opened.push([key, title]), openProject: () => true });
  const rows = [{ projectId: 'p1', project: 'web', status: 'attention', state: 'Drift', region: 'eu-de' }];
  const as = (name, card = STARTER_CARDS[name]) => ({ ...runCard(card, { rows }), name, pinnable: Boolean(chipOf(STARTER_CARDS[name])) });
  const section = ui.el('section', { 'data-home-section': 'cards' }, [ui.el('div', { id: 'tc-cards' })]);
  doc.body.appendChild(section);
  cardState.home = { enabled: true, cards: [{ pin: { card: 'needs-attention' }, team: true, result: as('needs-attention', chipOf(STARTER_CARDS['needs-attention'])) }] };
  renderHomeCards();
  const chips = section.querySelectorAll('button');
  assert.equal(chips.length, 1);
  assert.deepEqual(seen(chips[0]), '1 thing needs attention', 'a phrase with its number in it');
  assert.match(chips[0].textContent, /^\s*1 thing needs attention$/, 'the phrase says the state, so nothing more is heard');
  assert.equal(chips[0].getAttribute('aria-label'), null, 'the text itself is the accessible name');
  assert.ok(chips[0].querySelector('.tc-micro-icon'), 'and the state as a shape');
  chips[0].click();
  assert.deepEqual(opened, [['card', 'Needs attention']], 'even with one project behind it, the full card opens');

  const ask = chatCards([as('needs-attention'), as(CHART)]);
  assert.deepEqual([...ask.querySelectorAll('article')].map((a) => a.className), ['tc-dcard is-list', 'tc-dcard is-chart']);
  assert.deepEqual([...ask.querySelectorAll('button')].map((b) => b.textContent).filter((t) => /Pin/.test(t)), ['Pin chip to Home']);
  const partial = cardView(runCard(STARTER_CARDS['needs-attention'], { rows: [], partial: true }));
  assert.match(partial.textContent, /Unknown: some of this couldn’t be read/);
});

test('Ask: a card that answers a question has one press to keep it, worded for who may do it', () => {
  const card = { title: 'In eu-de', type: 'table', source: 'projects', where: { region: 'eu-de' }, fields: ['project'], otherwise: { state: 'neutral' } };
  const rows = [{ project: 'web', region: 'eu-de' }];
  const shown = (on = '') => ({ ...runCard(card, { rows }), draft: card, card, on, chip: runCard(chipOf(card), { rows }) });
  const h = { el: ui.el, ui, state: {}, admin: true, locked: false, isAdmin: () => h.admin, repoReadOnly: () => false, policyLocked: () => h.locked };
  initCards(h);
  const buttons = (r) => [...chatCards([r], { onEdit: () => {} }).querySelector('.tc-cards-acts').querySelectorAll('button')].map((b) => b.textContent);
  assert.deepEqual(buttons(shown()), ['Add to my Home', 'Add to everyone’s Home', 'Edit the words']);
  assert.match(chatCards([shown()]).textContent, /As a chip: 1 project, region eu-de/);
  assert.deepEqual(buttons(shown('mine')), ['Add to everyone’s Home']);
  assert.deepEqual(buttons(shown('team')), []);
  h.locked = true;
  assert.deepEqual(buttons(shown()), ['Add to my Home', 'Edit the words']);
  h.locked = h.admin = false;
  assert.deepEqual(buttons(shown()), ['Add to my Home', 'Edit the words']);
});

test('a chip is a phrase with its number in bold; a state its words don’t say is heard, and unknown is said in words', () => {
  initCards({ el: ui.el, ui, state: {} });
  const base = { title: 'Failed deploys', type: 'micro', state: 'bad', word: 'Needs attention', phrase: ['', '3', ' failed deploys'], asOf: new Date().toISOString() };
  const chip = (over) => microCard({ ...base, ...over });
  const heard = (c) => c.textContent.replace(/\s+/g, ' ').trim();
  for (const [over, see, hear, bold] of [
    [{}, '3 failed deploys', '3 failed deploys', '3'],
    [{ state: 'good', word: 'None', phrase: ['No failed deploys'] }, 'No failed deploys', 'No failed deploys'],
    [{ phrase: ['', '6', ' projects'] }, '6 projects', '6 projects, Needs attention', '6'],
    [{ phrase: ['', '4', '% of AI tokens left'], word: 'Almost out' }, '4% of AI tokens left', '4% of AI tokens left, Almost out', '4'],
    [{ state: 'neutral', word: 'OK', phrase: null }, 'Failed deploys: OK', 'Failed deploys: OK'],
    [{ state: 'unknown', word: 'Unknown', phrase: null }, 'Failed deploys: unknown', 'Failed deploys: unknown']
  ]) {
    const c = chip(over);
    assert.deepEqual([seen(c), heard(c), c.querySelector('strong')?.textContent, c.getAttribute('aria-label')], [see, hear, bold, null]);
  }
  const old = chip({ asOf: '2026-12-01T00:00:00.000Z' });
  assert.equal(seen(old), 'Failed deploys: out of date', 'an old figure isn’t shown as if it were true');
  assert.match(heard(old), /as of/);
  const icons = ['good', 'warning', 'bad', 'neutral', 'unknown'].map((state) => chip({ state }).querySelector('.tc-micro-icon').innerHTML);
  assert.equal(new Set(icons).size, 5, 'a shape of its own per state');
});

test('every starter chip reads as a phrase, and a card without one gets it from what it counts', () => {
  const rows = (n, row) => Array.from({ length: n }, () => row);
  const says = (card, data, extra) => runCard(chipOf(card), { rows: data }, { extra }).phrase.join('');
  const [failed, attention, timers] = ['failed-deploys', 'needs-attention', 'timers-ending-soon'].map((n) => STARTER_CARDS[n]);
  assert.deepEqual([0, 1, 3].map((n) => says(failed, rows(n, { status: 'failed' }))), ['No failed deploys', '1 failed deploy', '3 failed deploys']);
  assert.deepEqual([[], [{ status: 'failed' }], [{ status: 'failed' }, { status: 'attention' }, { status: 'healthy' }]].map((r) => says(attention, r)), ['Nothing needs attention', '1 thing needs attention', '2 things need attention'], 'failed ones count too, or “nothing” would be untrue');
  assert.equal(says(timers, rows(2, { ends: new Date(Date.now() + 3600_000).toISOString() })), '2 timers ending soon');
  assert.equal(says(STARTER_CARDS['ai-allowance-left'], [{ whose: 'mine', percentLeft: 82 }]), '82% of AI tokens left');
  assert.equal(says(failed, [{ status: 'failed', region: 'eu-de' }], { where: { region: 'eu-de' } }), '1 failed deploy, region eu-de', 'a pin’s filters are said too');
  // Saved before phrases existed.
  const plain = { title: 'Projects', type: 'micro', source: 'projects', fields: ['label', 'value'], states: [{ when: { gte: 1 }, state: 'bad' }], otherwise: { state: 'good', word: 'None' } };
  assert.deepEqual([0, 1, 1200].map((n) => says(plain, rows(n, {}))), ['No projects', '1 project', '1,200 projects']);
  assert.equal(says({ ...plain, where: { status: ['failed', 'attention'] } }, rows(3, { status: 'failed' })), '3 projects, status failed or attention');
});

test('with no chips Home has no row and no heading; Choose cards is in the / menu', async () => {
  // A new Workplane, the demo included, pins nothing for the team.
  for (const demoMode of [true, false]) assert.deepEqual(buildDefaultConfig({ demoMode }).cards, { enabled: true, teamPins: [] });
  const html = await fs.readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /data-home-section="cards" aria-label="Cards" hidden>/, 'hidden until there is something to show');
  assert.deepEqual([...html.matchAll(/data-home-section="(\w+)"/g)].map((m) => m[1]), ['ask', 'cards', 'glance', 'apps', 'projects', 'shortcuts']);

  const h = { el: ui.el, ui, state: { config: { cards: { enabled: true, teamPins: [] } } }, admin: true, isAdmin: () => h.admin };
  initCards(h);
  const section = doc.getElementById('tc-cards').parentNode;
  const shown = (home) => { cardState.home = home; renderHomeCards(); return !section.hidden; };
  for (h.admin of [true, false]) assert.equal(shown({ enabled: true, cards: [] }), false);
  assert.equal(shown(null), false, 'no placeholder while loading when nothing is pinned');
  h.state.config.userHasChips = true;
  assert.equal(shown(null), true, 'a place for the chips on their way');
  assert.equal(shown({ enabled: false, cards: [] }), false);

  const cards = [{ name: 'failed-deploys', enabled: true, card: STARTER_CARDS['failed-deploys'] }];
  const menu = (query) => cardMenuItems(query, () => {}, () => {}).map((i) => i.text);
  cardState.list = { enabled: true, cards };
  for (h.admin of [true, false]) assert.deepEqual(menu(''), ['Failed deploys', 'Choose cards']);
  assert.deepEqual([menu('failed'), menu('choose'), menu('cards')], [['Failed deploys'], ['Choose cards'], ['Choose cards']]);
  // Cards turned off: only an Admin can do anything about it.
  cardState.list = { enabled: false, cards };
  assert.deepEqual((h.admin = true, menu('')), ['Choose cards']);
  assert.deepEqual((h.admin = false, menu('')), []);
});

test('the form: every starter survives it, chip included', () => {
  const blank = { type: 'micro', source: 'projects', rules: [{ op: 'gte', n: '1', state: 'bad', word: '' }, { op: 'gte', n: '', state: 'warning', word: '' }] };
  for (const [name, card] of Object.entries(STARTER_CARDS)) {
    const back = toCard(fromCard(card, blank));
    assert.deepEqual(cardErrors(back), [], name);
    assert.deepEqual([chipOf(back)?.states, chipOf(back)?.otherwise], [chipOf(card)?.states, chipOf(card)?.otherwise], name);
  }
});

test('a full activity log can’t vouch for days before it starts', () => {
  const now = Date.parse('2026-12-16T00:00:00.000Z');
  const quiet = { title: 'Skills edits', type: 'micro', source: 'activity', where: { kind: 'skills' }, otherwise: { state: 'good' } };
  const data = { rows: [], since: '2026-12-14T00:00:00.000Z' };
  assert.deepEqual([1, 7].map((days) => runCard({ ...quiet, within: { days } }, data, { now }).state), ['good', 'unknown']);
});
