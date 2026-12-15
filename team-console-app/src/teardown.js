import { TEARDOWN_FAILED_TAG, TEARDOWN_TXN_TAG, TORN_DOWN_TAG, formatExpiry } from './ephemeral.js';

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
 *   Admin can look first; removing that tag retries on the next pass.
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
    const states = configs.flatMap((c) => [String(c.state || '').toLowerCase(), c.heldState || '']);
    if (states.some((s) => UNDEPLOY_FAILED.has(s))) {
      await markFailed(projectsService, p, stamp, '', log);
      summary.failed += 1;
      continue;
    }
    if (states.some((s) => IN_PROGRESS.has(s))) {
      summary.waiting += 1;
      continue;
    }
    const toUndeploy = configs.filter((c) => !atRest(c));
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
    let failed = false;
    for (const c of toUndeploy) {
      try {
        await projectsService.undeployConfig(p.id, c.id);
        summary.undeployRequested += 1;
        log({ level: 'info', msg: 'Undeploy requested', projectId: p.id, configId: c.id });
      } catch (err) {
        failed = true;
        await markFailed(projectsService, p, stamp, err?.upstream?.transactionId || '', log, err);
        break;
      }
    }
    if (failed) summary.failed += 1;
  }
  log({ level: 'info', msg: 'Self-destruct teardown pass done', ...summary });
  return summary;
}

async function markFailed(projectsService, p, stamp, transactionId, log, err = null) {
  const tags = [`${TEARDOWN_FAILED_TAG}:${stamp}`];
  if (transactionId) tags.push(`${TEARDOWN_TXN_TAG}:${transactionId}`);
  log({
    level: 'error',
    msg: 'Self-destruct teardown failed',
    projectId: p.id,
    ...(err?.upstream ? { upstream: err.upstream } : {}),
    ...(err && !err.upstream ? { error: String(err.message || err).slice(0, 200) } : {})
  });
  await projectsService.attachTags(p.id, tags, { crn: p.crn }).catch((e) => log({ level: 'error', msg: 'Could not tag the failed teardown', projectId: p.id, error: String(e?.message || e).slice(0, 200) }));
}
