import test from 'node:test';
import assert from 'node:assert/strict';
import { readCards, readDraft, wordsAround } from '../src/cards/ask.js';
import { mockAnswer } from '../src/cards/demo.js';
import { fits, projectsInWords, readQuestion } from '../src/cards/question.js';
import { sureCard, sureWords } from '../src/cards/rules.js';
import { STARTER_CARDS } from '../src/cards/starters.js';
import { fakeIamService, PROD_ENV, startServer } from './helpers.js';

const ME = 'user@corp.example';
const FAILED = { title: 'Failed projects', type: 'list', source: 'projects', where: { status: 'failed' }, fields: ['project', 'state'] };
const PROJECTS = [
  { id: 'p1', name: 'web', region: 'eu-de', status: 'deploy_failed', statusLabel: 'Deploy failed', statusTone: 'red', needsAttentionState: [], outputs: [] },
  { id: 'p2', name: 'api', region: 'us-south', status: 'deployed', statusLabel: 'Deployed', statusTone: 'green', needsAttentionState: [], outputs: [] }
];
const line = JSON.stringify(FAILED);
const pretty = JSON.stringify(FAILED, null, 2);
const cards = { 'failed-deploys': { card: STARTER_CARDS['failed-deploys'] } };
const read = (reply, prompt = 'which projects failed?') => readCards(reply, { cards, filtersFor: (_c, f) => f, prompt });

test('a card is found wherever the model put it, and its JSON never stays in the text', () => {
  for (const [reply, text] of [
    [`Two failed.\nCARD ${line}`, 'Two failed.'],
    [`Two failed.\nCARD ${pretty}\nRaise the quota.`, 'Two failed.\n\nRaise the quota.'],
    [`Two failed.\n\`\`\`json\n${pretty}\n\`\`\`\nMore.`, 'Two failed.\n\nMore.'],
    [`Two failed.\n\`\`\`\nCARD ${line}\n\`\`\``, 'Two failed.'],
    [`Two failed.\nCARD\n\`\`\`json\n${pretty}\n\`\`\``, 'Two failed.'],
    [`Two failed.\nCARD\n${line}`, 'Two failed.'],
    [`Two failed.\n**CARD** ${line}`, 'Two failed.'],
    [`Two failed. CARD ${line} Ask for more.`, 'Two failed. Ask for more.'],
    [`Two failed.\n${line}`, 'Two failed.'],
    [`Two failed.\nCARD [${line}]`, 'Two failed.'],
    [`Two failed.\nCARD ${line.replace('"state"]', '"state",],')}`, 'Two failed.']
  ]) {
    const got = read(reply);
    assert.deepEqual([got.text, got.picks.length, got.bad, got.picks[0].card.where], [text, 1, false, { status: 'failed' }], reply);
  }
  for (const reply of ['Text.\nCARD {"title":"Failed","type":"list","sou', 'Text.\n```json\n{"title":"Failed","type":"list","sou', 'Text.\nCARD', 'Text.\n{"card":"nope"}', `Text.\n${JSON.stringify({ ...FAILED, rank: 1 })}`]) {
    assert.deepEqual(read(reply), { text: 'Text.', picks: [], bad: true }, reply);
  }
  assert.deepEqual(readDraft(line.replace('"state"]', '"state",],')).card.fields, ['project', 'state'], 'make-a-card too');
});

test('JSON that isn’t a card, or that someone asked for, stays as it is', () => {
  const config = 'Use this:\n```json\n{\n  "cards": { "enabled": false },\n  "apps": [{"id":"a"}]\n}\n```\nThen commit it.';
  const example = `Save this file:\n\`\`\`json\n${pretty}\n\`\`\`\nThen commit it.`;
  for (const [reply, prompt] of [[config, 'How do I turn cards off?'], [config, 'what goes in the repo'], [example, 'How do I write a card by hand?'], [example, 'show me an example card file'], ['Send `{"a": 1}`, see [docs](https://x.example).\n\n\n\nDone  now', 'what do I send'], ['We sell CARD {x} readers', 'x']]) {
    assert.deepEqual(read(reply, prompt), { text: reply, picks: [], bad: false }, prompt);
  }
});

