import crypto from 'node:crypto';
import { TEARDOWN_ASKED_TAG, TEARDOWN_FAILED_TAG, TEARDOWN_TXN_TAG, TORN_DOWN_TAG, formatExpiry } from './ephemeral.js';

/** Configuration states with nothing running. Resources may still be there: `heldState` and the last runs say so. */
const AT_REST = new Set(['', 'draft', 'validated', 'validating_failed', 'approved', 'undeployed', 'not_deployed', 'deleted', 'discarded', 'superseded']);
/** States that mean a run is still going: wait for the next hourly pass. */
const IN_PROGRESS = new Set(['deploying', 'undeploying', 'validating', 'installing', 'uninstalling', 'applying', 'destroying']);
/** States that mean an undeploy failed. */
const UNDEPLOY_FAILED = new Set(['undeploy_failed', 'undeploying_failed', 'uninstalling_failed', 'destroy_failed']);
/** How long an undeploy gets before no result counts as a problem: an hourly pass, with room for a late start. */
const RESULT_WAIT_MS = 50 * 60 * 1000;

const lower = (v) => String(v || '').toLowerCase();
const message = (e) => String(e?.message || e).slice(0, 200);

/**
 * One pass of the self-destruct teardown job (APP_ROLE=teardown, run hourly by a Code Engine cron subscription).
 *
 * Only projects carrying a workplane-expires-at tag are looked at; anything without it is never touched.
 *
 * The rule: whatever is uncertain is never undeployed and never called torn down. It waits for the next pass, and
 * what doesn't settle is tagged for an Admin (Status pulse also reports a timer that ran out three hours ago).
 *
 * For each expired project, from tags and configurations read now and not from a cache:
 * - warn-only: logged, nothing changes (Status pulse shows the warning).
 * - on: every configuration that may hold resources is undeployed through IBM Cloud Projects (which runs the
 *   Schematics destroy). The timer is read again right before each undeploy and before every verdict; if it moved, is
 *   gone or can't be read, the pass leaves the project alone.
 *
 * workplane-teardown-asked:<expiry>.<when>.<configuration>.<last deploy>.<last undeploy> remembers each request, with
 * short hashes of the runs IBM Cloud listed then. IBM Cloud gives those runs no times, so this is how the job tells a
 * deploy or undeploy after its request from one before. Each undeploy is asked for once per round:
 * - a newer successful undeploy and no newer deploy: nothing is left. When that's true of every configuration, the
 *   project is tagged workplane-torn-down:<ts> and taken off the deploy trusted profile's trust. The project is kept.
 * - a failed undeploy, no result after an hour, or a newer deploy: tagged workplane-teardown-failed:<ts> (plus the IBM
 *   transaction ID) and not retried, so an Admin can look first. Removing that tag starts one new round.
 * A project already tagged torn down that someone deployed again in IBM Cloud Projects is reported the same way.
 */
export async function runTeardown({ config, projectsService, now = () => new Date(), log = (o) => console.log(JSON.stringify(o)) }) {
  const mode = config.ephemeralTeardownMode;
  const summary = { mode, checked: 0, expired: 0, undeployRequested: 0, tornDown: 0, failed: 0, waiting: 0 };
  if (mode === 'off') {
    log({ level: 'info', msg: 'Self-destruct teardown is off', ...summary });
    return summary;
  }
  const projects = await projectsService.listProjects();
  for (const p of projects) {
    const sd = p.selfDestruct;
    if (!sd || p.outsideGroup) continue; // never in a resource group that isn't Workplane's
    summary.checked += 1;
    if (sd.teardownFailedAt || new Date(sd.expiresAt).getTime() > now().getTime()) continue;
    if (mode !== 'on') {
      if (sd.tornDownAt) continue;
      summary.expired += 1;
      log({ level: 'warn', msg: 'Self-destruct timer ran out (warn-only: nothing removed)', projectId: p.id, expiresAt: sd.expiresAt });
      continue;
    }
    if (!sd.tornDownAt) summary.expired += 1;
    try {
      const outcome = await (sd.tornDownAt ? checkTornDown : teardownProject)({ p, projectsService, now, log, summary });
      if (outcome) summary[outcome] += 1;
    } catch (err) {
      // One project's trouble never stops the others, and never counts as an answer.
      summary.waiting += 1;
      log({ level: 'warn', msg: 'Could not check an expired project; trying again next pass', projectId: p.id, ...(err?.upstream ? { upstream: err.upstream } : { error: message(err) }) });
    }
  }
  // Projects deleted in IBM Cloud stay on the deploy profile's trust until someone takes them off.
  const pruned = mode === 'on' && projectsService.pruneDeployTrust ? await projectsService.pruneDeployTrust().catch((err) => (log({ level: 'warn', msg: 'Could not check the deploy profile trust', error: message(err) }), 0)) : 0;
  if (pruned) log({ level: 'info', msg: 'Deleted projects removed from the deploy profile trust', count: pruned });
  log({ level: 'info', msg: 'Self-destruct teardown pass done', ...summary });
  return summary;
}

