import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { createMcpHandler } from '../src/mcp.js';
import { catalogJsonFromState } from '../src/repo/export.js';
import { CATALOG_SCHEMA, validate } from '../src/repo/schemas.js';
import { COMMUNITY_CATALOG_ID, catalogSource, createCatalogService } from '../src/services/ibmCatalog.js';
import { createProjectsService } from '../src/services/ibmProjects.js';
import { createStatusService } from '../src/services/ibmStatus.js';
import { createStore } from '../src/store.js';
import { PROD_ENV, fakeIamService, jsonResponse, startServer } from './helpers.js';

const cfg = loadConfig({ STORAGE_MODE: 'local', DATA_DIR: '/tmp/unused', DEMO_MODE: 'false' });

/** A community registry offering in Catalog Management's digest shape. */
function offering(i, extra = {}) {
  return {
    id: `off-${i}-global`,
    name: `community-da-${i}`,
    label: `Community DA ${i}`,
    short_description: i === 0 ? 'Builds a VPC for testing' : 'Sample community architecture',
    product_kind: 'solution',
    tags: i === 0 ? ['lite', 'solution'] : ['solution'],
    keywords: ['terraform'],
    provider_info: { id: 'IBM', name: 'IBM' },
    kinds: [{ versions: [
      { version: '1.0.0', flavor: { name: 'quickstart', label: 'Quickstart' }, version_locator: `${COMMUNITY_CATALOG_ID}.ver-${i}-a` },
      { version: '1.0.0', flavor: { name: 'full', label: 'Fully configurable' }, version_locator: `${COMMUNITY_CATALOG_ID}.ver-${i}-b` }
    ] }],
    ...extra
  };
}

/** A fake Catalog Management: the community registry's offerings (paged) and the public version lookup. */
function fakeCommunityRegistry({ total = 25, fail = false } = {}) {
  const calls = [];
  const all = Array.from({ length: total }, (_, i) => offering(i));
  all.push(offering(98, { hidden: true }), offering(99, { tags: ['ibm_deprecated'] }));
  const fetchImpl = async (raw, init = {}) => {
    const url = new URL(raw);
    calls.push({ url, init });
    assert.equal(url.origin, 'https://cm.globalcatalog.cloud.ibm.com');
    assert.equal(init.headers?.Authorization, undefined, 'the community registry is public: no token is sent');
    if (fail) return new Response('{"message":"down"}', { status: 503, headers: { 'x-global-transaction-id': 'txn-community-1' } });
    if (url.pathname === `/api/v1-beta/catalogs/${COMMUNITY_CATALOG_ID}/offerings`) {
      assert.equal(url.searchParams.get('digest'), 'true');
      const offset = Number(url.searchParams.get('offset'));
      const limit = Number(url.searchParams.get('limit'));
      return jsonResponse({ total_count: all.length, resources: all.slice(offset, offset + Math.min(limit, 10)) });
    }
    if (url.pathname.startsWith('/api/v1-beta/versions/')) {
      return jsonResponse({
        name: 'community-da-0',
        kinds: [{ versions: [{ version: '1.0.0', flavor: { label: 'Quickstart' }, solution_info: { architecture_diagrams: [{ diagram: { url: 'https://example.com/d.svg', caption: 'Diagram' } }] } }] }]
      });
    }
    return new Response('not found', { status: 404 });
  };
  return { fetchImpl, calls };
}

