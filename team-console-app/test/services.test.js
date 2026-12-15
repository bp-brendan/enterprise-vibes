import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { createCatalogService } from '../src/services/ibmCatalog.js';
import { createIamService } from '../src/services/ibmIam.js';
import { createProjectsService } from '../src/services/ibmProjects.js';
import { createStatusService } from '../src/services/ibmStatus.js';
import { createWatsonxService } from '../src/services/watsonx.js';
import { createStore } from '../src/store.js';

test('status pulse returns alerts vs healthy scenarios cleanly', async () => {
  const cfg = loadConfig({ DEMO_MODE: 'true' });
  const projectsService = createProjectsService(cfg);
  const statusService = createStatusService(cfg, { projectsService });

  const alerts = await statusService.getStatusPulse({ appsCount: 9, scenario: 'alerts' });
  assert.equal(alerts.blocks.some((b) => b.tone === 'red'), true);
  assert.equal(alerts.blocks.some((b) => b.tone === 'yellow'), true);
  assert.equal(alerts.blocks.some((b) => b.tone === 'green'), true);

  const healthy = await statusService.getStatusPulse({ appsCount: 9, scenario: 'healthy' });
  assert.equal(healthy.blocks.length, 1);
  assert.equal(healthy.blocks[0].tone, 'green');
});

test('demo IAM service promotes, demotes, adds, and removes members', async () => {
  const cfg = loadConfig({ DEMO_MODE: 'true' });
  const iam = createIamService(cfg);

  const initial = await iam.listTeam();
  assert.equal(initial.members.length, 6);

  const added = await iam.addMember({ email: 'samira@workplane.example', role: 'user' });
  assert.equal(added.role, 'user');

  const promoted = await iam.setMemberRole(added.iamId, 'admin');
  assert.equal(promoted.role, 'admin');

  await iam.removeMember(added.iamId);
  const after = await iam.listTeam();
  assert.equal(after.members.length, 6);
});

test('watsonx live call formats Granite payload and tracks token usage', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tc-wx-'));
  try {
    const cfg = loadConfig({
      STORAGE_MODE: 'local',
      DATA_DIR: dir,
      DEMO_MODE: 'false',
      WATSONX_MOCK: 'false',
      WATSONX_PROJECT_ID: 'wx-proj-123',
      IBMCLOUD_API_KEY: 'dummy-key' // pragma: allowlist secret
    });
    const store = createStore(cfg);
    const fakeIam = { isConfigured: () => true, getAccessToken: async () => 'iam-tok' };
    let capturedBody = null;
    const fakeFetch = async (_url, opts) => {
      capturedBody = JSON.parse(opts.body);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { content: 'All 3 projects look good.' } }],
          usage: { prompt_tokens: 120, completion_tokens: 18 }
        })
      };
    };

    const wx = createWatsonxService(cfg, { iamClient: fakeIam, store, fetchImpl: fakeFetch });
    const projectsService = createProjectsService(loadConfig({ DEMO_MODE: 'true' }));
    const catalogService = createCatalogService(cfg);
    const resp = await wx.chat({
      prompt: 'Summarize project outputs',
      contextData: {
        projects: await projectsService.listProjects(),
        catalog: await catalogService.getTeamCatalog(),
        consoleConfig: await store.getConfig(),
        skills: await store.listSkills(),
        notes: await store.getNotes(),
        statusPulse: { blocks: [] }
      }
    });

    assert.equal(capturedBody.model_id, 'ibm/granite-4-h-small');
    assert.equal(capturedBody.project_id, 'wx-proj-123');
    assert.equal(resp.usage.totalTokens, 138);
    assert.match(resp.reply, /All 3 projects/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('team assistant reads and heeds Shared team notes and enabled skills', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tc-wx-notes-'));
  try {
    const cfg = loadConfig({
      STORAGE_MODE: 'local',
      DATA_DIR: dir,
      DEMO_MODE: 'true',
      WATSONX_MOCK: 'true'
    });
    const store = createStore(cfg);
    await store.saveNotes(
      {
        title: 'Release Freeze Guidance',
        markdown: '- IMPORTANT: Never deploy to prod-internal-radio on Fridays.\n- Always ping @maya before running database migrations.'
      },
      'Alex'
    );
    const consoleConfig = await store.updateConfig({ assistantName: 'Nova Helper' });
    const wx = createWatsonxService(cfg, { store });
    const contextData = {
      projects: await createProjectsService(cfg).listProjects(),
      catalog: await createCatalogService(cfg).getTeamCatalog(),
      consoleConfig,
      skills: await store.listEnabledSkills(),
      notes: await store.getNotes(),
      statusPulse: { blocks: [] }
    };

    const sysPrompt = await wx.buildWorkspaceContext(contextData);
    assert.match(sysPrompt, /Nova Helper/);
    assert.match(sysPrompt, /Release Freeze Guidance/);
    assert.match(sysPrompt, /Never deploy to prod-internal-radio on Fridays/);
    assert.match(sysPrompt, /## Active team skills/);
    assert.match(sysPrompt, /project-export-lookup/);

    const resp = await wx.chat({ prompt: 'What are the release freeze rules for Fridays?', contextData });
    assert.match(resp.reply, /Never deploy to prod-internal-radio on Fridays/);
    assert.match(resp.reply, /Always ping @maya/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});
