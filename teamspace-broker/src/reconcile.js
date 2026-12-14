// Daily reconciliation: compare D1 with IBM Resource Controller's list of our service's instances. The list is
// read page by page; a pass that needs more pages than one invocation's subrequest budget resumes on the next
// scheduled run from the saved `start` token.
import { listInstancesPage } from './ibm.js';
import { getMeta, setMeta } from './metering.js';
import { startRun, finishRun, raiseAlert } from './monitor.js';
import { BudgetExceeded } from './util.js';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
// state_reason the broker writes when it stops metering an instance Resource Controller no longer bills.
export const ORPHAN_REASON = 'BROKER_RECONCILE_ORPHAN';

async function getState(db) {
  try {
    return JSON.parse((await getMeta(db, 'recon')) || 'null') || { status: 'idle', gen: 0 };
  } catch {
    return { status: 'idle', gen: 0 };
  }
}
const saveState = (db, state) => setMeta(db, 'recon', JSON.stringify(state));

// Called by the daily trigger: start a new pass unless one is still running and fresh.
export async function startReconcile(ctx) {
  const db = ctx.env.DB;
  const state = await getState(db);
  if (state.status === 'running' && ctx.now() - state.started_at < DAY_MS + 2 * 3_600_000) return state;
  const next = { status: 'running', gen: (state.gen || 0) + 1, start: null, started_at: ctx.now(), pages: 0 };
  await db.batch([db.prepare('DELETE FROM recon_seen'), saveState(db, next)]);
  return next;
}

// Read as many pages as the budget allows (keeping `reserve` subrequests), finishing the pass if possible.
export async function continueReconcile(ctx, reserve = 1) {
  const db = ctx.env.DB;
  const state = await getState(db);
  if (state.status !== 'running') return null;
  if (ctx.budget.remaining() <= reserve + (ctx.token ? 0 : 1)) return { status: 'running', deferred: true };
  const runId = await startRun(db, 'reconcile', ctx.now());
  const startUsed = ctx.budget.used;
  let status = 'partial';
  let detail = null;
  let drift = 0;
  let orphans = null;
  try {
    while (ctx.budget.remaining() > reserve) {
      const page = await listInstancesPage(ctx, state.start);
      state.start = page.next;
      state.pages = (state.pages || 0) + 1;
      const stmts = page.resources
        .filter((r) => r && (r.guid || r.id))
        .map((r) =>
          db
            .prepare('INSERT OR REPLACE INTO recon_seen (guid, crn, plan_id, state, account_id) VALUES (?, ?, ?, ?, ?)')
            .bind(String(r.guid || r.id), r.crn || r.id || null, r.resource_plan_id || null, r.state || null, r.account_id || null)
        );
      stmts.push(saveState(db, state));
      await db.batch(stmts);
      if (!page.next) {
        orphans = await handleOrphans(ctx, state);
        drift = await finishPass(ctx, state);
        status = 'ok';
        detail = `pass ${state.gen} complete: ${drift} drift finding(s)`;
        break;
      }
    }
    if (status === 'partial') detail = `pass ${state.gen}: ${state.pages} page(s) read, resuming next run`;
  } catch (err) {
    if (err instanceof BudgetExceeded) {
      detail = `pass ${state.gen}: budget used, resuming next run`;
    } else {
      status = 'failed';
      detail = err.message;
    }
  }
  await finishRun(db, runId, ctx.now(), { status, failed: drift, subrequests: ctx.budget.used - startUsed, detail });
  if (status === 'ok' && drift > 0) {
    await raiseAlert(ctx, 'drift', `Reconciliation pass ${state.gen} found ${drift} instance(s) out of step with IBM Cloud. See the drift table.`);
  }
  if (orphans && orphans.stopped.length) {
    await raiseAlert(ctx, 'orphan', `Stopped metering ${orphans.stopped.length} instance(s) that Resource Controller no longer lists as active (state_reason ${ORPHAN_REASON}).`);
  }
  if (orphans && orphans.held) {
    await raiseAlert(ctx, 'orphan_guard', `Reconciliation found ${orphans.held} orphan(s) but the Resource Controller list looked incomplete; metering was NOT stopped. Review the drift table.`);
  }
  return { status, drift, gen: state.gen, stopped: orphans ? orphans.stopped.length : 0, resumed: orphans ? orphans.resumed.length : 0 };
}

