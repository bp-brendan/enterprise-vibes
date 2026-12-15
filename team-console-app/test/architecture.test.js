import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { loadConfig } from '../src/config.js';
import { createStore } from '../src/store.js';
import { createProjectsService } from '../src/services/ibmProjects.js';
import { buildGraph, classifyResource, createArchitectureService, plumbingLabel, sanitizeState, withArchitectureLine } from '../src/architecture.js';
import { DEFAULT_DIAGRAM_STYLE, layoutGraph, parseDiagramStyle, renderSvg, toMermaid, toText } from '../public/architectureLayout.js';
import { validateSkillFile } from '../src/repo/schemas.js';
import { fakeIamService, jsonResponse, makeTempDir, PROD_ENV, startServer } from './helpers.js';

const SECRET = 'S3cr3t-value-that-must-never-leak'; // pragma: allowlist secret
const SKILL = await fs.readFile(new URL('../default-skills/carbon-diagram-style/SKILL.md', import.meta.url), 'utf8');

/** A Terraform v4 state with secrets in attributes, outputs, data sources, for_each keys and helper resources. */
function sampleState() {
  const inst = (attrs, deps = [], extra = {}) => ({ attributes: { ...attrs, password: SECRET, connection_string: `postgres://u:${SECRET}@h` }, sensitive_attributes: [[{ type: 'get_attr', value: 'password' }]], dependencies: deps, ...extra });
  return {
    version: 4,
    serial: 12,
    lineage: 'abc',
    outputs: { db_password: { value: SECRET, sensitive: true }, app_url: { value: `https://${SECRET}.example` } },
    resources: [
      { mode: 'data', type: 'ibm_resource_group', name: 'rg', instances: [{ attributes: { id: SECRET } }] },
      { mode: 'managed', type: 'ibm_resource_instance', name: 'cos', instances: [inst({ id: 'crn:v1:bluemix:public:cloud-object-storage:global:a/1::cos1::', crn: 'crn:v1:bluemix:public:cloud-object-storage:global:a/1::cos1::', region: 'global', credentials: { apikey: SECRET } })] },
      { mode: 'managed', type: 'ibm_cos_bucket', name: 'media', module: 'module.storage["prod-secret-key"]', instances: [inst({ id: 'bucket-1', region: 'us-south' }, ['ibm_resource_instance.cos', 'data.ibm_resource_group.rg'])] },
      { mode: 'managed', type: 'ibm_code_engine_app', name: 'app', instances: [inst({ id: 'app-1', region: 'us-south', run_env_variables: [{ value: SECRET }] }, ['ibm_iam_authorization_policy.ce_cos', 'module.storage["prod-secret-key"].ibm_cos_bucket.media'], { status: 'tainted' })] },
      { mode: 'managed', type: 'ibm_iam_authorization_policy', name: 'ce_cos', instances: [inst({ id: 'pol-1' }, ['ibm_resource_instance.cos'])] },
      { mode: 'managed', type: 'ibm_resource_key', name: 'cos_key', instances: [inst({ id: 'key-1', credentials_json: SECRET }, ['ibm_resource_instance.cos'])] },
      { mode: 'managed', type: 'random_string', name: 'suffix', instances: [{ attributes: { id: SECRET, result: SECRET } }] },
      { mode: 'managed', type: 'ibm_sm_secret', name: 'hidden_id', instances: [{ attributes: { id: SECRET }, sensitive_attributes: [[{ type: 'get_attr', value: 'id' }]] }] },
      { mode: 'managed', type: 'ibm_is_vpc', name: 'vpc', instances: [inst({ id: 'r006-vpc', crn: 'crn:v1:bluemix:public:is:us-south:a/1::vpc:r006-vpc' }), inst({ id: 'r006-vpc2' })] }
    ]
  };
}