test('beside a card, what helps stays and what the card contradicts goes', () => {
  const result = { type: 'list', title: 'Failed projects', total: 1, rows: [{ cells: ['web', 'Deploy failed'] }] };
  const words = (text, shown = [{ own: FAILED, result, chip: { phrase: ['', 1, ' failed project'] } }], notes) => wordsAround(text, shown, notes);
  for (const [said, gets] of [
    ['One project failed. Raise the quota first, then redeploy web.', 'One project failed. Raise the quota first, then redeploy web.'],
    ['9 projects failed. Raise the quota to 20 first.', '1 failed project.\n\nRaise the quota to 20 first.'],
    ['There are 9. Most failed on quota.\n\nNext steps:\n1. Raise the quota to 20.\n2. Redeploy **web**.', '1 failed project.\n\nNext steps:\n1. Raise the quota to 20.\n2. Redeploy **web**.'],
    ['Here are the failed projects:\n- web: Deploy failed\n- api: Deploy failed', '1 failed project.'],
    ['No projects failed. Don’t redeploy before 5 minutes have passed.', '1 failed project.\n\nDon’t redeploy before 5 minutes have passed.'],
    ['Nothing failed. All 7 projects are healthy.', '1 failed project.'],
    ['', '1 failed project.']
  ]) assert.equal(words(said), gets, said);
  assert.equal(words('One project failed.\nRaise the quota.', undefined, ['As of now.']), 'One project failed. As of now.\nRaise the quota.');
});

