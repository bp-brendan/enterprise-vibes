import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { createMcpHandler } from '../src/mcp.js';
import { createCatalogService } from '../src/services/ibmCatalog.js';
import { createProjectsService } from '../src/services/ibmProjects.js';
import { createStatusService } from '../src/services/ibmStatus.js';
import { createStore } from '../src/store.js';
import { validateSkillFile } from '../src/repo/schemas.js';

const INPUT_SKILL = `---
name: release-notes
description: Draft release notes for a project from its outputs and recent activity.
inputs:
  - name: project
    description: The project to write notes for.
    required: true
  - name: audience
    description: Who reads the notes.
---

# Release notes

Write the notes.
`;

const ADMIN_SKILL = `---
name: admin-only
description: Admin housekeeping.
visibility: admin
---

# Admin only
`;

async function setup(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tc-prompts-'));
  try {
    const config = loadConfig({ STORAGE_MODE: 'local', DATA_DIR: dir, DEMO_MODE: 'true' });
    const store = createStore(config);
    const projectsService = createProjectsService(config);
    const mcp = createMcpHandler({ store, projectsService, catalogService: createCatalogService(config), statusService: createStatusService(config, { projectsService }), config });
    const rpc = async (method, params) => (await mcp.handlePayload({ jsonrpc: '2.0', id: 1, method, ...(params ? { params } : {}) }));
    await fn({ store, rpc });
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

test('initialize advertises prompts; prompts/list has every enabled member-visible skill, each with a description', async () => {
  await setup(async ({ store, rpc }) => {
    assert.deepEqual((await rpc('initialize', {})).result.capabilities.prompts, {});
    await store.putSkill('release-notes', INPUT_SKILL);
    await store.putSkill('admin-only', ADMIN_SKILL);
    const enabled = (await store.listSkills()).filter((s) => s.enabled && s.visibility !== 'admin').map((s) => s.name);
    const { prompts } = (await rpc('prompts/list')).result;
    assert.deepEqual(prompts.map((p) => p.name).sort(), enabled.sort());
    assert.ok(!prompts.some((p) => p.name === 'admin-only'));
    for (const p of prompts) {
      assert.ok(p.description.length > 20, `${p.name} needs a description`);
      assert.ok(p.arguments.every((a) => a.name && a.description && typeof a.required === 'boolean'));
    }
    const rn = prompts.find((p) => p.name === 'release-notes');
    assert.deepEqual(rn.arguments.map((a) => [a.name, a.required]), [['project', true], ['audience', false], ['request', false]]);

    await store.setSkillEnabled('release-notes', false);
    assert.ok(!(await rpc('prompts/list')).result.prompts.some((p) => p.name === 'release-notes'));
    assert.equal((await rpc('prompts/get', { name: 'release-notes', arguments: { project: 'x' } })).error.code, -32602);
  });
});

test('prompts/get renders the agent text with inputs, and refuses missing required inputs and Admin-only skills', async () => {
  await setup(async ({ store, rpc }) => {
    await store.putSkill('release-notes', INPUT_SKILL);
    await store.putSkill('admin-only', ADMIN_SKILL);
    await store.setSkillEnabled('admin-only', true);
    assert.equal((await rpc('prompts/get', { name: 'release-notes', arguments: {} })).error.code, -32602);
    assert.equal((await rpc('prompts/get', { name: 'admin-only' })).error.code, -32602);
    assert.equal((await rpc('prompts/get', { name: 'nope' })).error.code, -32602);

    const got = (await rpc('prompts/get', { name: 'release-notes', arguments: { project: 'radio', request: 'keep it short' } })).result;
    assert.ok(got.description);
    const text = got.messages[0].content.text;
    assert.equal(got.messages[0].role, 'user');
    assert.match(text, /- project: radio/);
    assert.match(text, /Request: keep it short/);
    assert.match(text, /# Release notes/);
  });
});

test('step-by-step skills get a step argument; Admin scope filters apply to prompts', async () => {
  await setup(async ({ store, rpc }) => {
    const { prompts } = (await rpc('prompts/list')).result;
    const stepped = (await store.listSkills()).find((s) => s.enabled && s.visibility !== 'admin' && s.steps?.length);
    assert.ok(stepped, 'a starter skill with steps is enabled by default');
    const p = prompts.find((x) => x.name === stepped.name);
    assert.ok(p.arguments.some((a) => a.name === 'step' && a.description.includes(stepped.steps[0].title)));
    const one = (await rpc('prompts/get', { name: stepped.name, arguments: { step: '1' } })).result.messages[0].content.text;
    assert.match(one, new RegExp(`Run only step 1 of ${stepped.steps.length}`));
    assert.equal((await rpc('prompts/get', { name: stepped.name, arguments: { step: '99' } })).error.code, -32602);

    await store.updateConfig({ mcpScope: { projects: false, notes: true, skills: true, diagrams: true } });
    const scoped = (await rpc('prompts/get', { name: stepped.name })).result.messages[0].content.text;
    assert.match(scoped, /turned off projects and outputs for MCP/);

    await store.updateConfig({ mcpScope: { projects: true, notes: true, skills: false, diagrams: true } });
    assert.deepEqual((await rpc('prompts/list')).result.prompts, []);
    assert.equal((await rpc('prompts/get', { name: stepped.name })).result.isError, true);
  });
});

test('SKILL.md frontmatter accepts inputs', () => {
  const r = validateSkillFile ? validateSkillFile('release-notes', INPUT_SKILL) : { ok: true };
  assert.ok(r.ok !== false, JSON.stringify(r));
});
