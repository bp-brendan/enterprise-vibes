// Activity headings: the change itself ("Updated brand colors"), not a generic "Changed in Workplane". Shared by the
// Activity drawer (browser) and MCP get_recent_activity (server), so people and agents read the same words.

/** The generic heading per audit action, used only when an entry has no detail. */
export const ACTIVITY_FALLBACKS = {
  'agent-action': 'Agent action',
  'agent-request': 'Agent request',
  'agent-undo': 'Agent action undone',
  'deploy-config': 'Deployment settings changed',
  'fleet-policy': 'Fleet policy changed',
  'allowance-request': 'Asked for more AI tokens',
  edit: 'Changed in Workplane',
  apply: 'Applied from the repo',
  'apply-failed': 'Repo change not applied',
  'background-sync': 'Synced with the repo',
  connect: 'Connected the repo',
  disconnect: 'Disconnected the repo',
  export: 'Saved to the repo',
  'export-pr': 'Opened a pull request',
  rollback: 'Rolled back',
  'rollback-pr': 'Opened a rollback pull request',
  'mcp-token-create': 'Created an MCP key',
  'mcp-token-revoke': 'Revoked an MCP key',
  'mcp-oauth-connect': 'Connected an agent with OAuth',
  'broadcast-clear': 'Cleared a broadcast',
  'broadcast-edit': 'Changed a broadcast',
  'broadcast-keep': 'Kept a broadcast',
  'sign-out-all': 'Signed everyone out',
  'signin-link': 'Created an invite link',
  'signin-reset': 'Reset someone’s sign-in',
  'passkey-add': 'Added a passkey',
  'passkey-remove': 'Removed a passkey',
  'url-preview': 'Previewed a link'
};

const REPO_ACTIONS = new Set(['apply', 'apply-failed', 'background-sync', 'connect', 'disconnect', 'export', 'export-pr', 'rollback-pr']);
const EMAIL_RE = /\s*\(?[\w.+-]+@[\w-]+(\.[\w-]+)+\)?/g;
// Key prefixes shown in brackets ("(tc_mcp_ab12)") are clipped secrets: never in a heading.
const KEY_RE = /\s*\((?:tc_mcp_|ev_agent_|ev_deploy_)[\w-]*\)|\b(?:tc_mcp_|ev_agent_|ev_deploy_)[\w-]+/g;

function tidy(text) {
  let t = String(text || '').replace(/\s+/g, ' ').trim();
  t = t.replace(KEY_RE, '').replace(EMAIL_RE, '').replace(/"([^"]+)"/g, '“$1”').replace(/\s+([,.:;)])/g, '$1').replace(/\(\s*\)/g, '').trim();
  t = t.replace(/[.\s]+$/, '');
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : '';
}

/** Where a change came from: 'agent', 'deployment', 'repo' or 'workplane' (the secondary line's badge). */
export function activitySource(entry) {
  if (entry?.agent) return 'agent';
  if (entry?.actor === 'Deployment' || entry?.action === 'deploy-config' || entry?.action === 'fleet-policy') return 'deployment';
  if (REPO_ACTIONS.has(entry?.action) || (entry?.action === 'rollback' && entry?.commitSha)) return 'repo';
  return 'workplane';
}

export const ACTIVITY_SOURCE_LABELS = { agent: 'Agent', deployment: 'Deployment', repo: 'Repo', workplane: 'Workplane' };

/**
 * The heading for an activity entry: the change, in sentence case and the past tense, from `action` + `detail`. Falls
 * back to the generic label for the action only when there is no detail.
 */
