// IBM Cloud API calls. Every call goes through a Budget so one invocation never passes the subrequest cap.

export class IbmError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

// IAM token from the provider service ID's API key, cached for this invocation only (no global state).
export async function iamToken(ctx) {
  if (ctx.token && ctx.token.exp > ctx.now() + 60_000) return ctx.token.value;
  if (!ctx.env.IBM_METERING_APIKEY) throw new IbmError('IBM_METERING_APIKEY is not set', 0);
  const res = await ctx.budget.fetch(`${ctx.cfg.iamUrl}/identity/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({ grant_type: 'urn:ibm:params:oauth:grant-type:apikey', apikey: ctx.env.IBM_METERING_APIKEY }), // pragma: allowlist secret
  });
  if (!res.ok) throw new IbmError(`IAM token request failed: HTTP ${res.status}`, res.status);
  const body = await res.json();
  if (!body.access_token) throw new IbmError('IAM token response had no access_token', res.status);
  ctx.token = { value: body.access_token, exp: ctx.now() + (Number(body.expires_in) || 3600) * 1000 };
  return ctx.token.value;
}

// POST /v4/metering/resources/{resource_id}/usage with up to 100 records. Returns one outcome per record,
// in order: { ok, duplicate, expired, rejected, error, code }. `code` is safe to put in an alert (IBM's
// message may name CRNs and accounts, so `error` stays in D1). A record counts as accepted only on IBM's per-record 201 (or 409, already
// recorded); anything else, a missing status included, is sent again: resending an accepted record is a harmless 409.
export async function submitUsage(ctx, records) {
  const token = await iamToken(ctx);
  const url = `${ctx.cfg.meteringUrl}/v4/metering/resources/${encodeURIComponent(ctx.cfg.serviceId)}/usage`;
  const res = await ctx.budget.fetch(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(records),
  });
  if (res.status !== 202 && res.status !== 200 && res.status !== 201) {
    const err = new IbmError(`Usage Metering API returned HTTP ${res.status}`, res.status);
    // IBM refuses the whole payload for one bad record (400), or for a plan it doesn't know (404).
    err.refused = res.status === 400 || res.status === 404;
    throw err;
  }
  let body = {};
  try {
    body = await res.json();
  } catch {
    body = {};
  }
  const statuses = Array.isArray(body.resources) ? body.resources : [];
  return records.map((_, i) => {
    const r = statuses[i];
    if (!r) return { ok: false, error: 'no status returned for this record', code: 'no status' };
    const s = Number(r.status);
    if (s === 201) return { ok: true };
    if (s === 409) return { ok: true, duplicate: true }; // already recorded for this window
    const code = /^[A-Za-z0-9_.-]{1,60}$/.test(r.code || '') ? r.code : '';
    return { ok: false, code: `${s} ${code}`.trim(), expired: r.code === 'expired_usage', rejected: s < 500 && s !== 429, error: `${s} ${r.code || ''} ${r.message || ''}`.trim().slice(0, 300) };
  });
}

// One page of GET /v2/resource_instances?resource_id=<service id>. `start` comes from next_url.
export async function listInstancesPage(ctx, start) {
  const token = await iamToken(ctx);
  const q = new URLSearchParams({ resource_id: ctx.cfg.serviceId, limit: '100' });
  if (start) q.set('start', start);
  const res = await ctx.budget.fetch(`${ctx.cfg.rcUrl}/v2/resource_instances?${q}`, {
    headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
  });
  if (!res.ok) throw new IbmError(`Resource Controller returned HTTP ${res.status}`, res.status);
  const body = await res.json();
  let next = null;
  if (body.next_url) {
    try {
      next = new URL(body.next_url, ctx.cfg.rcUrl).searchParams.get('start');
    } catch {
      next = null;
    }
  }
  return { resources: Array.isArray(body.resources) ? body.resources : [], next };
}
