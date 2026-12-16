import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { createCatalogImporter, inputsDiff } from '../src/catalogImport.js';
import { catalogJsonFromState } from '../src/repo/export.js';
import { reconcileTeamCatalogDAs } from '../src/repo/sync.js';
import { CATALOG_SCHEMA, validate } from '../src/repo/schemas.js';
import { bestForLine, COMMUNITY_CATALOG_ID, compareVersions, createCatalogService, inputsToSend, PUBLIC_CATALOG_ID, teamDefaultsToSend, withTeamSettings } from '../src/services/ibmCatalog.js';
import { createStore } from '../src/store.js';
import { fakeGithub, fakeIamService, loadRepoFixture, PROD_ENV, repoEnv, startServer } from './helpers.js';

const TEAM = 'team-cat-1';
const CM = 'https://cm.globalcatalog.cloud.ibm.com/api/v1-beta';
const fakeIam = { isConfigured: () => true, getAccessToken: async () => 'tok' };

const config = (v, flavor, extra = {}) => ({
  version: v,
  flavor: { name: flavor, label: flavor === 'quickstart' ? 'QuickStart' : 'Fully configurable' },
  tgz_url: `https://github.com/acme/vpc-da/archive/refs/tags/v${v}.tar.gz`,
  working_directory: `solutions/${flavor}`,
  version_locator: `${PUBLIC_CATALOG_ID}.pub-${v}-${flavor}`,
  configuration: [
    { key: 'prefix', type: 'string', default_value: 'dev', required: true },
    { key: 'region', type: 'string', default_value: 'us-south' },
    { key: 'ibmcloud_api_key', type: 'password', required: true },
    ...(extra.more || [])
  ],
  ...(extra.version || {})
});

/** A fake Catalog Management: one public offering and the team's private catalog (import, get, list, update). */
function fakeCatalogManagement({ routes = null } = {}) {
  const upstream = { id: 'off-1', name: 'vpc-da', label: 'VPC DA', catalog_id: PUBLIC_CATALOG_ID, product_kind: 'solution', kinds: [{ format_kind: 'terraform', versions: [config('1.0.0', 'quickstart'), config('1.0.0', 'full')] }] };
  const team = new Map();
  const calls = [];
  let failImports = 0;
  let failPut = false;
  let failPublish = false;
  let n = 0;
  const addVersion = (off, url, body) => {
    const v = url.searchParams.get('targetVersion');
    if (!off.kinds?.length) off.kinds = [{ versions: [] }];
    off.kinds[0].versions.push({
      version: v,
      flavor: body.flavor,
      version_locator: `${TEAM}.ver-${++n}`,
      state: { current: 'new' },
      configuration: structuredClone(upstream.kinds[0].versions.find((x) => x.version === v)?.configuration || [])
    });
  };
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const fetchImpl = async (raw, init = {}) => {
    const url = new URL(raw);
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method, path: url.pathname, url, body, auth: init.headers?.Authorization });
    const p = url.pathname.replace('/api/v1-beta', '');
    const routed = routes ? await routes(method, p, url) : null;
    if (routed) return json(routed.body, routed.status || 200);
    if (method === 'GET' && p === `/catalogs/${PUBLIC_CATALOG_ID}/offerings/off-1`) return json(upstream);
    if (method === 'GET' && p === `/catalogs/${TEAM}/offerings`) return json({ resources: [...team.values()].map((o) => ({ id: o.id, name: o.name })) });
    let m = p.match(new RegExp(`^/catalogs/${TEAM}/offerings/([^/]+)$`));
    if (m && method === 'GET') return team.has(m[1]) ? json(structuredClone(team.get(m[1]))) : json({}, 404);
    if (m && method === 'PUT') {
      if (failPut) return json({ message: 'nope' }, 500);
      team.set(m[1], { ...body, _rev: `${Number(body._rev || 0) + 1}` });
      return json(team.get(m[1]));
    }
    if (m && method === 'DELETE') {
      team.delete(m[1]);
      return json({});
    }
    if (method === 'POST' && p === `/catalogs/${TEAM}/import/offerings`) {
      if (failImports > 0) {
        failImports -= 1;
        return json({ message: 'down' }, 503);
      }
      const off = { id: `priv-${team.size + 1}`, name: body.name, label: body.label, _rev: '1', kinds: [{ versions: [] }] };
      addVersion(off, url, body);
      team.set(off.id, off);
      return json(off, 201);
    }
    m = p.match(/^\/versions\/([^/]+)(\/prerelease-publish)?$/);
    if (m) {
      const loc = decodeURIComponent(m[1]);
      const off = [...team.values()].find((o) => o.kinds[0].versions.some((v) => v.version_locator === loc));
      if (!off) return json({}, 404);
      if (!m[2]) return json(structuredClone(off));
      if (method !== 'POST') return json({}, 405);
      if (failPublish) return json({ message: 'No permissions' }, 403);
      off.kinds[0].versions.find((v) => v.version_locator === loc).state.current = 'prerelease';
      return new Response(null, { status: 202 });
    }
    m = p.match(new RegExp(`^/catalogs/${TEAM}/offerings/([^/]+)/version$`));
    if (m && method === 'POST') {
      addVersion(team.get(m[1]), url, body);
      return json(team.get(m[1]), 201);
    }
    return json({ message: `unexpected ${method} ${p}` }, 404);
  };
  return {
    fetchImpl,
    calls,
    upstream,
    team,
    imports: () => calls.filter((c) => c.method === 'POST' && !/prerelease-publish$/.test(c.path)),
    published: () => calls.filter((c) => /prerelease-publish$/.test(c.path)),
    failPublish: (on) => { failPublish = on; },
    failNextImports: (k) => { failImports = k; },
    failPut: (on) => { failPut = on; }
  };
}

async function setup({ demo = false, routes = null } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tc-import-'));
  const cfg = loadConfig({ STORAGE_MODE: 'local', DATA_DIR: dir, DEMO_MODE: demo ? 'true' : 'false', TEAM_CATALOG_ID: TEAM, SESSION_SECRET: 'x'.repeat(40) });
  const cm = fakeCatalogManagement({ routes });
  const store = createStore(cfg);
  await store.ensureInitialized();
  const catalogService = createCatalogService(cfg, { iamClient: fakeIam, fetchImpl: cm.fetchImpl });
  const importer = createCatalogImporter({ config: cfg, store, catalogService, sleep: async () => {} });
  const run = async () => {
    importer.start();
    await importer.idle();
    importer.stop();
  };
  const add = async (extra = {}) => {
    const c = await store.getConfig();
    const r = await catalogService.addDaToTeamCatalog({ da: { id: 'ibm-off-1', name: 'vpc-da', label: 'VPC DA', catalogId: PUBLIC_CATALOG_ID, consoleUrl: 'https://cloud.ibm.com/catalog/architecture/vpc-da-off-1', ...extra }, consoleConfig: c, actorEmail: 'admin@corp.example' });
    await store.updateConfig({ teamCatalogDAs: [...(c.teamCatalogDAs || []), r.item] });
    return r.item;
  };
  const entry = async () => (await store.getConfig()).teamCatalogDAs[0];
  return { cfg, cm, store, catalogService, importer, run, add, entry, cleanup: () => fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }) };
}

