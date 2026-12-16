// A template's preview in Start a project: the publisher's diagrams and the published cost estimate ("What you'll
// get"). The estimate shapes below are the ones IBM's public catalog really has (December 2026), amounts changed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { ESTIMATE_LIMITS, parseCostEstimate } from '../src/costEstimate.js';
import { costShort, costWords, estimateForAgents, estimateGaps, estimateGraph, estimateHeadline, estimateNotes, estimateText, formatMoney, formatPrice, unitWords } from '../public/costEstimate.js';
import { layoutGraph, renderSvg, DEFAULT_DIAGRAM_STYLE } from '../public/architectureLayout.js';
import { pictureSize } from '../public/architecture.js';
import { previewKey, previewTarget, templatePreview } from '../public/templatePreview.js';
import { COMMUNITY_CATALOG_ID, createCatalogService, PUBLIC_CATALOG_ID } from '../src/services/ibmCatalog.js';
import { SAMPLE_COST_ESTIMATES } from '../src/sampleCostEstimates.js';
import { loadConfig } from '../src/config.js';
import { createMcpHandler } from '../src/mcp.js';
import { createProjectsService } from '../src/services/ibmProjects.js';
import { createStatusService } from '../src/services/ibmStatus.js';
import { createStore } from '../src/store.js';
import { installDom } from './dom-shim.js';
import { fakeIamService, makeTempDir, PROD_ENV, startServer } from './helpers.js';

const NOW = Date.parse('2026-12-15T12:00:00Z');
const svc = (name, service, plan, extra = {}) => ({ name, metadata: { catalog: { configuration: { location: 'us-south', plan, service } } }, ...extra });
const estimate = (resources, extra = {}) => ({ version: '0.9', currency: 'USD', timeGenerated: '2026-11-03T05:45:08.583954299Z', projects: [{ name: 'p', breakdown: { resources } }], ...extra });
const parse = (raw) => parseCostEstimate(raw, { now: NOW });

test('estimate: priced, by usage and no price are told apart; a raw 0 is never a price', () => {
  const e = parse(estimate([
    svc('module.sm.ibm_resource_instance.sm[0]', 'secrets-manager', 'standard', { monthlyCost: '375.84', costComponents: [{ name: 'Instance', unit: 'Instance', monthlyQuantity: '1', price: '375.84', monthlyCost: '375.84' }, { name: 'Active Secrets', unit: 'Secrets', price: '0.25' }] }),
    svc('module.kms.ibm_resource_instance.kp', 'kms', 'tiered-pricing', { costComponents: [{ name: 'Key versions free allowance', unit: 'Key Versions', price: '0' }, { name: 'Key versions', unit: 'Key Versions', price: '1.26' }] }),
    // Real cases where "0" means the price list doesn't know the plan.
    svc('module.es[0].ibm_resource_instance.es', 'messagehub', 'enterprise-gen2', { monthlyCost: '0', costComponents: [{ name: 'Plan enterprise-gen2 not found', monthlyQuantity: '1', price: '0', monthlyCost: '0' }] }),
    svc('module.db[0].ibm_database.db', 'databases-for-postgresql', 'standard-gen2', { monthlyCost: '0', costComponents: [{ name: 'Disk', unit: 'GB', monthlyQuantity: '20', price: '0', monthlyCost: '0' }] }),
    svc('module.mongo.ibm_database.db', 'databases-for-mongodb', 'standard')
  ]));
  const by = Object.fromEntries(e.services.map((s) => [s.product, s]));
  assert.deepEqual([by['Secrets Manager'].state, by['Key Protect'].state, by['Event Streams'].state, by['PostgreSQL database'].state, by['MongoDB database'].state], ['priced', 'usage', 'none', 'none', 'none']);
  assert.equal(e.total, 375.84);
  assert.deepEqual([e.plusUsage, e.usageCount, e.noPriceCount], [true, 1, 3]);
  assert.equal(estimateHeadline(e), '$375.84 a month plus usage');
  assert.equal(estimateGaps(e), '1 service billed by usage · 3 items with no price listed');
  assert.equal(costShort(by['PostgreSQL database'], 'USD'), 'no price');
  assert.match(costWords(by['PostgreSQL database'], 'USD'), /may cost money or be free/);
  assert.equal(by['Event Streams'].parts.length, 0, '"Plan … not found" is no cost part');
  // Nothing anywhere says $0 or calls something free.
  const none = parse(estimate([svc('ibm_database.db', 'databases-for-postgresql', 'standard-gen2', { monthlyCost: '0' })], { totalMonthlyCost: '0' }));
  assert.equal(estimateHeadline(none), 'No fixed monthly price listed');
  for (const text of [estimateText(none), JSON.stringify(estimateForAgents(none).services), renderSvg(layoutGraph(estimateGraph(none)), DEFAULT_DIAGRAM_STYLE, {})]) assert.doesNotMatch(text, /\$0(?!\.\d*[1-9])/);
  assert.equal(estimateForAgents(none).fixedMonthlyTotal, null);
  // A fraction of a cent is what's left when the prices are missing, not a total.
  assert.equal(estimateHeadline(parse(estimate([svc('ibm_is_floating_ip.ip', '', '', { monthlyCost: '0.006' })]))), 'No fixed monthly price listed');
});

