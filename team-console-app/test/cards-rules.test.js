import test from 'node:test';
import assert from 'node:assert/strict';
import { readCards, wordsAround } from '../src/cards/ask.js';
import { readQuestion } from '../src/cards/question.js';
import { sureCard, sureWords } from '../src/cards/rules.js';
import { fakeIamService, PROD_ENV, startServer } from './helpers.js';

// Questions Workplane answers itself, with no model call, and what happens to a model's card for the rest.
const ME = 'user@corp.example';
const project = (id, name, region, statusTone, statusLabel, extra = {}) => ({ id, name, region, status: statusLabel.toLowerCase(), statusTone, statusLabel, needsAttentionState: [], outputs: [], ...extra });
const ONE = [project('p1', 'enterprise-vibes-dev', 'us-south', 'neutral', 'Undeployed')];
const MIXED = [
  project('p1', 'web', 'eu-de', 'red', 'Deploy failed'),
  project('p2', 'prod-api', 'us-south', 'green', 'Deployed', { owner: { name: 'Maya K.' }, outputs: Array.from({ length: 10 }, (_, i) => ({ key: i ? `out_${i}` : 'app_url', value: i === 1 ? 'hunter2' : `v${i}`, sensitive: i === 1 })) }),
  project('p3', 'data-lake', 'us-south', 'green', 'Deployed'),
  project('p4', 'edge-hub', 'us-south', 'yellow', 'Needs attention')
];

async function workplane(projects, fn, { reply = 'From the model.', watsonxService, env = {} } = {}) {
  const calls = [];
  const fake = {
    getAllowance: async (email) => ({ month: '2026-12', resetsOn: '2027-01-01', person: { email, used: 100, cap: 1000, reached: false }, team: { used: 100, limit: 10_000, reached: false }, blocked: null }),
    allowedModels: () => [], modelFor: () => 'm',
    chat: async ({ prompt, contextData }) => { calls.push({ prompt, cards: contextData.cardsPrompt || '' }); return { reply, actions: [], modelUsed: 'm' }; }
  };
  const projectsService = { listProjects: async () => structuredClone(projects), listSuggestions: async () => ({ enabled: false, suggestions: [] }) };
  const srv = await startServer({ ...PROD_ENV, ...env }, { iamService: fakeIamService(), projectsService, ...(watsonxService === null ? {} : { watsonxService: watsonxService || fake }) });
  const ask = async (prompt, more = {}) => {
    const r = await fetch(`${srv.baseUrl}/api/chat`, { method: 'POST', headers: { Cookie: srv.cookieFor(ME), 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt, ...more }) });
    return { status: r.status, ...(await r.json()) };
  };
  try { await fn({ srv, ask, calls }); } finally { await srv.close(); }
}

test('questions the rules know get their card with no model call, and read right for none, one and many', async () => {
  const now = 'Workplane doesn’t know when a project’s status changed, so this is how things are now, not only “this week”.';
  for (const [projects, table] of [
    [[], [
      ['How many projects failed?', 'number', 'No failed projects.'],
      ['List our projects', 'list', 'No projects.'],
      ['How are our projects doing?', 'chart', 'No projects.']
    ]],
    [ONE, [
      ['Which projects failed this week?', 'list', `No failed projects. ${now}`],
      ['How are our projects doing?', 'chart', '1 project: Undeployed.'],
      ['List our projects', 'list', '1 project.'],
      ['How many projects failed?', 'number', 'No failed projects.'],
      ['Is everything healthy?', 'list', 'No projects with problems.']
    ]],
    [MIXED, [
      ['Which projects failed this week?', 'list', `1 failed project. ${now}`],
      ['How are our projects doing?', 'chart', '4 projects: Deployed 2, Deploy failed 1, Needs attention 1.'],
      ['List our projects', 'list', '4 projects.'],
      ['How many projects failed?', 'number', '1 failed project.'],
      ['Is everything healthy?', 'list', '2 projects with problems.'],
      ['Show me projects by region', 'chart', '4 projects: us-south 3, eu-de 1.'],
      ['Which deploys are running?', 'list', 'No deploys in progress. Only deploys started in Workplane are counted.'],
      ['How much AI allowance do I have left?', 'number', '90% of your AI tokens left.']
    ]]
  ]) {
    await workplane(projects, async ({ ask, calls, srv }) => {
      for (const [prompt, type, reply] of table) {
        const d = await ask(prompt);
        assert.deepEqual([d.cards?.length, d.cards?.[0].type, d.reply], [1, type, reply], prompt);
        assert.deepEqual([d.modelUsed, d.usage, d.actions, d.allowance.person.used], ['none', null, [], 100], prompt);
      }
      assert.equal(calls.length, 0);
      assert.equal((await srv.store.getTokenUsage()).requests || 0, 0, 'nor is one counted');
    });
  }
});

