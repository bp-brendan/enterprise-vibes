import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { assertSafeRuntimeMode, loadConfig } from '../src/config.js';
import { createTeamConsoleServer } from '../src/server.js';

async function startServer(envOverrides = {}, overrides = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tc-hard-'));
  const cfg = loadConfig({
    STORAGE_MODE: 'local',
    DATA_DIR: dir,
    PORT: '0',
    ...envOverrides
  });
  const { server, auth, store } = createTeamConsoleServer(cfg, { env: envOverrides, ...overrides });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    dir,
    baseUrl: `http://127.0.0.1:${port}`,
    auth,
    store,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

test('DEMO_MODE=true refuses to boot when CE_APP or CE_SUBDOMAIN is present', () => {
  const cfg = loadConfig({ DEMO_MODE: 'true' });
  assert.throws(() => assertSafeRuntimeMode(cfg, { CE_APP: 'teamcon-console' }), /DEMO_MODE=true is strictly forbidden/);
  assert.throws(() => assertSafeRuntimeMode(cfg, { CE_SUBDOMAIN: 'sub123' }), /DEMO_MODE=true is strictly forbidden/);
  assert.doesNotThrow(() => assertSafeRuntimeMode(cfg, {}));
});

test('DEMO_MODE=false fails closed: 401 unauthenticated on /api/* and /mcp, 403 for non-members & non-admins', async () => {
  const fakeIamService = {
    listTeam: async () => ({ usersGroupId: 'ug', adminsGroupId: 'ag', members: [] }),
    listAccountUsers: async () => [],
    resolveMembership: async (email) => {
      if (email === 'admin@corp.example') return 'admin';
      if (email === 'user@corp.example') return 'user';
      return 'none';
    },
    resolveRole: async (email) => (email === 'admin@corp.example' ? 'admin' : 'user')
  };

  const srv = await startServer(
    {
      DEMO_MODE: 'false',
      SESSION_SECRET: 'hardening-test-secret-0123456789', // pragma: allowlist secret
      USERS_ACCESS_GROUP_ID: 'AccessGroupId-users',
      ADMINS_ACCESS_GROUP_ID: 'AccessGroupId-admins'
    },
    { iamService: fakeIamService }
  );

  try {
    // 1. Unauthenticated -> 401
    for (const p of ['/api/config', '/api/projects', '/api/notes', '/api/team']) {
      const r = await fetch(`${srv.baseUrl}${p}`);
      assert.equal(r.status, 401, `${p} must return 401 when unauthenticated`);
    }
    const mcpUnauth = await fetch(`${srv.baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    });
    assert.equal(mcpUnauth.status, 401);

    // 2. Non-member cookie rejected fail-closed
    const outsiderCookie = srv.auth.buildSessionCookieHeader(
      { email: 'outsider@corp.example', name: 'Outsider', initials: 'OU', role: 'user', method: 'appid-oidc', ep: 0 },
      false
    ).split(';')[0];
    const outsiderRes = await fetch(`${srv.baseUrl}/api/config`, { headers: { Cookie: outsiderCookie } });
    assert.equal(outsiderRes.status, 401);

    // 3. Regular User can read /api/config (without adminOnly shortcuts) and gets 403 on Admin routes
    const userCookie = srv.auth.buildSessionCookieHeader(
      { email: 'user@corp.example', name: 'User', initials: 'US', role: 'user', method: 'appid-oidc', ep: 0 },
      false
    ).split(';')[0];
    const userCfg = await fetch(`${srv.baseUrl}/api/config`, { headers: { Cookie: userCookie } });
    assert.equal(userCfg.status, 200);
    assert.equal((await userCfg.json()).shortcuts.some((s) => s.adminOnly), false);

    const userAdminRoute = await fetch(`${srv.baseUrl}/api/mcp-tokens`, { headers: { Cookie: userCookie } });
    assert.equal(userAdminRoute.status, 403);

    // 4. Admin can mint scoped read-only MCP token, use it on /mcp, blocked (403) on /api/config, and revoke it
    const adminCookie = srv.auth.buildSessionCookieHeader(
      { email: 'admin@corp.example', name: 'Admin', initials: 'AD', role: 'admin', method: 'appid-oidc', ep: 0 },
      false
    ).split(';')[0];

    const mintRes = await fetch(`${srv.baseUrl}/api/mcp-tokens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ label: 'IBM Bob CI', ttlDays: 7 })
    });
    assert.equal(mintRes.status, 201);
    const { token, record } = await mintRes.json();
    assert.ok(token.startsWith('tc_mcp_'));

    const mcpOk = await fetch(`${srv.baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
    });
    assert.equal(mcpOk.status, 200);

    // Scoped MCP token can read docs & agent-kit.zip, but cannot touch /api/config or /api/team
    for (const p of ['/AGENTS.md', '/DESIGN.md', '/WORKSPACE.md', '/api/agent-kit.zip']) {
      const unauthDoc = await fetch(`${srv.baseUrl}${p}`);
      assert.equal(unauthDoc.status, 401, `${p} must return 401 when unauthenticated`);
      const mcpDoc = await fetch(`${srv.baseUrl}${p}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      assert.equal(mcpDoc.status, 200, `${p} must allow scoped MCP bearer token`);
    }

    const mcpBlockedApi = await fetch(`${srv.baseUrl}/api/config`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    assert.equal(mcpBlockedApi.status, 403);

    // Admin app availability & user customization + AI disabled check
    const setCfgRes = await fetch(`${srv.baseUrl}/api/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({
        aiEnabled: false,
        apps: [
          { id: 'req-app', name: 'Req App', url: 'https://cloud.ibm.com/codeengine/overview', visibility: 'required' },
          { id: 'opt-app', name: 'Opt App', url: 'https://cloud.ibm.com/watsonx/data', visibility: 'optional' },
          { id: 'hid-app', name: 'Hidden App', url: 'https://cloud.ibm.com/power/overview', visibility: 'hidden' }
        ]
      })
    });
    assert.equal(setCfgRes.status, 200);

    const userVisCfg = await (await fetch(`${srv.baseUrl}/api/config`, { headers: { Cookie: userCookie } })).json();
    assert.deepEqual(userVisCfg.apps.map((a) => a.id), ['req-app', 'opt-app']);

    const prefRes = await fetch(`${srv.baseUrl}/api/me/app-prefs`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: userCookie },
      body: JSON.stringify({
        optionalAppIds: ['opt-app', 'hid-app', 'unknown'],
        appOrder: ['opt-app', 'req-app'],
        projectOrder: ['proj-lake', 'proj-radio']
      })
    });
    assert.equal(prefRes.status, 200);
    const savedPrefs = await prefRes.json();
    assert.deepEqual(savedPrefs.optionalAppIds, ['opt-app']);
    assert.deepEqual(savedPrefs.appOrder, ['opt-app', 'req-app']);
    assert.deepEqual(savedPrefs.projectOrder, ['proj-lake', 'proj-radio']);

    const userVisAfter = await (await fetch(`${srv.baseUrl}/api/config`, { headers: { Cookie: userCookie } })).json();
    assert.deepEqual(userVisAfter.userAppOrder, ['opt-app', 'req-app']);
    assert.deepEqual(userVisAfter.userProjectOrder, ['proj-lake', 'proj-radio']);

    const chatDisabled = await fetch(`${srv.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: userCookie },
      body: JSON.stringify({ prompt: 'Hello' })
    });
    assert.equal(chatDisabled.status, 403);

    // Revoke token -> 401 on /mcp
    const revRes = await fetch(`${srv.baseUrl}/api/mcp-tokens/${encodeURIComponent(record.id)}`, {
      method: 'DELETE',
      headers: { Cookie: adminCookie }
    });
    assert.equal(revRes.status, 200);

    const mcpRevoked = await fetch(`${srv.baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list' })
    });
    assert.equal(mcpRevoked.status, 401);
  } finally {
    await srv.close();
    await fs.rm(srv.dir, { recursive: true, force: true });
  }
});

test('externalized default-links.json and strict https:// URL validation reject javascript:, data:, and http://, with zero /catalog/ URLs', async () => {
  const srv = await startServer({ DEMO_MODE: 'true' });
  try {
    const me = await (await fetch(`${srv.baseUrl}/api/me`)).json();
    const cfg = await (await fetch(`${srv.baseUrl}/api/config`)).json();
    assert.ok(me.recommendedSaas.length >= 10);
    assert.ok(me.agentSetupPrompt.includes('/api/agent-kit.zip'));
    assert.ok(me.docsUrls?.design?.endsWith('/DESIGN.md'));
    assert.equal(me.logoutUrl, '/auth/logout');
    assert.equal(me.recommendedSaas.some((a) => String(a.url).includes('/catalog/')), false);
    assert.equal(cfg.apps.some((a) => String(a.url).includes('/catalog/')), false);

    for (const badUrl of ['javascript:alert(1)', 'data:text/html,<script>1</script>', 'http://insecure.example.com']) {
      const r1 = await fetch(`${srv.baseUrl}/api/config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          apps: [{ id: 'bad', name: 'Bad App', description: '', url: badUrl, icon: 'paver', badge: '' }]
        })
      });
      assert.equal(r1.status, 400, `App URL ${badUrl} must be rejected`);

      const r2 = await fetch(`${srv.baseUrl}/api/config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shortcuts: [{ id: 'bad-sc', label: 'Bad', url: badUrl, adminOnly: false }]
        })
      });
      assert.equal(r2.status, 400, `Shortcut URL ${badUrl} must be rejected`);
    }
  } finally {
    await srv.close();
    await fs.rm(srv.dir, { recursive: true, force: true });
  }
});

test('Terraform contains zero static API keys (ibm_iam_api_key, ibm_iam_service_id, IBMCLOUD_API_KEY)', async () => {
  const tfFiles = [
    path.resolve('..', 'modules', 'team-console-core', 'main.tf'),
    path.resolve('..', 'modules', 'team-console-core', 'outputs.tf'),
    path.resolve('..', 'solutions', 'team-console', 'main.tf'),
    path.resolve('..', 'solutions', 'team-console', 'outputs.tf')
  ];
  for (const file of tfFiles) {
    const src = await fs.readFile(file, 'utf8');
    assert.equal(/ibm_iam_api_key|ibm_iam_service_id|IBMCLOUD_API_KEY/.test(src), false, `Found static key reference in ${file}`);
  }
});