test('estimate: products, plans, sizes and lanes come from the same table as project diagrams; same ones are counted', () => {
  const e = parse(estimate([
    { name: 'landing-9ad0-workload-cluster', metadata: { catalog: { serviceId: 'containers.kubernetes.cluster.roks', configuration: { flavor: 'bx2.4x16', kube_version: '4.20_openshift', region: 'us-south' } } }, monthlyCost: '655.4' },
    { name: 'module.vsi["a.b[0]"].ibm_is_instance.vsi["x"]', metadata: { catalog: { configuration: { profile: 'cx2-4x8', region: 'us-south' } } }, monthlyCost: '100', costComponents: [{ name: 'Instance Hours', unit: 'Hours', monthlyQuantity: '730', price: '0.13', monthlyCost: '94.9' }] },
    { name: 'module.vsi["b"].ibm_is_instance.vsi["y"]', metadata: { catalog: { configuration: { profile: 'cx2-4x8', region: 'us-south' } } }, monthlyCost: '100', costComponents: [{ name: 'Instance Hours', unit: 'Hours', monthlyQuantity: '730', price: '0.13', monthlyCost: '94.9' }] },
    svc('ibm_resource_instance.wx', 'watsonx-orchestrate', 'essentials-agentic-mau'),
    svc('ibm_resource_instance.new', 'brand-new-service', 'plus')
  ]));
  const rows = e.services.map((s) => `${s.lane}|${s.product}|${s.plan}|${s.count}`);
  assert.deepEqual(rows, ['Compute|OpenShift cluster|bx2.4x16|1', 'Compute|Virtual server|cx2-4x8|2', 'Other|Brand new service|Plus|1', 'AI|watsonx Orchestrate|Essentials agentic mau|1']);
  const vsi = e.services[1];
  assert.deepEqual([vsi.monthly, vsi.parts[0].quantity, vsi.parts[0].monthly, vsi.names], [200, 1460, 189.8, ['vsi']]);
  assert.equal(e.total, 855.4);
});

test('estimate: what the publisher only counts still shows (a Code Engine template has no Code Engine in its priced list)', () => {
  const e = parse(estimate([svc('ibm_resource_instance.logs', 'logs', 'standard', { costComponents: [{ name: 'Store', unit: 'GB', price: '0.5' }] })], {
    summary: { totalNoPriceResources: 30, totalUnsupportedResources: 2, noPriceResourceCounts: { ibm_code_engine_project: 1, ibm_is_subnet: 3, ibm_iam_authorization_policy: 20, ibm_kms_key: 6 }, unsupportedResourceCounts: { ibm_cr_namespace: 2, constructor: 1 } }
  }));
  const counted = e.services.filter((s) => s.counted).map((s) => `${s.product} ×${s.count} ${s.state}`);
  assert.deepEqual(counted, ['Code Engine project ×1 none', 'Registry namespace ×2 none', 'Subnet ×3 none']);
  assert.equal(e.unlisted, 26, 'policies and keys stay a number');
  assert.match(estimateNotes(e, { now: NOW })[1], /26 more resources have no price here; some may cost money\./);
  assert.equal(parse(estimate([], { summary: { noPriceResourceCounts: { ibm_code_engine_project: 1 } } })), null, 'an estimate that lists nothing is no estimate');
});

