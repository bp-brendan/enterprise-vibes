// Project tile helpers, pure so they can be tested without a DOM.
import { aboutTime, workState } from './deployProgress.js';
import { projectNotices, tileStatus } from './projectNotices.js';

/**
 * A project's notices as the Status pulse served them (the server builds both from public/projectNotices.js, with the
 * matched IBM Cloud incidents), or, before the pulse has loaded, the same model built here from the project itself.
 */
export function noticesFor(proj, status = null) {
  const served = status?.projectNotices?.[proj?.id];
  if (!Array.isArray(served)) return projectNotices(proj);
  // Served before this run started: the last run's failure is history, as in projectNotices.
  return workState(proj) ? served.filter((n) => n.kind !== 'failed') : served;
}

/**
 * The tile's status pill, or null for a healthy project (Deployed, nothing in its notices): the tile stays quiet and
 * a visually hidden "Deployed, healthy" reads the status out. Same notices, wording and severity as the Status pulse,
 * the details panel and the diagram.
 */
export function tilePill(proj, status = null) {
  if (!proj) return null;
  if (proj.pending) return { tone: 'neutral', label: proj.statusLabel || 'Creating…', title: `Status: ${proj.statusLabel || 'Creating…'}`, count: 0, ids: [], working: true };
  return tileStatus(proj, noticesFor(proj, status));
}

/** Whether a project's tile shows its status pill. */
export function showsStatusPill(proj, status = null) {
  return tilePill(proj, status) !== null;
}

/** An owner in one line: "Started by Maya K." / "Created by Priya R." / "Owner: Alex B.", or '' with no owner. */
export function ownerLine(owner) {
  if (!owner?.name) return '';
  return owner.verb === 'Owner' || owner.source === 'assigned' ? `Owner: ${owner.name}` : `${owner.verb || 'Started by'} ${owner.name}`;
}

/* ---------- One click deploy progress (the server's `deployment`, src/services/deployPipeline.js) ---------- */

/** Whether a project has a one click deploy still running (the page keeps refreshing while one does). */
export function deployActive(proj) {
  return Boolean(proj?.deployment?.active);
}

/** The deploy steps in order, for the progress line: each is done, current, failed or todo. */
export function deploySteps(proj) {
  const d = proj?.deployment;
  if (!d) return [];
  const order = ['validating', 'approving', 'deploying', 'deployed'];
  const names = { validating: 'Validate', approving: 'Approve', deploying: 'Deploy', deployed: 'Done' };
  const at = order.indexOf(d.stage);
  const failedAt = d.stage === 'failed' ? Math.max(0, order.indexOf(d.failedStage || 'validating')) : -1;
  return order.map((k, i) => {
    let state = 'todo';
    if (d.unreadable) state = i < failedAt ? 'done' : i === failedAt ? 'current' : 'todo';
    else if (d.stage === 'failed') state = i < failedAt ? 'done' : i === failedAt ? 'failed' : 'todo';
    else if (d.stage === 'deployed') state = 'done';
    else if (i < at) state = 'done';
    else if (i === at) state = 'current';
    return { key: k, label: names[k], state };
  });
}

/**
 * Plain words for a one click deploy, for the status popover, the details panel and toasts. Never says "deployed"
 * before IBM Cloud does. Returns null when the project has no one click deploy.
 */
export function deployCopy(proj) {
  const d = proj?.deployment;
  if (!d) return null;
  const name = proj.name || 'The project';
  const ids = [d.transactionId ? `Transaction ID ${d.transactionId}` : '', d.jobId ? `Job ID ${d.jobId}` : ''].filter(Boolean).join(' · ');
  switch (d.stage) {
    case 'validating':
      return { title: 'Validating…', summary: `IBM Cloud Projects is validating ${name}. Deploy starts when validation passes.`, tone: 'neutral', toast: `Started validation for ${name}. Its tile shows progress.` };
    case 'approving':
      return { title: 'Approving…', summary: `${name} passed validation and is being approved so it can deploy.`, tone: 'neutral', toast: `${name} passed validation.` };
    case 'deploying':
      return { title: 'Deploying…', summary: `IBM Cloud Projects is deploying ${name}.`, tone: 'neutral', toast: `Deploying ${name}.` };
    case 'deployed':
      return { title: 'Deployed', summary: `${name} is deployed.${d.tookMs ? ` It took ${aboutTime(d.tookMs)}.` : ''}`, tone: 'green', toast: `${name} is deployed.` };
    case 'failed':
      if (d.unreadable) return { title: "Can't read its state", short: `Workplane can't tell how ${name}'s deploy is going. Open the project to see why.`, summary: d.reason, ids: [d.transactionId ? `Transaction ID: ${d.transactionId}` : ''].filter(Boolean).join(' · '), tone: 'red', toast: `Workplane can't tell how ${name}'s deploy is going.` };
      // `short`: for a toast, which points at the panel for the reason.
      return { title: 'Deploy failed', short: `${name} didn't deploy. Open the project to see why and try again.`, summary: `${d.reason || 'IBM Cloud Projects reported a failure.'}`, ids, tone: 'red', toast: `${name} didn't deploy: ${d.reason || 'IBM Cloud Projects reported a failure.'}` };
    default:
      return { title: d.label || d.stage, summary: '', tone: 'neutral', toast: '' };
  }
}

