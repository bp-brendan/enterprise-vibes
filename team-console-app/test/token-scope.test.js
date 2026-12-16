import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeIamService, PROD_ENV, startServer } from './helpers.js';

const MCP_LIST = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });

async function mintToken(srv, ttlDays = 7) {
  const res = await fetch(`${srv.baseUrl}/api/mcp-tokens`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: srv.cookieFor('admin@corp.example', 'admin') },
    body: JSON.stringify({ label: 'Agent', ttlDays })
  });
  assert.equal(res.status, 201);
  return res.json();
}

function postMcp(srv, token) {
  return fetch(`${srv.baseUrl}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: MCP_LIST
  });
}

// Every /api/* route a person can call. Tokens must get 403 on all of them.
const API_ROUTES = [
  ['GET', '/api/me'],
  ['PUT', '/api/me/avatar', {}],
  ['PUT', '/api/me/app-prefs', {}],
  ['GET', '/api/config'],
  ['PUT', '/api/config', { title: 'Agent edit' }],
  ['PUT', '/api/config/pinned-outputs', { projectId: 'p', outputKey: 'k' }],
  ['PUT', '/api/login-ui', {}],
  ['GET', '/api/notes'],
  ['PUT', '/api/notes', { markdown: 'agent was here' }],
  ['GET', '/api/status'],
  ['GET', '/api/projects'],
  ['POST', '/api/projects', { name: 'agent-proj' }],
  ['GET', '/api/projects/x/outputs'],
  ['GET', '/api/catalog'],
  ['GET', '/api/catalog/public-das'],
  ['GET', '/api/catalog/community-das'],
  ['POST', '/api/catalog/team-das', { id: 'x' }],
  ['DELETE', '/api/catalog/team-das/x'],
  ['GET', '/api/team'],
  ['GET', '/api/team/account-users'],
  ['POST', '/api/team/members', { email: 'x@corp.example' }],
  ['PATCH', '/api/team/members/x', { role: 'admin' }],
  ['DELETE', '/api/team/members/x'],
  ['GET', '/api/skills'],
  ['GET', '/api/cards'],
  ['GET', '/api/cards/home'],
  ['GET', '/api/cards/failed-deploys/data'],
  ['POST', '/api/cards/preview', {}],
  ['PUT', '/api/cards/x', {}],
  ['PUT', '/api/cards/x/enabled', { enabled: false }],
  ['DELETE', '/api/cards/x'],
  ['PUT', '/api/me/card-pins', { pins: [] }],
  ['PUT', '/api/me/cards', { cards: [] }],
  ['GET', '/api/skills/team-da-architect'],
  ['PUT', '/api/skills/agent-skill', { content: '# x' }],
  ['PUT', '/api/skills/team-da-architect/enabled', { enabled: false }],
  ['DELETE', '/api/skills/team-da-architect'],
  ['GET', '/api/mcp-tokens'],
  ['POST', '/api/mcp-tokens', { ttlDays: 7 }],
  ['DELETE', '/api/mcp-tokens/x'],
  ['POST', '/api/mcp-tokens/x/regenerate', {}],
  ['POST', '/api/chat', { prompt: 'hi' }],
  ['GET', '/api/ai/usage'],
  ['GET', '/api/ai/estimates']
];

test('mcp-readonly tokens get 403 on every /api/* route except the allowed ones', async () => {
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService() });
  try {
    const { token } = await mintToken(srv);
    for (const [method, route, body] of API_ROUTES) {
      const res = await fetch(`${srv.baseUrl}${route}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body ? { 'Content-Type': 'application/json' } : {})
        },
        body: body ? JSON.stringify(body) : undefined
      });
      assert.equal(res.status, 403, `${method} ${route} must be 403 for an MCP token`);
    }
    // Nothing the token tried was written.
    const notes = await srv.store.getNotes();
    assert.doesNotMatch(notes.markdown, /agent was here/);
    assert.notEqual((await srv.store.getConfig()).title, 'Agent edit');
  } finally {
    await srv.close();
  }
});

