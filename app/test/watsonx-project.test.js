// The app's own watsonx.ai project (src/watsonxProject.js, the same file in both apps) and the deploy step that makes it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createWatsonxProject } from '../src/watsonxProject.js';
import { createWatsonxClient } from '../src/watsonx.js';
import { createApp } from '../src/server.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const NAME = 'clubhouse-ab12-watsonx';
const PROFILE = 'Profile-11111111-2222-3333-4444-555555555555';
const OWNER = { email: 'owner@workplane.example' };
const CONFIG = { watsonxEnabled: true, watsonxMock: false, watsonxProjectId: '', watsonxProjectName: NAME, watsonxProjectsApi: 'https://wx.example', watsonxProjectsUi: 'https://wx-ui.example', trustedProfileId: PROFILE };
const SECRET = 'cos-hmac-not-for-anyone'; // pragma: allowlist secret

/** A watsonx with projects and members. `hooks.answer(method, path)` may replace an answer with a status. */
function fakeWatsonx({ role = 'admin', pending = true } = {}) {
  const w = { projects: new Map(), calls: [], hooks: {}, seq: 0, record: null };
  w.add = (name = NAME, myRole = role) => {
    const id = `00000000-0000-4000-8000-${String((w.seq += 1)).padStart(12, '0')}`;
    w.projects.set(id, { name, members: myRole ? [{ user_name: PROFILE, id: PROFILE, role: myRole, type: 'profile', state: 'ACTIVE' }] : [] });
    return id;
  };
  const json = (body, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status });
  w.fetch = async (url, o = {}) => {
    const u = new URL(url);
    const method = o.method || 'GET';
    w.calls.push(`${method} ${u.pathname}`);
    const forced = w.hooks.answer?.(method, u.pathname);
    if (forced === 'down') throw new Error('connect ECONNREFUSED');
    if (forced) return new Response(JSON.stringify({ reason: 'forced' }), { status: forced, headers: { 'x-global-transaction-id': 'txn-7' } });
    const member = (p) => p?.members.some((m) => m.id === PROFILE);
    if (u.pathname === '/v2/projects') {
      const all = [...w.projects].filter(([, p]) => member(p)).map(([id, p]) => ({ metadata: { guid: id }, entity: { name: p.name, storage: { properties: { credentials: { admin: { secret_access_key: SECRET } } } } } }));
      const from = Number(u.searchParams.get('bookmark') || 0);
      const size = w.pageSize || 100;
      return json({ resources: all.slice(from, from + size), bookmark: from + size < all.length ? String(from + size) : '' });
    }
    const id = u.pathname.match(/projects\/([0-9a-f-]+)/)?.[1];
    const p = w.projects.get(id);
    if (!p) return json({ reason: 'not found' }, 404);
    if (!member(p)) return json({ reason: 'Authenticated user is not a member of the project' }, 403);
    const mine = p.members.find((m) => m.id === PROFILE).role;
    if (method === 'DELETE') return mine === 'admin' ? (w.projects.delete(id), json(null, 204)) : json({}, 403);
    if (method === 'POST') {
      const [m] = JSON.parse(o.body).members;
      if (mine !== 'admin') return json({}, 403);
      if (!m.id && !pending) return json({ reason: 'id is required' }, 400);
      p.members.push(m);
    }
    return json({ members: p.members });
  };
  w.app = (config = {}, extra = {}) => createWatsonxProject({ ...CONFIG, ...config }, { iamClient: { getAccessToken: async () => 'token' }, fetchImpl: w.fetch, load: async () => w.record, save: async (v) => { w.record = v; }, ...extra });
  return w;
}
const writes = (w) => w.calls.filter((c) => !c.startsWith('GET'));

test('both apps run the same file', async () => {
  const files = await Promise.all(['app', 'team-console-app'].map((a) => fs.readFile(path.join(ROOT, a, 'src/watsonxProject.js'), 'utf8')));
  assert.equal(files[0], files[1]);
});

