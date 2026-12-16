import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { loadConfig } from '../src/config.js';
import { createStore } from '../src/store.js';
import { createProjectsService } from '../src/services/ibmProjects.js';
import { annotate, buildGraph, classifyResource, createArchitectureService, DEMO_STATES, OTHER_ALLOWLIST, plumbingLabel, sanitizeState } from '../src/architecture.js';
import { incidentNoticeId, projectNotices, pulseIncidents } from '../public/projectNotices.js';
import { createStatusService } from '../src/services/ibmStatus.js';
import { selfDestructPulseBlocks } from '../src/ephemeral.js';
import { CATALOG_SVG_LIMITS, catalogFit, catalogLayout, catalogSvgProblems, catalogSvgWarnings, colorDistance, contrastRatio, DEFAULT_DIAGRAM_STYLE, diagramTokens, edgeKind, edgeSegments, HIGH_CONTRAST, ICON_NAMES, LANE_IDS, laneColors, LAYOUT, layoutGraph, MIN_STATUS_DISTANCE, nodeLines, OVERVIEW_MIN_NODES, overviewGraph, parseDiagramStyle, reduceEdges, renderSvg, SWATCHES, textWidth, toCatalogSvg, toMermaid, toText } from '../public/architectureLayout.js';
import { watchAppearance } from '../public/architecture.js';
import { isDarkSurface, shownAppearance } from '../public/brandTokens.js';
import { THEMES, themeShared } from '../public/themes.js';
import { ownerLine, showsStatusPill, tilePill } from '../public/projectTile.js';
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
  assert.equal(classifyResource('ibm_code_engine_app').product, 'Code Engine app');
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
  const allowed = new Set(['address', 'type', 'name', 'module', 'instance', 'count', 'id', 'crn', 'region', 'dependencies', 'status']);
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
  assert.match(toText({ ...g, project: { name: 'p' } }), /^p architecture: 5 resources in 4 lanes, \d+ dependencies(; \d+ not connected to anything)?\./);
});

test('carbon-diagram-style skill: valid starter, parses cleanly; brand lane names, weak contrast and unknown lanes are refused', () => {
  assert.deepEqual(validateSkillFile('carbon-diagram-style', SKILL).errors, []);
  const ok = parseDiagramStyle(SKILL);
  assert.deepEqual(ok.warnings, []);
  assert.equal(ok.source, 'skill');
  assert.deepEqual(ok.style.lanes, ['Networking', 'Compute', 'Storage', 'AI', 'Integration', 'Other']);
  assert.deepEqual(ok.style.rail, ['Security', 'Observability']);
  assert.match(ok.style.font, /^'IBM Plex Sans'/);
  const bad = parseDiagramStyle('```diagram-style\nlanes: Compute, Databases, Networking\nname.Storage: COS buckets\nname.Compute: Runtimes\ntoken.text: #eeeeee\nicon: 48\ntype.BAD TYPE: Storage\n```');
  assert.equal(bad.style.names.Storage, 'Storage', 'product names never name a lane');
  assert.equal(bad.style.names.Compute, 'Runtimes');
  assert.equal(bad.style.tokens.text, DEFAULT_DIAGRAM_STYLE.tokens.text, 'low contrast falls back to Carbon');
  assert.deepEqual(bad.style.lanes.slice(0, 2), ['Compute', 'Networking']);
  assert.ok(bad.style.lanes.includes('Storage') && bad.style.lanes.at(-1) === 'Other', 'every lane still has a place');
  assert.equal(bad.warnings.length, 5, bad.warnings.join(' | '));
  assert.equal(parseDiagramStyle('').source, 'default');
});

test('Schematics read path: the read-only Schematics Reader access only GETs, and the state is sanitized at once', async () => {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET' });
    if (/\/configs\?limit=/.test(url)) return jsonResponse({ configs: [{ id: 'c1', definition: { name: 'main' } }] });
    if (/\/configs\/c1$/.test(url)) return jsonResponse({ id: 'c1', schematics: { workspace_crn: 'crn:v1:bluemix:public:schematics:us-south:a/1::workspace:us-south.workspace.main.1234' } });
    if (/\/runtime_data\/tpl-1\/state_store$/.test(url)) return jsonResponse(sampleState());
    if (/\/v1\/workspaces\/[^/]+$/.test(url)) return jsonResponse({ template_data: [{ id: 'tpl-1' }] });
    return jsonResponse({}, 404);
  };
  const config = loadConfig({ STORAGE_MODE: 'local', DATA_DIR: await makeTempDir(), DEMO_MODE: 'false' });
  const svc = createProjectsService(config, { iamClient: { isConfigured: () => true, getAccessToken: async () => 'tok' }, fetchImpl });
  const r = await svc.readArchitectureStates('p1');
  assert.equal(r.source, 'terraform-state');
  assert.equal(r.configs[0].serial, 12);
  assert.ok(r.configs[0].resources.length > 0);
  assert.doesNotMatch(JSON.stringify(r), /S3cr3t|postgres:|apikey|credentials|password/i, 'no attribute values leave the read');
  assert.ok(calls.every((c) => c.method === 'GET'), 'reads only');
  assert.ok(calls.some((c) => c.url.startsWith('https://us-south.schematics.cloud.ibm.com/v1/workspaces/us-south.workspace.main.1234')), "reads at the workspace's own region");
  assert.equal(svc.updateProjectDescription, undefined, 'Workplane never writes to the IBM Cloud project');
});

/** A projects service with one real-looking project whose Terraform state the fake returns. */
function fakeProjects() {
  const proj = { id: 'p1', name: 'payments', region: 'us-south', status: 'needs_attention', statusLabel: 'Needs attention', statusTone: 'yellow', needsAttentionState: [{ configName: 'main', event_id: 'drift', message: 'drift detected on cos_bucket media' }], configs: [{ id: 'c1', name: 'main' }], outputs: [] };
  let serial = 12;
  return {
    bump: () => (serial += 1),
    listProjects: async () => [proj],
    getProjectOutputs: async () => proj,
    getProjectResources: async () => ({ id: 'p1', name: 'payments', configs: [{ id: 'c1', name: 'main', state: 'deployed', lastDeploy: { result: 'passed', at: `2026-12-14T10:${String(serial).padStart(2, '0')}:00Z` }, resources: [] }] }),
    readArchitectureStates: async () => ({ source: 'terraform-state', configs: [{ id: 'c1', name: 'main', workspaceId: 'us-south.workspace.main.1234', serial, resources: sanitizeState(sampleState()) }] }),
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
    assert.equal(admin.admin.descriptionLink, undefined, 'no description write-back');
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

test('no write-back: the description-link route is gone and the old setting is ignored', async () => {
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService(), projectsService: fakeProjects() });
  try {
    const res = await fetch(`${srv.baseUrl}/api/projects/p1/architecture/description-link`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: srv.cookieFor('admin@corp.example', 'admin') }, body: '{}' });
    assert.equal(res.status, 404);
    await fetch(`${srv.baseUrl}/api/config`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: srv.cookieFor('admin@corp.example', 'admin') }, body: JSON.stringify({ architectureDescriptionLink: true }) });
    assert.equal((await srv.store.getConfig()).architectureDescriptionLink, undefined);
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
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

/** A synthetic graph with fan-in, fan-out, a long jump across a lane, a back edge and a rail target. */
function bundleGraph() {
  const n = (id, lane, extra = {}) => ({ id, name: id, lane, type: `t_${lane}`, product: lane, icon: 'other', ...extra });
  return {
    nodes: [n('net', 'Networking'), n('app1', 'Compute'), n('app2', 'Compute'), n('app3', 'Compute', { count: 3 }), n('db', 'Storage'), n('bucket', 'Storage'), n('model', 'AI'), n('events', 'Integration'), n('kms', 'Security'), n('logs', 'Observability')],
    edges: [
      { from: 'app1', to: 'db' }, { from: 'app2', to: 'db' }, { from: 'app3', to: 'db' },
      { from: 'app1', to: 'bucket' }, { from: 'app1', to: 'model' }, { from: 'app2', to: 'model' },
      { from: 'app1', to: 'net' }, { from: 'app2', to: 'net' }, { from: 'bucket', to: 'kms' }, { from: 'db', to: 'kms' },
      { from: 'events', to: 'app1' }, { from: 'app3', to: 'logs' }, { from: 'app2', to: 'app1' }
    ]
  };
}

