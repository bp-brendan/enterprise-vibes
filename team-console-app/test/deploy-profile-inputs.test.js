import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { NETWORK_RULE_NOTE, deployProfileInputs, withDeployProfileInputs } from '../src/deployProfileInputs.js';
import { mergeResourceGroupVars, withResourceGroupPolicy } from '../src/resourceGroups.js';
import { PROD_ENV, fakeIamService, startServer } from './helpers.js';

const PROFILE = { projectDeployTrustedProfileId: 'Profile-deploy' };
const CBR = { key: 'enable_cbr', label: 'Create Network Rule (CBR)', type: 'boolean', kind: 'boolean', hidden: true, default: true, hasDefault: true };
const RG = { key: 'existing_resource_group_name', type: 'string', hidden: true, default: '', hasDefault: true };
const clubhouse = (variables = [RG, CBR]) => withResourceGroupPolicy({ label: 'Clubhouse', variables }, ['team-rg']);

test('enable_cbr: off, locked, visible and explained when Workplane deploys with its profile; untouched otherwise', () => {
  const item = withDeployProfileInputs(clubhouse(), PROFILE);
  const v = item.variables.find((x) => x.key === 'enable_cbr');
  assert.deepEqual([v.default, v.readOnly, v.hidden, v.deployProfileLocked], [false, true, false, true]);
  assert.equal(v.description, NETWORK_RULE_NOTE);
  assert.equal(item.deployProfileNote, NETWORK_RULE_NOTE);
  assert.deepEqual(deployProfileInputs(item, { prefix: 'a', enable_cbr: false }, PROFILE), { rest: { prefix: 'a' }, fill: { enable_cbr: false }, note: NETWORK_RULE_NOTE });
  assert.throws(() => deployProfileInputs(item, { enable_cbr: 'true' }, PROFILE), (e) => e.statusCode === 400 && /can't create its network rule/.test(e.message));

  // No deploy profile, a template without the input, or an Admins-only template (deployed with the Admin's own access).
  const plain = clubhouse();
  assert.equal(withDeployProfileInputs(plain, {}), plain);
  assert.deepEqual(deployProfileInputs(plain, { enable_cbr: true }, {}), { rest: { enable_cbr: true }, fill: {} });
  const without = clubhouse([RG]);
  assert.equal(withDeployProfileInputs(without, PROFILE), without);
  const own = withResourceGroupPolicy({ label: 'LZ', variables: [CBR] }, ['team-rg']);
  assert.equal(withDeployProfileInputs(own, PROFILE), own);

  // A template shown with placeholder inputs gets the real network rule input along with its resource group ones.
  const merged = mergeResourceGroupVars([{ key: 'prefix' }], [RG, CBR, { key: 'other' }]);
  assert.deepEqual(merged.map((x) => x.key), ['prefix', 'existing_resource_group_name', 'enable_cbr']);
});

test('server: a Clubhouse start sends enable_cbr=false with the deploy profile, says so, and records it', async () => {
  const ADMIN = 'admin@corp.example';
  const item = { id: 'clubhouse-x', name: 'clubhouse-x', label: 'Enterprise Vibes Clubhouse', privateOfferingId: 'off-1', importState: 'ready', privateVersions: [{ id: 'v1', flavor: 'Quickstart', locator: 'cat.v1' }], catalogId: 'cat', variables: [RG, CBR] };
  for (const withProfile of [true, false]) {
    const sent = [];
    const projectsService = { listProjects: async () => [], createProject: async (body) => (sent.push(body), { id: `p${sent.length}`, name: body.name, outputs: [] }) };
    const srv = await startServer({ ...PROD_ENV, RESOURCE_GROUP_NAME: 'team-rg', ...(withProfile ? { PROJECT_DEPLOY_TRUSTED_PROFILE_ID: 'Profile-deploy' } : {}) }, { iamService: fakeIamService(), projectsService });
    const call = async (method, pathname, body) => {
      const res = await fetch(`${srv.baseUrl}${pathname}`, { method, headers: { Cookie: srv.cookieFor(ADMIN, 'admin'), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      return { status: res.status, data: await res.json().catch(() => null) };
    };
    try {
      await srv.store.updateConfig({ teamCatalogDAs: [item] });
      const shown = (await call('GET', '/api/catalog')).data.privateOfferings.find((o) => o.id === 'clubhouse-x');
      assert.equal(shown.variables.find((v) => v.key === 'enable_cbr').default, !withProfile);
      const res = await call('POST', '/api/projects', { name: 'club-dev', offeringId: 'clubhouse-x', inputs: {} });
      assert.equal(res.status, 201, JSON.stringify(res.data));
      const log = await srv.store.getAuditLog(20);
      if (withProfile) {
        assert.deepEqual(sent[0].inputs, { existing_resource_group_name: 'team-rg', enable_cbr: false });
        assert.ok(res.data.notice.includes(NETWORK_RULE_NOTE));
        assert.ok(log.some((e) => e.action === 'project-create' && /network rule off/.test(e.detail)));
        const refused = await call('POST', '/api/projects', { name: 'club-cbr', offeringId: 'clubhouse-x', inputs: { enable_cbr: true } });
        assert.equal(refused.status, 400);
        assert.equal(sent.length, 1, 'refused before IBM Cloud Projects');
      } else {
        assert.deepEqual(sent[0].inputs, { existing_resource_group_name: 'team-rg' });
      }
    } finally {
      await srv.close();
    }
  }
});

test('UI: the deploy confirm and the settings summary say Workplane turned the network rule off', async () => {
  const app = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /if \(item\.deployProfileNote\) rows\.push\(\['Network rule \(CBR\)', 'Off, set by Workplane'\]\)/);
  assert.match(app, /v\.deployProfileLocked \? 'Set by Workplane'/);
});
