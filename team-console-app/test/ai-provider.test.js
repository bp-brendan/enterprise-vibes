import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.js';
import { parseFleetPolicy } from '../src/policy.js';
import { cleanBaseUrl, createAiProvider, parseSecretCrn } from '../src/services/aiProvider.js';
import { ibmEndpoints } from '../src/services/ibmClient.js';
import { createWatsonxService } from '../src/services/watsonx.js';
import { createStore } from '../src/store.js';
import { fakeIamService, jsonResponse, makeTempDir, PROD_ENV, startServer } from './helpers.js';

const LLM_KEY = 'sk-teamspaceTestLlmKey0123456789abcdef'; // pragma: allowlist secret
const SM_KEY = 'sk-fromSecretsManager0123456789abcdef'; // pragma: allowlist secret
const ACCOUNT = '0123456789abcdef0123456789abcdef'; // pragma: allowlist secret
const SM_GUID = '11111111-2222-3333-4444-555555555555';
const SECRET_ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const SECRET_CRN = `crn:v1:bluemix:public:secrets-manager:us-south:a/${ACCOUNT}:${SM_GUID}:secret:${SECRET_ID}`;
const SM_URL = `https://${SM_GUID}.us-south.secrets-manager.appdomain.cloud/api/v2/secrets/${SECRET_ID}`;
const BASE = 'https://llm.provider.example/v1';
const ADMIN = 'admin@corp.example';

const fakeIam = { isConfigured: () => true, getAccessToken: async () => 'iam-tok' };
const messages = [{ role: 'user', content: 'hello' }];

function env(extra = {}) {
  return { DEMO_MODE: 'false', WATSONX_MOCK: 'false', WATSONX_PROJECT_ID: 'wx-proj', AI_PROVIDER: 'openai_compatible', LLM_BASE_URL: BASE, LLM_MODEL: 'acme-chat', ...extra };
}

/** A fake network: the provider, Secrets Manager and watsonx.ai, recording every call. */
function fakeNet({ provider = 'ok', smKey = SM_KEY } = {}) {
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    calls.push({ url: String(url), opts });
    if (String(url).startsWith(SM_URL)) return jsonResponse({ secret_type: 'arbitrary', payload: smKey, updated_at: '2026-12-01T10:00:00Z' });
    if (String(url).startsWith(BASE)) {
      if (provider === 'down') return new Response(`upstream broke, key ${opts.headers.Authorization}`, { status: 500 });
      if (provider === 'unauthorized-once' && calls.filter((c) => c.url.startsWith(BASE)).length === 1) return new Response('bad key', { status: 401 });
      return jsonResponse({ model: 'acme-chat-2025', choices: [{ message: { content: 'From the provider.' } }], usage: { prompt_tokens: 40, completion_tokens: 7 } });
    }
    if (String(url).includes('/ml/v1/text/chat')) return jsonResponse({ choices: [{ message: { content: 'From watsonx.' } }], usage: { prompt_tokens: 30, completion_tokens: 5 } });
    return new Response('not found', { status: 404 });
  };
  return { calls, fetchImpl };
}

async function service(envExtra, net) {
  const dir = await makeTempDir('tc-ai-');
  const cfg = loadConfig({ STORAGE_MODE: 'local', DATA_DIR: dir, ...env(envExtra) });
  const store = createStore(cfg);
  const aiProvider = createAiProvider(cfg, { iamClient: fakeIam, store, fetchImpl: net.fetchImpl });
  const wx = createWatsonxService(cfg, { iamClient: fakeIam, store, aiProvider, fetchImpl: net.fetchImpl });
  return { cfg, store, aiProvider, wx, contextData: { consoleConfig: await store.getConfig(), projects: [], skills: [], notes: {} } };
}