test('layout: connectors are bundled on shared trunks, never parallel duplicates; everything on the 8px grid', () => {
  const g = bundleGraph();
  const a = layoutGraph(g, DEFAULT_DIAGRAM_STYLE);
  assert.deepEqual(a, layoutGraph({ ...g, nodes: [...g.nodes].reverse(), edges: [...g.edges].reverse() }, DEFAULT_DIAGRAM_STYLE), 'deterministic');
  const segs = a.edges.flatMap((e) => edgeSegments(e).map((s) => ({ e, s })));
  for (const { s } of segs) assert.ok(s[0] === s[2] || s[1] === s[3], 'orthogonal');
  for (const v of [...a.edges.flatMap((e) => e.points.flat()), ...a.nodes.flatMap((n) => [n.x, n.y, n.w, n.h])]) assert.equal(v % 8, 0, `${v} is on the 8px grid`);
  const share = (p, q) => p.from === q.from || p.to === q.to;
  for (let i = 0; i < segs.length; i += 1) {
    for (let j = i + 1; j < segs.length; j += 1) {
      const [{ e: p, s: a1 }, { e: q, s: b1 }] = [segs[i], segs[j]];
      if (p === q) continue;
      const vert = a1[0] === a1[2] && b1[0] === b1[2];
      const horiz = a1[1] === a1[3] && b1[1] === b1[3];
      if (!vert && !horiz) continue;
      const overlap = vert ? Math.min(a1[3], b1[3]) - Math.max(a1[1], b1[1]) : Math.min(a1[2], b1[2]) - Math.max(a1[0], b1[0]);
      if (overlap <= 0) continue;
      const gap = vert ? Math.abs(a1[0] - b1[0]) : Math.abs(a1[1] - b1[1]);
      // Lines that run together must share an end (a bundle); unrelated lines never run on the same line.
      if (gap === 0) assert.ok(share(p, q), `${p.from}→${p.to} and ${q.from}→${q.to} overlap without sharing an end`);
      // And lines that share an end are merged, not drawn side by side a few pixels apart.
      else if (gap < 8) assert.fail(`${p.from}→${p.to} and ${q.from}→${q.to} run in parallel ${gap}px apart`);
    }
  }
  // Every connector into db arrives on one trunk: the same last two points.
  const intoDb = a.edges.filter((e) => e.to === 'db');
  assert.equal(new Set(intoDb.map((e) => JSON.stringify(e.points.slice(-2)))).size, 1, 'one entry run into db');
  assert.equal(new Set(intoDb.map((e) => e.points.at(-2)[0])).size, 1, 'one trunk x for db');
  assert.ok(a.junctions.length > 0, 'junction dots mark where bundles merge');
  // No connector runs through a node it doesn't start or end at.
  for (const { e, s } of segs) {
    for (const n of a.nodes) {
      if (n.id === e.from || n.id === e.to) continue;
      const hit = s[0] < n.x + n.w && s[2] > n.x && s[1] < n.y + n.h && s[3] > n.y;
      assert.ok(!hit, `${e.from}→${e.to} crosses ${n.id}`);
    }
  }
  const svg = renderSvg(a, DEFAULT_DIAGRAM_STYLE, { title: 't' });
  assert.match(svg, /class="arch-legend"/, 'a legend is always drawn');
  assert.match(svg, /data-kind="edge"/);
  assert.match(svg, /data-kind="multi"/);
  assert.match(svg, /app3 ×3/, 'several instances: ×N after the name');
  assert.doesNotMatch(svg, /tabindex/, 'downloads are not interactive');
  const live = renderSvg(a, DEFAULT_DIAGRAM_STYLE, { title: 't', interactive: true, selected: 'db', theme: 'dark' });
  assert.equal((live.match(/role="button"/g) || []).length, a.nodes.length, 'every resource is a named button in the viewer');
  assert.match(live, /aria-current="true"/);
  assert.match(live, /fill="#161616"/, 'dark theme: Gray 100 canvas');
  assert.match(parseDiagramStyle('```diagram-style\ncorners: rounded\n```').style.corners, /rounded/);
  assert.match(renderSvg(a, { ...DEFAULT_DIAGRAM_STYLE, corners: 'rounded' }, {}), / Q\d/, 'rounded elbows');
});

