import { activityTypes, cleanActivityTypes } from '../public/activityTypes.js';

/*
 * Activity for members (Admins keep the full view). Members see the team's work: projects, deploys, notes, skills,
 * catalog, broadcasts, apps and shortcuts, agent actions and agent connections, with names and emails as the team
 * sees them. Hidden from members: other people's key prefixes (tc_mcp_…), sign-in and session events, Admin-only
 * internals (fleet policy, deployment inputs, allowance requests) and rollback snapshots (Undo stays Admin-only).
 * On top of that, Admins may hide whole types of activity (activity.hiddenTypes, public/activityTypes.js): this only
 * narrows the safe view, and people always see their own actions. Every place a member reads Activity goes through
 * here: the panel, Catch me up and its count, Ask, the workspace docs, and a member's agents over MCP.
 */
export const MEMBER_HIDDEN_ACTIONS = new Set(['sign-out-all', 'sign-in', 'sign-out', 'session-revoke', 'fleet-policy', 'deploy-config', 'allowance-request']);
const PREFIX_RE = /\s*\(?\btc_mcp_[A-Za-z0-9_-]*…?\)?/g;

const same = (a, b) => Boolean(a) && String(a).toLowerCase() === String(b || '').toLowerCase();

/** Whether this person may open Activity: everyone, unless an Admin (or the fleet policy) restricted it to Admins. */
export function canViewActivity(cfg, isAdmin) {
  return Boolean(isAdmin || cfg?.activityAdminsOnly !== true);
}

/** The types of activity Admins hide from members (none by default). */
export function hiddenActivityTypes(cfg) {
  return cleanActivityTypes(cfg?.activityHiddenTypes);
}

/** One audit entry as a member sees it, or null when it's hidden from members. */
export function memberEntry(entry, viewerEmail, hidden = []) {
  if (!entry || MEMBER_HIDDEN_ACTIONS.has(entry.action)) return null;
  const own = same(entry.actorEmail, viewerEmail);
  if (!own && hidden.length && activityTypes(entry).some((t) => hidden.includes(t))) return null;
  const out = { ...entry };
  // Undo and rollback stay with Admins: no snapshot to roll back to.
  delete out.snapshotId;
  delete out.rollback;
  if (!own && typeof out.detail === 'string') out.detail = out.detail.replace(PREFIX_RE, '').replace(/\s{2,}/g, ' ').trim();
  if (!own) delete out.prefix;
  return out;
}

/** An MCP call as a member sees it: label, owner, client and outcome; never another person's key prefix. */
export function memberMcpCall(call, viewerEmail, hidden = []) {
  if (!call) return null;
  if (hidden.includes('agents') && !same(call.owner, viewerEmail)) return null;
  const out = { ...call };
  if (!same(call.owner, viewerEmail)) delete out.prefix;
  return out;
}

export function memberActivity({ entries = [], mcpCalls = [] } = {}, viewerEmail = '', hidden = []) {
  return {
    entries: entries.map((e) => memberEntry(e, viewerEmail, hidden)).filter(Boolean),
    mcpCalls: mcpCalls.map((c) => memberMcpCall(c, viewerEmail, hidden)).filter(Boolean)
  };
}

/** The audit entries a member may read anywhere, under this Workplane's settings: none while Activity is Admins only. */
export function memberEntries(entries, cfg, viewerEmail = '') {
  return canViewActivity(cfg, false) ? memberActivity({ entries: entries || [] }, viewerEmail, hiddenActivityTypes(cfg)).entries : [];
}