test('a follow-up the rules know changes the card on screen without the model', async () => {
  await workplane(MIXED, async ({ ask, calls }) => {
    const first = (await ask('Which projects have problems?')).cards[0];
    const next = await ask('only us-south, as a chart', { card: { card: first.draft } });
    assert.deepEqual([next.cards[0].type, next.cards[0].card.where, next.reply], ['chart', { status: ['failed', 'attention'], region: 'us-south' }, '1 project with problems in us-south: Needs attention.']);
    const healthy = (await ask('only healthy ones', { card: { card: first.draft } })).cards[0];
    assert.deepEqual([healthy.title, healthy.total, healthy.chip.state], ['Healthy projects', 2, 'neutral']);
    assert.equal(calls.length, 0);
  });
});

test('anything the rules don’t take in whole goes to the model', async () => {
  const toModel = `which projects failed and why?|which projects have not failed?|what isn’t healthy?|which projects failed and what changed?|how many regions are we in?
which projects are failed or healthy|which projects failed? which are healthy?|list my projects|which projects are deployed?|which projects are not deployed?|which projects failed in us-south and eu-de
projects in the us|projects outside eu-de|what are templates?|what is the team catalog?|is it healthy?|did the project fail?|which 3 projects failed|which projects failed yesterday|which projects failed in the last 3 hours
who changed the notes|any outages?|any notices?|update our templates|which projects will fail?|how healthy are our projects?|which templates are up to date|the newest projects|how many deploys this week|which timers expired last week
failed projects, sorted by owner|how many tokens have I used?|chart of changes|did web project fail?|why did our projects fail?|how do I list our projects?|which projects failed besides @web`.split(/[|\n]/);
  for (const prompt of toModel) {
    const q = readQuestion(prompt, { projects: MIXED });
    assert.deepEqual([sureCard(q), sureWords(q, MIXED)], [null, ''], prompt);
  }
  await workplane(MIXED, async ({ srv, ask, calls }) => {
    const known = 'Which projects failed?';
    await ask(known, { attachments: [{ name: 'a.log', text: 'x' }] });
    await ask(known, { mentions: [{ type: 'project', id: 'p2' }] });
    await ask(known, { detail: true });
    await ask('', { skill: 'what-needs-attention' });
    assert.equal(calls.length, 4, 'files, mentions, More detail and skills');
    await srv.store.updateConfig({ cards: { enabled: false } });
    const off = await ask(known);
    assert.deepEqual([off.cards, off.reply, calls.length], [undefined, 'From the model.', 5], 'cards turned off');
    await srv.store.updateConfig({ aiEnabled: false });
    assert.deepEqual([(await ask(known)).status, calls.length], [403, 5], 'Ask turned off');
  });
});