test('IBM Cloud catalog SVG: self-contained, light, titled, embedded Plex, within the limits', async () => {
  const g = { ...bundleGraph(), project: { name: 'pay' } };
  const a = layoutGraph(g, DEFAULT_DIAGRAM_STYLE);
  const font = async (w) => (await fs.readFile(new URL(`../public/fonts/plex-sans/${w}.woff2`, import.meta.url))).toString('base64');
  const svg = toCatalogSvg(a, DEFAULT_DIAGRAM_STYLE, { title: 'pay architecture', description: toText(g), fonts: { regular: await font(400), semibold: await font(600) } });
  assert.deepEqual(catalogSvgProblems(svg), []);
  assert.match(svg, /@font-face\{font-family:'IBM Plex Sans';font-weight:400/);
  assert.match(svg, /<desc id="arch-desc">pay architecture: 10 resources/);
  assert.ok(Buffer.byteLength(svg) < CATALOG_SVG_LIMITS.maxBytes);
  const width = Number(svg.match(/^<svg[^>]*\swidth="(\d+)"/)[1]);
  assert.ok(width <= CATALOG_SVG_LIMITS.maxWidth);
  // The validator catches what the catalog would refuse.
  assert.ok(catalogSvgProblems(svg.replace('<defs>', '<defs><script>x()</script>')).length);
  assert.ok(catalogSvgProblems(svg.replace('<defs>', '<defs><image href="https://example.com/a.png"/>')).length);
  assert.ok(catalogSvgProblems(svg.replace('fill="#ffffff"/>', 'fill="none"/>')).length);
  assert.ok(catalogSvgProblems(`${svg}${' '.repeat(CATALOG_SVG_LIMITS.maxBytes)}`).length);
  assert.ok(catalogSvgProblems(renderSvg(a, DEFAULT_DIAGRAM_STYLE, { interactive: true })).length, 'the live viewer markup is not catalog-ready');
});

test('project tiles: healthy projects show no status pill; anything needing attention does', () => {
  const ok = { id: 'p', statusTone: 'green', statusLabel: 'Deployed', needsAttentionState: [] };
  assert.equal(showsStatusPill(ok), false);
  const soon = { ...ok, selfDestruct: { expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString() } };
  assert.equal(showsStatusPill(soon), false, 'the self-destruct footer handles timers');
  const incident = { id: 'incident:x', kind: 'incident', severity: 'red', title: 'IBM Cloud incident', text: 'VPC errors' };
  assert.equal(showsStatusPill(ok, { projectNotices: { p: [incident] } }), true, 'an incident in the Status pulse notices');
  assert.equal(showsStatusPill({ ...ok, needsAttentionState: [{ message: 'drift' }] }), true);
  assert.equal(showsStatusPill({ ...ok, statusTone: 'yellow', statusLabel: 'Needs attention' }), true);
  assert.equal(showsStatusPill({ ...ok, statusTone: 'red', statusLabel: 'Deploy failed' }), true);
  assert.equal(showsStatusPill({ ...ok, statusTone: 'neutral', statusLabel: 'Deploying…', pending: true }), true);
});

/* ---------- realistic fixtures (minimal Terraform v4 states: types, modules, instances, dependencies, CRNs) ---------- */

const FIXTURES = ['a-tiny-serverless', 'b-workplane', 'c-vpc-landing-zone', 'd-openshift-vpc', 'e-data-ai', 'f-messy-mix'];
const fixture = async (name) => JSON.parse(await fs.readFile(new URL(`./fixtures/architecture/${name}.state.json`, import.meta.url), 'utf8'));

test('module instances: for_each/count module calls stay separate resources, never dropped (landing zone 43 resources)', async () => {
  const state = await fixture('c-vpc-landing-zone');
  const managed = state.resources.length;
  const res = sanitizeState(state);
  assert.equal(res.length, managed, 'one entry per managed resource block');
  assert.equal(res.length, 43);
  const vpcs = res.filter((r) => r.type === 'ibm_is_vpc' && r.name === 'vpc');
  assert.deepEqual(vpcs.map((r) => r.instance).sort(), ['management', 'workload']);
  assert.equal(vpcs[0].module, 'module.landing_zone.module.vpc["management"]');
  // A module called once keeps no key; instance counts inside a module stay on the node.
  const vsi = res.find((r) => r.type === 'ibm_is_instance');
  assert.equal(vsi.module, 'module.landing_zone.module.vsi');
  assert.equal(vsi.count, 3);
  const g = buildGraph(res);
  // Dependencies without module keys go to the same module instance when there is one, else to every instance.
  const subnetM = 'module.landing_zone.module.vpc["management"].ibm_is_subnet.subnet';
  // subnet → vpc is implied by subnet → public gateway → vpc, so only the gateway edge is drawn (transitive reduction).
  assert.ok(g.edges.some((e) => e.from === subnetM && e.to === 'module.landing_zone.module.vpc["management"].ibm_is_public_gateway.gateway'));
  assert.ok(g.edges.some((e) => e.from === 'module.landing_zone.module.vpc["management"].ibm_is_public_gateway.gateway' && e.to === 'module.landing_zone.module.vpc["management"].ibm_is_vpc.vpc'));
  assert.ok(!g.edges.some((e) => e.from === subnetM && e.to.includes('workload')), 'never wired across module instances');
  const vsiDeps = g.edges.filter((e) => e.from === vsi.address && e.to.endsWith('ibm_is_subnet.subnet'));
  assert.equal(vsiDeps.length, 2, 'an unkeyed dependency from outside reaches every instance');
  // Same-named nodes read differently: the module instance is the qualifier, in the diagram and the text.
  const vpcNodes = g.nodes.filter((n) => n.type === 'ibm_is_vpc');
  assert.deepEqual(vpcNodes.map((n) => n.qualifier).sort(), ['management', 'workload']);
  assert.match(nodeLines(vpcNodes[0])[1], /^VPC · (management|workload)$/);
  const text = toText({ ...g, project: { name: 'lz' } });
  assert.match(text, /- vpc · management \(VPC\), ibm_is_vpc, module landing_zone › vpc\["management"\]/);
  assert.match(text, /vsi \(Virtual server\), ibm_is_instance, module landing_zone › vsi, 3 instances/);
  const labels = g.nodes.map((n) => `${n.name}|${n.qualifier || ''}|${n.product}`);
  assert.equal(new Set(labels).size, labels.length, 'no two nodes read the same');
});

test('module keys: unsafe for_each keys never leave, merged duplicates add up', () => {
  const inst = (deps = []) => ({ attributes: {}, dependencies: deps });
  const res = sanitizeState({ resources: [
    { mode: 'managed', type: 'ibm_cos_bucket', name: 'b', module: 'module.s["prod-secret-key"]', instances: [inst()] },
    { mode: 'managed', type: 'ibm_cos_bucket', name: 'b', module: 'module.s["other"]', instances: [inst(), inst()] },
    { mode: 'managed', type: 'ibm_cos_bucket', name: 'b', module: 'module.s["other"]', instances: [inst()] }
  ] });
  assert.doesNotMatch(JSON.stringify(res), /secret/);
  assert.deepEqual(res.map((r) => r.instance), ['#2', 'other']);
  assert.equal(res.find((r) => r.instance === 'other').count, 3, 'a repeated address is merged, not dropped');
});

test('classification: no fixture resource lands in "Other" unless allowlisted; every node has a product and a known icon', async () => {
  for (const name of FIXTURES) {
    const g = buildGraph(sanitizeState(await fixture(name)));
    for (const n of g.nodes) {
      if (n.lane === 'Other') assert.ok(OTHER_ALLOWLIST.includes(n.type), `${name}: ${n.type} is unclassified`);
      assert.ok(n.product, `${name}: ${n.type} has a product name`);
      assert.ok(ICON_NAMES.includes(n.icon), `${name}: ${n.type} icon ${n.icon}`);
    }
  }
  const p = (t, crn) => classifyResource(t, { crn }).product;
  const crn = (svc) => `crn:v1:bluemix:public:${svc}:us-south:a/1::x::`;
  assert.equal(p('ibm_is_subnet'), 'Subnet');
  assert.equal(p('ibm_is_lb'), 'Load balancer');
  assert.equal(p('ibm_is_volume'), 'Block volume');
  assert.equal(p('ibm_code_engine_job'), 'Code Engine job');
  assert.equal(p('ibm_code_engine_secret'), 'Code Engine secret');
  assert.equal(p('ibm_is_security_group'), 'Security group');
  assert.equal(p('ibm_resource_instance', crn('dashdb-for-transactions')), 'Db2');
  assert.equal(p('ibm_resource_instance', crn('data-science-experience')), 'watsonx.ai Studio');
  assert.equal(p('ibm_resource_instance', crn('aiopenscale')), 'watsonx.governance');
  assert.equal(p('ibm_database', crn('databases-for-postgresql')), 'PostgreSQL database');
  assert.equal(classifyResource('ibm_is_ssh_key').lane, 'Security');
  assert.equal(classifyResource('ibm_is_flow_log').lane, 'Observability');
  assert.equal(classifyResource('ibm_db2').lane, 'Storage');
  assert.equal(classifyResource('ibm_resource_instance', { crn: crn('aiopenscale') }).lane, 'AI');
  for (const t of ['ibm_resource_group', 'ibm_iam_access_group_dynamic_rule']) assert.ok(plumbingLabel(t), `${t} collapses`);
  // Icons are per service, not per lane.
  const icon = (t, c) => classifyResource(t, { crn: c }).icon;
  assert.notEqual(icon('ibm_is_lb'), icon('ibm_is_subnet'));
  assert.notEqual(icon('ibm_kms_key'), icon('ibm_sm_arbitrary_secret'));
  assert.notEqual(icon('ibm_container_vpc_cluster'), icon('ibm_code_engine_app'));
});

test('icons: a team icon pack draws the names it maps; Carbon draws the rest', () => {
  const layout = layoutGraph({ nodes: [{ id: 'a', name: 'a', lane: 'Storage', icon: 'data--base', type: 't' }, { id: 'b', name: 'b', lane: 'Storage', icon: 'router', type: 't' }], edges: [] });
  const svg = renderSvg(layout, DEFAULT_DIAGRAM_STYLE, { iconPack: { attrs: 'viewBox="0 0 24 24" fill="none" stroke="currentColor"', icons: { 'data--base': '<path d="M1 1"/>' } } });
  assert.match(svg, /<svg [^>]*viewBox="0 0 24 24"[^>]*stroke="#161616"[^>]*data-icon="data--base"><path d="M1 1"\/>/);
  assert.match(svg, /<svg [^>]*viewBox="0 0 32 32"[^>]*data-icon="router">/);
});

test('connectors: parallel tracks at least 16px apart; junction dots only where lines share an end', async () => {
  const g = buildGraph(sanitizeState(await fixture('c-vpc-landing-zone')));
  const layout = layoutGraph(g);
  const verticals = new Map();
  for (const e of layout.edges) {
    for (const [x1, y1, x2, y2] of edgeSegments(e)) if (x1 === x2 && y1 !== y2) {
      if (!verticals.has(x1)) verticals.set(x1, []);
      verticals.get(x1).push([y1, y2, e]);
    }
  }
  const xs = [...verticals.keys()].sort((a, b) => a - b);
  for (let i = 1; i < xs.length; i += 1) {
    const gap = xs[i] - xs[i - 1];
    if (gap >= 16) continue;
    // Closer verticals must not run side by side.
    for (const [a1, a2] of verticals.get(xs[i])) for (const [b1, b2] of verticals.get(xs[i - 1])) assert.ok(a2 <= b1 || b2 <= a1, `tracks ${xs[i - 1]} and ${xs[i]} run in parallel ${gap}px apart`);
  }
  for (const [jx, jy] of layout.junctions) {
    const through = layout.edges.filter((e) => edgeSegments(e).some(([x1, y1, x2, y2]) => jx >= x1 && jx <= x2 && jy >= y1 && jy <= y2));
    const ends = new Set(through.map((e) => e.to)).size === 1 || new Set(through.map((e) => e.from)).size === 1;
    const shared = through.some((e) => through.some((f) => f !== e && (f.to === e.to || f.from === e.from)));
    assert.ok(ends || shared, `junction ${jx},${jy} joins connectors that share an end`);
  }
});

test('catalog export: too-small text is detected; the compact layout or the overview keeps text at 12px', async () => {
  const g = buildGraph(sanitizeState(await fixture('f-messy-mix')));
  const full = layoutGraph(g);
  const fitFull = catalogFit(full);
  assert.equal(fitFull.readable, false);
  assert.ok(fitFull.minText < 12);
  assert.match(catalogSvgWarnings(toCatalogSvg(full, DEFAULT_DIAGRAM_STYLE, { title: 't' }), full).join(' '), /under 12px/);
  // e and f: the catalog layout (every lane a band on fewer columns) fits the 1584px artboard at 12px.
  for (const name of ['e-data-ai', 'f-messy-mix']) {
    const graph = buildGraph(sanitizeState(await fixture(name)));
    for (const x of [graph, overviewGraph(graph), overviewGraph(graph, { by: 'module' })]) {
      const l = catalogLayout(x);
      assert.ok(catalogFit(l).readable, `${name}${x.overview ? ' overview' : ''}: ${catalogFit(l).minText}px`);
      const svg = toCatalogSvg(l, DEFAULT_DIAGRAM_STYLE, { title: 't', description: toText(x), fonts: { regular: 'AAAA', semibold: 'AAAA' } });
      assert.deepEqual(catalogSvgProblems(svg), [], name);
      assert.deepEqual(catalogSvgWarnings(svg, l), [], name);
    }
  }
});

test('overview: one node per service or module with counts; groups expand in place; edges merged and reduced', async () => {
  const g = buildGraph(sanitizeState(await fixture('f-messy-mix')));
  for (const by of ['service', 'module']) {
    const ov = overviewGraph(g, { by });
    assert.ok(ov.nodes.length < g.nodes.length, by);
    assert.equal(ov.overviewBy, by);
    const groups = ov.nodes.filter((n) => n.members);
    assert.ok(groups.length > 0);
    // Every resource is in exactly one shown node.
    const covered = ov.nodes.flatMap((n) => n.memberIds || [n.id]);
    assert.deepEqual([...covered].sort(), g.nodes.map((n) => n.id).sort());
    for (const n of groups) assert.match(n.product, /\d+ resources$/);
    const ids = new Set(ov.nodes.map((n) => n.id));
    assert.ok(ov.edges.every((e) => ids.has(e.from) && ids.has(e.to) && e.from !== e.to));
    assert.deepEqual(reduceEdges(ov.edges), ov.edges, 'already reduced');
    // Expanding a group shows its resources in place; the others stay grouped.
    const open = overviewGraph(g, { by, expanded: [groups[0].groupKey] });
    assert.equal(open.nodes.length, ov.nodes.length - 1 + groups[0].members);
    assert.ok(groups[0].memberIds.every((id) => open.nodes.some((n) => n.id === id && n.groupKey === groups[0].groupKey)));
    assert.deepEqual(overviewGraph(g, { by }), overviewGraph({ ...g, nodes: [...g.nodes].reverse(), edges: [...g.edges].reverse() }, { by }), 'deterministic');
  }
  const svg = renderSvg(layoutGraph(overviewGraph(g)), DEFAULT_DIAGRAM_STYLE, { title: 't', interactive: true });
  assert.match(svg, /select to expand" aria-expanded="false"/);
  assert.match(svg, /data-kind="overview"/, 'legend explains the overview');
  assert.ok(g.nodes.length > OVERVIEW_MIN_NODES, 'f opens on the overview');
});

/* ---------- folding, connector kinds and transitive reduction ---------- */

test('fold: child resources go into their parent with a +N note; c and f lose 40–50% of their nodes', async () => {
  const expect = { 'c-vpc-landing-zone': [39, 0.4], 'f-messy-mix': [92, 0.4] };
  for (const [name, [before, min]] of Object.entries(expect)) {
    const g = buildGraph(sanitizeState(await fixture(name)));
    assert.ok(1 - g.nodes.length / before >= min, `${name}: ${before} → ${g.nodes.length}`);
  }
  const g = buildGraph(sanitizeState(await fixture('c-vpc-landing-zone')));
  const types = new Set(g.nodes.map((n) => n.type));
  for (const t of ['ibm_is_security_group_rule', 'ibm_is_lb_listener', 'ibm_is_lb_pool', 'ibm_is_lb_pool_member', 'ibm_is_vpc_address_prefix', 'ibm_is_vpc_routing_table', 'ibm_kms_key', 'ibm_kms_key_rings', 'ibm_tg_connection', 'ibm_is_vpn_gateway_connection']) assert.ok(!types.has(t), `${t} folded`);
  const lb = g.nodes.find((n) => n.type === 'ibm_is_lb');
  assert.deepEqual(lb.folded.map((f) => `${f.count} ${f.label}`), ['3 LB pool members', '1 LB listener', '1 LB pool'], 'listener, pool and members (nested) fold into the load balancer');
  assert.equal(lb.foldedCount, lb.folded.reduce((a, f) => a + f.count, 0));
  // The pool member's connector to the servers moves to the load balancer.
  assert.ok(g.edges.some((e) => e.from === lb.id && e.to.endsWith('ibm_is_instance.vsi')));
  const sg = g.nodes.find((n) => n.address === 'module.landing_zone.module.vpc["management"].ibm_is_security_group.sg');
  assert.equal(sg.folded[0].label, 'Security group rules');
  assert.ok(g.nodes.find((n) => n.name === 'key_protect').folded.some((f) => /Root key/.test(f.label)));
  assert.ok(g.edges.every((e) => g.nodes.some((n) => n.id === e.from) && g.nodes.some((n) => n.id === e.to)));
  // Picture, text and Mermaid say what is folded in.
  const svg = renderSvg(layoutGraph(g), DEFAULT_DIAGRAM_STYLE, { title: 't' });
  assert.match(svg, /class="arch-fold"[^]*?>\+\d+</);
  assert.match(svg, /data-kind="folded"/);
  assert.match(toText({ ...g, project: { name: 'c' } }), /includes \d+ Security group rules/);
  assert.match(toMermaid(g), / \+\d+<br\/>/);
  // A child whose parent isn't in the state stays a node.
  const orphan = buildGraph(sanitizeState({ resources: [{ mode: 'managed', type: 'ibm_is_security_group_rule', name: 'r', instances: [{ attributes: { id: 'r1' } }] }] }));
  assert.equal(orphan.nodes.length, 1);
});

test('fold: IAM policies fold into their identity and draw dashed access; links point at the profile', () => {
  const r = (type, name, deps = []) => ({ mode: 'managed', type, name, instances: [{ attributes: { id: `${name}-id` }, dependencies: deps }] });
  const g = buildGraph(sanitizeState({ resources: [
    r('ibm_iam_trusted_profile', 'p'),
    r('ibm_code_engine_project', 'ce'),
    r('ibm_cos_bucket', 'b'),
    r('ibm_iam_trusted_profile_policy', 'pol', ['ibm_iam_trusted_profile.p', 'ibm_cos_bucket.b']),
    r('ibm_iam_trusted_profile_link', 'link', ['ibm_iam_trusted_profile.p', 'ibm_code_engine_project.ce']),
    r('ibm_iam_access_group', 'devs'),
    r('ibm_iam_access_group_members', 'm', ['ibm_iam_access_group.devs']),
    r('ibm_iam_access_group_policy', 'orphan_policy', [])
  ] }));
  assert.deepEqual(g.nodes.map((n) => n.type).sort(), ['ibm_code_engine_project', 'ibm_cos_bucket', 'ibm_iam_access_group', 'ibm_iam_trusted_profile']);
  const p = g.nodes.find((n) => n.type === 'ibm_iam_trusted_profile');
  assert.equal(p.foldedCount, 2);
  assert.deepEqual(g.edges.filter((e) => e.kind === 'access').map((e) => `${e.from}>${e.to}`).sort(), ['ibm_code_engine_project.ce>ibm_iam_trusted_profile.p', 'ibm_iam_trusted_profile.p>ibm_cos_bucket.b']);
  assert.equal(g.nodes.find((n) => n.type === 'ibm_iam_access_group').foldedCount, 1);
  assert.equal(g.plumbing.count, 1, 'a policy with no identity in the state stays collapsed');
  const svg = renderSvg(layoutGraph(g), DEFAULT_DIAGRAM_STYLE, { title: 't' });
  assert.match(svg, /data-kind="access"[^>]*stroke-dasharray/);
  assert.match(svg, /arch-legend-item" data-kind="access"/);
});

test('connectors: transitive reduction drops implied edges, keeps reachability, data and access only by their own kind', () => {
  const E = (from, to, kind = 'depends') => ({ from, to, kind });
  assert.deepEqual(reduceEdges([E('a', 'b'), E('b', 'c'), E('a', 'c')]).map((e) => `${e.from}${e.to}`), ['ab', 'bc']);
  assert.equal(reduceEdges([E('a', 'b'), E('b', 'c'), E('a', 'c', 'data')]).length, 3, 'a data edge is never hidden behind a placement chain');
  assert.equal(reduceEdges([E('a', 'b', 'access'), E('b', 'c', 'access'), E('a', 'c', 'access')]).length, 2);
  assert.equal(reduceEdges([E('a', 'b', 'access'), E('b', 'c'), E('a', 'c')]).length, 3, 'access never implies a dependency');
  // Cycles keep their reachability.
  const cyc = [E('a', 'b'), E('b', 'c'), E('c', 'a'), E('a', 'c'), E('b', 'a')];
  const out = reduceEdges(cyc);
  const reach = (es, x) => { const seen = new Set([x]); const q = [x]; while (q.length) { const c = q.shift(); for (const e of es) if (e.from === c && !seen.has(e.to)) { seen.add(e.to); q.push(e.to); } } return [...seen].sort().join(''); };
  for (const x of 'abc') assert.equal(reach(out, x), reach(cyc, x));
  assert.deepEqual(reduceEdges([...cyc].reverse()), out, 'order-independent');
  // Kinds: a workload to a store is data.
  assert.equal(edgeKind({ lane: 'Compute' }, { lane: 'Storage' }), 'data');
  assert.equal(edgeKind({ lane: 'Storage' }, { lane: 'Security' }), 'depends');
  assert.equal(edgeKind({ lane: 'Compute' }, { lane: 'Integration', product: 'Event Streams' }), 'data');
});

/* ---------- layout balance ---------- */

/** Perpendicular crossings between segments of connectors into different resources (the review's metric). */
function crossings(layout) {
  const segs = layout.edges.flatMap((e) => e.points.slice(1).map((p, i) => [e.points[i], p, e.to]));
  let n = 0;
  for (let i = 0; i < segs.length; i += 1) for (let j = i + 1; j < segs.length; j += 1) {
    const [a, b, ta] = segs[i];
    const [c, d, tb] = segs[j];
    if (ta === tb || (a[1] === b[1]) === (c[1] === d[1])) continue;
    const [H, V] = a[1] === b[1] ? [[a, b], [c, d]] : [[c, d], [a, b]];
    const vx = V[0][0];
    const hy = H[0][1];
    if (vx > Math.min(H[0][0], H[1][0]) && vx < Math.max(H[0][0], H[1][0]) && hy > Math.min(V[0][1], V[1][1]) && hy < Math.max(V[0][1], V[1][1])) n += 1;
  }
  return n;
}

test('layout: deterministic on every fixture; connectors stay out of group headers; crossings well under the old layout', async () => {
  // Crossings before this layout (same metric): c 278, d 83, e 109, f 327.
  const ceiling = { 'c-vpc-landing-zone': 200, 'd-openshift-vpc': 40, 'e-data-ai': 90, 'f-messy-mix': 120 };
  for (const name of FIXTURES) {
    const g = buildGraph(sanitizeState(await fixture(name)));
    for (const opts of [{}, { compact: { cols: 3 } }]) {
      const a = layoutGraph(g, DEFAULT_DIAGRAM_STYLE, opts);
      assert.deepEqual(a, layoutGraph({ ...g, nodes: [...g.nodes].reverse(), edges: [...g.edges].reverse() }, DEFAULT_DIAGRAM_STYLE, opts), `${name} deterministic`);
      for (const n of a.nodes) for (const m of a.nodes) if (n !== m) assert.ok(n.x + n.w <= m.x || m.x + m.w <= n.x || n.y + n.h <= m.y || m.y + m.h <= n.y, `${name}: ${n.id} and ${m.id} overlap`);
      for (const v of [...a.edges.flatMap((e) => e.points.flat()), ...a.nodes.flatMap((n) => [n.x, n.y])]) assert.equal(v % 8, 0, `${name}: ${v} on the 8px grid`);
      // No connector runs along a group's header strip or through its title.
      for (const l of [...a.lanes, ...(a.side ? [a.side] : [])]) {
        for (const e of a.edges) for (const [x1, y1, x2, y2] of edgeSegments(e)) {
          if (y1 === y2) assert.ok(!(y1 > l.y && y1 < l.y + LAYOUT.head && x2 > l.x && x1 < l.x + l.w), `${name}: ${e.from}→${e.to} runs through the ${l.id || 'side'} header`);
          else assert.ok(!(x1 > l.x && x1 < l.x + LAYOUT.pad + 160 && y1 < l.y + 36 && y2 > l.y + 8), `${name}: ${e.from}→${e.to} crosses the ${l.id || 'side'} title`);
        }
      }
      if (!opts.compact && ceiling[name]) assert.ok(crossings(a) <= ceiling[name], `${name}: ${crossings(a)} crossings`);
    }
  }
});

test('layout: a tall lane wraps into columns; rail resources sit under the columns they connect to', () => {
  const n = (id, lane) => ({ id, name: id, lane, type: `t_${id}`, product: lane, icon: 'cloud' });
  const nodes = [...Array.from({ length: 30 }, (_, i) => n(`net${String(i).padStart(2, '0')}`, 'Networking')), n('app', 'Compute'), n('db', 'Storage'), n('ai', 'AI'), n('key', 'Security'), n('log', 'Observability')];
  const edges = [{ from: 'app', to: 'net00' }, { from: 'ai', to: 'key' }, { from: 'log', to: 'db' }];
  const a = layoutGraph({ nodes, edges });
  const net = a.lanes.find((l) => l.id === 'Networking');
  assert.ok(net.cols >= 3, `Networking wraps (${net.cols} columns)`);
  assert.ok(Math.max(...a.nodes.filter((x) => x.lane === 'Networking').map((x) => x.row)) < 12);
  const col = (id) => a.nodes.find((x) => x.id === id).col;
  assert.equal(col('key'), col('ai'), 'security under the AI resource that uses it');
  assert.equal(col('log'), col('db'), 'observability under the store it writes to');
});

test('performance: build and layout of 100 resources under 100ms', () => {
  const lanes = ['Networking', 'Compute', 'Storage', 'AI', 'Integration', 'Security', 'Observability'];
  const types = ['ibm_is_subnet', 'ibm_code_engine_app', 'ibm_cos_bucket', 'ibm_resource_instance', 'ibm_event_streams', 'ibm_is_security_group', 'ibm_atracker_target'];
  const resources = Array.from({ length: 100 }, (_, i) => ({
    address: `${types[i % 7]}.r${String(i).padStart(3, '0')}`, type: types[i % 7], name: `r${String(i).padStart(3, '0')}`, count: 1,
    dependencies: [1, 3, 7].filter((k) => i - k >= 0).map((k) => `${types[(i - k) % 7]}.r${String(i - k).padStart(3, '0')}`)
  }));
  assert.equal(lanes.length, 7);
  const run = () => layoutGraph(buildGraph(resources));
  run();
  const times = [];
  for (let i = 0; i < 5; i += 1) {
    const t = performance.now();
    run();
    times.push(performance.now() - t);
  }
  times.sort((x, y) => x - y);
  assert.ok(times[2] < 100, `median ${times[2].toFixed(1)}ms`);
});

/* ---------- one notices model: the project panel and the diagram's badges agree ---------- */

test('notices: one model with stable ids; panel notice ids == diagram badge notice ids for fixture projects', () => {
  const incident = { matched: true, tone: 'red', kind: 'incident', title: 'VPC API errors in us-south', url: 'https://cloud.ibm.com/status', services: ['vpc'], regions: ['us-south'] };
  const cases = [
    ['dev-sandbox-vpc', { name: 'dev-sandbox-vpc', statusTone: 'yellow', needsAttentionState: [{ event_id: 'drift_detected', message: 'drift detected on security group rule' }] }, [incident]],
    ['prod-internal-radio', { name: 'prod-internal-radio', status: 'deploy_failed', statusLabel: 'Deploy failed', statusTone: 'red', needsAttentionState: [{ event_id: 'deploy_failed', message: 'Last deployment failed in us-south' }], selfDestruct: { expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString() } }, []]
  ];
  for (const [demo, project, incidents] of cases) {
    const g = annotate(buildGraph(sanitizeState(DEMO_STATES[demo]('us-south'))), { project, notices: incidents });
    // The panel renders g.notices; the diagram badges nodes by noticeIds.
    const panelIds = g.notices.filter((n) => n.nodes.length).map((n) => n.id).sort();
    const badgeIds = [...new Set(g.nodes.flatMap((n) => n.noticeIds || []))].sort();
    assert.deepEqual(badgeIds, panelIds, `${demo}: every node-linked notice is a badge and every badge is a notice`);
    for (const n of g.nodes) if (n.drift || n.incident) assert.ok(n.noticeIds?.length, `${demo}: ${n.id} badge has a notice`);
    assert.equal(g.badges.drift?.count || 0, g.notices.filter((n) => n.kind === 'drift').length);
    // Stable ids: the same inputs give the same ids.
    assert.deepEqual(annotate(g, { project, notices: incidents }).notices.map((n) => n.id), g.notices.map((n) => n.id));
  }
  const sandbox = annotate(buildGraph(sanitizeState(DEMO_STATES['dev-sandbox-vpc']('us-south'))), { project: cases[0][1], notices: [incident] });
  assert.deepEqual(sandbox.notices.map((n) => n.kind), ['incident', 'drift'], 'most severe first');
  const radio = projectNotices(cases[1][1]);
  assert.deepEqual(radio.map((n) => n.kind).sort(), ['failed', 'self-destruct']);
  assert.deepEqual(projectNotices({ name: 'quiet', statusTone: 'green', needsAttentionState: [] }), [], 'no notices: the panel area hides');
});

test('notices: tile pill, Status pulse, details panel and diagram agree for fixture projects', async () => {
  const now = Date.now();
  const soon = new Date(now + 30 * 60 * 1000).toISOString();
  const fixtures = [
    ['dev-sandbox-vpc', { id: 'proj-sandbox', name: 'dev-sandbox-vpc', region: 'us-east', statusTone: 'yellow', statusLabel: 'Needs attention', needsAttentionState: [{ event_id: 'drift_detected', message: 'drift detected on security group rule' }, { event_id: 'approval_needed', message: 'Waiting for approval' }] }],
    ['prod-internal-radio', { id: 'proj-radio', name: 'prod-internal-radio', region: 'us-south', status: 'deploy_failed', statusLabel: 'Deploy failed', statusTone: 'red', needsAttentionState: [{ event_id: 'deploy_failed', message: 'Last deployment failed in us-south' }], selfDestruct: { expiresAt: soon, owner: 'h' } }],
    [null, { id: 'proj-nudge', name: 'quiet-yellow', region: 'eu-de', statusTone: 'yellow', statusLabel: 'Needs attention', needsAttentionState: [] }],
    [null, { id: 'proj-lake', name: 'stage-analytics-lake', region: 'eu-de', statusTone: 'green', statusLabel: 'Deployed', needsAttentionState: [] }]
  ];
  const projects = fixtures.map((f) => f[1]);
  const rssEmpty = () => new Response('<?xml version="1.0"?><rss><channel></channel></rss>', { status: 200, headers: { 'Content-Type': 'application/rss+xml' } });
  const svc = createStatusService(loadConfig({ DEMO_MODE: 'false', DISABLE_LIVE_STATUS_FETCH: 'false', IBM_REGION: 'us-south' }), { projectsService: { listProjects: async () => projects }, fetchImpl: async () => rssEmpty() });
  const pulse = await svc.getStatusPulse({ apps: [], appsCount: 0 });
  const timerBlocks = selfDestructPulseBlocks({ projects: projects.filter((p) => p.selfDestruct), mode: 'on', now: new Date(now) });
  const view = (list) => list.map((n) => [n.id, n.severity, n.title, n.text]);
  let red = 0;
  let yellow = 0;
  for (const [demo, project] of fixtures) {
    const g = demo ? annotate(buildGraph(sanitizeState(DEMO_STATES[demo]('us-south'))), { project, now }) : null;
    const panel = g ? g.notices : projectNotices(project, { now });
    // The pulse serves the project's notices: the same list as the panel.
    assert.deepEqual(view(pulse.projectNotices[project.id]), view(panel), `${project.name}: pulse notices == panel notices`);
    // Every notice has exactly one Status pulse item (the timer's is the self-destruct item), same id, tone and wording.
    const items = [...pulse.blocks, ...timerBlocks].filter((b) => b.projectId === project.id && b.noticeId);
    assert.deepEqual(items.map((b) => b.noticeId).sort(), panel.map((n) => n.id).sort(), `${project.name}: one pulse item per notice`);
    for (const b of items) {
      const n = panel.find((x) => x.id === b.noticeId);
      assert.equal(b.tone, n.severity);
      assert.equal(b.badge, n.title);
      if (n.kind !== 'self-destruct') assert.equal(b.text, `${project.name}: ${n.text}`);
    }
    // The tile pill: the most severe non-timer notice, "+N" for the rest; none for a healthy project.
    const pill = tilePill(project, pulse);
    const shown = panel.filter((n) => n.kind !== 'self-destruct');
    if (!shown.length) assert.equal(pill, null, `${project.name}: healthy, no pill`);
    else {
      assert.deepEqual(pill.ids, shown.map((n) => n.id));
      assert.equal(pill.tone, shown[0].severity);
      assert.equal(pill.label, shown.length > 1 ? `${shown[0].title} +${shown.length - 1}` : shown[0].title);
    }
    assert.deepEqual(tilePill(project, null)?.ids, pill?.ids, 'before the pulse loads, the tile builds the same notices');
    // The diagram badges only notices from the same list.
    if (g) for (const id of new Set(g.nodes.flatMap((n) => n.noticeIds || []))) assert.ok(panel.some((n) => n.id === id), `${project.name}: badge ${id} is a panel notice`);
    for (const n of panel) if (n.kind !== 'self-destruct') n.severity === 'red' ? (red += 1) : (yellow += 1);
  }
  assert.equal(pulse.counts.urgent, red, 'urgent count = red notices');
  assert.equal(pulse.counts.attention, yellow, 'attention count = yellow notices');
  // An IBM Cloud incident: the pulse's IBM Cloud item and every affected project's notice share one id.
  const cloud = { tone: 'red', badge: 'IBM Cloud Incident', title: 'VPC API errors in us-south', url: 'https://cloud.ibm.com/status?x=1', matched: true, affects: [{ kind: 'project', name: 'dev-sandbox-vpc', region: 'us-south' }] };
  const withIncident = projectNotices(projects[0], { incidents: pulseIncidents([cloud]) });
  assert.equal(withIncident[0].id, incidentNoticeId(cloud));
  assert.equal(tilePill(projects[0], { projectNotices: { 'proj-sandbox': withIncident } }).tone, 'red');
});

test('notices are never cached with the picture: a new attention event shows at once with the same state serial', async () => {
  const dir = await makeTempDir();
  const config = loadConfig({ STORAGE_MODE: 'local', DATA_DIR: dir, DEMO_MODE: 'true' });
  const store = createStore(config);
  const projectsService = createProjectsService(config);
  const list = await projectsService.listProjects();
  let attention = [];
  const svc = createArchitectureService({ config, store, projectsService: { ...projectsService, listProjects: async () => list.map((p) => (p.id === 'proj-radio' ? { ...p, needsAttentionState: attention } : p)) } });
  const first = await svc.getArchitecture('proj-radio');
  attention = [{ event_id: 'drift_detected', message: 'drift detected on bucket media' }];
  const second = await svc.getArchitecture('proj-radio');
  assert.equal(second.generatedAt, first.generatedAt, 'same cached picture');
  assert.ok(second.notices.some((n) => n.kind === 'drift') && !first.notices.some((n) => n.kind === 'drift'));
  assert.ok(second.nodes.some((n) => n.drift && n.noticeIds?.length), 'the badge follows the notice');
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

/* ---------- colour: IBM Design Language primary and secondary colours, one per function ---------- */

const MODES = [{ theme: 'light' }, { theme: 'dark' }, { theme: 'light', contrast: 'high' }, { theme: 'dark', contrast: 'high' }];
const modeName = (m) => `${m.theme}${m.contrast ? ' high contrast' : ''}`;
test('palette: outlines and bars 3:1 on canvas, node and fill; text 4.5:1 (7:1 in high contrast); icons Black or White', () => {
  for (const m of MODES) {
    const t = diagramTokens(DEFAULT_DIAGRAM_STYLE, m);
    for (const lane of LANE_IDS) {
      const c = laneColors(lane, DEFAULT_DIAGRAM_STYLE, m);
      const where = `${lane} ${modeName(m)}`;
      for (const on of [t.background, t.node, c.fill]) assert.ok(contrastRatio(c.primary, on) >= 3, `${where}: ${c.primary} on ${on}`);
      for (const on of [t.node, c.fill]) assert.ok(contrastRatio(t.text, on) >= (m.contrast ? 7 : 4.5), `${where}: text on ${on}`);
      for (const on of [t.background, c.fill]) assert.ok(contrastRatio(t.edge, on) >= 3, `${where}: connectors on ${on}`);
      assert.ok(['#000000', '#ffffff'].includes(c.ink) && contrastRatio(c.ink, c.primary) >= 3, `${where}: icon`);
    }
    for (const k of ['danger', 'warning']) assert.ok(contrastRatio(t[`${k}Ink`], t[k]) >= (m.contrast ? 7 : 4.5), `${k} badge ${modeName(m)}`);
  }
});

test('palette: every function looks different from the others and from the status colours', () => {
  for (const m of MODES) {
    const t = diagramTokens(DEFAULT_DIAGRAM_STYLE, m);
    const colors = LANE_IDS.map((l) => [l, laneColors(l, DEFAULT_DIAGRAM_STYLE, m).primary]);
    colors.forEach(([a, ca], i) => {
      for (const [b, cb] of colors.slice(i + 1)) assert.ok(colorDistance(ca, cb) >= (m.contrast ? 7 : 8), `${a} and ${b}, ${modeName(m)}: ${colorDistance(ca, cb).toFixed(1)}`);
      for (const k of ['danger', 'warning']) assert.ok(colorDistance(ca, t[k]) >= MIN_STATUS_DISTANCE, `${a} and ${k}, ${modeName(m)}: ${colorDistance(ca, t[k]).toFixed(1)}`);
    });
  }
});

test('color.* in the style block: Carbon swatches only; status colours, bad steps and hex are refused; old skills get the defaults', () => {
  const ok = parseDiagramStyle('```diagram-style\ncolor.Networking: Blue 70, blue-40\ncolor.Other: Black, White\n```');
  assert.deepEqual(ok.warnings, []);
  assert.equal(laneColors('Networking', ok.style).primary, '#0043ce');
  assert.equal(laneColors('Networking', ok.style, { theme: 'dark' }).primary, '#78a9ff');
  assert.equal(laneColors('Networking', ok.style).fill, '#edf5ff');
  assert.equal(laneColors('Compute', ok.style).primary, '#198038');

  const bad = parseDiagramStyle('```diagram-style\ncolor.Security: Red 50, Red 50\ncolor.AI: #ff00ff\ncolor.Compute: Green 20, Green 60\ncolor.Databases: Blue 60\ncolor.Storage: constructor 50\n```');
  assert.deepEqual(bad.style.palette, DEFAULT_DIAGRAM_STYLE.palette);
  assert.equal(bad.warnings.length, 7);
  assert.match(bad.warnings[0], /kept for status/);
  assert.match(bad.warnings[2], /Carbon swatch/);
  assert.match(bad.warnings[3], /steps 50, 60, 70, 80/);

  // A saved style without a palette (older snapshots and edited skills) still draws in colour.
  const { palette, ...old } = DEFAULT_DIAGRAM_STYLE;
  assert.ok(palette);
  assert.equal(laneColors('Compute', old).primary, '#198038');
  assert.deepEqual(parseDiagramStyle('```diagram-style\ntoken.border: #6f6f6f\ndark.lane: #262626\n```').style.palette, DEFAULT_DIAGRAM_STYLE.palette);
  // A team's own group fill is used; one its group colours can't be seen on is refused.
  const fill = parseDiagramStyle('```diagram-style\ntoken.lane: #fafafa\n```');
  assert.deepEqual(fill.warnings, []);
  assert.equal(laneColors('Compute', fill.style).fill, '#fafafa');
  assert.equal(laneColors('Security', fill.style).fill, '#f4f4f4', 'the rail has its own token');
});

const FIXTURE_DIR = new URL('./fixtures/architecture/', import.meta.url);
const fixtureGraphs = await Promise.all((await fs.readdir(FIXTURE_DIR)).map(async (f) => [f, buildGraph(sanitizeState(JSON.parse(await fs.readFile(new URL(f, FIXTURE_DIR), 'utf8'))))]));

test('every fixture and view: the legend names exactly the colours drawn, groups have a bar and icon, nodes one colour', () => {
  for (const [file, g] of fixtureGraphs) {
    const ov = overviewGraph(g);
    const expanded = ov.nodes.filter((n) => n.members).map((n) => n.groupKey);
    for (const [view, shown] of [['full', g], ['overview', ov], ['expanded', overviewGraph(g, { expanded })]]) {
      const layout = layoutGraph(shown);
      const drawn = new Set([...layout.lanes.map((l) => l.id), ...(layout.side ? ['Security'] : [])]);
      assert.deepEqual(new Set(layout.legend.items.filter((i) => i.kind === 'color').map((i) => i.lane)), drawn, `${file} ${view}`);
      for (const i of layout.legend.items) assert.ok(i.text && i.x > layout.legend.x && i.y < layout.legend.y + layout.legend.h, `${file} ${view}: ${i.kind} sits in the legend`);
      for (const m of MODES) {
        const svg = renderSvg(layout, DEFAULT_DIAGRAM_STYLE, { title: 't', ...m });
        const t = diagramTokens(DEFAULT_DIAGRAM_STYLE, m);
        const named = [...drawn].flatMap((l) => Object.values(laneColors(l, DEFAULT_DIAGRAM_STYLE, m)));
        const allowed = new Set([...Object.values(t), ...named]);
        for (const [hex] of svg.matchAll(/#[0-9a-f]{6}\b/g)) assert.ok(allowed.has(hex), `${file} ${view} ${modeName(m)}: ${hex} isn't in the legend`);
        for (const l of layout.lanes) {
          const el = svg.match(new RegExp(`<g class="arch-lane" data-lane="${l.id}">.*?</g>`))[0];
          const c = laneColors(l.id, DEFAULT_DIAGRAM_STYLE, m);
          assert.ok(el.includes(`fill="${c.fill}" stroke="${c.primary}" stroke-width="${m.contrast ? 2 : 1}"`) && el.includes('class="arch-bar"') && /data-icon="/.test(el), `${file} ${view}: ${l.id} group`);
        }
      }
    }
  }
});

test('expanded groups: a container in its lane around exactly its own resources, on the 8px grid', () => {
  for (const [file, g] of fixtureGraphs) {
    for (const by of ['service', 'module']) {
      const keys = overviewGraph(g, { by }).nodes.filter((n) => n.members).map((n) => n.groupKey);
      for (const expanded of [keys.slice(0, 1), keys]) {
        const shown = overviewGraph(g, { by, expanded });
        const layout = layoutGraph(shown);
        assert.deepEqual(layout, layoutGraph({ ...shown, nodes: [...shown.nodes].reverse(), edges: [...shown.edges].reverse() }), `${file} deterministic`);
        assert.equal(layout.containers.reduce((a, c) => a + c.count, 0), shown.nodes.filter((n) => n.groupKey && !n.members).length, `${file} ${by}`);
        for (const c of layout.containers) {
          const lane = layout.lanes.find((l) => l.id === c.lane);
          assert.ok(c.x > lane.x && c.y >= lane.y + LAYOUT.head && c.x + c.w < lane.x + lane.w && c.y + c.h <= lane.y + lane.h, `${file}: ${c.key} inside ${c.lane}`);
          for (const v of [c.x, c.y, c.w, c.h]) assert.equal(v % LAYOUT.grid, 0);
          const inside = layout.nodes.filter((n) => n.x < c.x + c.w && n.x + n.w > c.x && n.y < c.y + c.h && n.y + n.h > c.y);
          assert.deepEqual(new Set(inside.map((n) => `${n.lane}|${n.groupKey}`)), new Set([`${c.lane}|${c.key}`]), `${file}: ${c.key} holds only its own`);
          assert.equal(inside.length, c.count);
          for (const n of inside) assert.ok(n.x - c.x >= LAYOUT.pad && n.y - c.y >= LAYOUT.head && c.x + c.w - n.x - n.w >= LAYOUT.pad && c.y + c.h - n.y - n.h >= LAYOUT.pad);
          // No horizontal connector run crosses the container's name.
          for (const e of layout.edges) for (const s of edgeSegments(e)) if (s[1] === s[3]) assert.ok(!(s[1] > c.y && s[1] < c.y + LAYOUT.head && s[0] < c.x + c.w && s[2] > c.x), `${file}: ${e.from}→${e.to} runs through ${c.key}'s name`);
        }
      }
    }
  }
});

test('catalog export in colour: every fixture passes the rules, keeps the light colours and still reads in grayscale', () => {
  for (const [file, g] of fixtureGraphs) {
    const full = catalogLayout(g);
    const l = catalogFit(full).readable ? full : catalogLayout(overviewGraph(g));
    const svg = toCatalogSvg(l, DEFAULT_DIAGRAM_STYLE, { title: 't', description: 'd', fonts: { regular: 'AAAA', semibold: 'AAAA' } });
    assert.deepEqual(catalogSvgProblems(svg), [], file);
    assert.deepEqual(catalogSvgWarnings(svg, l), [], file);
    for (const lane of l.lanes) {
      assert.ok(svg.includes(laneColors(lane.id).primary), `${file}: ${lane.id} colour`);
      assert.ok(svg.includes(`>${lane.name}</text>`), `${file}: ${lane.id} is named`);
    }
  }
  // Gray values (sRGB luma): outlines stay apart from the fill and the canvas with no hue at all.
  const luma = (hex) => {
    const v = Math.round([1, 3, 5].reduce((a, i, k) => a + parseInt(hex.slice(i, i + 2), 16) * [0.299, 0.587, 0.114][k], 0)).toString(16).padStart(2, '0');
    return `#${v}${v}${v}`;
  };
  for (const lane of LANE_IDS) {
    const c = laneColors(lane);
    for (const on of ['#ffffff', c.fill]) assert.ok(contrastRatio(luma(c.primary), luma(on)) >= 2.7, `${lane} in gray on ${on}: ${contrastRatio(luma(c.primary), luma(on)).toFixed(2)}`);
  }
});

test('the diagram follows the theme as shown: every theme, light and dark, high contrast and a custom surface', () => {
  for (const [id, t] of Object.entries(THEMES)) {
    for (const mode of ['light', 'dark']) {
      const shown = shownAppearance((k) => ({ ...t[mode], ...themeShared(id) })[k]);
      assert.deepEqual(shown, { theme: isDarkSurface({ light: t[mode] }) ? 'dark' : 'light', contrast: t.highContrast ? 'high' : '' }, `${id} ${mode}`);
      if (mode === 'dark') assert.equal(shown.theme, 'dark', `${id} is dark when the system is`);
    }
  }
  assert.equal(shownAppearance(() => '', { moreContrast: true }).contrast, 'high');
  assert.equal(shownAppearance((k) => (k === '--tc-surface' ? ' #101820 ' : '')).theme, 'dark');
  assert.equal(shownAppearance(() => '').theme, 'light');
});

test('watchAppearance: calls back only on a real change, from the system or the theme, and stops once the node is gone', () => {
  const saved = ['window', 'document', 'MutationObserver'].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  const queries = [];
  let themeChanged = null;
  let observing = false;
  const define = (k, value) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  define('window', { matchMedia: (q) => { const m = { q, fns: new Set(), addEventListener: (_, f) => m.fns.add(f), removeEventListener: (_, f) => m.fns.delete(f) }; queries.push(m); return m; } });
  define('document', { getElementById: () => ({}) });
  define('MutationObserver', class { constructor(f) { themeChanged = f; } observe() { observing = true; } disconnect() { observing = false; } });
  try {
    const node = { isConnected: true };
    let look = { theme: 'light', contrast: '' };
    let calls = 0;
    watchAppearance(node, () => { calls += 1; }, () => look);
    assert.deepEqual(queries.map((m) => m.q), ['(prefers-color-scheme: dark)', '(prefers-contrast: more)', '(forced-colors: active)']);
    const fire = () => queries.forEach((m) => m.fns.forEach((f) => f()));
    fire();
    assert.equal(calls, 0, 'nothing changed');
    look = { theme: 'dark', contrast: '' };
    fire();
    assert.equal(calls, 1);
    look = { theme: 'dark', contrast: 'high' };
    themeChanged();
    assert.equal(calls, 2);
    node.isConnected = false;
    look = { theme: 'light', contrast: '' };
    fire();
    assert.equal(calls, 2);
    assert.ok(!observing && queries.every((m) => m.fns.size === 0), 'listeners removed');
  } finally {
    for (const [k, d] of saved) if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k];
  }
});

test('group colours: magenta and anything close to a status colour is refused, in every look', () => {
  const bad = parseDiagramStyle('```diagram-style\ncolor.Security: Magenta 60, Magenta 40\ncolor.AI: magenta-80\n```');
  assert.deepEqual(bad.style.palette, DEFAULT_DIAGRAM_STYLE.palette);
  assert.equal(bad.warnings.length, 3);
  for (const w of bad.warnings) assert.match(w, /red, magenta, orange and yellow are kept for status/);
  // Every swatch a team may pick stays clear of failed, incident and drift in light, dark and high contrast.
  for (const family of Object.keys(SWATCHES)) {
    for (const [mode, steps] of [['light', [50, 60, 70, 80]], ['dark', [30, 40, 50]]]) {
      for (const step of steps) {
        const { style, warnings } = parseDiagramStyle(`\`\`\`diagram-style\ncolor.Compute: ${mode === 'light' ? `${family} ${step}` : `Green 60, ${family} ${step}`}\n\`\`\``);
        assert.deepEqual(warnings, [], `${family} ${step}`);
        for (const contrast of ['', 'high']) {
          const c = laneColors('Compute', style, { theme: mode, contrast }).primary;
          const t = diagramTokens(style, { theme: mode, contrast });
          for (const k of ['danger', 'warning']) assert.ok(colorDistance(c, t[k]) >= MIN_STATUS_DISTANCE, `${family} ${step} ${mode} ${contrast} and ${k}`);
        }
      }
    }
  }
  // A saved palette with a refused swatch draws with the default.
  assert.equal(laneColors('AI', { ...DEFAULT_DIAGRAM_STYLE, palette: { AI: { light: 'magenta 60', dark: 'red 50' } } }).primary, '#a56eff');
  // The other way round: a status colour moved onto a group colour goes back.
  const status = parseDiagramStyle('```diagram-style\ntoken.danger: #0f62fe\ntoken.edge: #393939\n```');
  assert.equal(status.style.tokens.danger, '#da1e28');
  assert.equal(status.style.tokens.edge, '#393939');
  assert.match(status.warnings.join(' '), /danger \(#0f62fe\) kept at the Carbon default: it looks too much like the \w+ color/);
  assert.ok(HIGH_CONTRAST.light.danger);
});

test('an edited skill from before group colours keeps every token that still works', () => {
  // The block teams had, with their own changes: two light group fills, a dark fill, outlines, connectors, text.
  const old = (extra) => parseDiagramStyle(`\`\`\`diagram-style\nlanes: Compute, Networking, Storage, AI, Integration, Other\nrail: Security, Observability\ntoken.border: #525252\ntoken.edge: #393939\ndark.background: #161616\ndark.lane: #262626\ndark.edge: #c6c6c6\n${extra}\n\`\`\``);
  const { style, warnings } = old('token.lane: #e8e8e8\ntoken.rail: #e8e8e8');
  assert.deepEqual([style.tokens.border, style.tokens.edge, style.tokens.lane, style.darkTokens.edge], ['#525252', '#393939', '#e8e8e8', '#c6c6c6']);
  // The fill stays where the group colour shows on it; the others get Color 10.
  assert.equal(laneColors('Compute', style).fill, '#e8e8e8');
  assert.equal(laneColors('Security', style).fill, '#e8e8e8');
  assert.equal(laneColors('Networking', style).fill, '#e5f6ff');
  assert.equal(laneColors('Observability', style).fill, '#d9fbfb');
  assert.deepEqual(warnings.map((w) => w.split(':')[0]), ["Token lane (#e8e8e8) isn't used for Networking, AI", "Token rail (#e8e8e8) isn't used for Observability"]);
  for (const lane of LANE_IDS) assert.ok(contrastRatio(laneColors(lane, style).primary, laneColors(lane, style).fill) >= 3, lane);

  // A canvas or node that hides a group colour goes back alone; so does low-contrast text.
  const canvas = old('token.background: #c6c6c6\ntoken.node: #fafafa\ndark.node: #525252');
  assert.deepEqual([canvas.style.tokens.background, canvas.style.tokens.node, canvas.style.tokens.border, canvas.style.tokens.edge], ['#ffffff', '#fafafa', '#525252', '#393939']);
  assert.deepEqual([canvas.style.darkTokens.node, canvas.style.darkTokens.edge], ['#161616', '#c6c6c6']);
  assert.equal(canvas.warnings.length, 2);
  const text = old('token.text: #c6c6c6');
  assert.deepEqual([text.style.tokens.text, text.style.tokens.border], ['#161616', '#525252']);
  // A light theme turned dark by hand can't carry the light group colours: it settles on readable defaults.
  const inverted = old('token.background: #161616\ntoken.node: #262626\ntoken.lane: #393939\ntoken.rail: #393939\ntoken.text: #ffffff\ntoken.muted: #ffffff').style;
  for (const lane of LANE_IDS) {
    const c = laneColors(lane, inverted);
    for (const on of [inverted.tokens.node, c.fill]) assert.ok(contrastRatio(inverted.tokens.text, on) >= 4.5 && contrastRatio(c.primary, on) >= 3, `${lane} on ${on}`);
  }
});

test('long, uppercase and wide names stay inside their box, header and legend', () => {
  const room = LAYOUT.nodeW - LAYOUT.block - LAYOUT.pad;
  for (const name of ['loyalty_partner_webhook_subscriptions', 'WWWWWWWWWWWWWWWWWWWWWWWW', 'PROD_PAYMENTS_GATEWAY_EU', '決済処理サービス本番環境東京リージョン']) {
    const [one, two] = nodeLines({ name, count: 12, product: name, qualifier: name });
    assert.ok([...one].length <= 18 && one.endsWith('… ×12'), one);
    assert.ok(textWidth(one, 14) <= room && textWidth(two, 12) <= room, `${one} | ${two}`);
  }
  assert.equal(nodeLines({ name: 'checkout', product: 'Code Engine app' })[0], 'checkout');
  const wide = 'WIDE GROUP NAME WITH MANY WORDS AND WWWWW';
  const style = parseDiagramStyle(`\`\`\`diagram-style\nname.Compute: ${wide}\n\`\`\``).style;
  const layout = layoutGraph({ nodes: [{ id: 'a', name: 'a', type: 'x', lane: 'Compute', icon: 'chip' }], edges: [] }, style);
  const svg = renderSvg(layout, style, { title: 't' });
  const header = svg.match(/<g class="arch-lane".*?<text[^>]*>([^<]*)</)[1];
  assert.ok(header.endsWith('…') && textWidth(header, 14) <= layout.lanes[0].w - 3 * LAYOUT.pad - LAYOUT.icon, header);
  const item = layout.legend.items.find((i) => i.kind === 'color');
  assert.ok(item.text.endsWith('…') && item.x + 40 + textWidth(item.text, 12) < layout.legend.x + layout.legend.w, item.text);
});

test('selecting a resource fades the connectors that are not its own; exports never fade', () => {
  const g = { nodes: ['a', 'b', 'c', 'd'].map((id, i) => ({ id, name: id, type: 'x', lane: i % 2 ? 'Storage' : 'Compute', icon: 'chip' })), edges: [{ from: 'a', to: 'b' }, { from: 'c', to: 'd' }, { from: 'c', to: 'b' }] };
  const layout = layoutGraph(g);
  const edges = (svg) => [...svg.matchAll(/<path class="arch-edge"[^>]*data-from="(\w)" data-to="(\w)"[^>]*>/g)].map((m) => `${m[1]}${m[2]}${/ opacity=/.test(m[0]) ? ' faded' : ''}`);
  assert.deepEqual(edges(renderSvg(layout, DEFAULT_DIAGRAM_STYLE, { selected: 'a' })), ['cb faded', 'cd faded', 'ab'], 'its own are drawn last, on top');
  assert.ok(!/ opacity=/.test(renderSvg(layout, DEFAULT_DIAGRAM_STYLE, {})));
  assert.ok(!/ opacity=/.test(toCatalogSvg(layout, DEFAULT_DIAGRAM_STYLE, { title: 't' })));
});

test('a watsonx.ai project made by a REST call is an AI resource; "this" takes its module\'s name', () => {
  const res = (module, type, name, crn = '') => ({ mode: 'managed', ...(module ? { module } : {}), type, name, instances: [{ attributes: crn ? { crn } : {} }] });
  const { nodes } = buildGraph(sanitizeState({ resources: [
    res('module.watsonx_ai.module.configure_project[0]', 'restapi_object', 'configure_project'),
    res('module.webhooks', 'restapi_object', 'partner'),
    res('module.team_site', 'ibm_cos_bucket', 'this'),
    res('', 'ibm_code_engine_project', 'this')
  ] }));
  const of = (t, n) => nodes.find((x) => x.type === t && x.address.endsWith(n));
  const wx = of('restapi_object', 'configure_project');
  assert.deepEqual([wx.lane, wx.product], ['AI', 'watsonx.ai project']);
  const other = of('restapi_object', 'partner');
  assert.deepEqual([other.lane, other.product], ['Other', 'REST API object']);
  assert.equal(of('ibm_cos_bucket', 'this').name, 'team_site');
  assert.equal(of('ibm_code_engine_project', 'this').name, 'code_engine_project');
  assert.equal(of('ibm_cos_bucket', 'this').address, 'module.team_site.ibm_cos_bucket.this', 'the address keeps the real name');
});
