// One click deploy: take a new IBM Cloud project configuration from draft to deployed through the public Projects API
// (POST …/configs/{id}/validate, then …/approve, then …/deploy), reading the config's state between steps.
//
// The pipeline is tick based, not one long loop: each tick reads the config once and takes at most one action, and
// records are saved in the store. So it survives a restart or scale to zero: the next tick (a timer, or the next
// GET /api/projects) carries on from what IBM Cloud says. Polls back off from 10 s to 60 s, and reads bypass the shared
// IBM client's cache (but keep its retries, Retry-After handling and per-host limit).
import { logError } from '../errors.js';
import { friendlyFromError, friendlyIbmError } from '../platformLimits.js';
import { attentionText, runError } from './projectEvents.js';

/** The stages a person sees on the project tile. */
export const STAGES = ['validating', 'approving', 'deploying', 'deployed', 'failed'];
export const STAGE_LABELS = {
  validating: 'Validating…',
  approving: 'Approving…',
  deploying: 'Deploying…',
  deployed: 'Deployed',
  failed: 'Deploy failed'
};
export const STAGE_TONES = { validating: 'neutral', approving: 'neutral', deploying: 'neutral', deployed: 'green', failed: 'red' };
export const ACTIVE_STAGES = new Set(['validating', 'approving', 'deploying']);

/** Poll delay after `polls` reads in the same stage: 10 s, 15 s, 20 s … up to 60 s. */
export function pollDelayMs(polls = 0) {
  return Math.min(60_000, 10_000 + 5_000 * Math.max(0, polls));
}
/** A deploy that hasn't finished after this long is reported as stuck rather than polled for ever. */
export const DEPLOY_DEADLINE_MS = 4 * 60 * 60 * 1000;
/** Reads of a deploy's state that may fail in a row (about ten minutes) before Workplane stops and says so. */
export const UNREAD_LIMIT = 10;
export const UNREADABLE_LABEL = "Can't read its state";
/** How long a step that was sent may take to show in the configuration's state before it counts as never started. */
const START_GRACE_MS = 5 * 60 * 1000;
/** A configuration created moments ago can answer 404 until IBM Cloud Projects can read it everywhere. */
const NEW_CONFIG_GRACE_MS = 2 * 60 * 1000;

const lower = (v) => String(v || '').trim().toLowerCase();

/** Why a template that reuses the account's Lite instance may still try to create one: it can't see the existing one. */
export const LITE_HINT = "If it does reuse it, the instance is in a resource group deploys can't reach: the Platform Team can add that group to deploy_allowed_resource_groups.";

/**
 * Why IBM Cloud says a config failed, in a sentence: the configuration's error or its Schematics job's error messages
 * (src/services/projectEvents.js), else what its needs-attention items stand for, else a fallback.
 */
export function failureReason(detail, fallback) {
  const items = Array.isArray(detail?.needs_attention_state) ? detail.needs_attention_state : [];
  const msg = runError(detail) || items.map(attentionText).find((t) => /\s\S+\s/.test(t));
  if (!msg) return `${fallback} IBM Cloud Projects shows the log.`;
  // An IBM Cloud limit (a second Lite instance, a quota, a resource group it can't use): say what to do instead.
  const friendly = friendlyIbmError({ text: msg, service: 'IBM Cloud Projects' });
  if (friendly?.code === 'lite_one_per_account') return `${friendly.message} ${LITE_HINT}`;
  return friendly ? friendly.message : msg.slice(0, 300);
}

/** The Schematics job ID IBM support asks about, from the config's last validate or deploy. */
export function jobIdOf(detail, which) {
  const id = String(detail?.[which]?.job?.id || '').trim();
  return /^[A-Za-z0-9._:-]{1,128}$/.test(id) ? id : '';
}

const pastDeadline = (record, nowMs) => !(nowMs - Date.parse(record.startedAt || '') <= DEPLOY_DEADLINE_MS);
const DEADLINE_REASON = `IBM Cloud hasn't finished after ${DEPLOY_DEADLINE_MS / 3_600_000} hours. Ask an Admin to check the configuration in IBM Cloud Projects.`;

