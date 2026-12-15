import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { loadConfig } from '../src/config.js';
import { createStore } from '../src/store.js';
import { createProjectsService } from '../src/services/ibmProjects.js';
import { BREVITY_INSTRUCTION, DEFAULT_MAX_TOKENS, DETAIL_MAX_TOKENS, buildWorkspaceContext, createWatsonxService } from '../src/services/watsonx.js';
import { PROD_ENV, fakeIamService, makeTempDir, startServer } from './helpers.js';

const DIAGRAM_CAPTION = 'Enterprise Vibes Clubhouse Quickstart: what you get';
const DIAGRAM_URL = 'https://raw.githubusercontent.com/bp-brendan/enterprise-vibes/main/reference-architectures/enterprise-vibes-quickstart.svg';

const APPS = [
  { id: 'inc-app', name: 'Included Tool', url: 'https://cloud.ibm.com/inc', visibility: 'included' },
  { id: 'exc-app', name: 'Excluded Tool', url: 'https://cloud.ibm.com/exc', visibility: 'excluded' },
  { id: 'opt-app', name: 'Optional Tool', url: 'https://cloud.ibm.com/opt', visibility: 'available' }
];

async function mcpCall(srv, name, args = {}, call = {}) {
  const resp = await srv.mcp.handlePayload({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, call);
  return resp.result.content[0].text;
}

test('AI context: apps by visibility, personal pins only in session docs, projects, pinned outputs and diagrams', async () => {
  const demoProjects = createProjectsService(loadConfig({ DEMO_MODE: 'true', STORAGE_MODE: 'local' }));
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService(), projectsService: demoProjects });
  try {
    const admin = srv.cookieFor('admin@corp.example', 'admin');
    const user = srv.cookieFor('user@corp.example');
    const put = (url, body, cookie = admin, method = 'PUT') =>
      fetch(`${srv.baseUrl}${url}`, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(body) });

    assert.equal((await put('/api/config', { apps: APPS })).status, 200);
    assert.equal((await put('/api/me/app-prefs', { optionalAppIds: ['opt-app'] }, user)).status, 200);
    assert.equal((await put('/api/config/pinned-outputs', { projectId: 'proj-radio', outputKey: 'cos_bucket', pinned: true })).status, 200);
    assert.equal((await put('/api/catalog/team-das', { id: 'da-enterprise-vibes', name: 'enterprise-vibes' }, admin, 'POST')).status, 201);

    // Session doc for the user: team visibility plus their own pin.
    const agentsMd = await (await fetch(`${srv.baseUrl}/AGENTS.md`, { headers: { Cookie: user } })).text();
    assert.match(agentsMd, /Included Tool \[Included\]/);
    assert.match(agentsMd, /Excluded Tool \[Excluded\]/);
    assert.match(agentsMd, /Optional Tool \[Available · pinned by you\]/);
    assert.match(agentsMd, /Your Home order: Included Tool, Optional Tool/);
    assert.match(agentsMd, /prod-internal-radio/);
    assert.match(agentsMd, /`cos_bucket`: `prod-radio-media-us-south` \(pinned\)/);
    // The diagram shows for the project (deployed from Enterprise Vibes) and the team catalog item.
    const diagramHits = agentsMd.split(DIAGRAM_CAPTION).length - 1;
    assert.ok(diagramHits >= 2, 'diagram caption for the project and the team catalog item');
    assert.ok(agentsMd.includes(DIAGRAM_URL));

    const workspaceMd = await (await fetch(`${srv.baseUrl}/WORKSPACE.md`, { headers: { Cookie: user } })).text();
    assert.match(workspaceMd, /Excluded Tool \[Excluded\]/);
    assert.ok(workspaceMd.includes(DIAGRAM_URL));

    // MCP is team-level: visibility, never anyone's pins. Excluded apps only for an Admin's key, like the UI.
    const adminCall = { session: { isBrowser: true, role: 'admin', email: 'admin@corp.example' } };
    const appsJson = JSON.parse(await mcpCall(srv, 'list_team_apps_and_shortcuts', {}, adminCall));
    assert.equal(appsJson.apps.find((a) => a.id === 'exc-app').visibility, 'excluded');
    assert.ok(appsJson.apps.every((a) => !('pinnedByYou' in a)));
    const memberApps = JSON.parse(await mcpCall(srv, 'list_team_apps_and_shortcuts'));
    assert.equal(memberApps.apps.find((a) => a.id === 'exc-app'), undefined);
    const mcpAgents = await srv.mcp.handlePayload({ jsonrpc: '2.0', id: 2, method: 'resources/read', params: { uri: 'team://docs/AGENTS.md' } });
    assert.doesNotMatch(mcpAgents.result.contents[0].text, /pinned by you|Your Home order/);

    const projectsText = await mcpCall(srv, 'list_projects_and_exports');
    assert.ok(projectsText.includes(DIAGRAM_CAPTION) && projectsText.includes(DIAGRAM_URL));
    assert.match(projectsText, /"pinnedKeys": \[\s*[^\]]*"cos_bucket"/);
    const catalogText = await mcpCall(srv, 'list_team_catalog');
    assert.ok(catalogText.includes(DIAGRAM_CAPTION) && catalogText.includes(DIAGRAM_URL));
  } finally {
    await srv.close();
  }
});

