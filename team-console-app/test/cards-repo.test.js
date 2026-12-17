import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { cardProblems, cleanPins, stateFor } from '../public/cardTypes.js';
import { STARTER_CARDS } from '../src/cards/starters.js';
import { changedCategories, filesFromModel, modelFromFiles } from '../src/repo/export.js';
import { cardErrors, cardFileText, DEFAULT_PR_REQUIRED_FOR, EVERYDAY_CATEGORIES, validateCardFile } from '../src/repo/schemas.js';
import { createStore } from '../src/store.js';
import { loadConfig } from '../src/config.js';
import { fakeGithub, fakeIamService, loadRepoFixture, makeTempDir, repoEnv, startServer } from './helpers.js';

const micro = STARTER_CARDS['failed-deploys'];
const list = STARTER_CARDS['needs-attention'];

test('card schema: the starters are valid; anything that could carry code, markup or an address is not', () => {
  for (const [name, card] of Object.entries(STARTER_CARDS)) assert.deepEqual(cardErrors(card), [], name);
  const bad = {
    'unknown type': { ...list, type: 'html' },
    'status is part of micro now': { ...list, type: 'status' },
    'unknown source': { ...list, source: 'https://example.com/data' },
    'inherited name as a source': { ...list, source: 'constructor' },
    'extra key': { ...list, script: 'alert(1)' },
    'url key': { ...list, url: 'https://example.com' },
    'another source’s field': { ...list, fields: ['template'] },
    'inherited name as a field': { ...list, fields: ['toString'] },
    'filter on an unknown field': { ...list, where: { password: 'x' } },
    'filter value not on the list': { ...list, where: { status: 'broken' } },
    'filter that is an expression': { ...list, where: { status: { gte: 1 } } },
    'window on a source without dates': { ...list, within: { days: 7 } },
    'window too long': { ...STARTER_CARDS['timers-ending-soon'], within: { days: 900 } },
    'long title': { ...list, title: 'x'.repeat(61) },
    'line break in the title': { ...list, title: 'a\nb' },
    'direction override in the title': { ...list, title: 'a‮b' },
    'list without fields': { ...list, fields: [] },
    'chart without a group': { ...STARTER_CARDS['projects-by-status'], group: undefined },
    'line without dates': { ...STARTER_CARDS['projects-by-status'], style: 'line' },
    'measure that is text': { ...micro, measure: 'project' },
    'state we don’t have': { ...micro, otherwise: { state: 'unknown' } },
    'rule as code': { ...micro, states: [{ when: 'value > 1', state: 'bad' }] },
    'rule without a comparison': { ...micro, states: [{ when: {}, state: 'bad' }] },
    'long word': { ...micro, otherwise: { state: 'good', word: 'x'.repeat(25) } },
    'value without its label': { ...micro, fields: ['value'] },
    'micro with nothing to fall back to': { ...micro, otherwise: undefined },
    'rules with nothing to fall back to': { ...list, otherwise: undefined },
    'a digit in a state’s word': { ...micro, otherwise: { state: 'good', word: '0 failed' } },
    'a phrase that says what the card doesn’t count': { ...list, where: { region: 'eu-de' } },
    'a phrase without its number': { ...micro, phrase: { many: 'Failed deploys' } },
    'a figure in a phrase': { ...micro, phrase: { many: '{n} of 9 failed deploys' } },
    'other braces in a phrase': { ...micro, phrase: { many: '{n} failed {x}' } },
    'a long phrase': { ...micro, phrase: { many: `{n} ${'x'.repeat(40)}` } },
    'a phrase with no chip to be on': { ...list, states: undefined, otherwise: undefined },
    'a list for a text filter': { ...list, where: { ...list.where, region: ['eu-de', 'us-south'] } },
    'an empty list of values': { ...micro, where: { status: [] } },
    'inherited name as a key': JSON.parse(`{"constructor":1,${JSON.stringify(list).slice(1)}`)
  };
  for (const [why, card] of Object.entries(bad)) assert.ok(cardErrors(JSON.parse(JSON.stringify(card))).length, why);
  for (const odd of [null, [], 'x', 5]) assert.ok(cardErrors(odd).length);
  for (const name of ['Failed', '../x', 'a/b', '', '-a', 'a-', 'x'.repeat(49)]) assert.ok(validateCardFile(name, cardFileText(list)).errors.length, name);
  assert.match(validateCardFile('x', `{"title":"${'x'.repeat(9000)}"}`).errors[0].message, /8 KB/);
  assert.match(validateCardFile('x', '{nope').errors[0].message, /not valid JSON/);
  const ok = validateCardFile('mine', cardFileText(list, false));
  assert.deepEqual([ok.errors, ok.enabled, ok.card], [[], false, list], 'the switch is kept apart from the card');
});

