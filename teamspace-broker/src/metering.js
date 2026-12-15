// Monthly metering on IBM's Instance metric (monthlyproration): one usage record of quantity 1 per instance per UTC
// month in which it spent any time on Standard, queued in D1 and sent to IBM's Usage Metering API in batches of at
// most 100. IBM prorates the month the instance was created in and charges later months in full; we never prorate.
// https://cloud.ibm.com/docs/sell?topic=sell-service-metering-integration#meter-integration-type-monthlyproration
import { SUBMIT_WINDOW_MS, PROVISION_GRACE_MS, TURN_GRACE_MS } from './config.js';
import { submitUsage, iamToken, IbmError } from './ibm.js';
import { startRun, finishRun, checkMeteringStreak, raiseAlert } from './monitor.js';
import { BudgetExceeded } from './util.js';

const BATCH = 100;

async function getMeta(db, key) {
  const row = await db.prepare('SELECT value FROM meta WHERE key = ?').bind(key).first();
  return row ? row.value : null;
}
const setMeta = (db, key, value) =>
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').bind(key, String(value));
export { getMeta, setMeta };

const monthStart = (ms, offset = 0) => Date.UTC(new Date(ms).getUTCFullYear(), new Date(ms).getUTCMonth() + offset, 1);

// Queue what is owed for this month and the last one (so a run missed around the turn of the month is caught up).
// The timestamp is the instance's first Standard moment in the month: its creation, a move to Standard, an enable or
// the 1st at 00:00 UTC. It is therefore always inside the instance's life (IBM answers 400 otherwise) and is the first
// day IBM bills. Deleting, disabling or leaving Standard later in the month changes nothing, and coming back in the
// same month adds nothing: UNIQUE (instance_id, month). Time spent deleted, disabled or on Free has no plan period,
// so a month made only of that is never billed. Two short stays are not billed either:
// - Standard time that ended within PROVISION_GRACE_MS of the instance's creation, however it ended: deleted, disabled
//   first and deleted later, or moved to Free.
// - the new month, for a stretch that began last month and lasted under TURN_GRACE_MS. While such a stretch is still
//   running and younger than that, the new month waits for a later run.
export async function enqueue(ctx) {
  const db = ctx.env.DB;
  const now = ctx.now();
  const results = await db.batch([-1, 0].map((offset) => {
    const from = monthStart(now, offset);
    const to = Math.min(monthStart(now, offset + 1), now);
    // SQLite takes p.plan_id from the row that gives MIN().
    return db.prepare(
      `INSERT OR IGNORE INTO usage_queue (instance_id, month, resource_instance_crn, plan_id, region, measure, at)
       SELECT p.instance_id, ?, COALESCE(i.resource_instance_crn, i.id), p.plan_id, i.region, ?, MIN(MAX(p.start_ms, ?))
       FROM plan_periods p JOIN instances i ON i.id = p.instance_id
       WHERE p.plan = 'standard' AND p.start_ms < ? AND (p.end_ms IS NULL OR p.end_ms > MAX(p.start_ms, ?))
       AND i.created_at <= ? AND (p.end_ms IS NULL OR p.end_ms - i.created_at >= ?)
       AND (p.start_ms >= ? OR COALESCE(p.end_ms, ?) - p.start_ms >= ?)
       AND NOT EXISTS (SELECT 1 FROM usage_queue q WHERE q.instance_id = p.instance_id AND q.month = ?)
       GROUP BY p.instance_id`
    ).bind(new Date(from).toISOString().slice(0, 7), ctx.cfg.measure, from, to, from, now - PROVISION_GRACE_MS, PROVISION_GRACE_MS,
      from, now, TURN_GRACE_MS, new Date(from).toISOString().slice(0, 7));
  }));
  return results.reduce((n, r) => n + r.meta.changes, 0);
}

