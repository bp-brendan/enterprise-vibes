import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fakeIamService, makeTempDir, PROD_ENV, startServer } from './helpers.js';

// watsonx Orchestrate's MCP client is built on the official Python SDK (`mcp`). These tests replay that SDK's exact
// streamable HTTP sequence and headers (1.x `streamablehttp_client` + `ClientSession`, and 2.x `Client` in its default
// `auto` mode, which probes `server/discover` at a 2026 protocol version first). Every step must answer promptly: the
// SDK waits up to 5 minutes (its SSE read timeout) for a reply that never ends.

const STEP_MS = 3000;
const SDK_HEADERS = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };

async function mintToken(srv) {
  const res = await fetch(`${srv.baseUrl}/api/mcp-tokens`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: srv.cookieFor('admin@corp.example', 'admin') },
    body: JSON.stringify({ label: 'Python SDK', ttlDays: 7 })
  });
  assert.equal(res.status, 201);
  return (await res.json()).token;
}

function sdkRequest(srv, token, method, { body, headers = {} } = {}) {
  return fetch(`${srv.baseUrl}/mcp`, {
    method,
    headers: { ...SDK_HEADERS, Authorization: `Bearer ${token}`, ...headers },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(STEP_MS)
  });
}

async function handshake(srv, token, protocolVersion) {
  const init = await sdkRequest(srv, token, 'POST', {
    body: { jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion, capabilities: {}, clientInfo: { name: 'mcp', version: '0.1.0' } } }
  });
  assert.equal(init.status, 200);
  assert.match(init.headers.get('content-type'), /^application\/json/);
  const sessionId = init.headers.get('mcp-session-id');
  assert.ok(sessionId, 'initialize issues Mcp-Session-Id');
  const negotiated = (await init.json()).result.protocolVersion;
  assert.equal(negotiated, protocolVersion);
  const follow = { 'Mcp-Session-Id': sessionId, 'MCP-Protocol-Version': negotiated };

  const note = await sdkRequest(srv, token, 'POST', { body: { jsonrpc: '2.0', method: 'notifications/initialized' }, headers: follow });
  assert.equal(note.status, 202);
  assert.equal(note.headers.get('content-length'), '0');
  assert.equal(await note.text(), '');
  return follow;
}

async function useSession(srv, token, follow) {
  // The SDK opens its server→client stream next; 405 is allowed and it carries on without it.
  const get = await sdkRequest(srv, token, 'GET', { headers: { ...follow, Accept: 'text/event-stream' } });
  assert.equal(get.status, 405);
  await get.arrayBuffer();

  const list = await sdkRequest(srv, token, 'POST', { body: { jsonrpc: '2.0', id: 1, method: 'tools/list' }, headers: follow });
  assert.equal(list.status, 200);
  assert.ok(list.headers.get('content-length'), 'JSON replies carry Content-Length');
  assert.ok((await list.json()).result.tools.some((t) => t.name === 'get_team_notes'));

  const templates = await sdkRequest(srv, token, 'POST', { body: { jsonrpc: '2.0', id: 2, method: 'resources/templates/list' }, headers: follow });
  assert.deepEqual((await templates.json()).result, { resourceTemplates: [] });

  const call = await sdkRequest(srv, token, 'POST', {
    body: { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'get_team_notes', arguments: {} } },
    headers: follow
  });
  assert.equal(call.status, 200);
  assert.ok(!(await call.json()).result.isError);

  // Session termination on close.
  const del = await sdkRequest(srv, token, 'DELETE', { headers: follow });
  assert.equal(del.status, 204);
}

test('Python SDK 1.x sequence: initialize, initialized, GET, tools/list, tools/call, DELETE all answer promptly', async () => {
  const lines = [];
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService(), mcpLog: (l) => lines.push(JSON.parse(l)) });
  try {
    const token = await mintToken(srv);
    for (const version of ['2025-11-25', '2025-06-18', '2025-03-26']) {
      await useSession(srv, token, await handshake(srv, token, version));
    }
    const posts = lines.filter((l) => l.method === 'POST');
    assert.ok(posts.some((l) => l.rpc?.includes('tools/call') && l.status === 200 && l.finished && l.client === 'mcp'));
    assert.ok(lines.some((l) => l.method === 'GET' && l.status === 405));
    assert.ok(!JSON.stringify(lines).includes(token), 'the request log never holds the key');
    assert.ok(!JSON.stringify(lines).includes('admin@corp.example'));
  } finally {
    await srv.close();
  }
});

test('Python SDK 2.x auto mode: the 2026 server/discover probe is refused fast so it falls back to initialize', async () => {
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService(), mcpLog: null });
  try {
    const token = await mintToken(srv);
    const probe = await sdkRequest(srv, token, 'POST', {
      headers: { 'MCP-Protocol-Version': '2026-07-28' },
      body: {
        jsonrpc: '2.0', id: 1, method: 'server/discover',
        params: { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 'mcp', version: '0.1.0' } } }
      }
    });
    assert.equal(probe.status, 400);
    const err = (await probe.json()).error;
    assert.equal(err.code, -32600);
    assert.ok(err.data.supported.includes('2025-11-25'), 'only handshake-era versions listed, so the SDK uses initialize');
    // Same keep-alive connection, straight into the legacy handshake.
    await useSession(srv, token, await handshake(srv, token, '2025-11-25'));
  } finally {
    await srv.close();
  }
});

// Optional: the real SDK, when this machine has Python with `mcp` installed (set MCP_PYTHON to pick the interpreter).
const PY = process.env.MCP_PYTHON || 'python3';
const hasPythonSdk = spawnSync(PY, ['-c', 'import mcp.client.streamable_http'], { stdio: 'ignore' }).status === 0;

const PY_CLIENT = `
import asyncio, json, sys, inspect
import mcp.client.streamable_http as sh
from mcp import ClientSession
url, token = sys.argv[1], sys.argv[2]
hdr = {'Authorization': 'Bearer ' + token}
async def main():
    if hasattr(sh, 'streamablehttp_client') and 'headers' in inspect.signature(sh.streamablehttp_client).parameters:
        cm = sh.streamablehttp_client(url, headers=hdr)
    else:
        cm = sh.streamable_http_client(url, http_client=sh.create_mcp_http_client(headers=hdr))
    async with cm as streams:
        async with ClientSession(streams[0], streams[1]) as s:
            await s.initialize()
            tools = await s.list_tools()
            res = await s.call_tool('get_team_notes', {})
            print(json.dumps({'tools': len(tools.tools), 'isError': bool(getattr(res, 'isError', False) or getattr(res, 'is_error', False))}))
asyncio.run(asyncio.wait_for(main(), 20))
`;

test('real Python SDK client completes initialize → list_tools → call_tool', { skip: hasPythonSdk ? false : 'Python mcp SDK not installed' }, async () => {
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService(), mcpLog: null });
  const dir = await makeTempDir('tc-py-');
  try {
    const token = await mintToken(srv);
    const script = path.join(dir, 'client.py');
    await fs.writeFile(script, PY_CLIENT);
    const child = spawn(PY, ['-I', script, `${srv.baseUrl}/mcp`, token]);
    let out = '';
    let errOut = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (errOut += d));
    const code = await new Promise((resolve) => {
      const timer = setTimeout(() => child.kill('SIGKILL'), 30_000);
      child.on('close', (c) => { clearTimeout(timer); resolve(c); });
    });
    assert.equal(code, 0, errOut.slice(-2000));
    const result = JSON.parse(out.trim().split('\n').pop());
    assert.ok(result.tools > 0);
    assert.equal(result.isError, false);
  } finally {
    await srv.close();
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});
