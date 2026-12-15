import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { createApp } from '../src/server.js';
import { asOutage, outageMessage } from '../src/outage.js';
import { isQuotaAnswer } from '../src/watsonx.js';

async function start(overrides = {}, deps = {}) {
  const app = createApp(overrides, deps);
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${app.server.address().port}`;
  return { ...app, baseUrl, close: () => new Promise((r) => { app.server.closeAllConnections?.(); app.server.close(r); }) };
}

const COS = { storageMode: 'cos', cosBucket: 'b', cosEndpoint: 'https://cos.example', iamUrl: 'https://iam.example', iamApiKey: 'test-key-not-real', trustedProfileId: '' }; // pragma: allowlist secret

for (const kind of ['503', 'timeout']) {
  test(`studio: IAM ${kind} says plainly that IBM Cloud sign-in (IAM) is down, with the status link`, async () => {
    let tokenCalls = 0;
    const fetchImpl = async (url) => {
      if (String(url).includes('/identity/token')) {
        tokenCalls += 1;
        if (kind === 'timeout') throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
        return new Response('{}', { status: 503, headers: { 'transaction-id': 'txn-77' } });
      }
      return new Response('{}', { status: 200 });
    };
    const srv = await start(COS, { fetchImpl, iamRetryWindowMs: 0, outageRetryDelayMs: 0 });
    try {
      const res = await fetch(`${srv.baseUrl}/api/site`, { headers: { Authorization: 'Bearer ev_agent_notarealtoken' } });
      assert.equal(res.status, 503);
      const data = await res.json();
      assert.equal(data.error, outageMessage('iam', 'the studio'));
      assert.match(data.error, /^IBM Cloud sign-in \(IAM\) isn’t responding right now, so the studio can’t reach your site’s storage\. This is on IBM Cloud’s side; try again in a few minutes\.$/);
      assert.equal(data.outage, true);
      assert.equal(data.statusUrl, 'https://cloud.ibm.com/status');
      assert.equal(data.upstream.status, kind === 'timeout' ? 0 : 503);
      assert.ok(tokenCalls >= 2, 'the token exchange is retried once');
    } finally {
      await srv.close();
    }
  });
}

test('studio: Object Storage 5xx is named; scale-to-zero wake errors stay separate in the page', async () => {
  assert.match(asOutage(new Error('COS GET failed (503)'), 'the studio').message, /^IBM Cloud Object Storage isn’t responding/);
  assert.equal(asOutage(new Error('COS GET failed (403)')), null);
  const js = await fs.readFile(new URL('../public/studio.js', import.meta.url), 'utf8');
  assert.match(js, /if \(data\?\.outage\) showOutageNotice\(serverMsg\)/);
  assert.match(js, /function isPlatformWakeError\(res, data\)/);
  const html = await fs.readFile(new URL('../public/studio.html', import.meta.url), 'utf8');
  assert.match(html, /IBM Cloud status ↗/);
});

test('Agent Connect: Regenerate prompt replaces the key (same label and expiry), the old key stops working', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'evibes-regen-'));
  const srv = await start({ localDataDir: dir, sessionSecret: 'regen-session-secret-xyz', shareSecret: 'regen-share' }); // pragma: allowlist secret
  const works = async (token) => (await fetch(`${srv.baseUrl}/api/site`, { headers: { Authorization: `Bearer ${token}` } })).status === 200;
  try {
    const first = await srv.auth.createAgentToken({ label: 'Cursor IDE', ttlDays: 90 });
    for (let i = 0; i < 4; i += 1) await srv.auth.createAgentToken({ label: `k${i}`, ttlDays: 7 });
    assert.ok(await works(first.token));
    // At the 5-key cap a replacement still works: the old key is revoked in the same write.
    const next = await srv.auth.regenerateAgentToken(first.record.id);
    assert.equal(next.record.label, 'Cursor IDE');
    assert.equal(next.ttlDays, 90);
    assert.notEqual(next.token, first.token);
    assert.equal(await works(first.token), false);
    assert.ok(await works(next.token));
    assert.equal(await srv.auth.countActiveAgentTokens(), 5);
    await assert.rejects(srv.auth.regenerateAgentToken(first.record.id), (err) => err.statusCode === 409);
    // Agent tokens can't regenerate keys.
    const viaAgent = await fetch(`${srv.baseUrl}/api/agent/tokens/${next.record.id}/regenerate`, { method: 'POST', headers: { Authorization: `Bearer ${next.token}`, 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(viaAgent.status, 403);
    const js = await fs.readFile(new URL('../public/studio.js', import.meta.url), 'utf8');
    assert.match(js, /This replaces the key\. Any agent using the old key stops working until you paste the new prompt into it\./);
    assert.match(js, /meta\.textContent = 'Replaced'/);
    const html = await fs.readFile(new URL('../public/studio.html', import.meta.url), 'utf8');
    assert.match(html, /New key created — paste this prompt into your agent again \(the old key no longer works\)\./);
  } finally {
    await srv.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Object Storage down: a signed-in owner reads "IBM Cloud is down", not "signed out"; pages get the outage page', async () => {
  let down = false;
  const fetchImpl = async (url) => {
    if (String(url).includes('/identity/token')) return new Response('{"access_token":"t","expires_in":3600}', { status: 200 });
    return down ? new Response('', { status: 503 }) : new Response('', { status: 404 });
  };
  const opts = { ...COS, sessionSecret: 's'.repeat(40), shareSecret: 'x'.repeat(40), adminEmail: 'owner@example.com' };
  const origError = console.error;
  console.error = () => {};
  const studio = await start(opts, { fetchImpl, iamRetryWindowMs: 0, outageRetryDelayMs: 0 });
  const site = await start({ ...opts, appRole: 'site', shareMode: 'public' }, { fetchImpl, iamRetryWindowMs: 0, outageRetryDelayMs: 0 });
  const page = { Accept: 'text/html' };
  try {
    const cookie = studio.auth.buildSessionCookieHeader({ email: 'owner@example.com', method: 'appid-oidc', ep: 0 }, false).split(';')[0];
    down = true;
    const api = await fetch(`${studio.baseUrl}/api/posture`, { headers: { Cookie: cookie } });
    assert.equal(api.status, 503);
    assert.equal((await api.json()).outage, true);
    const ui = await fetch(`${studio.baseUrl}/studio`, { headers: { Cookie: cookie, ...page } });
    assert.equal(ui.status, 503);
    const html = await ui.text();
    assert.match(html, /Object Storage isn’t responding/);
    assert.match(html, /cloud\.ibm\.com\/status/);
    // Still refused, never let in; and no cookie still means "sign in".
    assert.doesNotMatch(html, /studio\.js/);
    assert.equal((await fetch(`${studio.baseUrl}/api/posture`)).status, 401);
    const out = await fetch(`${studio.baseUrl}/auth/logout`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(out.status, 503);
    assert.match(out.headers.get('set-cookie'), /ev_session=;.*Max-Age=0/);

    const visitor = await fetch(`${site.baseUrl}/about`, { headers: page });
    assert.equal(visitor.status, 503);
    const text = await visitor.text();
    assert.match(text, /can&#39;t be reached right now/);
    assert.match(text, /href="\/about"/);
    assert.doesNotMatch(text, /studio/i);
    // A crafted path never turns "Try again" into a link to another site, and files get plain text.
    assert.match(await (await fetch(`${site.baseUrl}//evil.example/x`, { headers: page })).text(), /^(?!.*href="\/\/)/s);
    const css = await fetch(`${site.baseUrl}/a.css`, { headers: { Accept: 'text/css,*/*' } });
    assert.equal(css.status, 503);
    assert.match(css.headers.get('content-type'), /text\/plain/);
  } finally {
    console.error = origError;
    await studio.close();
    await site.close();
  }
});

test('watsonx.ai: a used-up monthly allowance is not reported as a setup fault', () => {
  const quota = JSON.stringify({ errors: [{ code: 'token_quota_reached', message: 'This API Key has reached its usage limit: the monthly token quota is exceeded.' }] });
  for (const status of [400, 403, 429]) assert.equal(isQuotaAnswer(status, quota), true, status);
  assert.equal(isQuotaAnswer(403, '{"errors":[{"code":"no_associated_service_instance_error","message":"The project is not associated with a runtime."}]}'), false);
  assert.equal(isQuotaAnswer(429, '{"message":"Token rate limit exceeded, 2 requests per second"}'), false);
  assert.equal(isQuotaAnswer(400, '{"message":"the number of input tokens cannot exceed the limit"}'), false);
  assert.equal(isQuotaAnswer(500, quota), false);
});
