import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { createApp } from '../src/server.js';
import { asOutage, outageMessage } from '../src/outage.js';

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
