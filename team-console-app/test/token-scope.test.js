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
  ['POST', '/api/catalog/team-das', { id: 'x' }],
  ['DELETE', '/api/catalog/team-das/x'],
  ['GET', '/api/team'],
  ['GET', '/api/team/account-users'],
  ['POST', '/api/team/members', { email: 'x@corp.example' }],
  ['PATCH', '/api/team/members/x', { role: 'admin' }],
  ['DELETE', '/api/team/members/x'],
  ['GET', '/api/skills'],
  ['GET', '/api/skills/team-da-architect'],
  ['PUT', '/api/skills/agent-skill', { content: '# x' }],
  ['PUT', '/api/skills/team-da-architect/enabled', { enabled: false }],
  ['DELETE', '/api/skills/team-da-architect'],
  ['GET', '/api/mcp-tokens'],
  ['POST', '/api/mcp-tokens', { ttlDays: 7 }],
  ['DELETE', '/api/mcp-tokens/x'],
  ['POST', '/api/chat', { prompt: 'hi' }],
  ['GET', '/api/ai/usage']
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
    assert.equal((await mcp.json()).result.tools.length, 10);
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

test('only Admins mint tokens, and only for 7, 30 or 90 days', async () => {
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService() });
  try {
    const asUser = await fetch(`${srv.baseUrl}/api/mcp-tokens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: srv.cookieFor('user@corp.example') },
      body: JSON.stringify({ ttlDays: 7 })
    });
    assert.equal(asUser.status, 403);
    const badTtl = await fetch(`${srv.baseUrl}/api/mcp-tokens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: srv.cookieFor('admin@corp.example', 'admin') },
      body: JSON.stringify({ ttlDays: 365 })
    });
    assert.equal(badTtl.status, 400);
  } finally {
    await srv.close();
  }
});
