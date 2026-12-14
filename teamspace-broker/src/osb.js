// Open Service Broker API v2 handlers. Every operation is synchronous: nothing is created on the broker
// side beyond a D1 row, so IBM gets 200/201 straight away and never needs to poll (no 202 responses).
import { config, planName } from './config.js';
import { json, osbError, INSTANCE_ID_RE, regionFromCrn, parseOriginatingIdentity } from './util.js';

export function catalog(env) {
  const cfg = config(env);
  return {
    services: [
      {
        id: cfg.serviceId,
        name: 'teamspace',
        description: 'Teamspace: a team home page for IBM Cloud work, with a shared read-only MCP server and Team Skills.',
        bindable: false,
        plan_updateable: true,
        instances_retrievable: true,
        tags: ['teamspace', 'ibm-cloud', 'mcp'],
        metadata: {
          displayName: 'Teamspace',
          documentationUrl: 'https://github.com/bp-brendan/enterprise-vibes/blob/main/docs/team-console.md',
          providerDisplayName: 'Made with Best Practice',
        },
        plans: [
          {
            id: cfg.plans.lite,
            name: 'lite',
            description: 'One free Teamspace per IBM Cloud account.',
            free: true,
            bindable: false,
            metadata: { displayName: 'Lite' },
          },
          {
            id: cfg.plans.standard,
            name: 'standard',
            description: 'Each additional Teamspace, billed per instance-hour (US$49 a month for a full month).',
            free: false,
            bindable: false,
            metadata: { displayName: 'Standard' },
          },
        ],
      },
    ],
  };
}

function dashboardUrl(cfg, origin, id) {
  return `${cfg.publicUrl || origin}/dashboard/${encodeURIComponent(id)}`;
}

async function readBody(request) {
  try {
    const text = await request.text();
    if (text.length > 64 * 1024) return { error: 'Request body too large' };
    const body = text ? JSON.parse(text) : {};
    return body && typeof body === 'object' && !Array.isArray(body) ? { body } : { error: 'Body must be a JSON object' };
  } catch {
    return { error: 'Body must be valid JSON' };
  }
}

const str = (v, max = 512) => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : null);

async function getInstance(db, id) {
  return db.prepare('SELECT * FROM instances WHERE id = ?').bind(id).first();
}

async function otherActiveLite(db, accountId, id) {
  return db
    .prepare("SELECT id FROM instances WHERE account_id = ? AND plan = 'lite' AND deleted_at IS NULL AND id <> ? LIMIT 1")
    .bind(accountId, id)
    .first();
}

const LITE_TAKEN =
  'Your account already has a free Teamspace (Lite plan). Choose the Standard plan (US$49/month per Teamspace) for another one.';

export async function provision(request, env, id, meta, now) {
  const cfg = config(env);
  if (!INSTANCE_ID_RE.test(id)) return osbError(400, 'Invalid instance_id');
  const { body, error } = await readBody(request);
  if (error) return osbError(400, error);
  if (body.service_id !== cfg.serviceId) return osbError(400, 'Unknown service_id');
  const plan = planName(cfg, body.plan_id);
  if (!plan) return osbError(400, 'Unknown plan_id');
  const ctx = body.context && typeof body.context === 'object' ? body.context : {};
  const accountId = str(ctx.account_id, 128);
  if (!accountId) return osbError(400, 'context.account_id is required');
  const crn = str(ctx.crn, 512);
  const region = str(ctx.region, 64) || regionFromCrn(crn) || 'global';
  const origin = new URL(request.url).origin;

  const existing = await getInstance(env.DB, id);
  if (existing) {
    const same =
      !existing.deleted_at &&
      existing.service_id === body.service_id &&
      existing.plan_id === body.plan_id &&
      existing.account_id === accountId &&
      (existing.resource_instance_crn || null) === crn;
    // OSB: identical repeat → 200; same id with different attributes (or reused after delete) → 409.
    return same ? json({ dashboard_url: dashboardUrl(cfg, origin, id) }, 200) : json({}, 409);
  }

  if (plan === 'lite' && cfg.enforceOneLite && (await otherActiveLite(env.DB, accountId, id))) {
    return osbError(400, LITE_TAKEN, 'LiteLimitReached');
  }

  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO instances (id, account_id, plan, plan_id, service_id, region, resource_instance_crn, resource_group_crn,
         platform, originating_iam_id, api_version, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      id, accountId, plan, body.plan_id, body.service_id, region, crn, str(ctx.resource_group_crn, 512),
      str(ctx.platform, 64), meta.identity?.iamId ?? null, meta.version, now, now
    ),
    env.DB.prepare('INSERT INTO plan_periods (instance_id, plan, plan_id, start_ms) VALUES (?, ?, ?, ?)').bind(
      id, plan, body.plan_id, now
    ),
  ]);
  return json({ dashboard_url: dashboardUrl(cfg, origin, id) }, 201);
}

