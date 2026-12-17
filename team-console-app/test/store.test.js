import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { createStore } from '../src/store.js';

async function makeTempStore() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tc-store-'));
  const cfg = loadConfig({ STORAGE_MODE: 'local', DATA_DIR: dir, DEMO_MODE: 'true' });
  const store = createStore(cfg);
  return { dir, store };
}

test('seeds config, notes, and the starter team skills on first boot', async () => {
  const { dir, store } = await makeTempStore();
  try {
    const cfg = await store.getConfig();
    assert.equal(cfg.title, 'Workplane');
    assert.equal(cfg.apps.length, 38);
    // A fresh install includes no apps: the Admin's Home offers the use-case starter sets instead.
    assert.equal(cfg.apps.filter((a) => a.visibility === 'included').length, 0);
    assert.equal(cfg.apps.filter((a) => a.visibility === 'available').length, 38);
    assert.equal(cfg.apps.some((a) => a.visibility === 'included' && (a.categories || []).some((c) => ['admin', 'finops', 'security'].includes(c))), false);
    assert.equal(cfg.apps.some((a) => String(a.url).includes('/catalog/')), false);
    assert.equal(cfg.shortcuts.length, 5);
    assert.equal(cfg.aiEnabled, true);
    assert.equal(cfg.assistantName, 'Workplane');
    assert.equal(cfg.assistantIcon, 'spark');
    assert.equal(cfg.loginUi?.headerColor, '#0f62fe');
    assert.deepEqual(cfg.enabledSkills, ['carbon-diagram-style', 'catch-me-up', 'connect-coding-agent', 'deploy-first-project', 'format-team-note', 'make-a-card', 'project-export-lookup', 'set-up-workspace', 'summarize-projects', 'team-da-architect', 'what-needs-attention']);
    assert.equal(cfg.tokens.light['--tc-canvas'], '#F4F5F7');
    assert.equal(cfg.tokens.dark['--tc-canvas'], '#161616');

    for (const appItem of cfg.apps) {
      const svgPath = path.resolve('public', 'icons', 'apps', `${appItem.id}.svg`);
      const svg = await fs.readFile(svgPath, 'utf8');
      assert.ok(svg.includes('<svg'), `Missing valid SVG icon for ${appItem.id}`);
    }

    const skillFiles = await store.getAllSkillFiles();
    assert.deepEqual(Array.from(skillFiles.keys()).sort(), [
      'carbon-diagram-style/SKILL.md',
      'catch-me-up/SKILL.md',
      'connect-coding-agent/SKILL.md',
      'deploy-first-project/SKILL.md',
      'format-team-note/SKILL.md', 'make-a-card/SKILL.md',
      'project-export-lookup/SKILL.md',
      'set-up-workspace/SKILL.md',
      'summarize-projects/SKILL.md',
      'team-da-architect/SKILL.md',
      'what-needs-attention/SKILL.md'
    ]);

    const notes = await store.getNotes();
    assert.match(notes.title, /Notes/);
    assert.ok(notes.markdown.length > 20);

    const skills = await store.listSkills();
    assert.deepEqual(
      skills.map((s) => s.name),
      ['carbon-diagram-style', 'catch-me-up', 'connect-coding-agent', 'deploy-first-project', 'format-team-note', 'make-a-card', 'onboard-teammate', 'pr-and-release-check', 'project-export-lookup', 'set-up-workspace', 'summarize-projects', 'team-da-architect', 'what-needs-attention']
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('persists team notes, custom config, pinned outputs, and skill CRUD', async () => {
  const { dir, store } = await makeTempStore();
  try {
    const savedNotes = await store.saveNotes({ title: 'Sprint 14', markdown: '- Updated **release** link' }, 'Priya R.');
    assert.equal(savedNotes.title, 'Sprint 14');
    assert.equal(savedNotes.updatedBy, 'Priya R.');

    const updatedCfg = await store.updateConfig({
      title: 'Platform Hub',
      brandIcon: 'shield',
      aiEnabled: false,
      assistantName: 'Nova AI',
      assistantIcon: 'bot',
      apps: [
        { id: 'req-app', name: 'Req App', url: 'https://cloud.ibm.com/codeengine/overview', visibility: 'required' },
        { id: 'opt-app', name: 'Opt App', url: 'https://cloud.ibm.com/watsonx/data', visibility: 'optional' },
        { id: 'hid-app', name: 'Hidden App', url: 'https://cloud.ibm.com/power/overview', visibility: 'hidden' }
      ]
    });
    assert.equal(updatedCfg.title, 'Platform Hub');
    assert.equal(updatedCfg.brandIcon, 'shield');
    assert.equal(updatedCfg.aiEnabled, false);
    assert.equal(updatedCfg.assistantName, 'Nova AI');
    assert.equal(updatedCfg.assistantIcon, 'bot');
    assert.deepEqual(updatedCfg.apps.map((a) => a.visibility), ['included', 'available', 'excluded']);

    await assert.rejects(
      () =>
        store.updateConfig({
          apps: [
            { id: 'dup-1', name: 'One', url: 'https://cloud.ibm.com/codeengine/overview', visibility: 'included' },
            { id: 'dup-2', name: 'Two', url: 'https://cloud.ibm.com/codeengine/overview/', visibility: 'available' }
          ]
        }),
      /Duplicate app/
    );

    // Custom app status feeds were removed: a stored statusUrl is ignored, not an error, and dropped on save.
    const legacy = await store.updateConfig({
      apps: [{ id: 'bad-status', name: 'One', url: 'https://cloud.ibm.com/codeengine/overview', statusUrl: 'http://insecure.example.com/status.json' }]
    });
    assert.equal((legacy.apps || []).find((a) => a.id === 'bad-status')?.statusUrl, undefined);


    await store.setUserAppPrefs('user@corp.example', ['opt-app']);
    assert.deepEqual(await store.getUserAppPrefs('user@corp.example'), ['opt-app']);

    const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    await store.setUserAvatar('user@corp.example', tinyPng);
    assert.equal((await store.getAllUserAvatars())['user@corp.example'], tinyPng);
    await assert.rejects(() => store.setUserAvatar('user@corp.example', 'https://evil.example.com/a.png'), /PNG, JPEG, or WebP/);

    await store.setSkillEnabled('onboard-teammate', true);
    assert.ok((await store.getAllSkillFiles()).has('onboard-teammate/SKILL.md'));
    await store.setSkillEnabled('onboard-teammate', false);
    assert.equal((await store.getAllSkillFiles()).has('onboard-teammate/SKILL.md'), false);

    const pins1 = await store.updatePinnedOutputs('proj-lake', 'query_endpoint', true);
    assert.equal(pins1['proj-lake'][0], 'query_endpoint');
    const pins2 = await store.updatePinnedOutputs('proj-lake', 'query_endpoint', false);
    assert.ok(!pins2['proj-lake'].includes('query_endpoint'));

    await store.putSkill('custom-check', '---\nname: custom-check\ndescription: Custom team check\n---\n\n# Check');
    const fetched = await store.getSkill('custom-check');
    assert.equal(fetched.summary, 'Custom team check');

    await store.deleteSkill('custom-check');
    await assert.rejects(() => store.getSkill('custom-check'), /Skill not found/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('every default app has at least one valid use-case category, and categories survive saves and the repo schema', async () => {
  const { APP_CATEGORIES, CONSOLE_SCHEMA, validate } = await import('../src/repo/schemas.js');
  const { consoleJsonFromConfig } = await import('../src/repo/export.js');
  const links = JSON.parse(await fs.readFile(new URL('../config/default-links.json', import.meta.url), 'utf8'));
  for (const app of links.apps) {
    assert.ok(Array.isArray(app.categories) && app.categories.length > 0, `${app.id} has no categories`);
    for (const c of app.categories) assert.ok(APP_CATEGORIES.includes(c), `${app.id}: unknown category ${c}`);
  }
  const { dir, store } = await makeTempStore();
  try {
    const cfg = await store.getConfig();
    assert.deepEqual(cfg.apps.find((a) => a.id === 'code-engine').categories, ['developer', 'infra-ops']);
    // A default app saved without tags takes the default's; unknown tags are dropped.
    const apps = cfg.apps.map((a) => {
      const { categories, ...rest } = a;
      return a.id === 'cloudability' ? rest : a;
    });
    apps.push({ id: 'custom-wiki', name: 'Wiki', url: 'https://example.com/wiki', visibility: 'available', categories: ['developer', 'bogus'] });
    const saved = await store.updateConfig({ apps });
    assert.deepEqual(saved.apps.find((a) => a.id === 'cloudability').categories, ['finops']);
    assert.deepEqual(saved.apps.find((a) => a.id === 'custom-wiki').categories, ['developer']);
    const json = consoleJsonFromConfig(saved);
    assert.deepEqual(validate(CONSOLE_SCHEMA, json), []);
    assert.deepEqual(validate(CONSOLE_SCHEMA, { ...json, apps: [{ ...json.apps[0], categories: ['nope'] }] }).length, 1);
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('migrates the old "Team Console" default names to Workplane and keeps custom ones', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tc-store-'));
  try {
    const store = createStore(loadConfig({ STORAGE_MODE: 'local', DATA_DIR: dir, DEMO_MODE: 'true' }));
    await store.updateConfig({ title: 'Team Console', assistantName: 'Team Console', loginUi: { tabTitle: 'Team Console' } });
    let cfg = await store.getConfig();
    assert.equal(cfg.title, 'Workplane');
    assert.equal(cfg.assistantName, 'Workplane');
    assert.equal(cfg.loginUi.tabTitle, 'Workplane');

    await store.updateConfig({ title: 'Platform Crew', assistantName: 'Crew Bot' });
    cfg = await store.getConfig();
    assert.equal(cfg.title, 'Platform Crew');
    assert.equal(cfg.assistantName, 'Crew Bot');

    // A deployment that still sets team_name = "Team Console" keeps that name.
    const kept = createStore(loadConfig({ STORAGE_MODE: 'local', DATA_DIR: dir, DEMO_MODE: 'true', TEAM_NAME: 'Team Console' }));
    await kept.updateConfig({ title: 'Team Console' });
    assert.equal((await kept.getConfig()).title, 'Team Console');
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});
