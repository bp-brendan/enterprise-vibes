import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { assertSafeRuntimeMode, loadConfig } from '../src/config.js';
import { createTeamConsoleServer } from '../src/server.js';
import { createCatalogService } from '../src/services/ibmCatalog.js';
import { createIamService } from '../src/services/ibmIam.js';
import { offlineFetch } from './helpers.js';
import { createStatusService } from '../src/services/ibmStatus.js';

async function startServer(envOverrides = {}, overrides = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tc-hard-'));
  const cfg = loadConfig({
    STORAGE_MODE: 'local',
    DATA_DIR: dir,
    PORT: '0',
    DISABLE_LIVE_STATUS_FETCH: 'true',
    ...envOverrides
  });
  // The catalog never reaches the network in tests: it falls back to the curated set.
  const catalogService = createCatalogService(cfg, { fetchImpl: offlineFetch });
  const { server, auth, store } = createTeamConsoleServer(cfg, { env: envOverrides, catalogService, ...overrides });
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

    // Activity is open to members (a member-safe view); rolling back stays Admin-only.
    assert.equal((await fetch(`${srv.baseUrl}/api/activity`, { headers: { Cookie: userCookie } })).status, 200);
    const userAdminRoute = await fetch(`${srv.baseUrl}/api/activity/rollback`, { method: 'POST', headers: { Cookie: userCookie, 'Content-Type': 'application/json' }, body: '{"snapshotId":"x"}' });
    assert.equal(userAdminRoute.status, 403);

    // Users can create/list/revoke their own MCP keys by default (7 or 30 days)
    const userMintRes = await fetch(`${srv.baseUrl}/api/mcp-tokens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: userCookie },
      body: JSON.stringify({ label: 'User agent', ttlDays: 7 })
    });
    assert.equal(userMintRes.status, 201);
    const { record: userRec } = await userMintRes.json();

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

    // User cannot revoke another member's (or Admin's) MCP key, only their own
    const userRevokeOther = await fetch(`${srv.baseUrl}/api/mcp-tokens/${encodeURIComponent(record.id)}`, {
      method: 'DELETE',
      headers: { Cookie: userCookie }
    });
    assert.equal(userRevokeOther.status, 403);
    const userRevokeOwn = await fetch(`${srv.baseUrl}/api/mcp-tokens/${encodeURIComponent(userRec.id)}`, {
      method: 'DELETE',
      headers: { Cookie: userCookie }
    });
    assert.equal(userRevokeOwn.status, 200);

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

    const userChatRes = await fetch(`${srv.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: userCookie },
      body: JSON.stringify({ prompt: 'Hello' })
    });
    assert.equal(userChatRes.status, 403);

    // Non-admin blocked from /api/login-ui and /api/catalog/team-das; Admin succeeds
    const userLoginUi = await fetch(`${srv.baseUrl}/api/login-ui`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: userCookie },
      body: JSON.stringify({ headerColor: '#123456' })
    });
    assert.equal(userLoginUi.status, 403);

    const badHex = await fetch(`${srv.baseUrl}/api/login-ui`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ headerColor: 'not-hex' })
    });
    assert.equal(badHex.status, 400);

    const okLoginUi = await fetch(`${srv.baseUrl}/api/login-ui`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ headerColor: '#0043ce', tabTitle: 'ACME Sign In', footnote: 'Authorized staff only' })
    });
    assert.equal(okLoginUi.status, 200);
    const loginUiData = await okLoginUi.json();
    assert.equal(loginUiData.loginUi.headerColor, '#0043ce');

    const userAddDa = await fetch(`${srv.baseUrl}/api/catalog/team-das`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: userCookie },
      body: JSON.stringify({ id: 'da-vpc-landing-zone', name: 'deploy-arch-ibm-slz-vpc', label: 'VPC Landing Zone' })
    });
    assert.equal(userAddDa.status, 403);

    const adminAddDa = await fetch(`${srv.baseUrl}/api/catalog/team-das`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ id: 'da-vpc-landing-zone', name: 'deploy-arch-ibm-slz-vpc', label: 'VPC Landing Zone' })
    });
    assert.equal(adminAddDa.status, 201);

    // Members never browse the IBM Cloud catalog (they start from the team catalog or import a project).
    const userPub = await fetch(`${srv.baseUrl}/api/catalog/public-das`, { headers: { Cookie: userCookie } });
    assert.equal(userPub.status, 403);
    assert.match((await userPub.json()).error, /Only Admins browse the IBM Cloud catalog/);
    const pubDas = await (await fetch(`${srv.baseUrl}/api/catalog/public-das`, { headers: { Cookie: adminCookie } })).json();
    const vpcDa = pubDas.architectures.find((a) => a.id === 'da-vpc-landing-zone');
    assert.equal(vpcDa?.inTeamCatalog, true);

    const adminDelDa = await fetch(`${srv.baseUrl}/api/catalog/team-das/da-vpc-landing-zone`, {
      method: 'DELETE',
      headers: { Cookie: adminCookie }
    });
    assert.equal(adminDelDa.status, 200);

    // Authenticated regular user can upload their own avatar data URL (invalid MIME rejected 400)
    const badAvatar = await fetch(`${srv.baseUrl}/api/me/avatar`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: userCookie },
      body: JSON.stringify({ avatarDataUrl: 'https://evil.example.com/p.png' })
    });
    assert.equal(badAvatar.status, 400);

    const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const okAvatar = await fetch(`${srv.baseUrl}/api/me/avatar`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: userCookie },
      body: JSON.stringify({ avatarDataUrl: tinyPng })
    });
    assert.equal(okAvatar.status, 200);
    const meWithAvatar = await (await fetch(`${srv.baseUrl}/api/me`, { headers: { Cookie: userCookie } })).json();
    assert.equal(meWithAvatar.user.avatarUrl, tinyPng);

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
    await fs.rm(srv.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('externalized default-links.json and strict https:// URL validation reject javascript:, data:, and http://, with zero /catalog/ URLs', async () => {
  const srv = await startServer({ DEMO_MODE: 'true' });
  try {
    const me = await (await fetch(`${srv.baseUrl}/api/me`)).json();
    const cfg = await (await fetch(`${srv.baseUrl}/api/config`)).json();
    assert.ok(me.recommendedSaas.length >= 8);
    assert.ok(me.agentSetupPrompt.includes('/api/agent-kit.zip'));
    assert.equal(me.agentSetupPromptTemplate, undefined);
    assert.equal(me.mcpTokenEnv, 'WORKPLANE_MCP_TOKEN');
    assert.ok(me.docsUrls?.design?.endsWith('/DESIGN.md'));
    assert.equal(me.logoutUrl, '/auth/logout');
    assert.equal(me.recommendedSaas.some((a) => String(a.url).includes('/catalog')), false);
    assert.equal(cfg.apps.some((a) => String(a.url).includes('/catalog')), false);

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
    await fs.rm(srv.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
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

test('direct team invite sends access_groups and parses IBM Cloud avatar photo URLs', async () => {
  const calls = [];
  const cfg = loadConfig({
    DEMO_MODE: 'false',
    ACCOUNT_ID: 'acct-123',
    USERS_ACCESS_GROUP_ID: 'AccessGroupId-users',
    ADMINS_ACCESS_GROUP_ID: 'AccessGroupId-admins'
  });
  const iamClient = {
    isConfigured: () => true,
    getAccessToken: async () => 'iam-tok'
  };
  const fetchImpl = async (url, opts = {}) => {
    calls.push({ url, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null });
    if (url.includes('/users?limit=100')) {
      return new Response(
        JSON.stringify({
          resources: [{ iam_id: 'IBMid-1', email: 'alice@corp.example', firstname: 'Alice', photo: 'https://cloud.ibm.com/avatar/alice.png', state: 'ACTIVE' }]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.endsWith('/users') && opts.method === 'POST') {
      return new Response(
        JSON.stringify({ resources: [{ id: 'IBMid-invited-99', email: 'newbie@corp.example' }] }),
        { status: 202, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('/groups/AccessGroupId-users/members')) {
      return new Response(JSON.stringify({ members: [{ iam_id: 'IBMid-1' }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.includes('/groups/AccessGroupId-admins/members')) {
      return new Response(JSON.stringify({ members: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response('{}', { status: 200 });
  };

  const iamService = createIamService(cfg, { iamClient, fetchImpl });
  const invited = await iamService.addMember({ email: 'newbie@corp.example', role: 'admin' });
  assert.equal(invited.invited, true);
  assert.equal(invited.status, 'PENDING');
  const postCall = calls.find((c) => c.method === 'POST' && c.url.includes('/v2/accounts/acct-123/users'));
  assert.ok(postCall, 'Expected POST /v2/accounts/{id}/users invite call');
  assert.deepEqual(postCall.body.access_groups, ['AccessGroupId-users', 'AccessGroupId-admins']);
  assert.equal(postCall.body.users[0].email, 'newbie@corp.example');

  const team = await iamService.listTeam({});
  assert.equal(team.members[0].avatarUrl, 'https://cloud.ibm.com/avatar/alice.png');
});

test('status service parses live IBM Cloud RSS into appStatuses & urgency tones', async () => {
  const cfg = loadConfig({ DEMO_MODE: 'false', DISABLE_LIVE_STATUS_FETCH: 'false' });
  const nowRssDate = new Date().toUTCString();
  const sampleRss = `<?xml version="1.0" encoding="UTF-8"?>
    <rss version="2.0"><channel>
      <item>
        <title>Code Engine deployment delays in us-south</title>
        <description>SERVICES/COMPONENTS AFFECTED: - Code Engine</description>
        <category>incident</category>
        <link>https://cloud.ibm.com/status?query=INC999</link>
        <pubDate>${nowRssDate}</pubDate>
      </item>
      <item>
        <title>RESOLVED: Object Storage intermittent 503</title>
        <description>SERVICES/COMPONENTS AFFECTED: - Cloud Object Storage</description>
        <category>incident</category>
        <link>https://cloud.ibm.com/status?query=INC888</link>
        <pubDate>${nowRssDate}</pubDate>
      </item>
    </channel></rss>`;
  const sampleStatuspage = JSON.stringify({
    page: { url: 'https://status.hashicorp.com' },
    status: { indicator: 'minor', description: 'Degraded HCP Terraform runs' },
    incidents: [{ name: 'Elevated queue times', status: 'investigating', shortlink: 'https://stspg.io/123' }]
  });

  const statusSvc = createStatusService(cfg, {
    projectsService: { listProjects: async () => [] },
    fetchImpl: async (url) => {
      if (url.includes('feed.rss')) {
        return new Response(sampleRss, { status: 200, headers: { 'Content-Type': 'application/rss+xml' } });
      }
      return new Response(sampleStatuspage, { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
  });

  const pulse = await statusSvc.getStatusPulse({
    apps: [
      { id: 'code-engine', name: 'Code Engine', visibility: 'included', statusKeywords: ['code engine'] },
      { id: 'object-storage', name: 'Cloud Object Storage', visibility: 'available', statusKeywords: ['cloud object storage'] },
      { id: 'hashicorp-cloud', name: 'HashiCorp Cloud Platform', visibility: 'available', statusUrl: 'https://status.hashicorp.com/api/v2/summary.json' }
    ],
    // Available apps only reach the status pulse list once this person pins them.
    pinnedAppIds: ['hashicorp-cloud']
  });

  assert.equal(pulse.appStatuses['code-engine']?.tone, 'red');
  assert.equal(pulse.appStatuses['object-storage'], undefined);
  assert.equal(pulse.appStatuses['hashicorp-cloud'], undefined); // custom status feeds were removed
  assert.equal(pulse.counts.urgent, 1);
});

test('Work with AI drawer: Connect your agent generates a key into the prompt; Skills & MCP tokens tabs manage keys', async () => {
  const fs = await import('node:fs/promises');
  const html = await fs.readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  const js = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const css = await fs.readFile(new URL('../public/styles.css', import.meta.url), 'utf8');
  assert.match(html, /<span class="tc-nav-label"><span class="tc-nav-label-long">Work with <\/span>AI<\/span>/);
  assert.doesNotMatch(html, /Connect AI/);
  // Three tabs: Skills (Team | Starter inside) | Connect | Access (N).
  assert.match(js, /const labels = \{ skills: 'Skills', connect: 'Connect', access: 'Access' \}/);
  assert.match(js, /ui\.tabs\(\{ variant: 'tabs', label: 'Work with AI'/);
  assert.match(js, /tokens: 'access' \}/, 'deep links to skills and tokens keep working');
  const comp = await fs.readFile(new URL('../public/components.js', import.meta.url), 'utf8');
  assert.match(comp, /ArrowRight: i \+ 1, ArrowLeft: i - 1, Home: 0, End: keys\.length - 1/);
  assert.match(css, /\.tc-switch \{[^}]*min-height: 44px/);
  assert.doesNotMatch(js, /Admin settings →/);
  assert.match(js, /function createSettingsLink/);
  assert.match(js, /text: '\+ Add skill'/);
  assert.match(js, /class: 'tc-skill-card/);
  assert.match(js, /function outputExternalUrl/);
  assert.match(js, /className: 'tc-chat-skill-details'/);
  assert.match(css, /\.tc-output-link:hover[\s\S]*?color:\s*var\(--tc-ink-secondary\)[\s\S]*?text-decoration:\s*underline/);
  assert.doesNotMatch(js, /Create scoped read-only MCP token|Mint New Read-Only Token/);
  assert.match(js, /function keyRevealBlock/);
  assert.doesNotMatch(js, /agentSetupPromptTemplate|YOUR_SCOPED_MCP_TOKEN/);
  // One simple path: no Generate prompt step and no big prompt block on the main path.
  assert.doesNotMatch(js, /text: 'Generate prompt'/);
  assert.match(js, /text: 'How do you want to connect\?'/);
  assert.doesNotMatch(js, /text: 'Other ways to connect'/, 'merged into the one picker and Access');
});

test('"/" outside a text field starts a team skill in the Ask box or open chat', async () => {
  const fs = await import('node:fs/promises');
  const js = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(js, /if \(e\.key === '\/' && !e\.metaKey && !e\.ctrlKey && !e\.altKey && !e\.defaultPrevented\) startSlashCommand\(e\)/);
  const fn = js.slice(js.indexOf('function startSlashCommand'), js.indexOf('function wireEvents'));
  assert.match(fn, /closest\('input, textarea, select/, 'typing "/" in a field stays in that field');
  assert.match(fn, /else if \(state\.activeDrawer\) return;/, 'other drawers keep "/"');
  assert.match(fn, /input\.value = '\/';/);
  assert.match(fn, /dispatchEvent\(new Event\('input'\)\)/, 'fires input so the skill type-ahead opens');
});

test('empty Apps area offers Admins starter sets whose apps all exist; usage pill names AI tokens; Customize says Style', async () => {
  const fs = await import('node:fs/promises');
  const js = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const links = JSON.parse(await fs.readFile(new URL('../config/default-links.json', import.meta.url), 'utf8'));
  const known = new Set(links.apps.map((a) => a.id));
  const block = js.slice(js.indexOf('const APP_STARTER_SETS = ['), js.indexOf('function starterSets('));
  const ids = [...block.matchAll(/apps: \[([^\]]+)\]/g)].flatMap((m) => [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]));
  assert.ok(ids.length >= 30, 'six sets of apps');
  for (const id of ids) assert.ok(known.has(id), `starter app ${id} is a default app`);
  for (const a of links.apps) assert.ok(ids.includes(a.id), `${a.id} belongs to at least one use case`);
  assert.match(js, /visibility: 'included'/);
  assert.match(js, /text: 'AI tokens'/);
  assert.match(js, /\{ key: 'look', label: 'Style' \}/);
});

test('empty team notes show editable example notes that live only in the page', async () => {
  const fs = await import('node:fs/promises');
  const js = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const { buildDefaultNotes } = await import('../src/defaults.js');
  assert.equal(buildDefaultNotes({ demoMode: false }).markdown, '', 'the stored default stays empty, so Ask and agents never see examples as facts');
  assert.match(js, /import \{ STARTER_NOTES \} from '\.\/starterNotes\.js';/);
  assert.match(js, /area\.value = empty \? STARTER_NOTES\.markdown/);
});

test('project import: reads a link, CRN or ID, lists the grants, and adds the project once Workplane can see it', async () => {
  const { parseProjectRef, projectImportSteps } = await import('../src/services/ibmProjects.js');
  const id = '9f8e7d6c-1234-4abc-9def-001122334455';
  assert.equal(parseProjectRef(`https://cloud.ibm.com/projects/${id}/overview`), id);
  assert.equal(parseProjectRef(`crn:v1:bluemix:public:project:us-south:a/abc123:${id}::`), id);
  assert.equal(parseProjectRef(id), id);
  assert.equal(parseProjectRef('https://cloud.ibm.com/projects'), '');
  assert.equal(parseProjectRef('rm -rf /; echo'), '', 'nothing but an ID ever reaches the commands');
  const steps = projectImportSteps({ usersAccessGroupId: 'AccessGroupId-u', adminsAccessGroupId: 'AccessGroupId-a', trustedProfileId: 'Profile-t' }, id);
  const lines = String(steps.commands).split('\n').filter((l) => l.startsWith('ibmcloud '));
  assert.equal(lines.length, 3);
  for (const c of lines) assert.match(c, new RegExp(`--service-name project --service-instance ${id}$`));
  assert.match(steps.commands, /AccessGroupId-u[\s\S]*AccessGroupId-a[\s\S]*Profile-t/);

  const srv = await startServer({ DEMO_MODE: 'true' });
  try {
    const post = (project) =>
      fetch(`${srv.baseUrl}/api/projects/import`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ project }) });
    assert.equal((await post('not a project')).status, 400);
    const first = await (await post(id)).json();
    assert.equal(first.visible, false, 'demo: the first check is before access is granted');
    assert.equal(first.projectId, id);
    assert.match(first.commands, /--service-instance 9f8e7d6c/);
    const second = await (await post(id)).json();
    assert.equal(second.visible, true);
    const list = await (await fetch(`${srv.baseUrl}/api/projects`)).json();
    assert.ok(JSON.stringify(list).includes('imported-9f8e7d'), 'the imported project is in the list');
  } finally {
    await srv.close();
  }
});

test('Customize keeps simple colors and Carbon logos: header colors and c-* logo keys save, odd values do not', async () => {
  const srv = await startServer({ DEMO_MODE: 'true' });
  try {
    const put = (body) => fetch(`${srv.baseUrl}/api/config`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const r = await put({ brandIcon: 'c-security', tokens: { light: { '--tc-header-bg': '#002D9C', '--tc-header-ink': '#FFFFFF' }, dark: {} } });
    assert.equal(r.status, 200);
    const cfg = await (await fetch(`${srv.baseUrl}/api/config`)).json();
    assert.equal(cfg.brandIcon, 'c-security');
    assert.equal(cfg.tokens.light['--tc-header-bg'].toUpperCase(), '#002D9C');
    await put({ brandIcon: 'c-<script>' });
    assert.notEqual((await (await fetch(`${srv.baseUrl}/api/config`)).json()).brandIcon, 'c-<script>', 'a bad logo key is never saved');
  } finally {
    await srv.close();
  }
});

test('panels: token tab counts keys, outputs are one list pinned-first, status repeats atop the project panel, tabs scroll', async () => {
  const fs = await import('node:fs/promises');
  const js = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const css = await fs.readFile(new URL('../public/styles.css', import.meta.url), 'utf8');
  assert.match(js, /key === 'access' && accessCount !== null \? `Access \(\$\{accessCount\}\)`/, 'Access (N) counts active keys and sign-ins');
  assert.match(js, /renderGroup\('', \[\.\.\.pinnedList, \.\.\.otherList\]\)/);
  assert.doesNotMatch(js, /'Pinned to card'|'All outputs'/);
  assert.match(js, /\(state\.status\?\.blocks \|\| \[\]\)\.filter\(\(b\) => b\.projectId === proj\.id\)/);
  assert.match(js, /function workplaneLinkRow\(\)/);
  assert.match(js, /ui\.copyButton\(\{ text: url, label: 'Copy Workplane link', ariaLabel: 'Copy Workplane link', title: url/);
  assert.doesNotMatch(js + css, /colour/i, 'colors, not colours');
  const tabs = css.slice(css.indexOf('.tc-tabs {'), css.indexOf('.tc-tab {'));
  assert.match(tabs, /flex-wrap: nowrap;[\s\S]*overflow-x: auto;/);
  const swatches = css.slice(css.indexOf('.tc-swatch-row {'), css.indexOf('.tc-swatch {'));
  assert.match(swatches, /flex-wrap: nowrap;[\s\S]*overflow-x: auto;/);
});

test('logo choices hold no IBM product glyphs', async () => {
  const fs = await import('node:fs/promises');
  const js = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const block = js.slice(js.indexOf('const GENERIC_LOGO_GLYPHS = {'), js.indexOf('const BRAND_ICONS = Object.fromEntries'));
  for (const p of ['watsonx', 'orchestrate', 'openshift', 'codeengine', 'quantum', 'paver', 'cloudability', 'schematics', 'satellite', 'sap', 'kubernetes', 'power'])
    assert.doesNotMatch(block, new RegExp(`\\b${p}:`), `${p} is a product glyph`);
});

test('a new deploy gives the sign-in page the Workplane logo instead of App ID\'s "Your logo here"', async () => {
  const calls = [];
  const appIdUiService = {
    getManagementBase: () => 'https://us-south.appid.cloud.ibm.com/management/v4/tenant',
    applyLoginUi: async (ui) => (calls.push(ui), { synced: true, mode: 'live' })
  };
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tc-logo-'));
  const { PROD_ENV, fakeIamService } = await import('./helpers.js');
  const env = { ...PROD_ENV, STORAGE_MODE: 'local', DATA_DIR: dir, PORT: '0', DISABLE_LIVE_STATUS_FETCH: 'true' };
  const cfg = loadConfig(env);
  const catalogService = createCatalogService(cfg, { fetchImpl: offlineFetch });
  const first = createTeamConsoleServer(cfg, { env: {}, catalogService, appIdUiService, iamService: fakeIamService() });
  await first.signInLogoReady;
  assert.equal(calls.length, 1);
  assert.match(calls[0].logoDataUrl, /^data:image\/png;base64,iVBOR/);
  assert.match((await first.store.getConfig()).loginUi.logoDataUrl, /^data:image\/png;base64,/);
  // Next start: a logo is there, so nothing is uploaded again.
  const second = createTeamConsoleServer(cfg, { env: {}, catalogService, appIdUiService, iamService: fakeIamService(), store: first.store });
  await second.signInLogoReady;
  assert.equal(calls.length, 1);
});

test('deployment inputs: applied when they change, skipped when the same, never half-applied', async () => {
  const { PROD_ENV, fakeIamService } = await import('./helpers.js');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tc-da-'));
  const da = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64');
  const raw1 = da({
    console: { title: 'Platform team' },
    notes: '# Platform notes\n\n- Deploys on Thursdays',
    catalog: null,
    skills: { 'release-checklist': '---\nname: release-checklist\ndescription: Steps before a release.\n---\n\n1. Tag it.\n' }
  });
  const env = { ...PROD_ENV, STORAGE_MODE: 'local', DATA_DIR: dir, PORT: '0', DISABLE_LIVE_STATUS_FETCH: 'true', WORKPLANE_DA_CONFIG: raw1 };
  const cfg = loadConfig(env);
  const catalogService = createCatalogService(cfg, { fetchImpl: offlineFetch });
  const boot = (c, store) => createTeamConsoleServer(c, { env: {}, catalogService, iamService: fakeIamService(), skipSignInLogoSeed: true, ...(store ? { store } : {}) });

  const first = boot(cfg);
  assert.equal((await first.daConfigReady).applied, true);
  assert.equal((await first.store.getConfig()).title, 'Platform team');
  assert.equal((await first.store.getNotes()).title, 'Platform notes');
  assert.ok((await first.store.getAllSkillsForRepo())['release-checklist']);
  assert.match((await first.store.getAuditLog(1))[0].detail, /^Applied settings \(title\), team notes, 1 team skill/);

  // An Admin renames it; a redeploy with the same inputs keeps the Admin's edit.
  await first.store.updateConfig({ title: 'Renamed by an Admin' });
  const again = boot(cfg, first.store);
  assert.equal((await again.daConfigReady).reason, 'unchanged');
  assert.equal((await again.store.getConfig()).title, 'Renamed by an Admin');

  // Changed inputs apply again.
  const changed = boot(loadConfig({ ...env, WORKPLANE_DA_CONFIG: da({ console: { title: 'Platform & SRE' } }) }), first.store);
  assert.equal((await changed.daConfigReady).applied, true);
  assert.equal((await changed.store.getConfig()).title, 'Platform & SRE');

  // Invalid inputs change nothing and say why in the activity log.
  const bad = boot(loadConfig({ ...env, WORKPLANE_DA_CONFIG: da({ skills: { 'Bad Name': 'x' } }) }), first.store);
  assert.equal((await bad.daConfigReady).reason, 'invalid');
  assert.equal((await bad.store.getConfig()).title, 'Platform & SRE');
  assert.match((await bad.store.getAuditLog(1))[0].detail, /^Not applied:/);

  // With a team repo connected, the repo is the source of truth.
  const withRepo = boot(loadConfig({ ...env, TEAM_REPO: 'acme/workplane-config', WORKPLANE_DA_CONFIG: da({ console: { title: 'Ignored' } }) }), first.store);
  assert.equal((await withRepo.daConfigReady).reason, 'team-repo');
  assert.equal((await withRepo.store.getConfig()).title, 'Platform & SRE');
});

test('Admins get the Activity log and IBM Cloud deep links; the team catalog links to Catalog Management', async () => {
  const { buildAdminLinks } = await import('../src/adminLinks.js');
  const groups = buildAdminLinks({ usersAccessGroupId: 'AccessGroupId-u', teamCatalogId: 'cat-1', watsonxProjectId: 'wx-1' });
  const urls = groups.flatMap((g) => g.items.map((i) => i.url));
  assert.ok(urls.includes('https://cloud.ibm.com/iam/groups/AccessGroupId-u'));
  assert.ok(urls.includes('https://cloud.ibm.com/content-mgmt/catalogs/cat-1'));
  assert.ok(urls.every((u) => u.startsWith('https://')));
  assert.ok(!buildAdminLinks({}).flatMap((g) => g.items).some((i) => /watsonx/.test(i.label)), 'no watsonx link without a project');

  const srv = await startServer({ DEMO_MODE: 'true' });
  try {
    const r = await fetch(`${srv.baseUrl}/api/activity`);
    assert.equal(r.status, 200);
    assert.ok(Array.isArray((await r.json()).entries));
    const me = await (await fetch(`${srv.baseUrl}/api/me`)).json();
    assert.ok(Array.isArray(me.adminLinks) && me.adminLinks.length >= 3);
  } finally {
    await srv.close();
  }
  const fsP = await import('node:fs/promises');
  const src = (await fsP.readFile(new URL('../src/services/ibmCatalog.js', import.meta.url), 'utf8')) + (await fsP.readFile(new URL('../public/app.js', import.meta.url), 'utf8'));
  assert.doesNotMatch(src, /admin\/catalogs\/private/, 'that console URL is a 404');
  assert.match(src, /'Open Catalog Management ↗'/);
  assert.match(src, /title: 'Manage templates in IBM Cloud'/);
});

test('sample data: marked sample projects join the real ones only when switched on', async () => {
  const { createProjectsService } = await import('../src/services/ibmProjects.js');
  let on = false;
  const iamClient = { isConfigured: () => false };
  const svc = createProjectsService({ demoMode: false, projectsApiUrl: 'https://projects.example' }, { iamClient, sampleDataEnabled: async () => on });
  await assert.rejects(svc.listProjects(), (e) => e.code === 'projects_unavailable', 'off: no samples, the real error');
  on = true;
  const list = await svc.listProjects();
  assert.ok(list.length > 0 && list.every((p) => p.sample === true && p.id.startsWith('sample-')));
  const { buildDefaultConfig } = await import('../src/defaults.js');
  assert.equal(buildDefaultConfig({}, { apps: [], shortcuts: [] }).sampleData, false, 'off by default');
});

test('project discovery: the team list keeps to its resource group and added projects; Admins get the rest as suggestions', async () => {
  const { createProjectsService } = await import('../src/services/ibmProjects.js');
  const projects = [
    { id: 'aaaaaaaa-1', definition: { name: 'ours' }, resource_group_id: 'rg-team', location: 'us-south' },
    { id: 'bbbbbbbb-2', definition: { name: 'added' }, resource_group_id: 'rg-other', location: 'us-south' },
    { id: 'cccccccc-3', definition: { name: 'elsewhere' }, resource_group_id: 'rg-other', location: 'us-east' }
  ];
  const fetchImpl = async (url) => {
    const u = String(url);
    const body = u.includes('/configs') ? { configs: [] } : { projects };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const iamClient = { isConfigured: () => true, getToken: async () => 'tok', getAccessToken: async () => 'tok', authHeader: async () => 'Bearer tok' };
  const base = { demoMode: false, projectsApiUrl: 'https://projects.example', resourceGroupId: 'rg-team', region: 'us-south' };
  const on = createProjectsService({ ...base, projectDiscovery: true }, { iamClient, fetchImpl, importedProjectIds: async () => ['bbbbbbbb-2'] });
  const names = (await on.listProjects()).map((p) => p.name);
  assert.deepEqual(names.sort(), ['added', 'ours']);
  const sug = await on.listSuggestions();
  assert.equal(sug.enabled, true);
  assert.deepEqual(sug.suggestions.map((p) => p.name), ['elsewhere']);
  const off = createProjectsService({ ...base, projectDiscovery: false }, { iamClient, fetchImpl });
  assert.deepEqual(await off.listSuggestions(), { enabled: false, suggestions: [] });
});

test('out of AI tokens: people can ask an Admin once a day, and Admins can turn requests off', async () => {
  const srv = await startServer({ DEMO_MODE: 'true' });
  try {
    const ask = () => fetch(`${srv.baseUrl}/api/ai/allowance-request`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const first = await (await ask()).json();
    assert.equal(first.ok, true);
    assert.equal(first.already, undefined);
    assert.equal((await (await ask()).json()).already, true, 'one a day');
    const log = await (await fetch(`${srv.baseUrl}/api/activity`)).json();
    assert.equal(log.entries[0].action, 'allowance-request');
    await fetch(`${srv.baseUrl}/api/config`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aiAllowanceRequests: false }) });
    assert.equal((await ask()).status, 403);
  } finally {
    await srv.close();
  }
  const fsP = await import('node:fs/promises');
  const js = await fsP.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(js, /if \(state\.config\?\.aiAllowanceRequests === false\) return \[\];/);
  assert.match(js, /label: 'Customize AI'/);
});

test('notes heading, snapshot rollback, team avatar permissions, and AI context posture/activity', async () => {
  const srv = await startServer({ DEMO_MODE: 'true' });
  try {
    const patchCfg = (body) =>
      fetch(`${srv.baseUrl}/api/config`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const putNotes = (body) =>
      fetch(`${srv.baseUrl}/api/notes`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

    assert.equal((await patchCfg({ title: 'Before Rollback' })).status, 200);
    const n1 = await (await putNotes({ heading: 'Team Playbook', title: 'Sprint 1', markdown: '- Original line' })).json();
    assert.equal(n1.heading, 'Team Playbook');

    assert.equal((await patchCfg({ title: 'After Edit' })).status, 200);
    const act = await (await fetch(`${srv.baseUrl}/api/activity`)).json();
    const withSnap = act.entries.find((e) => e.snapshotId);
    assert.ok(withSnap, 'config edits save a rollback snapshot');
    assert.ok(withSnap.actorEmail, 'audit entries capture actorEmail for avatar matching');

    const rb = await fetch(`${srv.baseUrl}/api/activity/rollback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ snapshotId: withSnap.snapshotId })
    });
    assert.equal(rb.status, 200);
    const restoredCfg = await (await fetch(`${srv.baseUrl}/api/config`)).json();
    assert.equal(restoredCfg.title, 'Before Rollback');

    const forbiddenAvatar = await fetch(`${srv.baseUrl}/api/team/avatar`, {
      method: 'PUT',
      headers: { cookie: 'tc_demo_role=user', 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'alice@example.com', avatarDataUrl: '' })
    });
    assert.equal(forbiddenAvatar.status, 403, 'non-admins cannot change another member avatar');

    const allowedAvatar = await fetch(`${srv.baseUrl}/api/team/avatar`, {
      method: 'PUT',
      headers: { cookie: 'tc_demo_role=admin', 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'alice@example.com', avatarDataUrl: 'data:image/png;base64,iVBORw0KGgo=' })
    });
    assert.equal(allowedAvatar.status, 200);
  } finally {
    await srv.close();
  }

  const { buildTeamContextMd } = await import('../src/context.js');
  const md = buildTeamContextMd({
    config: { title: 'Workplane', assistantName: 'Workplane', aiEnabled: true, apps: [], shortcuts: [], sectionLayout: [] },
    notes: { heading: 'Team Playbook', title: 'Sprint 1', markdown: '- Check deploy' },
    projects: [{ id: 'p1', name: 'core-infra', status: 'Needs Attention', needsAttentionState: 'drift detected', consoleUrl: 'https://cloud.ibm.com/projects/p1', outputs: [], pinnedOutputs: [] }],
    workspace: { region: 'us-south', signInMethod: 'App ID', cbrMode: 'report', skillsCount: 2 },
    recentActivity: [{ action: 'edit', actorEmail: 'secret@example.com', detail: 'Updated branding', at: new Date().toISOString() }]
  });
  assert.match(md, /Team Playbook/);
  assert.match(md, /## Workspace posture/);
  assert.match(md, /## Recent team changes/);
  assert.match(md, /https:\/\/cloud\.ibm\.com\/projects\/p1/);
  assert.doesNotMatch(md, /secret@example\.com/);
});

test('UI refinements: 2-row project cap, import tab, status popover, L1/L2 tabs, activity avatars, admin apps & mobile condensing', async () => {
  const fs = await import('node:fs/promises');
  const [html, js, css, linksRaw] = await Promise.all([
    fs.readFile(new URL('../public/index.html', import.meta.url), 'utf8'),
    fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8'),
    fs.readFile(new URL('../public/styles.css', import.meta.url), 'utf8'),
    fs.readFile(new URL('../config/default-links.json', import.meta.url), 'utf8')
  ]);
  const links = JSON.parse(linksRaw);
  const byId = new Map(links.apps.map((a) => [a.id, a]));
  for (const id of ['ibm-billing', 'ibm-iam', 'ibm-catalog-mgmt', 'ibm-account', 'ibm-enterprise', 'ibm-cbr', 'ibm-resource-list', 'ibm-cloud-support']) {
    const app = byId.get(id);
    assert.ok(app, `${id} exists in default-links.json`);
    assert.ok(Array.isArray(app.categories) && app.categories.includes('admin'), `${id} includes admin category`);
  }
  assert.doesNotMatch(html, /tc-btn-projects-toggle|tc-btn-apps-toggle|tc-btn-import-project/);
  assert.match(html, /id="tc-notes-heading-input"/);
  assert.match(html, /id="tc-notes-char-count"/);
  assert.match(html, /class="tc-rich-toolbar" role="toolbar" aria-label="Formatting"/);
  assert.match(js, /function setupNotesEditor\(\)/);
  assert.match(js, /id: 'account-admin'/);
  assert.match(js, /if \(!admin && vis === 'available'\)/);
  assert.match(js, /const PROJECT_ROWS_CAP = 2;/);
  assert.match(js, /grid\.classList\.toggle\('is-capped', overflows\)/);
  assert.match(js, /function openProjectStatusPopover/);
  assert.match(js, /Import an existing project/);
  assert.match(js, /openConnectAiDrawer\('skills', \{ openAddSkill: true/);
  assert.match(js, /attachSkillPicker\(input, \(name\) => runSkillFromButton\(name/);
  assert.match(js, /attachSkillPicker\(\$\('tc-hero-input'\), \(name\) => runSkillFromButton\(name\)\)/);
  assert.match(js, /\/add-skill/);
  assert.match(js, /function createAssistantAvatar/);
  assert.match(js, /tok\.startsWith\('_'\) && tok\.endsWith\('_'\)/);
  assert.match(js, /for \(const id of THEME_IDS\)/);
  assert.match(js, /Even split[\s\S]*class: 'tc-cap-planner'/);
  assert.doesNotMatch(js, /statusLabel\.textContent = enabled \? 'On' : 'Off'/);
  assert.match(js, /variant: 'subtabs'/);
  assert.match(js, /class: 'tc-activity-meta'/);
  assert.match(js, /id: 'tc-settings-acc-assistant'/);
  assert.match(js, /focusSection = 'assistant';\s*renderPanel\(\);/);
  assert.match(css, /\.tc-chat-msg\.user \.tc-chat-skill-tag/);
  assert.match(css, /\.tc-assistant-avatar/);
  assert.match(css, /\.tc-scroll-fade-x\.has-more-right/);
  assert.match(css, /\.tc-view-outputs-link[\s\S]*?color:\s*var\(--tc-ink-secondary\)/);
  assert.match(css, /\.tc-subtabs[\s\S]*\.tc-subtab\.is-active/);
  assert.match(css, /@media \(max-width: 700px\)[\s\S]*\.tc-nav-label \{ display: none; \}/);
  assert.match(css, /@media \(max-width: 520px\)[\s\S]*\.tc-ai-pill-who/);
});

test('cache busting: index.html links versioned assets and is revalidated; versioned assets are immutable', async () => {
  const srv = await startServer({ DEMO_MODE: 'true' });
  try {
    const page = await fetch(`${srv.baseUrl}/`);
    assert.equal(page.headers.get('cache-control'), 'no-cache');
    const html = await page.text();
    const v = html.match(/href="styles\.css\?v=([a-f0-9]{12})"/)?.[1];
    assert.ok(v, 'styles.css carries ?v=<hash>');
    assert.match(html, new RegExp(`src="app\\.js\\?v=${v}"`));
    const js = await fetch(`${srv.baseUrl}/app.js?v=${v}`);
    assert.equal(js.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.match(await js.text(), new RegExp(`from './icons\\.js\\?v=${v}'`));
    const plain = await fetch(`${srv.baseUrl}/styles.css`);
    assert.equal(plain.headers.get('cache-control'), 'public, max-age=300');
  } finally {
    await srv.close();
  }
});

test('drawer a11y: focus goes to close, Tab is trapped, focus returns to the opener; no dead modal markup', async () => {
  const fs = await import('node:fs/promises');
  const [html, js] = await Promise.all([
    fs.readFile(new URL('../public/index.html', import.meta.url), 'utf8'),
    fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8')
  ]);
  // The shell lives in components.js (createDrawer); app.js wires it to the drawer markup.
  const comp = await fs.readFile(new URL('../public/components.js', import.meta.url), 'utf8');
  assert.match(js, /closeBtn: \$\('tc-drawer-close'\)/);
  assert.match(comp, /closeBtn\.focus\(/);
  assert.match(comp, /drawer\.addEventListener\('keydown', trap\)/);
  assert.match(comp, /opener\.focus\(/);
  assert.doesNotMatch(html, /id="tc-modal"|id="tc-notes-autosave"/);
});
