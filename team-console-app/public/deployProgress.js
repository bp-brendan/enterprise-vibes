// What's running and how long it takes: one set of facts for the project tile, the details panel, Start a project and
// Status pulse. Times come from the server's records (`deployment.elapsedMs`, `stageElapsedMs`, `estimate`), so a
// reload or another person's screen shows the same; `sinceMs` is how long ago this page got them. Pure: no DOM.

const MIN = 60_000;
const HOUR = 60 * MIN;

/** "under a minute", "about 6 min", "about 25 min", "about an hour", "about 1.5 hours". */
export function aboutTime(ms) {
  if (!(ms >= MIN)) return 'under a minute';
  if (ms < 9.5 * MIN) return `about ${Math.round(ms / MIN)} min`;
  if (ms < 47.5 * MIN) return `about ${Math.round(ms / (5 * MIN)) * 5} min`;
  if (ms < 1.25 * HOUR) return 'about an hour';
  return `about ${Math.round((ms / HOUR) * 2) / 2} hours`;
}

const sentence = (t) => t[0].toUpperCase() + t.slice(1);

/** Time already spent, rounded down: "under a minute", "4 min", "1 h 20 min". */
export function spentTime(ms) {
  const mins = Math.floor(Math.max(0, ms) / MIN);
  if (!mins) return 'under a minute';
  return mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} h${mins % 60 ? ` ${mins % 60} min` : ''}`;
}

/**
 * How long a template takes, before anyone deploys it. `team`: how long this version really took here, validation
 * included. `publisher`: the catalog's est_deploy_time, which IBM's Terraform provider describes as the time validation
 * takes, i.e. the publisher's own test deploy; Workplane's validation step comes on top. '' when nothing is known.
 */
export function estimateText(estimate) {
  if (!(estimate?.ms > 0)) return '';
  const about = sentence(aboutTime(estimate.ms));
  if (estimate.source === 'team') return estimate.runs > 1 ? `${about}, going by your team's last ${estimate.runs} deploys` : `${about}, the time it took your team before`;
  return `${about} to deploy, going by the publisher's test. Validation comes first.`;
}

/** What the catalog's record proves about the exact version that deploys; '' when there's no record to go by. */
export function validatedText(validated) {
  return { account: 'Validated in your account', publisher: 'Validated by the publisher', no: 'Not validated yet' }[validated] || '';
}

/**
 * A running deploy's clock: `{ spent, left, over, text }`. A publisher's figure covers the deploy step only, so before
 * that step there's no total to count down from. Past the estimate it says so, and never counts below zero.
 */
export function deployTiming(deployment, sinceMs = 0, { offline = false } = {}) {
  const d = deployment;
  if (!d?.active || !Number.isFinite(d.elapsedMs)) return null;
  const spentMs = d.elapsedMs + Math.max(0, sinceMs);
  const spent = `${spentTime(spentMs)} so far`;
  // The page lost its connection: nothing here moves until the server answers again, so no time is counted down.
  if (offline) return { spent, left: '', over: false, offline: true, text: 'Waiting for updates' };
  if (d.stale) return { spent, left: '', over: false, text: sentence(`${spent} · waiting for IBM Cloud to answer`) };
  const est = d.estimate;
  let left = '';
  let over = false;
  if (est?.ms > 0) {
    const counted = est.source === 'team' ? spentMs : d.stage === 'deploying' ? (d.stageElapsedMs || 0) + Math.max(0, sinceMs) : null;
    if (counted === null) left = `then ${aboutTime(est.ms)} to deploy`;
    else if (counted >= est.ms) {
      over = true;
      left = 'taking longer than usual';
    } else left = `${aboutTime(est.ms - counted)} left`;
  }
  return { spent, left, over, text: sentence([spent, left].filter(Boolean).join(' · ')) };
}

const STAGE_WORK = {
  validating: ['Validating…', 'is validating'],
  approving: ['Approving…', 'is being approved'],
  deploying: ['Deploying…', 'is deploying']
};

/**
 * The work under way on a project, or null: creating it, a deploy Workplane runs, or what IBM Cloud says it's doing
 * (validating, deploying, undeploying). `{ kind, label, verb }`. Everything that shows motion asks this, so motion
 * always means "working".
 */
