import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { loadConfig } from '../src/config.js';
import { createWatsonxService } from '../src/services/watsonx.js';
import { createStore, sanitizeConsoleConfig } from '../src/store.js';
import { fakeIamService, makeTempDir, PROD_ENV, startServer } from './helpers.js';

const liveIam = { isConfigured: () => true, getAccessToken: async () => 'iam-tok' };

async function withStore(env, fn) {
  const dir = await makeTempDir('tc-ai-');
  try {
    const cfg = loadConfig({ STORAGE_MODE: 'local', DATA_DIR: dir, ...env });
    await fn({ cfg, store: createStore(cfg) });
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

/** A watsonx.ai fetch that counts calls and reports fixed usage. */
function countingFetch(usage = { prompt_tokens: 100, completion_tokens: 20 }) {
  const fn = async () => {
    fn.calls += 1;
    return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }], usage }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  };
  fn.calls = 0;
  return fn;
}

const LIVE_ENV = { DEMO_MODE: 'false', WATSONX_MOCK: 'false', WATSONX_PROJECT_ID: 'wx-1' };

test('the store tracks tokens per person per calendar month', async () => {
  await withStore({ DEMO_MODE: 'false' }, async ({ store }) => {
    await store.addTokenUsage(100, 50, { email: 'Ana@Corp.example', monthKey: '2026-11' });
    await store.addTokenUsage(10, 5, { email: 'ana@corp.example', monthKey: '2026-11' });
    await store.addTokenUsage(1, 1, { email: 'ben@corp.example', monthKey: '2026-11' });
    const nov = await store.getTokenUsage('2026-11');
    assert.equal(nov.totalTokens, 167);
    assert.equal(nov.requests, 3);
    assert.deepEqual(nov.byUser['ana@corp.example'], { inputTokens: 110, outputTokens: 55, totalTokens: 165, requests: 2 });
    assert.equal((await store.getUserTokenUsage('ben@corp.example', '2026-11')).totalTokens, 2);

    // A new month starts from zero for everyone.
    const dec = await store.getTokenUsage('2026-12');
    assert.equal(dec.totalTokens, 0);
    assert.deepEqual(dec.byUser, {});
  });
});

test('addTokenUsage still accepts a month key as its third argument', async () => {
  await withStore({ DEMO_MODE: 'false' }, async ({ store }) => {
    const rec = await store.addTokenUsage(5, 5, '2025-01');
    assert.equal(rec.month, '2025-01');
    assert.equal(rec.totalTokens, 10);
    assert.deepEqual(rec.byUser, {});
  });
});

test('allowance: 30,000 per person by default, Admin override, and 0 means no personal cap', async () => {
  await withStore(LIVE_ENV, async ({ cfg, store }) => {
    const wx = createWatsonxService(cfg, { iamClient: liveIam, store });
    const def = await wx.getAllowance('ana@corp.example', await store.getConfig());
    assert.equal(def.person.cap, 30000);
    assert.equal(def.team.limit, 300000);
    assert.equal(def.blocked, null);
    assert.match(def.resetsOn, /^\d{4}-\d{2}-01$/);

    const custom = await store.updateConfig({ aiMonthlyTokensPerPerson: 500 });
    assert.equal((await wx.getAllowance('ana@corp.example', custom)).person.cap, 500);

    await store.addTokenUsage(400000, 0, { email: 'nobody@corp.example' });
    const uncapped = await store.updateConfig({ aiMonthlyTokensPerPerson: 0 });
    const a = await wx.getAllowance('ana@corp.example', uncapped);
    assert.equal(a.person.cap, 0);
    assert.equal(a.person.reached, false);
    assert.equal(a.blocked, 'team', 'the team-wide stop applies even with no personal cap');
  });
});

test('AI_MONTHLY_TOKENS_PER_PERSON sets the deployment default, and 0 is allowed', () => {
  assert.equal(loadConfig({}).aiMonthlyTokensPerPerson, 30000);
  assert.equal(loadConfig({ AI_MONTHLY_TOKENS_PER_PERSON: '12000' }).aiMonthlyTokensPerPerson, 12000);
  assert.equal(loadConfig({ AI_MONTHLY_TOKENS_PER_PERSON: '0' }).aiMonthlyTokensPerPerson, 0);
  assert.equal(loadConfig({ AI_MONTHLY_TOKENS_PER_PERSON: 'lots' }).aiMonthlyTokensPerPerson, 30000);
});

