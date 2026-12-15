import test from 'node:test';
import assert from 'node:assert/strict';
import {
  allowedResourceGroups,
  deployTargetOf,
  enforceResourceGroup,
  parseGroupList,
  resourceGroupInputs,
  withResourceGroupPolicy
} from '../src/resourceGroups.js';
import { normalizeCatalogInput } from '../src/services/ibmCatalog.js';
import { configPatchFromConsoleJson, consoleJsonFromConfig } from '../src/repo/export.js';
import { CONSOLE_SCHEMA, FLEET_KEYS, validate } from '../src/repo/schemas.js';
import { PROD_ENV, fakeIamService, startServer } from './helpers.js';

const v = (key, extra = {}) => ({ key, default: '', ...extra });

test('classification: a resource group input Workplane can fill means "Deploys to your group", else Admins only', () => {
  assert.equal(deployTargetOf({ variables: [v('prefix'), v('existing_resource_group_name')] }), 'your-group');
  assert.equal(deployTargetOf({ variables: [v('resource_group')] }), 'your-group');
  assert.equal(deployTargetOf({ variables: [v('resource_group_name', { description: 'Resource group to deploy into.' })] }), 'your-group');
  // A name for a group the template creates only counts when use_existing_resource_group can be set.
  const creates = v('resource_group_name', { description: 'Name of the new resource group to create.' });
  assert.equal(deployTargetOf({ variables: [creates] }), 'own-group');
  assert.equal(deployTargetOf({ variables: [creates, v('use_existing_resource_group', { default: false })] }), 'your-group');
  // Catalog Management marks resource group pickers in custom_config, whatever the key.
  const marked = normalizeCatalogInput({ key: 'rg', type: 'string', custom_config: { type: 'resource_group' } });
  assert.equal(marked.resourceGroup, true);
  assert.equal(deployTargetOf({ variables: [marked] }), 'your-group');
  // Read-only in the catalog: Workplane can't fill it.
  assert.equal(deployTargetOf({ variables: [v('existing_resource_group_name', { readOnly: true })] }), 'own-group');
  assert.equal(deployTargetOf({ variables: [v('prefix'), v('region')] }), 'own-group');
  assert.equal(deployTargetOf({}), 'own-group');
  assert.deepEqual(resourceGroupInputs([v('resource_group_name'), v('use_existing_resource_group')]), { nameKeys: ['resource_group_name'], idKeys: [], useExistingKey: 'use_existing_resource_group' });
});

test('allowed groups: the Admin setting kept to the groups the deploy profile reaches, else Workplane’s own', () => {
  const config = { resourceGroupName: 'team-rg', deployAllowedResourceGroups: ['sandbox', 'team-rg'] };
  assert.deepEqual(allowedResourceGroups({}, config), ['team-rg']);
  assert.deepEqual(allowedResourceGroups({ deploy: { allowedResourceGroups: ['SANDBOX', 'team-rg', 'elsewhere'] } }, config), ['sandbox', 'team-rg']);
  assert.deepEqual(allowedResourceGroups({ deploy: { allowedResourceGroups: ['elsewhere'] } }, config), ['team-rg'], 'nothing reachable falls back to Workplane’s group');
  assert.deepEqual(allowedResourceGroups({}, {}), []);
  assert.deepEqual(parseGroupList('["a","b","a"]'), ['a', 'b']);
  assert.deepEqual(parseGroupList('a, b ,,bad<name>'), ['a', 'b']);
  assert.deepEqual(parseGroupList(''), []);
});

test('fill and lock: one allowed group locks the input; several make it a picker; use_existing is set true', () => {
  const item = { label: 'Web', variables: [v('prefix', { default: 'dev' }), v('resource_group_name', { default: 'Default' }), v('use_existing_resource_group', { default: false })] };
  const one = withResourceGroupPolicy(item, ['team-rg']);
  assert.equal(one.deployTarget, 'your-group');
  assert.equal(one.deployTargetLabel, 'Deploys to your group');
  const rg = one.variables.find((x) => x.key === 'resource_group_name');
  assert.equal(rg.default, 'team-rg');
  assert.equal(rg.readOnly, true);
  assert.equal(rg.resourceGroupLocked, true);
  assert.equal(one.variables.find((x) => x.key === 'use_existing_resource_group').default, true);
  const many = withResourceGroupPolicy(item, ['team-rg', 'sandbox']);
  const pick = many.variables.find((x) => x.key === 'resource_group_name');
  assert.equal(pick.readOnly, false);
  assert.deepEqual(pick.options.map((o) => o.value), ['team-rg', 'sandbox']);
  const own = withResourceGroupPolicy({ label: 'LZ', variables: [v('prefix')] }, ['team-rg']);
  assert.equal(own.deployTargetLabel, 'No team resource group input · Admins only');
  assert.equal(own.allowedResourceGroups, undefined);
});

