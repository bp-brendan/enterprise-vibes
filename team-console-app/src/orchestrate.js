// watsonx Orchestrate helpers: the optional instance CRN, the app tile link, per-call MCP audit fields and the
// "Test connection" client that calls this Teamspace's own /mcp the way Orchestrate does.

const CRN_RE = /^crn:v1:[a-z0-9-]+:[a-z]+:watsonx-orchestrate:[a-z0-9-]*:a\/[0-9a-f]{32}:[0-9a-f-]{36}::$/;

export function cleanOrchestrateCrn(value) {
  const crn = String(value || '').trim();
  return CRN_RE.test(crn) ? crn : '';
}

/** The IBM Cloud page for the instance; its "Launch watsonx Orchestrate" button opens the instance. */
export function orchestrateInstanceUrl(crn) {
  const clean = cleanOrchestrateCrn(crn);
  return clean ? `https://cloud.ibm.com/services/watsonx-orchestrate/${encodeURIComponent(clean)}` : '';
}

export const ORCHESTRATE_DEFAULT_URL = 'https://cloud.ibm.com/watsonx/overview';

/** With a CRN set, the watsonx Orchestrate tile opens the instance unless the team changed its URL. */
export function applyOrchestrateTile(apps, crn) {
  const target = orchestrateInstanceUrl(crn);
  if (!target || !Array.isArray(apps)) return apps;
  return apps.map((a) =>
    a && a.id === 'watsonx-orchestrate' && String(a.url || '').replace(/\/+$/, '') === ORCHESTRATE_DEFAULT_URL ? { ...a, url: target } : a
  );
}

function header(req, names) {
  for (const n of names) {
    const v = req.headers[n];
    if (v) return String(Array.isArray(v) ? v[0] : v).trim();
  }
  return '';
}

const SAFE = /[^\w.:\-/@ ]/g;
const clip = (s, n) => String(s || '').replace(SAFE, '').slice(0, n);

/**
 * Request context worth auditing. Orchestrate always sends W3C traceparent/tracestate and, when the toolkit allows
 * it (allowed_context), tenant_id and agent_id headers; the x- forms cover gateways that rename them.
 */
export function mcpCallContext(req) {
  const traceparent = header(req, ['traceparent']);
  return {
    traceparent: /^[0-9a-f]{2}-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$/i.test(traceparent) ? traceparent.toLowerCase() : '',
    agentId: clip(header(req, ['agent_id', 'agent-id', 'x-agent-id', 'x-ibm-agent-id']), 80),
    tenantId: clip(header(req, ['tenant_id', 'tenant-id', 'x-tenant-id', 'x-ibm-tenant-id']), 80)
  };
}

/** Audit entries for every tools/call in a JSON-RPC payload (single or batch). */
export function toolCallAuditEntries(body, rpcResponse, { session, clientName = '', ctx = {} }) {
  const items = Array.isArray(body) ? body : [body];
  const responses = Array.isArray(rpcResponse) ? rpcResponse : rpcResponse ? [rpcResponse] : [];
  const out = [];
  for (const m of items) {
    if (!m || m.method !== 'tools/call') continue;
    const reply = responses.find((r) => r && r.id === m.id && m.id !== undefined);
    const ok = Boolean(reply && !reply.error && !reply.result?.isError);
    out.push({
      tool: clip(m.params?.name, 64) || 'unknown',
      ok,
      tokenId: session?.tokenId || '',
      owner: session?.ownerEmail || session?.email || '',
      tokenLabel: session?.name || '',
      clientName: clip(clientName, 64),
      ...ctx
    });
  }
  return out;
}

/**
 * Call this Teamspace's own public /mcp with a bearer key, as Orchestrate does on import: initialize, then
 * tools/list. Reports latency so a cold start (Orchestrate allows 30 seconds) is visible.
 */
export async function testMcpConnection({ mcpUrl, token, fetchImpl = globalThis.fetch, timeoutMs = 30_000 }) {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    Authorization: `Bearer ${token}`
  };
  const post = async (payload, extra = {}) => {
    const res = await fetchImpl(mcpUrl, { method: 'POST', headers: { ...headers, ...extra }, body: JSON.stringify(payload), signal: controller.signal });
    const text = await res.text();
    let json = null;
    if ((res.headers.get('content-type') || '').includes('text/event-stream')) {
      const line = text.split('\n').find((l) => l.startsWith('data:'));
      json = line ? JSON.parse(line.slice(5)) : null;
    } else if (text) {
      try { json = JSON.parse(text); } catch { json = null; }
    }
    return { res, json };
  };
  try {
    const init = await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'teamspace-connection-test', version: '1.0.0' } } });
    if (!init.res.ok) {
      return { ok: false, status: init.res.status, ms: Date.now() - started, error: init.json?.error?.message || init.json?.error || `HTTP ${init.res.status}` };
    }
    const sessionId = init.res.headers.get('mcp-session-id') || '';
    const protocolVersion = init.json?.result?.protocolVersion || '';
    const extra = { ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {}), ...(protocolVersion ? { 'MCP-Protocol-Version': protocolVersion } : {}) };
    await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, extra);
    const list = await post({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, extra);
    const tools = Array.isArray(list.json?.result?.tools) ? list.json.result.tools.map((t) => t.name) : [];
    const ms = Date.now() - started;
    if (!list.res.ok || !tools.length) {
      return { ok: false, status: list.res.status, ms, protocolVersion, error: list.json?.error?.message || 'No tools returned.' };
    }
    return { ok: true, status: 200, ms, protocolVersion, tools, slow: ms > 20_000 };
  } catch (err) {
    const ms = Date.now() - started;
    return { ok: false, status: 0, ms, error: err?.name === 'AbortError' ? `No answer within ${Math.round(timeoutMs / 1000)} seconds.` : 'Could not reach the MCP endpoint.' };
  } finally {
    clearTimeout(timer);
  }
}
