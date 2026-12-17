import test from 'node:test';
import assert from 'node:assert/strict';
import { readCards, tidyCard, wordsAround } from '../src/cards/ask.js';
import { projectsInWords, readQuestion } from '../src/cards/question.js';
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

/** A card as [type, source, where or group, days], or the words, or 'model'. */
const answerTo = (prompt, { projects = MIXED, last = null, history } = {}) => {
  const q = readQuestion(prompt, { projects, last, history });
  const plan = sureCard(q, last, history);
  if (!plan) return sureWords(q, projects)?.reply || 'model';
  const { card, errors } = tidyCard(plan, prompt);
  assert.equal(errors, undefined, prompt);
  return [card.type, card.source, card.group || card.where || {}, ...(card.within ? [card.within.days] : [])];
};
const FAIL = { status: 'failed' };
const TROUBLE = { status: ['failed', 'attention'] };
const SOUTH = { region: 'us-south' };
const FAILED_CARD = { title: 'Failed projects', type: 'list', source: 'projects', where: FAIL, fields: ['project', 'state'] };
const TIMERS = { title: 'Timers', type: 'list', source: 'timers', fields: ['project', 'ends'] };
const each = (text) => text.split(/[|\n]/).map((x) => x.trim());

test('a question is answered by rule only when the whole sentence is one the rules know', () => {
  for (const [want, questions] of [
    [['list', 'projects', TROUBLE], `Is every project healthy?|Are projects healthy?|Are all projects green?|Is everything green?|Are all projects healthy?|Are our projects ok?|what needs attention?|any problems?|do any projects have issues?|which projects need attention right now
      all projects healthy?|all our projects healthy?|projects healthy?|our projects green?|do we have all our projects healthy?|are our projects all green?|everything ok?`],
    [['list', 'projects', FAIL], `Which projects failed?|show me our failed projects please|what’s broken?|did any projects fail today?|which deploys failed this week?|Which of our projects failed?|any projects failing?|did anything fail?|has anything failed?|all projects failing?`],
    [['list', 'projects', { status: 'healthy' }], 'which projects are green?|list the healthy projects|show projects that are healthy'],
    [['list', 'projects', SOUTH], 'projects in us-south|which projects are in Dallas?|what projects do we have in the us-south region'],
    [['list', 'projects', { ...FAIL, ...SOUTH }], 'which projects failed in us-south?|in us-south, which projects failed?|show failed projects in us-south'],
    [['list', 'projects', {}], 'list our projects|projects?|do we have any projects|What projects do we have?'],
    [['number', 'projects', { status: 'healthy' }], 'how many projects are healthy?|how many healthy projects do we have'],
    [['number', 'projects', FAIL], 'how many projects failed?|how many failed projects do we have|how many deploys failed'],
    [['chart', 'projects', 'state'], 'how are our projects doing?|how’s the projects looking|what’s the status of our projects|projects by status|status of our projects'],
    [['chart', 'projects', 'region'], 'projects by region|what regions are we in?|how many projects per region'],
    [['list', 'activity', {}, 7], 'what changed this week?|what’s new?|recent activity|who changed what this week|show activity'],
    [['list', 'activity', {}, 3], 'what changed in the last 3 days'],
    [['list', 'timers', {}, 3], 'which timers end soon?|timers ending soon'],
    [['list', 'catalog', { updateAvailable: true }], 'which templates have updates?|templates out of date|any template updates?'],
    [['list', 'catalog', {}], 'show the team catalog|what’s in our catalog?'],
    [['number', 'allowance', { whose: 'mine' }], 'how much AI allowance do I have left?|how much AI allowance is left?|my AI allowance|how much AI do I have left?|how much AI allowance do I have?|how much of my AI allowance is left?'],
    [['number', 'allowance', { whose: 'team' }], 'how many tokens does the team have left?|how much AI allowance do we have left'],
    ['Maya K. owns **prod-api**.', 'who owns prod-api?|who is the owner of prod-api'],
    ['model', `do we have all healthy projects?|list all projects green|which projects haven’t failed?|which US projects failed|how many tokens this month?|what changed in the last 0 days|changes in the last 0 weeks|timers ending in the next 0 days
      Which projects are ok?|List the projects that are ok|Which projects do we have to look at?|Which projects are on right now?|How many projects are still going?|Which projects are going to fail?|Are we going to fail?
      Who changed the look?|Who changed our team name?|Is the name ok?|Is the team ok?|Is the prod-api url ok?|Can you update the templates?|end the timers|Did any timers expire?|When did our sandboxes expire?|List our tokens|Which tokens do we have?|What does prod-api own?|deploys in progress last week
      which projects failed and why?|which projects have not failed?|what isn’t healthy?|which projects failed and what changed?|how many regions are we in?|which projects are failed or healthy|which projects failed? which are healthy?|list my projects|which of my projects failed|which projects are deployed?|which projects are not deployed?
      which projects failed in us-south and eu-de|projects in the us|projects outside eu-de|what are templates?|what are projects?|what is the team catalog?|is it healthy?|did the project fail?|which 3 projects failed|which projects failed yesterday|which projects failed in the last 3 hours|who changed the notes|any outages?|any notices?
      update our templates|which projects will fail?|how healthy are our projects?|are any projects healthy?|which templates are up to date|the newest projects|how many deploys this week|which timers expired last week|which sandboxes expire next week|failed projects, sorted by owner|how many tokens have I used?|chart of changes|did web project fail?|which projects?|us-south?
      which projects failed besides @web|failed projects that need attention|what changed in us-south this week|which timers run out tomorrow|which templates are behind|who owns web?|who owns prod-api and web?|who owned prod-api before?|when was prod-api last deployed?|what does prod-api cost?|is prod-api secure?`]
  ]) for (const prompt of each(questions)) assert.deepEqual(answerTo(prompt), want, prompt);
});

