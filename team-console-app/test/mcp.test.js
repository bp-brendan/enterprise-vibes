import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { buildLlmsTxt, createMcpHandler } from '../src/mcp.js';
import { createCatalogService } from '../src/services/ibmCatalog.js';
import { createProjectsService } from '../src/services/ibmProjects.js';
import { createStatusService } from '../src/services/ibmStatus.js';
import { createStore } from '../src/store.js';

test('MCP exposes all 14 tools and 4 resource families', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tc-mcp-'));
  try {
    const config = loadConfig({ STORAGE_MODE: 'local', DATA_DIR: dir, DEMO_MODE: 'true' });
    const store = createStore(config);
    const projectsService = createProjectsService(config);
    const catalogService = createCatalogService(config);
    const statusService = createStatusService(config, { projectsService });
    const mcp = createMcpHandler({ store, projectsService, catalogService, statusService, config });

    const toolsList = await mcp.handlePayload({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    const toolNames = toolsList.result.tools.map((t) => t.name);
    assert.deepEqual(toolNames, [
      'list_projects_and_exports',
      'get_project_outputs',
      'get_project_resources',
      'get_project_architecture',
      'get_recent_activity',
      'get_ibm_cloud_status',
      'list_team_catalog',
      'list_team_apps_and_shortcuts',
      'list_team_skills',
      'get_team_skill',
      'get_team_notes',
      'get_urgent_status',
      'get_team_repo',
      'list_config_history'
    ]);

    for (const [id, name, args] of [
      [2, 'list_projects_and_exports', {}],
      [3, 'get_project_outputs', { project_id: 'proj-radio' }],
      [4, 'list_team_catalog', {}],
      [5, 'list_team_apps_and_shortcuts', {}],
      [6, 'list_team_skills', {}],
      [7, 'get_team_skill', { name: 'team-da-architect' }],
      [8, 'get_team_notes', {}],
      [9, 'get_urgent_status', {}]
    ]) {
      const resp = await mcp.handlePayload({
        jsonrpc: '2.0',
        id,
        method: 'tools/call',
        params: { name, arguments: args }
      });
      assert.equal(resp.result.isError, false);
      assert.ok(resp.result.content[0].text.length > 5);
    }

    const resList = await mcp.handlePayload({ jsonrpc: '2.0', id: 10, method: 'resources/list' });
    const uris = resList.result.resources.map((r) => r.uri);
    assert.ok(uris.includes('team://config'));
    assert.ok(uris.includes('team://projects'));
    assert.ok(uris.includes('team://notes'));
    assert.ok(uris.includes('team://skills/team-da-architect'));

    const skillRes = await mcp.handlePayload({
      jsonrpc: '2.0',
      id: 11,
      method: 'resources/read',
      params: { uri: 'team://skills/onboard-teammate' }
    });
    assert.match(skillRes.result.contents[0].text, /Onboard a teammate/);

    const llms = buildLlmsTxt('https://console.example.app', config);
    assert.match(llms, /https:\/\/console\.example\.app\/mcp/);
    assert.match(llms, /team:\/\/skills\/<name>/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});