/** A deploy Workplane stops following because IBM Cloud doesn't let it see how it's going. That's not a failed deploy. */
function unreadableReason(err) {
  const status = err?.upstream?.status || 0;
  const why = REFUSED.has(status) ? "IBM Cloud doesn't let Workplane read this project (an Admin checks that Workplane's trusted profile still has the Editor role on IBM Cloud Projects in its resource group)" : "IBM Cloud didn't answer several times in a row";
  return `Workplane can't tell how this deploy is going: ${why}. It may still be running, or wait for its next step, in IBM Cloud Projects. Choose Deploy again when Workplane can read it.`;
}

/**
 * The state machine: given the record and the config as IBM Cloud Projects returns it, what to do next.
 * Returns { action: 'validate'|'approve'|'deploy'|'wait'|'done'|'fail', stage, reason?, jobId? }.
 * States follow the Projects API: draft, validating, validating_failed, validated, approved, deploying,
 * deploying_failed, deployed, undeploying, undeploying_failed, superseded, deleting, deleting_failed, deleted,
 * discarded, and the older applied and apply_failed (state_code awaiting_input and the like).
 *
 * A failure left from an earlier run doesn't end a new one: Deploy again validates first, and until IBM Cloud shows the
 * new run (another job than `priorJobs`) the old result is waited out.
 */
export function decide(record, detail, nowMs = Date.now()) {
  const state = lower(detail?.state);
  const code = lower(detail?.state_code);
  const lastValidated = lower(detail?.last_validated?.result);
  const lastDeployed = lower(detail?.last_deployed?.result);
  if (pastDeadline(record, nowMs)) return { action: 'fail', stage: 'failed', reason: DEADLINE_REASON };
  const sentAgo = (at) => nowMs - Date.parse(at || 0);
  const stale = (which, sentAt) => {
    const prior = record.priorJobs?.[which];
    return Boolean(prior) && jobIdOf(detail, which) === prior && sentAgo(sentAt) <= START_GRACE_MS;
  };
  const validationFailed = () => {
    if (!record.validateSentAt) return { action: 'validate', stage: 'validating' };
    if (stale('last_validated', record.validateSentAt)) return { action: 'wait', stage: 'validating' };
    return { action: 'fail', stage: 'failed', reason: failureReason(detail, 'Validation failed.'), jobId: jobIdOf(detail, 'last_validated') };
  };
  switch (state) {
    case 'draft':
      if (code === 'awaiting_input') return { action: 'fail', stage: 'failed', reason: 'This template needs inputs before it can deploy. Start it again with Configure & launch and fill them in, or ask an Admin to finish them in IBM Cloud Projects.' };
      if (code === 'awaiting_prerequisite' || code === 'awaiting_member_deployment' || code === 'awaiting_stack_setup') {
        return { action: 'fail', stage: 'failed', reason: 'This configuration is waiting on another one in the project. Ask an Admin to finish it in IBM Cloud Projects.' };
      }
      if (!record.validateSentAt || lastValidated === 'failed') return validationFailed();
      if (sentAgo(record.validateSentAt) > START_GRACE_MS) return { action: 'fail', stage: 'failed', reason: "Validation didn't start. Choose Deploy again in Workplane." };
      return { action: 'wait', stage: 'validating' };
    case 'validating':
      return { action: 'wait', stage: 'validating' };
    case 'validating_failed':
      return validationFailed();
    case 'validated':
      if (lastValidated === 'failed') return validationFailed();
      if (record.approveSentAt && sentAgo(record.approveSentAt) > START_GRACE_MS) return { action: 'fail', stage: 'failed', reason: "IBM Cloud Projects didn't record the approval. Choose Deploy again in Workplane." };
      if (record.approveSentAt) return { action: 'wait', stage: 'approving' };
      return { action: 'approve', stage: 'approving' };
    case 'approved':
      if (record.deploySentAt && sentAgo(record.deploySentAt) > START_GRACE_MS) return { action: 'fail', stage: 'failed', reason: "The deploy didn't start. Choose Deploy again in Workplane." };
      if (record.deploySentAt) return { action: 'wait', stage: 'deploying' };
      return { action: 'deploy', stage: 'deploying' };
    case 'deploying':
      return { action: 'wait', stage: 'deploying' };
    case 'deployed':
    case 'applied':
      if (lastDeployed === 'failed') return { action: 'fail', stage: 'failed', reason: failureReason(detail, 'Deploy failed.'), jobId: jobIdOf(detail, 'last_deployed') };
      return { action: 'done', stage: 'deployed' };
    case 'deploying_failed':
    case 'deploy_failed':
    case 'apply_failed':
      // Left from an earlier run: validate again, as after any change.
      if (!record.validateSentAt) return { action: 'validate', stage: 'validating' };
      if (!record.deploySentAt && sentAgo(record.validateSentAt) <= START_GRACE_MS) return { action: 'wait', stage: 'validating' };
      if (record.deploySentAt && stale('last_deployed', record.deploySentAt)) return { action: 'wait', stage: 'deploying' };
      return { action: 'fail', stage: 'failed', reason: failureReason(detail, 'Deploy failed.'), jobId: jobIdOf(detail, 'last_deployed') };
    case 'undeploying_failed':
      return { action: 'fail', stage: 'failed', reason: "The last undeploy didn't finish, so this can't deploy yet. Ask an Admin to check it in IBM Cloud Projects.", jobId: jobIdOf(detail, 'last_undeployed') };
    case 'undeploying':
      return { action: 'fail', stage: 'failed', reason: 'The configuration is being undeployed, so one click deploy stopped. Choose Deploy again when that finishes.' };
    case 'superseded':
    case 'discarded':
    case 'deleting':
    case 'deleting_failed':
    case 'deleted':
      return { action: 'fail', stage: 'failed', reason: `The configuration was changed in IBM Cloud Projects (${state}), so one click deploy stopped.` };
    default:
      // A state we don't know yet: keep watching the stage we were in until the deadline.
      return { action: 'wait', stage: record.stage || 'validating' };
  }
}

