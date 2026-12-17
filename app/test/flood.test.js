import assert from 'node:assert/strict';
import test from 'node:test';

import { send, withstands } from './helpers/small-app.js';

const index = new URL('../src/index.js', import.meta.url);
const SESSION_SECRET = 'flood-test-secret-0123456789abcdef0123'; // pragma: allowlist secret

test('strangers can not fill the memory of the studio', async (t) => {
  const app = await withstands(t, {
    index,
    env: { APP_ROLE: 'studio', SESSION_SECRET, SIGNIN_METHOD: 'passkey', ADMIN_EMAIL: 'owner@example.com' },
    api: '/api/site/upload',
    hook: '/api/hooks/github',
    token: 'ev_agent_made_up' // pragma: allowlist secret
  });
  assert.equal((await send(app.port, { path: '/api/site/upload', body: '{}' })).status, 401);
});

test('strangers can not fill the memory of the public site', async (t) => {
  const app = await withstands(t, { index, env: { APP_ROLE: 'site', SHARE_MODE: 'public', SHARE_SECRET: SESSION_SECRET }, api: '/', token: 'made-up' });
  assert.equal((await send(app.port, { path: '/', body: '{}' })).status, 405);
});
