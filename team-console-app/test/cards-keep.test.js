import test from 'node:test';
import assert from 'node:assert/strict';
import { STARTER_CARDS } from '../src/cards/starters.js';
import { fakeGithub, fakeIamService, loadRepoFixture, PROD_ENV, repoEnv, startServer } from './helpers.js';

const ADMIN = 'admin@corp.example';
const ME = 'user@corp.example';
const PROJECTS = [
  { id: 'p1', name: 'web', region: 'eu-de', statusTone: 'red', statusLabel: 'Deploy failed', outputs: [] },
  { id: 'p2', name: 'api', region: 'us-south', statusTone: 'green', statusLabel: 'Deployed', outputs: [] }
];
const counted = { title: 'Our projects', type: 'micro', source: 'projects', fields: ['label', 'value'], otherwise: { state: 'neutral' } };
const inSouth = { title: 'Projects in us-south', type: 'table', source: 'projects', where: { region: 'us-south' }, fields: ['project', 'state'] };

async function withServer(fn, { env = PROD_ENV, files = null } = {}) {
  const projectsService = { listProjects: async () => structuredClone(PROJECTS), listSuggestions: async () => ({ enabled: false, suggestions: [] }) };
  const github = files ? fakeGithub({ files }) : null;
  const srv = await startServer(env, { iamService: fakeIamService(), projectsService, ...(github ? { githubFetch: github.fetch, repoSyncDelayMs: 0 } : {}) });
  const call = async (email, path, method = 'GET', body) => {
    const r = await fetch(`${srv.baseUrl}${path}`, { method, headers: { Cookie: srv.cookieFor(email, email === ADMIN ? 'admin' : 'user'), 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, data: await r.json() };
  };
  const home = async (email) => (await call(email, '/api/cards/home')).data.cards.map((c) => c.result.phrase.join(''));
  try { await fn({ srv, call, home, github }); } finally { await srv.close(); }
}

test('saving for the team puts the chip on everyone’s Home, Admins included, once', async () => {
  await withServer(async ({ srv, call, home }) => {
    await call(ADMIN, '/api/me/cards', 'PUT', { cards: [counted] });
    const saved = await call(ADMIN, '/api/cards/our-projects', 'PUT', { card: counted, pin: true });
    assert.deepEqual([saved.status, saved.data.pinned], [200, true]);
    for (const email of [ADMIN, ME]) assert.deepEqual(await home(email), ['2 projects'], 'the Admin who kept one of their own sees it once');
    assert.match((await srv.store.getAuditLog(1))[0].detail, /^Update the our-projects card on everyone’s Home$/);
    const flat = await call(ADMIN, '/api/cards/flat', 'PUT', { card: inSouth, pin: true });
    assert.deepEqual([flat.status, /has no chip/.test(flat.data.error), (await srv.store.getAllCards()).flat], [400, true, undefined], 'nothing is half saved');
    assert.equal((await call(ADMIN, '/api/cards/flat', 'PUT', { card: inSouth })).status, 200);
    assert.deepEqual((await srv.store.getConfig()).cards.teamPins, [{ card: 'our-projects' }]);
  });
});

test('one press in Ask: reuses what counts the same, gives a table a chip, and never makes a second', async () => {
  await withServer(async ({ srv, call, home }) => {
    const keep = (email, body) => call(email, '/api/cards/keep', 'POST', body);
    const failing = { ...inSouth, title: 'What failed', where: { status: 'failed' } };
    assert.deepEqual((await keep(ME, { for: 'me', card: failing })).data, { on: 'mine', title: 'Failed deploys', pin: { card: 'failed-deploys' } });
    assert.equal((await keep(ME, { for: 'me', card: failing })).data.already, true);
    assert.equal((await keep(ME, { for: 'me', card: inSouth })).data.on, 'mine');
    assert.equal((await keep(ME, { for: 'me', card: { ...inSouth, title: 'Same again' } })).data.already, true);
    assert.deepEqual(await home(ME), ['1 failed deploy', '1 project, region us-south']);
    assert.deepEqual(await home(ADMIN), []);

    assert.equal((await keep(ME, { for: 'team', card: inSouth })).status, 403);
    const team = (await keep(ADMIN, { for: 'team', card: inSouth })).data;
    assert.deepEqual([team.on, team.pin], ['team', { card: 'projects-in-us-south' }]);
    assert.deepEqual(await home(ME), ['1 project, region us-south', '1 failed deploy'], 'the member who had it sees it once');
    assert.equal((await keep(ADMIN, { for: 'team', card: inSouth })).data.already, true);
    // A saved card asked for with filters is pinned as asked; another card with a taken title gets a name of its own.
    assert.deepEqual((await keep(ADMIN, { for: 'team', name: 'failed-deploys', filters: { where: { region: 'eu-de' } } })).data.pin, { card: 'failed-deploys', where: { region: 'eu-de' } });
    assert.deepEqual((await keep(ADMIN, { for: 'team', card: { ...inSouth, where: { region: 'eu-de' } } })).data.pin, { card: 'projects-in-us-south-2' });
    for (const bad of [{ for: 'me' }, { for: 'me', name: 'nope' }, { for: 'me', card: { ...inSouth, html: '<b>' } }, { for: 'me', name: 'failed-deploys', filters: { where: { status: 'healthy' } } }]) assert.equal((await keep(ME, bad)).status, 400);
    await srv.store.putCard('secret', { ...STARTER_CARDS['needs-attention'], where: { status: 'draft' }, phrase: undefined, visibility: 'admins' });
    assert.equal((await keep(ME, { for: 'me', name: 'secret' })).status, 400);
    assert.equal((await keep(ADMIN, { for: 'team', name: 'secret' })).status, 400, 'an Admin card doesn’t go to everyone');
  });
});

test('with cards governed, the card and its chip are one pull request, and nothing shows before it merges', async () => {
  await withServer(async ({ srv, call, home, github }) => {
    await srv.repoSync.importNow();
    const before = github.head();
    const saved = (await call(ADMIN, '/api/cards/keep', 'POST', { for: 'team', card: inSouth })).data;
    assert.equal(saved.pendingReview.number, 1);
    assert.deepEqual([github.head(), (await srv.store.getAllCards())['projects-in-us-south'], (await srv.store.getConfig()).cards.teamPins], [before, undefined, []]);
    const changed = [...github.filesAt(github.branches.get(github.pulls[0].head))].filter(([p, c]) => github.headFiles().get(p) !== c).map(([p]) => p).sort();
    assert.deepEqual(changed, ['workplane/cards/projects-in-us-south.json', 'workplane/console.json']);
    github.merge(1);
    await srv.repoSync.importNow();
    for (const email of [ADMIN, ME]) assert.equal((await home(email)).length, 1);
  }, { env: repoEnv(), files: await loadRepoFixture('valid') });
});

test('a locked or read-only Home refuses before anything is saved', async () => {
  const FLEET_POLICY = JSON.stringify({ defaults: { 'cards.teamPins': [] }, locked: ['cards.teamPins'] });
  await withServer(async ({ srv, call }) => {
    await srv.fleetPolicyReady;
    for (const r of [await call(ADMIN, '/api/cards/ours', 'PUT', { card: counted, pin: true }), await call(ADMIN, '/api/cards/keep', 'POST', { for: 'team', card: counted })]) {
      assert.deepEqual([r.status, /locked/.test(r.data.error)], [403, true]);
    }
    assert.equal(Object.keys(await srv.store.getAllCards()).length, Object.keys(STARTER_CARDS).length);
    assert.equal((await call(ADMIN, '/api/cards/ours', 'PUT', { card: counted })).status, 200, 'without the chip it still saves');
  }, { env: { ...PROD_ENV, FLEET_POLICY } });
  await withServer(async ({ srv, call }) => {
    await srv.repoSync.importNow();
    assert.ok((await call(ADMIN, '/api/cards/keep', 'POST', { for: 'team', card: counted })).status >= 400);
    assert.equal((await srv.store.getAllCards())['our-projects'], undefined);
  }, { env: { ...repoEnv(), REPO_SYNC_MODE: 'read-only' }, files: await loadRepoFixture('valid') });
});