test('micro states: rules in order, and what isn’t a number is never good', () => {
  const at = (v) => stateFor(STARTER_CARDS['ai-allowance-left'], v);
  assert.deepEqual([at(3), at(20), at(80)].map((s) => s.state), ['bad', 'warning', 'good']);
  for (const v of [null, undefined, NaN, '80', Infinity]) assert.deepEqual(at(v), { state: 'unknown', word: 'Unknown' });
  assert.equal(stateFor({ states: [], otherwise: { state: 'neutral' } }, 1).word, 'OK', 'a word of our own when the card sets none');
  assert.deepEqual(cardProblems({ ...micro, fields: undefined }), [], 'state only');
});

test('pins: known shape only, no repeats, at most 12', () => {
  assert.deepEqual(cleanPins([{ card: 'a' }, { card: 'a', where: {} }, { card: 'b', where: { z: 'x', a: true }, within: { days: 7 }, extra: 1 }, { card: '../x' }, null]), [{ card: 'a' }, { card: 'b', where: { a: true, z: 'x' }, within: { days: 7 } }]);
  assert.equal(cleanPins(Array.from({ length: 30 }, (_, i) => ({ card: `c${i}` }))).length, 12);
  assert.deepEqual(cleanPins('nope'), []);
});

const base = () => ({ console: { version: 1, title: 'T' }, notes: { title: 'N', markdown: '' }, skills: {}, catalog: { prune: false, offerings: [], ibmArchitectures: [] }, cards: { mine: { card: list, enabled: true } } });

test('repo files: cards round-trip, errors name the file, and no cards/ folder means keep what’s here', () => {
  const files = filesFromModel(base());
  assert.equal(files.get('cards/mine.json'), cardFileText(list, true));
  assert.deepEqual(modelFromFiles(files).model.cards, { mine: { card: list, enabled: true } });
  files.set('cards/broken.json', '{"title":"x","type":"list","source":"projects","fields":["nope"]}');
  files.set('cards/README.txt', 'hi');
  const res = modelFromFiles(files);
  assert.equal(res.model, null, 'all or nothing, like every other file');
  assert.deepEqual(res.errors, [{ file: 'cards/broken.json', path: '/fields/0', message: "isn't a field of projects" }]);
  assert.ok(res.warnings.some((w) => /README\.txt/.test(w)));
  const none = filesFromModel({ ...base(), cards: {} });
  assert.equal(modelFromFiles(none).model.cards, null);
});

test('governance: content needs a pull request by default, a switch is an everyday edit', () => {
  assert.ok(DEFAULT_PR_REQUIRED_FOR.includes('cards-content') && !DEFAULT_PR_REQUIRED_FOR.includes('cards-toggle'));
  assert.ok(EVERYDAY_CATEGORIES.includes('cards-toggle') && !EVERYDAY_CATEGORIES.includes('cards-content'));
  const change = (fn) => { const next = base(); fn(next); return changedCategories(base(), next); };
  assert.deepEqual(change((m) => { m.cards.mine.enabled = false; }), ['cards-toggle']);
  assert.deepEqual(change((m) => { m.cards.mine.card = { ...list, limit: 9 }; }), ['cards-content']);
  assert.deepEqual(change((m) => { m.cards.other = { card: micro, enabled: true }; }), ['cards-content']);
  assert.deepEqual(change((m) => { delete m.cards.mine; }), ['cards-content']);
  assert.deepEqual(change((m) => { m.console.cards = { teamPins: [{ card: 'mine' }] }; }), ['cards-toggle']);
});