/** The Activity line for a stage change ("Maya K. …" comes first, from the actor). */
export function deployStageActivity(record) {
  const name = record.projectName || record.projectId;
  const ids = [record.transactionId ? `transaction ID ${record.transactionId}` : '', record.jobId ? `job ID ${record.jobId}` : ''].filter(Boolean).join(', ');
  switch (record.stage) {
    case 'validating':
      return `started validating ${name} (one click deploy)`;
    case 'approving':
      return `one click deploy: ${name} passed validation and is being approved`;
    case 'deploying':
      return `one click deploy: started deploying ${name}`;
    case 'deployed':
      return `one click deploy: ${name} is deployed`;
    case 'failed':
      if (record.unreadable) return `one click deploy: ${name} is no longer followed, because its state couldn't be read${ids ? ` (${ids})` : ''}`;
      return `one click deploy of ${name} failed: ${record.reason || 'IBM Cloud Projects reported a failure.'}${ids ? ` (${ids})` : ''}`;
    default:
      return `one click deploy: ${name} is ${record.stage}`;
  }
}

const STALE_READS = 3;
/** A finish seen within this long of the read before it is close enough to time a run by. */
const SEEN_FINISH_MS = 2 * 60 * 1000;

/**
 * How long a successful run took, start to deployed, or 0 when that isn't known: if nobody was around (Workplane
 * scaled to zero), the finish was noticed later than it happened and says nothing about the template.
 */
export function runMs(record) {
  if (record?.stage !== 'deployed' || !record.lastReadAt) return 0;
  const end = Date.parse(record.updatedAt);
  return end - Date.parse(record.lastReadAt) <= SEEN_FINISH_MS ? Math.max(0, end - Date.parse(record.startedAt)) : 0;
}

/** How long this template version took here before: the median of its timed, successful runs, or null. */
export function teamEstimate(records, locator) {
  const runs = Object.values(records || {}).filter((r) => locator && r?.locator === locator).map(runMs).filter((ms) => ms > 0).sort((a, b) => a - b);
  if (!runs.length) return null;
  const mid = runs.length >> 1;
  return { ms: Math.round(runs.length % 2 ? runs[mid] : (runs[mid - 1] + runs[mid]) / 2), source: 'team', runs: runs.length };
}

