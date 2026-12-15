import { SUBMIT_WINDOW_MS } from './config.js';

export async function startRun(db, kind, now) {
  const r = await db.prepare("INSERT INTO runs (kind, started_at, status) VALUES (?, ?, 'running')").bind(kind, now).run();
  return r.meta.last_row_id;
}

export async function finishRun(db, id, now, fields) {
  await db
    .prepare(
      `UPDATE runs SET finished_at = ?, status = ?, records_enqueued = ?, records_sent = ?, records_failed = ?,
       subrequests = ?, detail = ? WHERE id = ?`
    )
    .bind(
      now, fields.status, fields.enqueued || 0, fields.sent || 0, fields.failed || 0, fields.subrequests || 0,
      fields.detail ? String(fields.detail).slice(0, 1000) : null, id
    )
    .run();
}

export async function raiseAlert(ctx, kind, message) {
  const now = ctx.now();
  const r = await ctx.env.DB.prepare('INSERT INTO alerts (created_at, kind, message) VALUES (?, ?, ?)').bind(now, kind, message).run();
  const hook = ctx.env.ALERT_WEBHOOK;
  if (hook && ctx.budget.remaining() > 0) {
    try {
      const res = await ctx.budget.fetch(hook, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        // Slack-compatible "text" plus structured fields; never includes customer data.
        body: JSON.stringify({ text: `Workplane broker alert (${kind}): ${message}`, kind, message, at: new Date(now).toISOString() }),
      });
      if (res.ok) await ctx.env.DB.prepare('UPDATE alerts SET notified_at = ? WHERE id = ?').bind(now, r.meta.last_row_id).run();
    } catch {
      // The alert row is the record of truth; the webhook is best effort.
    }
  }
}

// Alert once per failure streak: when the last two metering runs failed and the one before did not.
export async function checkMeteringStreak(ctx) {
  const { results } = await ctx.env.DB.prepare(
    "SELECT status FROM runs WHERE kind = 'metering' AND status <> 'running' ORDER BY id DESC LIMIT 3"
  ).all();
  const s = results.map((r) => r.status);
  if (s[0] === 'failed' && s[1] === 'failed' && s[2] !== 'failed') {
    await raiseAlert(ctx, 'metering', 'Two metering runs in a row failed; usage is queued and will be retried. Check /health and IBM_METERING_APIKEY.');
  }
}

// GET /health (no auth, no customer data). "ok" 200; "degraded" 503 (a recent alert, a failed or stale metering run);
// "down" 503 when D1 can't be reached. Never throws, so an uptime check always gets a JSON answer.
export async function health(env, now) {
  const db = env.DB;
  try {
    await db.prepare('SELECT 1 AS ok').first();
  } catch (err) {
    console.error('health: D1 unreachable', err && err.message);
    return { status: 'down', time: new Date(now).toISOString(), d1: 'unreachable' };
  }
  try {
    return await healthDetail(db, now);
  } catch (err) {
    console.error('health: query failed', err && err.message);
    return { status: 'degraded', time: new Date(now).toISOString(), d1: 'ok', detail: 'health query failed' };
  }
}

async function healthDetail(db, now) {
  const last = (kind) =>
    db
      .prepare(
        'SELECT status, started_at, finished_at, records_sent, records_failed, detail FROM runs WHERE kind = ? ORDER BY id DESC LIMIT 1'
      )
      .bind(kind)
      .first();
  const [metering, reconcile, alerts, backlog, expired, orphans] = await Promise.all([
    last('metering'),
    last('reconcile'),
    db.prepare('SELECT COUNT(*) AS n FROM alerts WHERE created_at > ?').bind(now - 86_400_000).first(),
    db.prepare("SELECT COUNT(*) AS n, MIN(at) AS oldest FROM usage_queue WHERE status = 'pending'").first(),
    db.prepare("SELECT COUNT(*) AS n FROM usage_queue WHERE status = 'expired'").first(),
    db.prepare("SELECT COUNT(*) AS n FROM instances WHERE deleted_at IS NULL AND enabled = 0 AND state_reason = 'BROKER_RECONCILE_ORPHAN'").first(),
  ]);
  const view = (r) =>
    r && {
      status: r.status,
      started_at: new Date(r.started_at).toISOString(),
      finished_at: r.finished_at ? new Date(r.finished_at).toISOString() : null,
      age_minutes: Math.round((now - r.started_at) / 60_000),
      records_sent: r.records_sent,
      records_failed: r.records_failed,
    };
  const stale = !!metering && now - metering.started_at > 3 * 3_600_000;
  const ok = !alerts.n && (!metering || metering.status !== 'failed') && !stale;
  return {
    status: ok ? 'ok' : 'degraded',
    time: new Date(now).toISOString(),
    d1: 'ok',
    metering: view(metering) || null,
    metering_stale: stale,
    reconcile: view(reconcile) || null,
    usage_backlog: {
      pending: backlog.n,
      oldest: backlog.oldest ? new Date(backlog.oldest).toISOString() : null,
      submit_by: backlog.oldest ? new Date(backlog.oldest + SUBMIT_WINDOW_MS).toISOString() : null, // IBM refuses it after this
    },
    usage_expired: expired.n,
    orphans_stopped: orphans.n,
    alerts_last_24h: alerts.n,
  };
}