export function workState(proj) {
  if (!proj) return null;
  if (proj.pending) return { kind: 'create', label: 'Creating…', verb: 'is being created' };
  const d = proj.deployment;
  if (d?.active && STAGE_WORK[d.stage]) return { kind: 'deploy', label: STAGE_WORK[d.stage][0], verb: STAGE_WORK[d.stage][1] };
  if (d?.stage === 'failed' && proj.status === 'deploy_failed') return null;
  const s = String(proj.status || '').toLowerCase();
  if (s === 'undeploying') {
    const timer = proj.selfDestruct?.expiresAt && new Date(proj.selfDestruct.expiresAt).getTime() <= Date.now();
    return { kind: 'undeploy', label: 'Undeploying…', verb: timer ? 'is self-destructing' : 'is undeploying' };
  }
  return STAGE_WORK[s] ? { kind: 'deploy', label: STAGE_WORK[s][0], verb: STAGE_WORK[s][1] } : null;
}

/** How long "Deployed" stays in Status pulse for the person who started it. */
export const DONE_SHOWN_MS = 5 * MIN;

/**
 * Status pulse's quiet rows: what's in progress (for everyone who sees the project; template imports for Admins only),
 * and what this person's own deploys just finished. They sit below everything that needs attention and never count
 * toward it. `sinceOf(project)` is how long ago the page got a project's facts.
 */
export function pulseWork(projects = [], { imports = [], admin = false, sinceOf = () => 0, offline = false } = {}) {
  const running = [];
  const done = [];
  for (const p of projects || []) {
    const work = workState(p);
    if (work) {
      const t = deployTiming(p.deployment, sinceOf(p), { offline });
      running.push({ id: p.id, kind: work.kind, pending: Boolean(p.pending), stale: Boolean(p.deployment?.active && p.deployment.stale), text: `${p.name} ${work.verb}${t?.left && !t.over ? `, ${t.left}` : ''}${t?.over ? ', taking longer than usual' : ''}${offline ? ', waiting for updates' : ''}` });
    } else if (p.deployment?.stage === 'deployed' && p.deployment.mine && (p.deployment.finishedMs ?? Infinity) + sinceOf(p) < DONE_SHOWN_MS) {
      done.push({ id: p.id, text: `${p.name} is deployed`, leavesInMs: DONE_SHOWN_MS - p.deployment.finishedMs - sinceOf(p) });
    }
  }
  if (admin) for (const i of imports) running.push({ id: i.id, kind: 'import', text: `${i.label} is being added to the team catalog` });
  const kinds = new Set(running.map((r) => r.kind));
  const noun = kinds.size === 1 ? { create: 'projects being created', deploy: 'deploys in progress', undeploy: 'undeploys in progress', import: 'templates being added' }[[...kinds][0]] : 'things in progress';
  return { running, done, summary: running.length > 1 ? `${running.length} ${noun}` : running[0]?.text || '' };
}

/* ---------- The page's project list while projects are being created ---------- */

/** How long a project this page just created is kept when the list doesn't have it yet (the list can lag a little). */
export const NEW_PROJECT_SHOWN_MS = 2 * MIN;

/**
 * A fresh project list without losing what this page knows better: projects still being created ("Creating…") and ones
 * created moments ago that the list doesn't have yet (`addedAt`, by this page's clock). A project the list already has
 * while its placeholder is still here waits for the create to answer, so it never shows twice.
 */
export function mergeProjects(fresh, current, now) {
  const ids = new Set(fresh.map((p) => p.id));
  const known = new Set((current || []).map((p) => p.id));
  const kept = (current || []).filter((p) => !ids.has(p.id) && (p.pending || (Number.isFinite(p.addedAt) && now - p.addedAt < NEW_PROJECT_SHOWN_MS)));
  const creating = new Set(kept.filter((p) => p.pending).map((p) => p.name));
  return [...kept, ...fresh.filter((p) => known.has(p.id) || !creating.has(p.name))];
}

/** The created project in its placeholder's place, or first when a refresh took the placeholder away; never twice. */
export function settleProject(list, pendingId, project, now) {
  const added = { ...project, addedAt: now, receivedAt: now };
  const rest = (list || []).filter((p) => p.id !== project.id);
  return rest.some((p) => p.id === pendingId) ? rest.map((p) => (p.id === pendingId ? added : p)) : [added, ...rest];
}