test('adding an architecture imports every flavor of its latest version into the team catalog in the background', async () => {
  const t = await setup();
  try {
    const item = await t.add();
    assert.equal(item.importState, 'importing', 'the entry appears at once, importing');
    assert.equal(item.privateOfferingId, '', 'no empty shell is created any more');
    assert.deepEqual(item.upstream, { catalogId: PUBLIC_CATALOG_ID, offeringId: 'off-1', source: 'ibm', label: 'VPC DA', url: 'https://cloud.ibm.com/catalog/architecture/vpc-da-off-1' });
    await t.run();
    const e = await t.entry();
    assert.equal(e.importState, 'ready');
    assert.equal(e.version, '1.0.0');
    assert.equal(e.privateOfferingId, 'priv-1');
    assert.deepEqual(e.privateVersions.map((v) => [v.flavor, v.locator]), [['quickstart', `${TEAM}.ver-1`], ['full', `${TEAM}.ver-2`]]);
    const [first, second] = t.cm.imports();
    assert.equal(first.path, `/api/v1-beta/catalogs/${TEAM}/import/offerings`);
    assert.equal(first.url.searchParams.get('zipurl'), 'https://github.com/acme/vpc-da/archive/refs/tags/v1.0.0.tar.gz', 'the same source package as the public version');
    assert.equal(first.url.searchParams.get('targetVersion'), '1.0.0');
    assert.equal(first.url.searchParams.get('includeConfig'), 'true');
    assert.deepEqual(first.body.flavor, { name: 'quickstart', label: 'QuickStart' });
    assert.equal(first.body.working_directory, 'solutions/quickstart');
    assert.equal(first.body.product_kind, 'solution');
    assert.equal(second.path, `/api/v1-beta/catalogs/${TEAM}/offerings/priv-1/version`);
    assert.equal(second.body.flavor.name, 'full');
    assert.equal(first.auth, 'Bearer tok');
    assert.deepEqual(e.variables.map((v) => v.key), ['prefix', 'region', 'ibmcloud_api_key'], 'inputs come from the imported configuration');

    const catalog = await t.catalogService.getTeamCatalog(await t.store.getConfig());
    const shown = catalog.privateOfferings.find((o) => o.id === 'ibm-off-1');
    assert.deepEqual(shown.sourceInfo, { kind: 'ibm', offering: 'VPC DA', version: '1.0.0', url: 'https://cloud.ibm.com/catalog/architecture/vpc-da-off-1' });
  } finally {
    await t.cleanup();
  }
});