test('mcp-readonly tokens can use /mcp, /api/docs/*, the Agent Kit and the skills bundle', async () => {
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService() });
  try {
    const { token } = await mintToken(srv);
    const mcp = await postMcp(srv, token);
    assert.equal(mcp.status, 200);
    assert.equal((await mcp.json()).result.tools.length, 14);
    for (const route of ['/api/docs/AGENTS.md', '/api/docs/DESIGN.md', '/api/docs/WORKSPACE.md', '/api/agent-kit.zip', '/api/skills/bundle.zip']) {
      const res = await fetch(`${srv.baseUrl}${route}`, { headers: { Authorization: `Bearer ${token}` } });
      assert.equal(res.status, 200, `${route} must allow an MCP token`);
    }
  } finally {
    await srv.close();
  }
});

test('/mcp refuses revoked tokens', async () => {
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService() });
  try {
    const { token, record } = await mintToken(srv);
    assert.equal((await postMcp(srv, token)).status, 200);
    const rev = await fetch(`${srv.baseUrl}/api/mcp-tokens/${encodeURIComponent(record.id)}`, {
      method: 'DELETE',
      headers: { Cookie: srv.cookieFor('admin@corp.example', 'admin') }
    });
    assert.equal(rev.status, 200);
    assert.equal((await postMcp(srv, token)).status, 401);
    const doc = await fetch(`${srv.baseUrl}/api/docs/AGENTS.md`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(doc.status, 401);
  } finally {
    await srv.close();
  }
});

test('/mcp refuses expired tokens', async () => {
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService() });
  try {
    const { token, record } = await mintToken(srv);
    await srv.store.updateMcpTokens((list) =>
      list.map((rec) => (rec.id === record.id ? { ...rec, expiresAt: new Date(Date.now() - 1000).toISOString() } : rec))
    );
    assert.equal((await postMcp(srv, token)).status, 401);
    const listed = await (await fetch(`${srv.baseUrl}/api/mcp-tokens`, { headers: { Cookie: srv.cookieFor('admin@corp.example', 'admin') } })).json();
    assert.equal(listed.tokens.find((t) => t.id === record.id).active, false);
  } finally {
    await srv.close();
  }
});