test('reject: any other group is refused with a clear message; members cannot start own-group templates', () => {
  const item = withResourceGroupPolicy({ label: 'Web', variables: [v('existing_resource_group_name'), v('use_existing_resource_group')] }, ['team-rg', 'sandbox']);
  const allowed = ['team-rg', 'sandbox'];
  assert.deepEqual(enforceResourceGroup(item, { allowed }).fill, { existing_resource_group_name: 'team-rg', use_existing_resource_group: true });
  assert.equal(enforceResourceGroup(item, { allowed, chosen: 'sandbox' }).fill.existing_resource_group_name, 'sandbox');
  assert.equal(enforceResourceGroup(item, { allowed, inputs: { existing_resource_group_name: 'Sandbox' } }).group, 'sandbox');
  const out = enforceResourceGroup(item, { allowed, inputs: { existing_resource_group_name: 'team-rg', prefix: 'x' } });
  assert.deepEqual(out.rest, { prefix: 'x' }, 'resource group keys never reach the other inputs');
  assert.throws(() => enforceResourceGroup(item, { allowed, chosen: 'prod' }), (e) => e.statusCode === 400 && /team-rg, sandbox, set by your Admins/.test(e.message));
  assert.throws(() => enforceResourceGroup(item, { allowed, inputs: { existing_resource_group_name: 'prod' } }), (e) => e.statusCode === 400);
  assert.throws(() => enforceResourceGroup(item, { allowed, chosen: 'team-rg', inputs: { existing_resource_group_name: 'sandbox' } }), (e) => e.statusCode === 400);
  assert.throws(() => enforceResourceGroup(item, { allowed, inputs: { use_existing_resource_group: false } }), /existing resource group/);
  const own = { label: 'LZ', variables: [v('prefix')] };
  assert.throws(() => enforceResourceGroup(own, { allowed, role: 'user' }), (e) => e.statusCode === 403 && /only Admins/.test(e.message));
  const adminOwn = enforceResourceGroup(own, { allowed, role: 'admin' });
  assert.equal(adminOwn.adminsOnly, true, 'Admins-only: created without the deploy profile');
  assert.match(adminOwn.warning, /Default group.*finish in IBM Cloud Projects and deploy it with your own access/);
});

test('setting: a fleet key, valid console.json, written to the repo only when set', () => {
  assert.ok(FLEET_KEYS.includes('deploy.allowedResourceGroups'));
  assert.deepEqual(validate(CONSOLE_SCHEMA.properties.deploy, { allowedResourceGroups: ['team-rg', 'sandbox'] }), []);
  assert.ok(validate(CONSOLE_SCHEMA.properties.deploy, { allowedResourceGroups: ['bad<name>'] }).length);
  assert.equal(consoleJsonFromConfig({ deploy: { allowedResourceGroups: [] } }).deploy, undefined);
  assert.deepEqual(consoleJsonFromConfig({ deploy: { allowedResourceGroups: ['sandbox'] } }).deploy, { allowedResourceGroups: ['sandbox'] });
  assert.deepEqual(configPatchFromConsoleJson({ title: 'x', deploy: { allowedResourceGroups: ['sandbox'] } }).deploy, { allowedResourceGroups: ['sandbox'] });
  assert.deepEqual(configPatchFromConsoleJson({ title: 'x' }).deploy, { allowedResourceGroups: [] });
});

const ADMIN = 'admin@corp.example';
const USER = 'user@corp.example';
const WEB = { id: 'web', name: 'web', label: 'Web app', flavor: 'Standard', variables: [{ key: 'prefix', default: 'dev' }, { key: 'existing_resource_group_name', default: 'Default' }, { key: 'use_existing_resource_group', type: 'boolean', default: false }] };
const LZ = { id: 'lz', name: 'lz', label: 'Landing zone', flavor: 'Standard', variables: [{ key: 'prefix', default: 'lz' }] };