test('after a card, a bare question changes it and one with its own subject starts again', () => {
  const both = { ...FAIL, ...SOUTH };
  const frankfurt = { ...FAIL, region: 'eu-de' };
  for (const [last, want, questions] of [
    [FAILED_CARD, ['list', 'projects', both], 'us-south?|any in us-south?|which are in us-south?|only us-south|what about us-south'],
    [FAILED_CARD, ['number', 'projects', both], 'how many in us-south?'],
    [FAILED_CARD, ['list', 'projects', frankfurt], 'and Frankfurt?|show Frankfurt instead'],
    [FAILED_CARD, ['table', 'projects', both], 'now us-south and as a table'],
    [FAILED_CARD, ['chart', 'projects', 'region'], 'by region|the projects by region'],
    [FAILED_CARD, ['list', 'projects', { status: 'healthy' }], 'only the healthy ones'],
    [FAILED_CARD, ['number', 'projects', SOUTH], 'in us-south, how many projects do we have?'],
    [FAILED_CARD, ['list', 'projects', SOUTH], 'just list all projects in us-south'],
    [FAILED_CARD, ['number', 'projects', {}], 'how many projects do we have?'],
    [FAILED_CARD, 'model', 'not us-south|only us-south and eu-de|only mine|sort by owner|in us-south, which is best?|last 7 days|projects?|what’s wrong?'],
    [TIMERS, 'model', 'which projects?|us-south?|only failed ones']
  ]) for (const prompt of each(questions)) assert.deepEqual(answerTo(prompt, { last }), want, prompt);
  // "by region" keeps what the card counts; the projects by region are all of them.
  assert.deepEqual([sureCard(readQuestion('by region'), FAILED_CARD).where, sureCard(readQuestion('the projects by region'), FAILED_CARD).where], [FAIL, {}]);
  assert.deepEqual(answerTo('the last 30 days', { last: { title: 'Changes', type: 'list', source: 'activity', within: { days: 7 }, fields: ['change'] } }), ['list', 'activity', {}, 30]);
});