test('/mcp refuses unknown bearer tokens and cross-origin browsers', async () => {
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService() });
  try {
    assert.equal((await postMcp(srv, 'tc_mcp_not-a-real-token')).status, 401);
    const { token } = await mintToken(srv);
    const crossOrigin = await fetch(`${srv.baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, Origin: 'https://evil.example' },
      body: MCP_LIST
    });
    assert.equal(crossOrigin.status, 403);
  } finally {
    await srv.close();
  }
});

test('the MCP_API_TOKEN env token is read-only too', async () => {
  const staticToken = 'static-mcp-token-for-tests-0123456789'; // pragma: allowlist secret
  const srv = await startServer({ ...PROD_ENV, MCP_API_TOKEN: staticToken }, { iamService: fakeIamService() });
  try {
    assert.equal((await postMcp(srv, staticToken)).status, 200);
    const cfg = await fetch(`${srv.baseUrl}/api/config`, { headers: { Authorization: `Bearer ${staticToken}` } });
    assert.equal(cfg.status, 403);
  } finally {
    await srv.close();
  }
});

test('members mint personal 7/30d keys by default, lastUsed/client track on /mcp, removal & Admin toggle revoke access', async () => {
  let members = [{ iamId: 'iam-user-1', name: 'User One', email: 'user@corp.example', role: 'user' }];
  const iamService = fakeIamService({
    listTeam: async () => ({ usersGroupId: 'ug', adminsGroupId: 'ag', members: [...members] }),
    removeMember: async (iamId) => {
      members = members.filter((m) => m.iamId !== iamId);
      return { ok: true, iamId };
    }
  });
  const srv = await startServer(PROD_ENV, { iamService });
  try {
    const adminCookie = srv.cookieFor('admin@corp.example', 'admin');
    const userCookie = srv.cookieFor('user@corp.example');

    // Admin mints a 90d token and a bad TTL rejects
    const badTtl = await fetch(`${srv.baseUrl}/api/mcp-tokens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ ttlDays: 365 })
    });
    assert.equal(badTtl.status, 400);
    const adminMint = await mintToken(srv, 90);

    // User mints personal key (30d ok, 90d rejected, max 2 active, only sees own keys)
    const userBadTtl = await fetch(`${srv.baseUrl}/api/mcp-tokens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: userCookie },
      body: JSON.stringify({ ttlDays: 90 })
    });
    assert.equal(userBadTtl.status, 400);

    const mintUser = (label) =>
      fetch(`${srv.baseUrl}/api/mcp-tokens`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: userCookie },
        body: JSON.stringify({ label, ttlDays: 30 })
      });
    const u1Res = await mintUser('Claude Code');
    assert.equal(u1Res.status, 201);
    const u1 = await u1Res.json();
    const u2Res = await mintUser('Cursor');
    assert.equal(u2Res.status, 201);
    const u2 = await u2Res.json();
    assert.equal((await mintUser('Third Key')).status, 400, 'max 2 active personal keys');

    // Calling /mcp with initialize records client name and lastUsedAt without exposing prefix/email in /api/team
    const initRes = await fetch(`${srv.baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${u1.token}` },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 10,
        method: 'initialize',
        params: { protocolVersion: '2024-11-05', clientInfo: { name: 'Claude Code', version: '1.2.3' }, capabilities: {} }
      })
    });
    assert.equal(initRes.status, 200);

    const userListed = await (await fetch(`${srv.baseUrl}/api/mcp-tokens`, { headers: { Cookie: userCookie } })).json();
    assert.equal(userListed.tokens.length, 2, 'User sees only their own 2 keys');
    const tracked = userListed.tokens.find((t) => t.id === u1.record.id);
    assert.ok(tracked.lastUsedAt);
    assert.equal(tracked.lastClientName, 'Claude Code');

    const teamRes = await (await fetch(`${srv.baseUrl}/api/team`, { headers: { Cookie: userCookie } })).json();
    const agentEntry = (teamRes.connectedAgents || []).find((a) => a.id === u1.record.id);
    assert.ok(agentEntry);
    assert.equal(agentEntry.lastClientName, 'Claude Code');
    assert.equal(agentEntry.prefix, undefined, 'connectedAgents must not leak key prefix');
    assert.equal(agentEntry.ownerEmail, undefined, 'connectedAgents must not leak member emails');

    // User cannot revoke Admin key, and removing User revokes their remaining keys automatically
    assert.equal(
      (await fetch(`${srv.baseUrl}/api/mcp-tokens/${encodeURIComponent(adminMint.record.id)}`, { method: 'DELETE', headers: { Cookie: userCookie } })).status,
      403
    );
    assert.equal(
      (await fetch(`${srv.baseUrl}/api/team/members/iam-user-1`, { method: 'DELETE', headers: { Cookie: adminCookie } })).status,
      200
    );
    assert.equal((await postMcp(srv, u1.token)).status, 401);
    assert.equal((await postMcp(srv, u2.token)).status, 401);

    // Turning mcpUserTokensEnabled off blocks member self-service mint/list while keeping Admin minting working
    assert.equal(
      (await fetch(`${srv.baseUrl}/api/config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
        body: JSON.stringify({ mcpUserTokensEnabled: false })
      })).status,
      200
    );
    assert.equal((await fetch(`${srv.baseUrl}/api/mcp-tokens`, { headers: { Cookie: userCookie } })).status, 403);
    assert.equal((await mintUser('Blocked now')).status, 403);
  } finally {
    await srv.close();
  }
});