test('classification: function lanes and icons from the curated table; plumbing collapses; skill overrides win', () => {
  const lane = (t, o) => classifyResource(t, o).lane;
  assert.equal(lane('ibm_code_engine_app'), 'Compute');
  assert.equal(lane('ibm_container_vpc_cluster'), 'Compute');
  assert.equal(lane('ibm_is_instance'), 'Compute');
  assert.equal(lane('ibm_is_vpc'), 'Networking');
  assert.equal(lane('ibm_tg_gateway'), 'Networking');
  assert.equal(lane('ibm_is_security_group_rule'), 'Security');
  assert.equal(lane('ibm_cos_bucket'), 'Storage');
  assert.equal(lane('ibm_database'), 'Storage');
  assert.equal(lane('ibm_kms_key'), 'Security');
  assert.equal(lane('ibm_sm_secret'), 'Security');
  assert.equal(lane('ibm_logs_router_tenant'), 'Observability');
  assert.equal(lane('ibm_atracker_target'), 'Observability');
  assert.equal(lane('ibm_event_streams_topic'), 'Integration');
  assert.equal(lane('some_unknown_thing'), 'Other');
  // Generic resource instances go by their CRN's catalog service.
  assert.equal(lane('ibm_resource_instance', { crn: 'crn:v1:bluemix:public:pm-20:us-south:a/1::wx::' }), 'AI');
  assert.equal(lane('ibm_resource_instance', { crn: 'crn:v1:bluemix:public:cloud-object-storage:global:a/1::c::' }), 'Storage');
  assert.equal(lane('ibm_resource_instance', { crn: 'crn:v1:bluemix:public:logs:eu-de:a/1::l::' }), 'Observability');
  // Product names come from the status map and stay on nodes.
  assert.equal(classifyResource('ibm_code_engine_app').product, 'Code Engine');
  assert.equal(classifyResource('ibm_resource_instance', { crn: 'crn:v1:bluemix:public:cloud-object-storage:global:a/1::c::' }).product, 'Object Storage');
  for (const t of ['ibm_iam_authorization_policy', 'ibm_iam_access_group_policy', 'ibm_iam_trusted_profile_policy', 'ibm_resource_key', 'random_string', 'time_sleep', 'null_resource']) assert.ok(plumbingLabel(t), `${t} is plumbing`);
  for (const t of ['ibm_iam_trusted_profile', 'ibm_iam_access_group', 'ibm_cos_bucket']) assert.equal(plumbingLabel(t), '', `${t} is drawn`);
  const style = parseDiagramStyle('```diagram-style\ntype.ibm_cr_*: Integration\ntype.ibm_code_engine_app: AI\n```').style;
  assert.equal(lane('ibm_cr_namespace', { style }), 'Integration');
  assert.equal(lane('ibm_code_engine_app', { style }), 'AI');
  assert.equal(lane('ibm_code_engine_job', { style }), 'Compute');
});

test('sanitization: only type, name, module, id/CRN, region, dependencies and status survive; no attribute value leaks', () => {
  const out = sanitizeState(sampleState());
  const json = JSON.stringify(out);
  assert.doesNotMatch(json, /S3cr3t|prod-secret-key|postgres|apikey|password|credentials/);
  assert.ok(!out.some((r) => r.type === 'ibm_resource_group'), 'data sources dropped');
  const allowed = new Set(['address', 'type', 'name', 'module', 'count', 'id', 'crn', 'region', 'dependencies', 'status']);
  for (const r of out) for (const k of Object.keys(r)) assert.ok(allowed.has(k), `unexpected field ${k}`);
  const bucket = out.find((r) => r.type === 'ibm_cos_bucket');
  assert.equal(bucket.module, 'module.storage');
  assert.equal(bucket.address, 'module.storage.ibm_cos_bucket.media');
  assert.deepEqual(bucket.dependencies, ['ibm_resource_instance.cos'], 'data deps dropped');
  assert.equal(out.find((r) => r.type === 'ibm_code_engine_app').status, 'tainted');
  assert.ok(!('id' in out.find((r) => r.type === 'random_string')), 'non-IBM ids (random results) are values, not ids');
  assert.ok(!('id' in out.find((r) => r.type === 'ibm_sm_secret')), 'a sensitive id is dropped');
  const vpc = out.find((r) => r.type === 'ibm_is_vpc');
  assert.equal(vpc.count, 2);
  assert.equal(vpc.region, 'us-south');
  assert.deepEqual(sanitizeState(null), []);
  assert.deepEqual(sanitizeState({ resources: [{ mode: 'managed', type: 'bad type!', name: 'x' }] }), []);
});

