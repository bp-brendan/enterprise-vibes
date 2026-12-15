import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { loadConfig } from '../src/config.js';
import { createMcpHandler } from '../src/mcp.js';
import { applyFleetPolicy, parseFleetPolicy } from '../src/policy.js';
import { ADMIN_SETTING_KEYS, CONSOLE_SCHEMA } from '../src/repo/schemas.js';
import { createStore } from '../src/store.js';
import { fakeIamService, makeTempDir, PROD_ENV, startServer } from './helpers.js';

const POLICY = JSON.stringify({
  defaults: { 'assistant.enabled': false, aiMonthlyTokensPerPerson: 5000, sampleData: true },
  locked: ['assistant.enabled', 'aiMonthlyTokensPerPerson']
});

async function withStore(env, fn) {
  const dir = await makeTempDir('tc-fleet-');
  try {
    const cfg = loadConfig({ STORAGE_MODE: 'local', DATA_DIR: dir, DEMO_MODE: 'false', ...env });
    await fn({ cfg, store: createStore(cfg) });
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

test('fleet policy keys are console.json paths whose value schemas come from CONSOLE_SCHEMA', () => {
  assert.ok(ADMIN_SETTING_KEYS.includes('assistant.enabled'));
  assert.equal(parseFleetPolicy('').locked.length, 0);
  assert.equal(parseFleetPolicy('{}').hash, '');
  assert.deepEqual(parseFleetPolicy(POLICY).locked, ['assistant.enabled', 'aiMonthlyTokensPerPerson']);
  assert.ok(CONSOLE_SCHEMA.properties.aiMonthlyTokensPerPerson);
  // Unknown keys, wrong types and locks without a value are refused as a whole.
  assert.ok(parseFleetPolicy('{"locked":["title"]}').errors.length);
  assert.ok(parseFleetPolicy('{"defaults":{"sampleData":"yes"}}').errors.length);
  assert.ok(parseFleetPolicy('{"locked":["sampleData"]}').errors.length);
  assert.ok(parseFleetPolicy('not json').errors.length);
  assert.equal(parseFleetPolicy('{"locked":["sampleData"]}').locked.length, 0);
});

test('without a fleet policy the config is unchanged and has no fleetPolicy summary', async () => {
  await withStore({}, async ({ store }) => {
    const cfg = await store.getConfig();
    assert.equal(cfg.fleetPolicy, undefined);
    const updated = await store.updateConfig({ aiEnabled: false });
    assert.equal(updated.aiEnabled, false);
  });
});

test('locked settings win over stored values, refuse changes and survive a repo import', async () => {
  await withStore({ FLEET_POLICY: POLICY }, async ({ cfg, store }) => {
    const first = await applyFleetPolicy({ policy: store.fleetPolicy, config: cfg, store });
    assert.equal(first.applied, true);
    let c = await store.getConfig();
    assert.equal(c.aiEnabled, false);
    assert.equal(c.aiMonthlyTokensPerPerson, 5000);
    assert.equal(c.sampleData, true, 'an unlocked default is applied');
    assert.deepEqual(c.fleetPolicy.lockedFields, ['aiEnabled', 'aiMonthlyTokensPerPerson']);
    assert.equal(c.fleetPolicy.lockedBy, 'Platform Team');

    // Unlocked defaults stay editable; an unchanged locked value passes (Customize sends every field).
    c = await store.updateConfig({ sampleData: false, aiEnabled: false });
    assert.equal(c.sampleData, false);
    await assert.rejects(store.updateConfig({ aiEnabled: true }), (err) => err.statusCode === 403 && /locked by the Platform Team/.test(err.message));
    await assert.rejects(store.previewConfig({ aiMonthlyTokensPerPerson: 1 }), (err) => err.statusCode === 403);

    // Same policy on the next start: defaults are not re-applied over the Admin's edit.
    assert.equal((await applyFleetPolicy({ policy: store.fleetPolicy, config: cfg, store })).reason, 'unchanged');
    assert.equal((await store.getConfig()).sampleData, false);

    // A repo import can't change a locked value.
    await store.applyRepoModel({
      configPatch: { aiEnabled: true, aiMonthlyTokensPerPerson: 99999, title: 'From repo' },
      notes: { title: 'Team notes', markdown: '' },
      skills: {},
      catalogSpec: {}
    });
    c = await store.getConfig();
    assert.equal(c.title, 'From repo');
    assert.equal(c.aiEnabled, false);
    assert.equal(c.aiMonthlyTokensPerPerson, 5000);

    const audit = await store.getAuditLog();
    assert.ok(audit.some((e) => e.action === 'fleet-policy' && /locked assistant\.enabled/.test(e.detail)));
  });
});

test('the API answers 403 for a locked setting and MCP team://config shows the effective policy', async () => {
  const srv = await startServer({ ...PROD_ENV, FLEET_POLICY: POLICY }, { iamService: fakeIamService() });
  try {
    const cookie = srv.cookieFor('admin@corp.example', 'admin');
    const put = (body) =>
      fetch(`${srv.baseUrl}/api/config`, { method: 'PUT', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const res = await put({ aiEnabled: true });
    assert.equal(res.status, 403);
    assert.match((await res.json()).error, /AI assistant is locked by the Platform Team/);
    assert.equal((await put({ title: 'Ops' })).status, 200);

    const got = await (await fetch(`${srv.baseUrl}/api/config`, { headers: { Cookie: cookie } })).json();
    assert.deepEqual(got.fleetPolicy.locked, ['assistant.enabled', 'aiMonthlyTokensPerPerson']);

    const mcp = createMcpHandler({ store: srv.store, config: srv.config });
    const readAs = async (call) => JSON.parse((await mcp.handlePayload({ jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri: 'team://config' } }, call)).result.contents[0].text);
    const view = await readAs({ session: { isBrowser: true, role: 'admin', email: 'admin@corp.example' } });
    assert.deepEqual(view.fleetPolicy.lockedFields, ['aiEnabled', 'aiMonthlyTokensPerPerson']);
    assert.equal(view.aiEnabled, false);
    // A member's key sees which settings are locked, but not the Admin settings or the policy's values.
    const member = await readAs({});
    assert.deepEqual(member.fleetPolicy.lockedFields, ['aiEnabled', 'aiMonthlyTokensPerPerson']);
    assert.equal('aiEnabled' in member, false);
    assert.equal('defaults' in member.fleetPolicy, false);
  } finally {
    await srv.close();
  }
});
