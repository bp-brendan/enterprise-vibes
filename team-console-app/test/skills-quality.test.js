import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { loadConfig } from '../src/config.js';
import { createStore } from '../src/store.js';
import { validateSkillFile } from '../src/repo/schemas.js';
import { eventListReply, rawCleanup, structuredReply } from '../src/skillFallback.js';
import { BREVITY_INSTRUCTION, SKILL_DETAIL_INSTRUCTION, SKILL_FORMAT_INSTRUCTION, buildWorkspaceContext, createWatsonxService, mockSkillReply } from '../src/services/watsonx.js';
import { makeTempDir } from './helpers.js';

const SKILLS_DIR = new URL('../default-skills/', import.meta.url);
const SIZE_BUDGET = 2500; // bytes: Ask sends at most 6,000 characters, and a short skill leaves room for the workspace.
// make-a-card carries the whole card format, for Ask and for coding agents that write the file in the team repo.
const BUDGETS = { 'make-a-card': 4400 };
// Skills whose answer isn't a report: a note ready to save, and one JSON object (checked in cards-ask.test.js).
const OWN_FORMAT = ['format-team-note', 'make-a-card'];

async function defaultSkills() {
  const dirs = (await fs.readdir(SKILLS_DIR, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
  return Promise.all(dirs.map(async (name) => ({ name, text: await fs.readFile(new URL(`${name}/SKILL.md`, SKILLS_DIR), 'utf8') })));
}

/** The fenced ```markdown block right after a `## <heading>` line. */
function fencedBlock(text, heading) {
  const m = text.match(new RegExp(`^## ${heading}\\n[\\s\\S]*?\`\`\`markdown\\n([\\s\\S]*?)\\n\`\`\``, 'm'));
  return m ? m[1] : null;
}

/** The shared answer shape: a bold headline first, at most 3 `###` headings. */
function assertShape(md, where) {
  assert.match(md.trim(), /^\*\*[^*\n]+\*\*/, `${where}: starts with a bold headline`);
  assert.ok((md.match(/^### /gm) || []).length <= 3, `${where}: at most 3 headings`);
}

test('default skills: valid, structured (Purpose, Uses, Output template, Rules, Example) and within the size budget', async () => {
  const skills = await defaultSkills();
  assert.ok(skills.length >= 11);
  for (const { name, text } of skills) {
    assert.deepEqual(validateSkillFile(name, text).errors, [], `${name} parses`);
    assert.ok(Buffer.byteLength(text) <= (BUDGETS[name] || SIZE_BUDGET), `${name} is ${Buffer.byteLength(text)} bytes (budget ${BUDGETS[name] || SIZE_BUDGET})`);
    assert.match(text, /^# .+\n\nPurpose: .+$/m, `${name}: title and one purpose line`);
    const order = ['Uses', 'Output template', 'Rules', 'Example'].map((h) => text.indexOf(`\n## ${h}\n`));
    assert.ok(order.every((i) => i > 0), `${name}: has every section`);
    assert.deepEqual([...order].sort((a, b) => a - b), order, `${name}: sections in order`);
    const rules = text.slice(order[2], order[3]).split('\n').filter((l) => l.startsWith('- '));
    assert.ok(rules.length >= 4 && rules.length <= 10, `${name}: 4-10 short rules`);
    assert.ok(rules.every((r) => r.length <= 160), `${name}: each rule is one short line`);
    if (!OWN_FORMAT.includes(name)) {
      assert.match(text, /never (invent|guess)|Not in your workspace|not in your workspace|Never claim/i, `${name}: grounding rule`);
      assertShape(fencedBlock(text, 'Output template'), `${name} template`);
      assertShape(fencedBlock(text, 'Example'), `${name} example`);
      assert.match(fencedBlock(text, 'Output template'), /^### Next steps$/m, `${name}: template ends with Next steps`);
    } else if (name === 'format-team-note') {
      assert.match(fencedBlock(text, 'Output template'), /^### <Short title> \(<YYYY-MM-DD>\)/);
      assert.ok(fencedBlock(text, 'Example'));
    }
  }
});

test('structuredReply and the catch-me-up $0 reply share the skill template', () => {
  assert.equal(structuredReply({ headline: 'H', sections: [{ title: 'Empty', lines: [] }, { title: 'S', lines: ['- a'] }], next: ['', 'Do it'] }), '**H**\n\n### S\n- a\n\n### Next steps\n1. Do it');

  const events = Array.from({ length: 14 }, (_, i) => ({ at: `2026-12-13T${String(10 + (i % 10)).padStart(2, '0')}:00:00Z`, action: 'edit', actor: 'Ana', detail: `Change ${i}` }));
  const out = eventListReply({
    events,
    since: '2026-12-12T09:00:00Z',
    broadcast: { severityLabel: 'Red Alert', text: 'Prod freeze' },
    urgent: [{ tone: 'red', badge: '1 Urgent', text: 'payments-prod failed' }, { tone: 'green', badge: 'OK', text: 'fine' }]
  });
  assertShape(out, 'event list');
  assert.match(out, /^\*\*14 changes since 2026-12-12 09:00 UTC\*\*/);
  assert.match(out, /### Needs action\n- \*\*Red Alert:\*\* Prod freeze\n- \*\*1 Urgent\*\*: payments-prod failed\n/);
  assert.doesNotMatch(out, /fine/);
  assert.match(out, /### What changed\n- 2026-12-13/);
  assert.match(out, /- …and 2 more in \*\*Activity\*\*/);
  assert.match(out, /### Next steps\n1\. Check the items under \*\*Needs action\*\* first\.\n2\. Open \*\*Activity\*\*/);

  const quiet = eventListReply({ events: [], since: '2026-12-12T09:00:00Z' });
  assert.equal(quiet, '**Nothing new since 2026-12-12 09:00 UTC**\n\n### Next steps\n1. Run **What needs attention** for live project status.');
  assert.match(eventListReply({ events: events.slice(0, 1), since: null }), /^\*\*1 change recently\*\*/);
});

test('format-team-note $0 reply: dated heading, fact bullets, then an Actions list', () => {
  const out = rawCleanup('Retro\ndeploys are slow\naction: Ana to look at caching\n- [ ] Ben updates runbook\nAI-generated summary was wrong', new Date('2026-12-14T00:00:00Z'));
  assert.equal(out, '### Retro (2026-12-14)\n\n- deploys are slow\n- AI-generated summary was wrong\n\n**Actions**\n- Ana to look at caching\n- Ben updates runbook');
  assert.doesNotMatch(rawCleanup('Note\njust facts'), /Actions/);
});

test('demo skill replies follow the template: attention, project summary, catch-me-up', () => {
  const ctx = {
    statusPulse: { blocks: [{ tone: 'red', badge: '1 Urgent', text: 'deploy_failed' }] },
    projects: [
      { id: 'a', name: 'web-dev', region: 'eu-de', statusTone: 'green', statusLabel: 'Deployed', outputs: [{ key: 'app_url', value: 'https://x' }, { key: 'bucket', value: 'b' }, { key: 'extra', value: 'e' }] },
      { id: 'b', name: 'payments-prod', region: 'us-south', statusTone: 'red', statusLabel: 'Failed', consoleUrl: 'https://cloud.ibm.com/projects/b', outputs: [] }
    ],
    consoleConfig: { pinnedOutputs: { a: ['bucket'] } }
  };
  const attention = mockSkillReply({ name: 'what-needs-attention' }, ctx).reply;
  assertShape(attention, 'attention');
  assert.match(attention, /^\*\*2 items need attention\*\*/);
  assert.match(attention, /### Red\n- \*\*1 Urgent\*\*: deploy_failed\n- \*\*payments-prod\*\* \(us-south\): Failed · https:\/\/cloud\.ibm\.com\/projects\/b/);
  assert.match(attention, /### Next steps\n1\. Open \*\*payments-prod\*\*/);
  assert.match(mockSkillReply({ name: 'what-needs-attention' }, { projects: [] }).reply, /^\*\*All clear\*\*/);

  const summary = mockSkillReply({ name: 'summarize-projects' }, ctx).reply;
  assertShape(summary, 'summary');
  assert.match(summary, /^\*\*2 projects: 1 healthy, 1 needs attention\*\*/);
  assert.match(summary, /\| Project \| Region \| State \| Key outputs \|\n\| --- \| --- \| --- \| --- \|\n\| payments-prod \| us-south \| Failed \| none yet \|\n\| web-dev \| eu-de \| Deployed \| `bucket` \|/);
  assert.match(summary, /### Needs attention\n- \*\*payments-prod\*\*: Failed/);
  assert.match(mockSkillReply({ name: 'project-export-lookup' }, { projects: [] }).reply, /No projects in your workspace yet/);

  const catchUp = mockSkillReply({ name: 'catch-me-up', fallbackMode: 'event_list', content: '# x\n\n## Events since your last visit (y)\n- 2026-12-13 10:00 UTC · Ana: Updated apps' }, ctx).reply;
  assertShape(catchUp, 'catch-up');
  assert.match(catchUp, /^\*\*1 change since your last visit\*\*\n\n### Needs action\n- \*\*1 Urgent\*\*: deploy_failed\n\n### What changed\n- 2026-12-13 10:00 UTC · Ana: Updated apps/);
});

test('a skill run: context follows the skill, other skill bodies stay out, and the format instruction is sent', async () => {
  const deployFirst = { name: 'deploy-first-project', content: await fs.readFile(new URL('deploy-first-project/SKILL.md', SKILLS_DIR), 'utf8') };
  const ctx = {
    consoleConfig: { apps: [] },
    projects: [],
    catalog: { privateOfferings: [{ name: 'Code Engine App' }] },
    skills: [{ name: 'other', summary: 'Other skill', content: 'SECRET-BODY-OF-ANOTHER-SKILL' }],
    statusPulse: { blocks: [] }
  };
  const sys = await buildWorkspaceContext({ teamName: 'T' }, ctx, 'Run the deploy-first-project skill for our workspace.', { skill: deployFirst });
  assert.match(sys, /## Team catalog\n- \*\*Code Engine App\*\*/, 'the skill mentions the team catalog, so it is included');
  assert.doesNotMatch(sys, /SECRET-BODY-OF-ANOTHER-SKILL/);
  assert.ok(!sys.includes(BREVITY_INSTRUCTION));
  // A plain question about skills still gets the bodies.
  assert.match(await buildWorkspaceContext({ teamName: 'T' }, ctx, 'Which skills do we have?'), /SECRET-BODY-OF-ANOTHER-SKILL/);

  const bodies = [];
  const fetchImpl = async (_url, init) => {
    bodies.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ choices: [{ message: { content: '**ok**' } }], usage: { prompt_tokens: 5, completion_tokens: 1 } }), { status: 200 });
  };
  const dir = await makeTempDir('tc-skillq-');
  const store = createStore(loadConfig({ STORAGE_MODE: 'local', DATA_DIR: dir }));
  const cfg = { teamName: 'T', watsonxEnabled: true, watsonxMock: false, watsonxProjectId: 'p', watsonxUrl: 'https://wx.example', watsonxModelId: 'ibm/granite' };
  const wx = createWatsonxService(cfg, { iamClient: { isConfigured: () => true, getAccessToken: async () => 'tok' }, store, fetchImpl });
  await wx.chat({ prompt: '', skill: deployFirst, contextData: ctx, email: 'u@corp.example' });
  await wx.chat({ prompt: '', skill: deployFirst, contextData: ctx, email: 'u@corp.example', detail: true });
  const [brief, detail] = bodies.map((b) => b.messages[0].content);
  assert.ok(brief.includes(SKILL_FORMAT_INSTRUCTION) && brief.includes('## Output template'));
  assert.ok(!brief.includes(SKILL_DETAIL_INSTRUCTION) && detail.includes(SKILL_DETAIL_INSTRUCTION));
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

test('chat renderer: tables and fenced code render as DOM nodes, never innerHTML; skill replies copy as Markdown', async () => {
  const js = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const start = js.indexOf('function splitTableRow');
  const renderer = js.slice(start, js.indexOf('/* Shown while a team has no notes yet', start));
  assert.ok(start > 0 && renderer.includes("el('table', { class: 'tc-md-table' })") && renderer.includes('ui.codeBlock(code.join'));
  assert.doesNotMatch(renderer, /\.innerHTML\s*=|insertAdjacentHTML/);
  assert.match(js, /text: msg\.skill\?\.name \? 'Copy as Markdown' : 'Copy'/);
});