test('the app finds its project by name, on any page, keeps the ID and asks only once', async () => {
  const w = fakeWatsonx();
  w.pageSize = 1;
  w.add('someone-elses-watsonx');
  w.add(`${NAME}-old`);
  const id = w.add();
  const app = w.app();
  assert.equal(await app.id(), id);
  const calls = w.calls.length;
  assert.equal(await app.id(), id);
  assert.equal(await w.app().id(), id, 'a new instance reads it from the bucket');
  assert.equal(w.calls.length, calls);
  assert.deepEqual(w.record, { id, deletedAt: '' });
});

test('an updated deployment: the app is an Editor of its old project, AI works, and what it cannot do is said', async () => {
  const w = fakeWatsonx({ role: 'editor' });
  const id = w.add();
  const app = w.app();
  assert.equal(await app.id(), id);
  const s = await app.status(OWNER);
  assert.deepEqual([s.state, s.canDelete, s.youAreAdmin], ['ready', false, false]);
  assert.match(s.joinSteps, /Manager role on the IBM Cloud Pak for Data service .* Join as admin/);
  assert.match(s.deleteNote, /Delete it in watsonx/);
  assert.deepEqual(writes(w), [], 'nothing is tried that cannot work');
  await assert.rejects(app.remove(), (e) => e.expose && /refused to delete the AI project \(status 403\)/.test(e.message) && /You can undeploy all the same/.test(e.message) && /Join as admin/.test(e.message));
});

