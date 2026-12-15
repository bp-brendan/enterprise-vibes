/*
 * Activity for members (Admins keep the full view). Members see the team's work: projects, deploys, notes, skills,
 * catalog, broadcasts, apps and shortcuts, agent actions and agent connections, with names and emails as the team
 * sees them. Hidden from members: other people's key prefixes (tc_mcp_…), sign-in and session events, Admin-only
 * internals (fleet policy, deployment inputs, allowance requests) and rollback snapshots (Undo stays Admin-only).
 * MCP and agent views are unchanged: this never widens what agents see.
 */
export const MEMBER_HIDDEN_ACTIONS = new Set(['sign-out-all', 'sign-in', 'sign-out', 'session-revoke', 'fleet-policy', 'deploy-config', 'allowance-request']);
const PREFIX_RE = /\s*\(?\btc_mcp_[A-Za-z0-9_-]*…?\)?/g;

const same = (a, b) => Boolean(a) && String(a).toLowerCase() === String(b || '').toLowerCase();

/** Whether this person may open Activity: everyone, unless an Admin (or the fleet policy) restricted it to Admins. */
export function canViewActivity(cfg, isAdmin) {
  return Boolean(isAdmin || cfg?.activityAdminsOnly !== true);
}

/** One audit entry as a member sees it, or null when it's hidden from members. */
export function memberEntry(entry, viewerEmail) {
  if (!entry || MEMBER_HIDDEN_ACTIONS.has(entry.action)) return null;
  const own = same(entry.actorEmail, viewerEmail);
  const out = { ...entry };
  // Undo and rollback stay with Admins: no snapshot to roll back to.
  delete out.snapshotId;
  delete out.rollback;
  if (!own && typeof out.detail === 'string') out.detail = out.detail.replace(PREFIX_RE, '').replace(/\s{2,}/g, ' ').trim();
  if (!own) delete out.prefix;
  return out;
}

/** An MCP call as a member sees it: label, owner, client and outcome; never another person's key prefix. */
export function memberMcpCall(call, viewerEmail) {
  if (!call) return null;
  const out = { ...call };
  if (!same(call.owner, viewerEmail)) delete out.prefix;
  return out;
}

export function memberActivity({ entries = [], mcpCalls = [] } = {}, viewerEmail = '') {
  return {
    entries: entries.map((e) => memberEntry(e, viewerEmail)).filter(Boolean),
    mcpCalls: mcpCalls.map((c) => memberMcpCall(c, viewerEmail)).filter(Boolean)
  };
}