async function finishPass(ctx, state) {
  const db = ctx.env.DB;
  const now = ctx.now();
  const g = state.gen;
  const live = "COALESCE(s.state, '') <> 'removed'";
  const billable = "COALESCE(s.state, '') NOT IN ('removed', 'pending_reclamation')";
  const match = '(s.guid = i.id OR s.crn = i.resource_instance_crn)';
  await db.batch([
    db.prepare(
      `INSERT INTO drift (gen, instance_id, kind, detail, detected_at)
       SELECT ?, i.id, 'missing_in_ibm', 'active in broker, not active in Resource Controller', ? FROM instances i
       WHERE i.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM recon_seen s WHERE ${match} AND ${billable})`
    ).bind(g, now),
    db.prepare(
      `INSERT INTO drift (gen, instance_id, kind, detail, detected_at)
       SELECT ?, s.guid, 'missing_in_broker', 'state ' || COALESCE(s.state, '?'), ? FROM recon_seen s
       WHERE ${billable} AND NOT EXISTS (SELECT 1 FROM instances i WHERE i.deleted_at IS NULL AND ${match})`
    ).bind(g, now),
    db.prepare(
      `INSERT INTO drift (gen, instance_id, kind, detail, detected_at)
       SELECT ?, i.id, 'plan_mismatch', 'broker ' || i.plan_id || ', IBM ' || s.plan_id, ? FROM instances i
       JOIN recon_seen s ON ${match}
       WHERE i.deleted_at IS NULL AND ${live} AND s.plan_id IS NOT NULL AND s.plan_id <> i.plan_id`
    ).bind(g, now),
    db.prepare('UPDATE instances SET drift = (SELECT group_concat(kind) FROM drift d WHERE d.gen = ? AND d.instance_id = instances.id)').bind(g),
    db.prepare('DELETE FROM drift WHERE gen < ?').bind(g - 30),
    db.prepare('DELETE FROM recon_seen'),
    saveState(db, { status: 'idle', gen: g, finished_at: now }),
  ]);
  const row = await db.prepare('SELECT COUNT(*) AS n FROM drift WHERE gen = ?').bind(g).first();
  return row.n;
}

// Orphans: instances the broker still meters (enabled, not deleted) that Resource Controller no longer lists as
// billable (absent, removed or pending reclamation), e.g. a DELETE or reclamation disable IBM never delivered.
// Metering stops now (open plan period closed, instance disabled with ORPHAN_REASON, logged in state_changes).
// Instances created in the last hour are skipped (Resource Controller lists are eventually consistent). If the list
// looks incomplete (nothing seen at all while several would be stopped) nothing is stopped and an alert is raised.
// Self-healing: an instance stopped this way that Resource Controller lists as active again is resumed.
async function handleOrphans(ctx, state) {
  const db = ctx.env.DB;
  const now = ctx.now();
  const match = '(s.guid = i.id OR s.crn = i.resource_instance_crn)';
  const billable = "COALESCE(s.state, '') NOT IN ('removed', 'pending_reclamation')";
  const [{ results: orphans }, { results: back }, seen] = await Promise.all([
    db.prepare(
      `SELECT i.id FROM instances i WHERE i.deleted_at IS NULL AND i.enabled = 1 AND i.created_at < ?
       AND NOT EXISTS (SELECT 1 FROM recon_seen s WHERE ${match} AND ${billable})`
    ).bind((state.started_at || now) - HOUR_MS).all(),
    db.prepare(
      `SELECT i.id, i.plan, i.plan_id FROM instances i WHERE i.deleted_at IS NULL AND i.enabled = 0 AND i.state_reason = ?
       AND EXISTS (SELECT 1 FROM recon_seen s WHERE ${match} AND s.state = 'active')`
    ).bind(ORPHAN_REASON).all(),
    db.prepare('SELECT COUNT(*) AS n FROM recon_seen').first(),
  ]);
  const out = { stopped: [], resumed: back.map((r) => r.id), held: 0 };
  let stop = orphans;
  if (seen.n === 0 && orphans.length > 1) {
    out.held = orphans.length;
    stop = [];
  }
  const stmts = [];
  for (const { id } of stop) {
    out.stopped.push(id);
    stmts.push(
      db.prepare('UPDATE plan_periods SET end_ms = ? WHERE instance_id = ? AND end_ms IS NULL').bind(now, id),
      db.prepare('UPDATE instances SET enabled = 0, state_reason = ?, state_initiator = ?, state_changed_at = ?, updated_at = ? WHERE id = ?')
        .bind(ORPHAN_REASON, 'broker-reconcile', now, now, id),
      db.prepare('INSERT INTO state_changes (instance_id, enabled, reason_code, initiator, at) VALUES (?, 0, ?, ?, ?)')
        .bind(id, ORPHAN_REASON, 'broker-reconcile', now)
    );
  }
  for (const r of back) {
    stmts.push(
      db.prepare('INSERT INTO plan_periods (instance_id, plan, plan_id, start_ms) VALUES (?, ?, ?, ?)').bind(r.id, r.plan, r.plan_id, now),
      db.prepare("UPDATE instances SET enabled = 1, state_reason = 'BROKER_RECONCILE_ACTIVE', state_initiator = ?, state_changed_at = ?, updated_at = ? WHERE id = ?")
        .bind('broker-reconcile', now, now, r.id),
      db.prepare("INSERT INTO state_changes (instance_id, enabled, reason_code, initiator, at) VALUES (?, 1, 'BROKER_RECONCILE_ACTIVE', ?, ?)")
        .bind(r.id, 'broker-reconcile', now)
    );
  }
  if (stmts.length) await db.batch(stmts);
  return out;
}
