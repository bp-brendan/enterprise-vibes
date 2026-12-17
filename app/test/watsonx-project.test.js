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
const CONFIG = { watsonxEnabled: true, watsonxMock: false, watsonxProjectId: '', watsonxProjectName: NAME, watsonxProjectsApi: 'https://wx.example', watsonxProjectsUi: 'https://wx-ui.example', trustedProfileId: PROFILE, watsonxStorageGuid: 'cos-1', watsonxRuntimeGuid: 'rt-1' };
const SECRET = 'cos-hmac-not-for-anyone'; // pragma: allowlist secret

/** A watsonx with projects and members. `hooks.answer(method, path)` may replace an answer with a status. */
function fakeWatsonx({ role = 'admin', pending = true } = {}) {
  const w = { projects: new Map(), calls: [], hooks: {}, seq: 0, record: null };
  w.add = (name = NAME, myRole = role, storage = 'cos-1', runtime = 'rt-1') => {
    const id = `00000000-0000-4000-8000-${String((w.seq += 1)).padStart(12, '0')}`;
    w.projects.set(id, { name, storage, runtime, members: myRole ? [{ user_name: PROFILE, id: PROFILE, role: myRole, type: 'profile', state: 'ACTIVE' }] : [] });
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
      const all = [...w.projects].filter(([, p]) => member(p)).map(([id, p]) => ({ metadata: { guid: id }, entity: { name: p.name, compute: [{ type: 'machine_learning', guid: p.runtime }], storage: { guid: p.storage, properties: { credentials: { admin: { secret_access_key: SECRET } } } } } }));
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

test('an update goes on with the ID it used before, also when watsonx refuses to list or describe projects', async () => {
  for (const listing of [403, 401, 500, 'down', undefined]) {
    const w = fakeWatsonx({ role: 'editor' });
    const id = w.add();
    w.hooks.answer = (_m, p) => (p === '/v2/projects' ? listing : undefined);
    const app = w.app({ watsonxKnownProjectId: id });
    assert.equal(await app.id(), id, `${listing}`);
    assert.deepEqual(w.calls, [], 'without asking watsonx at all');
    assert.equal((await app.status(OWNER)).state, 'ready');
    assert.equal(await app.afterRefusal(403), '');
    assert.equal(await w.app().id(), id, 'and it is kept in the bucket');
  }
  // The same without the ID: this is what an update must not depend on.
  const w = fakeWatsonx();
  w.add();
  w.hooks.answer = () => 403;
  await assert.rejects(w.app().id(), /can't reach its watsonx.ai project/);
});

test('once the old project is gone, the known ID is not used again', async () => {
  const w = fakeWatsonx();
  const id = w.add();
  let clock = Date.now();
  const app = w.app({ watsonxKnownProjectId: id }, { now: () => clock });
  await app.id();
  await app.remove();
  await assert.rejects(w.app({ watsonxKnownProjectId: id }).id(), /was deleted on/);
  const next = w.add();
  clock += 61_000;
  assert.equal(await app.id(), next);
  assert.equal(await w.app({ watsonxKnownProjectId: id }).id(), next);
  // Nor after the new one is deleted too: the app then waits for the next one.
  await app.remove();
  const later = w.app({ watsonxKnownProjectId: id });
  assert.equal((await later.status(OWNER)).state, 'deleted');
  const third = w.add();
  assert.equal(await w.app({ watsonxKnownProjectId: id }).id(), third);
});

test('the old project was deleted in watsonx, so the app never heard: it moves to the one a renewing deploy made', async () => {
  for (const says of [403, 404]) {
    const w = fakeWatsonx();
    const old = w.add();
    const app = w.app({ watsonxKnownProjectId: old });
    assert.equal(await app.id(), old);
    w.projects.delete(old);
    w.hooks.answer = (_m, p) => (p.includes(old) ? says : undefined);
    const next = w.add();
    assert.equal(await app.afterRefusal(403), next, `${says}`);
    assert.equal(await w.app({ watsonxKnownProjectId: old }).id(), next, 'also after a restart');
  }
});

test('it takes only the project with this name, storage and runtime, and never guesses between two', async () => {
  for (const other of [['cos-2', 'rt-1'], ['cos-1', 'rt-2']]) {
    const w = fakeWatsonx();
    w.add(NAME, 'admin', ...other);
    const s = await w.app().status(OWNER);
    assert.deepEqual([s.state, s.canDelete], ['missing', undefined]);
    assert.match(s.message, /uses other storage or another watsonx.ai Runtime/);
    const mine = w.add();
    assert.equal(await w.app().id(), mine);
  }
  const two = fakeWatsonx();
  const ids = [two.add(), two.add()];
  await assert.rejects(two.app().id(), (e) => e.expose && ids.every((x) => e.message.includes(x)) && /doesn't guess/.test(e.message));
  assert.equal(two.record, null);
});

test('an updated deployment: the app is an Editor of its old project, AI works, and what it cannot do is said', async () => {
  const w = fakeWatsonx({ role: 'editor' });
  const id = w.add();
  const app = w.app();
  assert.equal(await app.id(), id);
  const s = await app.status(OWNER);
  assert.deepEqual([s.state, s.canDelete, s.youAreAdmin, s.canAddYou], ['ready', false, false, false]);
  assert.match(s.joinSteps, /Manager role on the IBM Cloud Pak for Data service .* Join as admin/);
  assert.match(s.deleteNote, /Delete it in watsonx/);
  await assert.rejects(app.remove(), (e) => e.expose && /refused to delete the AI project \(status 403\)/.test(e.message) && /You can undeploy all the same/.test(e.message) && /Join as admin/.test(e.message));
  assert.equal(w.record.id, id);
});

test('the owner is offered a place and added only when they ask; if watsonx refuses, the Join as admin steps show', async () => {
  const w = fakeWatsonx();
  const id = w.add();
  const app = w.app();
  const s = await app.status(OWNER);
  assert.deepEqual([s.youAreAdmin, s.canAddYou, s.canDelete], [false, true, true]);
  assert.match(s.offer, /The studio can add owner@workplane\.example/);
  assert.deepEqual(writes(w), [], 'looking changes nothing');
  assert.deepEqual(await app.addMe(OWNER), { ok: true });
  assert.deepEqual(w.projects.get(id).members[1], { user_name: OWNER.email, role: 'admin', state: 'PENDING', type: 'user' });
  assert.deepEqual([(await app.status(OWNER)).youAreAdmin, (await app.status(OWNER)).canAddYou], [true, false]);
  await app.addMe(OWNER);
  assert.equal(writes(w).length, 1, 'not added twice');
  assert.deepEqual([(await app.status()).canAddYou, /be an Admin of it/.test((await app.status()).joinSteps)], [false, true], 'nobody real signed in: no offer');
  const no = fakeWatsonx({ pending: false });
  no.add();
  await assert.rejects(no.app().addMe(OWNER), (e) => e.expose && /didn't add you \(status 400\)/.test(e.message) && /Join as admin/.test(e.message));
  // Workplane knows the Admin's IAM ID.
  const ids = fakeWatsonx({ pending: false });
  const p = ids.add();
  await ids.app().addMe({ ...OWNER, iamId: 'IBMid-1' });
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
  await assert.rejects(app.id(), (e) => e.expose && /deleted on 2026-12-16/.test(e.message) && /renew_ai_project/.test(e.message));
  assert.equal((await app.status(OWNER)).state, 'deleted');
  const next = w.add();
  clock += 61_000;
  assert.equal(await app.id(), next);
});

test('never made, deleted in watsonx, or watsonx silent: each says what to do, and silence is never taken for gone', async () => {
  const none = fakeWatsonx();
  const s = await none.app().status(OWNER);
  assert.equal(s.state, 'missing');
  assert.match(s.message, /change the hidden input renew_ai_project to any new value and deploy/);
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
  // 403 is not "gone": nothing is forgotten, and a refused delete is never recorded as one.
  const closed = fakeWatsonx();
  const closedId = closed.add();
  const c = closed.app();
  await c.id();
  closed.hooks.answer = (_m, p) => (p.includes(closedId) ? 403 : undefined);
  closed.projects.get(closedId).name = 'not listed under its name';
  const seen = await c.status(OWNER);
  assert.deepEqual([seen.state, closed.record.id], ['unknown', closedId]);
  assert.match(seen.message, /doesn't let the studio see its AI project/);
  await assert.rejects(c.remove(), /refused to delete the AI project \(status 403/);
  assert.deepEqual([closed.record.id, closed.record.deletedAt], [closedId, '']);
  // But when another one is there for it, that's used.
  const fresh = closed.add();
  assert.equal(await c.afterRefusal(403), fresh);
  const refusing = fakeWatsonx();
  refusing.add();
  refusing.hooks.answer = (m) => (m === 'DELETE' ? 500 : undefined);
  const r = refusing.app();
  await assert.rejects(r.remove(), (e) => e.expose && /status 500, transaction ID txn-7/.test(e.message) && /You can undeploy all the same/.test(e.message) && /Join as admin/.test(e.message));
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
    assert.equal(JSON.parse(text).project.canAddYou, false, 'a launch link is not a sign-in');
    const join = (cookie) => fetch(`${base}/api/ai-project`, { method: 'POST', headers: { Cookie: cookie, Origin: base, 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal((await join(headers.Cookie)).status, 403);
    const signedIn = (session) => app.auth.buildSessionCookieHeader({ email: 'typed@workplane.example', ep: 0, method: 'appid-oidc', ...session }, false).split(';')[0];
    await app.storage.claimOwner('typed@workplane.example');
    app.auth.setOwnerCache('typed@workplane.example');
    assert.equal((await join(signedIn({ idp: 'cloud_directory' }))).status, 403, 'an address typed into the studio');
    assert.equal((await join(signedIn({ idp: 'google' }))).status, 200, 'Google vouches for it');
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
async function deployStep(answers, env = {}) {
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
    execFile('/bin/sh', [path.join(ROOT, 'modules/watsonx-project/scripts/ensure-project.sh')], { env: { PATH: `${dir}:${process.env.PATH}`, API: 'https://wx.example', UI: 'https://wx-ui.example', PROJECT_NAME: NAME, PROFILE_ID: PROFILE, PROFILE_NAME: 'studio-profile', IAM_TOKEN: 'Bearer very-secret', PROJECT: '{"name":"x"}', MEMBERS: '{"members":[]}', MEMBER_UPDATE: '{"members":[1]}', STORAGE_GUID: 'cos-1', RUNTIME_GUID: 'rt-1', COMPUTE: '{"compute":[]}', ...env } }, (err, stdout, stderr) => resolve({ code: err ? err.code : 0, out: stdout + stderr }));
  });
  const args = (await fs.readFile(path.join(dir, 'args'), 'utf8')).trim().split('\n');
  const stdin = await fs.readFile(path.join(dir, 'stdin'), 'utf8');
  await fs.rm(dir, { recursive: true, force: true });
  return { ...result, args, stdin, asked: args.map((a) => (a.match(/-X (\w+) https:\/\/wx\.example(\S+)/) || ['', 'other', a]).slice(1).join(' ')) };
}
const ID = 'b2549f22-7565-4193-9434-9b77e15757cc';
const MADE = [201, `{"location":"/v2/projects/${ID}","transaction_detail":{"id":"dcff12a9-3f9e-4d10-b4c4-f121f681d81b"}}`];

const TAKEN = [400, '{"reason":"Project name is not unique"}'];
const listOf = (storage = 'cos-1', runtime = 'rt-1') => [200, JSON.stringify({ resources: [{ metadata: { guid: 'x' }, entity: { name: `${NAME}-2` } }, { metadata: { guid: ID }, entity: { name: NAME, compute: [{ guid: runtime }], storage: { guid: storage, properties: { key: SECRET } } } }] })];
const LIST = listOf();
const AS = (role, id = PROFILE) => [200, JSON.stringify({ members: [{ id, user_name: id, role }] })];
const NONE = [200, '{"resources":[]}'];
const TWO = [200, JSON.stringify({ resources: [1, 2].map((n) => ({ metadata: { guid: `p${n}` }, entity: { name: NAME } })) })];
const CREATE = 'POST /transactional/v2/projects?verify_unique_name=true';
const makes = (r) => r.asked.filter((a) => a === CREATE).length;

test('the deploy step looks first, makes the project once with the app as Admin, and never fails the deploy', async () => {
  const cases = [
    ['new', [NONE, MADE, [200, '{}']], 3, /was made and is ready\.$/],
    ['there already, the app an Admin', [LIST, AS('admin')], 2, /is there already, with the app as Admin\.$/],
    ['an older project: the app becomes Admin', [LIST, AS('editor'), [200]], 3, /app is now an Admin of it/],
    ['an older project the app was never added to', [LIST, AS('viewer', 'Profile-other'), [200]], 3, /app is now an Admin of it/],
    ['an older project on the second page', [[200, '{"resources":[{"metadata":{"guid":"x"},"entity":{"name":"other"}}],"bookmark":"a b"}'], LIST, AS('admin')], 3, /app as Admin\.$/],
    ['an older project, refused', [LIST, AS('editor'), [403, '{"reason":"no"}']], 3, /couldn't be made an Admin of it \(HTTP 403/],
    ['an older project, another deployer', [NONE, TAKEN], 2, /isn't a member of it.*nothing was changed/],
    ['same name, other storage', [listOf('cos-2'), TAKEN], 2, /other storage, so nothing was changed/],
    ['two with this name', [TWO], 1, /WARNING: There are several/],
    ['another runtime: connected', [listOf('cos-1', 'rt-2'), [200], AS('admin')], 3, /now with this deployment's watsonx.ai Runtime, with the app as Admin/],
    ['an expired sign-in', [[401, '{}'], [401, '{}']], 2, /WARNING: .*sign-in had expired.*renew_ai_project to any new value and deploy/],
    ['no list: a first deploy still gets its project', [[500, 'x'], [500, 'x'], [500, 'x'], MADE, [200]], 5, /couldn't be listed \(HTTP 500\)[^]*was made and is ready\.$/],
    ['a list that is no list', [[200, 'x'], MADE, [200]], 3, /couldn't be listed \(an answer that can't be read\)[^]*is ready\.$/],
    ['no list at first, then one', [['000', '', 28], LIST, AS('admin')], 3, /with the app as Admin\.$/],
    ['no list, and the name is taken', [[403], TAKEN], 2, /is there already\. The app's role in it wasn't checked/],
    ['found before the list broke off', [[200, LIST[1].replace(/}$/, ',"bookmark":"b"}')], [403], AS('admin')], 3, /with the app as Admin\.$/],
    ['another 400', [NONE, [400, '{"reason":"storage is invalid"}']], 2, /WARNING: .*storage is invalid/],
    ['not allowed', [NONE, [403, '{"reason":"no"}']], 2, /WARNING: .*Administrator and Manager on the Object Storage instance/],
    ['no answer in time: may exist, so no second try', [NONE, ['000', '', 28]], 2, /WARNING: .*didn't confirm.*Join as admin/],
    ['no connection, then fine', [NONE, ['000', '', 7], MADE, [200, '{}']], 4, /is ready\.$/],
    ['too many requests for ever', [[429]], 6, /WARNING/],
    ['a profile not known yet', [NONE, MADE, [400, 'not yet'], [400, 'not yet'], [200]], 5, /is ready\.$/],
    ['never added: removed again', [NONE, MADE, ...Array(6).fill([400, 'bad profile']), [204]], 9, /WARNING: .*bad profile.*removed again/],
    ['never added, not removed either', [NONE, MADE, ...Array(6).fill([400, 'bad profile']), [500]], 9, /WARNING: .*Join as admin, and adds the trusted profile studio-profile/]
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
  const script = await fs.readFile(path.join(ROOT, 'modules/watsonx-project/scripts/ensure-project.sh'), 'utf8');
  assert.doesNotMatch(script, /\/tmp\//, 'nothing is run from a shared folder');
  const r = await deployStep([NONE, MADE, [200]]);
  assert.deepEqual(r.asked, ['GET /v2/projects?limit=100', CREATE, `POST /v2/projects/${ID}/members`]);
});

test('an earlier release left the project ID: the step works on that one and makes no other, unless watsonx says it is gone', async () => {
  const OLD = '7d3c1c5e-0000-4000-8000-000000000001';
  const one = (runtime = 'rt-1') => [200, JSON.stringify({ metadata: { guid: OLD }, entity: { name: NAME, compute: [{ guid: runtime }], storage: { guid: 'cos-1', properties: { key: SECRET } } } })];
  const cases = [
    ['the app an Admin', [one(), AS('admin')], 2, 0, /with the app as Admin\.$/],
    ['the app becomes Admin', [one(), AS('editor'), [200]], 3, 0, /app is now an Admin of it/],
    ['refused', [one(), AS('editor'), [403, '{"reason":"no"}']], 3, 0, /couldn't be made an Admin of it \(HTTP 403/],
    ['another runtime', [one('rt-2'), [200], AS('admin')], 3, 0, /now with this deployment's watsonx.ai Runtime/],
    ['another deployer, or gone', [[403, '{}']], 1, 0, /couldn't be checked \(HTTP 403\).*no new one was made.*Join as admin.*studio-profile as Admin/],
    ['an expired sign-in', [[401, '{}']], 1, 0, /WARNING: .*HTTP 401.*no new one was made.*renew_ai_project/],
    ['watsonx down', [[503]], 3, 0, /WARNING: .*HTTP 503.*no new one was made.*renew_ai_project/],
    ['no answer', [['000', '', 28]], 3, 0, /WARNING: .*HTTP 000.*no new one was made/],
    ['deleted, then renewed', [[404, '{}'], NONE, MADE, [200]], 4, 1, /no longer exists\.\n.*was made and is ready\.$/],
    ['deleted and renewed before', [[404, '{}'], LIST, AS('admin')], 3, 0, /with the app as Admin\.$/]
  ];
  for (const [name, answers, calls, made, says] of cases) {
    const r = await deployStep(answers, { KNOWN_PROJECT_ID: OLD });
    assert.equal(r.code, 0, name);
    assert.deepEqual([r.asked.length, makes(r)], [calls, made], `${name}: ${r.asked}`);
    assert.equal(r.asked[0], `GET /v2/projects/${OLD}`);
    assert.match(r.out.trim(), says, name);
    assert.ok(!r.out.includes(SECRET) && !r.out.includes('very-secret') && !r.args.join().includes('very-secret'), name);
    assert.ok(r.args.every((a) => /--connect-timeout \d+ -m \d+/.test(a)), name);
  }
});

test('an app update does not run the step, and both solutions hand it the ID they already know', async () => {
  const tf = await fs.readFile(path.join(ROOT, 'modules/watsonx-project/main.tf'), 'utf8');
  const triggers = tf.match(/triggers_replace = \{([^}]*)\}/)[1].match(/\w+(?=\s*=)/g);
  assert.deepEqual(triggers, ['name', 'storage', 'runtime', 'profile', 'renew'], 'nothing that a new release changes');
  for (const d of ['solutions/quickstart', 'modules/team-console-core']) {
    const s = await fs.readFile(path.join(ROOT, d, 'main.tf'), 'utf8');
    const call = s.match(/module "watsonx_project" \{[^]*?\n\}/)[0];
    assert.match(call, /known_project_id\s+= local\.watsonx_known_project_id/);
    assert.doesNotMatch(call, /effective_image/);
    assert.match(s, /"WATSONX_KNOWN_PROJECT_ID"\s+value = local\.watsonx_known_project_id/);
  }
});

test('Terraform holds nothing of the project; only an undeploy tries to delete it, and that can never fail or run on an update', async () => {
  const read = (f) => fs.readFile(path.join(ROOT, f), 'utf8');
  const code = async (f) => (await read(f)).replace(/^\s*#.*$/gm, '');
  assert.doesNotMatch(await code('modules/watsonx-project/main.tf'), /when\s*=\s*destroy|restapi_object|data "http"|timestamp\(\)/);
  // A destroy-time provisioner also runs on replacement, so nothing may replace this one. ci/tftest/check_cleanup.sh runs it.
  const cleanup = await code('modules/watsonx-project/cleanup/main.tf');
  assert.match(cleanup, /when\s+= destroy\s+on_failure = continue/);
  assert.doesNotMatch(cleanup, /triggers_replace|replace_triggered_by|count|for_each|token|key\b/i);
  for (const f of ['solutions/quickstart/main.tf', 'modules/team-console-core/main.tf']) {
    const s = await read(f);
    assert.match(s, /create_watsonx_ai_project\s+= false/);
    assert.match(s, /from = restapi_object\.watsonx_project_released\s+lifecycle \{\s+destroy = false/);
    const call = s.match(/module "watsonx_project_cleanup" \{[^]*?\n\}/)[0];
    assert.doesNotMatch(call, /count|for_each|token/);
    assert.match(call, /managed\s+= local\.create_watsonx_ai\n/, "never the owner's own project");
    for (const after of ['module.watsonx_ai', 'module.watsonx_project', 'ibm_resource_instance.cos', '_watsonx|watsonx_access', 'ibm_iam_trusted_profile_link']) assert.match(call.split('depends_on')[1], new RegExp(after), `${f}: before ${after}`);
  }
});
