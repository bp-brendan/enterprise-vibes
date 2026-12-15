// The large sample project "retail-platform-prod" (src/sampleRetailPlatform.js): ~180 Terraform resources across
// nested modules with for_each/count instances, used to pressure-test the diagram pipeline and the DEMO_MODE wiring.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { loadConfig } from '../src/config.js';
import { createStore } from '../src/store.js';
import { createProjectsService } from '../src/services/ibmProjects.js';
import { createStatusService } from '../src/services/ibmStatus.js';
import { buildGraph, createArchitectureService, DEMO_STATES, MAX_NODES, sanitizeState } from '../src/architecture.js';
import { RETAIL_SECRET_MARKER, retailPlatformState } from '../src/sampleRetailPlatform.js';
import { catalogFit, catalogLayout, catalogSvgProblems, catalogSvgWarnings, DEFAULT_DIAGRAM_STYLE, ICON_NAMES, layoutGraph, OVERVIEW_MIN_NODES, overviewGraph, renderSvg, toCatalogSvg, toMermaid, toText } from '../public/architectureLayout.js';
import { makeTempDir } from './helpers.js';

const FIXTURE = new URL('./fixtures/architecture/g-retail-platform-prod.state.json', import.meta.url);
const state = JSON.parse(await fs.readFile(FIXTURE, 'utf8'));
const managed = state.resources.filter((r) => r.mode === 'managed');
const graphOf = (s = state) => buildGraph(sanitizeState(s));

test('retail fixture: the checked-in state is the generator output, and it is large and realistic', () => {
  assert.deepEqual(state, retailPlatformState('us-south', 'us-east'), 'regenerate the fixture from src/sampleRetailPlatform.js');
  assert.deepEqual(DEMO_STATES['retail-platform-prod']('us-south'), state, 'DEMO_MODE draws the same state');
  assert.ok(managed.length >= 150 && managed.length <= 200, `${managed.length} resource blocks`);
  assert.ok(managed.reduce((a, r) => a + r.instances.length, 0) > 200, 'count/for_each instances');
  const regions = new Set(managed.flatMap((r) => r.instances.map((i) => i.attributes.region)).filter(Boolean));
  for (const r of ['us-south', 'us-east', 'global']) assert.ok(regions.has(r), r);
  assert.ok(managed.some((r) => r.instances.some((i) => i.status === 'tainted')), 'one failed resource');
});

test('retail: no resource dropped; module instances stay separate; every resource is a node, folded or plumbing', () => {
  const res = sanitizeState(state);
  assert.equal(res.length, managed.length, 'one entry per managed block');
  const g = buildGraph(res);
  assert.equal(g.truncated, undefined);
  assert.ok(g.nodes.length <= MAX_NODES);
  const folded = g.nodes.reduce((a, n) => a + (n.folded || []).reduce((b, f) => b + f.items.length, 0), 0);
  assert.equal(g.nodes.length + folded + g.plumbing.count, res.length, 'drawn + folded + plumbing = every resource');
  const vpcs = g.nodes.filter((n) => n.type === 'ibm_is_vpc');
  assert.deepEqual(vpcs.map((n) => n.instance || n.module).sort(), ['management', 'module.dr_landing_zone', 'workload']);
  const sg = res.filter((r) => r.type === 'ibm_is_security_group_rule' && r.name === 'base_rules');
  assert.deepEqual(sg.map((r) => `${r.instance || 'dr'}:${r.count}`).sort(), ['dr:6', 'management:6', 'workload:10']);
  assert.equal(g.nodes.find((n) => n.type === 'ibm_container_vpc_cluster').folded.reduce((a, f) => a + f.count, 0) >= 9, true, 'pools, ALBs, add-ons and agents fold into the cluster');
  assert.equal(g.nodes.find((n) => n.name === 'search_reindex').status, 'tainted');
  assert.ok(g.nodes.some((n) => n.region === 'us-east') && g.nodes.some((n) => n.region === 'us-south'));
});

test('retail: a module named "data" keeps its dependencies (only data sources are skipped)', () => {
  const g = graphOf();
  const es = g.nodes.find((n) => n.address === 'module.data.ibm_resource_instance.event_streams');
  assert.ok(es.folded?.some((f) => /topic/i.test(f.label)), 'topics fold into Event Streams');
  assert.ok(!g.nodes.some((n) => n.type === 'ibm_cloudant_database'), 'databases fold into Cloudant');
  const res = sanitizeState({ resources: [{ mode: 'managed', type: 'ibm_cos_bucket', name: 'b', instances: [{ attributes: {}, dependencies: ['module.data.ibm_resource_instance.cos', 'data.ibm_resource_group.rg', 'module.net.data.ibm_is_vpc.v'] }] }] });
  assert.deepEqual(res[0].dependencies, ['module.data.ibm_resource_instance.cos']);
});

test('retail: sanitization keeps no attribute values, sensitive values, outputs or data sources', () => {
  const g = graphOf();
  const layout = layoutGraph(g);
  const out = [
    JSON.stringify(sanitizeState(state)),
    JSON.stringify(g),
    toText({ ...g, project: { name: 'retail-platform-prod' } }),
    toMermaid(g),
    renderSvg(layout, DEFAULT_DIAGRAM_STYLE, { title: 't', interactive: true }),
    toCatalogSvg(catalogLayout(overviewGraph(g)), DEFAULT_DIAGRAM_STYLE, { title: 't' })
  ].join('\n');
  for (const leak of [RETAIL_SECRET_MARKER, 'teamspace.example', 'env:prod', 'owner:platform-team', 'retail-vpc', 'adminpassword', 'preshared_key', 'credentials_json', 'postgres_admin_password', 'ibm_iam_account_settings', 'lineage']) {
    assert.ok(!out.includes(leak), `${leak} leaked`);
  }
});

