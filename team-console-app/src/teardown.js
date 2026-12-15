import { EXPIRES_TAG, TEARDOWN_ASKED_TAG, TEARDOWN_FAILED_TAG, TEARDOWN_TXN_TAG, TORN_DOWN_TAG, formatExpiry } from './ephemeral.js';

/** Configuration states with nothing left to undeploy. */
const AT_REST = new Set(['', 'draft', 'validated', 'validating_failed', 'approved', 'undeployed', 'not_deployed', 'deleted', 'discarded', 'superseded']);
/** Nothing running for this configuration: at rest, and no earlier version that may still hold resources (heldState). */
const atRest = (c) => AT_REST.has(String(c.state || '').toLowerCase()) && !c.heldState;
/** States that mean a run is still going: wait for the next hourly pass. */
const IN_PROGRESS = new Set(['deploying', 'undeploying', 'validating', 'installing', 'uninstalling', 'applying', 'destroying']);
/** States that mean an undeploy we asked for failed. */
const UNDEPLOY_FAILED = new Set(['undeploy_failed', 'undeploying_failed', 'uninstalling_failed', 'destroy_failed']);

/**
 * One pass of the self-destruct teardown job (APP_ROLE=teardown, run hourly by a Code Engine cron subscription).
 *
 * Only projects carrying a workplane-expires-at tag are looked at; anything without it is never touched. For each
 * expired project that isn't torn down or marked failed:
 * - warn-only: logged, nothing changes (status pulse shows the warning).
 * - on: every deployed configuration is undeployed through IBM Cloud Projects (which runs the Schematics destroy).
 *   When all configurations are at rest, the project is tagged workplane-torn-down:<ts> and taken off the deploy
 *   trusted profile's trust (PROJECT_DEPLOY_TRUSTED_PROFILE_ID). The project is kept.
 *   A failed undeploy tags workplane-teardown-failed:<ts> (plus the IBM transaction ID) and is not retried, so an
 *   Admin can look first; removing that tag retries once on the next pass.
 *
 * workplane-teardown-asked:<expiry> remembers that this timer's undeploy was asked for, so each round asks once and
 * then judges the result: it's attached before asking and taken off when a failure is tagged, which is what makes
 * removing the failure tag a fresh round. IBM Cloud can keep a version marked deployed after it's undeployed, so the
 * undeploy's own result decides then, and an undeploy is never asked for every hour.
 */