test('the community registry lists its deployable architectures, filtered, paged and cached', async () => {
  const reg = fakeCommunityRegistry({ total: 25 });
  const svc = createCatalogService(cfg, { fetchImpl: reg.fetchImpl });
  const first = await svc.searchCommunityDAs({ limit: 20, consoleConfig: { teamCatalogDAs: [{ id: 'cr-off-3-global', name: 'community-da-3' }] } });
  assert.equal(first.total, 25, 'hidden and deprecated offerings are left out');
  assert.equal(first.architectures.length, 20);
  assert.equal(first.nextOffset, 20);
  const da0 = first.architectures.find((a) => a.name === 'community-da-0');
  assert.equal(da0.source, 'community');
  assert.equal(da0.catalogId, COMMUNITY_CATALOG_ID);
  assert.equal(da0.id, 'cr-off-0-global');
  assert.deepEqual(da0.variations, ['Quickstart', 'Fully configurable']);
  assert.equal(da0.cost.free, true, 'a lite tag is evidence of a free plan');
  assert.equal(da0.oneClick, false, 'no configuration in the digest, so no One click claim');
  assert.match(da0.consoleUrl, new RegExp(`^https://cloud\\.ibm\\.com/catalog/${COMMUNITY_CATALOG_ID}/architecture/community-da-0-off-0-global$`));
  assert.equal(first.architectures.find((a) => a.name === 'community-da-3').inTeamCatalog, true);

  const calls = reg.calls.length;
  const vpc = await svc.searchCommunityDAs({ q: 'VPC' });
  assert.deepEqual(vpc.architectures.map((a) => a.name), ['community-da-0']);
  assert.equal((await svc.searchCommunityDAs({ offset: 20 })).nextOffset, null);
  assert.equal(reg.calls.length, calls, 'the list is cached');

  const preview = await svc.previewArchitecture('cr-off-0-global');
  assert.equal(preview.diagrams[0].url, 'https://example.com/d.svg', 'diagrams come from the public version lookup');
});

test('a community registry outage is an upstream error, and the last good list keeps serving', async () => {
  const down = createCatalogService(cfg, { fetchImpl: fakeCommunityRegistry({ fail: true }).fetchImpl });
  await assert.rejects(down.searchCommunityDAs({}), (err) => {
    assert.equal(err.statusCode || err.status, 502);
    assert.match(err.message, /community registry/);
    assert.equal(err.upstream.status, 503);
    assert.equal(err.upstream.transactionId, 'txn-community-1');
    return true;
  });
  const ok = fakeCommunityRegistry({ total: 2 });
  const broken = fakeCommunityRegistry({ fail: true });
  let failing = false;
  let clock = Date.now();
  const realNow = Date.now;
  Date.now = () => clock;
  try {
    const svc = createCatalogService(cfg, { fetchImpl: (...a) => (failing ? broken : ok).fetchImpl(...a) });
    assert.equal((await svc.searchCommunityDAs({})).total, 2);
    failing = true;
    clock += 16 * 60 * 1000;
    const stale = await svc.searchCommunityDAs({});
    assert.equal(stale.total, 2);
    assert.equal(stale.stale, true);
  } finally {
    Date.now = realNow;
  }
});