test('store: starters follow the code until a team file replaces one; delete goes back; a repo import replaces team cards', async () => {
  const store = createStore(loadConfig({ STORAGE_MODE: 'local', DATA_DIR: await makeTempDir('tc-cards-'), DEMO_MODE: 'true' }));
  assert.deepEqual(Object.keys(await store.getAllCards()), Object.keys(STARTER_CARDS));
  await store.setCardEnabled('failed-deploys', false);
  assert.deepEqual((await store.getAllCards())['failed-deploys'], { card: micro, enabled: false, starter: true });
  await assert.rejects(store.setCardEnabled('nope', true), (e) => e.statusCode === 404);
  await store.putCard('failed-deploys', { ...micro, title: 'Broken' });
  assert.deepEqual([(await store.getAllCards())['failed-deploys'].card.title, (await store.getAllCards())['failed-deploys'].enabled, (await store.getAllCards())['failed-deploys'].starter], ['Broken', false, false]);
  await store.deleteCard('failed-deploys');
  assert.equal((await store.getAllCards())['failed-deploys'].card.title, 'Failed deploys');
  await store.putCard('mine', list);
  await store.replaceCards({ theirs: { card: list, enabled: true }, 'needs-attention': { card: JSON.parse(JSON.stringify(list)), enabled: false } });
  const after = await store.getAllCards();
  assert.equal(after.mine, undefined);
  assert.ok(after.theirs && after['needs-attention'].starter && !after['needs-attention'].enabled);
  assert.deepEqual((await store.updateUserPrefs('a@corp.example', { cardPins: [{ card: 'mine' }] })).cardPins, [{ card: 'mine' }]);
  assert.deepEqual((await store.updateUserPrefs('a@corp.example', { appOrder: ['x'] })).cardPins, [{ card: 'mine' }], 'another preference leaves pins alone');
});

