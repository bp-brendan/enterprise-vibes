import test from 'node:test';
import assert from 'node:assert/strict';
import { STARTER_CARDS } from '../src/cards/starters.js';
import { runCard } from '../src/cards/run.js';
import { fakeIamService, PROD_ENV, startServer } from './helpers.js';

const ADMIN = 'admin@corp.example';
const ME = 'user@corp.example';
const hour = 3_600_000;
const soon = (h) => new Date(Date.now() + h * hour).toISOString();

const PROJECTS = [
  { id: 'p1', name: 'web', region: 'eu-de', status: 'deploy_failed', statusLabel: 'Deploy failed', statusTone: 'red', needsAttentionState: [], outputs: [{ key: 'url', value: 'web.example', sensitive: false }, { key: 'admin_password', value: 'hunter2', sensitive: true }] },
  { id: 'p2', name: 'api', region: 'us-south', status: 'deployed', statusLabel: 'Deployed', statusTone: 'green', needsAttentionState: [], outputs: [], selfDestruct: { expiresAt: soon(5) } },
  { id: 'p3', name: 'old', region: 'us-south', status: 'x', statusLabel: 'Needs attention', statusTone: 'yellow', needsAttentionState: [], outputs: [], selfDestruct: { expiresAt: soon(24 * 9) } }
];

