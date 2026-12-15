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
  const upstream = { id: 'off-1', name: 'vpc-da', label: 'VPC DA', catalog_id: PUBLIC_CATALOG_ID, kinds: [{ versions: [config('1.0.0', 'quickstart'), config('1.0.0', 'full')] }] };
  const team = new Map();
  const calls = [];
  let failImports = 0;
  let failPut = false;
  let n = 0;
  const addVersion = (off, url, body) => {
    const v = url.searchParams.get('targetVersion');
    if (!off.kinds?.length) off.kinds = [{ versions: [] }];
    off.kinds[0].versions.push({
      version: v,
      flavor: body.flavor,
      version_locator: `${TEAM}.ver-${++n}`,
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
    imports: () => calls.filter((c) => c.method === 'POST'),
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
  return { cfg, cm, store, catalogService, importer, run, add, entry, cleanup: () => fs.rm(dir, { recursive: true, force: true }) };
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
  assert.equal(bestForLine('quickstart'), 'Best for: trying it out on a free account');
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
const evOffering = (id, versions, extra = {}) => ({ id, name: 'Enterprise-Vibes', label: 'Enterprise Vibes Clubhouse', kinds: [{ versions }], ...extra });

/**
 * Routes for the Community catalog, the account's catalogs and their offerings (`catalogs`: id → full offerings).
 * List offerings answers like Catalog Management without `digest`: IDs and names only. Its `name`
 * filter matches the label, not the name (checked against the live API).
 */
function accountCatalogs({ community = [], catalogs = {}, disabled = [], listStatus = 200 } = {}) {
  const all = { [COMMUNITY_CATALOG_ID]: community, ...catalogs };
  const seen = [];
  const routes = async (method, p, url) => {
    if (method !== 'GET') return null;
    if (p === '/catalogs') {
      seen.push('catalogs');
      if (listStatus !== 200) return { status: listStatus, body: { message: 'forbidden' } };
      return { body: { resources: [{ id: TEAM, label: 'Team' }, ...Object.keys(catalogs).map((id) => ({ id, label: id, disabled: disabled.includes(id) }))] } };
    }
    let m = p.match(/^\/catalogs\/([^/]+)\/offerings$/);
    if (m && m[1] !== TEAM) {
      const name = url.searchParams.get('name');
      seen.push(`${name ? 'named' : 'scan'}:${m[1]}${url.searchParams.has('digest') ? ':digest' : ''}`);
      const list = (all[m[1]] || []).filter((o) => !name || String(o.label || '').toLowerCase().includes(name.toLowerCase()));
      return { body: { resources: list.map((o) => ({ id: o.id, name: o.name })), total_count: list.length } };
    }
    m = p.match(/^\/catalogs\/([^/]+)\/offerings\/([^/]+)$/);
    if (m && all[m[1]]) {
      seen.push(`get:${m[1]}/${m[2]}`);
      const o = all[m[1]].find((x) => x.id === m[2]);
      return o ? { body: structuredClone(o) } : { status: 404, body: {} };
    }
    return null;
  };
  return { routes, seen, all };
}

test("a curated template that isn't in IBM's public catalog is found in the account's private catalogs, by flavor", async () => {
  const fake = accountCatalogs({
    catalogs: {
      'acct-a': [evOffering('ev-carbon-only', [evVersion('2.4.4', 'carbon')]), { id: 'other', name: 'enterprise-vibes-extra', label: 'Enterprise Vibes Clubhouse Extra', kinds: [{ versions: [evVersion('9.0.0', 'quickstart')] }] }],
      'acct-b': [evOffering('ev-1', [evVersion('2.1.2', 'quickstart', { deprecated: true }), evVersion('2.4.3', 'quickstart'), evVersion('2.4.4', 'quickstart'), evVersion('2.4.5', 'quickstart', { state: { current: 'new' } }), evVersion('2.4.4', 'carbon')])]
    }
  });
  const t = await setup({ routes: fake.routes });
  try {
    const item = await t.add(CLUBHOUSE);
    assert.equal(item.upstream, undefined, 'no upstream until it is found');
    await t.run();
    const e = await t.entry();
    assert.equal(e.importError, undefined);
    assert.equal(e.importState, 'ready');
    assert.equal(e.version, '2.4.4', 'the newest ready version of the chosen flavor (the 2.4.5 draft is skipped)');
    assert.deepEqual([e.upstream.catalogId, e.upstream.offeringId, e.upstream.source], ['acct-b', 'ev-1', 'account']);
    const imports = t.cm.imports();
    assert.equal(imports.length, 1, 'only the chosen flavor');
    assert.equal(imports[0].url.searchParams.get('zipurl'), 'https://github.com/bp-brendan/enterprise-vibes/archive/refs/tags/v2.4.4.tar.gz');
    assert.equal(imports[0].body.flavor.name, 'quickstart');
    assert.ok(!fake.seen.some((s) => s.startsWith('scan:') || s.endsWith(':digest')), `narrowed by name on the server, never a full scan: ${fake.seen}`);
    assert.ok(!fake.seen.includes('get:acct-a/other'), 'a name that only contains the template name is not read');
    assert.ok(!fake.seen.some((s) => s.includes(TEAM)), 'the team catalog itself is never a source');
    assert.ok(fake.seen.indexOf(`named:${COMMUNITY_CATALOG_ID}`) < fake.seen.indexOf('catalogs'), 'the Community catalog is checked before the account');
    assert.ok(t.cm.calls.filter((c) => c.path.endsWith('/catalogs')).every((c) => c.auth === 'Bearer tok'));
    const catalog = await t.catalogService.getTeamCatalog(await t.store.getConfig());
    assert.equal(catalog.privateOfferings.find((o) => o.id === e.id).sourceInfo.kind, 'account');
  } finally {
    await t.cleanup();
  }
});

test('the Community catalog is used when it has the template', async () => {
  const fake = accountCatalogs({ community: [evOffering('cr-ev', [evVersion('2.4.4', 'quickstart')])], catalogs: { 'acct-b': [evOffering('ev-1', [evVersion('2.4.4', 'quickstart')])] } });
  const t = await setup({ routes: fake.routes });
  try {
    await t.add(CLUBHOUSE);
    await t.run();
    const e = await t.entry();
    assert.equal(e.importState, 'ready');
    assert.deepEqual([e.upstream.catalogId, e.upstream.offeringId, e.upstream.source], [COMMUNITY_CATALOG_ID, 'cr-ev', 'community']);
    assert.ok(!fake.seen.includes('catalogs'), "the account's catalogs aren't listed when the Community catalog has it");
  } finally {
    await t.cleanup();
  }
});

test('only ready versions count: drafts never win, and shared offerings win over unshared ones', async () => {
  const fake = accountCatalogs({
    catalogs: {
      'acct-draft': [evOffering('ev-draft', [evVersion('3.0.0', 'quickstart', { state: { current: 'new' } })])],
      'acct-unshared': [evOffering('ev-unshared', [evVersion('2.5.0', 'quickstart', { state: { current: 'validated' } })])],
      'acct-shared': [evOffering('ev-shared', [evVersion('2.4.4', 'quickstart')], { share_enabled: true })]
    }
  });
  const t = await setup({ routes: fake.routes });
  try {
    await t.add(CLUBHOUSE);
    await t.run();
    const e = await t.entry();
    assert.deepEqual([e.upstream.catalogId, e.version], ['acct-shared', '2.4.4']);
  } finally {
    await t.cleanup();
  }
});

test('Update available for an account or Community source offers only ready versions, never drafts', async () => {
  const fake = accountCatalogs({ catalogs: { 'acct-b': [evOffering('ev-1', [evVersion('2.4.4', 'quickstart')])] } });
  const t = await setup({ routes: fake.routes });
  try {
    await t.add(CLUBHOUSE);
    await t.run();
    const versions = fake.all['acct-b'][0].kinds[0].versions;
    versions.push(evVersion('2.5.0', 'quickstart', { state: { current: 'new' } }), evVersion('2.6.0', 'quickstart', { deprecated: true }));
    await t.importer.checkUpdates({ force: true });
    assert.equal((await t.entry()).updateAvailable, undefined, 'a draft or deprecated version is not an update');
    // Pulling in a draft by version is refused too.
    await t.importer.startUpdate((await t.entry()).id, '2.5.0');
    await t.run();
    assert.match((await t.entry()).updating.error, /Version 2\.5\.0 of this variation isn't ready in its catalog/);
    versions.push(evVersion('2.5.1', 'quickstart', { state: { current: 'validated' } }));
    await t.importer.checkUpdates({ force: true });
    assert.equal((await t.entry()).updateAvailable?.version, '2.5.1');
  } finally {
    await t.cleanup();
  }
});

test('a name that is not a curated template never reads other catalogs', async () => {
  const fake = accountCatalogs({ catalogs: { 'acct-b': [{ id: 'secret-1', name: 'internal-thing', kinds: [{ versions: [evVersion('1.0.0', 'quickstart')] }] }] } });
  const t = await setup({ routes: fake.routes });
  try {
    await t.add({ id: 'internal-thing', name: 'internal-thing', label: 'Internal thing', catalogId: 'whatever', consoleUrl: 'https://cloud.ibm.com/catalog/architecture/deployable-architectures', variation: { name: 'quickstart' } });
    await t.run();
    const e = await t.entry();
    assert.equal(e.importState, 'failed');
    assert.ok(!fake.seen.includes('catalogs'), 'List catalogs is never called');
    assert.ok(!fake.seen.some((s) => s.includes('acct-b') || s.includes(COMMUNITY_CATALOG_ID)), `no cross-catalog reads: ${fake.seen}`);
    assert.equal(await t.catalogService.catalogManagement.findOffering({ name: 'internal-thing' }), null, 'findOffering refuses it too');
    assert.equal(t.cm.imports().length, 0);
  } finally {
    await t.cleanup();
  }
});

test("an entry pointing at one of the account's private catalogs is refused unless it's a curated template found there", async () => {
  for (const disabled of [[], ['abcd0000-0000-4000-8000-000000000001']]) {
  const fake = accountCatalogs({ disabled, catalogs: { 'abcd0000-0000-4000-8000-000000000001': [{ id: 'secret-1', name: 'internal-thing', kinds: [{ versions: [evVersion('1.0.0', 'quickstart')] }] }] } });
  const t = await setup({ routes: fake.routes });
  try {
    // A repo or picker entry whose console link names a private catalog in this account.
    await t.add({ id: 'ibm-secret-1', name: 'internal-thing', label: 'Internal thing', consoleUrl: 'https://cloud.ibm.com/catalog/abcd0000-0000-4000-8000-000000000001/architecture/internal-thing-secret-1' });
    await t.run();
    const e = await t.entry();
    assert.equal(e.upstream.catalogId, 'abcd0000-0000-4000-8000-000000000001');
    assert.equal(e.importState, 'failed');
    assert.match(e.importError, /copies templates only from IBM's public catalogs, the Community catalog/);
    assert.ok(!fake.seen.some((s) => s.startsWith('get:')), 'the private offering is never read');
    assert.equal(t.cm.imports().length, 0);
  } finally {
    await t.cleanup();
  }
  }
});

const SECRET = { id: 'secret-1', name: 'internal-thing', label: 'Internal thing', kinds: [{ versions: [evVersion('1.0.0', 'quickstart')] }] };
const SPOOFED = { id: 'da-enterprise-vibes', name: 'internal-thing', label: 'Internal thing', variation: { name: 'quickstart' }, upstream: { catalogId: 'acct-b', offeringId: 'secret-1', source: 'account' } };

test("a curated ID on another template's name doesn't open a private catalog, even with a stored account source", async () => {
  for (const [name, offering] of [['internal-thing', SECRET], ['enterprise-vibes', SECRET]]) {
    const fake = accountCatalogs({ catalogs: { 'acct-b': [offering] } });
    const t = await setup({ routes: fake.routes });
    try {
      await t.store.updateConfig({ teamCatalogDAs: [{ ...SPOOFED, name, importState: 'importing' }] });
      await t.run();
      const e = await t.entry();
      assert.equal(e.importState, 'failed', name);
      assert.match(e.importError, /copies templates only from/);
      assert.equal(t.cm.imports().length, 0);
      if (name === 'internal-thing') assert.ok(!fake.seen.some((s) => s.startsWith('get:')), 'not even read');
    } finally {
      await t.cleanup();
    }
  }
});

test('API: a client-supplied source is dropped, on add and on a whole-config save', async () => {
  const fake = accountCatalogs({ catalogs: { 'acct-b': [SECRET] } });
  const { srv, cm } = await liveServer({}, {}, fake.routes);
  try {
    const add = await call(srv, '/api/catalog/team-das', { method: 'POST', body: { ...SPOOFED, source: 'account', upstreamCatalogId: 'acct-b' } });
    assert.equal(add.status, 201);
    assert.equal(add.data.item.upstream, undefined);
    assert.equal(add.data.item.source, undefined);
    await srv.catalogImporter.idle();
    // Saving the config can't plant a source or a private version to read either.
    const put = await call(srv, '/api/config', { method: 'PUT', body: { teamCatalogDAs: [{ ...SPOOFED, id: 'planted', importState: 'importing', privateVersions: [{ flavor: 'quickstart', label: 'q', locator: 'acct-b.v1' }] }] } });
    assert.equal(put.status, 200);
    const [e] = (await srv.store.getConfig()).teamCatalogDAs;
    assert.deepEqual([e.id, e.upstream, e.privateVersions], ['planted', undefined, undefined]);
    assert.equal(cm.imports().length, 0);
    assert.ok(!fake.seen.some((s) => s.includes('acct-b')), `${fake.seen}`);
  } finally {
    await srv.close();
  }
});

test('API: a whole-config save keeps what Workplane recorded about an import', async () => {
  const { srv } = await liveServer();
  try {
    await call(srv, '/api/catalog/team-das', { method: 'POST', body: { id: 'ibm-off-1', name: 'vpc-da', label: 'VPC DA' } });
    await srv.catalogImporter.idle();
    const before = (await srv.store.getConfig()).teamCatalogDAs[0];
    await call(srv, '/api/config', { method: 'PUT', body: { teamCatalogDAs: [{ ...before, label: 'Renamed', upstream: { catalogId: 'acct-b', offeringId: 'x', source: 'account' }, privateVersions: [] }] } });
    const after = (await srv.store.getConfig()).teamCatalogDAs[0];
    assert.equal(after.label, 'Renamed');
    assert.deepEqual([after.upstream, after.privateVersions], [before.upstream, before.privateVersions]);
  } finally {
    await srv.close();
  }
});

test("a preview never reads another private catalog's version with Workplane's token", async () => {
  const t = await setup();
  try {
    await t.catalogService.previewArchitecture('acct-b.secret-version');
    await t.catalogService.previewArchitecture(`${TEAM}.ver-1`);
    const auth = Object.fromEntries(t.cm.calls.filter((c) => c.path.includes('/versions/')).map((c) => [c.path.split('/').pop(), c.auth]));
    assert.deepEqual(auth, { 'acct-b.secret-version': undefined, [`${TEAM}.ver-1`]: 'Bearer tok' });
  } finally {
    await t.cleanup();
  }
});

test('a template found by name round-trips through catalog.json: no IDs, looked up again, same version and flavor', async () => {
  const label = 'Internal tools';
  for (const where of ['account', 'community']) {
    const off = evOffering('ev-1', ['2.4.3', '2.4.4'].map((v) => evVersion(v, 'internal-tools', { flavor: { name: 'internal-tools', label: 'Internal Tools Studio' } })));
    const opts = where === 'account' ? { catalogs: { 'acct-b': [off] } } : { community: [off] };
    const t = await setup({ routes: accountCatalogs(opts).routes });
    try {
      await t.add({ ...CLUBHOUSE, variation: { name: 'internal-tools', label }, version: '2.4.3' });
      await t.run();
      const first = await t.entry();
      assert.deepEqual([first.importState, first.version, first.upstream.source], ['ready', '2.4.3', where], first.importError);
      const json = catalogJsonFromState({}, [first]);
      const [w] = json.ibmArchitectures;
      assert.deepEqual([w.catalogId, w.offeringId, w.version], [undefined, undefined, '2.4.3']);
      assert.equal(validate(CATALOG_SCHEMA, json).length ?? 0, 0);
      // The new file, and one written before with the other catalog's IDs: both re-add from nothing.
      for (const wanted of [w, { ...w, catalogId: first.upstream.catalogId, offeringId: 'ev-1' }]) {
        await t.store.updateConfig({ teamCatalogDAs: await reconcileTeamCatalogDAs({ catalogService: t.catalogService, current: [], wanted: [wanted] }) });
        await t.run();
        const again = await t.entry();
        assert.deepEqual([again.importState, again.version, again.upstream?.offeringId, again.upstream?.source], ['ready', '2.4.3', 'ev-1', where], again.importError);
      }
    } finally {
      await t.cleanup();
    }
  }
  // Public offerings keep their IDs.
  const [pub] = catalogJsonFromState({}, [{ id: 'ibm-off-1', name: 'vpc-da', upstream: { catalogId: PUBLIC_CATALOG_ID, offeringId: 'off-1', source: 'ibm' } }]).ibmArchitectures;
  assert.deepEqual([pub.catalogId, pub.offeringId], [PUBLIC_CATALOG_ID, 'off-1']);
});

test("when the account's catalogs can't be listed, the reason is that, not where templates may come from", async () => {
  for (const [listStatus, want] of [[403, /^Workplane can't read this account's private catalogs: its trusted profile needs the Viewer role/], [503, /didn't answer in time.*retry in a minute/]]) {
    const fake = accountCatalogs({ listStatus });
    const t = await setup({ routes: fake.routes });
    try {
      await t.add({ id: 'ibm-x-1', name: 'other-da', consoleUrl: 'https://cloud.ibm.com/catalog/abcd0000-0000-4000-8000-000000000001/architecture/other-da-x-1' });
      await t.run();
      const e = await t.entry();
      assert.equal(e.importState, 'failed');
      assert.match(e.importError, want);
      assert.ok(!fake.seen.some((s) => s.startsWith('get:')), 'still nothing read');
    } finally {
      await t.cleanup();
    }
  }
});

test('a template found nowhere says where Workplane looked', async () => {
  const fake = accountCatalogs({ catalogs: { 'acct-a': [evOffering('ev-carbon-only', [evVersion('2.4.4', 'carbon')]), evOffering('ev-draft', [evVersion('2.4.4', 'quickstart', { state: { current: 'new' } })])] } });
  const t = await setup({ routes: fake.routes });
  try {
    await t.add(CLUBHOUSE);
    await t.run();
    const e = await t.entry();
    assert.equal(e.importState, 'failed');
    assert.equal(e.importError.startsWith("Not found in IBM's public catalog, the Community catalog or this account's private catalogs."), true, e.importError);
    assert.equal(t.cm.imports().length, 0);
  } finally {
    await t.cleanup();
  }
});

test("without Catalog Management Viewer the import says the account's catalogs couldn't be read", async () => {
  const fake = accountCatalogs({ listStatus: 403 });
  const t = await setup({ routes: fake.routes });
  try {
    await t.add(CLUBHOUSE);
    await t.run();
    const e = await t.entry();
    assert.equal(e.importState, 'failed');
    assert.match(e.importError, /^Not found in IBM's public catalog or the Community catalog, and Workplane can't read this account's private catalogs: its trusted profile needs the Viewer role on Catalog Management/);
  } finally {
    await t.cleanup();
  }
});
test('Terraform gives the trusted profile read-only Catalog Management Viewer, and the docs and catalog say so', async () => {
  const root = new URL('../../', import.meta.url);
  const tf = await fs.readFile(new URL('modules/team-console-core/main.tf', root), 'utf8');
  const block = tf.match(/resource "ibm_iam_trusted_profile_policy" "console_catalog_read" \{[\s\S]*?\n\}/)?.[0] || '';
  assert.match(block, /roles\s+=\s+\["Viewer"\]/);
  assert.match(block, /service = "globalcatalog-collection"/);
  assert.doesNotMatch(block, /resource_instance_id/, 'account-wide, so List catalogs sees the private catalogs');
  const notes = JSON.parse(await fs.readFile(new URL('ibm_catalog.json', root), 'utf8'))
    .products.find((p) => p.name === 'team-console').flavors.map((f) => f.iam_permissions.find((x) => x.service_name === 'globalcatalog-collection').notes);
  assert.ok(notes.length && notes.every((n) => /Viewer on the account's catalogs/.test(n)), 'every flavor');
  assert.match(await fs.readFile(new URL('docs/team-console.md', root), 'utf8'), /Viewer on the account's catalogs \(read only\)/);
});
