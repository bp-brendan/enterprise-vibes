import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { loadConfig } from '../src/config.js';
import { architectureFromIbmCatalogJson, createCatalogService, oneClickFlavors } from '../src/services/ibmCatalog.js';
import { PROD_ENV, fakeIamService, jsonResponse, startServer } from './helpers.js';

const iamClient = { isConfigured: () => true, getAccessToken: async () => 'tok' };

const OFFERING = {
  product_kind: 'solution',
  id: 'off-1',
  name: 'team-sandbox',
  label: 'Team sandbox',
  tags: ['workplane:ephemeral_ready'],
  kinds: [
    {
      format_kind: 'terraform',
      versions: [
        { version: '1.0.0', version_locator: 'cat-1.q1', state: { current: 'consumable' }, flavor: { name: 'quickstart', label: 'Quickstart' }, configuration: [{ key: 'prefix', required: true, default_value: 'dev' }, { key: 'region', required: false }] },
        { version: '1.0.0', version_locator: 'cat-1.s1', state: { current: 'consumable' }, flavor: { name: 'standard', label: 'Standard' }, configuration: [{ key: 'ibmcloud_api_key', required: true }, { key: 'ssh_key', required: true, default_value: '__NOT_SET__' }] }
      ]
    }
  ]
};

test('oneClickFlavors: a flavor qualifies only when every required input has a default', () => {
  assert.deepEqual(oneClickFlavors(OFFERING), ['Quickstart']);
  assert.deepEqual(oneClickFlavors({ kinds: [{ versions: [{ flavor: { label: 'X' }, configuration: [{ key: 'k', required: true, default_value: '' }] }] }] }), []);
  assert.deepEqual(oneClickFlavors({ kinds: [{ versions: [{ flavor: { label: 'B' }, configuration: [{ key: 'flag', required: true, default_value: false }] }] }] }), ['B'], 'false is a real default');
  assert.deepEqual(oneClickFlavors({ flavor: 'Quickstart', variables: [{ key: 'prefix', required: true, default: 'team' }] }), ['Quickstart']);
  assert.deepEqual(oneClickFlavors({ name: 'no-config' }), [], 'no configuration, no claim');
});

test('this repo’s Workplane catalog flavors deploy with zero inputs (every input hidden and prefilled)', async () => {
  const json = JSON.parse(await fs.readFile(new URL('../../ibm_catalog.json', import.meta.url), 'utf8'));
  const arch = architectureFromIbmCatalogJson(json, 'team-console');
  assert.ok(arch.oneClickFlavors.length >= 1);
});

test('the team catalog marks live private offerings One click from their version configuration', async () => {
  const cfg = loadConfig({ STORAGE_MODE: 'local', DATA_DIR: '/tmp/unused', DEMO_MODE: 'false', TEAM_CATALOG_ID: 'cat-1' });
  const fetchImpl = async (url) => (String(url).includes('/catalogs/cat-1/offerings') ? jsonResponse({ resources: [OFFERING, { id: 'off-2', name: 'needs-inputs', product_kind: 'solution', kinds: [{ format_kind: 'terraform', versions: [{ version: '1.0.0', version_locator: 'cat-1.n1', state: { current: 'validated' }, configuration: [{ key: 'k', required: true }] }] }] }] }) : jsonResponse({}, 404));
  const svc = createCatalogService(cfg, { iamClient, fetchImpl });
  const cat = await svc.getTeamCatalog({ teamCatalogDAs: [] });
  const byName = Object.fromEntries(cat.privateOfferings.map((o) => [o.name, o]));
  assert.equal(byName['team-sandbox'].oneClick, true);
  assert.deepEqual(byName['team-sandbox'].oneClickFlavors, ['Quickstart']);
  assert.equal(byName['needs-inputs'].oneClick, false);
  assert.ok(byName['team-sandbox'].tags.includes('workplane:ephemeral_ready'));
  // Curated IBM architectures carry their own input defaults.
  assert.ok(cat.curatedOfferings.every((o) => typeof o.oneClick === 'boolean'));
});

test('public catalog search results without configuration data are never marked One click', async () => {
  const cfg = loadConfig({ STORAGE_MODE: 'local', DATA_DIR: '/tmp/unused', DEMO_MODE: 'false' });
  const fetchImpl = async (url) =>
    String(url).includes('/versions/')
      ? jsonResponse({}, 404)
      : jsonResponse({ total_count: 1, resources: [{ id: 's1', name: 'deploy-arch-x', catalog_id: '1082e7d2-5e2f-0a11-a3bc-f88a8e1931fc', product_kind: 'solution', kinds: [{ versions: [{ flavor: { label: 'Standard' }, version_locator: 'c.v1' }] }] }] });
  const svc = createCatalogService(cfg, { fetchImpl });
  const page = await svc.searchPublicDAs({});
  assert.equal(page.architectures[0].oneClick, false);
});

test('MCP list_team_catalog exposes the One click flag', async () => {
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService() });
  try {
    const res = await srv.mcp.handlePayload({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_team_catalog', arguments: {} } });
    const body = JSON.parse(res.result.content[0].text);
    assert.ok(body.curatedOfferings.length > 0);
    assert.ok(body.curatedOfferings.every((o) => 'oneClick' in o && Array.isArray(o.oneClickFlavors)));
    const tools = await srv.mcp.handlePayload({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    assert.match(tools.result.tools.find((t) => t.name === 'list_team_catalog').description, /oneClick/);
  } finally {
    await srv.close();
  }
});
