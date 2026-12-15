import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createMcpHandler, withoutDiagrams } from '../src/mcp.js';
import { parseFleetPolicy } from '../src/policy.js';
import { configPatchFromConsoleJson, consoleJsonFromConfig } from '../src/repo/export.js';
import { CONSOLE_SCHEMA, validate } from '../src/repo/schemas.js';
import { createWatsonxService } from '../src/services/watsonx.js';
import { fakeIamService, PROD_ENV, startServer } from './helpers.js';

const ADMIN = 'admin@corp.example';
const MCP_TOKEN = 'tc_mcp_controls_test_token_0123456789abcdef'; // pragma: allowlist secret

async function withServer(env, fn) {
  const srv = await startServer({ ...PROD_ENV, MCP_API_TOKEN: MCP_TOKEN, ...env }, { iamService: fakeIamService() });
  const call = async (pathname, { method = 'GET', body } = {}) => {
    const res = await fetch(`${srv.baseUrl}${pathname}`, {
      method,
      headers: { Cookie: srv.cookieFor(ADMIN, 'admin'), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  const rpc = async (method, params = {}) => {
    const res = await fetch(`${srv.baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${MCP_TOKEN}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
    });
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  try {
    await fn({ srv, call, rpc });
  } finally {
    await srv.close();
  }
}

test('MCP switch: off answers 503 with a clear JSON message; locked by fleet policy says so', async () => {
  await withServer({}, async ({ call, rpc }) => {
    assert.equal((await rpc('tools/list')).status, 200);
    assert.equal((await call('/api/config', { method: 'PUT', body: { mcpEnabled: false } })).status, 200);
    const off = await rpc('tools/list');
    assert.equal(off.status, 503);
    assert.equal(off.data.code, 'mcp_disabled');
    assert.match(off.data.error, /turned off/);
  });
  const policy = JSON.stringify({ defaults: { 'mcp.enabled': false }, locked: ['mcp.enabled'] });
  await withServer({ FLEET_POLICY: policy }, async ({ srv, call, rpc }) => {
    await srv.fleetPolicyReady;
    const off = await rpc('tools/list');
    assert.equal(off.status, 503);
    assert.equal(off.data.lockedBy, 'Platform Team');
    assert.equal((await call('/api/config', { method: 'PUT', body: { mcpEnabled: true } })).status, 403);
  });
});

test('MCP scope: tools, resources and docs follow the projects, notes, skills and diagrams switches', async () => {
  await withServer({}, async ({ srv, call, rpc }) => {
    const names = async () => (await rpc('tools/list')).data.result.tools.map((t) => t.name);
    assert.ok((await names()).includes('get_team_notes'));
    await call('/api/config', { method: 'PUT', body: { mcpScope: { projects: false, notes: false, skills: true, diagrams: true } } });
    const tools = await names();
    assert.ok(!tools.includes('get_team_notes') && !tools.includes('list_projects_and_exports') && !tools.includes('get_project_outputs'));
    assert.ok(tools.includes('list_team_skills') && tools.includes('list_team_catalog'));
    const notes = await rpc('tools/call', { name: 'get_team_notes', arguments: {} });
    assert.equal(notes.data.result.isError, true);
    assert.match(notes.data.result.content[0].text, /turned off team notes/);
    const resources = (await rpc('resources/list')).data.result.resources.map((r) => r.uri);
    assert.ok(!resources.includes('team://notes') && !resources.includes('team://projects') && !resources.includes('team://docs/WORKSPACE.md'));
    assert.ok(resources.some((u) => u.startsWith('team://skills/')));
    const read = await rpc('resources/read', { uri: 'team://notes' });
    assert.equal(read.data.result.isError, true);
    // AGENTS.md over MCP leaves the notes out.
    await srv.store.saveNotes({ title: 'Team notes', markdown: 'SECRET-PLAN-NOTE' }, 'Ana');
    const agents = await rpc('resources/read', { uri: 'team://docs/AGENTS.md' });
    assert.doesNotMatch(agents.data.result.contents[0].text, /SECRET-PLAN-NOTE/);

    await call('/api/config', { method: 'PUT', body: { mcpScope: { projects: true, notes: true, skills: false, diagrams: true } } });
    assert.ok(!(await names()).includes('get_team_skill'));
    assert.ok(!(await rpc('resources/list')).data.result.resources.some((r) => r.uri.startsWith('team://skills/')));
  });

  // Diagrams off strips every diagrams field from what tools return.
  const store = {
    getConfig: async () => ({ mcpScope: { diagrams: false }, pinnedOutputs: {}, projectRepos: {}, apps: [], shortcuts: [] })
  };
  const mcp = createMcpHandler({
    store,
    config: {},
    getCatalog: async () => ({ privateOfferings: [{ name: 'x', diagrams: [{ url: 'https://d.example/a.svg' }] }] })
  });
  const res = await mcp.handlePayload({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_team_catalog', arguments: {} } });
  assert.doesNotMatch(res.result.content[0].text, /diagrams|d\.example/);
  assert.deepEqual(withoutDiagrams({ a: [{ diagrams: [1], b: 2 }] }), { a: [{ b: 2 }] });
});

test('Ask model: allowed list, Admin choice used for chat, refused outside the list, read-only when locked', async () => {
  const svc = createWatsonxService({ watsonxModelId: 'ibm/granite-4-h-small' }, { store: {} });
  assert.ok(svc.allowedModels({}).some((m) => m.id === 'meta-llama/llama-3-3-70b-instruct'));
  assert.equal(svc.modelFor({ aiModelId: 'meta-llama/llama-3-3-70b-instruct' }), 'meta-llama/llama-3-3-70b-instruct');
  assert.equal(svc.modelFor({ aiModelId: 'evil/unknown-model' }), 'ibm/granite-4-h-small');
  const custom = createWatsonxService({ watsonxModelId: 'ibm/custom-model' }, { store: {} });
  assert.ok(custom.allowedModels({}).some((m) => m.id === 'ibm/custom-model'));

  await withServer({}, async ({ call }) => {
    const models = await call('/api/ai/models');
    assert.equal(models.status, 200);
    assert.equal(models.data.lockedBy, '');
    assert.equal((await call('/api/config', { method: 'PUT', body: { aiModelId: 'mistralai/mistral-small-3-1-24b-instruct-2503' } })).status, 200);
    assert.equal((await call('/api/ai/models')).data.current, 'mistralai/mistral-small-3-1-24b-instruct-2503');
    const bad = await call('/api/config', { method: 'PUT', body: { aiModelId: 'someone/else-model' } });
    assert.equal(bad.status, 400);
    assert.match(bad.data.error, /only these models/);
  });
  const policy = JSON.stringify({ defaults: { 'assistant.model': 'meta-llama/llama-3-3-70b-instruct' }, locked: ['assistant.model'] });
  await withServer({ FLEET_POLICY: policy }, async ({ srv, call }) => {
    await srv.fleetPolicyReady;
    const models = (await call('/api/ai/models')).data;
    assert.equal(models.lockedBy, 'Platform Team');
    assert.equal(models.current, 'meta-llama/llama-3-3-70b-instruct');
    assert.equal((await call('/api/config', { method: 'PUT', body: { aiModelId: 'ibm/granite-4-h-small' } })).status, 403);
  });
});

test('console.json and fleet_policy carry the new keys through one schema', () => {
  const json = consoleJsonFromConfig({ title: 'T', aiModelId: 'ibm/granite-4-h-small', mcpEnabled: false, mcpUserTokensEnabled: false, mcpScope: { notes: false } });
  assert.equal(json.assistant.model, 'ibm/granite-4-h-small');
  assert.deepEqual(json.mcp, { enabled: false, userTokens: false, scope: { projects: true, notes: false, skills: true, diagrams: true } });
  assert.deepEqual(validate(CONSOLE_SCHEMA, json), []);
  assert.equal(consoleJsonFromConfig({ title: 'T' }).mcp, undefined, 'repos that never turn MCP off stay unchanged');
  const patch = configPatchFromConsoleJson(json);
  assert.equal(patch.mcpEnabled, false);
  assert.equal(patch.mcpUserTokensEnabled, false);
  assert.equal(patch.mcpScope.notes, false);
  assert.equal(patch.aiModelId, 'ibm/granite-4-h-small');
  assert.equal(parseFleetPolicy(JSON.stringify({ defaults: { 'mcp.userTokens': false, 'mcp.scope.diagrams': false }, locked: ['mcp.userTokens', 'mcp.scope.diagrams'] })).errors.length, 0);
  assert.ok(parseFleetPolicy(JSON.stringify({ defaults: { 'assistant.model': 'not a model' } })).errors.length);
});

test('app.js: Customize → AI has the MCP switch, scope switches and a lockable model picker', async () => {
  const src = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(src, /'Turn on the Workplane MCP server'/);
  assert.match(src, /policyLockBadge\(`mcpScope\.\$\{k\}`\)/);
  assert.match(src, /policyLockBadge\('aiModelId'\)/);
  assert.match(src, /modelSel\.disabled = Boolean\(m\.lockedBy\)/);
});