test('estimate: third-party data is capped and cleaned; bad numbers, dates and currencies are dropped', () => {
  for (const bad of [null, undefined, 'x', [], {}, { projects: 'x' }, { projects: [{ breakdown: { resources: [] } }] }]) assert.equal(parse(bad), null);
  assert.equal(parse(estimate([svc('ibm_cos_bucket.b', '', 'x'.repeat(ESTIMATE_LIMITS.bytes))])), null, 'too large');
  const loop = {};
  loop.self = loop;
  assert.equal(parse(estimate([loop])), null);
  const e = parse(estimate([
    svc('module.x.ibm_resource_instance.<img src=x onerror=alert(1)>', 'kms', '<script>alert(1)</script>‮plan', { monthlyCost: '1e99', costComponents: [{ name: 'a\u0000b<b>', unit: '</text>', price: 'NaN', monthlyQuantity: '-4', monthlyCost: 'Infinity' }] }),
    svc('ibm_resource_instance.b', 'kms', 'neg', { monthlyCost: '-20' }),
    svc('ibm_resource_instance.c', 'kms', 'hex', { monthlyCost: '0x10' }),
    svc('ibm_resource_instance.d', 'kms', 'obj', { monthlyCost: { toString: () => '5' } })
  ], { currency: '<b>', timeGenerated: '2999-01-01T00:00:00Z', totalMonthlyCost: '50' }));
  assert.deepEqual([e.total, e.currency, e.madeAt], [0, '', '']);
  assert.ok(e.services.every((s) => s.monthly === null && s.state === 'none'));
  assert.doesNotMatch(JSON.stringify(e), /[<>\u0000‮]/);
  assert.equal(e.publisherTotal, 50, 'a total that does not match the parts is said, not used');
  assert.match(estimateNotes(e).join(' '), /doesn’t say when it was made.*own total is 50 a month.*doesn’t say which currency/);
  const many = parse(estimate(Array.from({ length: 900 }, (_, i) => svc(`ibm_resource_instance.r${i}`, 'kms', `plan ${i}`, { monthlyCost: '1', costComponents: Array.from({ length: 15 }, (__, k) => ({ name: `c${k}`, price: '1', monthlyQuantity: '1', monthlyCost: '1' })) }))));
  assert.equal(many.services.length, ESTIMATE_LIMITS.services);
  assert.equal(many.more, 900 - ESTIMATE_LIMITS.services);
  assert.ok(many.services.every((s) => s.parts.length <= ESTIMATE_LIMITS.parts));
  // The names only ever reach the picture as escaped text.
  assert.doesNotMatch(renderSvg(layoutGraph(estimateGraph(e, { name: '<script>' })), DEFAULT_DIAGRAM_STYLE, { title: '<script>' }), /<script|<img/);
});

test('estimate in words: currency, small and large amounts, units, age', () => {
  assert.deepEqual([formatMoney(49.8724, 'USD'), formatMoney(528, 'USD'), formatMoney(1353.498, 'USD'), formatMoney(0.004, 'USD'), formatMoney(12.5, 'EUR'), formatMoney(12.5), formatMoney(NaN, 'USD')], ['$49.87', '$528', '$1,353', 'under $0.01', '€12.50', '12.50', '']);
  assert.equal(costShort({ state: 'priced', monthly: 1_234_567 }, 'USD'), '$1.2M/mo');
  assert.equal(formatPrice(0.00075494, 'USD'), '$0.0007549');
  assert.deepEqual(['Hours', 'Key Versions', '1k API calls', 'Time series hour', 'Queries', 'GB'].map(unitWords), ['hour', 'key version', '1k API calls', 'time series hour', 'query', 'GB']);
  const e = parse(estimate([svc('ibm_resource_instance.a', 'kms', 'x')], { timeGenerated: '2024-05-17T00:00:00Z' }));
  assert.match(estimateNotes(e, { now: NOW })[0], /one set of inputs in us-south, made 17 May 2024\. That’s over a year ago/);
});

test('What you’ll get: one box per service, no connectors, and the picture itself carries the limits', () => {
  const e = parse(SAMPLE_COST_ESTIMATES['deploy-arch-ibm-slz-ocp']);
  const g = estimateGraph(e, { name: 'OpenShift' });
  assert.equal(g.nodes.length, e.services.length);
  assert.deepEqual(g.edges, []);
  const layout = layoutGraph(g);
  for (const theme of ['light', 'dark']) {
    const svg = renderSvg(layout, DEFAULT_DIAGRAM_STYLE, { title: 't', theme });
    assert.doesNotMatch(svg, /class="arch-edge"/);
    const notes = [...svg.matchAll(/<text class="arch-note"[^>]*>([^<]*)</g)].map((m) => m[1]).join(' ');
    assert.match(notes, /Estimated: \$775\.10 a month plus usage.*An estimate, not a quote\./);
    assert.match(notes, /one set of inputs in us-south, made 3 November 2026.*may be missing.*No lines: the estimate/);
  }
  for (const n of layout.legend.notes) assert.ok(n.y < layout.legend.y + layout.legend.h);
  assert.ok(!layoutGraph({ nodes: g.nodes, edges: [] }).legend.notes, 'project diagrams have no notes');
});

