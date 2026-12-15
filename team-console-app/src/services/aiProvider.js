import crypto from 'node:crypto';
import { httpError, logError } from '../errors.js';
import { upstreamError } from '../upstream.js';

/**
 * External AI for Ask (ai_provider). watsonx.ai stays the default; `openai_compatible` sends Ask to an
 * OpenAI-compatible chat completions endpoint (llm_base_url + llm_model) with a key from either:
 *  (a) a Secrets Manager secret (llm_api_key_secret_crn), read at runtime with the trusted profile's IAM token, or
 *  (b) the sensitive llm_api_key input, kept in the Code Engine secret (LLM_API_KEY).
 * The key never leaves this module: it isn't logged, returned, put in errors, or sent anywhere but llm_base_url.
 *
 * watsonx Orchestrate's AI gateway is not offered: its public API reference documents bearer auth with a user's IAM
 * API key only (not trusted profiles) and returns no token counts. See docs/team-console.md → External AI for Ask.
 */
export const AI_PROVIDERS = ['watsonx', 'openai_compatible'];

const SECRET_CRN_RE = /^crn:v1:[a-z0-9-]+:[a-z]+:secrets-manager:([a-z0-9-]+):a\/[0-9a-f]{32}:([0-9a-f-]{36}):secret:([0-9a-f-]{36})$/;
const KEY_CACHE_MS = 10 * 60 * 1000;

/** The Secrets Manager parts of a secret CRN, or null. */
export function parseSecretCrn(crn) {
  const m = SECRET_CRN_RE.exec(String(crn || '').trim());
  if (!m) return null;
  const [, region, instanceId, secretId] = m;
  return { region, instanceId, secretId, url: `https://${instanceId}.${region}.secrets-manager.appdomain.cloud/api/v2/secrets/${secretId}` };
}

/** An https base URL without a trailing slash, or ''. */
export function cleanBaseUrl(value) {
  const raw = String(value || '').trim().replace(/\/+$/, '');
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && !u.username && !u.password && !u.search && !u.hash ? raw : '';
  } catch {
    return '';
  }
}

function redact(text, key) {
  let out = String(text || '');
  if (key) out = out.split(key).join('[redacted]');
  return out.replace(/\b(sk|key|token)[-_][A-Za-z0-9_-]{8,}/gi, '[redacted]');
}

export function createAiProvider(config, { iamClient, store, fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
  const provider = AI_PROVIDERS.includes(config.aiProvider) ? config.aiProvider : 'watsonx';
  const baseUrl = cleanBaseUrl(config.llmBaseUrl);
  const model = String(config.llmModel || '').trim();
  const secret = parseSecretCrn(config.llmApiKeySecretCrn);
  const keySource = secret ? 'secrets-manager' : config.llmApiKey ? 'code-engine-secret' : 'none';
  let cached = null; // { key, setAt, at }

  const external = provider === 'openai_compatible';
  const configured = external && Boolean(baseUrl && model && keySource !== 'none');

  async function readKey({ fresh = false } = {}) {
    if (!secret) {
      const key = config.llmApiKey || '';
      if (!cached || cached.key !== key) cached = { key, setAt: await codeEngineKeySetAt(key), at: now() };
      return cached;
    }
    if (!fresh && cached && now() - cached.at < KEY_CACHE_MS) return cached;
    if (!iamClient?.isConfigured?.()) throw unavailable('no IAM access to read the key from Secrets Manager');
    const token = await iamClient.getAccessToken();
    const res = await fetchImpl(secret.url, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } });
    if (!res.ok) {
      await res.text().catch(() => '');
      throw unavailable(`Secrets Manager answered ${res.status} for the key secret`);
    }
    const data = await res.json();
    // arbitrary secrets carry `payload`; IAM credentials carry `api_key`; key-value secrets carry `data.api_key`.
    const key = String(data?.payload ?? data?.api_key ?? data?.data?.api_key ?? '').trim();
    if (!key) throw unavailable('the Secrets Manager secret has no payload or api_key');
    cached = { key, setAt: data?.updated_at || data?.created_at || null, at: now() };
    return cached;
  }

  /** When this Code Engine key first appeared (an HMAC fingerprint in _meta, so the key itself is never stored). */
  async function codeEngineKeySetAt(key) {
    if (!key || !store?.getAiProviderState) return null;
    const fingerprint = crypto.createHmac('sha256', config.sessionSecret || 'workplane').update(key).digest('hex').slice(0, 24);
    const state = (await store.getAiProviderState().catch(() => ({}))) || {};
    if (state.fingerprint === fingerprint && state.keySetAt) return state.keySetAt;
    const keySetAt = new Date(now()).toISOString();
    await store.saveAiProviderState({ fingerprint, keySetAt }).catch(() => {});
    return keySetAt;
  }

  function unavailable(reason) {
    const err = httpError(503, `Ask can't reach the external AI provider right now (${reason}).`, { expose: true });
    err.code = 'ai_provider_unavailable';
    return err;
  }

  /** One chat completion: { reply, inputTokens, outputTokens, modelUsed }. Throws a 5xx-style error on failure. */
  async function complete({ messages, maxTokens }) {
    if (!configured) throw unavailable('ai_provider is openai_compatible but llm_base_url, llm_model or the key is missing');
    const send = (key) =>
      fetchImpl(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ model, messages, max_tokens: maxTokens, temperature: 0.2 })
      });
    let { key } = await readKey();
    let res = await send(key);
    if (res.status === 401 && secret) {
      // The secret may have been rotated: read it again once.
      ({ key } = await readKey({ fresh: true }));
      res = await send(key);
    }
    if (!res.ok) {
      const body = redact(await res.text().catch(() => ''), key);
      const err = upstreamError('AI provider', res, { bodyText: body, message: `The AI provider request failed (${res.status}).` });
      logError(`AI provider chat failed (${res.status})`, Object.assign(new Error(body.slice(0, 200)), { upstream: err.upstream }));
      err.code = err.code || 'ai_provider_failed';
      throw err;
    }
    const data = await res.json();
    const reply = data?.choices?.[0]?.message?.content;
    if (typeof reply !== 'string' || !reply.trim()) throw unavailable('the provider returned no reply');
    return {
      reply,
      provider: 'openai_compatible',
      modelUsed: String(data?.model || model),
      inputTokens: Number.isInteger(data?.usage?.prompt_tokens) ? data.usage.prompt_tokens : null,
      outputTokens: Number.isInteger(data?.usage?.completion_tokens) ? data.usage.completion_tokens : null
    };
  }

  /** What Customize → AI shows (read-only). Never includes the key or the secret's CRN. */
  async function info() {
    const out = {
      provider,
      external,
      configured: external ? configured : true,
      model: external ? model : null,
      host: external && baseUrl ? new URL(baseUrl).host : null,
      keySource: external ? keySource : null,
      keySetAt: null,
      fallbackToWatsonx: external ? config.aiFallbackToWatsonx !== false : null
    };
    if (configured) {
      try {
        out.keySetAt = (await readKey()).setAt || null;
      } catch {
        out.keySetAt = null;
      }
    }
    return out;
  }

  return { provider, external, configured, complete, info };
}