test('graph: plumbing collapses into one group and dependency edges bridge through it', () => {
  const g = buildGraph(sanitizeState(sampleState()), { projectId: 'p1' });
  assert.deepEqual(g.nodes.map((n) => n.type).sort(), ['ibm_code_engine_app', 'ibm_cos_bucket', 'ibm_is_vpc', 'ibm_resource_instance', 'ibm_sm_secret']);
  assert.equal(g.plumbing.count, 3);
  assert.deepEqual(g.plumbing.groups.map((x) => x.label).sort(), ['Terraform helpers', 'credentials', 'service authorizations']);
  // app → policy → cos becomes app → cos.
  assert.ok(g.edges.some((e) => e.from === 'ibm_code_engine_app.app' && e.to === 'ibm_resource_instance.cos'));
  assert.ok(g.edges.some((e) => e.from === 'ibm_code_engine_app.app' && e.to === 'module.storage.ibm_cos_bucket.media'));
  assert.match(g.nodes.find((n) => n.crn?.includes('cos1')).consoleUrl, /^https:\/\/cloud\.ibm\.com\/services\/cloud-object-storage\/crn%3Av1/);
});

test('layout: deterministic, orthogonal, no overlapping nodes; lanes named by function in style order', () => {
  const g = buildGraph(sanitizeState(sampleState()), { projectId: 'p1' });
  const shuffled = { ...g, nodes: [...g.nodes].reverse(), edges: [...g.edges].reverse() };
  const a = layoutGraph(g, DEFAULT_DIAGRAM_STYLE);
  const b = layoutGraph(shuffled, DEFAULT_DIAGRAM_STYLE);
  assert.deepEqual(a, b);
  assert.equal(renderSvg(a, DEFAULT_DIAGRAM_STYLE, { title: 't' }), renderSvg(b, DEFAULT_DIAGRAM_STYLE, { title: 't' }));
  for (const e of a.edges) {
    for (let i = 1; i < e.points.length; i += 1) {
      const [p, q] = [e.points[i - 1], e.points[i]];
      assert.ok(p[0] === q[0] || p[1] === q[1], `edge ${e.from}→${e.to} segment ${i} is orthogonal`);
    }
  }
  for (const n of a.nodes) for (const m of a.nodes) {
    if (n === m) continue;
    const apart = n.x + n.w <= m.x || m.x + m.w <= n.x || n.y + n.h <= m.y || m.y + m.h <= n.y;
    assert.ok(apart, `${n.id} and ${m.id} overlap`);
  }
  // Main lanes run left to right in style order; security sits on the rail below.
  const main = a.lanes.filter((l) => !l.rail).map((l) => l.id);
  assert.deepEqual(main, DEFAULT_DIAGRAM_STYLE.lanes.filter((l) => main.includes(l)));
  for (let i = 1; i < a.lanes.filter((l) => !l.rail).length; i += 1) assert.ok(a.lanes[i].x > a.lanes[i - 1].x);
  const sec = a.lanes.find((l) => l.id === 'Security');
  assert.ok(sec.rail && sec.y > Math.max(...a.lanes.filter((l) => !l.rail).map((l) => l.y + l.h)));
  // Within a lane, what others depend on comes first.
  const storage = a.nodes.filter((n) => n.lane === 'Storage').sort((x, y) => x.y - y.y).map((n) => n.type);
  assert.deepEqual(storage, ['ibm_resource_instance', 'ibm_cos_bucket']);
  const svg = renderSvg(a, DEFAULT_DIAGRAM_STYLE, { title: '<b>x</b>' });
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.doesNotMatch(svg, /<b>/, 'text is escaped');
  assert.doesNotMatch(svg, /S3cr3t/);
  assert.match(svg, />Replace</, 'status has a word, not only colour');
  assert.match(toMermaid(g), /^flowchart LR\n {2}subgraph lane_Networking\["Networking"\]/);
  assert.match(toText({ ...g, project: { name: 'p' } }), /^p architecture: 5 resources in 4 lanes, \d+ dependencies\./);
});

