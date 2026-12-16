import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { CARD_SOURCES, CARD_STATE_IDS, CARD_TYPE_IDS, RULE_OPS } from '../public/cardTypes.js';
import { readCardLine, readDraft } from '../src/cards/ask.js';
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
    assert.equal(data.cards[0].total, 0);
    assert.doesNotMatch(data.reply, /412|CARD/);
    assert.deepEqual(data.cards[0].asked, { where: { region: 'eu-de' } }, 'so it can be pinned as asked');
    assert.match(prompts[0].cards, /- failed-deploys: Failed deploys/);
  });
  await withModel(['One project failed to deploy.\nCARD {"card":"failed-deploys"}'], async ({ ask }) => {
    const { data } = await ask({ prompt: 'anything failing?' });
    assert.deepEqual([data.cards[0].state, data.cards[0].value, data.reply], ['bad', 1, 'One project failed to deploy.'], 'a micro card sits above a short answer');
  });
});

test('Ask: whatever the model gets wrong never reaches the page', async () => {
  const wrong = [
    'CARD {"card":"nope"}',
    'CARD {"card":"constructor"}',
    'CARD {"card":"secret-card"}',
    'CARD {"card":"failed-deploys","where":{"status":"healthy"}}',
    'CARD {"card":"failed-deploys","where":{"password":"x"}}',
    'CARD {"card":"failed-deploys","where":"1=1"}',
    'CARD {"card":"timers-ending-soon","days":99999}',
    'CARD {"card":"failed-deploys","where":{"region":{"$gt":""}}}',
    'CARD {broken',
    '```\nCARD {"card":["failed-deploys"]}\n```',
    `CARD {"card":"failed-deploys","x":"${'y'.repeat(900)}"}`
  ];
  for (const reply of wrong) {
    await withModel([reply, 'A normal answer.'], async ({ srv, ask, prompts }) => {
      await srv.store.putCard('secret-card', { ...STARTER_CARDS['needs-attention'], title: 'Secret', visibility: 'admins' });
      const { status, data } = await ask({ prompt: 'anything failing?' });
      assert.equal(status, 200);
      assert.equal(data.cards, undefined, reply.slice(0, 60));
      assert.doesNotMatch(data.reply, /CARD \{/);
      assert.ok(!/secret-card/.test(prompts[0].cards), 'a member’s prompt never names an Admin card');
      if (!reply.startsWith('```')) {
        assert.equal(data.reply, 'A normal answer.');
        assert.deepEqual([prompts.length, prompts[1].cards], [2, ''], 'asked once more, without cards');
      }
    });
  }
  const only = { 'failed-deploys': { card: STARTER_CARDS['failed-deploys'] } };
  assert.deepEqual(readCardLine('Text.\nCARD {"card":"nope"}', only, () => null), { text: 'Text.', bad: true }, 'what it said besides is kept');
  assert.deepEqual(readCardLine('We sell CARD {x} readers', only, () => null), { text: 'We sell CARD {x} readers' }, 'only a line of its own counts');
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
