import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { errorPayload, MEMBER_UPSTREAM_MESSAGE, upstreamDetails, upstreamError } from '../src/upstream.js';
import { createWatsonxService } from '../src/services/watsonx.js';
import { fakeIamService, PROD_ENV, startServer } from './helpers.js';

const ADMIN = 'admin@corp.example';
const USER = 'user@corp.example';

function ibmResponse(status, body, headers = {}) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

test('upstreamDetails reads IBM transaction and request IDs from headers or the error body', () => {
  const fromHeaders = upstreamDetails('IAM Access Groups', ibmResponse(500, '', { 'Transaction-Id': 'txn-123', 'X-Request-Id': 'req-456' }));
  assert.deepEqual(fromHeaders, { service: 'IAM Access Groups', status: 500, transactionId: 'txn-123', requestId: 'req-456' });
  const global = upstreamDetails('watsonx.ai', ibmResponse(503, ''), JSON.stringify({ trace: 'abc123trace' }));
  assert.equal(global.transactionId, 'abc123trace');
  assert.equal(upstreamDetails('x', ibmResponse(500, '', { 'x-global-transaction-id': 'g-1' })).transactionId, 'g-1');
  // Odd values are dropped, not echoed.
  assert.equal(upstreamDetails('x', ibmResponse(500, '', { 'transaction-id': '<script>' })).transactionId, '');
  assert.equal(upstreamDetails('x', ibmResponse(500, 'not json'), 'not json').requestId, '');
});

test('errorPayload: Admins get upstream status and IDs, members a quiet message', () => {
  const err = upstreamError('IBM Cloud Projects', ibmResponse(500, '', { 'transaction-id': 'txn-9' }), { message: 'Projects failed (500)' });
  assert.equal(err.statusCode, 502);
  const admin = errorPayload(err, { admin: true });
  assert.equal(admin.status, 502);
  assert.deepEqual(admin.body, { error: 'Projects failed. Try again in a minute.', transactionId: 'txn-9', upstream: { service: 'IBM Cloud Projects', status: 500, transactionId: 'txn-9', requestId: '' } });
  const member = errorPayload(err, { admin: false });
  assert.deepEqual(member.body, { error: MEMBER_UPSTREAM_MESSAGE, transactionId: 'txn-9' });
  // A 4xx from upstream can pass through as our status.
  assert.equal(upstreamError('IAM', ibmResponse(409, ''), { statusCode: 409 }).statusCode, 409);
});

test('watsonx.ai failures keep the upstream status and trace', async () => {
  const svc = createWatsonxService(
    { watsonxEnabled: true, watsonxUrl: 'https://wx.example', watsonxProjectId: 'p', watsonxModelId: 'ibm/granite-4-h-small', watsonxMonthlyTokenLimit: 1e6 },
    {
      iamClient: { isConfigured: () => true, getAccessToken: async () => 't' },
      store: { getTokenUsage: async () => ({ totalTokens: 0, byUser: {} }) },
      fetchImpl: async () => ibmResponse(500, { errors: [{ code: 'x' }], trace: 'wxtrace42' }, { 'x-request-id': 'wxreq7' })
    }
  );
  await assert.rejects(svc.chat({ prompt: 'hi', contextData: {} }), (err) => {
    assert.equal(err.statusCode, 502);
    assert.deepEqual(err.upstream, { service: 'watsonx.ai', status: 500, transactionId: 'wxtrace42', requestId: 'wxreq7' });
    return true;
  });
});

test('a failed IBM Cloud call through the API: Admins see the IDs, members the quiet fallback', async () => {
  const iamService = fakeIamService({
    listTeam: async () => {
      throw upstreamError('IAM Access Groups', ibmResponse(409, '', { 'transaction-id': 'txn-list-2' }), { message: 'IAM listGroupMembers failed (409)' });
    }
  });
  const srv = await startServer({ ...PROD_ENV }, { iamService });
  const call = async (who, pathname, method = 'GET') => {
    const res = await fetch(`${srv.baseUrl}${pathname}`, { method, headers: { Cookie: srv.cookieFor(who, who === ADMIN ? 'admin' : 'user') } });
    return { status: res.status, data: await res.json() };
  };
  try {
    const admin = await call(ADMIN, '/api/team');
    assert.equal(admin.status, 502);
    assert.equal(admin.data.upstream.transactionId, 'txn-list-2');
    assert.equal(admin.data.upstream.status, 409);
    const member = await call(USER, '/api/team');
    assert.equal(member.status, 502);
    assert.equal(member.data.error, MEMBER_UPSTREAM_MESSAGE);
    assert.equal(member.data.upstream, undefined);
  } finally {
    await srv.close();
  }
});

test('a failed call shows one plain sentence; the transaction ID and IBM words stay behind Details', async () => {
  const src = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const detailLines = new Function(`${src.slice(src.indexOf('function detailLines(data)'), src.indexOf('const IBM_STATUS_URL'))} return detailLines;`)();
  assert.deepEqual(detailLines({ error: 'x', transactionId: 't1' }), ['Transaction ID t1']);
  assert.deepEqual(detailLines({ upstream: { service: 'IBM Cloud Projects', status: 401, transactionId: 't1', said: 'User not authorized' } }), ['Transaction ID t1', 'IBM Cloud Projects answered 401', 'IBM Cloud said: User not authorized']);
  assert.deepEqual(detailLines({ error: 'x' }), []);
  assert.match(src, /new Error\(data\?\.error \|\| /, "the message is the server's sentence, nothing appended");
  assert.doesNotMatch(src, /showError\((err|e)\.message\)/, 'the whole error goes to showError, so Details has the IDs');
});

test('deploy failures sit next to the Deploy button that caused them, in every place it appears', async () => {
  const src = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const fn = (name, end) => src.slice(src.indexOf(name), src.indexOf(end, src.indexOf(name)));
  assert.match(fn('async function deployFromWorkplane', 'const deployErrors'), /onFailure: \(err\) => \{\s*deployErrors\.set\(projectId, err\)/);
  assert.match(fn('function deployConfirmBox(item)', 'function daCard'), /deployNoteSlot\(`template:\$\{item\.id\}`\)/);
  assert.match(fn('function deployProgressBox(proj)', 'async function loadTeam'), /deployNoteSlot\(proj\.id\)/);
  assert.equal(src.match(/onFailure: \(err\) => \{\s*deployErrors\.set\(`template:/g).length, 2, 'Deploy and Configure & launch');
  const css = await fs.readFile(new URL('../public/styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.tc-toast\.is-error \{[^}]*max-width: min\(26rem, calc\(100vw - 2rem\)\)[^}]*border-radius: 12px/);
  assert.match(css, /\.tc-project-card > \.tc-self-destruct \{ max-width: none; \}/, 'the timer band reaches both edges of the tile');
});