/** What the API and the tile get: the stage, plain words and the IDs support asks for. Never the actor's email. */
export function publicDeployment(record, { now = Date.now(), viewer = '' } = {}) {
  if (!record) return null;
  const since = (iso) => Math.max(0, now - Date.parse(iso || record.startedAt || now));
  const active = ACTIVE_STAGES.has(record.stage);
  return {
    stage: record.stage,
    label: record.unreadable ? UNREADABLE_LABEL : STAGE_LABELS[record.stage] || record.stage,
    ...(record.unreadable ? { unreadable: true } : {}),
    active: ACTIVE_STAGES.has(record.stage),
    ...(record.reason ? { reason: record.reason } : {}),
    ...(record.failedStage ? { failedStage: record.failedStage } : {}),
    ...(record.transactionId ? { transactionId: record.transactionId } : {}),
    ...(record.jobId ? { jobId: record.jobId } : {}),
    consoleUrl: record.consoleUrl,
    startedAt: record.startedAt,
    updatedAt: record.updatedAt,
    // Durations by this server's clock, so every screen shows the same whatever its own clock says.
    ...(active ? { elapsedMs: since(record.startedAt), stageElapsedMs: since(record.stageAt?.[record.stage]) } : {}),
    ...(active && record.estimate ? { estimate: record.estimate } : {}),
    // Several reads in a row failed: the stage is the last one known, not necessarily the one it's in.
    ...(active && (record.unread || 0) >= STALE_READS ? { stale: true } : {}),
    ...(record.stage === 'deployed' ? { finishedMs: since(record.updatedAt), ...(runMs(record) ? { tookMs: runMs(record) } : {}) } : {}),
    ...(viewer && String(record.actor?.email || '').toLowerCase() === String(viewer).toLowerCase() ? { mine: true } : {})
  };
}

const REFUSED = new Set([401, 403]);
const LIST_LAG_MS = 5 * 60 * 1000;
/** IBM Cloud refused Workplane itself (its own trusted profile), before the deploy profile came into it. */
export const ACCESS_HINT = "IBM Cloud didn't allow Workplane to do this. It needs the Editor role on IBM Cloud Projects in its resource group: an Admin checks that Workplane's trusted profile still has it in IBM Cloud IAM, then choose Deploy again.";
// Only evidence that someone moved the configuration on clears a failure; needs_attention can be a never-validated draft.
const UNDEPLOY_SIDE = ['undeploying', 'undeploying_failed', 'undeploy_failed', 'undeployed'];
const LIVE_MOVED_ON = new Set(['deployed', 'validating', 'deploying', ...UNDEPLOY_SIDE]);

/** Words for a failure caused by a configuration without Workplane's deploy profile (no deploy authorization set). */
export const AUTH_HINT = 'One click deploy needs Workplane\'s deploy profile on this configuration: an Admin sets Workplane\'s deploy profile on this configuration in IBM Cloud Projects (its authentication), then you choose Deploy again in Workplane. If Workplane has no deploy profile, an Admin turns on One Click Deploy Profile in Workplane\'s own IBM Cloud project configuration and deploys it.';
/** Words for an access failure when Workplane's deploy trusted profile was set (it reaches the allowed resource groups only). */
export const PROFILE_HINT = 'Workplane\'s deploy profile can create and manage resources only in the resource groups your Admins allow. Templates that create resource groups, account-level IAM policies or context-based restriction rules need more: an Admin widens Workplane\'s Deploys access group in IBM Cloud IAM, or deploys the template in IBM Cloud Projects with their own access.';
/** Words for a project Workplane couldn't add to its deploy profile's trust (IBM Cloud Projects can't use the profile). */
export const TRUST_HINT = 'Workplane couldn\'t add this project to its deploy profile\'s trust, so IBM Cloud Projects can\'t use the profile. Choose Deploy again in Workplane to retry, or an Admin adds the project to the deploy trusted profile\'s trust in IBM Cloud IAM.';
/** Words for an account where IBM Cloud Projects may not use Schematics yet (IBM's one-time service authorizations). */
export const SERVICES_HINT = 'IBM Cloud Projects isn\'t authorized to use Schematics in this account yet. It\'s a one-time step: an account administrator creates any project in IBM Cloud Projects (which grants it), or adds the authorizations in IBM Cloud IAM, then you choose Deploy again.';
// IBM's documented sign of missing service-to-service authorizations: a Schematics cart order refused with a 403.
const SERVICES_RE = /\bcart\b[^.]{0,80}\b403\b|\b403\b[^.]{0,80}\bcart\b/i;
/** Words for a template version IBM Cloud Projects couldn't read with the deploy profile's Viewer access to the team catalog. */
export const CATALOG_HINT = "The template's version may not be ready for everyone with access to the team catalog. Ask an Admin to open it in Catalog Management and choose Ready to share (that doesn't share it outside the account), then choose Deploy again.";
const CATALOG_RE = /\b(catalog|offering|locator)\b/i;
const MISSING_RE = /(method|authori[sz]ation|authentication)[^.]*\b(not set|missing|required)|no (deploy )?(authori[sz]ation|authentication)/i;
const AUTH_RE = /authori[sz]ation|authori[sz]ed|authenticat|trusted[ _-]?profile|api[ _-]?key|permission|forbidden/i;