export async function runTeardown({ config, projectsService, now = () => new Date(), log = (o) => console.log(JSON.stringify(o)) }) {
  const mode = config.ephemeralTeardownMode;
  const summary = { mode, checked: 0, expired: 0, undeployRequested: 0, tornDown: 0, failed: 0, waiting: 0 };
  if (mode === 'off') {
    log({ level: 'info', msg: 'Self-destruct teardown is off', ...summary });
    return summary;
  }
  const at = now();
  const stamp = formatExpiry(at);
  const projects = await projectsService.listProjects();
  for (const p of projects) {
    const sd = p.selfDestruct;
    if (!sd) continue;
    summary.checked += 1;
    if (sd.tornDownAt || sd.teardownFailedAt) continue;
    if (new Date(sd.expiresAt).getTime() > at.getTime()) continue;
    summary.expired += 1;
    if (mode !== 'on') {
      log({ level: 'warn', msg: 'Self-destruct timer ran out (warn-only: nothing removed)', projectId: p.id, expiresAt: sd.expiresAt });
      continue;
    }
    if (p.configsUnavailable) {
      log({ level: 'warn', msg: 'Configurations unreadable; trying again next pass', projectId: p.id });
      summary.waiting += 1;
      continue;
    }
    const configs = Array.isArray(p.configs) ? p.configs : [];
    const askedTag = `${TEARDOWN_ASKED_TAG}:${expiryValue(sd)}`;
    const asked = Boolean(sd.teardownAskedFor) && `${TEARDOWN_ASKED_TAG}:${sd.teardownAskedFor}`.toLowerCase() === askedTag.toLowerCase();
    const stateOf = (c) => String(c.state || '').toLowerCase();
    // The undeploy we asked for went through, whatever an earlier version still says.
    const undeployed = (c) => asked && AT_REST.has(stateOf(c)) && c.lastUndeploy === 'succeeded';
    const states = configs.flatMap((c) => (undeployed(c) ? [stateOf(c)] : [stateOf(c), c.heldState || '']));
    if (states.some((s) => IN_PROGRESS.has(s))) {
      summary.waiting += 1;
      continue;
    }
    if (asked && states.some((s) => UNDEPLOY_FAILED.has(s))) {
      await markFailed(projectsService, p, stamp, '', log, null, askedTag);
      summary.failed += 1;
      continue;
    }
    let toUndeploy = configs.filter((c) => !atRest(c) && !undeployed(c));
    if (asked && toUndeploy.length) {
      if (toUndeploy.some((c) => c.unread)) {
        log({ level: 'warn', msg: 'A configuration could not be read; trying again next pass', projectId: p.id });
        summary.waiting += 1;
        continue;
      }
      // Asked an hour ago and no result: a configuration at rest may have had nothing to undeploy, which IBM Cloud
      // answers when asked once more. Anything else needs someone to look, instead of asking every hour.
      const settled = await Promise.all(toUndeploy.map(async (c) => AT_REST.has(stateOf(c)) && (await projectsService.undeployConfig(p.id, c.id).catch(() => null))?.already === true));
      toUndeploy = toUndeploy.filter((_, n) => !settled[n]);
      if (toUndeploy.length) {
        await markFailed(projectsService, p, stamp, '', log, new Error('Still deployed after the undeploy Workplane asked for'), askedTag);
        summary.failed += 1;
        continue;
      }
    }
    if (!toUndeploy.length) {
      await projectsService.attachTags(p.id, [`${TORN_DOWN_TAG}:${stamp}`], { crn: p.crn });
      log({ level: 'info', msg: 'Project torn down by its self-destruct timer', projectId: p.id });
      // Nothing left deployed: the deploy profile stops trusting the project (Deploy adds it back if needed).
      if (typeof projectsService.removeDeployTrust === 'function' && (await projectsService.removeDeployTrust(p.crn).catch(() => false))) {
        log({ level: 'info', msg: 'Project removed from the deploy profile trust', projectId: p.id });
      }
      summary.tornDown += 1;
      continue;
    }
    // Remembered first: without it the next pass couldn't tell a retry from a result.
    try {
      await projectsService.attachTags(p.id, [askedTag], { crn: p.crn });
    } catch (err) {
      log({ level: 'warn', msg: 'Could not tag the project before undeploying it; trying again next pass', projectId: p.id, error: String(err?.message || err).slice(0, 200) });
      summary.waiting += 1;
      continue;
    }
    let failed = false;
    for (const c of toUndeploy) {
      try {
        await projectsService.undeployConfig(p.id, c.id);
        summary.undeployRequested += 1;
        log({ level: 'info', msg: 'Undeploy requested', projectId: p.id, configId: c.id });
      } catch (err) {
        failed = true;
        await markFailed(projectsService, p, stamp, err?.upstream?.transactionId || '', log, err, askedTag);
        break;
      }
    }
    if (failed) summary.failed += 1;
  }
  log({ level: 'info', msg: 'Self-destruct teardown pass done', ...summary });
  return summary;
}

async function markFailed(projectsService, p, stamp, transactionId, log, err = null, askedTag = '') {
  const tags = [`${TEARDOWN_FAILED_TAG}:${stamp}`];
  if (transactionId) tags.push(`${TEARDOWN_TXN_TAG}:${transactionId}`);
  log({
    level: 'error',
    msg: 'Self-destruct teardown failed',
    projectId: p.id,
    ...(err?.upstream ? { upstream: err.upstream } : {}),
    ...(err && !err.upstream ? { error: String(err.message || err).slice(0, 200) } : {})
  });
  const problem = (msg) => (e) => log({ level: 'error', msg, projectId: p.id, error: String(e?.message || e).slice(0, 200) });
  const tagged = await projectsService.attachTags(p.id, tags, { crn: p.crn }).then(() => true, problem('Could not tag the failed teardown'));
  if (!tagged) return;
  // This round is over: when an Admin removes the failure tag, the next pass asks again (once). An earlier round's
  // transaction ID goes too, so support gets this one's.
  const oldTxn = p.selfDestruct?.teardownTransactionId;
  const drop = [...(askedTag ? [askedTag.toLowerCase()] : []), ...(oldTxn && oldTxn !== transactionId.toLowerCase() ? [`${TEARDOWN_TXN_TAG}:${oldTxn}`] : [])];
  if (drop.length) await projectsService.detachTags(p.id, drop, { crn: p.crn }).catch(problem('Could not clear the last teardown round'));
}

/** The timer's value as its tag has it: the marker belongs to this timer, not to one before an extension. */
const expiryValue = (sd) => String(sd.expiresTag || '').slice(EXPIRES_TAG.length + 1) || formatExpiry(new Date(sd.expiresAt));