test('the publisher’s picture is only ever an image: https, no referrer, on White in its light colors', async () => {
  const read = (f) => fs.readFile(new URL(`../public/${f}`, import.meta.url), 'utf8');
  const [arch, preview, css] = await Promise.all([read('architecture.js'), read('templatePreview.js'), read('styles.css')]);
  const part = arch.slice(arch.indexOf("/* ---------- the publisher's own diagram"), arch.indexOf('/** A square icon button for the panel header. */'));
  assert.match(part, /h\.el\('img', \{[^}]*referrerpolicy: 'no-referrer'/);
  for (const src of [part, preview]) assert.doesNotMatch(src, /innerHTML|DOMParser|parseSvg\(|<object|<iframe|<embed|fetch\(/);
  assert.match(preview, /filter\(\(d\) => \/\^https:\\\/\\\/\/i\.test\(d\.url\)\)/);
  assert.match(css, /\.tc-pub-img \{[^}]*background: #ffffff; color-scheme: light;/);
  assert.deepEqual(pictureSize(0, 0), { width: 1200, height: 800 });
  assert.deepEqual(pictureSize(300, 150), { width: 900, height: 450 });
  assert.deepEqual(pictureSize(60000, 30000), { width: 6000, height: 3000 });
  assert.deepEqual(pictureSize(1151, 1036), { width: 1151, height: 1036 });
});

/* ---------- which version the preview is for ---------- */

const versionDoc = (flavor, version, cost, locator, extra = {}) => ({
  version, version_locator: locator, flavor: { name: flavor, label: flavor[0].toUpperCase() + flavor.slice(1) }, state: { current: 'consumable' },
  solution_info: {
    architecture_diagrams: [{ diagram: { url: `https://example.com/${flavor}-${version}.svg`, caption: `<b>${flavor}</b> ${version}` }, description: 'Creates a <b>cluster</b>.<br><br>And more' }],
    ...(cost ? { cost_estimate: estimate([svc('ibm_resource_instance.kp', 'secrets-manager', 'standard', { monthlyCost: String(cost) })]) } : {})
  },
  ...extra
});

/** Catalog Management with one public template whose versions aren't in order (as in the real catalog). */
function fakeCatalog({ team = {} } = {}) {
  const versions = [versionDoc('standard', 'v8.15.1', 815, 'pub.s815'), versionDoc('standard', 'v8.5.22', 85, 'pub.s85'), versionDoc('quickstart', 'v6.1.2', 61, 'pub.q61'), versionDoc('standard', 'v9.0.0', 900, 'pub.s9', { deprecated: true })];
  const offering = { id: 'off-1-global', name: 'deploy-arch-x', label: 'X', catalog_id: PUBLIC_CATALOG_ID, product_kind: 'solution', kinds: [{ format_kind: 'terraform', versions }] };
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    const u = decodeURIComponent(String(url));
    calls.push({ url: u, auth: opts.headers?.Authorization || '' });
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    const v = u.match(/\/versions\/([\w.-]+)$/)?.[1];
    if (v) {
      const doc = team[v] || versions.find((x) => x.version_locator === v);
      return doc ? json({ ...offering, kinds: [{ versions: [doc] }] }) : json({}, 404);
    }
    if (u.includes(`/catalogs/${COMMUNITY_CATALOG_ID}/`)) return json({ resources: [], total_count: 0 });
    if (u.includes('/offerings?digest=true')) return json({ resources: [offering], total_count: 1 });
    return json({}, 404);
  };
  const service = createCatalogService({ catalogApiUrl: 'https://cm.example', region: 'us-south', teamCatalogId: 'team', demoMode: false }, { iamClient: { isConfigured: () => true, getAccessToken: async () => 'tok' }, fetchImpl });
  return { service, calls };
}

test('preview: the newest version of the chosen variation, whatever order the catalog lists them in', async () => {
  const { service, calls } = fakeCatalog();
  const standard = await service.templatePreview({ id: 'ibm-off-1-global', flavor: 'standard' });
  assert.deepEqual([standard.version, standard.flavor, standard.estimate.total, standard.diagrams[0].url], ['8.15.1', 'Standard', 815, 'https://example.com/standard-v8.15.1.svg']);
  assert.deepEqual([standard.diagrams[0].caption, standard.diagrams[0].description], ['standard v8.15.1', 'Creates a cluster. And more']);
  assert.equal((await service.templatePreview({ id: 'ibm-off-1-global', flavor: 'Quickstart' })).estimate.total, 61);
  const before = calls.length;
  await service.templatePreview({ id: 'ibm-off-1-global', flavor: 'standard' });
  assert.equal(calls.length, before, 'cached');
  assert.ok(calls.every((c) => !c.auth), 'the public catalog is read without a token');
  assert.equal((await service.templatePreview({ id: 'ibm-nope' })).estimate, null);
});

test('preview of a team template: its own version; a copy without an estimate uses the same version published, never another', async () => {
  const bare = (version, extra = {}) => ({ ...versionDoc('standard', version, 0, 'x'), solution_info: {}, ...extra });
  const entry = (version, locator) => ({ id: 'ibm-off-1-global--standard', name: 'deploy-arch-x', version, flavor: 'Standard', upstream: { catalogId: PUBLIC_CATALOG_ID, offeringId: 'off-1-global', source: 'ibm' }, privateVersions: [{ flavor: 'standard', label: 'Standard', locator }] });
  const { service, calls } = fakeCatalog({ team: { 'team.own': versionDoc('standard', '8.5.22', 42, 'team.own'), 'team.bare': bare('8.5.22'), 'team.old': bare('7.0.0') } });
  assert.equal((await service.templatePreview({ item: entry('8.5.22', 'team.own') })).estimate.total, 42, "the team's own version wins");
  assert.ok(calls.some((c) => c.url.endsWith('/versions/team.own') && c.auth === 'Bearer tok'));
  const same = await service.templatePreview({ item: entry('8.5.22', 'team.bare') });
  assert.deepEqual([same.version, same.estimate.total], ['8.5.22', 85], 'not the newer 8.15.1');
  const gone = await service.templatePreview({ item: entry('7.0.0', 'team.old') });
  assert.deepEqual([gone.version, gone.estimate, gone.diagrams], ['7.0.0', null, []]);
  // The team's own offering that shares a public name gets nothing from the public one.
  const own = { id: 'abc', name: 'deploy-arch-x', liveOffering: true, version: '8.5.22', flavor: 'Standard', privateVersions: [{ flavor: 'standard', label: 'Standard', version: '8.5.22', locator: 'team.bare2' }] };
  assert.equal((await service.templatePreview({ item: own })).estimate, null);
});

test('preview route: members see team catalog templates only', async () => {
  const { service } = fakeCatalog();
  const s = await startServer({ ...PROD_ENV }, { iamService: fakeIamService(), catalogService: service });
  try {
    await s.store.updateConfig({ teamCatalogDAs: [{ id: 'ibm-off-1-global--standard', name: 'deploy-arch-x', label: 'X — Standard', flavor: 'Standard', version: '8.15.1', importState: 'ready', upstream: { catalogId: PUBLIC_CATALOG_ID, offeringId: 'off-1-global', source: 'ibm' }, privateVersions: [{ flavor: 'standard', label: 'Standard', locator: 'team.gone' }] }] });
    const get = (q, role) => fetch(`${s.baseUrl}/api/catalog/architecture-preview?${q}`, { headers: { Cookie: s.cookieFor(`${role}@corp.example`, role) } });
    const team = await get('id=ibm-off-1-global--standard', 'user');
    assert.equal(team.status, 200);
    const body = await team.json();
    assert.deepEqual([body.architecture.version, body.estimate.total], ['8.15.1', 815]);
    assert.ok(body.style.palette, 'drawn in the team’s diagram style');
    assert.equal((await get('id=ibm-off-1-global', 'user')).status, 403);
    assert.equal((await get('id=ibm-off-1-global--standard&from=public', 'user')).status, 403);
    assert.equal((await (await get('id=ibm-off-1-global&flavor=quickstart&from=public', 'admin')).json()).estimate.total, 61);
  } finally {
    await s.close();
  }
});

test('agents: list_team_catalog has a short estimate only when asked, marked as one', async () => {
  const dir = await makeTempDir('tc-prev-');
  const config = loadConfig({ STORAGE_MODE: 'local', DATA_DIR: dir, DEMO_MODE: 'true' });
  const store = createStore(config);
  const mcp = createMcpHandler({ store, projectsService: createProjectsService(config), catalogService: createCatalogService(config), statusService: createStatusService(config, {}), config });
  await store.updateConfig({ teamCatalogDAs: [{ id: 'da-roks-quickstart', name: 'deploy-arch-ibm-slz-ocp', label: 'OpenShift', flavor: 'Quickstart', importState: 'ready' }, { id: 'da-cloud-logs', name: 'deploy-arch-ibm-cloud-logs', label: 'Logs', importState: 'ready' }] });
  const call = async (args) => {
    const r = await mcp.handlePayload({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_team_catalog', arguments: args } });
    return JSON.parse(r.result.content[0].text).privateOfferings;
  };
  assert.ok((await call({})).every((o) => !('costEstimate' in o)));
  const list = await call({ includeCostEstimates: true });
  const ocp = list.find((o) => o.name === 'deploy-arch-ibm-slz-ocp').costEstimate;
  assert.match(ocp.note, /publisher's estimate for one set of inputs, not a quote/);
  assert.deepEqual([ocp.fixedMonthlyTotal, ocp.plusUsage, ocp.currency], [775.1, true, 'USD']);
  assert.ok(JSON.stringify(ocp).length < 2000);
  assert.equal(list.find((o) => o.name === 'deploy-arch-ibm-cloud-logs').costEstimate, null);
});

test('preview: versions from the Community catalog count only when ready, whichever tab lists them', async () => {
  const draft = versionDoc('standard', 'v9.9.9', 999, 'c.draft', { state: { current: 'new' } });
  const ready = versionDoc('standard', 'v2.0.0', 200, 'c.ready');
  const offering = { id: 'c1', name: 'x', label: 'X', catalog_id: COMMUNITY_CATALOG_ID, tags: ['ibm_created'], product_kind: 'solution', kinds: [{ format_kind: 'terraform', versions: [draft, ready] }] };
  const fetchImpl = async (url) => {
    const v = [draft, ready].find((x) => String(url).endsWith(x.version_locator));
    return new Response(JSON.stringify(v ? { ...offering, kinds: [{ versions: [v] }] } : { resources: [offering], total_count: 1 }), { status: 200 });
  };
  const service = createCatalogService({ catalogApiUrl: 'https://cm.example', region: 'us-south' }, { fetchImpl });
  // IBM's own community templates show on the IBM Cloud catalog tab too, as ibm-….
  for (const id of ['ibm-c1', 'cr-c1']) assert.equal((await service.templatePreview({ id, flavor: 'standard' })).version, '2.0.0', id);
});

test('catalog tiles: each variation once, named by its newest version; "Cost: see estimate" only with a usable estimate', async () => {
  const named = (version, label, cost, locator) => ({ ...versionDoc('standard', version, cost, locator), flavor: { name: 'standard', label } });
  const offering = (id, versions) => ({ id, name: `n-${id}`, label: id, catalog_id: PUBLIC_CATALOG_ID, product_kind: 'solution', kinds: [{ format_kind: 'terraform', versions }] });
  const offerings = [
    offering('old-labels', [named('1.0.0', '[Experimental] Standard', 10, 'a.1'), named('3.0.0', 'Standard - Integrated setup', 30, 'a.3'), named('2.0.0', 'Standard', 20, 'a.2'), versionDoc('quickstart', '1.0.0', 5, 'a.q')]),
    offering('no-estimate', [versionDoc('standard', '1.0.0', 0, 'b.1')]),
    // The newest version has none, though an older one does.
    offering('lost-estimate', [versionDoc('standard', '1.0.0', 10, 'd.1'), versionDoc('standard', '2.0.0', 0, 'd.2')])
  ];
  const fetchImpl = async (url) => {
    const loc = decodeURIComponent(String(url)).match(/\/versions\/([\w.-]+)$/)?.[1];
    const hit = loc && offerings.flatMap((o) => o.kinds[0].versions).find((v) => v.version_locator === loc);
    return new Response(JSON.stringify(loc ? { kinds: [{ versions: [hit] }] } : { resources: offerings, total_count: offerings.length }), { status: 200 });
  };
  const service = createCatalogService({ catalogApiUrl: 'https://cm.example', region: 'us-south' }, { fetchImpl });
  const by = Object.fromEntries((await service.searchPublicDAs({})).architectures.map((a) => [a.label, a]));
  assert.deepEqual(by['old-labels'].variationInfo.map((v) => [v.name, v.label]), [['standard', 'Standard - Integrated setup'], ['quickstart', 'Quickstart']]);
  assert.deepEqual(by['old-labels'].variations, ['Standard - Integrated setup', 'Quickstart']);
  assert.deepEqual(Object.values(by).map((a) => [a.label, a.cost.label]).sort(), [['lost-estimate', ''], ['no-estimate', ''], ['old-labels', 'Cost: see estimate']]);
});

/* ---------- the panel (the browser smoke drives the same three cases in the real page) ---------- */

const twoVariations = { id: 't1', label: 'T', flavor: 'Quickstart', version: '1.0.0', privateVersions: [{ flavor: 'standard', label: 'Standard', locator: 't.s1' }, { flavor: 'quickstart', label: 'Quickstart', locator: 't.q1' }] };

test('the start form previews the variation it submits, whatever the tile was showing', () => {
  const tile = previewTarget(twoVariations);
  const form = previewTarget(twoVariations, { form: true });
  assert.notEqual(tile.key, form.key, 'what was picked on the tile is not carried over');
  assert.deepEqual([form.flavor, form.label, form.variations, form.others], ['quickstart', 'Quickstart', [], ['Standard']]);
  assert.deepEqual([tile.flavor, tile.variations.length, tile.starts], ['quickstart', 2, 'Quickstart']);
  // No match: the server starts the first one, so that's the one shown.
  assert.equal(previewTarget({ ...twoVariations, flavor: 'Gone' }, { form: true }).flavor, 'standard');
  assert.deepEqual(previewTarget({ id: 'x', flavor: 'Standard' }, { form: true }), { key: 'form|x|Standard', flavor: 'Standard', label: 'Standard', variations: [], starts: '', others: [] });
});

test('an updated template is asked for again: the answer is kept per version and locator', async () => {
  installDom();
  const { el } = await import('../public/components.js');
  const asked = [];
  const deps = { el, ui: {}, createExternalLink: () => el('a'), api: async (url) => { asked.push(url); return { architecture: { version: String(asked.length), flavor: 'Quickstart', diagrams: [] }, estimate: null }; } };
  const cache = new Map();
  const draw = async (item) => {
    templatePreview(deps, { item, view: { flavor: 'quickstart' }, cache, stack: () => {} });
    await new Promise((r) => setTimeout(r, 0));
  };
  await draw(twoVariations);
  await draw({ ...twoVariations });
  assert.equal(asked.length, 1, 'the same version is cached');
  await draw({ ...twoVariations, version: '2.0.0' });
  assert.equal(asked.length, 2, 'a new version asks again');
  await draw({ ...twoVariations, version: '2.0.0', privateVersions: [{ flavor: 'quickstart', label: 'Quickstart', locator: 't.q2' }] });
  assert.equal(asked.length, 3, 'so does a new copy of the same version');
  assert.equal(new Set([previewKey(twoVariations, { flavor: 'a' }), previewKey(twoVariations, { flavor: 'b' }), previewKey(twoVariations, { flavor: 'a', fromPublic: true })]).size, 3);
});

test('nothing typed on a covered or open start form is dropped without asking (the browser smoke drives both)', async () => {
  const app = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const open = app.slice(app.indexOf('\nfunction openDrawer('), app.indexOf('\n/** A value as compared with its default'));
  // Asked before the covered panel is let go.
  assert.ok(open.indexOf('keptPanel?.dirty.section') > 0 && open.indexOf('ui.unsavedPrompt(') < open.indexOf('keptPanel = null'));
  // Lists that finish loading, and a template's update, leave an open form in place.
  assert.match(app, /const redrawList = \(\) => \{ if \(!\(selectedOffering && showTemplateUpdate\)\) renderTab\(\); \};/);
  const follow = app.slice(app.indexOf('function followTemplate()'), app.indexOf('const importKey = ()'));
  assert.match(follow, /previewKey\(fresh\) === previewKey\(selectedOffering\)/);
  assert.doesNotMatch(follow, /renderTab\(/);
});