/** The project's timer as tagged now when it's still the one that ran out; null (logged) when it isn't or can't be read. */
async function timerStillDue({ p, projectsService, now, log }, { tornDown = false } = {}) {
  let sd;
  try {
    sd = await projectsService.readTimer(p.id, { crn: p.crn });
  } catch (err) {
    log({ level: 'warn', msg: 'The self-destruct timer could not be read; nothing changed', projectId: p.id, ...(err?.upstream ? { upstream: err.upstream } : { error: message(err) }) });
    return null;
  }
  const same = sd && lower(sd.expiresTag) === lower(p.selfDestruct.expiresTag) && new Date(sd.expiresAt).getTime() <= now().getTime();
  if (same && !sd.teardownFailedAt && Boolean(sd.tornDownAt) === tornDown) return sd;
  log({ level: 'info', msg: 'The self-destruct timer changed during this pass; nothing changed', projectId: p.id });
  return null;
}

/** A run's job as a short hash; NO_RUN for no run, '' when IBM Cloud lists a run without saying which. */
const NO_RUN = '0';
const runId = (run) => (run === '' || run === undefined ? NO_RUN : run === '?' ? '' : crypto.createHash('sha256').update(String(run)).digest('hex').slice(0, 8));
const configKey = (id) => crypto.createHash('sha256').update(String(id)).digest('hex').slice(0, 8);
const expiryValue = (sd) => lower(String(sd.expiresTag || '').split(':').slice(1).join(':'));

const askValue = (sd, c, at) => [expiryValue(sd), Math.floor(at.getTime() / 1000).toString(36), configKey(c.id), runId(c.deployRun) || 'x', runId(c.undeployRun) || 'x'].join('.');
/** What was asked for this configuration under this timer (the latest, if two jobs asked at once), or null. */
function askOf(sd, c) {
  return (sd.teardownAsks || [])
    .map((v) => lower(v).split('.'))
    .filter((v) => v.length === 5 && v[0] === expiryValue(sd) && v[2] === configKey(c.id))
    .map(([, at, , deploy, undeploy]) => ({ at: Number.parseInt(at, 36) * 1000, deploy, undeploy }))
    .sort((a, b) => b.at - a.at)[0] || null;
}

/** Whether another deploy ran after Workplane asked: there is one on record, and it isn't the one from then. */
const deployedSince = (c, ask) => ![NO_RUN, ''].includes(runId(c.deployRun)) && ask.deploy !== 'x' && runId(c.deployRun) !== ask.deploy;

/**
 * Where one configuration stands: clean, busy, held (ask for its undeploy), waiting (asked, no result yet), unanswered
 * (an hour later it's at rest, but no undeploy is on record), overdue, failed or redeployed.
 */