test('a failed import keeps the entry with a clear message; Retry finishes it without importing twice', async () => {
  const t = await setup();
  try {
    await t.add();
    t.cm.failNextImports(1);
    await t.run();
    let e = await t.entry();
    assert.equal(e.importState, 'failed');
    assert.match(e.importError, /didn't answer in time/);
    assert.equal(e.label, 'VPC DA', 'nothing is lost');
    await t.importer.retry(e.id);
    await t.run();
    e = await t.entry();
    assert.equal(e.importState, 'ready');
    assert.equal(e.importError, undefined);
    assert.equal(t.cm.team.size, 1);
    assert.equal(t.cm.team.get('priv-1').kinds[0].versions.length, 2);
  } finally {
    await t.cleanup();
  }
});

test('an import interrupted by a restart resumes and only imports what is missing', async () => {
  const t = await setup();
  try {
    await t.add();
    // The first flavor made it in before the restart (the offering exists, found by name).
    t.cm.team.set('priv-9', { id: 'priv-9', name: 'vpc-da', _rev: '1', kinds: [{ versions: [{ version: '1.0.0', flavor: { name: 'quickstart' }, version_locator: `${TEAM}.ver-q` }] }] });
    const restarted = createCatalogImporter({ config: t.cfg, store: t.store, catalogService: t.catalogService, sleep: async () => {} });
    restarted.start();
    await restarted.idle();
    restarted.stop();
    const e = await t.entry();
    assert.equal(e.importState, 'ready');
    assert.equal(e.privateOfferingId, 'priv-9');
    assert.deepEqual(t.cm.imports().map((c) => [c.path.endsWith('/version'), c.body.flavor.name]), [[true, 'full']]);
  } finally {
    await t.cleanup();
  }
});

test('team settings sync into the private version configuration, and taking them off restores IBM Cloud values', async () => {
  const t = await setup();
  try {
    await t.add();
    await t.run();
    const save = async (team) => {
      const c = await t.store.getConfig();
      await t.store.updateConfig({ teamCatalogDAs: c.teamCatalogDAs.map((d) => ({ ...d, team })) });
      await t.importer.settingsChanged('ibm-off-1');
      await t.run();
    };
    await save({ defaults: { prefix: 'acme' }, hidden: ['region'], locked: ['prefix'], note: 'Use for sandboxes' });
    let e = await t.entry();
    assert.equal(e.sync.state, 'synced');
    const puts = t.cm.calls.filter((c) => c.method === 'PUT');
    assert.equal(puts.length, 1);
    assert.equal(puts[0].path, `/api/v1-beta/catalogs/${TEAM}/offerings/priv-1`);
    const cfgOf = (off) => Object.fromEntries(off.kinds[0].versions[0].configuration.map((c) => [c.key, c]));
    assert.equal(cfgOf(puts[0].body).prefix.default_value, 'acme');
    assert.equal(cfgOf(puts[0].body).region.hidden, true);
    assert.equal(puts[0].body._rev, '1', 'the whole offering goes back with its revision');

    // Members see the team's view; locked inputs can't be changed and the team default is sent with deploys.
    const item = withTeamSettings(e);
    const prefix = item.variables.find((v) => v.key === 'prefix');
    assert.equal(prefix.default, 'acme');
    assert.equal(prefix.catalogDefault, 'dev');
    assert.equal(prefix.readOnly, true);
    assert.equal(item.variables.find((v) => v.key === 'region').hidden, true);
    assert.equal(item.teamNote, 'Use for sandboxes');
    assert.throws(() => inputsToSend(item.variables, { prefix: 'other' }), /can't be changed/);
    assert.deepEqual(teamDefaultsToSend(item), { prefix: 'acme' });

    await save({ defaults: {}, hidden: [], locked: [] });
    e = await t.entry();
    const off = t.cm.team.get('priv-1');
    assert.equal(cfgOf(off).prefix.default_value, 'dev', 'the original default is back');
    assert.equal(cfgOf(off).region.hidden, false);
    assert.equal(e.sync.state, 'synced');
  } finally {
    await t.cleanup();
  }
});

test('a settings sync IBM Cloud refuses is kept in Workplane and marked to retry', async () => {
  const t = await setup();
  try {
    await t.add();
    await t.run();
    t.cm.failPut(true);
    const c = await t.store.getConfig();
    await t.store.updateConfig({ teamCatalogDAs: c.teamCatalogDAs.map((d) => ({ ...d, team: { defaults: { region: 'eu-de' }, hidden: [], locked: [] } })) });
    await t.importer.settingsChanged('ibm-off-1');
    await t.run();
    const e = await t.entry();
    assert.equal(e.sync.state, 'failed');
    assert.match(e.sync.error, /Saved in Workplane/);
    assert.deepEqual(e.team.defaults, { region: 'eu-de' });
    assert.deepEqual(teamDefaultsToSend(withTeamSettings(e)), { region: 'eu-de' }, 'deploys still get the team default');
  } finally {
    await t.cleanup();
  }
});

test('a newer public version shows as an update; nothing changes until an Admin pulls it in, keeping the settings', async () => {
  const t = await setup();
  try {
    await t.add();
    await t.run();
    let e = await t.entry();
    const c = await t.store.getConfig();
    await t.store.updateConfig({ teamCatalogDAs: c.teamCatalogDAs.map((d) => ({ ...d, team: { defaults: { prefix: 'acme' }, hidden: [], locked: [] }, sync: { state: 'synced' } })) });
    t.cm.upstream.kinds[0].versions.push(
      config('1.1.0', 'quickstart', { more: [{ key: 'zones', type: 'number', default_value: 3, required: true }], version: { change_notices: { new: [{ title: 'Zones input', description: 'Pick how many zones.' }] } } }),
      config('1.1.0', 'full')
    );
    await t.importer.checkUpdates({ force: true });
    e = await t.entry();
    assert.equal(e.updateAvailable.version, '1.1.0');
    assert.equal(e.version, '1.0.0', 'the team stays on its version');

    const review = await t.importer.reviewUpdate(e.id);
    assert.deepEqual(review.notes, [{ kind: 'new', title: 'Zones input', description: 'Pick how many zones.' }]);
    assert.deepEqual(review.inputs.added, [{ key: 'zones', label: 'zones', required: false }]);
    assert.deepEqual(review.settingsKept, ['prefix']);

    // Stay pinned: the notice goes until something newer than 1.1.0 appears.
    await t.importer.keepVersion(e.id);
    await t.importer.checkUpdates({ force: true });
    e = await t.entry();
    assert.equal(e.updateAvailable, undefined);
    assert.equal(e.updateDismissed, '1.1.0');

    await t.importer.startUpdate(e.id, '1.1.0');
    await t.run();
    e = await t.entry();
    assert.equal(e.version, '1.1.0');
    assert.equal(e.updating, undefined);
    assert.deepEqual(e.team.defaults, { prefix: 'acme' }, 'team settings are kept');
    assert.equal(e.sync.state, 'synced', 'and synced onto the new version');
    assert.equal(e.privateVersions.length, 2);
    const v11 = t.cm.team.get('priv-1').kinds[0].versions.filter((v) => v.version === '1.1.0');
    assert.equal(v11.find((v) => v.flavor.name === 'quickstart').configuration.find((x) => x.key === 'prefix').default_value, 'acme');
  } finally {
    await t.cleanup();
  }
});

test('a failed update leaves the current version deployable with the reason', async () => {
  const t = await setup();
  try {
    await t.add();
    await t.run();
    await t.importer.startUpdate('ibm-off-1', '9.9.9');
    await t.run();
    const e = await t.entry();
    assert.equal(e.importState, 'ready');
    assert.equal(e.version, '1.0.0');
    assert.match(e.updating.error, /isn't in the IBM Cloud catalog/);
  } finally {
    await t.cleanup();
  }
});

test('demo mode imports without IBM Cloud calls', async () => {
  const t = await setup({ demo: true });
  try {
    await t.add();
    await t.run();
    const e = await t.entry();
    assert.equal(e.importState, 'ready');
    assert.equal(t.cm.calls.length, 0);
  } finally {
    await t.cleanup();
  }
});

test('helpers: version order, inputs diff, repo export and schema', () => {
  assert.ok(compareVersions('1.10.0', '1.9.9') > 0);
  assert.ok(compareVersions('v2.0.0', '2.0.0-rc.1') > 0);
  assert.equal(compareVersions('v1.2.3', '1.2.3'), 0);
  const diff = inputsDiff([{ key: 'a', default_value: 1 }, { key: 'b' }], [{ key: 'a', default_value: 2 }, { key: 'c', required: true }]);
  assert.deepEqual(diff.removed.map((x) => x.key), ['b']);
  assert.deepEqual(diff.added, [{ key: 'c', label: 'c', required: true }]);
  assert.deepEqual(diff.changed, [{ key: 'a', label: 'a', from: 1, to: 2 }]);
  const json = catalogJsonFromState({}, [{ id: 'ibm-off-1', name: 'vpc-da', label: 'VPC DA', version: '1.0.0', upstream: { catalogId: PUBLIC_CATALOG_ID, offeringId: 'off-1' }, team: { defaults: { prefix: 'acme' }, hidden: [], locked: ['prefix'], note: 'Ask ops@corp.example first' } }]);
  assert.deepEqual(json.ibmArchitectures[0], { id: 'ibm-off-1', name: 'vpc-da', label: 'VPC DA', catalogId: PUBLIC_CATALOG_ID, offeringId: 'off-1', version: '1.0.0', team: { defaults: { prefix: 'acme' }, hidden: [], locked: ['prefix'], note: 'Ask [email removed] first' } });
  assert.deepEqual(validate(CATALOG_SCHEMA, json), []);
});

/* ---------- Through the API: governance, Finish import ---------- */

function liveServer(env = {}, extra = {}, routes = null) {
  const cm = fakeCatalogManagement({ routes });
  const cfg = loadConfig({ ...PROD_ENV, TEAM_CATALOG_ID: TEAM, ...env });
  return startServer({ ...PROD_ENV, TEAM_CATALOG_ID: TEAM, ...env }, {
    iamService: fakeIamService(),
    catalogService: createCatalogService(cfg, { iamClient: fakeIam, fetchImpl: cm.fetchImpl }),
    skipCatalogImporter: false,
    catalogImporterOptions: { sleep: async () => {} },
    ...extra
  }).then((srv) => ({ srv, cm }));
}

async function call(srv, pathname, { method = 'GET', body } = {}) {
  const res = await fetch(`${srv.baseUrl}${pathname}`, {
    method,
    headers: { Cookie: srv.cookieFor('admin@corp.example', 'admin'), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}

test('API: add imports in the background, team settings save with an Activity entry, members get the team view', async () => {
  const { srv } = await liveServer();
  try {
    const add = await call(srv, '/api/catalog/team-das', { method: 'POST', body: { id: 'ibm-off-1', name: 'vpc-da', label: 'VPC DA', catalogId: PUBLIC_CATALOG_ID } });
    assert.equal(add.status, 201);
    assert.equal(add.data.item.importState, 'importing');
    await srv.catalogImporter.idle();
    let cat = (await call(srv, '/api/catalog')).data;
    assert.equal(cat.privateOfferings.find((o) => o.id === 'ibm-off-1').importState, 'ready');

    const asMember = await fetch(`${srv.baseUrl}/api/catalog/team-das/ibm-off-1/settings`, { method: 'PUT', headers: { Cookie: srv.cookieFor('user@corp.example', 'user'), 'Content-Type': 'application/json' }, body: JSON.stringify({ team: {} }) });
    assert.equal(asMember.status, 403);
    const saved = await call(srv, '/api/catalog/team-das/ibm-off-1/settings', { method: 'PUT', body: { team: { defaults: { prefix: 'acme', unknown: 1, ibmcloud_api_key: 'secret' }, locked: ['prefix'], note: 'Sandboxes only' } } });
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.data.item.team.defaults, { prefix: 'acme' }, 'unknown and secret inputs are dropped');
    await srv.catalogImporter.idle();
    cat = (await call(srv, '/api/catalog')).data;
    const shown = cat.privateOfferings.find((o) => o.id === 'ibm-off-1');
    assert.equal(shown.sync.state, 'synced');
    assert.equal(shown.sync.original, undefined, 'internal sync bookkeeping stays on the server');
    assert.equal(shown.variables.find((v) => v.key === 'prefix').teamLocked, true);
    const activity = (await call(srv, '/api/activity')).data.entries.map((a) => a.detail);
    assert.ok(activity.some((d) => /Change the team settings for VPC DA in the team catalog/.test(d)), activity.join('\n'));
  } finally {
    await srv.close();
  }
});

test('API: an entry that only has the old empty shell offers Finish import, which completes it', async () => {
  const { srv, cm } = await liveServer();
  try {
    cm.team.set('shell-1', { id: 'shell-1', name: 'vpc-da', _rev: '1', kinds: [] });
    await srv.store.updateConfig({ teamCatalogDAs: [{ id: 'ibm-off-1', name: 'vpc-da', label: 'VPC DA', catalogId: TEAM, privateOfferingId: 'shell-1', addedBy: 'admin@corp.example' }] });
    let item = (await call(srv, '/api/catalog')).data.privateOfferings.find((o) => o.id === 'ibm-off-1');
    assert.equal(item.importState, 'shell');
    const res = await call(srv, '/api/catalog/team-das/ibm-off-1/import', { method: 'POST', body: {} });
    assert.equal(res.status, 202);
    await srv.catalogImporter.idle();
    item = (await call(srv, '/api/catalog')).data.privateOfferings.find((o) => o.id === 'ibm-off-1');
    assert.equal(item.importState, 'ready');
    assert.equal(item.privateOfferingId, 'shell-1', 'versions go into the existing shell offering');
    assert.equal(cm.team.get('shell-1').kinds[0].versions.length, 2);
    const activity = (await call(srv, '/api/activity')).data.entries.map((a) => a.detail);
    assert.ok(activity.some((d) => /Finished importing VPC DA into the team catalog/.test(d)));
  } finally {
    await srv.close();
  }
});

test('API: with a repo that requires review, team settings and version updates open a pull request', async () => {
  const files = await loadRepoFixture('valid');
  const catalog = JSON.parse(files['workplane/catalog.json']);
  catalog.ibmArchitectures = [{ id: 'ibm-off-1', name: 'vpc-da', label: 'VPC DA', catalogId: PUBLIC_CATALOG_ID, offeringId: 'off-1', version: '1.0.0' }];
  files['workplane/catalog.json'] = JSON.stringify(catalog, null, 2);
  const github = fakeGithub({ files });
  const { srv } = await liveServer(repoEnv(), { githubFetch: github.fetch, repoSyncDelayMs: 0 });
  try {
    await srv.repoSync.importNow();
    await srv.catalogImporter.idle();
    let entry = (await srv.store.getConfig()).teamCatalogDAs[0];
    assert.equal(entry.importState, 'ready', 'an architecture from the repo is imported too');
    assert.equal(entry.version, '1.0.0');

    const res = await call(srv, '/api/catalog/team-das/ibm-off-1/settings', { method: 'PUT', body: { team: { defaults: { prefix: 'acme' } } } });
    assert.equal(res.status, 200);
    assert.equal(res.data.pendingReview.number, 1);
    entry = (await srv.store.getConfig()).teamCatalogDAs[0];
    assert.equal(entry.team, undefined, 'nothing changes until the PR merges');
    const pr = github.pulls[0];
    const proposed = JSON.parse(github.filesAt(github.branches.get(pr.head)).get('workplane/catalog.json'));
    assert.deepEqual(proposed.ibmArchitectures[0].team, { defaults: { prefix: 'acme' }, hidden: [], locked: [] });

    github.merge(1);
    await srv.repoSync.importNow();
    await srv.catalogImporter.idle();
    entry = (await srv.store.getConfig()).teamCatalogDAs[0];
    assert.deepEqual(entry.team.defaults, { prefix: 'acme' });
    assert.equal(entry.sync.state, 'synced');

    const upd = await call(srv, '/api/catalog/team-das/ibm-off-1/update', { method: 'POST', body: { version: '1.0.1' } });
    assert.equal(upd.status, 202);
    assert.equal(upd.data.pendingReview.number, 2);
  } finally {
    await srv.close();
  }
});

/* ---------- One variation at a time ---------- */

test('adding one variation imports only that flavor; a second variation is its own tile on the same private offering', async () => {
  const t = await setup();
  try {
    const q = await t.add({ variation: { name: 'quickstart', label: 'QuickStart' } });
    assert.equal(q.id, 'ibm-off-1--quickstart');
    assert.equal(q.label, 'VPC DA — QuickStart');
    assert.equal(q.flavor, 'QuickStart');
    await t.run();
    let list = (await t.store.getConfig()).teamCatalogDAs;
    assert.deepEqual(list[0].variation, { name: 'quickstart', label: 'QuickStart' }, 'the variation survives the store');
    assert.deepEqual(list[0].privateVersions.map((v) => v.flavor), ['quickstart']);
    assert.deepEqual(t.cm.imports().map((c) => c.body.flavor.name), ['quickstart'], 'only the chosen flavor');

    const f = await t.add({ variation: { name: 'full', label: 'Fully configurable' } });
    assert.equal(f.privateOfferingId, 'priv-1', 'reuses the template’s private offering');
    await t.run();
    list = (await t.store.getConfig()).teamCatalogDAs;
    assert.equal(t.cm.team.size, 1, 'no duplicate offering');
    assert.equal(t.cm.imports()[1].path, `/api/v1-beta/catalogs/${TEAM}/offerings/priv-1/version`);
    assert.deepEqual(list.map((d) => [d.id, d.privateOfferingId, d.privateVersions.map((v) => v.flavor).join()]), [['ibm-off-1--quickstart', 'priv-1', 'quickstart'], ['ibm-off-1--full', 'priv-1', 'full']]);

    const again = await t.catalogService.addDaToTeamCatalog({ da: { id: 'ibm-off-1', name: 'vpc-da', variation: { name: 'quickstart' } }, consoleConfig: await t.store.getConfig() });
    assert.equal(again.alreadyPresent, true);

    const catalog = await t.catalogService.getTeamCatalog(await t.store.getConfig());
    assert.deepEqual(catalog.privateOfferings.filter((o) => o.name === 'vpc-da').map((o) => o.label).sort(), ['VPC DA — Fully configurable', 'VPC DA — QuickStart'], 'a tile per variation');

    // Removing one variation keeps the offering the other still uses.
    const r = await t.catalogService.removeDaFromTeamCatalog({ id: 'ibm-off-1--full', consoleConfig: await t.store.getConfig() });
    assert.equal(r.remaining.length, 1);
    assert.ok(t.cm.team.has('priv-1'));
  } finally {
    await t.cleanup();
  }
});

test('team settings and Update available are scoped to the variation', async () => {
  const t = await setup();
  try {
    await t.add({ variation: { name: 'quickstart', label: 'QuickStart' } });
    await t.add({ variation: { name: 'full', label: 'Fully configurable' } });
    await t.run();
    const c = await t.store.getConfig();
    await t.store.updateConfig({ teamCatalogDAs: c.teamCatalogDAs.map((d) => (d.id === 'ibm-off-1--full' ? { ...d, team: { defaults: { prefix: 'acme' }, hidden: [], locked: [] } } : d)) });
    await t.importer.settingsChanged('ibm-off-1--full');
    await t.run();
    const versions = t.cm.team.get('priv-1').kinds[0].versions;
    const prefixOf = (fl) => versions.find((v) => v.flavor.name === fl).configuration.find((x) => x.key === 'prefix').default_value;
    assert.equal(prefixOf('full'), 'acme');
    assert.equal(prefixOf('quickstart'), 'dev', 'the other variation is untouched');

    // A newer version of only the full flavor: only that tile gets "Update available".
    t.cm.upstream.kinds[0].versions.push(config('1.1.0', 'full'));
    await t.importer.checkUpdates({ force: true });
    const list = (await t.store.getConfig()).teamCatalogDAs;
    assert.equal(list.find((d) => d.id === 'ibm-off-1--full').updateAvailable.version, '1.1.0');
    assert.equal(list.find((d) => d.id === 'ibm-off-1--quickstart').updateAvailable, undefined);
  } finally {
    await t.cleanup();
  }
});

test('multi-flavor entries from before are kept as they are and count as covering their flavors', async () => {
  const t = await setup();
  try {
    await t.add();
    await t.run();
    const legacy = await t.entry();
    assert.equal(legacy.variation, undefined);
    assert.equal(legacy.privateVersions.length, 2, 'nothing is split or lost');
    const r = await t.catalogService.addDaToTeamCatalog({ da: { id: 'ibm-off-1', name: 'vpc-da', variation: { name: 'full' } }, consoleConfig: await t.store.getConfig() });
    assert.equal(r.alreadyPresent, true);
    const [marked] = (await t.catalogService.searchPublicDAs({ q: '', consoleConfig: await t.store.getConfig() }).catch(() => ({ architectures: [] }))).architectures.filter((a) => a.name === 'vpc-da');
    if (marked) assert.ok(marked.teamVariations.includes('full'));
  } finally {
    await t.cleanup();
  }
});

test('repo catalog.json round-trips a variation entry', () => {
  const json = catalogJsonFromState({}, [{ id: 'ibm-off-1--quickstart', name: 'vpc-da', label: 'VPC DA — QuickStart', variation: { name: 'quickstart', label: 'QuickStart' }, templateLabel: 'VPC DA' }]);
  assert.equal(json.ibmArchitectures[0].variation, 'QuickStart');
  assert.equal(validate(CATALOG_SCHEMA, json).length ?? 0, 0);
});

test('"Best for" lines come from the flavor description, else a curated map, and stay short', () => {
  assert.equal(bestForLine('quickstart'), 'Best for: trying it out on free plans');
  assert.equal(bestForLine('sso-cbr'), 'Best for: teams that need SSO and network guardrails');
  assert.equal(bestForLine('demo'), 'Best for: demos and trials');
  assert.equal(bestForLine('x', 'Ideal for production workloads with HA. Extra text.'), 'Best for: production workloads with HA');
  assert.ok(bestForLine('x', 'A very long description that goes on and on about every single thing this flavor does in detail').length <= 72);
});

/* ---------- Templates that aren't in IBM's public catalog (curated Enterprise Vibes Clubhouse) ---------- */

const CLUBHOUSE = { id: 'da-enterprise-vibes', name: 'enterprise-vibes', label: 'Enterprise Vibes Clubhouse', catalogId: 'ibm-cloud-curated', consoleUrl: 'https://cloud.ibm.com/catalog/architecture/deployable-architectures', variation: { name: 'quickstart', label: 'Quickstart' } };

const evVersion = (v, flavor, extra = {}) => ({
  version: v,
  flavor: { name: flavor, label: flavor },
  tgz_url: `https://github.com/bp-brendan/enterprise-vibes/archive/refs/tags/v${v}.tar.gz`,
  working_directory: 'solutions/quickstart',
  configuration: [{ key: 'prefix', type: 'string', default_value: 'evibes' }],
  state: { current: 'consumable' },
  ...extra
});
const evOffering = (id, versions, extra = {}) => ({ id, name: 'Enterprise-Vibes', label: 'Enterprise Vibes Clubhouse', product_kind: 'solution', kinds: [{ format_kind: 'terraform', versions }], ...extra });

/**
 * IBM's public listing and the Community catalog. List offerings answers without `digest`: IDs and names only. Its
 * `name` filter matches the label, not the name (checked against the live API).
 */
function catalogs({ community = [], publicUp = true, communityUp = true } = {}) {
  const seen = [];
  const routes = async (method, p, url) => {
    if (method !== 'GET') return null;
    if (p === '/offerings') return publicUp ? { body: { total_count: 1, resources: [{ id: 'pub-1', name: 'some-public-da', label: 'Some public DA', catalog_id: PUBLIC_CATALOG_ID, product_kind: 'solution', kinds: [] }] } } : { status: 503, body: {} };
    const m = p.match(/^\/catalogs(?:\/([^/]+)(?:\/offerings(?:\/([^/]+))?)?)?$/);
    if (!m || m[1] === TEAM || m[1] === PUBLIC_CATALOG_ID) return null;
    seen.push(p);
    if (m[1] !== COMMUNITY_CATALOG_ID) return { body: { id: m[2], name: 'internal-thing', resources: [], kinds: [{ versions: [evVersion('1.0.0', 'quickstart')] }] } };
    if (!communityUp) return { status: 503, body: {} };
    if (m[2]) {
      const o = community.find((x) => x.id === m[2]);
      return o ? { body: structuredClone(o) } : { status: 404, body: {} };
    }
    const label = url.searchParams.get('name');
    assert.ok(label, 'narrowed on the server, never a full scan');
    return { body: { resources: community.filter((o) => o.label.toLowerCase().includes(label.toLowerCase())).map((o) => ({ id: o.id, name: o.name, label: o.label })) } };
  };
  /** Catalogs read other than IBM's public one, Community and the team's. */
  const others = () => seen.filter((p) => !p.startsWith(`/catalogs/${COMMUNITY_CATALOG_ID}/`));
  return { routes, seen, others, community };
}

const importOne = async (t, da) => {
  await t.add(da);
  await t.run();
  return t.entry();
};

test("a curated template that isn't in IBM's public catalog is found in the Community catalog, by flavor", async () => {
  const fake = catalogs({
    community: [
      evOffering('ev-carbon-only', [evVersion('3.0.0', 'carbon')]),
      evOffering('other', [evVersion('9.0.0', 'quickstart')], { name: 'enterprise-vibes-extra', label: 'Enterprise Vibes Clubhouse Extra' }),
      evOffering('ev-1', [evVersion('2.6.0', 'quickstart', { deprecated: true }), evVersion('2.4.3', 'quickstart'), evVersion('2.4.4', 'quickstart', { state: { current: 'validated' } }), evVersion('2.4.5', 'quickstart', { state: { current: 'new' } }), evVersion('2.4.4', 'carbon')])
    ]
  });
  const t = await setup({ routes: fake.routes });
  try {
    const e = await importOne(t, CLUBHOUSE);
    assert.equal(e.importState, 'ready', e.importError);
    assert.equal(e.version, '2.4.4', 'the newest ready version of the flavor: no drafts, nothing deprecated');
    assert.deepEqual([e.upstream.catalogId, e.upstream.offeringId, e.upstream.source], [COMMUNITY_CATALOG_ID, 'ev-1', 'community']);
    const imports = t.cm.imports();
    assert.equal(imports.length, 1, 'only the chosen flavor');
    assert.equal(imports[0].url.searchParams.get('zipurl'), 'https://github.com/bp-brendan/enterprise-vibes/archive/refs/tags/v2.4.4.tar.gz');
    assert.equal(imports[0].body.flavor.name, 'quickstart');
    assert.ok(!fake.seen.some((p) => p.endsWith('/other')), 'the name must match exactly');
    assert.deepEqual(fake.others(), []);
  } finally {
    await t.cleanup();
  }
});

test('Update available for a Community template offers only ready versions, never drafts', async () => {
  const fake = catalogs({ community: [evOffering('ev-1', [evVersion('2.4.4', 'quickstart')])] });
  const t = await setup({ routes: fake.routes });
  try {
    const { id } = await importOne(t, CLUBHOUSE);
    const versions = fake.community[0].kinds[0].versions;
    versions.push(evVersion('2.5.0', 'quickstart', { state: { current: 'new' } }), evVersion('2.6.0', 'quickstart', { deprecated: true }));
    await t.importer.checkUpdates({ force: true });
    assert.equal((await t.entry()).updateAvailable, undefined);
    await t.importer.startUpdate(id, '2.5.0');
    await t.run();
    assert.match((await t.entry()).updating.error, /Version 2\.5\.0 of this variation isn't ready in its catalog/);
    versions.push(evVersion('2.5.1', 'quickstart'));
    await t.importer.checkUpdates({ force: true });
    assert.equal((await t.entry()).updateAvailable?.version, '2.5.1');
  } finally {
    await t.cleanup();
  }
});

test('a template found nowhere says where Workplane looked; a catalog that is down says to retry', async () => {
  const draft = evOffering('ev-draft', [evVersion('2.4.4', 'quickstart', { state: { current: 'new' } })]);
  for (const [opts, want] of [
    [{ community: [draft] }, /^Not found in IBM's public catalog or the Community catalog\. An Admin can add templates from a private catalog directly to the team catalog in Catalog Management\.$/],
    [{ publicUp: false }, /didn't answer in time.*retry in a minute/],
    [{ communityUp: false }, /didn't answer in time.*retry in a minute/]
  ]) {
    const t = await setup({ routes: catalogs(opts).routes });
    try {
      const e = await importOne(t, CLUBHOUSE);
      assert.equal(e.importState, 'failed');
      assert.match(e.importError, want);
      assert.equal(t.cm.imports().length, 0);
    } finally {
      await t.cleanup();
    }
  }
});

const PRIVATE = 'abcd0000-0000-4000-8000-000000000001';
const PRIVATE_LINK = `https://cloud.ibm.com/catalog/${PRIVATE}/architecture/internal-thing-secret-1`;

test("Workplane reads only IBM's public, the Community and the team catalog, whatever an entry's link or IDs name", async () => {
  for (const entry of [
    { id: 'ibm-secret-1', name: 'internal-thing', consoleUrl: PRIVATE_LINK },
    { id: 'x', name: 'internal-thing', offeringId: 'secret-1', catalogId: PRIVATE, consoleUrl: PRIVATE_LINK },
    { id: 'x', name: 'internal-thing', catalogId: PRIVATE },
    { ...CLUBHOUSE, catalogId: PRIVATE, offeringId: 'secret-1', consoleUrl: PRIVATE_LINK }
  ]) {
    const fake = catalogs();
    const t = await setup({ routes: fake.routes });
    try {
      const e = await importOne(t, entry);
      assert.equal(e.importState, 'failed');
      assert.match(e.importError, /An Admin can add templates from a private catalog directly to the team catalog/);
      assert.deepEqual(fake.others(), []);
      // A saved entry that already names another catalog isn't read for an import or an update check either.
      for (const importState of ['importing', 'ready']) {
        await t.store.updateConfig({ teamCatalogDAs: [{ ...e, importState, version: '0.1.0', upstream: { catalogId: PRIVATE, offeringId: 'secret-1', source: 'community' } }] });
        await t.run();
        await t.importer.checkUpdates({ force: true });
      }
      assert.deepEqual(fake.others(), []);
      assert.equal(t.cm.imports().length, 0);
    } finally {
      await t.cleanup();
    }
  }
});

test('API: adding a template drops a client-supplied upstream and source', async () => {
  const fake = catalogs();
  const { srv, cm } = await liveServer({}, {}, fake.routes);
  try {
    const add = await call(srv, '/api/catalog/team-das', { method: 'POST', body: { id: 'da-enterprise-vibes', name: 'internal-thing', variation: { name: 'quickstart' }, source: 'community', upstream: { catalogId: COMMUNITY_CATALOG_ID, offeringId: 'secret-1', source: 'community' } } });
    assert.equal(add.status, 201);
    assert.deepEqual([add.data.item.upstream, add.data.item.source], [undefined, undefined]);
    const cr = await call(srv, '/api/catalog/team-das', { method: 'POST', body: { id: 'cr-c-1', name: 'community-da' } });
    assert.deepEqual([cr.data.item.source, cr.data.item.upstream.catalogId], ['community', COMMUNITY_CATALOG_ID], 'a community item is known by its ID');
    await srv.catalogImporter.idle();
    assert.deepEqual(fake.others(), []);
    assert.equal(cm.imports().length, 0);
  } finally {
    await srv.close();
  }
});

test('a template found by name round-trips through catalog.json: no IDs, looked up again, same version and flavor', async () => {
  const flavor = { name: 'internal-tools', label: 'Internal Tools Studio' };
  const t = await setup({ routes: catalogs({ community: [evOffering('ev-1', ['2.4.3', '2.4.4'].map((v) => evVersion(v, 'internal-tools', { flavor })))] }).routes });
  try {
    const first = await importOne(t, { ...CLUBHOUSE, variation: { name: 'internal-tools', label: 'Internal tools' }, version: '2.4.3' });
    assert.deepEqual([first.importState, first.version], ['ready', '2.4.3'], first.importError);
    const json = catalogJsonFromState({}, [first]);
    const [w] = json.ibmArchitectures;
    assert.deepEqual([w.catalogId, w.offeringId, w.version], [undefined, undefined, '2.4.3']);
    assert.equal(validate(CATALOG_SCHEMA, json).length ?? 0, 0);
    // The new file, and one that carries the Community catalog's IDs: both re-add from nothing.
    for (const wanted of [w, { ...w, catalogId: COMMUNITY_CATALOG_ID, offeringId: 'ev-1' }]) {
      await t.store.updateConfig({ teamCatalogDAs: await reconcileTeamCatalogDAs({ catalogService: t.catalogService, current: [], wanted: [wanted] }) });
      await t.run();
      const again = await t.entry();
      assert.deepEqual([again.importState, again.version, again.upstream?.offeringId], ['ready', '2.4.3', 'ev-1'], again.importError);
    }
  } finally {
    await t.cleanup();
  }
  // Public offerings keep their IDs.
  const [pub] = catalogJsonFromState({}, [{ id: 'ibm-off-1', name: 'vpc-da', upstream: { catalogId: PUBLIC_CATALOG_ID, offeringId: 'off-1', source: 'ibm' } }]).ibmArchitectures;
  assert.deepEqual([pub.catalogId, pub.offeringId], [PUBLIC_CATALOG_ID, 'off-1']);
});

test('an import refuses anything but a Terraform deployable architecture, naming what it is', async () => {
  const version = [config('1.0.0', 'quickstart')];
  for (const [product, kinds, why] of [
    // As IBM's live catalog has them: the format is on the kind, and a stack installs with Terraform too.
    ['solution', [{ format_kind: 'stack', install_kind: 'terraform', target_kind: 'terraform', versions: version }], /stack/],
    ['solution', [{ format_kind: 'stack', versions: version }, { format_kind: 'terraform', versions: version }], /stack/],
    ['module', [{ format_kind: 'terraform', versions: version }], /Terraform module/],
    ['', [{ format_kind: 'helm', versions: version }], /Helm chart/],
    ['solution', [{ versions: version }], /can't tell what this is/]
  ]) {
    const t = await setup();
    try {
      Object.assign(t.cm.upstream, { product_kind: product, kinds });
      await t.add();
      await t.run();
      const e = await t.entry();
      assert.equal(e.importState, 'failed');
      assert.match(e.importError, /Terraform deployable architectures only/);
      assert.match(e.importError, why);
      assert.equal(t.cm.imports().length, 0, 'nothing was copied');
    } finally {
      await t.cleanup();
    }
  }
});

test('an offering that became a stack offers no update, and the imported copy stays', async () => {
  const t = await setup();
  try {
    await t.add();
    await t.run();
    t.cm.upstream.kinds = [{ format_kind: 'stack', install_kind: 'terraform', versions: [config('2.0.0', 'quickstart')] }];
    await t.importer.checkUpdates({ force: true });
    const e = await t.entry();
    assert.equal(e.importState, 'ready');
    assert.equal(e.updateAvailable, undefined);
  } finally {
    await t.cleanup();
  }
});

test('imported versions become pre-releases, so the deploy profile (catalog Viewer) can use them; nothing is shared', async () => {
  const t = await setup();
  const states = () => [...t.cm.team.values()][0].kinds[0].versions.map((v) => v.state.current);
  try {
    t.cm.failPublish(true);
    await t.add();
    await t.run();
    let e = await t.entry();
    assert.equal(e.importState, 'failed');
    assert.match(e.importError, /still a draft, so it can't deploy yet.*Ready to share, or tries again/);
    const imported = t.cm.imports().length;

    t.cm.failPublish(false);
    await t.importer.retry(e.id);
    await t.run();
    e = await t.entry();
    assert.equal(e.importState, 'ready', e.importError);
    assert.equal(t.cm.imports().length, imported, 'not imported twice');
    assert.deepEqual(states(), ['prerelease', 'prerelease']);
    assert.ok(!t.cm.calls.some((c) => /\/share$|consume-publish/.test(c.path)), 'never shared');

    // A version an earlier Workplane left as a draft is made available when a project needs it, once.
    const off = [...t.cm.team.values()][0];
    const v = off.kinds[0].versions[0];
    v.state.current = 'new';
    const before = t.cm.published().length;
    const svc = createCatalogService(t.cfg, { iamClient: fakeIam, fetchImpl: t.cm.fetchImpl });
    await svc.ensureVersionUsable(v.version_locator);
    await svc.ensureVersionUsable(v.version_locator);
    assert.equal(t.cm.published().length, before + 1);
    // Shared outside the account: a pre-release would be included, so Workplane refuses and says who decides.
    v.state.current = 'new';
    for (const flag of ['share_enabled', 'share_with_all', 'share_with_ibm', 'public_published', 'publish_approved', 'public_approved', 'ibm_approved']) {
      off[flag] = true;
      await assert.rejects(createCatalogService(t.cfg, { iamClient: fakeIam, fetchImpl: t.cm.fetchImpl }).ensureVersionUsable(v.version_locator), (err) => err.statusCode === 422 && /shared outside your account/.test(err.message), flag);
      off[flag] = false;
    }
    assert.equal(t.cm.published().length, before + 1);
    // A version an Admin manages (validated) is left as it is.
    v.state.current = 'validated';
    await createCatalogService(t.cfg, { iamClient: fakeIam, fetchImpl: t.cm.fetchImpl }).ensureVersionUsable(v.version_locator);
    assert.equal(v.state.current, 'validated');
  } finally {
    await t.cleanup();
  }
});

test('catalog.json offerings become pre-releases too', async () => {
  const t = await setup();
  try {
    const r = await t.catalogService.syncRepoOfferings({ offerings: [{ name: 'team-da', label: 'Team DA', source: 'https://github.com/acme/x/archive/v1.tar.gz', version: '1.0.0', flavors: ['quickstart'] }] });
    assert.equal(r.results[0].action, 'created', r.results[0].error);
    assert.equal([...t.cm.team.values()][0].kinds[0].versions[0].state.current, 'prerelease');
  } finally {
    await t.cleanup();
  }
});

test('an import records each step as it starts, keeps the publisher\'s facts, and claims no validation it can\'t prove', async () => {
  // The team catalog's list carries its versions, as IBM's does, once `whole` is set.
  let whole = null;
  const t = await setup({ routes: (method, p) => (whole && method === 'GET' && p === `/catalogs/${TEAM}/offerings` ? { body: { resources: structuredClone([...whole.values()]) } } : null) });
  try {
    Object.assign(t.cm.upstream.kinds[0].versions[0], { state: { current: 'consumable' }, metadata: { est_deploy_time: 180000000000 } });
    const steps = [];
    const update = t.store.updateConfig;
    t.store.updateConfig = async (patch) => {
      const s = patch.teamCatalogDAs?.[0]?.importStep;
      if (s && steps.at(-1) !== s) steps.push(s);
      return update(patch);
    };
    await t.add();
    await t.run();
    assert.deepEqual(steps, ['finding', 'copying', 'reading']);
    const e = await t.entry();
    assert.equal(e.importStep, undefined, 'gone once it is done');
    assert.deepEqual(e.privateVersions.map((v) => v.publisher), [{ validated: true, estimateMs: 180000 }, { validated: false }]);
    const shown = (await t.catalogService.getTeamCatalog(await t.store.getConfig())).privateOfferings[0].privateVersions;
    assert.deepEqual(shown.map((v) => [v.validated, v.estimateMs, v.publisher]), [['publisher', 180000, undefined], ['no', undefined, undefined]]);
    await t.store.updateConfig({ teamCatalogDAs: [{ ...e, privateVersions: e.privateVersions.map(({ publisher: _p, ...v }) => v) }] });
    const unknown = (await t.catalogService.getTeamCatalog(await t.store.getConfig())).privateOfferings[0].privateVersions;
    assert.deepEqual(unknown.map((v) => v.validated), [undefined, undefined], 'no record to go by: nothing is said');
    await t.importer.checkUpdates({ force: true });
    assert.equal((await t.entry()).privateVersions[0].publisher, undefined, 'an older entry may not be a copy of this one: still nothing');
    await t.store.updateConfig({ teamCatalogDAs: [e] });

    // The team catalog's own record of the copy says validated. IBM may have copied that too, so only a validation
    // that finished after the copy was made counts as this account's.
    whole = t.cm.team;
    const copy = [...t.cm.team.values()][0].kinds[0].versions[0];
    const says = async (record, publisher = true) => {
      Object.assign(copy, { created: undefined, validation: undefined }, record);
      await t.store.updateConfig({ teamCatalogDAs: [publisher ? e : { ...e, privateVersions: e.privateVersions.map(({ publisher: _p, ...v }) => v) }] });
      const svc = createCatalogService(t.cfg, { iamClient: fakeIam, fetchImpl: t.cm.fetchImpl });
      return (await svc.getTeamCatalog(await t.store.getConfig())).privateOfferings[0].privateVersions[0].validated;
    };
    const created = '2026-12-10T10:00:00Z';
    const at = (validated) => ({ created, state: { current: 'validated' }, validation: { state: 'valid', validated } });
    assert.equal(await says(at('2026-12-11T10:00:00Z')), 'account');
    assert.equal(await says(at('2026-10-01T10:00:00Z')), 'publisher', 'a copied record is the publisher\'s');
    assert.equal(await says(at('2026-10-01T10:00:00Z'), false), undefined, 'unsure: nothing');
    assert.equal(await says({ state: { current: 'consumable' } }, false), undefined);
  } finally {
    await t.cleanup();
  }
});

test('a version that was already in the team catalog gets no publisher record: it may be another build', async () => {
  const t = await setup();
  try {
    await t.add();
    await t.run();
    const first = await t.entry();
    assert.equal(first.privateVersions[0].publisher.validated !== undefined, true);
    // The entry is gone from Workplane, the product stays in the catalog, and someone adds it again.
    await t.store.updateConfig({ teamCatalogDAs: [] });
    const imports = t.cm.imports().length;
    await t.add();
    await t.run();
    const again = await t.entry();
    assert.equal(t.cm.imports().length, imports, 'nothing was copied');
    assert.equal(again.importState, 'ready');
    assert.deepEqual(again.privateVersions.map((v) => [v.locator, v.publisher]), first.privateVersions.map((v) => [v.locator, undefined]));
  } finally {
    await t.cleanup();
  }
});
