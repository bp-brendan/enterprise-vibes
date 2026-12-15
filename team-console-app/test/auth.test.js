import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createAuthManager, signInProvider } from '../src/auth.js';
import { loadConfig } from '../src/config.js';
import { createStore } from '../src/store.js';

test('signInProvider accepts cloud_directory, google, saml and refuses facebook/anon/ambiguous', () => {
  assert.equal(signInProvider({ amr: ['cloud_directory'] }), 'cloud_directory');
  assert.equal(signInProvider({ amr: ['google'] }), 'google');
  assert.equal(signInProvider({ amr: ['saml'] }), 'saml');
  assert.equal(signInProvider({ amr: ['facebook'] }), 'facebook');
  assert.equal(signInProvider({ amr: ['cloud_directory', 'google'] }), null);
});

test('auth enforces Admin vs User roles and supports DEMO_MODE role switching', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tc-auth-'));
  try {
    const cfg = loadConfig({
      STORAGE_MODE: 'local',
      DATA_DIR: dir,
      DEMO_MODE: 'true',
      SESSION_SECRET: 'test-secret-0123456789' // pragma: allowlist secret
    });
    const store = createStore(cfg);
    const auth = createAuthManager(cfg, { store });

    const adminSession = await auth.authenticateRequest({ headers: {} });
    assert.equal(adminSession.role, 'admin');
    assert.doesNotThrow(() => auth.requireAdmin(adminSession));

    const userSession = await auth.authenticateRequest({ headers: { cookie: 'tc_demo_role=user' } });
    assert.equal(userSession.role, 'user');
    assert.throws(() => auth.requireAdmin(userSession), /Admin privileges are required/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('one-time bootstrap launch URL consumes token once and rejects reuse', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tc-boot-'));
  try {
    const cfg = loadConfig({
      STORAGE_MODE: 'local',
      DATA_DIR: dir,
      DEMO_MODE: 'false',
      BOOTSTRAP_TOKEN: 'boot-secret-token-value', // pragma: allowlist secret
      BOOTSTRAP_TOKEN_ISSUED_AT: new Date().toISOString(),
      ADMIN_EMAIL: 'lead@example.com',
      SESSION_SECRET: 'test-secret-0123456789' // pragma: allowlist secret
    });
    const store = createStore(cfg);
    const auth = createAuthManager(cfg, { store });

    const bad = await auth.handleBootstrap('wrong');
    assert.equal(bad.ok, false);
    assert.equal(bad.status, 401);

    const first = await auth.handleBootstrap('boot-secret-token-value');
    assert.equal(first.ok, true);
    assert.equal(first.session.role, 'admin');

    const second = await auth.handleBootstrap('boot-secret-token-value');
    assert.equal(second.ok, false);
    assert.equal(second.status, 403);
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});
