import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { loadConfig } from '../src/config.js';
import { createMcpHandler } from '../src/mcp.js';
import { createAppIdUiService } from '../src/services/ibmAppId.js';
import { createCatalogService } from '../src/services/ibmCatalog.js';
import { createIamService } from '../src/services/ibmIam.js';
import { createProjectsService } from '../src/services/ibmProjects.js';
import { createStatusService } from '../src/services/ibmStatus.js';
import { createWatsonxService } from '../src/services/watsonx.js';
import { createStore } from '../src/store.js';
import { fakeIamService, jsonResponse, makeTempDir, offlineFetch, PROD_ENV, startServer } from './helpers.js';

const SAMPLE_PROJECT_NAMES = /prod-internal-radio|dev-sandbox-vpc|stage-analytics-lake|team-ai-gateway|edge-observability-hub|retail-platform-prod/;
const noIam = { isConfigured: () => false, getAccessToken: async () => { throw new Error('no IAM'); } };
const liveIam = { isConfigured: () => true, getAccessToken: async () => 'iam-tok' };

test('Projects without IAM outside demo mode is an honest error, never sample projects', async () => {
  const svc = createProjectsService(loadConfig({ DEMO_MODE: 'false' }), { iamClient: noIam });
  await assert.rejects(svc.listProjects(), (err) => {
    assert.equal(err.statusCode, 503);
    assert.equal(err.code, 'projects_unavailable');
    assert.match(err.message, /Can't reach IBM Cloud Projects right now/);
    return true;
  });
  await assert.rejects(svc.createProject({ name: 'new-project' }), { code: 'projects_unavailable' });
});

test('a failing Projects API is reported, not swallowed into an empty list', async () => {
  const svc = createProjectsService(loadConfig({ DEMO_MODE: 'false' }), {
    iamClient: liveIam,
    fetchImpl: async () => new Response('boom', { status: 500 })
  });
  await assert.rejects(svc.listProjects(), { code: 'projects_unavailable' });
});

test('a working Projects API returns only the real projects', async () => {
  const svc = createProjectsService(loadConfig({ DEMO_MODE: 'false', RESOURCE_GROUP_ID: 'rg-team' }), {
    iamClient: liveIam,
    fetchImpl: async (url) => {
      if (url.includes('/configs')) {
        return jsonResponse({ configs: [{ name: 'cfg', state: 'deployed', outputs: [{ name: 'app_url', value: 'https://a.example' }] }] });
      }
      return jsonResponse({ projects: [{ id: 'p-1', location: 'eu-de', resource_group_id: 'rg-team', definition: { name: 'real-project' } }] });
    }
  });
  const projects = await svc.listProjects();
  assert.deepEqual(projects.map((p) => p.name), ['real-project']);
  assert.equal(projects[0].statusTone, 'green');
  assert.equal(projects[0].region, 'eu-de');
});

test('demo mode still shows the sample projects', async () => {
  const projects = await createProjectsService(loadConfig({ DEMO_MODE: 'true' })).listProjects();
  assert.equal(projects.length, 6);
  assert.match(projects.map((p) => p.name).join(' '), SAMPLE_PROJECT_NAMES);
});

test('HTTP: /api/projects is 503 with a code, and status pulse says so, without sample data', async () => {
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService() });
  try {
    const cookie = srv.cookieFor('user@corp.example');
    const res = await fetch(`${srv.baseUrl}/api/projects`, { headers: { Cookie: cookie } });
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.equal(body.code, 'projects_unavailable');
    assert.deepEqual(body.projects, []);

    const statusText = await (await fetch(`${srv.baseUrl}/api/status?scenario=healthy`, { headers: { Cookie: cookie } })).text();
    const status = JSON.parse(statusText);
    assert.equal(status.scenario, 'live', 'the demo scenario switch is ignored outside demo mode');
    assert.ok(status.blocks.some((b) => b.id === 'projects-unavailable'));
    assert.doesNotMatch(statusText, SAMPLE_PROJECT_NAMES);

    const workspace = await (await fetch(`${srv.baseUrl}/WORKSPACE.md`, { headers: { Cookie: cookie } })).text();
    assert.doesNotMatch(workspace, SAMPLE_PROJECT_NAMES);
  } finally {
    await srv.close();
  }
});