function standing(c, ask, at) {
  const state = lower(c.state);
  if (IN_PROGRESS.has(state)) return 'busy';
  if (!ask) {
    if (IN_PROGRESS.has(lower(c.heldState))) return 'busy';
    return AT_REST.has(state) && !c.heldState && c.deployRun === '' ? 'clean' : 'held';
  }
  const deploy = runId(c.deployRun);
  const undeploy = runId(c.undeployRun);
  // A run without an ID, now or then, can't be told from the one before, so it proves nothing.
  if (deployedSince(c, ask)) return 'redeployed';
  // IBM Cloud takes the deploy's record away once its undeploy succeeded, so no record is as good as the same one.
  const sameDeploy = Boolean(deploy) && (deploy === ask.deploy || deploy === NO_RUN);
  const ranSince = Boolean(undeploy) && ask.undeploy !== 'x' && undeploy !== ask.undeploy;
  if (ranSince && sameDeploy && c.lastUndeploy === 'succeeded' && !c.deployedVersion && AT_REST.has(state)) return 'clean';
  if (ranSince && (UNDEPLOY_FAILED.has(state) || c.lastUndeploy === 'failed')) return 'failed';
  if (IN_PROGRESS.has(lower(c.heldState))) return 'busy';
  if (at.getTime() - ask.at < RESULT_WAIT_MS) return 'waiting';
  return AT_REST.has(state) && sameDeploy ? 'unanswered' : 'overdue';
}

const REPORTS = {
  failed: 'The undeploy failed',
  redeployed: 'Deployed again after its timer ran out',
  overdue: 'Still not undeployed an hour after Workplane asked for it'
};

async function teardownProject(ctx) {
  const { p, projectsService, now, log, summary } = ctx;
  const sd = await timerStillDue(ctx);
  if (!sd) return 'waiting';
  const configs = await projectsService.readTeardownConfigs(p.id);
  // One configuration nobody could read may be the one that's live.
  if (configs.some((c) => c.unread)) {
    log({ level: 'warn', msg: 'A configuration could not be read; trying again next pass', projectId: p.id });
    return 'waiting';
  }
  const is = configs.map((c) => standing(c, askOf(sd, c), now()));
  for (const verdict of ['redeployed', 'failed', 'overdue']) {
    if (is.includes(verdict)) return report(ctx, REPORTS[verdict]);
  }
  if (is.includes('busy') || is.includes('waiting')) return 'waiting';
  // At rest an hour after asking, with no undeploy on record: there may have been nothing to undeploy, which IBM Cloud
  // answers when asked once more.
  for (const [n, c] of configs.entries()) {
    if (is[n] !== 'unanswered') continue;
    if (!(await timerStillDue(ctx))) return 'waiting';
    const answer = await projectsService.undeployConfig(p.id, c.id).catch(() => null);
    if (answer?.busy) return 'waiting';
    if (answer?.already !== true) return report(ctx, REPORTS.overdue);
    is[n] = 'clean';
  }
  const held = configs.filter((_, n) => is[n] === 'held');
  if (!held.length) return markTornDown(ctx);
  for (const c of held) {
    // Right before each undeploy: Extend or a new Deploy may have come in since this pass began.
    const timer = await timerStillDue(ctx);
    if (!timer || askOf(timer, c)) return 'waiting';
    // Remembered first: without it the next pass couldn't tell this undeploy from an earlier one.
    const ask = `${TEARDOWN_ASKED_TAG}:${askValue(timer, c, now())}`;
    await projectsService.attachTags(p.id, [ask], { crn: p.crn });
    if (!(await timerStillDue(ctx))) {
      await projectsService.detachTags(p.id, [ask], { crn: p.crn }).catch(() => {}); // nothing was asked after all
      return 'waiting';
    }
    let answer;
    try {
      answer = await projectsService.undeployConfig(p.id, c.id);
    } catch (err) {
      return report(ctx, REPORTS.failed, err);
    }
    // IBM Cloud is busy with this configuration. Already undeploying (another pass asked): that's the one to wait for.
    // Otherwise nothing was started, so the next pass asks again.
    if (answer?.busy) {
      const now2 = (await projectsService.readTeardownConfigs(p.id).catch(() => [])).find((x) => x.id === c.id);
      if (now2 && !now2.unread && !IN_PROGRESS.has(lower(now2.state))) await projectsService.detachTags(p.id, [ask], { crn: p.crn });
      log({ level: 'info', msg: 'IBM Cloud is busy with this configuration; trying again next pass', projectId: p.id, configId: c.id });
      return 'waiting';
    }
    summary.undeployRequested += 1;
    log({ level: 'info', msg: 'Undeploy requested', projectId: p.id, configId: c.id });
  }
  return '';
}