/**
 * A failure reason, with a hint when IBM Cloud's words point at authorization: how to set one (no deploy profile)
 * or how to widen the deploy profile's access (`authorized`: Workplane set its deploy profile on the configuration).
 */
export function withAuthHint(reason, authorized = false, trustIssue = '') {
  const text = String(reason || '');
  if (SERVICES_RE.test(text)) return text.includes(SERVICES_HINT) ? text : `${text} ${SERVICES_HINT}`;
  // The project never made it onto the profile's trust: that, not the profile's access, is what to fix.
  if (authorized && trustIssue) return text.includes(TRUST_HINT) ? text : `${text} ${TRUST_HINT}`;
  if (authorized && AUTH_RE.test(text) && CATALOG_RE.test(text)) return text.includes(CATALOG_HINT) ? text : `${text} ${CATALOG_HINT}`;
  // IBM saying no method is set means none reached the configuration, whatever Workplane sent.
  const hint = authorized && !MISSING_RE.test(text) ? PROFILE_HINT : AUTH_HINT;
  return AUTH_RE.test(text) && !text.includes(hint) ? `${text} ${hint}` : text;
}

/** A project with its one click deploy overlaid: while one runs, or after it failed, the tile shows that. */
export function withDeployment(project, record, opts = {}) {
  if (!record) return project;
  // A failed deploy someone has since fixed in IBM Cloud Projects: IBM's live state wins once it has moved on.
  if (record.stage === 'failed' && LIVE_MOVED_ON.has(String(project?.status || '').toLowerCase())) return project;
  // Undeploying or undeployed since: the deploy that went before says nothing about the project now.
  if (record.stage === 'deployed' && UNDEPLOY_SIDE.includes(String(project?.status || '').toLowerCase())) return project;
  const deployment = publicDeployment(record, opts);
  // Once deployed, IBM Cloud's own state speaks for the project again.
  if (record.stage === 'deployed') {
    // …except for a few minutes while the project list still carries a step from before it finished. A failure is never
    // one of those: it may be a new run that failed since.
    const behind = deployment.finishedMs < LIST_LAG_MS && ['draft', 'validating', 'validated', 'approved', 'deploying'].includes(String(project?.status || '').toLowerCase());
    return { ...project, deployment, ...(behind ? { status: 'deployed', statusLabel: 'Deployed', statusTone: 'green', needsAttentionState: [] } : {}) };
  }
  return { ...project, deployment, status: record.unreadable ? 'deploy_unknown' : record.stage === 'failed' ? 'deploy_failed' : record.stage, statusLabel: deployment.label, statusTone: record.unreadable ? 'yellow' : STAGE_TONES[record.stage], ...(record.unreadable ? { needsAttentionState: [{ event_id: 'deploy-unread', message: record.reason }] } : {}) };
}