async function repoServer(extra = {}) {
  const github = fakeGithub({ files: { ...(await loadRepoFixture('valid')), ...extra } });
  const srv = await startServer(repoEnv(), { iamService: fakeIamService(), githubFetch: github.fetch, repoSyncDelayMs: 0 });
  const cookie = srv.cookieFor('admin@corp.example', 'admin');
  const call = async (path, { method = 'GET', body } = {}) => {
    const r = await fetch(`${srv.baseUrl}${path}`, { method, headers: { Cookie: cookie, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, data: await r.json() };
  };
  return { github, srv, call };
}

test('round trip with a repo: a new card waits for its pull request, a switch commits, and a push comes back in', async () => {
  const { github, srv, call } = await repoServer();
  const file = (name) => github.headFiles().get(`workplane/cards/${name}.json`);
  try {
    await srv.repoSync.importNow();
    const start = github.head();
    assert.equal(Object.keys(await srv.store.getAllCards()).length, Object.keys(STARTER_CARDS).length, 'a repo with no cards/ leaves the starters');

    const added = await call('/api/cards/in-frankfurt', { method: 'PUT', body: { card: { ...list, where: { ...list.where, region: 'eu-de' } } } });
    assert.equal(added.data.pendingReview.number, 1);
    assert.equal(github.head(), start);
    assert.equal((await srv.store.getAllCards())['in-frankfurt'], undefined, 'nothing until it merges');
    assert.equal(github.pulls[0].title, 'Workplane: update the in-frankfurt card (by admin)');
    const inPr = [...github.filesAt(github.branches.get(github.pulls[0].head))].filter(([p, c]) => github.headFiles().get(p) !== c).map(([p]) => p);
    assert.deepEqual(inPr, ['workplane/cards/in-frankfurt.json'], 'only that file');

    const off = await call('/api/cards/needs-attention/enabled', { method: 'PUT', body: { enabled: false } });
    assert.equal(off.data.repoSyncing, true);
    await srv.repoSync.whenIdle();
    assert.equal(file('needs-attention'), cardFileText(list, false), 'a switched starter gets a file of its own');
    assert.equal(github.commit(github.head()).message, 'Workplane: sync card switches (by admin)');
    assert.equal(github.pulls.length, 1, 'no pull request for a switch');

    await call('/api/config', { method: 'PUT', body: { cards: { teamPins: [{ card: 'failed-deploys' }] } } });
    await srv.repoSync.whenIdle();
    assert.deepEqual(JSON.parse(github.headFiles().get('workplane/console.json')).cards, { teamPins: [{ card: 'failed-deploys' }] });

    github.merge(1);
    await srv.repoSync.importNow();
    const now = await srv.store.getAllCards();
    assert.equal(now['in-frankfurt'].card.where.region, 'eu-de');
    assert.equal(now['needs-attention'].enabled, false, 'the switch survives the import');
    assert.deepEqual((await srv.store.getConfig()).cards.teamPins, [{ card: 'failed-deploys' }]);
    assert.equal(now['projects-by-status'].enabled, true, 'starters with no file stay on');
  } finally {
    await srv.close();
  }
});

test('a setting the repo never mentioned still reaches it when someone turns it on', async () => {
  const { github, srv, call } = await repoServer();
  try {
    await srv.repoSync.importNow();
    assert.equal(JSON.parse(github.headFiles().get('workplane/console.json')).activity, undefined);
    await call('/api/config', { method: 'PUT', body: { activityHiddenTypes: ['people'] } });
    await srv.repoSync.whenIdle();
    assert.deepEqual(JSON.parse(github.headFiles().get('workplane/console.json')).activity, { hiddenTypes: ['people'] });
    await srv.repoSync.importNow({ force: true });
    assert.deepEqual((await srv.store.getConfig()).activityHiddenTypes, ['people']);
  } finally {
    await srv.close();
  }
});

test('an invalid card in the repo is reported and nothing is applied', async () => {
  const { srv, call } = await repoServer({ 'workplane/cards/bad.json': '{"title":"Bad","type":"html","source":"projects"}' });
  try {
    assert.equal((await srv.repoSync.importNow()).ok, false);
    const err = (await call('/api/repo')).data.lastError;
    assert.ok(err.errors.some((e) => e.file === 'cards/bad.json' && e.path === '/type'));
    assert.notEqual((await call('/api/config')).data.title, 'Platform Team');
  } finally {
    await srv.close();
  }
});

/* ---------- Updating from 2.8.5 (test/fixtures/upgrade-2.8.5: what that release saved and wrote to its repo) ---------- */
const fixture = async (name) => JSON.parse(await fs.readFile(new URL(`./fixtures/upgrade-2.8.5/${name}.json`, import.meta.url), 'utf8'));

/** This version, started on the data and the repo that 2.8.5 left, in step with each other. */
async function upgraded() {
  const github = fakeGithub({ files: await fixture('repo') });
  const dir = await makeTempDir('tc-upgrade-');
  const state = await fixture('repo-state');
  await fs.writeFile(`${dir}/console-config.json`, JSON.stringify(await fixture('console-config')));
  const srv = await startServer(repoEnv({ DATA_DIR: dir }), { iamService: fakeIamService(), githubFetch: github.fetch, repoSyncDelayMs: 0 });
  assert.equal('cards' in state.synced.console || 'cards' in state.synced, false, 'a real record from before cards');
  await srv.store.updateRepoState(() => ({ ...state, headSha: github.head(), lastApplied: { ...state.lastApplied, commitSha: github.head() } }));
  const admin = async (path, method, body) => {
    const r = await fetch(`${srv.baseUrl}${path}`, { method, headers: { Cookie: srv.cookieFor('admin@corp.example', 'admin'), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal(r.status, 200, path);
    await srv.repoSync.whenIdle();
  };
  const inRepo = () => JSON.parse(github.headFiles().get('workplane/console.json'));
  const push = async (change) => {
    const json = inRepo();
    change(json);
    github.pushFiles({ 'workplane/console.json': JSON.stringify(json) });
    assert.equal((await srv.repoSync.importNow()).ok, true);
    await srv.repoSync.whenIdle();
  };
  return { github, srv, admin, inRepo, push };
}

test('update from 2.8.5: the first team chip reaches the repo, and a later push leaves it alone', async () => {
  const { srv, admin, inRepo, push } = await upgraded();
  try {
    await admin('/api/config', 'PUT', { cards: { teamPins: [{ card: 'failed-deploys' }] } });
    assert.deepEqual(inRepo().cards, { teamPins: [{ card: 'failed-deploys' }] });
    await push((json) => { json.title = 'Pushed'; });
    assert.deepEqual([(await srv.store.getConfig()).title, (await srv.store.getConfig()).cards.teamPins], ['Pushed', [{ card: 'failed-deploys' }]]);
    await push((json) => { delete json.cards; });
    assert.deepEqual((await srv.store.getConfig()).cards.teamPins, [], 'and taking it out in the repo works');
  } finally {
    await srv.close();
  }
});

test('update from 2.8.5: a push that arrives before the chip was committed doesn’t take it away', async () => {
  const { srv, push, inRepo, admin } = await upgraded();
  try {
    await srv.store.updateConfig({ cards: { teamPins: [{ card: 'failed-deploys' }] } });
    await push((json) => { json.title = 'Pushed'; });
    assert.deepEqual((await srv.store.getConfig()).cards.teamPins, [{ card: 'failed-deploys' }]);
    await admin('/api/config', 'PUT', { title: 'Mine' });
    assert.deepEqual(inRepo().cards, { teamPins: [{ card: 'failed-deploys' }] }, 'the next commit carries it');
  } finally {
    await srv.close();
  }
});

test('update from 2.8.5: nothing is written to the repo by itself, and a layout pushed from GitHub wins', async () => {
  const { github, srv, admin, inRepo, push } = await upgraded();
  try {
    const before = github.headFiles().get('workplane/console.json');
    await admin('/api/config', 'PUT', { title: 'New name' });
    assert.deepEqual({ ...inRepo(), title: '' }, { ...JSON.parse(before), title: '' }, 'only the title changed');
    await push((json) => { json.homeLayout = { order: ['projects', 'ask', 'glance', 'apps', 'shortcuts'], hidden: ['glance'] }; });
    assert.deepEqual((await srv.store.getConfig()).homeLayout, { order: ['projects', 'ask', 'cards', 'glance', 'apps', 'shortcuts'], hidden: ['glance'] });
    assert.deepEqual(inRepo().homeLayout.order, ['projects', 'ask', 'glance', 'apps', 'shortcuts']);
    await admin('/api/config', 'PUT', { homeLayout: { order: ['cards', 'ask', 'glance', 'apps', 'projects', 'shortcuts'], hidden: [] } });
    assert.equal(inRepo().homeLayout.order[0], 'cards', 'a place someone chose is written');
  } finally {
    await srv.close();
  }
});

test('deleting the repo’s only card file removes that card, and only that one', async () => {
  const { github, srv } = await repoServer({ 'workplane/cards/mine.json': cardFileText(list) });
  try {
    await srv.repoSync.importNow();
    assert.ok((await srv.store.getAllCards()).mine);
    await srv.store.putCard('local-only', list);
    github.pushFiles({ 'workplane/cards/mine.json': null });
    await srv.repoSync.importNow();
    const now = await srv.store.getAllCards();
    assert.deepEqual([now.mine, Boolean(now['local-only'])], [undefined, true]);
    github.pushFiles({ 'workplane/notes.md': '# T\n\nx\n' });
    await srv.repoSync.importNow();
    assert.ok((await srv.store.getAllCards())['local-only'], 'a folder without cards keeps what’s here');
  } finally {
    await srv.close();
  }
});

test('deleting the only card in Workplane, by pull request, removes it once merged', async () => {
  const { github, srv, call } = await repoServer();
  try {
    await srv.repoSync.importNow();
    await call('/api/cards/mine', { method: 'PUT', body: { card: list } });
    github.merge(1);
    await srv.repoSync.importNow();
    assert.equal((await call('/api/cards/mine', { method: 'DELETE' })).data.pendingReview.number, 2);
    github.merge(2);
    await srv.repoSync.importNow();
    assert.equal((await srv.store.getAllCards()).mine, undefined);
  } finally {
    await srv.close();
  }
});

test('rolling the repo back takes cards and chips with it, to before there were any and forward again', async () => {
  const { github, srv, call } = await repoServer();
  const roll = async (sha) => {
    const r = await call('/api/repo/rollback', { method: 'POST', body: { sha } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    github.merge(github.pulls.at(-1).number);
    await srv.repoSync.importNow();
  };
  const now = async () => [Boolean((await srv.store.getAllCards()).mine), (await srv.store.getConfig()).cards?.teamPins || []];
  try {
    await srv.repoSync.importNow();
    const none = github.head();
    const json = JSON.parse(github.headFiles().get('workplane/console.json'));
    github.pushFiles({ 'workplane/cards/mine.json': cardFileText(list), 'workplane/console.json': JSON.stringify({ ...json, cards: { teamPins: [{ card: 'mine' }] } }) });
    await srv.repoSync.importNow();
    const some = github.head();
    assert.deepEqual(await now(), [true, [{ card: 'mine' }]]);
    await roll(none);
    assert.deepEqual(await now(), [false, []]);
    await roll(some);
    assert.deepEqual(await now(), [true, [{ card: 'mine' }]]);
  } finally {
    await srv.close();
  }
});