export function activityHeadline(entry) {
  const action = String(entry?.action || '');
  const detail = String(entry?.detail || '').replace(/\s+/g, ' ').trim().replace(/^Sample:\s*/i, '');
  const fallback = ACTIVITY_FALLBACKS[action] || 'Changed in Workplane';
  if (!detail) return fallback;
  let m;
  switch (action) {
    case 'apply':
      m = detail.match(/"([^"]+)"/);
      return m ? tidy(`Applied "${m[1]}" from the repo`) : tidy(`Applied from the repo: ${detail}`);
    case 'apply-failed':
      return tidy(`Couldn't apply a repo change: ${detail.split(':').slice(1).join(':').trim() || detail}`);
    case 'background-sync':
      return tidy(`${detail.replace(/^synced\s+/i, 'Synced ')} with the repo`);
    case 'connect':
      return tidy(`Connected the repo ${detail.replace(/\s*\([^)]*\)\s*$/, '')}`);
    case 'disconnect':
      return 'Disconnected the repo';
    case 'export':
      return tidy(`Saved ${detail.replace(/^direct commit:\s*/i, '')} to the repo`);
    case 'export-pr':
    case 'rollback-pr':
      return tidy(`Opened a pull request to ${detail}`);
    case 'agent-action': {
      // "<agent label>: <what>" → "<What>"; the agent shows as the badge on the secondary line.
      const label = String(entry?.agent?.label || '');
      return tidy(label && detail.startsWith(`${label}: `) ? detail.slice(label.length + 2) : detail);
    }
    case 'broadcast-clear':
    case 'broadcast-edit': {
      m = detail.match(/^(Cleared|Restored)\s+([^:]*):\s*(.*)$/);
      if (!m) return tidy(detail);
      const sev = m[2].trim();
      return tidy(`${m[1]} ${sev ? `the ${sev} broadcast` : 'a broadcast'} “${m[3].slice(0, 80)}${m[3].length > 80 ? '…' : ''}”`);
    }
    case 'mcp-token-create':
    case 'mcp-token-revoke':
      // "… (tc_mcp_ab12) to replace tc_mcp_zz99" → the key's name only; regenerations say so.
      return tidy(detail.replace(/\s+to (replace|regenerate)\b.*$/i, (_, w) => (w.toLowerCase() === 'replace' ? ' (regenerated)' : '')));
    case 'signin-link':
    case 'signin-reset':
    case 'passkey-add':
      return detail; // only Admins see these, and whose sign-in it was is the point
    case 'allowance-request':
      return tidy(detail.split('. ')[0]);
    case 'deploy-config':
      return tidy(detail.startsWith('Not applied') ? `Deployment settings not applied: ${detail.replace(/^Not applied:\s*/, '')}` : detail);
    default:
      return tidy(detail) || fallback;
  }
}

/** The secondary line: actor, source and time (time text is passed in, so the browser and server can format it). */
export function activityMeta(entry, { actor = '', time = '' } = {}) {
  const who = actor || entry?.actor || 'Workplane';
  return [who, ACTIVITY_SOURCE_LABELS[activitySource(entry)], time].filter(Boolean).join(' · ');
}

const HOUR_MS = 3600 * 1000;
/** The agent's name for an MCP call: its agent id, MCP client name or key label. */
export function callAgentName(call) {
  return String(call?.agentId || call?.clientName || call?.tokenLabel || 'Agent');
}

/**
 * One chronological Activity list (newest first) from the audit entries and the MCP call log. Write actions are
 * already audit entries (with their Agent badge), so only read-only calls are added, folded into one row per agent per
 * clock hour ("Claude Code read 12 items"). Items: { kind: 'entry', at, entry } or
 * { kind: 'reads', at, agent, owner, calls }. `who` filters: 'all', 'people' or 'agents'.
 */
export function mergeActivity(entries = [], calls = [], { writeTools = [], who = 'all' } = {}) {
  const writes = new Set(writeTools);
  const items = (Array.isArray(entries) ? entries : []).map((entry) => ({ kind: 'entry', at: entry.at, entry, agent: Boolean(entry.agent) }));
  const groups = new Map();
  for (const c of Array.isArray(calls) ? calls : []) {
    if (!c || writes.has(c.tool)) continue;
    const t = Date.parse(c.at || '');
    if (!Number.isFinite(t)) continue;
    const agent = callAgentName(c);
    const key = `${agent}\u0000${c.owner || ''}\u0000${Math.floor(t / HOUR_MS)}`;
    const g = groups.get(key) || { kind: 'reads', at: c.at, agent, owner: c.owner || '', calls: [] };
    g.calls.push(c);
    if (Date.parse(g.at) < t) g.at = c.at;
    groups.set(key, g);
  }
  for (const g of groups.values()) {
    g.calls.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
    items.push({ ...g, agent: g.agent, isAgent: true });
  }
  const isAgent = (i) => i.kind === 'reads' || i.agent === true;
  return items
    .filter((i) => who === 'all' || (who === 'agents' ? isAgent(i) : !isAgent(i)))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** "Claude Code read 12 items" (failed calls are counted in the detail, not the heading). */
export function readsHeadline(group) {
  const n = group.calls.length;
  return `${group.agent} read ${n} item${n === 1 ? '' : 's'}`;
}