test('with no subject, a question is about what was being discussed, so it goes to the model', () => {
  const history = [{ role: 'user', content: 'tell me about the radio' }, { role: 'assistant', content: 'It failed.' }];
  for (const prompt of each('anything wrong?|what’s wrong?|is everything ok?|everything green?|what happened?|what failed?|is anything broken?|any problems?|did anything fail?|has anything failed?|what needs attention?')) {
    assert.notEqual(answerTo(prompt), 'model', `${prompt} on its own`);
    assert.deepEqual([answerTo(prompt, { history }), answerTo(prompt, { last: FAILED_CARD })], ['model', 'model'], prompt);
  }
  for (const prompt of each('which projects failed?|how many deploys failed?|is anything being deployed?|what changed this week?|which timers end soon?|show the team catalog|how much AI do I have left?')) assert.notEqual(answerTo(prompt, { history }), 'model', prompt);
});

test('a follow-up keeps the card’s name, words and grouping unless it changes what is counted', () => {
  const own = { title: 'Broken things', phrase: { one: '{n} broken', many: '{n} broken', none: 'None broken' } };
  const card = { ...FAILED_CARD, ...own };
  const after = (prompt, last) => sureCard(readQuestion(prompt, { last }), last);
  const names = ({ title, phrase }) => ({ title, phrase });
  assert.deepEqual(names(after('as a table', card)), own);
  assert.equal(after('only us-south', card).title, 'Failed projects in us-south');
  assert.equal(after('by region', card).title, 'Failed projects by region');
  const chart = { ...own, type: 'chart', source: 'projects', group: 'region', style: 'bar' };
  assert.deepEqual([after('as a chart', chart).group, names(after('as a chart', chart))], ['region', own]);
  assert.equal(tidyCard(after('as a chart', { title: 'Changes', type: 'chart', source: 'activity', group: 'kind', style: 'bar', within: { days: 7 } }), 'as a chart').errors, undefined);
  assert.equal(after('only us-south', { ...chart, group: 'owner' }).title, 'Projects by owner in us-south');
});