test('carbon-diagram-style skill: valid starter, parses cleanly; brand lane names, weak contrast and unknown lanes are refused', () => {
  assert.deepEqual(validateSkillFile('carbon-diagram-style', SKILL).errors, []);
  const ok = parseDiagramStyle(SKILL);
  assert.deepEqual(ok.warnings, []);
  assert.equal(ok.source, 'skill');
  assert.deepEqual(ok.style.lanes, ['Networking', 'Compute', 'Storage', 'AI', 'Integration', 'Other']);
  assert.deepEqual(ok.style.rail, ['Security', 'Observability']);
  assert.match(ok.style.font, /^'IBM Plex Sans'/);
  const bad = parseDiagramStyle('```diagram-style\nlanes: Compute, Databases, Networking\nname.Storage: COS buckets\nname.Compute: Runtimes\ntoken.text: #eeeeee\nicon: 24\ntype.BAD TYPE: Storage\n```');
  assert.equal(bad.style.names.Storage, 'Storage', 'product names never name a lane');
  assert.equal(bad.style.names.Compute, 'Runtimes');
  assert.equal(bad.style.tokens.text, DEFAULT_DIAGRAM_STYLE.tokens.text, 'low contrast falls back to Carbon');
  assert.deepEqual(bad.style.lanes.slice(0, 2), ['Compute', 'Networking']);
  assert.ok(bad.style.lanes.includes('Storage') && bad.style.lanes.at(-1) === 'Other', 'every lane still has a place');
  assert.equal(bad.warnings.length, 5, bad.warnings.join(' | '));
  assert.equal(parseDiagramStyle('').source, 'default');
});

test('write-back: the description keeps its other text and gets exactly one "Live architecture:" line', async () => {
  assert.equal(withArchitectureLine('', 'https://t/#a'), 'Live architecture: https://t/#a');
  assert.equal(withArchitectureLine('Payments.\nOwner: ops', 'https://t/#a'), 'Payments.\nOwner: ops\nLive architecture: https://t/#a');
  assert.equal(withArchitectureLine('Payments.\nLive architecture: https://old\nOwner: ops', 'https://t/#a'), 'Payments.\nLive architecture: https://t/#a\nOwner: ops');
  // Through the Projects service: GET then PATCH /v1/projects/{id} with definition.description only.
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null });
    return jsonResponse({ id: 'p1', definition: { name: 'pay', description: 'Payments.\nOwner: ops' } });
  };
  const config = loadConfig({ STORAGE_MODE: 'local', DATA_DIR: await makeTempDir(), DEMO_MODE: 'false' });
  const svc = createProjectsService(config, { iamClient: { isConfigured: () => true, getAccessToken: async () => 'tok' }, fetchImpl });
  const r = await svc.updateProjectDescription('p1', (d) => withArchitectureLine(d, 'https://t/#architecture=p1'));
  assert.equal(r.after, 'Payments.\nOwner: ops\nLive architecture: https://t/#architecture=p1');
  assert.deepEqual(calls.map((c) => c.method), ['GET', 'PATCH']);
  assert.match(calls[1].url, /\/v1\/projects\/p1$/);
  assert.deepEqual(calls[1].body, { definition: { description: r.after } });
});