test('Admins browse and add from Community; members are refused; the source tag survives', async () => {
  const reg = fakeCommunityRegistry({ total: 3 });
  const env = { ...PROD_ENV };
  const srvCfg = loadConfig({ STORAGE_MODE: 'local', DATA_DIR: '/tmp/unused', ...env });
  const srv = await startServer(env, { iamService: fakeIamService(), catalogService: createCatalogService(srvCfg, { fetchImpl: reg.fetchImpl }) });
  try {
    const admin = srv.cookieFor('admin@corp.example', 'admin');
    const member = srv.cookieFor('user@corp.example', 'user');
    const memberRes = await fetch(`${srv.baseUrl}/api/catalog/community-das`, { headers: { Cookie: member } });
    assert.equal(memberRes.status, 403);
    assert.match((await memberRes.json()).error, /Only Admins browse the community registry/);

    const page = await (await fetch(`${srv.baseUrl}/api/catalog/community-das?q=vpc`, { headers: { Cookie: admin } })).json();
    assert.equal(page.architectures.length, 1);
    const item = page.architectures[0];

    const { cost, keywords, versionLocator, ...payload } = item;
    const add = await fetch(`${srv.baseUrl}/api/catalog/team-das`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin },
      body: JSON.stringify(payload)
    });
    assert.equal(add.status, 201);
    assert.equal((await add.json()).item.source, 'community');

    const memberAdd = await fetch(`${srv.baseUrl}/api/catalog/team-das`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: member },
      body: JSON.stringify(payload)
    });
    assert.equal(memberAdd.status, 403);

    const cat = await (await fetch(`${srv.baseUrl}/api/catalog`, { headers: { Cookie: member } })).json();
    const saved = cat.privateOfferings.find((o) => o.name === 'community-da-0');
    assert.equal(saved.source, 'community');
    assert.equal(saved.flavor, 'Quickstart');
    assert.equal((await srv.store.getConfig()).teamCatalogDAs[0].source, 'community', 'the store keeps the source');

    const after = await (await fetch(`${srv.baseUrl}/api/catalog/community-das?q=vpc`, { headers: { Cookie: admin } })).json();
    assert.equal(after.architectures[0].inTeamCatalog, true);

    // Projects still start only from team catalog items: a community item not in the team catalog is refused.
    const proj = await fetch(`${srv.baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin },
      body: JSON.stringify({ name: 'from-community', region: 'us-south', catalogId: COMMUNITY_CATALOG_ID, offeringId: 'cr-off-1-global', offeringName: 'Community DA 1' })
    });
    assert.equal(proj.status, 400);
    assert.match((await proj.json()).error, /only be started from the team catalog/);
  } finally {
    await srv.close();
  }
});

test('the repo catalog.json keeps source: community, and the schema accepts only ibm or community', () => {
  const json = catalogJsonFromState({}, [
    { id: 'cr-off-0-global', name: 'community-da-0', label: 'Community DA 0', source: 'community' },
    { id: 'da-vpc', name: 'deploy-arch-ibm-slz-vpc' }
  ]);
  assert.equal(json.ibmArchitectures[0].source, 'community');
  assert.equal(json.ibmArchitectures[1].source, undefined);
  assert.deepEqual(validate(CATALOG_SCHEMA, json), []);
  const bad = { ...json, ibmArchitectures: [{ id: 'x', name: 'x', source: 'elsewhere' }] };
  assert.ok(validate(CATALOG_SCHEMA, bad).length > 0);
});

test('catalogSource and MCP list_team_catalog report ibm, community or custom', async () => {
  assert.equal(catalogSource({ source: 'community' }), 'community');
  assert.equal(catalogSource({ id: 'a' }, [{ id: 'A' }]), 'ibm');
  assert.equal(catalogSource({ id: 'own' }, []), 'custom');

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tc-comm-mcp-'));
  try {
    const config = loadConfig({ STORAGE_MODE: 'local', DATA_DIR: dir, DEMO_MODE: 'true' });
    const store = createStore(config);
    await store.updateConfig({
      teamCatalogDAs: [
        { id: 'cr-off-0-global', name: 'community-da-0', label: 'Community DA 0', source: 'community', catalogId: COMMUNITY_CATALOG_ID },
        { id: 'da-vpc-landing-zone', name: 'deploy-arch-ibm-slz-vpc', label: 'VPC Landing Zone' }
      ]
    });
    const projectsService = createProjectsService(config);
    const catalogService = createCatalogService(config);
    const statusService = createStatusService(config, { projectsService });
    const mcp = createMcpHandler({ store, projectsService, catalogService, statusService, config });
    const list = await mcp.handlePayload({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    assert.match(list.result.tools.find((t) => t.name === 'list_team_catalog').description, /source \(ibm: .*community: .*custom: /);
    const resp = await mcp.handlePayload({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'list_team_catalog', arguments: {} } });
    const data = JSON.parse(resp.result.content[0].text);
    const bySource = Object.fromEntries(data.privateOfferings.map((o) => [o.name, o.source]));
    assert.equal(bySource['community-da-0'], 'community');
    assert.equal(bySource['deploy-arch-ibm-slz-vpc'], 'ibm');
    assert.ok(data.curatedOfferings.every((o) => o.source === 'ibm'));
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('demo mode shows a few real community registry offerings without calling IBM Cloud', async () => {
  const demo = createCatalogService(loadConfig({ STORAGE_MODE: 'local', DATA_DIR: '/tmp/unused', DEMO_MODE: 'true' }), {
    fetchImpl: async () => assert.fail('no IBM Cloud calls in demo mode')
  });
  const page = await demo.searchCommunityDAs({});
  assert.ok(page.total >= 3);
  assert.ok(page.architectures.every((a) => a.source === 'community'));
});

test('Start a project: Admins get Team catalog | IBM Cloud catalog | Community; members only Team catalog (no tab row); import sits in the Team catalog tab', async () => {
  const appJs = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const start = appJs.indexOf('function openNewProjectDrawer(');
  const drawer = appJs.slice(start, appJs.indexOf('\n/* 4. TeamDrawer', start));
  assert.match(drawer, /isAdmin\(\) \? \['team', 'ibm', 'community'\] : \['team'\]/);
  assert.match(drawer, /\{ key: 'team', label: 'Team catalog' \},\s*isAdmin\(\) \? \{ key: 'ibm', label: 'IBM Cloud catalog' \} : null,\s*isAdmin\(\) \? \{ key: 'community', label: 'Community' \} : null\s*\]/);
  assert.doesNotMatch(drawer, /key: 'import'/, 'Import existing is no longer a tab');
  assert.match(drawer, /let importOpen = initialTab === 'import';/, "the 'import' deep link still opens the import view");
  assert.match(drawer, /tabs\.element\.hidden = Boolean\(selectedOffering\) \|\| importOpen \|\| !isAdmin\(\);/, 'members (one tab) get no tab row');
  assert.match(drawer, /title: 'Import an existing project'[\s\S]{0,900}onClick: openImport/, 'everyone gets the import accordion in the Team catalog tab');
  assert.match(drawer, /isAdmin\(\) && manageUrl\s*\? ui\.collapsibleSection\(\{\s*title: 'Manage templates in IBM Cloud'/, 'Admins also get Catalog Management, explained');
  assert.match(drawer, /text: 'Back to team catalog'/);
  assert.match(drawer, /\/api\/catalog\/community-das\?q=\$\{encodeURIComponent\(q\)\}&offset=/);
  assert.match(drawer, /setTimeout\(\(\) => loadCommunity\(\), 300\)/);
  assert.match(drawer, /tag\('Community', /, 'Community tag on tiles');
  assert.match(drawer, /ui\.errorState\(/, 'an outage shows the shared error state with Retry');
  assert.match(drawer, /emptyView\('catalogNoMatch'/);
  assert.match(drawer, /communityDAs = communityDAs\.map\(mark\)/, 'Add to team catalog marks the community tile');
});

test('an empty community registry counts as a failure, and the list sorts free first', async () => {
  const empty = createCatalogService(cfg, { fetchImpl: fakeCommunityRegistry({ total: 0 }).fetchImpl });
  await assert.rejects(() => empty.searchCommunityDAs({}), /community registry/);
  const freeAt = 3;
  const fetchImpl = async (raw, init) => {
    const res = await fakeCommunityRegistry({ total: 5 }).fetchImpl(raw, init);
    if (!new URL(raw).pathname.endsWith('/offerings')) return res;
    const data = await res.json();
    data.resources = data.resources.map((o, i) => (i === freeAt ? { ...o, tags: [...(o.tags || []), 'free'] } : o));
    return jsonResponse(data);
  };
  const page = await createCatalogService(cfg, { fetchImpl }).searchCommunityDAs({});
  // Item 0 is lite and item 3 free: both lead, in alphabetical order, then the paid ones.
  assert.deepEqual(page.architectures.map((a) => a.name), ['community-da-0', 'community-da-3', 'community-da-1', 'community-da-2', 'community-da-4']);
});