/** A server whose model says exactly this. */
async function withModel(reply, fn) {
  const watsonxService = {
    getAllowance: async () => ({ month: '2026-12', resetsOn: '2027-01-01', person: { used: 1, cap: 1000 }, team: { used: 1, limit: 9999 }, blocked: null }), allowedModels: () => [], modelFor: () => 'm',
    chat: async ({ contextData, attachments, mentionBlock }) => { sent.push({ cards: contextData.cardsPrompt || '', attachments, mentionBlock }); return { reply, actions: [], modelUsed: 'm' }; }
  };
  const sent = [];
  const projectsService = { listProjects: async () => structuredClone(PROJECTS), listSuggestions: async () => ({ enabled: false, suggestions: [] }) };
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService(), watsonxService, projectsService });
  const call = async (path, body, email = ME, role = 'user', method = body ? 'POST' : 'GET') => {
    const r = await fetch(`${srv.baseUrl}${path}`, { method, headers: { Cookie: srv.cookieFor(email, role), 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, data: await r.json() };
  };
  try { await fn({ srv, call, sent, ask: async (prompt, more) => (await call('/api/chat', { prompt, ...more })).data }); } finally { await srv.close(); }
}

test('a card that can’t be shown leaves an answer that stands on its own', async () => {
  for (const bad of ['CARD {"title":"Failed","type":"list","sou', `CARD ${JSON.stringify({ ...FAILED, fields: ['project', 'cost'] })}`, 'CARD {"card":"nope"}']) {
    for (const intro of ['Here are the failed projects.', 'These projects failed:', 'The failed projects are listed below.', '']) {
      await withModel(`${intro}\n${bad}`, async ({ ask }) => {
        const d = await ask('Which projects failed in the workspace?');
        assert.deepEqual([d.cards, d.reply], [undefined, 'Right now:\n\n- **web** is in eu-de: Deploy failed.'], `${intro} ${bad}`);
        assert.equal((await ask('any failed workspace projects in us-south?')).reply, 'Right now Workplane shows no failed projects in us-south.');
        assert.match((await ask('what changed in the workspace this week?')).reply, /couldn’t put a card together/);
      });
    }
    await withModel(`Maya is fixing web.\n${bad}`, async ({ ask }) => assert.equal((await ask('Which projects failed in the workspace?')).reply, 'Maya is fixing web.'));
  }
});

test('with a file attached the answer is words, and a mention goes along with a card', async () => {
  await withModel(`It’s a quota error.\nCARD ${line}`, async ({ ask, sent }) => {
    const file = { name: 'deploy.log', text: 'Error: quota exceeded' };
    const withFile = await ask('Which projects failed?', { attachments: [file] });
    assert.deepEqual([withFile.cards, withFile.reply, withFile.attachments.items?.length ?? withFile.attachments.length], [undefined, 'It’s a quota error.', 1]);
    assert.equal(sent.at(-1).cards, '', 'no card format beside a file');
    const mentioned = await ask('Which projects failed besides @web?', { mentions: [{ type: 'project', id: 'p1' }] });
    assert.deepEqual(mentioned.mentions, [{ type: 'project', label: 'web' }]);
    assert.match(sent.at(-1).mentionBlock, /web/);
    assert.doesNotMatch(mentioned.reply, /CARD|\{/);
    const person = await ask('Which projects failed? Tell @Maya', { mentions: [{ type: 'project', id: 'p2' }] });
    assert.deepEqual([person.cards.length, person.cards[0].total, person.mentions.length], [1, 1, 1]);
  });
});

test('a question too long to ask is refused before anything reads it, and no question is slow to read', async () => {
  await withModel('ok', async ({ call, sent }) => {
    const r = await call('/api/chat', { prompt: 'when is the a-b project '.repeat(17_000) });
    assert.deepEqual([r.status, sent.length], [400, 0]);
    assert.match(r.data.error, /too long \(max 4,000 characters\)/);
  });
  const projects = Array.from({ length: 100 }, (_, i) => ({ id: `${i}`, name: `proj-${i}-alpha-b${i}`, region: 'us-south' }));
  for (const bit of ['when ', 'what does ', 'is the ', 'a', 'a-', ' ', 'our ', 'what’s ', '{', '[', '"', 'last 1 ', 'deployed ', 'tokens ', 'the x ', 'CARD ', '- ', '\n']) {
    const long = bit.repeat(Math.ceil(4000 / bit.length)).slice(0, 4000);
    const from = process.cpuUsage();
    const q = readQuestion(long, { projects, history: Array(50).fill({ role: 'user', content: long }) });
    fits(FAILED, q);
    projectsInWords(q, { projects });
    mockAnswer(q, { projects });
    sureCard(q);
    sureCard(q, FAILED);
    sureWords(q, projects);
    read(long, long);
    wordsAround(long, [{ own: FAILED, result: { type: 'list', title: 'x', total: 0, rows: [] }, chip: null }]);
    // Processor time, so a busy machine doesn't matter. Each takes a few milliseconds.
    assert.ok(process.cpuUsage(from).user < 1_000_000, JSON.stringify(bit));
  }
});

test('members never read the names of cards for Admins, or of ones switched off', async () => {
  await withModel('ok', async ({ srv, call }) => {
    await srv.store.putCard('layoffs-plan', { ...STARTER_CARDS['failed-deploys'], title: 'Secret', visibility: 'admins' });
    await srv.store.updateConfig({ cards: { teamPins: [{ card: 'layoffs-plan' }, { card: 'failed-deploys' }, { card: 'timers-ending-soon' }] } });
    await srv.store.setCardEnabled('timers-ending-soon', false);
    for (const path of ['/api/config', '/api/cards', '/api/cards/home', '/api/bootstrap']) {
      const { data } = await call(path);
      assert.doesNotMatch(JSON.stringify(data), /layoffs-plan|Secret/, path);
    }
    assert.deepEqual((await call('/api/config')).data.cards.teamPins, [{ card: 'failed-deploys' }]);
    assert.deepEqual((await call('/api/cards')).data.pins.team, [{ card: 'failed-deploys' }]);
    const admin = (path) => call(path, null, 'admin@corp.example', 'admin');
    assert.equal((await admin('/api/config')).data.cards.teamPins.length, 3, 'Admins see them all');
    assert.equal((await admin('/api/cards')).data.pins.team.length, 3);
  });
});