/** A projects service with one real-looking project whose Terraform state the fake returns. */
function fakeProjects(descriptions = new Map()) {
  const proj = { id: 'p1', name: 'payments', region: 'us-south', status: 'needs_attention', statusLabel: 'Needs attention', statusTone: 'yellow', needsAttentionState: [{ configName: 'main', event_id: 'drift', message: 'drift detected on cos_bucket media' }], configs: [{ id: 'c1', name: 'main' }], outputs: [] };
  let serial = 12;
  return {
    bump: () => (serial += 1),
    listProjects: async () => [proj],
    getProjectOutputs: async () => proj,
    getProjectResources: async () => ({ id: 'p1', name: 'payments', configs: [{ id: 'c1', name: 'main', state: 'deployed', lastDeploy: { result: 'passed', at: `2026-12-14T10:${String(serial).padStart(2, '0')}:00Z` }, resources: [] }] }),
    readArchitectureStates: async () => ({ source: 'terraform-state', configs: [{ id: 'c1', name: 'main', workspaceId: 'us-south.workspace.main.1234', serial, resources: sanitizeState(sampleState()) }] }),
    updateProjectDescription: async (id, edit) => {
      const before = descriptions.get(id) ?? 'Payments service.';
      const after = edit(before);
      descriptions.set(id, after);
      return { before, after };
    },
    stickyResources: async () => []
  };
}

test('GET /api/projects/:id/architecture: members get the graph; Admins also get workspaces and snapshots; MCP tokens are refused', async () => {
  const projectsService = fakeProjects();
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService(), projectsService });
  try {
    const get = (role, email, qs = '') => fetch(`${srv.baseUrl}/api/projects/p1/architecture${qs}`, { headers: { Cookie: srv.cookieFor(email, role) } });
    const member = await get('user', 'user@corp.example');
    assert.equal(member.status, 200);
    const m = await member.json();
    assert.equal(m.source, 'terraform-state');
    assert.equal(m.admin, undefined, 'no Admin extras for members');
    assert.equal(m.stateKey, undefined);
    assert.doesNotMatch(JSON.stringify(m), /S3cr3t|workspace\.main/);
    assert.equal(m.styleSource, 'skill');
    assert.ok(m.nodes.find((n) => n.name === 'media').drift, 'drift badge on the named resource');
    const admin = await (await get('admin', 'admin@corp.example')).json();
    assert.equal(admin.admin.workspaces[0].serial, 12);
    assert.match(admin.admin.workspaces[0].url, /^https:\/\/cloud\.ibm\.com\/schematics\/workspaces\//);
    assert.equal(admin.admin.snapshots.length, 1, 'the first build stores a snapshot');
    assert.equal(admin.admin.descriptionLink.enabled, false);
    const snap = await fetch(`${srv.baseUrl}/api/projects/p1/architecture/snapshots/${admin.admin.snapshots[0].id}.svg`, { headers: { Cookie: srv.cookieFor('admin@corp.example', 'admin') } });
    assert.equal(snap.status, 200);
    assert.match(await snap.text(), /^<svg/);
    const memberSnap = await fetch(`${srv.baseUrl}/api/projects/p1/architecture/snapshots/${admin.admin.snapshots[0].id}.svg`, { headers: { Cookie: srv.cookieFor('user@corp.example', 'user') } });
    assert.equal(memberSnap.status, 403);
    // A new deploy (new serial) is picked up and snapshotted; at most 10 are kept.
    for (let i = 0; i < 11; i += 1) {
      projectsService.bump();
      await get('admin', 'admin@corp.example');
    }
    assert.equal((await srv.store.listArchitectureSnapshots('p1')).length, 10);
    assert.ok([401, 403].includes((await get('user', 'nobody@else.example')).status), 'people outside the team get nothing');
    const token = (await (await fetch(`${srv.baseUrl}/api/mcp-tokens`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: srv.cookieFor('admin@corp.example', 'admin') }, body: JSON.stringify({ label: 'Agent', ttlDays: 7 }) })).json()).token;
    assert.equal((await fetch(`${srv.baseUrl}/api/projects/p1/architecture`, { headers: { Authorization: `Bearer ${token}` } })).status, 403);
  } finally {
    await srv.close();
  }
});