// Records IBM would no longer take: lost revenue. Kept as 'expired' for review, never sent again.
export async function expireOld(ctx) {
  const r = await ctx.env.DB
    .prepare("UPDATE usage_queue SET status = 'expired' WHERE status = 'pending' AND at <= ?")
    .bind(ctx.now() - SUBMIT_WINDOW_MS)
    .run();
  return r.meta.changes;
}

// The cron is hourly although billing is monthly: new instances are reported within the hour and everything unsent is
// retried every run (about 48 tries inside IBM's two days). Slightly under an hour, so a cron that fires a little early still retries, and an extra run in between doesn't.
const RETRY_MS = 50 * 60_000;

const toRecord = (r) => ({
  resource_instance_id: r.resource_instance_crn,
  plan_id: r.plan_id,
  region: r.region,
  start: r.at, // IBM: start and end must be the same for monthly proration
  end: r.at,
  measured_usage: [{ measure: r.measure, quantity: r.quantity }],
});

// Whole-request refusals in a run that has had nothing accepted: one bad record among 100 takes at most 8 to isolate,
// so more than this means the fault isn't in a record. Stop splitting and fail the run.
const MAX_REFUSALS = 10;

// Send rows, halving on a refused request until the record that causes it stands alone. Fills `outcomes` (row id →
// outcome) as it goes, so what IBM accepted is kept whatever happens next. Returns false to stop the run; rows without
// an outcome were not tried and stay due.
async function sendSplit(ctx, rows, outcomes, tally) {
  if (ctx.budget.remaining() < (ctx.token ? 2 : 3)) return false; // keep one for the alert webhook
  try {
    const result = await submitUsage(ctx, rows.map(toRecord));
    rows.forEach((r, i) => outcomes.set(r.id, result[i]));
    if (result.some((o) => o.ok)) tally.accepted = true;
    return true;
  } catch (err) {
    if (err instanceof BudgetExceeded) return false;
    // Our own messages carry no customer data; anything else (a network error) is summed up.
    const code = err instanceof IbmError ? err.message : 'no answer from IBM';
    if (err.refused) {
      tally.refusals++;
      if (rows.length === 1) {
        // Behind the good ones for now; sent alone from the next run only if this run shows IBM is accepting others.
        outcomes.set(rows[0].id, { ok: false, rejected: rows[0].rejected === 2 ? 2 : 1, error: err.message, code });
        tally.lone.push(rows[0].id);
      }
      if (tally.refusals > MAX_REFUSALS && !tally.accepted) {
        tally.requestFailed = err.message;
        return false;
      }
      if (rows.length === 1) return true;
      const half = Math.ceil(rows.length / 2);
      return (await sendSplit(ctx, rows.slice(0, half), outcomes, tally)) && (await sendSplit(ctx, rows.slice(half), outcomes, tally));
    }
    tally.requestFailed = err.message; // IBM or IAM is unhappy: try again next run rather than burn subrequests
    for (const r of rows) outcomes.set(r.id, { ok: false, rejected: r.rejected, error: err.message, code });
    return false;
  }
}