test('who owns a project, and its outputs, are said by Workplane when it holds them', async () => {
  const of = (prompt, projects = MIXED) => sureWords(readQuestion(prompt, { projects }), projects);
  assert.equal(of('Who owns prod-api?'), 'Maya K. owns **prod-api**.');
  assert.match(of('what are the outputs of prod-api?'), /^\*\*prod-api\*\*:\n\n- app_url: `v0`\n- out_1: hidden\n[\s\S]*- and 2 more, in the project’s outputs$/);
  assert.equal(of('what is the prod-api url'), '**prod-api**:\n\n- app_url: `v0`');
  for (const prompt of ['who owns web?', 'who owns prod-api and web?', 'who owned prod-api before?', 'why does Maya own prod-api?', 'when was prod-api last deployed?', 'what does prod-api cost?', 'is prod-api secure?']) assert.equal(of(prompt), '', prompt);
  const hidden = [{ ...MIXED[1], configsUnavailable: true, owner: { name: 'maya@corp.example' } }];
  assert.deepEqual([of('what are the outputs of prod-api?', hidden), of('who owns prod-api?', hidden)], ['', ''], 'not read, or not named, isn’t none');
  await workplane(MIXED, async ({ ask, calls }) => {
    const d = await ask('what are the outputs of prod-api?');
    assert.deepEqual([d.modelUsed, d.cards, calls.length], ['none', undefined, 0]);
    assert.doesNotMatch(d.reply, /hunter2/);
  });
});

test('with the allowance used up, or no model, a rule’s card still comes; every real model call is still refused', async () => {
  await workplane(MIXED, async ({ srv, ask }) => {
    assert.equal((await ask('Which projects failed?')).cards.length, 1, 'no model set up');
    assert.equal((await ask('hello there')).status, 503);
    for (const email of [ME, 'someone@corp.example']) {
      await srv.store.addTokenUsage(email === ME ? 30_000 : 300_000, 0, { email });
      const before = await srv.store.getTokenUsage();
      const d = await ask('Which projects failed?');
      assert.deepEqual([d.status, d.cards.length, d.allowance.blocked], [200, 1, email === ME ? 'person' : 'team']);
      for (const prompt of ['hello there', 'which projects failed and why?']) assert.equal((await ask(prompt)).status, 429, prompt);
      assert.deepEqual(await srv.store.getTokenUsage(), before, 'nothing counted');
    }
  }, { watsonxService: null, env: { WATSONX_MOCK: 'false', DEMO_MODE: 'false' } });
});

/* ---------- A model's card ---------- */
const FAILED = { title: 'Failed projects', type: 'list', source: 'projects', where: { status: 'failed' }, fields: ['project', 'state'] };
const read = (reply, prompt, more) => readCards(reply, { cards: {}, filtersFor: (_c, f) => f, prompt, ...more });
const cardOf = (card, prompt, more) => read(`CARD ${JSON.stringify(card)}`, prompt, more).picks[0]?.card;