test('retail: only the intentionally unknown module lands in "Other"; every node has a product and icon', () => {
  const g = graphOf();
  const other = g.nodes.filter((n) => n.lane === 'Other');
  assert.equal(other.length, 4);
  for (const n of other) assert.equal(n.module, 'module.partner_integrations', n.address);
  for (const n of g.nodes) {
    assert.ok(n.product, `${n.type} has a product`);
    assert.ok(ICON_NAMES.includes(n.icon), `${n.type} icon ${n.icon}`);
  }
  for (const lane of ['Networking', 'Compute', 'Storage', 'AI', 'Integration', 'Security', 'Observability']) assert.ok(g.nodes.some((n) => n.lane === lane), lane);
});

test('retail: opens on the overview, which is smaller for both groupings', () => {
  const g = graphOf();
  assert.ok(g.nodes.length > OVERVIEW_MIN_NODES, `${g.nodes.length} nodes`);
  for (const by of ['service', 'module']) {
    const ov = overviewGraph(g, { by });
    assert.ok(ov.overview && ov.nodes.length < g.nodes.length / 2, `${by}: ${ov.nodes.length} groups`);
  }
});

test('retail: build and layout under 150ms (median of 5); deterministic output', () => {
  const run = () => layoutGraph(graphOf());
  run();
  const times = [];
  for (let i = 0; i < 5; i += 1) {
    const t = performance.now();
    run();
    times.push(performance.now() - t);
  }
  times.sort((a, b) => a - b);
  assert.ok(times[2] < 150, `median ${times[2].toFixed(1)}ms`);
  const svg = (s) => renderSvg(layoutGraph(graphOf(s)), DEFAULT_DIAGRAM_STYLE, { title: 't', interactive: true });
  const reversed = { ...state, resources: [...state.resources].reverse() };
  assert.equal(svg(state), svg(structuredClone(state)), 'same input, same picture');
  assert.equal(svg(reversed), svg(state), 'resource order does not matter');
});

test('retail: the catalog export (what the viewer saves) keeps text at 12px or more', () => {
  const g = graphOf();
  const full = layoutGraph(g);
  // Same rule as the viewer: the full diagram when it reads at 12px, else the overview in the catalog layout.
  const l = catalogFit(full).readable ? full : catalogLayout(overviewGraph(g));
  assert.ok(catalogFit(l).readable, `${catalogFit(l).minText}px`);
  const svg = toCatalogSvg(l, DEFAULT_DIAGRAM_STYLE, { title: 't', description: 'd', fonts: { regular: 'AAAA', semibold: 'AAAA' } });
  assert.deepEqual(catalogSvgProblems(svg), []);
  assert.deepEqual(catalogSvgWarnings(svg, l), []);
});

test('retail in DEMO_MODE: listed with owner and outputs; drift and Event Streams incident badged; no self-destruct', async () => {
  const dir = await makeTempDir();
  const config = loadConfig({ STORAGE_MODE: 'local', DATA_DIR: dir, DEMO_MODE: 'true', EPHEMERAL_TEARDOWN_MODE: 'on' });
  try {
    const store = createStore(config);
    const projectsService = createProjectsService(config);
    const proj = (await projectsService.listProjects()).find((p) => p.name === 'retail-platform-prod');
    assert.ok(proj, 'on Home');
    assert.equal(proj.selfDestruct, undefined, 'prod has no self-destruct timer');
    assert.equal(await projectsService.createdBy(proj), 'IBMid-6620005EV');
    const keys = proj.outputs.filter((o) => !o.sensitive).map((o) => o.key);
    for (const k of ['api_url', 'cluster_ingress', 'event_streams_brokers']) assert.ok(keys.includes(k), k);
    const secret = proj.outputs.find((o) => o.sensitive);
    assert.ok(secret && !/[A-Za-z0-9]/.test(secret.value), 'the sensitive output is masked');
    const statusService = createStatusService(config, { projectsService });
    const svc = createArchitectureService({ config, store, projectsService, statusService });
    const a = await svc.getArchitecture('proj-retail');
    assert.equal(a.source, 'terraform-state');
    assert.equal(a.nodes.length, graphOf().nodes.length, 'the service draws every node');
    assert.ok(!a.notices.some((n) => n.kind === 'self-destruct'));
    assert.equal(a.notices.filter((n) => n.kind === 'drift').length, 1);
    // The Event Streams incident is matched to this project (the Code Engine one affects Teamspace, so every project).
    assert.ok(a.notices.some((n) => n.kind === 'incident' && /Event Streams/.test(n.text)));
    const drift = a.nodes.filter((n) => n.drift);
    assert.deepEqual(drift.map((n) => n.address), ['module.landing_zone.module.vpc["management"].ibm_is_security_group.bastion']);
    const incident = a.nodes.filter((n) => /Event Streams/.test(n.incident?.title || ''));
    assert.ok(incident.length && incident.every((n) => /messagehub/.test(n.crn) && n.region === 'us-south'), incident.map((n) => n.address).join());
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});