test('description link: Admin only, needs the setting, keeps other text and is audited', async () => {
  const descriptions = new Map([['p1', 'Payments service.\nOwner: ops']]);
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService(), projectsService: fakeProjects(descriptions) });
  try {
    const post = (role, email) => fetch(`${srv.baseUrl}/api/projects/p1/architecture/description-link`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: srv.cookieFor(email, role) }, body: '{}' });
    assert.equal((await post('user', 'user@corp.example')).status, 403);
    assert.equal((await post('admin', 'admin@corp.example')).status, 409, 'off until an Admin turns it on');
    const put = await fetch(`${srv.baseUrl}/api/config`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: srv.cookieFor('admin@corp.example', 'admin') }, body: JSON.stringify({ architectureDescriptionLink: true }) });
    assert.equal(put.status, 200, await put.clone().text());
    const res = await post('admin', 'admin@corp.example');
    assert.equal(res.status, 200, await res.clone().text());
    assert.equal(descriptions.get('p1'), `Payments service.\nOwner: ops\nLive architecture: ${srv.baseUrl}/#architecture=p1`);
    await post('admin', 'admin@corp.example');
    assert.equal(descriptions.get('p1').match(/Live architecture:/g).length, 1, 'a second write replaces the line');
    const audit = await srv.store.getAuditLog(20);
    assert.ok(audit.some((e) => /live architecture link to payments/i.test(e.detail || '')), 'the change shows in Activity');
  } finally {
    await srv.close();
  }
});

test('MCP get_project_architecture: same graph with Mermaid and text, no Admin extras; diagrams scope off refuses', async () => {
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService(), projectsService: fakeProjects() });
  try {
    const admin = srv.cookieFor('admin@corp.example', 'admin');
    const token = (await (await fetch(`${srv.baseUrl}/api/mcp-tokens`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: admin }, body: JSON.stringify({ label: 'Agent', ttlDays: 7 }) })).json()).token;
    const call = async () => (await (await fetch(`${srv.baseUrl}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_project_architecture', arguments: { project_id: 'payments' } } }) })).json()).result;
    const r = await call();
    assert.ok(!r.isError, r.content?.[0]?.text);
    const data = JSON.parse(r.content[0].text);
    assert.equal(data.project.id, 'p1');
    assert.ok(data.nodes.length >= 5 && data.edges.length >= 2);
    assert.match(data.mermaid, /^flowchart LR/);
    assert.match(data.text, /^payments architecture:/);
    assert.equal(data.admin, undefined);
    assert.doesNotMatch(r.content[0].text, /S3cr3t|workspace\.main/);
    await fetch(`${srv.baseUrl}/api/config`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: admin }, body: JSON.stringify({ mcpScope: { projects: true, notes: true, skills: true, diagrams: false } }) });
    const off = await call();
    assert.ok(off.isError);
    assert.match(off.content[0].text, /architecture diagrams/);
  } finally {
    await srv.close();
  }
});

test('style: a disabled carbon-diagram-style skill means built-in Carbon defaults', async () => {
  const dir = await makeTempDir();
  const config = loadConfig({ STORAGE_MODE: 'local', DATA_DIR: dir, DEMO_MODE: 'true' });
  const store = createStore(config);
  const svc = createArchitectureService({ config, projectsService: createProjectsService(config), store });
  assert.equal((await svc.diagramStyle()).source, 'skill');
  await store.setSkillEnabled('carbon-diagram-style', false);
  const off = await svc.diagramStyle();
  assert.equal(off.source, 'disabled');
  assert.deepEqual(off.style.lanes, DEFAULT_DIAGRAM_STYLE.lanes);
  // Demo projects draw from synthetic state; no secret from the demo state leaks.
  const arch = await svc.getArchitecture('proj-radio');
  assert.equal(arch.source, 'terraform-state');
  assert.doesNotMatch(JSON.stringify(arch), /demo-secret/);
  await fs.rm(dir, { recursive: true, force: true });
});