test('Ask context labels Included and Excluded apps and the person’s pins, and stays brief', async () => {
  const consoleConfig = { title: 'Team', assistantName: 'Helper', apps: APPS, pinnedOutputs: { p1: ['url'] } };
  const projects = [{ id: 'p1', name: 'alpha-project', region: 'us-south', statusLabel: 'Deployed', configCount: 1, outputs: [{ key: 'url', value: 'https://a.example' }] }];
  const ctx = { consoleConfig, projects, skills: [], notes: { markdown: 'Be kind.' }, statusPulse: { blocks: [] }, prefs: { optionalAppIds: ['opt-app'], appOrder: [] } };

  const brief = await buildWorkspaceContext({ teamName: 'Team' }, ctx, 'Which app should I use?');
  assert.ok(brief.includes(BREVITY_INSTRUCTION));
  assert.match(brief, /Included Tool \[Included\]/);
  assert.match(brief, /Excluded Tool \[Excluded\]/);
  assert.match(brief, /Optional Tool \[Available · pinned by you\]/);
  assert.match(brief, /alpha-project \(us-south, Deployed\)/);
  assert.doesNotMatch(brief, /a\.example/, 'outputs only when the question is about projects');

  const detailed = await buildWorkspaceContext({ teamName: 'Team' }, ctx, 'What are the outputs of my projects?');
  assert.match(detailed, /`url`: `https:\/\/a\.example` \(pinned\)/);
});

test('Ask uses a 400-token answer limit by default and more for "More detail"', async () => {
  const bodies = [];
  const fetchImpl = async (_url, init) => {
    bodies.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ choices: [{ message: { content: 'Short answer.' } }], usage: { prompt_tokens: 50, completion_tokens: 3 } }), { status: 200 });
  };
  const dir = await makeTempDir('tc-wx-');
  const store = createStore(loadConfig({ STORAGE_MODE: 'local', DATA_DIR: dir }));
  const cfg = { teamName: 'Team', watsonxEnabled: true, watsonxMock: false, watsonxProjectId: 'proj', watsonxUrl: 'https://wx.example', watsonxModelId: 'ibm/granite' };
  const wx = createWatsonxService(cfg, { iamClient: { isConfigured: () => true, getAccessToken: async () => 'tok' }, store, fetchImpl });
  const contextData = { consoleConfig: { apps: [], aiMonthlyTokensPerPerson: 0 }, projects: [], skills: [], notes: {}, statusPulse: { blocks: [] } };

  const first = await wx.chat({ prompt: 'Hi', contextData, email: 'user@corp.example' });
  assert.equal(bodies[0].parameters.max_tokens, DEFAULT_MAX_TOKENS);
  assert.equal(DEFAULT_MAX_TOKENS, 400);
  assert.ok(bodies[0].messages[0].content.includes(BREVITY_INSTRUCTION));
  assert.ok(first.actions.some((a) => a.type === 'more-detail'));

  const second = await wx.chat({ prompt: 'Hi', contextData, email: 'user@corp.example', detail: true });
  assert.equal(bodies[1].parameters.max_tokens, DETAIL_MAX_TOKENS);
  assert.ok(second.usage, 'the per-person meter is updated from the model-reported usage');
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

const PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test('Customize: saving the logo or accent color updates the console config and the sign-in sync together', async () => {
  const synced = [];
  const appIdUiService = { applyLoginUi: async (ui) => (synced.push(ui), { synced: true, mode: 'live', message: 'ok' }) };
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService(), appIdUiService });
  try {
    const admin = srv.cookieFor('admin@corp.example', 'admin');
    const before = await srv.store.getConfig();
    const tokens = structuredClone(before.tokens);
    tokens.light['--tc-accent-blue'] = '#8a3ffc';
    const res = await fetch(`${srv.baseUrl}/api/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: admin },
      body: JSON.stringify({ brandIcon: 'custom', customBrandIconUrl: PNG_1PX, tokens, loginLogoDataUrl: PNG_1PX })
    });
    assert.equal(res.status, 200);
    const saved = await srv.store.getConfig();
    assert.equal(saved.customBrandIconUrl, PNG_1PX);
    assert.equal(saved.tokens.light['--tc-accent-blue'], '#8a3ffc');
    assert.equal(saved.loginUi.headerColor, '#8a3ffc');
    assert.equal(saved.loginUi.logoDataUrl, PNG_1PX);
    assert.equal(synced.length, 1);
    assert.equal(synced[0].headerColor, '#8a3ffc');
    assert.equal(synced[0].logoDataUrl, PNG_1PX);

    // The other way round: the sign-in color is the console accent too.
    const res2 = await fetch(`${srv.baseUrl}/api/login-ui`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: admin },
      body: JSON.stringify({ headerColor: '#0043ce' })
    });
    assert.equal(res2.status, 200);
    assert.equal((await srv.store.getConfig()).tokens.light['--tc-accent-blue'], '#0043ce');
    assert.equal(synced.at(-1).headerColor, '#0043ce');
  } finally {
    await srv.close();
  }
});