test('a condition the model added is dropped, in the card and its words', async () => {
  const echo = { ...FAILED, type: 'number', title: 'Failed projects in eu-de', fields: undefined, where: { status: 'failed', region: 'eu-de' }, phrase: { one: '{n} failed project in eu-de', many: '{n} failed projects in eu-de', none: 'No failed projects in eu-de' } };
  await workplane([MIXED[1], project('p9', 'broken', 'us-south', 'red', 'Deploy failed')], async ({ ask, calls }) => {
    const d = await ask('How many workspace projects failed?');
    assert.equal(calls.length, 1);
    assert.deepEqual([d.cards[0].value, d.cards[0].card.where, d.cards[0].title], [1, { status: 'failed' }, 'Failed projects']);
    assert.doesNotMatch(JSON.stringify(d), /eu-de/);
    assert.doesNotMatch(calls[0].cards, /eu-de/, 'and the prompt has no region to copy');
  }, { reply: `CARD ${JSON.stringify(echo)}` });

  const where = (asked, prompt, more) => cardOf({ ...FAILED, where: asked }, prompt, more)?.where;
  assert.deepEqual(where({ status: 'failed', region: 'eu-de' }, 'what failed in Frankfurt lately'), { status: 'failed', region: 'eu-de' });
  assert.deepEqual(where({ status: ['failed', 'attention'], owner: 'Ben' }, 'which of Maya’s projects failed'), { status: ['failed'] });
  assert.deepEqual(where({ owner: 'Maya K.' }, 'which of Maya’s projects are there'), { owner: 'Maya K.' });
  assert.equal(where({ status: 'failed' }, 'list the projects'), undefined);
  const changes = { title: 'Changes', type: 'list', source: 'activity', fields: ['change'], days: 7 };
  assert.deepEqual([cardOf(changes, 'what changed').within, cardOf(changes, 'what changed this week').within], [undefined, { days: 7 }]);
  // A follow-up keeps what the card on screen had.
  const last = { ...FAILED, where: { status: 'failed', region: 'eu-de' } };
  const prompt = 'as a table';
  assert.deepEqual(where(last.where, prompt, { last, q: readQuestion(prompt, { last }) }), last.where);
  // A saved card brings its own conditions, so those have to be asked for too.
  const saved = { cards: { mine: { card: { ...FAILED, title: 'Morning check' } } } };
  const picks = (p) => read('CARD {"card":"mine"}', p, saved).picks.length;
  assert.deepEqual([picks('anything failing'), picks('show the morning check'), picks('list the projects')], [1, 1, 0]);
});

test('an earlier code block keeps its closing fence, and a card inside "card" is read', () => {
  const line = JSON.stringify(FAILED);
  const code = 'Run this:\n```\nibmcloud login\n```';
  for (const reply of [`${code}\nCARD ${line}`, `${code}\n${line}`, `${code} CARD ${line}`, `${code}\n\`\`\`json\nCARD ${line}\n\`\`\``]) {
    const got = read(reply, 'which projects failed');
    assert.deepEqual([got.text, got.picks.length], [code, 1], reply);
  }
  for (const reply of [`Two.\n${JSON.stringify({ card: FAILED })}`, `Two.\nCARD ${JSON.stringify({ card: FAILED })}`]) {
    const got = read(reply, 'which projects failed');
    assert.deepEqual([got.text, got.picks[0]?.card.where], ['Two.', { status: 'failed' }], reply);
  }
});

test('card-like JSON with no CARD before it stays when it may be the person’s own', () => {
  const theirs = 'Your file has:\n{"type":"list","source":"inventory","fields":["sku"]}';
  assert.deepEqual(read(theirs, 'what is in here'), { text: theirs, picks: [], bad: false });
  const cut = 'Your file has:\n{"type":"list","source":"inventory","fields":["sk';
  assert.equal(read(cut, 'what is in here').text, cut);
  const ours = `Your file has:\n${JSON.stringify(FAILED)}`;
  assert.equal(read(ours, 'what is in here', { attached: true }).text, ours);
  assert.equal(read(ours, 'what is in here').text, 'Your file has:');
});

test('beside a card, a claim about something it doesn’t show goes, and advice stays', () => {
  const shown = [{ own: FAILED, result: { type: 'list', title: 'Failed projects', total: 1, rows: [{ cells: ['cost-tracker', 'Deploy failed'] }] }, chip: { phrase: ['', 1, ' failed project'] } }];
  for (const [said, gets] of [
    ['One project failed. Ben owns cost-tracker.', 'One project failed.'],
    ['One project failed. It costs $40 a month.', 'One project failed.'],
    ['Cost-tracker is in us-east. Raise the quota.', 'Raise the quota.'],
    ['One project failed. Ask the owner to redeploy cost-tracker.', 'One project failed. Ask the owner to redeploy cost-tracker.'],
    ['cost-tracker failed. You could move it to us-east.', 'cost-tracker failed. You could move it to us-east.']
  ]) assert.equal(wordsAround(said, shown), gets, said);
});
