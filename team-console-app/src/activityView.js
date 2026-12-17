import { SIGN_IN_ACTIONS, cleanActivityTypes, typeShown } from '../public/activityTypes.js';
import { eventsSince } from './skillFallback.js';

/*
 * Activity for members (Admins keep the full view). Members see the team's work: projects, deploys, notes, skills,
 * catalog, broadcasts, apps and shortcuts, agent actions and agent connections, with names and emails as the team
 * sees them. Hidden from members: other people's key prefixes (tc_mcp_…), sign-in and session events, Admin-only
 * internals (fleet policy, deployment inputs, allowance requests) and rollback snapshots (Undo stays Admin-only).
 * On top of that, Admins may hide whole types of activity (activity.hiddenTypes, public/activityTypes.js): this only
 * narrows the safe view, and people always see their own actions. Every place a member reads Activity goes through
 * here: the panel, Catch me up and its count, Ask, the workspace docs, and a member's agents over MCP.
 */
export const MEMBER_HIDDEN_ACTIONS = new Set(['sign-out-all', 'sign-in', 'sign-out', 'session-revoke', 'fleet-policy', 'deploy-config', 'allowance-request', ...SIGN_IN_ACTIONS]);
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
  if (!own && !typeShown(entry, hidden)) return null;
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

/**
 * Who an agent or document request reads Activity for:
 * - 'admin': an Admin, or an Admin-owned key. The team-wide changes.
 * - 'person' ({ email }): a member, or their key or agent sign-in. What they see in the panel.
 * - 'team': a key nobody owns (the deploy-time Orchestrate key, MCP_API_TOKEN). The team-wide changes, minus hidden
 *   types. Its session may carry an email (MCP_API_TOKEN carries the first Admin's): that isn't an owner.
 */
export function activityReader(session, isAdmin) {
  if (isAdmin) return { role: 'admin', email: '' };
  const email = String(session?.ownerEmail || (session?.isBrowser ? session.email : '') || '');
  return email ? { role: 'person', email } : { role: 'team', email: '' };
}

/** The audit entries a reader may get. Admin and team readers always get team-wide changes only. */
export function readerEntries(entries, cfg, reader) {
  if (reader.role === 'person') return memberEntries(entries, cfg, reader.email);
  const team = eventsSince(entries, '', { admin: false, limit: 200 });
  return reader.role === 'team' ? team.filter((e) => typeShown(e, hiddenActivityTypes(cfg))) : team;
}
