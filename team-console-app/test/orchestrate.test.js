import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeIamService, PROD_ENV, startServer } from './helpers.js';
import { loadConfig } from '../src/config.js';
import { cleanOrchestrateCrn, orchestrateInstanceUrl } from '../src/orchestrate.js';
import { applyDirectAppLinks } from '../src/appLinks.js';
import { negotiateProtocolVersion, SUPPORTED_PROTOCOL_VERSIONS } from '../src/mcp.js';

const CRN = 'crn:v1:bluemix:public:watsonx-orchestrate:us-south:a/0123456789abcdef0123456789abcdef:11111111-2222-3333-4444-555555555555::';
const TRACE = '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01';

async function mintToken(srv, email = 'admin@corp.example', role = 'admin') {
  const res = await fetch(`${srv.baseUrl}/api/mcp-tokens`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: srv.cookieFor(email, role) },
    body: JSON.stringify({ label: 'Orchestrate', ttlDays: 7 })
  });
  assert.equal(res.status, 201);
  return (await res.json()).token;
}

// What watsonx Orchestrate's streamable_http client sends: Accept for JSON and SSE, traceparent always,
// tenant_id/agent_id when the toolkit allows them, then Mcp-Session-Id and MCP-Protocol-Version after initialize.
function orchestratePost(srv, token, payload, extra = {}) {
  return fetch(`${srv.baseUrl}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${token}`,
      traceparent: TRACE,
      agent_id: 'agent-42',
      tenant_id: 'tenant-7',
      ...extra
    },
    body: JSON.stringify(payload)
  });
}

test('protocol negotiation echoes a supported version and offers the newest otherwise', () => {
  assert.equal(negotiateProtocolVersion('2025-06-18'), '2025-06-18');
  assert.equal(negotiateProtocolVersion('2024-11-05'), '2024-11-05');
  assert.equal(negotiateProtocolVersion('1999-01-01'), SUPPORTED_PROTOCOL_VERSIONS[0]);
  assert.equal(negotiateProtocolVersion(undefined), SUPPORTED_PROTOCOL_VERSIONS[0]);
});

test('Orchestrate-style client: initialize, session id, tools/list, tools/call and per-call audit', async () => {
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService() });
  try {
    const token = await mintToken(srv);
    const init = await orchestratePost(srv, token, {
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'watsonx-orchestrate', version: '1.0' } }
    });
    assert.equal(init.status, 200);
    const sessionId = init.headers.get('mcp-session-id');
    assert.ok(sessionId);
    assert.equal((await init.json()).result.protocolVersion, '2025-06-18');

    const follow = { 'Mcp-Session-Id': sessionId, 'MCP-Protocol-Version': '2025-06-18' };
    const note = await orchestratePost(srv, token, { jsonrpc: '2.0', method: 'notifications/initialized' }, follow);
    assert.equal(note.status, 202);

    const list = await orchestratePost(srv, token, { jsonrpc: '2.0', id: 2, method: 'tools/list' }, follow);
    const tools = (await list.json()).result.tools;
    assert.ok(tools.length > 0);
    assert.ok(tools.every((t) => t.description), 'Orchestrate rejects tools without descriptions');

    const call = await orchestratePost(srv, token, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'get_team_notes', arguments: {} } }, follow);
    assert.equal(call.status, 200);

    const activity = await (await fetch(`${srv.baseUrl}/api/activity`, { headers: { Cookie: srv.cookieFor('admin@corp.example', 'admin') } })).json();
    const entry = activity.mcpCalls.find((e) => e.tool === 'get_team_notes');
    assert.ok(entry);
    assert.equal(entry.owner, 'admin@corp.example');
    assert.equal(entry.clientName, 'watsonx-orchestrate');
    assert.equal(entry.traceparent, TRACE);
    assert.equal(entry.agentId, 'agent-42');
    assert.equal(entry.tenantId, 'tenant-7');
    assert.ok(!activity.entries.some((e) => e.action === 'mcp-call'), 'agent calls stay out of the Admin change log');
  } finally {
    await srv.close();
  }
});