test('IAM team service outside demo mode never returns or trusts sample people', async () => {
  const iam = createIamService(loadConfig({ ...PROD_ENV, ACCOUNT_ID: 'acct-1' }), { iamClient: noIam });
  await assert.rejects(iam.listTeam(), { statusCode: 503 });
  await assert.rejects(iam.listAccountUsers(), { statusCode: 503 });
  await assert.rejects(iam.addMember({ email: 'samira@workplane.example' }), { statusCode: 503 });
  await assert.rejects(iam.setMemberRole('IBMid-6620003PR', 'admin'), { statusCode: 503 });
  await assert.rejects(iam.removeMember('IBMid-6620003PR'), { statusCode: 503 });
  // The demo admin's email must not resolve to anything in production.
  assert.equal(await iam.resolveMembership('alex@workplane.example'), 'none');
});

test('watsonx.ai outside demo mode answers with an honest error, not a sample reply', async () => {
  const dir = await makeTempDir('tc-wx-off-');
  try {
    const cfg = loadConfig({ STORAGE_MODE: 'local', DATA_DIR: dir, DEMO_MODE: 'false' });
    assert.equal(cfg.watsonxMock, false);
    const store = createStore(cfg);
    const wx = createWatsonxService(cfg, { iamClient: noIam, store, fetchImpl: offlineFetch });
    await assert.rejects(
      wx.chat({ prompt: 'Summarize project outputs', email: 'user@corp.example', contextData: { consoleConfig: await store.getConfig() } }),
      (err) => err.statusCode === 503 && err.code === 'watsonx_unavailable'
    );
    assert.equal((await store.getTokenUsage()).totalTokens, 0);
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('a fresh real deploy starts with empty team notes and no sample pins', async () => {
  const dir = await makeTempDir('tc-fresh-');
  try {
    const store = createStore(loadConfig({ STORAGE_MODE: 'local', DATA_DIR: dir, DEMO_MODE: 'false' }));
    const notes = await store.getNotes();
    assert.equal(notes.markdown, '');
    assert.equal(notes.updatedBy, '');
    const cfg = await store.getConfig();
    assert.deepEqual(cfg.pinnedOutputs, {});
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('Team catalog reports an unreachable private catalog instead of hiding it', async () => {
  const cfg = loadConfig({ DEMO_MODE: 'false', TEAM_CATALOG_ID: 'cat-1' });
  const catalog = await createCatalogService(cfg, { iamClient: noIam, fetchImpl: offlineFetch }).getTeamCatalog();
  assert.deepEqual(catalog.privateOfferings, []);
  assert.match(catalog.privateOfferingsError, /Can't reach your team catalog/);

  const noCatalog = await createCatalogService(loadConfig({ DEMO_MODE: 'false' }), { iamClient: noIam, fetchImpl: offlineFetch }).getTeamCatalog();
  assert.equal(noCatalog.privateOfferingsError, null);
});

test('sign-in page sync without App ID access says so, and does not claim demo mode', async () => {
  const svc = createAppIdUiService(loadConfig({ DEMO_MODE: 'false' }), { iamClient: noIam });
  const result = await svc.applyLoginUi({ headerColor: '#0f62fe', tabTitle: 'Team', footnote: '' });
  assert.equal(result.synced, false);
  assert.equal(result.mode, 'not-configured');
  assert.doesNotMatch(result.message, /demo/i);
});

test('Status pulse on a fresh deploy with no projects and no notices says "No projects yet", neither good nor bad', async () => {
  const cfg = loadConfig({ DEMO_MODE: 'false', DISABLE_LIVE_STATUS_FETCH: 'true' });
  const pulse = await createStatusService(cfg, { projectsService: { listProjects: async () => [] } }).getStatusPulse({ apps: [], appsCount: 12 });
  assert.deepEqual(pulse.blocks, [{ id: 'no-projects', tone: 'neutral', badge: 'No projects yet', text: '', actionType: 'start-project' }]);
  assert.deepEqual(pulse.counts, { urgent: 0, attention: 0, healthy: 0 });
});

test('MCP reports unreachable Projects as a tool error', async () => {
  const dir = await makeTempDir('tc-mcp-off-');
  try {
    const config = loadConfig({ STORAGE_MODE: 'local', DATA_DIR: dir, DEMO_MODE: 'false', DISABLE_LIVE_STATUS_FETCH: 'true' });
    const store = createStore(config);
    // Seed the store first so no background writes outlive the temp dir when the tool call fails fast.
    await store.getConfig();
    const projectsService = createProjectsService(config, { iamClient: noIam });
    const mcp = createMcpHandler({
      store,
      projectsService,
      catalogService: createCatalogService(config, { fetchImpl: offlineFetch }),
      statusService: createStatusService(config, { projectsService }),
      config
    });
    const resp = await mcp.handlePayload({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_projects_and_exports', arguments: {} } });
    assert.equal(resp.result.isError, true);
    assert.match(resp.result.content[0].text, /Can't reach IBM Cloud Projects/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});
