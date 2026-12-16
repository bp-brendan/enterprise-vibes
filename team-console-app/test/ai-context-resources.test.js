import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { loadConfig } from '../src/config.js';
import { createStore } from '../src/store.js';
import { createProjectsService } from '../src/services/ibmProjects.js';
import { createStatusService } from '../src/services/ibmStatus.js';
import { createCatalogService } from '../src/services/ibmCatalog.js';
import { createMcpHandler } from '../src/mcp.js';
import { activityForAgents, buildTeamContextMd, redactForAgents } from '../src/context.js';
import { buildWorkspaceContext } from '../src/services/watsonx.js';
import { jsonResponse, makeTempDir, offlineFetch } from './helpers.js';

const PROJECTS = [{ id: 'p1', name: 'payments-prod', region: 'us-south', statusLabel: 'Failed', configCount: 1, outputs: [] }];
const RESOURCES = {
  p1: {
    id: 'p1',
    configs: [
      {
        id: 'c1',
        name: 'app',
        state: 'deploy_failed',
        lastDeploy: { result: 'failed', at: '2026-12-14T08:00:00Z' },
        needsAttention: ['Deploy failed'],
        resources: [{ type: 'ibm_code_engine_app', name: 'pay-app', crn: 'crn:v1:bluemix:public:codeengine:us-south:a/x::pay::', region: 'us-south', status: 'tainted' }],
        resourceCount: 1
      }
    ]
  }
};
const IBM_STATUS = {
  available: true,
  ageSeconds: 42,
  notices: [{ kind: 'degradation', title: 'Code Engine degraded in us-south', url: 'https://cloud.ibm.com/status', regions: ['us-south'], affects: [{ project: 'payments-prod', region: 'us-south' }] }],
  unrelatedHidden: 2
};