export async function update(request, env, id, meta, now) {
  const cfg = config(env);
  const { body, error } = await readBody(request);
  if (error) return osbError(400, error);
  if (body.service_id !== cfg.serviceId) return osbError(400, 'Unknown service_id');
  const existing = await getInstance(env.DB, id);
  if (!existing || existing.deleted_at) return osbError(404, 'Service instance not found');
  const origin = new URL(request.url).origin;
  const ok = () => json({ dashboard_url: dashboardUrl(cfg, origin, id) }, 200);
  if (body.plan_id === undefined || body.plan_id === existing.plan_id) return ok(); // nothing to change: idempotent
  const plan = planName(cfg, body.plan_id);
  if (!plan) return osbError(400, 'Unknown plan_id');
  if (plan === 'lite' && cfg.enforceOneLite && (await otherActiveLite(env.DB, existing.account_id, id))) {
    return osbError(422, LITE_TAKEN, 'LiteLimitReached');
  }
  await env.DB.batch([
    env.DB.prepare('UPDATE plan_periods SET end_ms = ? WHERE instance_id = ? AND end_ms IS NULL').bind(now, id),
    env.DB.prepare('INSERT INTO plan_periods (instance_id, plan, plan_id, start_ms) VALUES (?, ?, ?, ?)').bind(
      id, plan, body.plan_id, now
    ),
    env.DB.prepare(
      'UPDATE instances SET plan = ?, plan_id = ?, originating_iam_id = COALESCE(?, originating_iam_id), api_version = ?, updated_at = ? WHERE id = ?'
    ).bind(plan, body.plan_id, meta.identity?.iamId ?? null, meta.version, now, id),
  ]);
  return ok();
}

export async function deprovision(request, env, id, meta, now) {
  const cfg = config(env);
  const q = new URL(request.url).searchParams;
  if (!q.get('service_id') || !q.get('plan_id')) return osbError(400, 'service_id and plan_id query parameters are required');
  if (q.get('service_id') !== cfg.serviceId) return osbError(400, 'Unknown service_id');
  const existing = await getInstance(env.DB, id);
  if (!existing || existing.deleted_at) return json({}, 410); // OSB: already gone → 410 Gone
  await env.DB.batch([
    env.DB.prepare('UPDATE plan_periods SET end_ms = ? WHERE instance_id = ? AND end_ms IS NULL').bind(now, id),
    env.DB.prepare(
      'UPDATE instances SET deleted_at = ?, updated_at = ?, originating_iam_id = COALESCE(?, originating_iam_id), api_version = ? WHERE id = ?'
    ).bind(now, now, meta.identity?.iamId ?? null, meta.version, id),
  ]);
  return json({}, 200);
}

export async function lastOperation(env, id) {
  const existing = await getInstance(env.DB, id);
  if (!existing) return osbError(404, 'Service instance not found');
  if (existing.deleted_at) return json({}, 410); // deprovision finished
  return json({ state: 'succeeded', description: 'Done' });
}

export async function fetchInstance(request, env, id) {
  const cfg = config(env);
  const existing = await getInstance(env.DB, id);
  if (!existing || existing.deleted_at) return osbError(404, 'Service instance not found');
  return json({
    service_id: existing.service_id,
    plan_id: existing.plan_id,
    dashboard_url: dashboardUrl(cfg, new URL(request.url).origin, id),
  });
}

export function requestMeta(request, version) {
  return { version, identity: parseOriginatingIdentity(request.headers.get('x-broker-api-originating-identity')) };
}
