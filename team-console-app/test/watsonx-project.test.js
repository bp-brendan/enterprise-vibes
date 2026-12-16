// Workplane's side of the watsonx.ai project behind Ask. The shared file itself is tested in app/test/watsonx-project.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWatsonxService } from '../src/services/watsonx.js';
import { fakeIamService, PROD_ENV, startServer } from './helpers.js';

const ADMIN = 'admin@corp.example';

test('only an Admin sees, opens or deletes the AI project; the delete is in Activity, and agents have no tool for it', async () => {
  const asked = [];
  const project = { configured: true, id: async () => 'p', afterRefusal: async () => '', status: async (person) => (asked.push(person), { state: 'ready', managed: true }), remove: async () => ({ ok: true }) };
  const srv = await startServer(PROD_ENV, { iamService: { ...fakeIamService(), iamIdFor: () => 'IBMid-1' }, watsonxProject: project });
  const as = (role, method = 'GET') => fetch(`${srv.baseUrl}/api/ai/project`, { method, headers: { Cookie: srv.cookieFor(role === 'admin' ? ADMIN : 'user@corp.example', role) } });
  try {
    for (const method of ['GET', 'DELETE']) assert.equal((await as('user', method)).status, 403);
    assert.equal((await (await as('admin')).json()).project.state, 'ready');
    assert.deepEqual(asked, [{ email: ADMIN, iamId: 'IBMid-1' }]);
    assert.equal((await as('admin', 'DELETE')).status, 200);
    const audit = JSON.stringify(await srv.store.getAuditLog());
    assert.match(audit, /Deleted the AI project behind Ask/);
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