test('parsing: secret CRNs, https-only base URLs, endpoints for the shared client', () => {
  assert.deepEqual(parseSecretCrn(SECRET_CRN), { region: 'us-south', instanceId: SM_GUID, secretId: SECRET_ID, url: SM_URL });
  assert.equal(parseSecretCrn('crn:v1:bluemix:public:watsonx-orchestrate:us-south:a/x:y::'), null);
  assert.equal(cleanBaseUrl('https://llm.provider.example/v1/'), BASE);
  for (const bad of ['http://llm.provider.example/v1', 'https://user:pw@llm.provider.example', 'https://x.example/v1?k=1', 'nope']) assert.equal(cleanBaseUrl(bad), ''); // pragma: allowlist secret
  const names = ibmEndpoints(loadConfig(env({ LLM_API_KEY_SECRET_CRN: SECRET_CRN }))).map((e) => e.name);
  assert.ok(names.includes('secrets-manager') && names.includes('ai-provider'));
  assert.ok(!ibmEndpoints(loadConfig({})).some((e) => e.name === 'ai-provider' || e.name === 'secrets-manager'));
});

test('the Code Engine key is not enumerable: serializing the config never shows it', () => {
  const cfg = loadConfig(env({ LLM_API_KEY: LLM_KEY }));
  assert.equal(cfg.llmApiKey, LLM_KEY);
  assert.ok(!JSON.stringify(cfg).includes(LLM_KEY));
  assert.ok(!Object.keys(cfg).includes('llmApiKey'));
});

test('openai_compatible with the Code Engine key: provider reply, token counts metered, key only sent to the provider', async () => {
  const net = fakeNet();
  const { wx, store, aiProvider, contextData } = await service({ LLM_API_KEY: LLM_KEY }, net);
  const res = await wx.chat({ prompt: 'What is up?', contextData, email: 'a@corp.example' });
  assert.equal(res.reply, 'From the provider.');
  assert.equal(res.provider, 'openai_compatible');
  assert.equal(res.modelUsed, 'acme-chat-2025');
  assert.equal((await store.getTokenUsage()).totalTokens, 47);
  const sent = net.calls.find((c) => c.url === `${BASE}/chat/completions`);
  assert.equal(sent.opts.headers.Authorization, `Bearer ${LLM_KEY}`);
  assert.equal(JSON.parse(sent.opts.body).model, 'acme-chat');
  assert.equal(JSON.parse(sent.opts.body).max_tokens, 400);
  for (const c of net.calls.filter((x) => !x.url.startsWith(BASE))) assert.ok(!JSON.stringify(c).includes(LLM_KEY));
  assert.ok(!JSON.stringify(res).includes(LLM_KEY));
  const info = await aiProvider.info();
  assert.equal(info.keySource, 'code-engine-secret');
  assert.match(info.keySetAt, /^\d{4}-\d\d-\d\dT/);
  assert.ok(!JSON.stringify(info).includes(LLM_KEY));
  const state = await store.getAiProviderState();
  assert.equal(state.fingerprint.length, 24);
  assert.ok(!JSON.stringify(state).includes(LLM_KEY));
  // The same key keeps its first-seen time.
  assert.equal((await createAiProvider(loadConfig({ ...env({ LLM_API_KEY: LLM_KEY }) }), { store }).info()).keySetAt, info.keySetAt);
});

test('openai_compatible with a Secrets Manager secret: read with the trusted profile token, re-read once on 401', async () => {
  const net = fakeNet({ provider: 'unauthorized-once' });
  const { wx, aiProvider, contextData } = await service({ LLM_API_KEY_SECRET_CRN: SECRET_CRN, LLM_API_KEY: LLM_KEY }, net);
  const res = await wx.chat({ prompt: 'hi', contextData });
  assert.equal(res.reply, 'From the provider.');
  const smCalls = net.calls.filter((c) => c.url === SM_URL);
  assert.equal(smCalls.length, 2);
  assert.equal(smCalls[0].opts.headers.Authorization, 'Bearer iam-tok');
  const providerCalls = net.calls.filter((c) => c.url.startsWith(BASE));
  assert.ok(providerCalls.every((c) => c.opts.headers.Authorization === `Bearer ${SM_KEY}`), 'the secret wins over llm_api_key');
  const info = await aiProvider.info();
  assert.equal(info.keySource, 'secrets-manager');
  assert.equal(info.keySetAt, '2026-12-01T10:00:00Z');
  assert.ok(!JSON.stringify(info).includes(SECRET_CRN));
});