/**
 * The runner. `projects` is the Projects service (getConfigDetail, validateConfig, approveConfig, deployConfig);
 * `store` keeps records (getDeployments/updateDeployments); `onStage(record, previousStage)` records Activity.
 */
export function createDeployPipeline({ projects, store, onStage = async () => {}, now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout, delayMs = pollDelayMs }) {
  const timers = new Map();
  const running = new Set();
  const memory = new Map();

  async function all() {
    if (typeof store?.getDeployments !== 'function') return Object.fromEntries(memory);
    return store.getDeployments().catch(() => Object.fromEntries(memory));
  }
  async function save(record) {
    memory.set(record.projectId, record);
    if (typeof store?.updateDeployments === 'function') {
      await store.updateDeployments((cur) => ({ ...cur, [record.projectId]: record })).catch((err) => logError('One click deploy state', err));
    }
  }

  function schedule(projectId, waitMs) {
    clearTimer(timers.get(projectId));
    const t = setTimer(() => {
      timers.delete(projectId);
      tick(projectId).catch((err) => logError(`One click deploy ${projectId}`, err));
    }, waitMs);
    if (typeof t?.unref === 'function') t.unref();
    timers.set(projectId, t);
  }

  /** Begin: called right after the project and its config are created. */
  async function start({ projectId, configId, projectName, consoleUrl, actor, authorized = true, trustIssue = '', isNew = false, locator = '', estimate = null }) {
    const at = new Date(now()).toISOString();
    const record = { projectId, configId, projectName, consoleUrl, actor, authorized, ...(trustIssue ? { trustIssue: String(trustIssue).slice(0, 240) } : {}), stage: 'validating', startedAt: at, ...(isNew ? { createdAt: at } : {}), updatedAt: at, nextAt: at, polls: 0, stageAt: { validating: at }, ...(locator ? { locator } : {}) };
    // This version's own history here beats the publisher's figure.
    const known = teamEstimate(await all(), locator) || (estimate?.ms > 0 ? estimate : null);
    if (known) record.estimate = known;
    await save(record);
    await tick(projectId, record);
    return (await get(projectId)) || record;
  }

  async function get(projectId) {
    return memory.get(projectId) || (await all())[projectId] || null;
  }

  async function finish(record, patch, previous) {
    const at = new Date(now()).toISOString();
    const next = { ...record, ...patch, updatedAt: at };
    if (next.stage !== previous) next.stageAt = { ...record.stageAt, [next.stage]: at };
    if (next.stage === 'failed' && previous !== 'failed') {
      next.failedStage = previous;
    }
    if (next.stage === 'failed' && previous !== 'failed' && !next.unreadable && !next.reason.includes(ACCESS_HINT)) {
      // No deploy authorization was set on the new configuration: a validation failure most likely comes from that.
      next.reason = SERVICES_RE.test(String(next.reason || '')) ? withAuthHint(next.reason) : record.authorized === false && previous === 'validating' && !String(next.reason || '').includes(AUTH_HINT)
        ? `${next.reason} ${AUTH_HINT}`
        : record.trustIssue && previous === 'validating' && !String(next.reason || '').includes(TRUST_HINT)
          ? `${next.reason} ${TRUST_HINT}`
          : withAuthHint(next.reason, record.authorized !== false, record.trustIssue || '');
    }
    await save(next);
    if (next.stage !== previous) await Promise.resolve(onStage(next, previous)).catch((err) => logError('One click deploy activity', err));
    return next;
  }

  /** One step: read the config, take at most one action, schedule the next tick. */
  async function tick(projectId, given = null) {
    if (running.has(projectId)) return null;
    running.add(projectId);
    try {
      const record = given || (await get(projectId));
      if (!record || !ACTIVE_STAGES.has(record.stage)) return record;
      const previous = record.stage;
      let detail;
      // Before reading, so reads that fail can't keep a deploy going past it.
      if (pastDeadline(record, now())) return finish(record, record.unread ? { stage: 'failed', unreadable: true, reason: unreadableReason() } : { stage: 'failed', reason: DEADLINE_REASON }, previous);
      try {
        detail = await projects.getConfigDetail(record.projectId, record.configId);
      } catch (err) {
        // Reading failed (after the shared client's retries): try again later, unless it's gone for good.
        const isNew = now() - Date.parse(record.createdAt || 0) < NEW_CONFIG_GRACE_MS;
        if (!isNew && (err?.statusCode === 404 || err?.upstream?.status === 404)) {
          return finish(record, { stage: 'failed', reason: 'The configuration is no longer in IBM Cloud Projects.', transactionId: err?.upstream?.transactionId || '' }, previous);
        }
        const unread = (record.unread || 0) + 1;
        if (unread >= UNREAD_LIMIT) return finish(record, { stage: 'failed', unreadable: true, unread, reason: unreadableReason(err), transactionId: err?.upstream?.transactionId || '' }, previous);
        const polls = (record.polls || 0) + 1;
        const saved = await finish(record, { polls, unread, nextAt: new Date(now() + delayMs(polls)).toISOString() }, previous);
        schedule(projectId, delayMs(polls));
        return saved;
      }
      const step = decide(record, detail, now());
      const txn = detail?.__transactionId || '';
      if (step.action === 'done') return finish(record, { stage: 'deployed', reason: '' }, previous);
      if (step.action === 'fail') return finish(record, { stage: 'failed', reason: step.reason, jobId: step.jobId || '', transactionId: txn }, previous);
      const patch = { stage: step.stage, unread: 0, lastReadAt: new Date(now()).toISOString() };
      try {
        const at = new Date(now()).toISOString();
        if (step.action === 'validate') {
          await projects.validateConfig(record.projectId, record.configId);
          patch.validateSentAt = at;
          patch.priorJobs = { last_validated: jobIdOf(detail, 'last_validated'), last_deployed: jobIdOf(detail, 'last_deployed') };
        } else if (step.action === 'approve') {
          await projects.approveConfig(record.projectId, record.configId, `Approved by one click deploy for ${record.projectName}`);
          patch.approveSentAt = at;
        } else if (step.action === 'deploy') {
          await projects.deployConfig(record.projectId, record.configId);
          patch.deploySentAt = at;
        }
      } catch (err) {
        const what = step.action === 'validate' ? 'start validation' : step.action === 'approve' ? 'approve the configuration' : 'start the deploy';
        const friendly = friendlyFromError(err, { action: what });
        const said = friendly ? ` ${friendly.message}` : err?.ibmMessage ? ` IBM Cloud said: ${err.ibmMessage}${/[.!?]$/.test(err.ibmMessage) ? '' : '.'}` : '';
        return finish(record, { stage: 'failed', reason: `IBM Cloud Projects couldn't ${what}. ${REFUSED.has(err?.upstream?.status) ? ACCESS_HINT : said.trim() || 'Try Deploy again in a minute.'}`, transactionId: err?.upstream?.transactionId || '' }, previous);
      }
      // A stage change (or an action just sent) resets the backoff; waiting in the same stage slows it down.
      const polls = step.action === 'wait' && step.stage === previous ? (record.polls || 0) + 1 : 0;
      patch.polls = polls;
      patch.nextAt = new Date(now() + delayMs(polls)).toISOString();
      const saved = await finish(record, patch, previous);
      schedule(projectId, delayMs(polls));
      return saved;
    } finally {
      running.delete(projectId);
    }
  }

  /**
   * Carry on any deploy that's due and has no timer in this process (after a restart or scale to zero). Called by
   * GET /api/projects; cheap when nothing is running.
   */
  async function resumeDue() {
    const records = Object.values(await all()).filter((r) => r && ACTIVE_STAGES.has(r.stage));
    for (const r of records) {
      if (timers.has(r.projectId) || running.has(r.projectId)) continue;
      const wait = Math.max(0, Date.parse(r.nextAt || 0) - now());
      schedule(r.projectId, wait);
    }
  }

  /** Every record, for overlaying on the project list. */
  async function records() {
    return all();
  }

  function stop() {
    for (const t of timers.values()) clearTimer(t);
    timers.clear();
  }

  return { start, tick, get, records, resumeDue, stop };
}
