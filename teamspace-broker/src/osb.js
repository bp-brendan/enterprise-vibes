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
        description: 'Workplane: a team home page for IBM Cloud work, with a shared read-only MCP server and Team Skills.',
        bindable: false,
        plan_updateable: true,
        instances_retrievable: true,
        tags: ['teamspace', 'ibm-cloud', 'mcp'],
        metadata: {
          displayName: 'Workplane',
          documentationUrl: 'https://github.com/bp-brendan/enterprise-vibes/blob/main/docs/team-console.md',
          providerDisplayName: 'Made with Best Practice',
          locations: cfg.locations,
        },
        ...(cfg.sso.enabled ? { dashboard_client: { id: cfg.sso.clientId, redirect_uri: cfg.sso.redirectUri } } : {}),
        plans: [
          {
            id: cfg.plans.free,
            name: 'free',
            description: 'One free Workplane per IBM Cloud account.',
            free: true,
            bindable: false,
            metadata: { displayName: 'Free', locations: cfg.locations },
          },
          {
            id: cfg.plans.standard,
            name: 'standard',
            description: 'Each additional Workplane, charged monthly. Planned: US$149 a month, less from the 6th, first month prorated (not final).',
            free: false,
            bindable: false,
            metadata: { displayName: 'Standard', locations: cfg.locations },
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

// One Free Workplane per account. Only this broker enforces it: IBM's own one-instance block covers Lite plans, and
// ours is a Free plan. The check is part of the INSERT/UPDATE that takes the slot, and D1 runs writes one at a time, so
// two requests arriving together can't both pass. A disabled instance (suspended, or deleted and still restorable in
// reclamation) keeps its slot. Binds: limited (1 or 0), account_id, own instance id.
const FREE_SLOT = `(? = 0 OR NOT EXISTS (
  SELECT 1 FROM instances f WHERE f.account_id = ? AND f.plan = 'free' AND f.deleted_at IS NULL AND f.id <> ?))`;
const limited = (cfg, plan) => (plan === 'free' && cfg.enforceOneFree ? 1 : 0);

const FREE_TAKEN =
  'Your account already has a free Workplane (Free plan). Choose the Standard plan (charged monthly; planned US$149 per additional Workplane, less from the 6th) for another one.';

// Start the clock on the instance's current plan. A no-op when it is deleted, disabled or already running, so requests
// that arrive together never leave two open periods (double billing). Run it after the UPDATE it depends on.
export const openPeriod = (db, id, now) =>
  db.prepare(
    `INSERT INTO plan_periods (instance_id, plan, plan_id, start_ms) SELECT id, plan, plan_id, ? FROM instances
     WHERE id = ? AND enabled = 1 AND deleted_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM plan_periods p WHERE p.instance_id = instances.id AND p.end_ms IS NULL)`
  ).bind(now, id);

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
  const region = str(ctx.region, 64) || regionFromCrn(crn) || regionFromCrn(str(ctx.target_crn, 512)) || cfg.locations[0];
  if (!cfg.locations.includes(region)) {
    return osbError(400, `Workplane is not offered in ${region}. Choose one of: ${cfg.locations.join(', ')}.`, 'UnsupportedLocation');
  }
  const origin = new URL(request.url).origin;

  const repeat = (existing) => {
    const same =
      !existing.deleted_at &&
      existing.service_id === body.service_id &&
      existing.plan_id === body.plan_id &&
      existing.account_id === accountId &&
      (existing.resource_instance_crn || null) === crn;
    // OSB: identical repeat → 200; same id with different attributes (or reused after delete) → 409.
    return same ? json({ dashboard_url: dashboardUrl(cfg, origin, id) }, 200) : json({}, 409);
  };
  const existing = await getInstance(env.DB, id);
  if (existing) return repeat(existing);

  const [created] = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO instances (id, account_id, plan, plan_id, service_id, region, resource_instance_crn, resource_group_crn,
         platform, originating_iam_id, api_version, created_at, updated_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${FREE_SLOT}
       ON CONFLICT (id) DO NOTHING`
    ).bind(
      id, accountId, plan, body.plan_id, body.service_id, region, crn, str(ctx.resource_group_crn, 512),
      str(ctx.platform, 64), meta.identity?.iamId ?? null, meta.version, now, now, limited(cfg, plan), accountId, id
    ),
    // Only for the row just inserted: a refused or repeated provision must not open a (second) billing period.
    env.DB.prepare(
      `INSERT INTO plan_periods (instance_id, plan, plan_id, start_ms) SELECT id, plan, plan_id, created_at FROM instances
       WHERE id = ? AND NOT EXISTS (SELECT 1 FROM plan_periods p WHERE p.instance_id = instances.id)`
    ).bind(id),
  ]);
  if (!created.meta.changes) {
    // Lost a race: to the same request sent twice, or to another Free provision in this account.
    const winner = await getInstance(env.DB, id);
    return winner ? repeat(winner) : osbError(400, FREE_TAKEN, 'FreeLimitReached');
  }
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
  const [changed] = await env.DB.batch([
    env.DB.prepare(
      `UPDATE instances SET plan = ?, plan_id = ?, originating_iam_id = COALESCE(?, originating_iam_id), api_version = ?, updated_at = ?
       WHERE id = ? AND deleted_at IS NULL AND ${FREE_SLOT}`
    ).bind(plan, body.plan_id, meta.identity?.iamId ?? null, meta.version, now, id, limited(cfg, plan), existing.account_id, id),
    // The periods follow the row as it is now, so a refused change leaves them alone. A disabled instance has no open
    // period: the new plan is recorded, and enabling opens a period on it.
    env.DB.prepare(
      `UPDATE plan_periods SET end_ms = ? WHERE instance_id = ? AND end_ms IS NULL
       AND plan_id <> (SELECT i.plan_id FROM instances i WHERE i.id = plan_periods.instance_id)`
    ).bind(now, id),
    openPeriod(env.DB, id, now),
  ]);
  if (!changed.meta.changes) {
    const row = await getInstance(env.DB, id);
    return !row || row.deleted_at ? osbError(404, 'Service instance not found') : osbError(422, FREE_TAKEN, 'FreeLimitReached');
  }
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

// IBM Cloud extension: GET/PUT /bluemix_v1/service_instances/:id. IBM disables an instance on account suspension
// (IBMCLOUD_ACCT_SUSPEND), when a deleted instance enters reclamation (IBMCLOUD_RECLAMATION_SCHEDULE) or on admin
// request, and enables it again on reactivation or restore (IBMCLOUD_ACCT_ACTIVATE, IBMCLOUD_RECLAMATION_RESTORE).
// Final reclamation arrives as a normal OSB DELETE. Response body: { active, enabled, last_active }.
const stateBody = (row) => ({ active: row.enabled !== 0, enabled: row.enabled !== 0 });

function checkServiceQuery(request, cfg) {
  const sid = new URL(request.url).searchParams.get('service_id');
  return !sid || sid === cfg.serviceId;
}

export async function getState(request, env, id) {
  const cfg = config(env);
  if (!checkServiceQuery(request, cfg)) return osbError(400, 'Unknown service_id');
  const existing = await getInstance(env.DB, id);
  if (!existing || existing.deleted_at) return json({}, 410);
  return json(stateBody(existing));
}

export async function putState(request, env, id, meta, now) {
  const cfg = config(env);
  if (!checkServiceQuery(request, cfg)) return osbError(400, 'Unknown service_id');
  const { body, error } = await readBody(request);
  if (error) return osbError(400, error);
  if (typeof body.enabled !== 'boolean') return osbError(400, 'enabled (boolean) is required');
  const existing = await getInstance(env.DB, id);
  if (!existing || existing.deleted_at) return json({}, 410);
  const reason = str(body.reason_code, 64);
  const initiator = str(body.initiator_id, 200) || meta.identity?.iamId || null;
  const want = body.enabled ? 1 : 0;
  const stmts = [
    env.DB.prepare('INSERT INTO state_changes (instance_id, enabled, reason_code, initiator, at) VALUES (?, ?, ?, ?, ?)').bind(
      id, want, reason, initiator, now
    ),
    env.DB.prepare(
      'UPDATE instances SET enabled = ?, state_reason = ?, state_initiator = ?, state_changed_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL'
    ).bind(want, reason, initiator, now, now, id),
  ];
  // Always sent, whatever the row said when we read it: an opposite call may have committed since. Both are no-ops when
  // there is nothing to do, so the open period always matches the enabled flag written just above.
  stmts.push(
    want
      ? openPeriod(env.DB, id, now)
      : env.DB.prepare('UPDATE plan_periods SET end_ms = ? WHERE instance_id = ? AND end_ms IS NULL').bind(now, id)
  );
  await env.DB.batch(stmts);
  return json(stateBody({ enabled: want }));
}