test('fallback: provider errors go to watsonx.ai when allowed; otherwise the error (no key in it) reaches the no-AI path', async () => {
  const on = await service({ LLM_API_KEY: LLM_KEY }, fakeNet({ provider: 'down' }));
  const res = await on.wx.chat({ prompt: 'hi', contextData: on.contextData });
  assert.equal(res.reply, 'From watsonx.');
  assert.equal(res.provider, 'watsonx');
  assert.equal(res.fellBack, true);

  const off = await service({ LLM_API_KEY: LLM_KEY, AI_FALLBACK_TO_WATSONX: 'false' }, fakeNet({ provider: 'down' }));
  const err = await off.wx.chat({ prompt: 'hi', contextData: off.contextData }).catch((e) => e);
  assert.equal(err.statusCode, 502);
  assert.ok(!JSON.stringify({ message: err.message, upstream: err.upstream }).includes(LLM_KEY));

  // No watsonx.ai project: nothing to fall back to, so the provider's error stands.
  const none = await service({ LLM_API_KEY: LLM_KEY, WATSONX_PROJECT_ID: '' }, fakeNet({ provider: 'down' }));
  assert.equal((await none.wx.chat({ prompt: 'hi', contextData: none.contextData }).catch((e) => e)).statusCode, 502);
});

test('misconfigured provider: no key means a clear 503 or a watsonx.ai fallback; watsonx default is untouched', async () => {
  const missing = await service({ AI_FALLBACK_TO_WATSONX: 'false' }, fakeNet());
  const err = await missing.wx.chat({ prompt: 'hi', contextData: missing.contextData }).catch((e) => e);
  assert.equal(err.code, 'ai_provider_unavailable');
  assert.equal((await missing.aiProvider.info()).configured, false);

  const net = fakeNet();
  const wxOnly = await service({ AI_PROVIDER: 'watsonx', LLM_API_KEY: LLM_KEY }, net);
  assert.equal((await wxOnly.wx.chat({ prompt: 'hi', contextData: wxOnly.contextData })).reply, 'From watsonx.');
  assert.ok(!net.calls.some((c) => c.url.startsWith(BASE)));
  assert.deepEqual(await wxOnly.aiProvider.info(), { provider: 'watsonx', external: false, configured: true, model: null, host: null, keySource: null, keySetAt: null, fallbackToWatsonx: null });
});

test('fleet policy: assistant.provider and assistant.fallbackToWatsonx are lockable deploy keys', () => {
  const p = parseFleetPolicy(JSON.stringify({ defaults: { 'assistant.provider': 'watsonx', 'assistant.fallbackToWatsonx': true }, locked: ['assistant.provider'] }));
  assert.deepEqual(p.errors, []);
  assert.ok(parseFleetPolicy(JSON.stringify({ defaults: { 'assistant.provider': 'orchestrate_gateway' } })).errors.length);
});

test('Customize → AI: /api/ai/models shows the provider read-only; the key never appears in any response', async () => {
  const net = fakeNet();
  const srv = await startServer({ ...PROD_ENV, ...env({ LLM_API_KEY: LLM_KEY }), IBMCLOUD_API_KEY: 'dummy' }, { iamService: fakeIamService(), iamClient: fakeIam, aiFetch: net.fetchImpl }); // pragma: allowlist secret
  try {
    const get = async (p) => {
      const res = await fetch(`${srv.baseUrl}${p}`, { headers: { Cookie: srv.cookieFor(ADMIN, 'admin') } });
      return res.text();
    };
    const models = JSON.parse(await get('/api/ai/models'));
    assert.equal(models.provider.provider, 'openai_compatible');
    assert.equal(models.provider.model, 'acme-chat');
    assert.equal(models.provider.host, 'llm.provider.example');
    assert.equal(models.provider.keySource, 'code-engine-secret');
    for (const p of ['/api/ai/models', '/api/config', '/api/ai/usage', '/api/session', '/AGENTS.md', '/WORKSPACE.md']) {
      assert.ok(!(await get(p)).includes(LLM_KEY), `${p} leaks the key`);
    }
  } finally {
    await srv.close();
  }
});
