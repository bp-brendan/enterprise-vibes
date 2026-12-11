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

test('seeds config, notes, and 4 starter Team Skills on first boot', async () => {
  const { dir, store } = await makeTempStore();
  try {
    const cfg = await store.getConfig();
    assert.equal(cfg.title, 'Team Console');
    assert.equal(cfg.apps.length, 9);
    assert.equal(cfg.shortcuts.length, 5);
    assert.equal(cfg.tokens.light['--tc-canvas'], '#F4F5F7');
    assert.equal(cfg.tokens.dark['--tc-canvas'], '#161616');

    const notes = await store.getNotes();
    assert.match(notes.title, /Notes/);
    assert.ok(notes.markdown.length > 20);

    const skills = await store.listSkills();
    assert.deepEqual(
      skills.map((s) => s.name),
      ['onboard-teammate', 'pr-and-release-check', 'project-export-lookup', 'team-da-architect']
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('persists Team Notes, custom config, pinned outputs, and skill CRUD', async () => {
  const { dir, store } = await makeTempStore();
  try {
    const savedNotes = await store.saveNotes({ title: 'Sprint 14', markdown: '- Updated **release** link' }, 'Priya R.');
    assert.equal(savedNotes.title, 'Sprint 14');
    assert.equal(savedNotes.updatedBy, 'Priya R.');

    const updatedCfg = await store.updateConfig({ title: 'Platform Hub', brandIcon: 'shield' });
    assert.equal(updatedCfg.title, 'Platform Hub');
    assert.equal(updatedCfg.brandIcon, 'shield');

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
    await fs.rm(dir, { recursive: true, force: true });
  }
});