export async function submitDue(ctx) {
  const db = ctx.env.DB;
  const tally = { sent: 0, failed: 0, expired: 0, requestFailed: null, refusals: 0, accepted: false, lone: [] };
  for (let b = 0, more = true; more && b < ctx.cfg.maxBatchesPerRun; b++) {
    // Closest to IBM's deadline first, but records IBM refused go last so they can't hold up good ones. Those that
    // break a whole request are sent alone, least tried first.
    let { results: due } = await db
      .prepare(`SELECT * FROM usage_queue WHERE status = 'pending' AND next_attempt_at <= ?
        ORDER BY rejected, CASE rejected WHEN 2 THEN attempts ELSE 0 END, at, id LIMIT ?`)
      .bind(ctx.now(), BATCH)
      .all();
    if (!due.length) break;
    due = due[0].rejected === 2 ? due.slice(0, 1) : due.filter((r) => r.rejected !== 2);
    const outcomes = new Map();
    more = await sendSplit(ctx, due, outcomes, tally);
    const now = ctx.now();
    const stmts = due.filter((r) => outcomes.has(r.id)).map((r) => {
      const o = outcomes.get(r.id);
      if (o.ok) {
        tally.sent++;
        return db.prepare("UPDATE usage_queue SET status = 'sent', sent_at = ?, attempts = attempts + 1, rejected = 0, last_error = ?, last_code = NULL WHERE id = ?")
          .bind(now, o.duplicate ? 'duplicate (already recorded)' : null, r.id);
      }
      if (o.expired) tally.expired++;
      else tally.failed++;
      return db.prepare('UPDATE usage_queue SET status = ?, attempts = attempts + 1, rejected = ?, next_attempt_at = ?, last_error = ?, last_code = ? WHERE id = ?')
        .bind(o.expired ? 'expired' : 'pending', Number(o.rejected) || 0, now + RETRY_MS, String(o.error || 'rejected').slice(0, 300), o.code || null, r.id);
    });
    if (stmts.length) await db.batch(stmts);
  }
  // Only a run in which IBM accepted something proves these records are at fault. In an outage that answers 400 or 404
  // to everything, sending good records one by one afterwards could take them past IBM's two days.
  if (tally.accepted && tally.lone.length) {
    await db.batch(tally.lone.map((id) => db.prepare("UPDATE usage_queue SET rejected = 2 WHERE id = ? AND status = 'pending'").bind(id)));
  }
  return tally;
}

// Unsent records getting old: alert while there is still time to fix the cause, at most once per warning period.
async function warnExpiring(ctx) {
  const db = ctx.env.DB;
  const now = ctx.now();
  const row = await db
    .prepare("SELECT COUNT(*) AS n, MIN(at) AS oldest, MAX(last_code) AS code FROM usage_queue WHERE status = 'pending' AND at <= ?")
    .bind(now - ctx.cfg.warnAfterMs)
    .first();
  if (!row.n) return;
  const last = await db.prepare("SELECT MAX(created_at) AS at FROM alerts WHERE kind = 'metering_expiring'").first();
  if (last.at && now - last.at < ctx.cfg.warnAfterMs) return;
  await raiseAlert(ctx, 'metering_expiring',
    `${row.n} usage record(s) still not accepted by IBM. The oldest is lost for good at ${new Date(row.oldest + SUBMIT_WINDOW_MS).toISOString()} (IBM's two-day limit). Last answer: ${row.code || 'none'}. Details are in usage_queue.last_error.`);
}

export async function runMetering(ctx) {
  const db = ctx.env.DB;
  const runId = await startRun(db, 'metering', ctx.now());
  const startUsed = ctx.budget.used;
  let enqueued = 0;
  let tally = { sent: 0, failed: 0, expired: 0, requestFailed: null };
  let late = 0;
  let status = 'ok';
  let detail = null;
  try {
    enqueued = await enqueue(ctx);
    late = await expireOld(ctx);
    tally = await submitDue(ctx);
    if (tally.requestFailed) {
      status = 'failed';
      detail = tally.requestFailed;
    } else if (tally.failed) {
      status = 'partial';
      detail = `${tally.failed} record(s) rejected; they will be retried`;
    }
  } catch (err) {
    status = 'failed';
    detail = err.message;
  }
  await finishRun(db, runId, ctx.now(), {
    status, enqueued, sent: tally.sent, failed: tally.failed, subrequests: ctx.budget.used - startUsed, detail,
  });
  const expired = late + tally.expired;
  await checkMeteringStreak(ctx);
  await warnExpiring(ctx);
  if (expired) {
    await raiseAlert(ctx, 'metering_expired', `${expired} monthly usage record(s) passed IBM's two-day limit unsent: lost revenue. Review usage_queue rows with status 'expired' (see the runbook).`);
  }
  return { status, enqueued, ...tally, expired };
}

export { iamToken };