test('a person at their cap gets a friendly 429 and watsonx.ai is not called', async () => {
  await withStore(LIVE_ENV, async ({ cfg, store }) => {
    const fetchImpl = countingFetch();
    const wx = createWatsonxService(cfg, { iamClient: liveIam, store, fetchImpl });
    const consoleConfig = await store.updateConfig({ aiMonthlyTokensPerPerson: 1000 });
    await store.addTokenUsage(1000, 0, { email: 'ana@corp.example' });
    await assert.rejects(
      wx.chat({ prompt: 'hello', email: 'ana@corp.example', contextData: { consoleConfig } }),
      (err) => {
        assert.equal(err.statusCode, 429);
        assert.equal(err.code, 'ai_person_cap');
        assert.match(err.message, /You've used your AI allowance for this month \(1,000 tokens\)/);
        assert.equal(err.allowance.person.used, 1000);
        return true;
      }
    );
    assert.equal(fetchImpl.calls, 0);

    // Someone else on the team can still ask.
    const ok = await wx.chat({ prompt: 'hello', email: 'ben@corp.example', contextData: { consoleConfig } });
    assert.equal(ok.reply, 'ok');
    assert.equal(fetchImpl.calls, 1);
  });
});

test('the team-wide stop blocks everyone at 300,000 tokens', async () => {
  await withStore(LIVE_ENV, async ({ cfg, store }) => {
    const fetchImpl = countingFetch();
    const wx = createWatsonxService(cfg, { iamClient: liveIam, store, fetchImpl });
    await store.addTokenUsage(300000, 0, { email: 'heavy@corp.example' });
    await assert.rejects(
      wx.chat({ prompt: 'hello', email: 'new@corp.example', contextData: { consoleConfig: await store.getConfig() } }),
      (err) => err.statusCode === 429 && err.code === 'ai_team_cap' && /shared AI allowance \(300,000 tokens\)/.test(err.message)
    );
    assert.equal(fetchImpl.calls, 0);
  });
});

test('live answers are charged to the person who asked', async () => {
  await withStore(LIVE_ENV, async ({ cfg, store }) => {
    const wx = createWatsonxService(cfg, { iamClient: liveIam, store, fetchImpl: countingFetch({ prompt_tokens: 120, completion_tokens: 30 }) });
    const resp = await wx.chat({ prompt: 'hello', email: 'ana@corp.example', contextData: { consoleConfig: await store.getConfig() } });
    assert.equal(resp.allowance.person.used, 150);
    assert.equal(resp.allowance.team.used, 150);
    assert.equal((await store.getUserTokenUsage('ana@corp.example')).totalTokens, 150);
  });
});

test('aiMonthlyTokensPerPerson is validated: whole numbers from 0, bad values refused on save', () => {
  const base = { aiMonthlyTokensPerPerson: 30000, tokens: { light: {}, dark: {}, shared: {} } };
  assert.equal(sanitizeConsoleConfig({ aiMonthlyTokensPerPerson: 0 }, base).aiMonthlyTokensPerPerson, 0);
  assert.equal(sanitizeConsoleConfig({ aiMonthlyTokensPerPerson: 5000 }, base).aiMonthlyTokensPerPerson, 5000);
  assert.equal(sanitizeConsoleConfig({ aiMonthlyTokensPerPerson: -1 }, base).aiMonthlyTokensPerPerson, 30000);
  assert.throws(() => sanitizeConsoleConfig({ aiMonthlyTokensPerPerson: -1 }, base, { strictUrls: true }), /whole number/);
  assert.throws(() => sanitizeConsoleConfig({ aiMonthlyTokensPerPerson: 1.5 }, base, { strictUrls: true }), /whole number/);
});

test('HTTP: the meter endpoint, Admin-only per-person usage, and a 429 with the allowance at the cap', async () => {
  const srv = await startServer({ ...PROD_ENV, WATSONX_MOCK: 'true' }, { iamService: fakeIamService() });
  try {
    const user = srv.cookieFor('user@corp.example');
    const admin = srv.cookieFor('admin@corp.example', 'admin');
    await srv.store.addTokenUsage(4200, 0, { email: 'user@corp.example' });
    await srv.store.addTokenUsage(800, 0, { email: 'admin@corp.example' });

    const mine = await (await fetch(`${srv.baseUrl}/api/ai/usage`, { headers: { Cookie: user } })).json();
    assert.equal(mine.person.used, 4200);
    assert.equal(mine.person.cap, 30000);
    assert.equal(mine.team.used, 5000);
    assert.equal(mine.people, undefined, 'people only see their own use');

    const adminView = await (await fetch(`${srv.baseUrl}/api/ai/usage`, { headers: { Cookie: admin } })).json();
    assert.deepEqual(adminView.people.map((p) => [p.email, p.used]), [['user@corp.example', 4200], ['admin@corp.example', 800]]);

    const userSetsCap = await fetch(`${srv.baseUrl}/api/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: user },
      body: JSON.stringify({ aiMonthlyTokensPerPerson: 0 })
    });
    assert.equal(userSetsCap.status, 403);
    const adminSetsCap = await fetch(`${srv.baseUrl}/api/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: admin },
      body: JSON.stringify({ aiMonthlyTokensPerPerson: 4000 })
    });
    assert.equal((await adminSetsCap.json()).aiMonthlyTokensPerPerson, 4000);

    const chat = await fetch(`${srv.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: user },
      body: JSON.stringify({ prompt: 'Summarize project outputs' })
    });
    assert.equal(chat.status, 429);
    const body = await chat.json();
    assert.equal(body.code, 'ai_person_cap');
    assert.equal(body.allowance.blocked, 'person');
    assert.equal((await srv.store.getTokenUsage()).totalTokens, 5000, 'nothing was charged');
  } finally {
    await srv.close();
  }
});