test('server: deploys fill and lock the allowed group, refuse others before IBM Cloud Projects, and label templates', async () => {
  const sent = [];
  const projectsService = { listProjects: async () => [], createProject: async (body) => (sent.push(body), { id: `p${sent.length}`, name: body.name, outputs: [] }) };
  const srv = await startServer({ ...PROD_ENV, RESOURCE_GROUP_NAME: 'team-rg', DEPLOY_ALLOWED_RESOURCE_GROUPS: '["sandbox"]' }, { iamService: fakeIamService(), projectsService });
  const call = async (who, method, pathname, body) => {
    const res = await fetch(`${srv.baseUrl}${pathname}`, { method, headers: { Cookie: srv.cookieFor(who, who === ADMIN ? 'admin' : 'user'), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  try {
    await srv.store.updateConfig({ teamCatalogDAs: [WEB, LZ] });
    const me = await call(USER, 'GET', '/api/me');
    assert.equal(me.status, 200, JSON.stringify(me.data));
    assert.deepEqual(me.data.deployResourceGroups, { allowed: ['team-rg'], available: ['team-rg', 'sandbox'] });

    const cat = (await call(USER, 'GET', '/api/catalog')).data;
    const web = cat.privateOfferings.find((o) => o.id === 'web');
    const lz = cat.privateOfferings.find((o) => o.id === 'lz');
    assert.equal(web.deployTargetLabel, 'Deploys to your group');
    assert.deepEqual(web.allowedResourceGroups, ['team-rg']);
    assert.equal(web.variables.find((x) => x.key === 'existing_resource_group_name').default, 'team-rg');
    assert.equal(lz.deployTargetLabel, 'No team resource group input · Admins only');

    // Filled with Workplane's group (even though the template's default is "Default"), use_existing set.
    let res = await call(USER, 'POST', '/api/projects', { name: 'web-dev', offeringId: 'web', inputs: {} });
    assert.equal(res.status, 201, JSON.stringify(res.data));
    assert.deepEqual(sent[0].inputs, { existing_resource_group_name: 'team-rg', use_existing_resource_group: true });

    // Not allowed yet, or never reachable: refused, nothing reaches IBM Cloud Projects.
    for (const body of [{ resourceGroup: 'sandbox' }, { inputs: { existing_resource_group_name: 'prod' } }]) {
      res = await call(USER, 'POST', '/api/projects', { name: 'web-x', offeringId: 'web', ...body });
      assert.equal(res.status, 400);
      assert.match(res.data.error, /the team-rg resource group, set by your Admins/);
    }
    assert.equal(sent.length, 1);

    // Members can't start a template that creates its own group; Admins can, with a warning.
    res = await call(USER, 'POST', '/api/projects', { name: 'lz-dev', offeringId: 'lz' });
    assert.equal(res.status, 403);
    assert.equal(sent.length, 1);
    res = await call(ADMIN, 'POST', '/api/projects', { name: 'lz-dev', offeringId: 'lz' });
    assert.equal(res.status, 201);
    assert.match(res.data.warning, /makes its own resource group or uses the account's Default group/);
    assert.equal(sent.at(-1).useDeployProfile, false, 'Admins-only templates never get the deploy profile');
    assert.match(res.data.project.finishInProjects.text, /Finish in IBM Cloud Projects: deploy with your own access/);

    // Admins pick only groups the deploy profile can reach; then members may choose among them.
    res = await call(ADMIN, 'PUT', '/api/config', { deploy: { allowedResourceGroups: ['prod'] } });
    assert.equal(res.status, 400);
    assert.match(res.data.error, /deploy_allowed_resource_groups/);
    res = await call(ADMIN, 'PUT', '/api/config', { deploy: { allowedResourceGroups: ['team-rg', 'sandbox'] } });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    res = await call(USER, 'POST', '/api/projects', { name: 'web-sb', offeringId: 'web', resourceGroup: 'sandbox' });
    assert.equal(res.status, 201);
    assert.equal(sent.at(-1).inputs.existing_resource_group_name, 'sandbox');
    const log = await srv.store.getAuditLog(20);
    assert.ok(log.some((e) => e.action === 'project-create' && /in resource group sandbox/.test(e.detail)));
  } finally {
    await srv.close();
  }
});

test('UI and MCP: the locked field, tile labels, Customize section and the MCP resource_group argument', async () => {
  const fs = await import('node:fs/promises');
  const app = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /`Deploys go to \$\{g\}, set by your Admins\.`/);
  assert.match(app, /text: 'Deploys to your group', why:/);
  assert.match(app, /text: 'No team resource group input · Admins only', why:/);
  assert.match(app, /settingsAccordion\('Deploys: resource groups'/);
  assert.match(app, /resourceGroup: rgField\.value\(\)/);
  const { WRITE_TOOL_DEFINITIONS } = await import('../src/agentActions.js');
  const start = WRITE_TOOL_DEFINITIONS.find((t) => t.name === 'start_project_from_team_catalog');
  assert.ok(start.inputSchema.properties.resource_group);
});
