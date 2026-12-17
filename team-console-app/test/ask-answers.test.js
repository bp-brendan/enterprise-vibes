import test from 'node:test';
import assert from 'node:assert/strict';
import { approxTokens } from '../src/aiEstimates.js';
import { fits, projectsNamed, readQuestion, wordsPrompt } from '../src/cards/question.js';
import { fakeIamService, PROD_ENV, startServer } from './helpers.js';

// What Ask answers with. The first answer to a question is the answer itself: a card only when a card is one.
const failed = { status: 'failed' };
const trouble = { status: ['failed', 'attention'] };
const card = (type, source, where = {}) => ({ type, source, where });
const NO_RULE = /scripted answers and can’t answer that one/;
const BILLING = /doesn’t hold what .*cost.*cloud\.ibm\.com\/billing/;
const radio = 'prod-internal-radio';

/** [question, the card's shape or what the words must say] */
const TABLE = [
  // The ones reported as always giving the project list.
  ['who owns the radio project', /^Maya K\. owns \*\*prod-internal-radio\*\*\.$/],
  [`tell me about ${radio}`, /us-south: Deploy failed[\s\S]*Maya K\. owns it/],
  ['which project costs the most', BILLING],
  ['when was it last deployed', /^Which project do you mean\?/],
  ['what are its outputs', /^Which project do you mean\?/],
  ['where is its URL', /^Which project do you mean\?/],
  ['what does dev-sandbox-vpc do', /us-east[\s\S]*From team notes: Team sandbox active/],
  ['which should I work on first', /^Start with \*\*prod-internal-radio\*\*/],
  ['are any using watsonx', /^- \*\*team-ai-gateway\*\*: watsonx_project_id/],
  ['what services do our projects use', /code engine app[\s\S]*resources/],
  ['are our projects secure', /doesn’t check security[\s\S]*security-compliance/],
  ['compare our projects', /\| Project \| State \| Region \| Owner \|/],
  // The ones cards answer.
  ['which projects failed this week?', card('list', 'projects', failed)],
  ['which projects have problems?', card('list', 'projects', trouble)],
  ['how are our projects doing?', card('chart', 'projects')],
  ['what needs attention?', card('list', 'projects', trouble)],
  ['how many projects are in us-south?', card('number', 'projects', { region: 'us-south' })],
  ['which deploys are running?', card('list', 'deploys', { stage: ['validating', 'approving', 'deploying'] })],
  ['what changed this week?', card('list', 'activity')],
  ['how much AI allowance do I have left?', card('number', 'allowance', { whose: 'mine' })],
  ['which timers end soon?', card('list', 'timers')],
  ['show me projects by region', card('chart', 'projects')],
  // Other ways of asking.
  ['who’s responsible for the analytics lake?', /^Marcus D\. owns/],
  ['is the retail platform ok?', /retail-platform-prod\*\* is in us-south: Needs attention/],
  ['how much are we spending on the sandbox project', BILLING],
  ['got a link to the ai gateway', /gateway_url: `https:/],
  ['when did retail-platform-prod last get deployed', /doesn’t hold when \*\*retail-platform-prod\*\* was last deployed/],
  ['do we have a project with a public IP', /^- \*\*dev-sandbox-vpc\*\* public_gateway_ip/],
  ['what’s the bucket name for stage-analytics-lake', /cos_bucket `stage-data-lake`/],
  ['does anyone own team-ai-gateway', /^Nobody is set as the owner/],
  ['which projects does Maya own', /^Maya K\. owns \*\*prod-internal-radio\*\*\.$/],
  ['projects with no owner', /^Nobody owns \*\*team-ai-gateway\*\*\.$/],
  ['what is edge-observability-hub for', /doesn’t hold a description/],
  ['how old is the retail project', /^I can’t answer that about/],
  ['when does dev-sandbox-vpc expire', /torn down by its self-destruct timer on/],
  ['can I delete dev-sandbox-vpc', /^I can’t answer that about/],
  ['which of our projects are written in python', NO_RULE],
  ['which project has the most configs', NO_RULE],
  ['who broke prod', NO_RULE],
  ['what’s the weather', NO_RULE],
  ['list all our projects', card('list', 'projects')],
  ['any projects in eu-de?', card('list', 'projects', { region: 'eu-de' })],
  ['what regions are we in', card('chart', 'projects')],
  ['show failed projects as a table', card('table', 'projects', failed)],
  ['did anyone edit the notes today', /team notes/i],
  ['which projects are green', card('list', 'projects', { status: 'healthy' })],
  ['which are the newest projects', NO_RULE],
  ['do any projects run on openshift', /^Workplane sees no openshift in your projects’ resources or outputs, but it doesn’t read everything/],
  ['give me an overview of the workspace', /workspace summary across/]
];

const shape = (d) => (d.cards?.length ? card(d.cards[0].type, d.cards[0].source, d.cards[0].card.where || {}) : 'text');

test('the demo answers the question asked: in words, or with a card that fits it', async () => {
  const srv = await startServer({ DEMO_MODE: 'true' });
  const ask = async (body) => (await fetch(`${srv.baseUrl}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
  const check = (prompt, d, want) => {
    if (want instanceof RegExp) {
      assert.equal(shape(d), 'text', prompt);
      assert.match(d.reply, want, prompt);
      if (!/overview/.test(prompt)) assert.doesNotMatch(d.reply, /workspace summary/, prompt);
    } else assert.deepEqual(shape(d), want, prompt);
  };
  try {
    for (const [prompt, want] of TABLE) check(prompt, await ask({ prompt }), want);

    // After a card: a change to it, or a question of its own.
    const first = (await ask({ prompt: 'which projects have problems?' }));
    const shown = first.cards[0];
    const after = { card: shown.name ? { name: shown.name, filters: shown.asked } : { card: shown.draft }, history: [{ role: 'user', content: 'which projects have problems?' }, { role: 'assistant', content: first.reply }] };
    for (const [prompt, want] of [
      ['only us-south', card('list', 'projects', { ...trouble, region: 'us-south' })],
      ['as a chart', card('chart', 'projects', trouble)],
      ['who owns the radio project', /^Maya K\. owns/],
      ['what about cost?', BILLING],
      ['and who owns them?', /Maya K\./],
      ['now tell me a joke', NO_RULE],
      ['in us-south, which is best?', NO_RULE],
      ['what changed this week?', card('list', 'activity')]
    ]) check(`after a card: ${prompt}`, await ask({ prompt, ...after }), want);

    // "It" is the project just talked about.
    const history = [{ role: 'user', content: `tell me about ${radio}` }, { role: 'assistant', content: 'It is in us-south.' }];
    for (const [prompt, want] of [['when was it last deployed', /doesn’t hold when \*\*prod-internal-radio\*\* was/], ['what are its outputs', /app_url/], ['where is its URL', /app_url/], ['how many projects failed?', card('number', 'projects', failed)]]) check(`about it: ${prompt}`, await ask({ prompt, history }), want);
    assert.doesNotMatch((await ask({ prompt: 'what is the retail-platform-prod password' })).reply, /hunter|postgres_admin_password: `/, 'a sensitive output stays hidden');
  } finally {
    await srv.close();
  }
});

/* ---------- A real model, whatever it says ---------- */
const PROJECTS = [
  { id: 'p1', name: radio, region: 'us-south', statusTone: 'red', statusLabel: 'Deploy failed', needsAttentionState: [], outputs: [{ key: 'app_url', value: 'radio.workplane.example' }] },
  { id: 'p2', name: 'api', region: 'eu-de', statusTone: 'green', statusLabel: 'Deployed', needsAttentionState: [], outputs: [] }
];
const BROAD = 'CARD {"title":"Projects","type":"list","source":"projects","fields":["project","state"]}';

async function withModel(reply, fn) {
  const sent = [];
  const watsonxService = {
    getAllowance: async () => ({ month: '2026-12', resetsOn: '2027-01-01', person: { used: 1, cap: 1000 }, team: { used: 1, limit: 9999 }, blocked: null }), allowedModels: () => [], modelFor: () => 'm',
    chat: async ({ contextData }) => { sent.push(contextData); return { reply: typeof reply === 'function' ? reply() : reply, actions: [], modelUsed: 'm' }; }
  };
  const projectsService = { listProjects: async () => structuredClone(PROJECTS), listSuggestions: async () => ({ enabled: false, suggestions: [] }) };
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService(), watsonxService, projectsService });
  const ask = async (prompt, extra = {}) => (await fetch(`${srv.baseUrl}/api/chat`, { method: 'POST', headers: { Cookie: srv.cookieFor('user@corp.example'), 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt, ...extra }) })).json();
  try { await fn({ ask, sent }); } finally { await srv.close(); }
}

test('a model that adds the project list to everything: the list goes, its answer stays, word for word', async () => {
  const wordsOnly = TABLE.filter(([, want]) => want instanceof RegExp && !/overview/.test(want)).map(([p]) => p).filter((p) => !/overview|weather/.test(p));
  const said = 'Maya owns 3 of them, and 12 people use it.';
  await withModel(`${said}\n${BROAD}`, async ({ ask }) => {
    const direct = [];
    for (const prompt of wordsOnly) {
      const d = await ask(prompt);
      // Who owns a project and its outputs: Workplane says those itself.
      if (d.modelUsed === 'none') direct.push(prompt);
      else assert.deepEqual([d.cards, d.reply], [undefined, said], prompt);
    }
    const last = { card: { card: { title: 'Failed', type: 'list', source: 'projects', where: { status: 'failed' }, fields: ['project'] } } };
    assert.equal((await ask('what is the weather like', last)).cards, undefined, 'after a card too');
    assert.equal((await ask('list our projects')).cards.length, 1, 'and stays where it is the answer');
  });
});

test('a card dropped with nothing said: Workplane answers from what it holds, or says it doesn’t', async () => {
  for (const reply of [BROAD, `Here are your projects.\n${BROAD}`]) {
    await withModel(reply, async ({ ask }) => {
      assert.match((await ask('which project costs the most')).reply, BILLING);
      assert.match((await ask(`where is ${radio}’s URL`)).reply, /app_url: `radio\.workplane\.example`/);
      assert.match((await ask('which projects are written in python')).reply, /couldn’t find that in what Workplane holds/);
    });
  }
});

test('a card for the one project a question names may stay; a wrong figure takes only its own sentence away', async () => {
  const one = `It failed.\nCARD {"title":"Radio","type":"list","source":"projects","where":{"project":"${radio}"},"fields":["project","state"]}`;
  await withModel(one, async ({ ask }) => assert.equal((await ask(`how is ${radio} doing`)).cards[0].total, 1));
  await withModel('There are 9 of them. The radio one failed.\nCARD {"card":"failed-deploys"}', async ({ ask }) => assert.equal((await ask('which projects failed in the workspace?')).reply, 'The radio one failed.'));
});

test('the card format is sent only when a card could answer, and words get the owners the state leaves out', async () => {
  await withModel('ok', async ({ ask, sent }) => {
    await ask(`who owns ${radio}`);
    assert.match(sent.at(-1).cardsPrompt, /^## How to answer this[\s\S]*Never guess[\s\S]*Project owners: prod-internal-radio: /);
    await ask('which project costs the most');
    assert.ok(approxTokens(sent.at(-1).cardsPrompt) < 100, String(approxTokens(sent.at(-1).cardsPrompt)));
    await ask('which projects failed in the workspace?');
    assert.match(sent.at(-1).cardsPrompt, /^## Cards/);
    assert.ok(approxTokens(sent.at(-1).cardsPrompt) <= 510, String(approxTokens(sent.at(-1).cardsPrompt)));
  });
});

test('reading a question: project names, and everyday words that aren’t one', () => {
  const projects = [{ name: 'web' }, { name: 'prod-payments' }, { name: 'stage-payments' }, { name: 'prod-radio' }];
  const named = (t) => projectsNamed(t, projects).map((p) => p.name);
  assert.deepEqual(named('is the radio one ok'), ['prod-radio']);
  assert.deepEqual(named('what about payments'), [], 'two projects share it');
  assert.deepEqual(named('prod-payments and prod-radio'), ['prod-payments', 'prod-radio']);
  assert.deepEqual(named('which prod projects failed'), []);
  assert.deepEqual(projectsNamed('what changed', [{ name: 'changed' }]), []);
  const q = readQuestion('which projects failed', { projects });
  assert.equal(fits({ source: 'projects', type: 'list', where: { status: 'failed' } }, q), true);
  assert.equal(fits({ source: 'projects', type: 'list' }, q), false, 'the whole list doesn’t answer which failed');
  assert.equal(fits({ source: 'projects', type: 'list' }, readQuestion('which projects are green', { projects })), false);
  assert.equal(fits({ source: 'allowance', type: 'number', where: { whose: 'mine' } }, q), false);
  assert.match(wordsPrompt(readQuestion('who owns web', { projects }), [{ name: 'web', owner: { name: 'a@corp.example' } }]), /^(?!.*@)/s, 'never an email address');
});