async function withServer(fn, { projects = PROJECTS, env = {}, list } = {}) {
  let reads = 0;
  const projectsService = { listProjects: async () => { reads += 1; return list ? list() : structuredClone(projects); }, listSuggestions: async () => ({ enabled: false, suggestions: [] }) };
  const srv = await startServer({ ...PROD_ENV, ...env }, { iamService: fakeIamService(), projectsService });
  const call = async (email, path, { method = 'GET', body } = {}) => {
    const r = await fetch(`${srv.baseUrl}${path}`, { method, headers: { Cookie: srv.cookieFor(email, email === ADMIN ? 'admin' : 'user'), ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, data: await r.json() };
  };
  try {
    await fn({ srv, call, reads: () => reads });
  } finally {
    await srv.close();
  }
}

test('cards read Workplane’s own data: the numbers, where they lead, and windows that look ahead', async () => {
  await withServer(async ({ call }) => {
    const failed = (await call(ME, '/api/cards/failed-deploys/data')).data.result;
    assert.deepEqual([failed.value, failed.state, failed.word, failed.opens], [1, 'bad', 'Needs attention', { to: 'project', id: 'p1' }]);
    const timers = (await call(ME, '/api/cards/timers-ending-soon/data')).data.result;
    assert.deepEqual(timers.rows.map((r) => r.cells[0]), ['api'], 'nine days away is outside the next 3');
    const chart = (await call(ME, '/api/cards/projects-by-status/data')).data.result;
    assert.deepEqual(chart.points, [{ label: 'healthy', value: 1 }, { label: 'attention', value: 1 }, { label: 'failed', value: 1 }]);
    const full = (await call(ME, '/api/cards/failed-deploys/data?full=1')).data.result;
    assert.equal(full.type, 'table');
    assert.equal(full.rows[0].projectId, 'p1');
    const narrowed = (await call(ME, `/api/cards/failed-deploys/data?filters=${encodeURIComponent('{"where":{"region":"us-south"}}')}`)).data.result;
    assert.deepEqual([narrowed.value, narrowed.state, narrowed.filters], [0, 'good', 'Region: us-south']);
    for (const bad of ['{"where":{"status":"healthy"}}', '{"where":{"nope":"x"}}', '{"within":{"days":7}}', '[1]x', '{"where":[1]}']) {
      assert.equal((await call(ME, `/api/cards/failed-deploys/data?filters=${encodeURIComponent(bad)}`)).status, 400, bad);
    }
  });
});

test('each viewer sees only what they may: Admin cards, hidden Activity types, secret outputs, own allowance', async () => {
  await withServer(async ({ srv, call }) => {
    const activity = { title: 'Changes', type: 'list', source: 'activity', fields: ['change', 'who'], limit: 10, otherwise: { state: 'neutral' } };
    await srv.store.putCard('changes', activity);
    await srv.store.putCard('admin-only', { ...activity, visibility: 'admins' });
    await srv.store.putCard('keys', { title: 'Outputs', type: 'table', source: 'outputs', fields: ['output', 'value'] });
    await srv.store.updateConfig({ pinnedOutputs: { p1: ['url', 'admin_password'] }, activityHiddenTypes: ['catalog'], cards: { teamPins: [{ card: 'admin-only' }, { card: 'failed-deploys' }] } });
    await srv.store.appendAudit({ action: 'edit', actor: 'Ana', actorEmail: 'ana@corp.example', detail: 'Add cos to the team catalog' });
    await srv.store.appendAudit({ action: 'edit', actor: 'ana@corp.example', actorEmail: 'ana@corp.example', detail: 'Update team notes' });
    await srv.store.appendAudit({ action: 'fleet-policy', actor: 'Deployment', detail: 'Applied fleet policy' });
    const changes = async (email) => (await call(email, '/api/cards/changes/data')).data.result.rows.map((r) => r.cells);
    assert.deepEqual(await changes(ME), [['Update team notes', 'A teammate']], 'hidden type, Admin internals and the address are out');
    assert.equal((await changes(ADMIN)).length, 3);

    assert.equal((await call(ME, '/api/cards/admin-only/data')).status, 404);
    assert.ok(!(await call(ME, '/api/cards')).data.cards.some((c) => c.name === 'admin-only'));
    assert.deepEqual((await call(ME, '/api/cards/home')).data.cards.map((c) => c.result.name), ['failed-deploys']);
    assert.deepEqual((await call(ADMIN, '/api/cards/home')).data.cards.map((c) => c.result.name), ['admin-only', 'failed-deploys']);

    for (const email of [ME, ADMIN]) {
      const out = await call(email, '/api/cards/keys/data');
      assert.deepEqual(out.data.result.rows.map((r) => r.cells), [['url', 'web.example'], ['admin_password', 'Hidden']]);
      assert.doesNotMatch(JSON.stringify(out.data), /hunter2/);
    }
    await srv.store.addTokenUsage(10_000, 5_000, { email: 'ana@corp.example' });
    const left = (await call(ME, '/api/cards/ai-allowance-left/data?full=1')).data.result;
    assert.equal(left.rows[0].cells[1], 0, 'my own use, not a teammate’s');

    await srv.store.updateConfig({ activityAdminsOnly: true });
    const off = (await call(ME, '/api/cards/changes/data')).data.result;
    assert.match(off.unavailable, /for Admins/);
    assert.equal(off.rows, undefined);
  });
});

test('what can’t be read is Unknown, never green, and one broken source leaves the other cards alone', async () => {
  await withServer(async ({ call }) => {
    await call(ADMIN, '/api/config', { method: 'PUT', body: { cards: { teamPins: [{ card: 'failed-deploys' }, { card: 'ai-allowance-left' }] } } });
    const { data } = await call(ME, '/api/cards/home');
    assert.deepEqual(data.cards.map((c) => [c.result.state, c.result.value]), [['unknown', null], ['good', 100]]);
    assert.match(data.cards[0].result.unavailable, /IBM Cloud Projects/);
  }, { list: () => { throw Object.assign(new Error('down'), { code: 'projects_unavailable', statusCode: 503 }); } });
  const partial = { rows: [], partial: true };
  assert.equal(runCard(STARTER_CARDS['failed-deploys'], partial).state, 'unknown', 'no failures seen, but not everything was read');
  assert.equal(runCard(STARTER_CARDS['failed-deploys'], { rows: [{ status: 'failed' }], partial: true }).state, 'bad');
});

test('Home reads each source once, pins are personal, and the limits hold', async () => {
  await withServer(async ({ srv, call, reads }) => {
    const pins = [{ card: 'failed-deploys' }, { card: 'needs-attention' }, { card: 'timers-ending-soon' }, { card: 'failed-deploys', where: { region: 'eu-de' } }];
    assert.deepEqual((await call(ME, '/api/me/card-pins', { method: 'PUT', body: { pins } })).data.pins, pins);
    const before = reads();
    assert.equal((await call(ME, '/api/cards/home')).data.cards.length, 4);
    assert.equal(reads() - before, 1);
    assert.equal((await call(ADMIN, '/api/cards/home')).data.cards.length, 0, 'pins are one person’s own');
    for (const bad of [[{ card: 'nope' }], [{ card: 'failed-deploys', where: { status: 'healthy' } }], Array.from({ length: 13 }, (_, i) => ({ card: 'failed-deploys', where: { region: `r${i}` } }))]) {
      assert.equal((await call(ME, '/api/me/card-pins', { method: 'PUT', body: { pins: bad } })).status, 400);
    }
    await call(ADMIN, '/api/cards/failed-deploys/enabled', { method: 'PUT', body: { enabled: false } });
    assert.equal((await call(ME, '/api/cards/home')).data.cards.length, 2, 'a switched off card leaves Home');
    assert.equal((await call(ME, '/api/cards/failed-deploys/data')).status, 404);
    assert.equal((await call(ME, '/api/me/card-pins', { method: 'PUT', body: { pins } })).status, 200, 'existing pins survive until it’s back');
    await srv.store.updateConfig({ cards: { enabled: false } });
    assert.deepEqual((await call(ME, '/api/cards/home')).data, { enabled: false, cards: [] });
    assert.equal((await call(ME, '/api/cards/preview', { method: 'POST', body: { card: STARTER_CARDS['needs-attention'] } })).status, 403);
  });
});

test('only Admins change cards; a bad card is refused in plain words; starters can’t be deleted', async () => {
  await withServer(async ({ srv, call }) => {
    const card = { title: 'In Frankfurt', type: 'number', source: 'projects', where: { region: 'eu-de' } };
    for (const [path, method, body] of [['/api/cards/mine', 'PUT', { card }], ['/api/cards/failed-deploys/enabled', 'PUT', { enabled: false }], ['/api/cards/mine', 'DELETE']]) {
      assert.equal((await call(ME, path, { method, body })).status, 403, `${method} ${path}`);
    }
    assert.equal((await call(ME, '/api/cards/preview', { method: 'POST', body: { card } })).data.result.value, 1, 'members can try one out');
    const bad = await call(ADMIN, '/api/cards/mine', { method: 'PUT', body: { card: { ...card, type: 'script' } } });
    assert.deepEqual([bad.status, /^This card doesn't work yet: type must be one of/.test(bad.data.error)], [400, true], bad.data.error);
    assert.equal((await call(ADMIN, '/api/cards/..%2Fx', { method: 'PUT', body: { card } })).status, 400);
    assert.equal((await call(ADMIN, '/api/cards/mine', { method: 'PUT', body: { card } })).status, 200);
    assert.equal((await call(ADMIN, '/api/cards/mine', { method: 'PUT', body: { card } })).status, 409, 'not replaced by accident');
    assert.equal((await call(ADMIN, '/api/cards/mine', { method: 'PUT', body: { card, replace: true } })).status, 200);
    assert.equal((await call(ADMIN, '/api/cards/failed-deploys', { method: 'DELETE' })).status, 400);
    assert.equal((await call(ADMIN, '/api/cards/mine', { method: 'DELETE' })).status, 200);
    assert.ok((await srv.store.getAuditLog(10)).some((e) => e.detail === 'Update the mine card'));
  });
});

test('fleet_policy can set and lock the switch and the team’s cards', async () => {
  const FLEET_POLICY = JSON.stringify({ defaults: { 'cards.teamPins': [{ card: 'failed-deploys' }] }, locked: ['cards.teamPins'] });
  await withServer(async ({ srv, call }) => {
    await srv.fleetPolicyReady;
    assert.equal((await call(ADMIN, '/api/config', { method: 'PUT', body: { cards: { teamPins: [] } } })).status, 403);
    assert.equal((await call(ADMIN, '/api/config', { method: 'PUT', body: { cards: { enabled: false } } })).status, 200, 'the other key isn’t locked');
    assert.deepEqual((await srv.store.getConfig()).cards, { enabled: false, teamPins: [{ card: 'failed-deploys' }] });
  }, { env: { FLEET_POLICY } });
});