/**
 * How the person who started a project signs in to it the first time, when the template makes a one-time sign-in link
 * (an output such as studio_launch_url). Only for the project's owner and Admins (`canDeploy`), and never the link: its
 * value stays hidden in Workplane. '' when there's nothing to say.
 */
export function firstVisitNote(proj) {
  if (proj?.canDeploy !== true) return '';
  // Only once it's up: after a failed deploy, or while one runs, there's nothing to sign in to yet.
  if ((proj.deployment && proj.deployment.stage !== 'deployed') || /fail|deploying|validating/i.test(String(proj.status || ''))) return '';
  const outputs = proj.outputs || [];
  const link = outputs.find((o) => /launch_?url$/i.test(String(o?.key || '')));
  if (!link) return '';
  const valueOf = (key) => String(outputs.find((o) => o?.key === key && !o.sensitive)?.value || '');
  // Enterprise Vibes Clubhouse signing in with App ID, its owner set: the owner signs in as themselves and doesn't need
  // the link. With passkeys (the signin_method output says so) the link is where the owner's passkey is made.
  if (proj.ownerSet && link.key === 'studio_launch_url' && valueOf('signin_method') !== 'passkey') {
    const how = {
      google: 'sign in at studio_url with Google, using the owner email set when the project was started.',
      password: 'look in the owner’s inbox (and spam) for a link to set a password, then sign in at studio_url with it.',
      both: 'sign in at studio_url with Google, using the owner email set when the project was started, or look in that inbox (and spam) for a link to set a password.'
    };
    return `Next: ${how[proj.ownerSignIn] || how.both} You don't need the one-time link.`;
  }
  // IBM Cloud Projects hides the link and can't show it, so a template can name the console page that does.
  const where = valueOf('launch_link_page')
    ? "open this project's launch_link_page output in IBM Cloud and choose Show next to the value."
    : `the one-time link is this project's ${link.key} output. IBM Cloud Projects hides it; the template's guide says where to find it.`;
  const what = valueOf('signin_method') === 'passkey' ? 'it works once, and whoever uses it creates the owner’s passkey' : 'it works once and signs you in as the owner';
  return `First visit: ${where} Open that link yourself, soon: ${what}. If the app asks for your email, it's setting up your own sign-in for later visits. Don't share the link.`;
}

/** The words after creating a draft (Configure & launch): it isn't deployed, and where to finish. */
export const DRAFT_NEXT_STEP = 'Draft — choose Deploy here: Workplane validates, approves and deploys it.';

/** Links that aren't the app itself: sign-in plumbing, machine endpoints, guides and the next-step repeats of a link. */
const SIDE_LINK = /callback|redirect|acs|saml|sso|guide|docs?_|endpoint|api|mcp|next_step|secondary|console/i;
const isConsoleLink = (href) => /^https:\/\/([a-z0-9-]+\.)*cloud\.ibm\.com(\/|$)/i.test(href);

/**
 * A project's outputs, most useful first, for the few rows a tile or a finished deploy has room for: pinned ones, then
 * the app's own address, other links, IBM Cloud console links, short values, long text. Hidden values never take a row,
 * and an address shows once. `linkOf(output)` gives an output's link, or ''.
 */
export function usefulOutputs(outputs = [], { pinned = [], linkOf = () => '' } = {}) {
  const rank = (o) => {
    const at = pinned.indexOf(o.key);
    if (at >= 0) return at - pinned.length;
    const href = linkOf(o);
    if (href) return isConsoleLink(href) ? 3 : SIDE_LINK.test(o.key) ? 2 : 1;
    return /\n/.test(String(o.value)) || String(o.value).length > 80 ? 5 : 4;
  };
  const seen = new Set();
  return (outputs || [])
    .filter((o) => o && !o.sensitive && String(o.value ?? '').trim())
    .map((o, i) => ({ o, i, r: rank(o) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .filter(({ o }) => {
      const href = linkOf(o);
      const same = href ? href.replace(/\/$/, '') : `${o.key}=${o.value}`;
      return seen.has(same) ? false : seen.add(same);
    })
    .map(({ o }) => o);
}
