// Workplane's side of the watsonx.ai project behind Ask. The shared file itself is tested in app/test/watsonx-project.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWatsonxService } from '../src/services/watsonx.js';
import { fakeIamService, PROD_ENV, startServer } from './helpers.js';

const ADMIN = 'admin@corp.example';

test('only an Admin sees, joins or deletes the AI project, after a real sign-in and a fresh check; both are in Activity', async () => {
  const asked = [];
  const project = { configured: true, id: async () => 'p', afterRefusal: async () => '', status: async (person) => (asked.push(person), { state: 'ready', managed: true }), addMe: async (person) => (asked.push(person), { ok: true }), remove: async () => ({ ok: true }) };
  const srv = await startServer(PROD_ENV, { iamService: { ...fakeIamService(), iamIdFor: () => 'IBMid-1' }, watsonxProject: project });
  const call = (cookie, method = 'GET') => fetch(`${srv.baseUrl}/api/ai/project`, { method, headers: { Cookie: cookie, 'Content-Type': 'application/json' }, ...(method === 'POST' ? { body: '{}' } : {}) });
  const cookie = (extra) => srv.auth.buildSessionCookieHeader({ email: ADMIN, name: 'Ada', initials: 'A', role: 'admin', method: 'appid-oidc', ep: 0, ...extra }, false).split(';')[0];
  try {
    for (const method of ['GET', 'POST', 'DELETE']) assert.equal((await call(srv.cookieFor('user@corp.example', 'user'), method)).status, 403, method);
    const launch = cookie({ method: 'bootstrap-launch-url' });
    assert.equal((await call(launch)).status, 200);
    assert.equal((await call(launch, 'POST')).status, 403, 'a launch link is not a sign-in');
    assert.deepEqual(asked, [null]);
    assert.equal((await call(cookie())).status, 200);
    assert.equal((await call(cookie(), 'POST')).status, 200);
    assert.deepEqual(asked.slice(1), [{ email: ADMIN, iamId: 'IBMid-1' }, { email: ADMIN, iamId: 'IBMid-1' }]);
    assert.equal((await call(cookie(), 'DELETE')).status, 200);
    const audit = JSON.stringify(await srv.store.getAuditLog());
    assert.match(audit, /Deleted the AI project behind Ask/);
    assert.match(audit, /Became an Admin of the AI project behind Ask/);
  } finally {
    await srv.close();
  }
});

test('Ask names the project the app found, follows it when it was made again, and says what to do when it is gone', async () => {
  let current = 'one';
  const used = [];
  const project = { configured: true, id: async () => 'one', afterRefusal: async () => { if (!current) throw Object.assign(new Error('Deploy again'), { statusCode: 503, expose: true }); return current; } };
  const service = createWatsonxService({ watsonxEnabled: true, watsonxMock: false, watsonxProjectId: '', watsonxUrl: 'https://ml.example', watsonxModelId: 'ibm/granite-4-h-small', watsonxMonthlyTokenLimit: 300000 }, {
    project,
    iamClient: { isConfigured: () => true, getAccessToken: async () => 'token' },
    store: { getTokenUsage: async () => ({ totalTokens: 0, byUser: {} }), addTokenUsage: async () => ({}) },
    fetchImpl: async (_url, o) => { const id = JSON.parse(o.body).project_id; used.push(id); return id === 'two' ? new Response(JSON.stringify({ choices: [{ message: { content: 'hello' } }] })) : new Response('{}', { status: 403 }); }
  });
  const ask = () => service.chat({ prompt: 'hi', email: ADMIN, contextData: { consoleConfig: {}, projects: [], apps: [] } });
  current = 'two';
  assert.equal((await ask()).reply, 'hello');
  assert.deepEqual(used, ['one', 'two']);
  current = '';
  await assert.rejects(ask(), /Deploy again/);
});