test('context: resources, IBM Cloud status and activity sections, with "unavailable" instead of invented data', () => {
  const md = buildTeamContextMd({
    projects: PROJECTS,
    resources: RESOURCES,
    ibmStatus: IBM_STATUS,
    recentActivity: [{ at: '2026-12-14T09:00:00Z', action: 'broadcast-post', actor: 'ana@corp.example', detail: 'Posted a broadcast; token tc_mcp_abc123 shown' }]
  });
  assert.match(md, /## Deployed resources/);
  assert.match(md, /payments-prod\*\* \/ app \(Deploy failed, last deploy failed 2026-12-14 08:00 UTC\)/);
  assert.match(md, /ibm_code_engine_app `pay-app` \(us-south, tainted\)/);
  assert.match(md, /## IBM Cloud status/);
  assert.match(md, /cached 42s ago/);
  assert.match(md, /affects payments-prod, us-south/);
  assert.match(md, /2 more notices unrelated/);
  assert.match(md, /## Recent team changes/);
  assert.doesNotMatch(md, /ana@corp\.example|tc_mcp_abc123/);

  const down = buildTeamContextMd({
    projects: PROJECTS,
    resources: { p1: { id: 'p1', unavailable: true, configs: [] } },
    ibmStatus: { available: false, reason: 'IBM Cloud status feed unavailable right now.', notices: [] },
    recentActivity: null,
    projectsUnavailable: "Can't reach IBM Cloud Projects right now."
  });
  assert.match(down, /payments-prod\*\*: resources unavailable right now/);
  assert.match(down, /## IBM Cloud status\n- Unavailable: IBM Cloud status feed unavailable/);
  assert.match(down, /Activity log unavailable right now/);
  assert.match(down, /IBM Cloud Projects unavailable right now/);

  // Missing data: no section at all, never an empty or made-up one.
  const none = buildTeamContextMd({ projects: PROJECTS });
  assert.doesNotMatch(none, /## Deployed resources|## IBM Cloud status/);
});

test('redaction and activity scope filtering', () => {
  assert.equal(redactForAgents('mail bob@x.io key ghp_abcdefghijklmnopqrstuvwxyz'), 'mail [email hidden] key [token hidden]');
  const entries = [
    { at: '2026-12-14T09:00:00Z', action: 'deploy-config', actor: 'Ana', detail: 'Deployed config app' },
    { at: '2026-12-14T10:00:00Z', action: 'edit', actor: 'Bo', detail: 'Updated team notes' },
    { at: '2026-12-14T11:00:00Z', action: 'broadcast-clear', actor: 'Cy', detail: 'Cleared the broadcast' }
  ];
  const all = activityForAgents(entries);
  assert.deepEqual(all.map((e) => e.actor), ['Cy', 'Bo', 'Ana'], 'newest first');
  const scoped = activityForAgents(entries, { scope: { projects: false, notes: false, skills: true } });
  assert.deepEqual(scoped.map((e) => e.action), ['broadcast-clear']);
  assert.equal(activityForAgents(entries, { since: '2026-12-14T09:30:00Z' }).length, 2);
});

test('skills get only the sections their SKILL.md declares (resources, IBM Cloud status, activity)', async () => {
  const data = { projects: PROJECTS, resources: RESOURCES, ibmStatus: IBM_STATUS, recentActivity: [{ at: '2026-12-14T09:00:00Z', action: 'edit', actor: 'Ana', detail: 'Changed apps' }], consoleConfig: { apps: [] } };
  const attention = await buildWorkspaceContext({}, data, '', { skill: { name: 'what-needs-attention', content: '## Uses\n- Deployed resources\n- IBM Cloud status: incidents and maintenance\n- Recent team changes' } });
  assert.match(attention, /## Deployed resources/);
  assert.match(attention, /## IBM Cloud status/);
  assert.match(attention, /## Recent team changes/);
  const note = await buildWorkspaceContext({}, data, '', { skill: { name: 'format-team-note', content: '## Uses\n- The pasted text' } });
  assert.doesNotMatch(note, /## Deployed resources|## IBM Cloud status|## Recent team changes/);
});

test('projects service: resources from the Projects API, marked unavailable when a call or the API fails', async () => {
  const demo = createProjectsService(loadConfig({ DEMO_MODE: 'true', STORAGE_MODE: 'local' }));
  const radio = await demo.getProjectResources('prod-internal-radio');
  assert.equal(radio.configs[0].lastDeploy.result, 'failed');
  assert.ok(radio.configs[0].resources.some((r) => r.type === 'ibm_code_engine_app' && r.region === 'us-south'));

  const iamClient = { isConfigured: () => true, getAccessToken: async () => 'tok' };
  let failResources = false;
  const fetchImpl = async (url) => {
    const u = String(url);
    if (u.endsWith('/v1/projects?limit=100')) return jsonResponse({ projects: [{ id: 'p1', definition: { name: 'payments-prod' }, location: 'us-south', resource_group_id: 'rg-team' }] });
    if (u.includes('/configs?limit=100')) return jsonResponse({ configs: [{ id: 'c1', definition: { name: 'app' }, state: 'deployed' }] });
    if (u.endsWith('/configs/c1/resources')) {
      return failResources
        ? new Response('nope', { status: 500 })
        : jsonResponse({ resources_count: 1, resources: [{ resource_crn: 'crn:v1:bluemix:public:codeengine:eu-de:a/acct::app1::', resource_name: 'app1', resource_type: 'ibm_code_engine_app' }] });
    }
    if (u.endsWith('/configs/c1')) return jsonResponse({ state: 'deployed', modified_at: '2026-12-14T07:00:00Z', last_deployed: { result: 'succeeded', job: { id: 'job-1' } } });
    return new Response('?', { status: 404 });
  };
  const live = createProjectsService(loadConfig({ STORAGE_MODE: 'local', DEMO_MODE: 'false', RESOURCE_GROUP_ID: 'rg-team' }), { iamClient, fetchImpl });
  const r = await live.getProjectResources('p1');
  assert.deepEqual(r.configs[0].lastDeploy, { result: 'succeeded', at: '2026-12-14T07:00:00Z' });
  assert.deepEqual(r.configs[0].resources[0], { type: 'ibm_code_engine_app', name: 'app1', crn: 'crn:v1:bluemix:public:codeengine:eu-de:a/acct::app1::', region: 'eu-de', status: 'active' });

  failResources = true;
  const fresh = createProjectsService(loadConfig({ STORAGE_MODE: 'local', DEMO_MODE: 'false', RESOURCE_GROUP_ID: 'rg-team' }), { iamClient, fetchImpl });
  assert.equal((await fresh.getProjectResources('p1')).configs[0].resourcesUnavailable, true);

  const down = createProjectsService(loadConfig({ STORAGE_MODE: 'local', DEMO_MODE: 'false', RESOURCE_GROUP_ID: 'rg-team' }), { iamClient, fetchImpl: offlineFetch });
  assert.equal((await down.getProjectResources('p1')).unavailable, true);
});

test('IBM Cloud status: team-affecting notices first, cache age, quiet when the feed is down', async () => {
  const demoCfg = loadConfig({ DEMO_MODE: 'true', STORAGE_MODE: 'local' });
  const projectsService = createProjectsService(demoCfg);
  const st = await createStatusService(demoCfg, { projectsService }).getIbmCloudStatus();
  assert.equal(st.available, true);
  assert.equal(st.notices[0].kind, 'degradation');
  assert.ok(st.notices[0].affects.some((a) => a.project === 'prod-internal-radio' && a.region === 'us-south'));
  assert.ok(Number.isFinite(st.ageSeconds));

  const liveCfg = loadConfig({ STORAGE_MODE: 'local', DEMO_MODE: 'false' });
  const down = await createStatusService(liveCfg, { projectsService, fetchImpl: offlineFetch }).getIbmCloudStatus({ projects: [] });
  assert.equal(down.available, false);
  const rss = '<rss><channel><item><title>Object Storage outage in Frankfurt</title><category>incident</category><pubDate>' + new Date().toUTCString() + '</pubDate></item></channel></rss>';
  const fetchRss = async () => new Response(rss, { status: 200, headers: { 'content-type': 'application/rss+xml' } });
  const up = await createStatusService(liveCfg, { projectsService, fetchImpl: fetchRss }).getIbmCloudStatus({ projects: [{ id: 'x', name: 'media', region: 'eu-de', outputs: [{ key: 'cos_bucket', value: 'b' }] }] });
  assert.deepEqual(up.notices[0].affects, [{ project: 'media', region: 'eu-de' }]);
  assert.deepEqual(up.notices[0].regions, ['eu-de']);
  assert.ok(up.notices[0].publishedAt);
});

test('MCP: get_project_resources, get_recent_activity and get_ibm_cloud_status follow scope and redact', async () => {
  const dir = await makeTempDir();
  try {
    const config = loadConfig({ STORAGE_MODE: 'local', DATA_DIR: dir, DEMO_MODE: 'true' });
    const store = createStore(config);
    const projectsService = createProjectsService(config);
    const statusService = createStatusService(config, { projectsService });
    const mcp = createMcpHandler({ store, projectsService, catalogService: createCatalogService(config, { fetchImpl: offlineFetch }), statusService, config });
    const call = async (name, args = {}) => (await mcp.handlePayload({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })).result;

    const res = JSON.parse((await call('get_project_resources', { project_id: 'prod-internal-radio' })).content[0].text);
    assert.ok(res.configs[0].resources.length > 0);

    await store.appendAudit({ action: 'deploy-config', actor: 'ana@corp.example', actorEmail: 'ana@corp.example', detail: 'Deployed config app in prod-internal-radio' });
    await store.appendAudit({ action: 'allowance-request', actor: 'bo@corp.example', detail: 'Asked for more AI tokens' });
    await store.appendAudit({ action: 'broadcast-post', actor: 'Cy', detail: 'Posted a Warning broadcast' });
    const act = JSON.parse((await call('get_recent_activity', { limit: 5 })).content[0].text);
    assert.equal(act.available, true);
    assert.deepEqual(act.entries.map((e) => e.action), ['broadcast-post', 'deploy-config'], 'a caller with no owner: team-wide changes, no Admin-only entries');
    assert.doesNotMatch(JSON.stringify(act), /@corp\.example/);

    const ibm = JSON.parse((await call('get_ibm_cloud_status')).content[0].text);
    assert.ok(ibm.notices[0].affects.length > 0);
    const urgent = JSON.parse((await call('get_urgent_status')).content[0].text);
    assert.ok(urgent.ibmCloud.affecting.length > 0);

    await store.updateConfig({ mcpScope: { projects: false } });
    const refused = await call('get_project_resources', { project_id: 'prod-internal-radio' });
    assert.equal(refused.isError, true);
    const actOff = JSON.parse((await call('get_recent_activity')).content[0].text);
    assert.deepEqual(actOff.entries.map((e) => e.action), ['broadcast-post']);
    const ibmOff = JSON.parse((await call('get_ibm_cloud_status')).content[0].text);
    assert.ok(ibmOff.notices.every((n) => n.affects.length === 0), 'no project names when projects are out of scope');
    const tools = (await mcp.handlePayload({ jsonrpc: '2.0', id: 2, method: 'tools/list' })).result.tools.map((t) => t.name);
    assert.ok(!tools.includes('get_project_resources') && tools.includes('get_recent_activity'));
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});