test('files, mentions, More detail, skills and switches go as before', async () => {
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
  const of = (prompt, projects = MIXED) => sureWords(readQuestion(prompt, { projects }), projects)?.reply || '';
  assert.equal(of('Who owns prod-api?'), 'Maya K. owns **prod-api**.');
  assert.match(of('what are the outputs of prod-api?'), /^\*\*prod-api\*\*:\n\n- app_url: `v0`\n- out_1: hidden\n[\s\S]*- and 2 more, in the project’s outputs$/);
  assert.equal(of('what is the prod-api url'), '**prod-api**:\n\n- app_url: `v0`');
  const hidden = [{ ...MIXED[1], configsUnavailable: true, owner: { name: 'maya@corp.example' } }];
  assert.deepEqual([of('what are the outputs of prod-api?', hidden), of('who owns prod-api?', hidden)], ['', ''], 'not read, or not named, isn’t none');
  await workplane(MIXED, async ({ ask, calls }) => {
    const d = await ask('what are the outputs of prod-api?');
    assert.deepEqual([d.modelUsed, d.cards, d.actions, calls.length], ['none', undefined, [{ type: 'external', label: 'Open in IBM Cloud', url: 'https://cloud.ibm.com/projects' }], 0]);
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

test('a region nobody asked for is dropped from a model’s card and its words; every other condition stays', async () => {
  const echo = { ...FAILED, type: 'number', title: 'Failed projects in eu-de', fields: undefined, where: { status: 'failed', region: 'eu-de' }, phrase: { one: '{n} failed project in eu-de', many: '{n} failed projects in eu-de', none: 'No failed projects in eu-de' } };
  await workplane([MIXED[1], project('p9', 'broken', 'us-south', 'red', 'Deploy failed')], async ({ ask, calls }) => {
    const d = await ask('How many workspace projects failed?');
    assert.equal(calls.length, 1);
    assert.deepEqual([d.cards[0].value, d.cards[0].card.where, d.cards[0].title], [1, { status: 'failed' }, 'Failed projects']);
    assert.doesNotMatch(JSON.stringify(d), /eu-de/);
    assert.doesNotMatch(calls[0].cards, /eu-de/, 'and the prompt has no region to copy');
  }, { reply: `CARD ${JSON.stringify(echo)}` });

  // [question, what the model put on its card]
  for (const [prompt, asked, more = {}] of [
    ['failed projects in Germany', { ...FAIL, region: 'eu-de' }],
    ['failed projects in the UK', { ...FAIL, region: 'eu-gb' }],
    ['US only', { region: 'us-south' }],
    ['which US projects failed', { ...FAIL, region: 'us-south' }],
    ['which projects have not failed?', { status: 'healthy' }],
    ['which projects haven’t failed?', { status: 'healthy' }],
    ['failed projects in eu de', { ...FAIL, region: 'eu-de' }],
    ['which of my projects failed', { ...FAIL, owner: 'Maya K.' }],
    ['projects that did not deploy', { status: 'draft' }],
    ['anything crashed?', FAIL],
    ['which projects are stuck', { status: 'attention' }],
    ['who was invited recently', { kind: 'people' }, { source: 'activity', fields: ['who'], days: 7 }],
    ['what changed in the docs this week', { kind: 'notes' }, { source: 'activity', fields: ['change'], days: 7 }],
    ['what changed in the past 48h', undefined, { source: 'activity', fields: ['change'], days: 2 }],
    ['what changed in the last fortnight', undefined, { source: 'activity', fields: ['change'], days: 14 }],
    ['what changed since Monday', undefined, { source: 'activity', fields: ['change'], days: 2 }],
    ['which timers run out tomorrow', undefined, { source: 'timers', fields: ['project'], days: 2 }],
    ['which templates are behind', { updateAvailable: true }, { source: 'catalog', fields: ['template'] }]
  ]) {
    const { days, ...rest } = more;
    const card = { title: 'x', type: 'list', source: 'projects', fields: ['project'], ...(asked ? { where: asked } : {}), ...rest };
    await workplane(MIXED, async ({ ask, calls }) => {
      const d = await ask(prompt);
      assert.deepEqual([calls.length, d.cards?.[0].card.where, d.cards?.[0].card.within?.days], [1, asked, days], prompt);
    }, { reply: `CARD ${JSON.stringify({ ...card, ...(days ? { days } : {}) })}` });
  }
  // A follow-up keeps the region of the card on screen; a saved card for a region nobody named isn't the answer.
  const last = { ...FAILED, where: { ...FAIL, region: 'eu-de' } };
  for (const prompt of ['as a table', 'how many is that?', 'can I see that in a table', 'with their status']) {
    assert.deepEqual(cardOf(last, prompt, { last, q: readQuestion(prompt, { last }) })?.where, last.where, prompt);
  }
  const notFailed = 'which projects haven’t failed?';
  assert.deepEqual(read(`CARD ${JSON.stringify({ ...FAILED, title: 'Healthy projects', where: { status: 'healthy' } })}`, notFailed, { q: readQuestion(notFailed) }).picks[0].notes, [], 'nothing says it can’t be narrowed by “failed”');
  for (const prompt of ['which projects have not failed?', 'projects without problems']) assert.equal(projectsInWords(readQuestion(prompt), { projects: MIXED }), '', prompt);
  assert.equal(read('CARD {"card":"mine"}', 'how many workspace projects failed', { cards: { mine: { card: last } } }).picks.length, 0);
});

test('what couldn’t be read is said: projects beside the count, and owners that aren’t known yet', async () => {
  const unreadable = project('p8', 'locked', '', 'neutral', 'Unknown', { configsUnavailable: true });
  await workplane([...MIXED, unreadable], async ({ ask }) => {
    assert.equal((await ask('How many projects failed?')).reply, '1 failed project, but 1 project couldn’t be read.');
    const owners = await ask('projects by owner');
    assert.deepEqual(owners.cards[0].points, [{ label: 'Unknown', value: 5 }]);
  });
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
