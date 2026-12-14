// Hourly metering: turn Standard plan time into one usage record per instance per clock hour, queue it in D1
// and submit due records to IBM's Usage Metering API in batches of at most 100.
import { HOUR_MS, MEASURE } from './config.js';
import { submitUsage, iamToken } from './ibm.js';
import { startRun, finishRun, checkMeteringStreak, raiseAlert } from './monitor.js';
import { BudgetExceeded } from './util.js';

const BATCH = 100;
const floorHour = (ms) => Math.floor(ms / HOUR_MS) * HOUR_MS;
const round6 = (n) => Math.round(n * 1e6) / 1e6;

async function getMeta(db, key) {
  const row = await db.prepare('SELECT value FROM meta WHERE key = ?').bind(key).first();
  return row ? row.value : null;
}
const setMeta = (db, key, value) =>
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').bind(key, String(value));
export { getMeta, setMeta };

// Pure: instance-hours per (instance, hour) for Standard periods overlapping [from, to). Exported for tests.
export function hourlyUsage(periods, from, to) {
  const out = new Map();
  for (const p of periods) {
    const start = Math.max(p.start_ms, from);
    const end = Math.min(p.end_ms ?? to, to);
    for (let h = floorHour(start); h < end; h += HOUR_MS) {
      const ms = Math.min(end, h + HOUR_MS) - Math.max(start, h);
      if (ms <= 0) continue;
      const key = `${p.instance_id}|${h}`;
      const cur = out.get(key) || { ...p, window_start: h, window_end: h + HOUR_MS, ms: 0 };
      cur.ms += ms;
      out.set(key, cur);
    }
  }
  return [...out.values()].map((r) => ({ ...r, quantity: round6(r.ms / HOUR_MS) })).filter((r) => r.quantity > 0);
}

// Queue every completed hour since the cursor (bounded catch-up). INSERT OR IGNORE keeps it idempotent.
export async function enqueue(ctx) {
  const db = ctx.env.DB;
  const nowHour = floorHour(ctx.now());
  let cursor = Number(await getMeta(db, 'metering_cursor')) || null;
  if (!cursor) {
    const first = await db.prepare("SELECT MIN(start_ms) AS m FROM plan_periods WHERE plan = 'standard'").first();
    cursor = first && first.m != null ? floorHour(first.m) : nowHour;
  }
  const to = Math.min(nowHour, cursor + ctx.cfg.maxCatchUpHours * HOUR_MS);
  if (to <= cursor) {
    await setMeta(db, 'metering_cursor', cursor).run();
    return 0;
  }
  const { results } = await db
    .prepare(
      `SELECT p.instance_id, p.plan_id, p.start_ms, p.end_ms, i.resource_instance_crn, i.region
       FROM plan_periods p JOIN instances i ON i.id = p.instance_id
       WHERE p.plan = 'standard' AND p.start_ms < ? AND (p.end_ms IS NULL OR p.end_ms > ?)`
    )
    .bind(to, cursor)
    .all();
  const rows = hourlyUsage(results, cursor, to);
  const stmts = rows.map((r) =>
    db
      .prepare(
        `INSERT OR IGNORE INTO usage_queue (instance_id, resource_instance_crn, plan_id, region, window_start, window_end, measure, quantity)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(r.instance_id, r.resource_instance_crn || r.instance_id, r.plan_id, r.region, r.window_start, r.window_end, MEASURE, r.quantity)
  );
  stmts.push(setMeta(db, 'metering_cursor', to));
  for (let i = 0; i < stmts.length; i += BATCH) await db.batch(stmts.slice(i, i + BATCH));
  return rows.length;
}

const backoff = (attempts) => Math.min(2 ** (attempts - 1), 24) * HOUR_MS - 5 * 60_000;

export async function submitDue(ctx) {
  const db = ctx.env.DB;
  const tally = { sent: 0, failed: 0, dead: 0, requestFailed: null };
  for (let b = 0; b < ctx.cfg.maxBatchesPerRun; b++) {
    if (ctx.budget.remaining() < (ctx.token ? 2 : 3)) break; // keep one for the alert webhook
    const { results: due } = await db
      .prepare("SELECT * FROM usage_queue WHERE status = 'pending' AND next_attempt_at <= ? ORDER BY window_start, id LIMIT ?")
      .bind(ctx.now(), BATCH)
      .all();
    if (!due.length) break;
    const records = due.map((r) => ({
      resource_instance_id: r.resource_instance_crn,
      plan_id: r.plan_id,
      region: r.region,
      start: r.window_start,
      end: r.window_end,
      measured_usage: [{ measure: r.measure, quantity: r.quantity }],
    }));
    let outcomes;
    try {
      outcomes = await submitUsage(ctx, records);
    } catch (err) {
      if (err instanceof BudgetExceeded) break;
      tally.requestFailed = err.message;
      outcomes = due.map(() => ({ ok: false, retryable: true, error: err.message }));
    }
    const now = ctx.now();
    const stmts = due.map((r, i) => {
      const o = outcomes[i];
      if (o.ok) {
        tally.sent++;
        return db.prepare("UPDATE usage_queue SET status = 'sent', sent_at = ?, attempts = attempts + 1, last_error = ? WHERE id = ?")
          .bind(now, o.duplicate ? 'duplicate (already recorded)' : null, r.id);
      }
      const attempts = r.attempts + 1;
      const dead = attempts >= ctx.cfg.maxAttempts;
      tally.failed++;
      if (dead) tally.dead++;
      return db.prepare('UPDATE usage_queue SET status = ?, attempts = ?, next_attempt_at = ?, last_error = ? WHERE id = ?')
        .bind(dead ? 'dead' : 'pending', attempts, now + backoff(attempts), String(o.error || 'rejected').slice(0, 300), r.id);
    });
    await db.batch(stmts);
    if (tally.requestFailed) break; // IBM or IAM is unhappy: try again next run rather than burn subrequests
  }
  return tally;
}

export async function runMetering(ctx) {
  const db = ctx.env.DB;
  const runId = await startRun(db, 'metering', ctx.now());
  const startUsed = ctx.budget.used;
  let enqueued = 0;
  let tally = { sent: 0, failed: 0, dead: 0, requestFailed: null };
  let status = 'ok';
  let detail = null;
  try {
    enqueued = await enqueue(ctx);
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
  await checkMeteringStreak(ctx);
  if (tally.dead) await raiseAlert(ctx, 'metering_dead', `${tally.dead} usage record(s) gave up after ${ctx.cfg.maxAttempts} attempts.`);
  return { status, enqueued, ...tally };
}

export { iamToken };
