import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { CARD_SOURCES, CARD_STATE_IDS, CARD_TYPE_IDS, RULE_OPS } from '../public/cardTypes.js';
import { cardsPrompt, readCards, readDraft, tidyCard } from '../src/cards/ask.js';
import { mockAnswer, mockDraft } from '../src/cards/demo.js';
import { readQuestion } from '../src/cards/question.js';
import { approxTokens } from '../src/aiEstimates.js';
import { STARTER_CARDS } from '../src/cards/starters.js';
import { parseFrontmatter, skillTextForAgents, skillUiMeta, validateCardFile, validateSkillFile } from '../src/repo/schemas.js';
import { fakeIamService, PROD_ENV, startServer } from './helpers.js';

const ADMIN = 'admin@corp.example';
const ME = 'user@corp.example';
const PROJECTS = [{ id: 'p1', name: 'web', region: 'eu-de', status: 'deploy_failed', statusLabel: 'Deploy failed', statusTone: 'red', needsAttentionState: [], outputs: [] }, { id: 'p2', name: 'api', region: 'us-south', status: 'deployed', statusLabel: 'Deployed', statusTone: 'green', needsAttentionState: [], outputs: [] }];

/** A server whose model says exactly what each test tells it to. */
async function withModel(replies, fn, { env = {}, fail = null } = {}) {
  const prompts = [];
  const watsonxService = {
    getAllowance: async (email) => ({ month: '2026-12', resetsOn: '2027-01-01', person: { email, used: 100, cap: 1000, reached: false }, team: { used: 100, limit: 10_000, reached: false }, blocked: null }),
    allowedModels: () => [],
    modelFor: () => 'm',
    chat: async ({ contextData, prompt }) => {
      prompts.push({ prompt, cards: contextData.cardsPrompt || '' });
      if (fail) throw fail;
      return { reply: replies[Math.min(prompts.length, replies.length) - 1], actions: [], modelUsed: 'm' };
    }
  };
  const projectsService = { listProjects: async () => structuredClone(PROJECTS), listSuggestions: async () => ({ enabled: false, suggestions: [] }) };
  const srv = await startServer({ ...PROD_ENV, ...env }, { iamService: fakeIamService(), watsonxService, projectsService });
  const ask = async (body, email = ME) => {
    const r = await fetch(`${srv.baseUrl}/api/chat`, { method: 'POST', headers: { Cookie: srv.cookieFor(email, email === ADMIN ? 'admin' : 'user'), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, data: await r.json() };
  };
  try {
    await fn({ srv, ask, prompts });
  } finally {
    await srv.close();
  }
}

test('Ask: the model names a card and its filters; the figures and the words around them are Workplane’s', async () => {
  await withModel(['CARD {"card":"needs-attention","where":{"region":"eu-de"}}\nThere are 412 of them.'], async ({ ask, prompts }) => {
    const { data } = await ask({ prompt: 'what needs attention in Frankfurt?' });
    assert.equal(data.cards[0].name, 'needs-attention');
    assert.equal(data.cards[0].total, 1);
    assert.doesNotMatch(data.reply, /412|CARD/);
    assert.deepEqual(data.cards[0].asked, { where: { region: 'eu-de' } }, 'so it can be pinned as asked');
    assert.match(prompts[0].cards, /- failed-deploys: Failed deploys/);
  });
  await withModel(['One project failed to deploy.\nCARD {"card":"failed-deploys"}'], async ({ ask }) => {
    const { data } = await ask({ prompt: 'anything failing in the workspace?' });
    assert.deepEqual([data.cards[0].state, data.cards[0].value, data.reply], ['bad', 1, 'One project failed to deploy.'], 'a micro card sits above a short answer');
  });
});

test('Ask: whatever the model gets wrong never reaches the page', async () => {
  const wrong = [
    'CARD {"card":"nope"}',
    'CARD {"card":"constructor"}',
    'CARD {"card":"secret-card"}',
    'CARD {"card":"failed-deploys","where":"1=1"}',
    'CARD {"card":"timers-ending-soon","days":99999}',
    'CARD {broken',
    'CARD {}',
    'CARD {"title":"x","type":"list","source":"lunch","fields":["menu"]}',
    'CARD {"title":"x","type":"list","source":"projects","fields":["password"]}',
    'CARD {"title":"x","type":"list","source":"projects","rows":[["a",5]]}',
    'CARD {"title":"x","type":"number","source":"projects","value":412}',
    '```\nCARD {"card":["failed-deploys"]}\n```',
    `CARD {"card":"failed-deploys","x":"${'y'.repeat(900)}"}`
  ];
  for (const reply of wrong) {
    await withModel([reply], async ({ srv, ask, prompts }) => {
      await srv.store.putCard('secret-card', { ...STARTER_CARDS['needs-attention'], title: 'Secret', visibility: 'admins' });
      const { status, data } = await ask({ prompt: 'anything failing in the workspace?' });
      assert.equal(status, 200);
      assert.equal(data.cards, undefined, reply.slice(0, 60));
      assert.doesNotMatch(data.reply, /CARD \{/);
      assert.ok(!/secret-card/.test(prompts[0].cards), 'a member’s prompt never names an Admin card');
      assert.equal(prompts.length, 1, 'never asked twice');
      assert.equal(data.reply, 'Right now:\n\n- **web** is in eu-de: Deploy failed.', 'it still answers, from what Workplane holds');
    });
  }
  // A condition nobody asked for goes; the card that answers stays.
  for (const where of [{ status: 'healthy' }, { password: 'x' }, { region: { $gt: '' } }, { region: 'eu-de' }]) {
    await withModel([`CARD ${JSON.stringify({ card: 'failed-deploys', where, days: 7 })}`], async ({ ask }) => {
      const { data } = await ask({ prompt: 'anything failing in the workspace?' });
      assert.deepEqual([data.cards[0].asked, data.reply], [{}, '1 failed deploy.'], JSON.stringify(where));
    });
  }
  const only = { 'failed-deploys': { card: STARTER_CARDS['failed-deploys'] } };
  const read = (reply) => readCards(reply, { cards: only, filtersFor: () => null });
  assert.deepEqual(read('Text.\nCARD {"card":"nope"}'), { text: 'Text.', picks: [], bad: true }, 'what it said besides is kept');
  assert.deepEqual(read('We sell CARD {x} readers'), { text: 'We sell CARD {x} readers', picks: [], bad: false }, 'only a line of its own counts');
});

test('Ask: an ordinary question gets one sentence and a new card, in one model call', async () => {
  const line = (card) => `CARD ${JSON.stringify(card)}`;
  const failing = { title: 'Failed projects', type: 'list', source: 'projects', where: { status: 'failed' }, fields: ['project', 'state'], phrase: { one: '{n} failed project', many: '{n} failed projects', none: 'No failed projects' } };
  await withModel([`Here is what failed.\nMore words.\n${line(failing)}`], async ({ ask, prompts }) => {
    const { data } = await ask({ prompt: 'Which projects failed in the workspace?' });
    const [card] = data.cards;
    assert.deepEqual([card.type, card.rows.map((r) => r.cells[0]), card.draft.title, card.on], ['list', ['web'], 'Failed projects', '']);
    assert.equal(data.reply, 'Here is what failed.\nMore words.', 'and whatever else it said that the card doesn’t contradict');
    assert.equal(prompts.length, 1);
    assert.equal(card.chip.phrase.join(''), '1 failed deploy', 'the saved card that counts the same is the one it would add');
  });
  // What the sentence says is checked against the card; Workplane's own words replace it when it doesn't hold up.
  for (const [sentence, keeps] of [
    ['One project failed.', true], ['1 project failed.', true], ['web failed.', true],
    ['Three projects failed.', false], ['412 projects failed.', false], ['No projects failed.', false], ['Everything is fine.', false], ['These failed this week.', false], ['Projects failed in us-south.', false]
  ]) {
    await withModel([`${sentence}\n${line(failing)}`], async ({ ask }) => {
      assert.equal((await ask({ prompt: 'Which projects failed in the workspace?' })).data.reply, keeps ? sentence : '1 failed deploy.', sentence);
    });
  }
  // A condition the card can't hold is said, not dropped.
  await withModel([line(failing)], async ({ ask }) => {
    assert.match((await ask({ prompt: 'Which workspace projects failed this week?' })).data.reply, /^1 failed deploy\. Workplane doesn’t know when .* not only “this week”\.$/);
    assert.match((await ask({ prompt: 'Which workspace projects failed in us-south?' })).data.reply, /can’t be narrowed by “us-south”/);
  });
  // Two at most, and the same one once.
  const chart = { title: 'By region', type: 'chart', source: 'projects', group: 'region' };
  await withModel([[failing, failing, chart, { ...chart, group: 'status' }].map(line).join('\n')], async ({ ask }) => {
    assert.equal((await ask({ prompt: 'workspace projects?' })).data.cards.length, 1, 'only the first two lines are read, and they are the same card');
  });
  // How-to, opinion and writing stay text and cost nothing more.
  await withModel(['Open Projects.'], async ({ ask, prompts }) => {
    for (const prompt of ['How do I deploy a project?', 'Should we use eu-de?', 'Write a note about the freeze', 'Why did it fail?']) {
      const { data } = await ask({ prompt });
      assert.deepEqual([data.reply, data.cards, prompts.at(-1).cards], ['Open Projects.', undefined, '']);
    }
  });
});

test('Ask: a follow-up changes the card on screen, and what the page sends is checked again', async () => {
  await withModel(['CARD {"title":"Projects","type":"chart","source":"projects","where":{"region":"us-south"},"group":"status"}'], async ({ ask, prompts }) => {
    const last = { title: 'All', type: 'list', source: 'projects', fields: ['project'] };
    const { data } = await ask({ prompt: 'only us-south, as a chart, up to now', card: { card: last } });
    assert.deepEqual([data.cards[0].type, data.cards[0].points], ['chart', [{ label: 'healthy', value: 1 }]]);
    assert.match(prompts[0].cards, /last card shown was \{"title":"All"/);
    for (const card of [{ card: { ...last, script: 'x' } }, { name: 'nope' }, { name: 'failed-deploys', filters: { where: { status: 'healthy' } } }, 'x']) {
      await ask({ prompt: 'only us-south, up to now', card });
      assert.doesNotMatch(prompts.at(-1).cards, /last card shown/);
    }
  });
});

test('one drafting path: a lost condition is said, a plain count is never an alarm, and the words fit the filters', () => {
  const red = { title: 'Projects', type: 'micro', source: 'projects', fields: ['label', 'value'], states: [{ when: { gte: 1 }, state: 'bad' }], otherwise: { state: 'good', word: 'None' } };
  // What the demo once drafted for “projects with problems”.
  const drafted = tidyCard({ ...red, title: 'Projects with problems' }, 'projects with problems');
  assert.equal(drafted.card.title, 'Projects', 'not a name its filters don’t back up');
  assert.deepEqual([drafted.card.states, drafted.card.otherwise], [undefined, { state: 'neutral' }]);
  assert.deepEqual(drafted.notes.length, 2);
  assert.match(drafted.notes[1], /“problems”/);
  const kept = tidyCard({ ...red, where: { status: ['failed', 'attention'] }, phrase: { one: '{n} project with problems', many: '{n} projects with problems', none: 'All projects healthy' } }, 'projects with problems');
  assert.deepEqual([kept.notes, kept.card.states, kept.card.phrase.none], [[], red.states, 'All projects healthy']);
  // A phrase with the region left out gets it; one with a figure, or a claim the card doesn't count, is dropped.
  const words = tidyCard({ ...red, where: { status: 'failed', region: 'eu-de' }, phrase: { one: '{n} failed project', many: '7 failed projects', none: 'All healthy today' } });
  assert.deepEqual(words.card.phrase, { one: '{n} failed project in eu-de' });
  assert.deepEqual(readDraft(mockDraft('projects with problems'), 'projects with problems').card.where, { status: ['failed', 'attention'] });
  assert.deepEqual(readDraft(mockDraft('how many projects'), 'how many projects').card.otherwise, { state: 'neutral' });
});

test('the demo’s stand-in: ordinary questions give valid cards through the same checks; other questions stay text', () => {
  const cards = Object.fromEntries(Object.entries(STARTER_CARDS).map(([n, card]) => [n, { card }]));
  const of = (prompt, last) => readCards(mockAnswer(prompt, { last }), { cards, filtersFor: () => null, prompt, q: readQuestion(prompt, { last }), last }).picks[0]?.card;
  for (const [prompt, source, type, where] of [
    ['Which projects failed this week?', 'projects', 'list', { status: 'failed' }], ['Anything broken in us-south?', 'projects', 'list', { status: 'failed', region: 'us-south' }],
    ['How are our projects doing?', 'projects', 'chart'], ['How many projects need attention?', 'projects', 'number', { status: ['failed', 'attention'] }], ['Is everything healthy?', 'projects', 'list', { status: ['failed', 'attention'] }],
    ['What’s being deployed?', 'deploys', 'list', { stage: ['validating', 'approving', 'deploying'] }], ['What changed this week?', 'activity', 'list'], ['Who changed the notes in the last 3 days?', 'activity', 'list', { kind: 'notes' }],
    ['How much AI allowance is left?', 'allowance', 'number', { whose: 'mine' }], ['How many tokens does the team have left?', 'allowance', 'number', { whose: 'team' }],
    ['Which timers end soon?', 'timers', 'list'], ['Which templates have updates?', 'catalog', 'list', { updateAvailable: true }], ['Any notices?', 'status', 'list']
  ]) {
    const card = of(prompt);
    assert.deepEqual([card?.source, card?.type, card?.where], [source, type, where], prompt);
  }
  for (const prompt of ['How do I deploy a project?', 'Write a note about the projects', 'Should we drop a region?', 'hello', 'How do I connect Cursor over MCP?']) assert.equal(of(prompt), undefined, prompt);
  const last = of('which projects have problems?');
  assert.deepEqual(of('only us-south', last).where, { status: ['failed', 'attention'], region: 'us-south' });
  assert.equal(of('as a chart', last).type, 'chart');
});

test('the prompt for cards stays small', () => {
  const cards = Object.fromEntries(Object.entries(STARTER_CARDS).map(([n, card]) => [n, { card }]));
  assert.ok(approxTokens(cardsPrompt(cards)) < 600, String(approxTokens(cardsPrompt(cards))));
  assert.ok(approxTokens(cardsPrompt(cards, STARTER_CARDS['needs-attention'])) < 720);
});

test('make-a-card: a draft is checked, previewed from real data and never saved', async () => {
  const good = { title: 'Failing', type: 'micro', source: 'projects', where: { status: 'failed' }, states: [{ when: { gte: 1 }, state: 'bad' }], otherwise: { state: 'good' } };
  await withModel([`Sure!\n\`\`\`json\n${JSON.stringify({ ...good, enabled: false, visibility: 'admins' })}\n\`\`\`\nIt says 99.`], async ({ srv, ask }) => {
    const { data } = await ask({ prompt: 'failing projects', skill: 'make-a-card' });
    assert.deepEqual(data.draft.card, good, 'who sees it, and whether it’s on, are the person’s choice');
    assert.deepEqual([data.draft.result.state, data.draft.result.value], ['bad', 1]);
    assert.doesNotMatch(data.reply, /99/);
    assert.equal(Object.keys(await srv.store.getAllCards()).length, Object.keys(STARTER_CARDS).length);
    assert.deepEqual((await srv.store.getUserPrefs(ME)).ownCards, []);
  });
  for (const [reply, says] of [
    ['{"title":"x","type":"html","source":"projects"}', /type must be one of/],
    ['{"title":"x","type":"list","source":"projects","fields":["project"],"script":"alert(1)"}', /script/],
    ['{"title":"x","type":"list"', /wasn’t complete/],
    ['Workplane has no source for lunch menus.', /lunch menus/]
  ]) {
    await withModel([reply], async ({ ask }) => {
      const { data } = await ask({ prompt: 'x', skill: 'make-a-card' });
      assert.equal(data.draft, undefined);
      assert.match(data.reply, says);
      assert.equal(data.actions[0].type, 'open-card-form');
    });
  }
  assert.deepEqual(readDraft('{"a":"}{\\""} {"b":1}').errors.length > 0, true);
});

test('cards of one’s own: checked, limited, and nobody else’s business', async () => {
  await withModel([''], async ({ srv }) => {
    const card = { title: 'Mine', type: 'number', source: 'projects', otherwise: { state: 'neutral' } };
    const call = (email, path, method = 'GET', body) => fetch(`${srv.baseUrl}${path}`, { method, headers: { Cookie: srv.cookieFor(email, email === ADMIN ? 'admin' : 'user'), 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }).then(async (r) => ({ status: r.status, data: await r.json() }));
    assert.equal((await call(ME, '/api/me/cards', 'PUT', { cards: [card] })).status, 200, 'a member keeps one without any team change');
    const home = (await call(ME, '/api/cards/home')).data.cards;
    assert.deepEqual([home.length, home[0].result.value, home[0].card], [1, 2, card]);
    assert.equal((await call(ADMIN, '/api/cards/home')).data.cards.length, 0);
    assert.equal((await call(ME, '/api/me/cards', 'PUT', { cards: [{ ...card, html: '<b>' }] })).status, 400);
    assert.equal((await call(ME, '/api/me/cards', 'PUT', { cards: Array(7).fill(card) })).status, 400);
    assert.deepEqual((await srv.store.getAuditLog(5)).filter((e) => /card/i.test(e.detail)), [], 'not a team change');
  });
});

test('a skill’s cards show above its answer, with Ask on or off, and only the ones this person has', async () => {
  const fail = Object.assign(new Error('out'), { statusCode: 429, code: 'ai_person_cap' });
  await withModel(['Two things.'], async ({ srv, ask, prompts }) => {
    const { data } = await ask({ prompt: '', skill: 'what-needs-attention' });
    assert.deepEqual([data.cards.map((c) => c.name), data.reply], [['failed-deploys', 'needs-attention'], 'Two things.']);
    assert.match(prompts[0].cards, /- Failed deploys: 1, Needs attention/, 'the model gets the same figures');
    await srv.store.setCardEnabled('failed-deploys', false);
    assert.deepEqual((await ask({ prompt: '', skill: 'what-needs-attention' })).data.cards.map((c) => c.name), ['needs-attention']);
  });
  await withModel([''], async ({ ask }) => {
    const { status, data } = await ask({ prompt: '', skill: 'what-needs-attention' });
    assert.deepEqual([status, data.cards.length, data.fallback.mode], [200, 2, 'cards']);
    const form = await ask({ prompt: 'failing projects', skill: 'make-a-card' });
    assert.deepEqual([form.data.fallback.mode, form.data.actions[0].type], ['card_form', 'open-card-form']);
  }, { fail });
  await withModel([''], async ({ srv, ask }) => {
    await srv.store.updateConfig({ aiEnabled: false });
    assert.equal((await ask({ prompt: '', skill: 'what-needs-attention' })).data.cards.length, 2);
    assert.equal((await ask({ prompt: 'hello' })).status, 403);
  });
});

test('SKILL.md: `cards` takes up to four names, old `home_card` files stay valid, and agents see neither', () => {
  const skill = (fm) => `---\nname: x\ndescription: d\n${fm}\n---\n\nDo it.\n`;
  assert.deepEqual(skillUiMeta(skill('cards: a, b , a')).cards, ['a', 'b']);
  assert.deepEqual(validateSkillFile('x', skill('home_card: anything')).errors, []);
  assert.equal(skillUiMeta(skill('home_card: anything')).cards, undefined);
  for (const bad of ['cards: a, b, c, d, e', 'cards: ../x', 'cards: <b>']) assert.ok(validateSkillFile('x', skill(bad)).errors.length, bad);
  assert.doesNotMatch(skillTextForAgents(skill('cards: a\nhome_card: b')), /cards:|home_card/);
});

test('make-a-card’s SKILL.md matches what the checks accept, and its examples are valid card files', async () => {
  const text = await fs.readFile(new URL('../default-skills/make-a-card/SKILL.md', import.meta.url), 'utf8');
  assert.equal(parseFrontmatter(text).fallback_mode, 'card_form');
  for (const t of CARD_TYPE_IDS) assert.ok(text.includes(`\`${t}\``), t);
  for (const s of [...CARD_STATE_IDS, ...Object.keys(RULE_OPS)]) assert.ok(text.includes(`\`${s}\``), s);
  for (const [name, source] of Object.entries(CARD_SOURCES)) {
    const row = text.split('\n').find((l) => l.startsWith(`| \`${name}\` |`));
    assert.ok(row, name);
    assert.deepEqual([...row.split('|')[2].matchAll(/`(\w+)`/g)].map((m) => m[1]), Object.keys(source.fields), `${name}: fields`);
    for (const f of Object.values(source.fields)) if (f.values) assert.ok(row.includes(`(${f.values.join(', ')})`), `${name}: values`);
  }
  const examples = [...text.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1]);
  assert.equal(examples.length, 2);
  for (const [i, json] of examples.entries()) assert.deepEqual(validateCardFile(`example-${i}`, json).errors, []);
});
