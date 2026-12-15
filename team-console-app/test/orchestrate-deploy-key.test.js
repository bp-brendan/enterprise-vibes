import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { fakeIamService, PROD_ENV, startServer } from './helpers.js';

const KEY_A = 'tc_mcp_' + 'A'.repeat(43);
const KEY_B = 'tc_mcp_' + 'B'.repeat(43);
const listMcp = (srv, token) =>
  fetch(`${srv.baseUrl}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });

test('Deploy key: stored hash-only as a read-only "watsonx Orchestrate (deploy)" key that works on /mcp', async () => {
  const srv = await startServer({ ...PROD_ENV, ORCHESTRATE_MCP_KEY: KEY_A }, { iamService: fakeIamService() });
  try {
    await srv.deployKeyReady;
    assert.equal((await listMcp(srv, KEY_A)).status, 200);
    const keys = await srv.auth.listMcpTokens();
    assert.equal(keys.length, 1);
    assert.equal(keys[0].label, 'watsonx Orchestrate (deploy)');
    assert.equal(keys[0].access, 'read');
    assert.equal(keys[0].source, 'deploy');
    assert.equal(keys[0].active, true);
    const raw = JSON.stringify(await srv.store.getMcpTokens());
    assert.ok(!raw.includes(KEY_A), 'plaintext key never stored');
    // Restart with the same secret: nothing changes.
    assert.deepEqual(await srv.auth.ensureDeployMcpKey(KEY_A), { changed: false });
    assert.equal((await srv.auth.listMcpTokens()).length, 1);
  } finally {
    await srv.close();
  }
});

test('Deploy key: a rotated secret revokes the old deploy key; a revoked key is not brought back', async () => {
  const srv = await startServer({ ...PROD_ENV, ORCHESTRATE_MCP_KEY: KEY_A }, { iamService: fakeIamService() });
  try {
    await srv.deployKeyReady;
    assert.deepEqual(await srv.auth.ensureDeployMcpKey(KEY_B), { changed: true });
    assert.equal((await listMcp(srv, KEY_A)).status, 401);
    assert.equal((await listMcp(srv, KEY_B)).status, 200);
    const active = (await srv.auth.listMcpTokens()).filter((k) => k.active);
    assert.equal(active.length, 1);
    await srv.auth.revokeMcpToken(active[0].id);
    assert.deepEqual(await srv.auth.ensureDeployMcpKey(KEY_B), { changed: false });
    assert.equal((await listMcp(srv, KEY_B)).status, 401);
  } finally {
    await srv.close();
  }
});

test('Deploy key: Regenerate prompt replaces it like any other key', async () => {
  const srv = await startServer({ ...PROD_ENV, ORCHESTRATE_MCP_KEY: KEY_A }, { iamService: fakeIamService() });
  try {
    await srv.deployKeyReady;
    const [rec] = await srv.auth.listMcpTokens();
    const next = await srv.auth.regenerateMcpToken(rec.id, { isAdmin: true });
    assert.equal(next.record.label, 'watsonx Orchestrate (deploy)');
    assert.equal(next.ttlDays, 90);
    assert.equal((await listMcp(srv, KEY_A)).status, 401);
    assert.equal((await listMcp(srv, next.token)).status, 200);
    assert.deepEqual(await srv.auth.ensureDeployMcpKey(KEY_A), { changed: false });
  } finally {
    await srv.close();
  }
});

test('Deploy key: malformed or empty values are ignored', async () => {
  const srv = await startServer({ ...PROD_ENV, ORCHESTRATE_MCP_KEY: 'not-a-key' }, { iamService: fakeIamService() });
  try {
    await srv.deployKeyReady;
    assert.equal((await srv.auth.listMcpTokens()).length, 0);
  } finally {
    await srv.close();
  }
});

test('Deploy registration script exists and never echoes the key', async () => {
  const script = await fs.readFile(new URL('../../modules/team-console-core/scripts/orchestrate-register.sh', import.meta.url), 'utf8').catch(() => '');
  if (!script) return; // the app image ships without the Terraform module
  assert.ok(!/echo[^\n]*\$\{?MCP_KEY/.test(script));
});

test('Deploy key with orchestrate_write_access stays read-only for 365 days; a person creates the write key', async () => {
  const srv = await startServer({ ...PROD_ENV, ORCHESTRATE_MCP_KEY: KEY_A, ORCHESTRATE_WRITE_ACCESS: 'true', ADMIN_EMAILS: 'admin@corp.example' }, { iamService: fakeIamService() });
  try {
    await srv.deployKeyReady;
    const [key] = await srv.auth.listMcpTokens();
    assert.equal(key.access, 'read');
    assert.equal(key.ownerEmail, '');
    assert.equal(Math.round((Date.parse(key.expiresAt) - Date.parse(key.createdAt)) / 86400000), 365);
    assert.equal((await listMcp(srv, KEY_A)).status, 200);
    const me = await (await fetch(`${srv.baseUrl}/api/me`, { headers: { Cookie: srv.cookieFor('admin@corp.example', 'admin') } })).json();
    assert.equal(me.orchestrateWriteRequested, true);
    const [agent] = (await srv.auth.listConnectedAgents({ viewerAdmin: true }));
    assert.equal(agent.deploy, true);
    assert.equal(agent.write, false);
    assert.ok(agent.expiresAt);
  } finally {
    await srv.close();
  }
});

test('Deploy key: a 7-day write key from an earlier release is downgraded to read-only, never revived once revoked', async () => {
  const srv = await startServer({ ...PROD_ENV }, { iamService: fakeIamService() });
  try {
    const { createHash } = await import('node:crypto');
    const hash = (t) => createHash('sha256').update(t).digest('hex');
    const created = new Date(Date.now() - 10 * 86400000).toISOString();
    const old = (id, token, extra = {}) => ({ id, label: 'watsonx Orchestrate (deploy)', prefix: 'tc_mcp_…', hash: hash(token), ownerEmail: 'admin@corp.example', ownerName: 'admin', ownerRole: 'admin', access: 'write', source: 'deploy', createdAt: created, expiresAt: new Date(Date.parse(created) + 7 * 86400000).toISOString(), revokedAt: null, ...extra });
    await srv.store.updateMcpTokens(() => [old('mcp_a', KEY_A), old('mcp_b', KEY_B, { revokedAt: created })]);
    assert.deepEqual(await srv.auth.ensureDeployMcpKey(KEY_A), { changed: true });
    const a = (await srv.auth.listMcpTokens()).find((k) => k.id === 'mcp_a');
    assert.equal(a.access, 'read');
    assert.equal(a.active, true);
    assert.equal(a.ownerEmail, '');
    assert.equal((await listMcp(srv, KEY_A)).status, 200);
    assert.deepEqual(await srv.auth.ensureDeployMcpKey(KEY_B), { changed: false });
    assert.equal((await listMcp(srv, KEY_B)).status, 401);
  } finally {
    await srv.close();
  }
});

test('app.js: Orchestrate guided setup offers write access only when agent actions are on', async () => {
  const js = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(js, /const writeAllowed = Boolean\(state\.config\?\.agents\?\.writeEnabled && !state\.config\?\.agents\?\.readOnly\);/);
  assert.match(js, /writeAllowed && !write \? el\('button', \{ type: 'button', class: 'tc-link-btn', text: 'Use a write key instead'/);
});
