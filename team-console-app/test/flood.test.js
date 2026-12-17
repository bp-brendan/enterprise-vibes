import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';

import { send, withstands } from '../../app/test/helpers/small-app.js';

const REPO_WEBHOOK_SECRET = 'flood-test-hook-secret'; // pragma: allowlist secret

test('strangers can not fill the memory of Workplane, and a large delivery from GitHub is still taken', async (t) => {
  const app = await withstands(t, {
    index: new URL('../src/index.js', import.meta.url),
    env: { DEMO_MODE: 'false', SIGNIN_METHOD: 'passkey', ADMIN_EMAILS: 'kim@workplane.example', SESSION_SECRET: 'flood-test-secret-0123456789abcdef0123', REPO_WEBHOOK_SECRET }, // pragma: allowlist secret
    api: '/api/config',
    hook: '/hooks/github',
    token: 'tc_mcp_made_up' // pragma: allowlist secret
  });
  assert.equal((await send(app.port, { path: '/api/config', body: '{}' })).status, 401);
  const body = JSON.stringify({ zen: 'x'.repeat(1_500_000) });
  const sign = (secret) => ({ 'X-GitHub-Event': 'ping', 'X-Hub-Signature-256': `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}` });
  assert.equal((await send(app.port, { path: '/hooks/github', body, headers: sign(REPO_WEBHOOK_SECRET) })).status, 200);
  assert.equal((await send(app.port, { path: '/hooks/github', body, headers: sign('another') })).status, 401);
  assert.equal((await send(app.port, { path: '/hooks/github', body })).status, 413, 'one that is not even signed');
});
