import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeIamService, PROD_ENV, startServer } from './helpers.js';

const ADMIN = 'admin@corp.example';
const USER = 'user@corp.example';
const OTHER = 'other@corp.example';

function api(srv, path, { method = 'GET', body, email = ADMIN, role = 'admin' } = {}) {
  return fetch(`${srv.baseUrl}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Cookie: srv.cookieFor(email, role) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  });
}
async function mint(srv, opts = {}) {
  const { email = ADMIN, role = 'admin', ...body } = opts;
  const res = await api(srv, '/api/mcp-tokens', { method: 'POST', email, role, body: { label: 'Coding agent', ttlDays: 30, ...body } });
  assert.equal(res.status, 201, await res.clone().text());
  return res.json();
}
const regen = (srv, id, who = {}) => api(srv, `/api/mcp-tokens/${encodeURIComponent(id)}/regenerate`, { method: 'POST', body: {}, ...who });
const listMcp = (srv, token) => fetch(`${srv.baseUrl}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });

test('Regenerate prompt: a replacement key with the same label and expiry choice; the old key stops working; both audited', async () => {
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService() });
  try {
    const first = await mint(srv, { label: 'Laptop agent', ttlDays: 90 });
    assert.equal((await listMcp(srv, first.token)).status, 200);
    const res = await regen(srv, first.record.id);
    assert.equal(res.status, 201);
    const next = await res.json();
    assert.match(next.token, /^tc_mcp_/);
    assert.notEqual(next.token, first.token);
    assert.equal(next.record.label, 'Laptop agent');
    assert.equal(next.ttlDays, 90);
    assert.equal(next.replaced.id, first.record.id);
    const days = (Date.parse(next.record.expiresAt) - Date.parse(next.record.createdAt)) / 86400000;
    assert.equal(Math.round(days), 90);
    assert.equal((await listMcp(srv, first.token)).status, 401);
    assert.equal((await listMcp(srv, next.token)).status, 200);
    const active = (await (await api(srv, '/api/mcp-tokens')).json()).tokens.filter((t) => t.active);
    assert.deepEqual(active.map((t) => t.id), [next.record.id]);
    const audit = (await srv.store.getAuditLog(10)).map((e) => `${e.action}: ${e.detail}`);
    assert.ok(audit.some((a) => /^mcp-token-revoke: Replaced MCP key "Laptop agent"/.test(a)), audit.join('\n'));
    assert.ok(audit.some((a) => /^mcp-token-create: Created MCP key "Laptop agent" .* to replace /.test(a)), audit.join('\n'));
    // A revoked key can't be regenerated.
    assert.equal((await regen(srv, first.record.id)).status, 409);
  } finally {
    await srv.close();
  }
});

test('Regenerate prompt: members only for their own keys, at the member cap, and not when self-service is off', async () => {
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService({ resolveMembership: async (e) => (e === ADMIN ? 'admin' : 'user') }) });
  const member = { email: USER, role: 'user' };
  try {
    const a = await mint(srv, { ...member, ttlDays: 7 });
    await mint(srv, { ...member, ttlDays: 30 });
    // At the 2-key cap a replacement still works: the old key is revoked in the same write.
    const r = await regen(srv, a.record.id, member);
    assert.equal(r.status, 201);
    const next = await r.json();
    assert.equal(next.ttlDays, 7);
    assert.equal(next.record.ownerRole, 'user');
    const theirs = await mint(srv, { email: OTHER, role: 'user' });
    assert.equal((await regen(srv, theirs.record.id, member)).status, 403);
    // Admins can replace anyone's key; it stays the member's.
    const byAdmin = await (await regen(srv, theirs.record.id)).json();
    assert.equal(byAdmin.record.ownerName, 'other');
    const off = await api(srv, '/api/config', { method: 'PUT', body: { mcpUserTokensEnabled: false } });
    assert.equal(off.status, 200);
    assert.equal((await regen(srv, next.record.id, member)).status, 403);
  } finally {
    await srv.close();
  }
});

test('Regenerate prompt: write keys keep write access and need agent actions on', async () => {
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService() });
  try {
    assert.equal((await api(srv, '/api/config', { method: 'PUT', body: { agents: { writeEnabled: true } } })).status, 200);
    const w = await mint(srv, { access: 'write', ttlDays: 1 });
    const next = await (await regen(srv, w.record.id)).json();
    assert.equal(next.record.access, 'write');
    assert.equal(next.ttlDays, 1);
    assert.equal((await api(srv, '/api/config', { method: 'PUT', body: { agents: { writeEnabled: false } } })).status, 200);
    assert.equal((await regen(srv, next.record.id)).status, 403);
  } finally {
    await srv.close();
  }
});

test('app.js: Regenerate prompt per key, with the confirm copy and the one-time prompt above the list', async () => {
  const fs = await import('node:fs/promises');
  const src = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(src, /This replaces the key\. Any agent using the old key stops working until you give it the new key\./);
  assert.match(src, /New key created — put it in TEAMSPACE_MCP_TOKEN and restart your agent \(the old key no longer works\)\./);
  assert.match(src, /keyRevealBlock\(minted\.token, \{ title: `New key for/);
  assert.match(src, /text: 'Regenerate prompt',\s+confirmText: 'Click again to replace the key'/);
  assert.match(src, /statusEl\.textContent = 'Replaced'/);
});