test('the owner becomes an Admin by email alone; if watsonx refuses, the Join as admin step shows, and it is tried once a day', async () => {
  const w = fakeWatsonx();
  const id = w.add();
  const s = await w.app().status(OWNER);
  assert.deepEqual([s.youAreAdmin, s.canDelete, s.joinSteps], [true, true, undefined]);
  assert.deepEqual(w.projects.get(id).members[1], { user_name: OWNER.email, role: 'admin', type: 'user', state: 'PENDING' });
  const no = fakeWatsonx({ pending: false });
  no.add();
  let clock = Date.now();
  const app = no.app({}, { now: () => clock });
  for (let i = 0; i < 3; i += 1) {
    const r = await app.status(OWNER);
    assert.deepEqual([r.state, r.youAreAdmin], ['ready', false]);
    assert.match(r.joinSteps, /^You can't open this project in watsonx yet\. Someone with the Manager role/);
  }
  assert.equal(writes(no).length, 1);
  clock += 25 * 3600_000;
  await app.status(OWNER);
  assert.equal(writes(no).length, 2);
  const early = fakeWatsonx();
  early.add();
  for (const email of ['deployer@ibm-cloud', 'developer@local.enterprise-vibes', '']) assert.equal((await early.app().status({ email })).youAreAdmin, false);
  assert.deepEqual(writes(early), [], 'a launch-link session without a known owner invites nobody');
  // Workplane knows the Admin's IAM ID.
  const ids = fakeWatsonx({ pending: false });
  const p = ids.add();
  assert.equal((await ids.app().status({ ...OWNER, iamId: 'IBMid-1' })).youAreAdmin, true);
  assert.deepEqual([ids.projects.get(p).members[1].id, ids.projects.get(p).members[1].state], ['IBMid-1', 'ACTIVE']);
});

test('deleting it: AI is off and says so, and the project the next deploy makes is picked up', async () => {
  const w = fakeWatsonx();
  const id = w.add();
  let clock = Date.parse('2026-12-16T10:00:00Z');
  const app = w.app({}, { now: () => clock });
  await app.id();
  assert.deepEqual(await app.remove(), { ok: true });
  assert.equal(w.projects.has(id), false);
  await assert.rejects(app.id(), (e) => e.expose && /deleted on 2026-12-16/.test(e.message) && /deploy again/.test(e.message));
  assert.equal((await app.status(OWNER)).state, 'deleted');
  const next = w.add();
  clock += 61_000;
  assert.equal(await app.id(), next);
});

test('never made, deleted in watsonx, or watsonx silent: each says what to do, and silence is never taken for gone', async () => {
  const none = fakeWatsonx();
  const s = await none.app().status(OWNER);
  assert.equal(s.state, 'missing');
  assert.match(s.message, /Deploy again in IBM Cloud Projects/);
  assert.match(s.joinSteps, new RegExp(PROFILE));
  const gone = fakeWatsonx();
  const id = gone.add();
  const app = gone.app();
  await app.id();
  gone.projects.delete(id);
  assert.equal((await app.status(OWNER)).state, 'missing');
  for (const answer of ['down', 401, 429, 500]) {
    const w = fakeWatsonx();
    w.record = { id: w.add() };
    w.hooks.answer = () => answer;
    const a = w.app();
    assert.equal((await a.status(OWNER)).state, 'unknown', `${answer}`);
    assert.equal(await a.afterRefusal(403), '', `${answer}`);
    assert.equal(w.record.id, await a.id(), 'the ID is kept');
    const fresh = fakeWatsonx();
    fresh.hooks.answer = () => answer;
    await assert.rejects(fresh.app().id(), (e) => e.expose && /can't reach its watsonx.ai project right now/.test(e.message));
  }
  const refusing = fakeWatsonx();
  refusing.add();
  refusing.hooks.answer = (m) => (m === 'DELETE' ? 500 : undefined);
  const r = refusing.app();
  await assert.rejects(r.remove(), (e) => e.expose && /status 500, transaction ID txn-7/.test(e.message) && /still there/.test(e.message) && /You can undeploy all the same/.test(e.message) && /Join as admin/.test(e.message));
  assert.equal((await r.status(OWNER)).state, 'ready', 'still there');
  // An error, but the project is gone: that's a delete.
  const odd = fakeWatsonx();
  const oddId = odd.add();
  odd.hooks.answer = (m) => (m === 'DELETE' ? (odd.projects.delete(oddId), 500) : undefined);
  assert.deepEqual(await odd.app().remove(), { ok: true });
});

test('a project the owner chose is used as it is and never deleted or changed; AI off has no project', async () => {
  const w = fakeWatsonx();
  const app = w.app({ watsonxProjectId: 'chosen' });
  assert.equal(await app.id(), 'chosen');
  assert.equal((await app.status(OWNER)).managed, false);
  await assert.rejects(app.remove(), /isn't deleted here/);
  assert.equal(await w.app({ watsonxEnabled: false }).status(OWNER), null);
  assert.deepEqual(w.calls, []);
});

test('an AI request follows the project: made again since, it is retried there; gone, the person is told', async () => {
  const w = fakeWatsonx();
  const first = w.add();
  const used = [];
  const project = w.app();
  const storage = { getTokenUsage: async () => ({ totalTokens: 0 }), addTokenUsage: async () => ({}) };
  const client = createWatsonxClient({ ...CONFIG, watsonxUrl: 'https://ml.example', watsonxMonthlyTokenLimit: 300000 }, {
    storage, project, iamClient: { getAccessToken: async () => 'token' },
    fetchImpl: async (_url, o) => {
      const { project_id: id } = JSON.parse(o.body);
      used.push(id);
      return w.projects.has(id) ? new Response(JSON.stringify({ choices: [{ message: { content: '```html\n<p>new</p>\n```' }, finish_reason: 'stop' }] })) : new Response('{"errors":[{"code":"not_authorized"}]}', { status: 403 });
    }
  });
  const ask = () => client.generateEdit({ prompt: 'x', filePath: 'a.html', fileContent: '<p>old</p>' });
  assert.equal((await ask()).mocked, false);
  w.projects.delete(first);
  const second = w.add();
  await ask();
  assert.deepEqual(used, [first, first, second]);
  w.projects.delete(second);
  await assert.rejects(ask(), (e) => e.statusCode === 503 && /has no watsonx.ai project/.test(e.message));
});

test('the studio: only its owner reads or deletes the AI project, and no key of it leaves the server', async () => {
  const w = fakeWatsonx();
  const id = w.add();
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ev-wx-'));
  const app = createApp({ ...CONFIG, localDataDir: dir, storageMode: 'local', bootstrapToken: 'launch-token-for-this-test', bootstrapTokenIssuedAt: new Date().toISOString(), allowInsecureDev: false }, { fetchImpl: w.fetch, iamClient: { getAccessToken: async () => 'token', isTrustedProfileReady: async () => true, getAuthMethod: () => 'test' } });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  try {
    assert.equal((await fetch(`${base}/api/ai-project`)).status, 401);
    const login = await fetch(`${base}/auth/bootstrap`, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: base }, body: 'token=launch-token-for-this-test' });
    assert.equal(login.status, 303, await login.clone().text());
    const headers = { Cookie: login.headers.get('set-cookie').split(';')[0], Origin: base };
    const res = await fetch(`${base}/api/ai-project`, { headers });
    const text = await res.text();
    assert.equal(res.status, 200, text);
    assert.equal(JSON.parse(text).project.state, 'ready');
    assert.ok(!text.includes(SECRET) && !JSON.stringify(w.record).includes(SECRET));
    assert.equal((await fetch(`${base}/api/ai-project`, { method: 'DELETE', headers })).status, 200);
    assert.equal(w.projects.has(id), false);
  } finally {
    app.server.closeAllConnections();
    await new Promise((r) => app.server.close(r));
    await fs.rm(dir, { recursive: true, force: true });
  }
});

/** Runs the deploy step with a stub curl that answers from a list, and records what it was asked. */
async function deployStep(answers) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ev-step-'));
  await fs.writeFile(path.join(dir, 'answers'), answers.map(([status, body = '', exit = 0]) => `${status}\t${exit}\t${body}`).join('\n') + '\n');
  await fs.writeFile(path.join(dir, 'sleep'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  await fs.writeFile(path.join(dir, 'curl'), `#!/bin/sh
cat >> "${dir}/stdin"
echo "$*" >> "${dir}/args"
n=$(wc -l < "${dir}/args" | tr -d ' ')
line=$(sed -n "\${n}p" "${dir}/answers")
[ -n "$line" ] || line=$(tail -n 1 "${dir}/answers")
while [ $# -gt 0 ]; do [ "$1" = -o ] && out=$2; shift; done
printf '%s' "$line" | cut -f 3 > "$out"
printf '%s' "$line" | cut -f 1 | tr -d '\\n'
exit "$(printf '%s' "$line" | cut -f 2)"
`, { mode: 0o755 });
  const result = await new Promise((resolve) => {
    execFile('/bin/sh', [path.join(ROOT, 'modules/watsonx-project/scripts/ensure-project.sh')], { env: { PATH: `${dir}:${process.env.PATH}`, API: 'https://wx.example', UI: 'https://wx-ui.example', PROJECT_NAME: NAME, PROFILE_ID: PROFILE, PROFILE_NAME: 'studio-profile', IAM_TOKEN: 'Bearer very-secret', PROJECT: '{"name":"x"}', MEMBERS: '{"members":[]}', MEMBER_UPDATE: '{"members":[1]}' } }, (err, stdout, stderr) => resolve({ code: err ? err.code : 0, out: stdout + stderr }));
  });
  const args = (await fs.readFile(path.join(dir, 'args'), 'utf8')).trim().split('\n');
  const stdin = await fs.readFile(path.join(dir, 'stdin'), 'utf8');
  await fs.rm(dir, { recursive: true, force: true });
  return { ...result, args, stdin, asked: args.map((a) => a.match(/-X (\w+) https:\/\/wx\.example(\S+)/).slice(1).join(' ')) };
}
const ID = 'b2549f22-7565-4193-9434-9b77e15757cc';
const MADE = [201, `{"location":"/v2/projects/${ID}","transaction_detail":{"id":"dcff12a9-3f9e-4d10-b4c4-f121f681d81b"}}`];

const TAKEN = [400, '{"reason":"Project name is not unique"}'];
const LIST = [200, JSON.stringify({ resources: [{ metadata: { guid: 'x' }, entity: { name: `${NAME}-2` } }, { metadata: { guid: ID }, entity: { name: NAME, storage: { properties: { key: SECRET } } } }] })];
const AS = (role, id = PROFILE) => [200, JSON.stringify({ members: [{ id, user_name: id, role }] })];

test('the deploy step makes the project once with the app as Admin, and never fails the deploy', async () => {
  const cases = [
    ['new', [MADE, [200, '{}']], 2, /is ready\.$/],
    ['there already, the app an Admin', [TAKEN, LIST, AS('admin')], 3, /is there already, with the app as Admin\.$/],
    ['an older project: the app becomes Admin', [TAKEN, LIST, AS('editor'), [200]], 4, /app is now an Admin of it/],
    ['an older project the app was never added to', [TAKEN, LIST, AS('viewer', 'Profile-other'), [200]], 4, /app is now an Admin of it/],
    ['an older project on the second page', [TAKEN, [200, '{"resources":[{"metadata":{"guid":"x"},"entity":{"name":"other"}}],"bookmark":"a b"}'], LIST, AS('admin')], 4, /app as Admin\.$/],
    ['an older project, refused', [TAKEN, LIST, AS('editor'), [403, '{"reason":"no"}']], 4, /couldn't be made an Admin of it \(HTTP 403/],
    ['an older project, another deployer', [TAKEN, [200, '{"resources":[]}']], 2, /isn't a member of it, so the app's role in it stays as it is/],
    ['an older project, no list', [TAKEN, [500, 'x']], 2, /is there already/],
    ['another 400', [[400, '{"reason":"storage is invalid"}']], 1, /WARNING: .*storage is invalid/],
    ['not allowed', [[403, '{"reason":"no"}']], 1, /WARNING: .*Administrator and Manager on the Object Storage instance/],
    ['no answer in time: may exist, so no second try', [['000', '', 28]], 1, /WARNING: .*didn't confirm.*Join as admin/],
    ['no connection, then fine', [['000', '', 7], MADE, [200, '{}']], 3, /is ready\.$/],
    ['too many requests for ever', [[429]], 3, /WARNING/],
    ['a profile not known yet', [MADE, [400, 'not yet'], [400, 'not yet'], [200]], 4, /is ready\.$/],
    ['never added: removed again', [MADE, ...Array(6).fill([400, 'bad profile']), [204]], 8, /WARNING: .*bad profile.*removed again/],
    ['never added, not removed either', [MADE, ...Array(6).fill([400, 'bad profile']), [500]], 8, /WARNING: .*Join as admin, and adds the trusted profile studio-profile/]
  ];
  for (const [name, answers, calls, says] of cases) {
    const r = await deployStep(answers);
    assert.equal(r.code, 0, name);
    assert.equal(r.asked.length, calls, `${name}: ${r.asked}`);
    assert.match(r.out.trim(), says, name);
    assert.ok(!r.out.includes(SECRET), 'no key of the project in the log');
    assert.ok(r.args.every((a) => /--connect-timeout \d+ -m \d+/.test(a)), 'every call has a time limit');
    assert.ok(!r.args.join().includes('very-secret') && !r.out.includes('very-secret') && r.stdin.includes('very-secret'), 'the token goes over stdin only');
  }
  const r = await deployStep([MADE, [200]]);
  assert.deepEqual(r.asked, ['POST /transactional/v2/projects?verify_unique_name=true', `POST /v2/projects/${ID}/members`]);
});

test('nothing in Terraform deletes the project or reads it: only the script asks watsonx, and only when deploying', async () => {
  const tf = await fs.readFile(path.join(ROOT, 'modules/watsonx-project/main.tf'), 'utf8');
  assert.doesNotMatch(tf, /when\s*=\s*destroy|restapi_object|data "http"/);
  for (const f of ['solutions/quickstart/main.tf', 'modules/team-console-core/main.tf']) {
    const s = await fs.readFile(path.join(ROOT, f), 'utf8');
    assert.match(s, /create_watsonx_ai_project\s+= false/);
    assert.match(s, /from = restapi_object\.watsonx_project_released\s+lifecycle \{\s+destroy = false/);
  }
});