test('SSE-only Accept gets one event-stream message; bad protocol header is 400; GET is 405', async () => {
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService() });
  try {
    const token = await mintToken(srv);
    const sse = await orchestratePost(srv, token, { jsonrpc: '2.0', id: 1, method: 'ping' }, { Accept: 'text/event-stream' });
    assert.match(sse.headers.get('content-type'), /text\/event-stream/);
    assert.match(await sse.text(), /^event: message\ndata: \{"jsonrpc":"2.0","id":1,"result":\{\}\}\n\n$/);

    const bad = await orchestratePost(srv, token, { jsonrpc: '2.0', id: 1, method: 'ping' }, { 'MCP-Protocol-Version': '2020-01-01' });
    assert.equal(bad.status, 400);

    const viaApiKey = await fetch(`${srv.baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-API-Key': token },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })
    });
    assert.equal(viaApiKey.status, 200, 'Orchestrate API Key connections send the key in X-API-Key');

    const get = await fetch(`${srv.baseUrl}/mcp`, { headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' } });
    assert.equal(get.status, 405);
  } finally {
    await srv.close();
  }
});

test('MCP off switch and scope filters still apply to Orchestrate calls', async () => {
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService() });
  try {
    const token = await mintToken(srv);
    await srv.store.updateConfig({ mcpScope: { projects: true, notes: false, skills: true, diagrams: true } });
    const list = await (await orchestratePost(srv, token, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).json();
    assert.ok(!list.result.tools.some((t) => t.name === 'get_team_notes'));

    await srv.store.updateConfig({ mcpEnabled: false });
    const off = await orchestratePost(srv, token, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    assert.equal(off.status, 503);
  } finally {
    await srv.close();
  }
});

test('Test connection runs initialize + tools/list against itself and reports latency', async () => {
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService() });
  try {
    const token = await mintToken(srv);
    const post = (body) => fetch(`${srv.baseUrl}/api/mcp/test-connection`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: srv.cookieFor('admin@corp.example', 'admin') },
      body: JSON.stringify(body)
    });
    const ok = await (await post({ token })).json();
    assert.equal(ok.ok, true);
    assert.ok(ok.tools.includes('list_team_skills'));
    assert.equal(typeof ok.ms, 'number');
    assert.ok(SUPPORTED_PROTOCOL_VERSIONS.includes(ok.protocolVersion));

    const wrong = await (await post({ token: 'tc_mcp_' + 'x'.repeat(43) })).json();
    assert.equal(wrong.ok, false);
    assert.equal(wrong.status, 401);

    assert.equal((await post({ token: 'nope' })).status, 400);

    const viaToken = await fetch(`${srv.baseUrl}/api/mcp/test-connection`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ token })
    });
    assert.equal(viaToken.status, 403, 'MCP keys never reach /api/*');
  } finally {
    await srv.close();
  }
});

test('orchestrate_instance_crn: validated, opens the untouched app tile in the instance region', async () => {
  assert.equal(cleanOrchestrateCrn('crn:v1:bluemix:public:cloud-object-storage:global:a/x::'), '');
  assert.equal(cleanOrchestrateCrn(CRN), CRN);
  assert.equal(loadConfig({ ORCHESTRATE_INSTANCE_CRN: 'junk' }).orchestrateInstanceCrn, '');
  const url = orchestrateInstanceUrl(CRN);
  assert.equal(url, `https://cloud.ibm.com/services/watsonx-orchestrate/${encodeURIComponent(CRN)}`);
  const apps = applyDirectAppLinks([
    { id: 'watsonx-orchestrate', url: 'https://cloud.ibm.com/watsonx/overview' },
    { id: 'watsonx-ai', url: 'https://cloud.ibm.com/watsonx/overview' }
  ], { region: 'eu-de', orchestrateCrn: CRN });
  assert.equal(apps[0].url, 'https://us-south.watson-orchestrate.cloud.ibm.com/', 'the instance region wins');
  assert.equal(apps[1].url, 'https://eu-de.dataplatform.cloud.ibm.com/wx/home?context=wx');
  assert.equal(applyDirectAppLinks([{ id: 'watsonx-orchestrate', url: 'https://example.com/custom' }], { orchestrateCrn: CRN })[0].url, 'https://example.com/custom');

  const srv = await startServer({ ...PROD_ENV, ORCHESTRATE_INSTANCE_CRN: CRN }, { iamService: fakeIamService() });
  try {
    const cfg = await (await fetch(`${srv.baseUrl}/api/config`, { headers: { Cookie: srv.cookieFor('admin@corp.example', 'admin') } })).json();
    const tile = cfg.apps.find((a) => a.id === 'watsonx-orchestrate');
    if (tile) assert.equal(tile.url, 'https://us-south.watson-orchestrate.cloud.ibm.com/');
    const me = await (await fetch(`${srv.baseUrl}/api/me`, { headers: { Cookie: srv.cookieFor('admin@corp.example', 'admin') } })).json();
    assert.equal(JSON.stringify(me).includes(encodeURIComponent(CRN)), true);
  } finally {
    await srv.close();
  }
});