async function markTornDown(ctx) {
  const { p, projectsService, now, log } = ctx;
  if (!(await timerStillDue(ctx))) return 'waiting';
  const tag = `${TORN_DOWN_TAG}:${formatExpiry(now())}`;
  await projectsService.attachTags(p.id, [tag], { crn: p.crn });
  // Someone pressed Deploy or Extend at the same moment: the project isn't torn down after all, and keeps its trust.
  if (!(await timerStillDue(ctx, { tornDown: true }))) {
    await projectsService.detachTags(p.id, [lower(tag)], { crn: p.crn });
    return 'waiting';
  }
  log({ level: 'info', msg: 'Project torn down by its self-destruct timer', projectId: p.id });
  // Nothing left deployed: the deploy profile stops trusting the project (Deploy adds it back if needed).
  if (typeof projectsService.removeDeployTrust === 'function' && (await projectsService.removeDeployTrust(p.crn).catch(() => false))) {
    log({ level: 'info', msg: 'Project removed from the deploy profile trust', projectId: p.id });
  }
  return 'tornDown';
}

/** A project tagged torn down: deployed again in IBM Cloud Projects, the tag is wrong, so it comes off and Admins hear. */
async function checkTornDown(ctx) {
  const { p, projectsService, log } = ctx;
  const sd = await timerStillDue(ctx, { tornDown: true });
  if (!sd) return '';
  const configs = await projectsService.readTeardownConfigs(p.id);
  const live = configs.some((c) => {
    if (c.unread) return false;
    const state = lower(c.state);
    if (IN_PROGRESS.has(state)) return false;
    // A deployed version goes away with a successful undeploy, so one that's there is a new one, also under an edited
    // draft or a failed validation. Outputs say nothing: IBM Cloud still lists them after an undeploy.
    if (!AT_REST.has(state) || c.deployedVersion) return true;
    // Its record went with that undeploy as well, so any deploy on record is newer: one that failed partway too.
    return c.deployRun !== '';
  });
  if (!live) return '';
  log({ level: 'warn', msg: 'A torn down project was deployed again', projectId: p.id });
  return report(ctx, REPORTS.redeployed, null, { tornDown: true });
}

/** Tag a failed teardown for an Admin, and close the round. */
async function report(ctx, reason, err = null, { tornDown = false } = {}) {
  const { p, projectsService, now, log } = ctx;
  const sd = await timerStillDue(ctx, { tornDown });
  if (!sd) return 'waiting';
  const transactionId = err?.upstream?.transactionId || '';
  log({ level: 'error', msg: 'Self-destruct teardown failed', projectId: p.id, reason, ...(err?.upstream ? { upstream: err.upstream } : {}), ...(err && !err.upstream ? { error: message(err) } : {}) });
  await projectsService.attachTags(p.id, [`${TEARDOWN_FAILED_TAG}:${formatExpiry(now())}`, ...(transactionId ? [`${TEARDOWN_TXN_TAG}:${transactionId}`] : [])], { crn: p.crn });
  // This round is over: when an Admin removes the failure tag, the next pass asks again (once). An earlier round's
  // transaction ID goes too, so support gets this one's.
  const drop = [
    ...(sd.teardownAsks || []).map((v) => `${TEARDOWN_ASKED_TAG}:${v}`),
    ...(sd.tornDownTag ? [sd.tornDownTag] : []),
    ...(sd.teardownTransactionId && lower(sd.teardownTransactionId) !== lower(transactionId) ? [`${TEARDOWN_TXN_TAG}:${sd.teardownTransactionId}`] : [])
  ];
  if (drop.length) await projectsService.detachTags(p.id, drop, { crn: p.crn }).catch((e) => log({ level: 'error', msg: 'Could not clear the last teardown round', projectId: p.id, error: message(e) }));
  return 'failed';
}
