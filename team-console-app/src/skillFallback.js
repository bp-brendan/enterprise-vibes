/**
 * $0 skill fallbacks: what a skill with `fallback_mode` does when Ask can't run (turned off, out of allowance or
 * watsonx.ai unreachable). No model call and no tokens.
 *
 * - event_list: the Activity entries since the person last caught up, newest first.
 * - raw_cleanup: the person's text tidied into a Team Notes entry (whitespace, bullets, a dated heading).
 * - hide: no fallback; the UI hides the skill's button while Ask is unavailable.
 */

/** Activity entries every member may see in a catch-up (Admin-only entries such as allowance requests stay out). */
const MEMBER_ACTIONS = new Set(['edit', 'broadcast-post', 'broadcast-edit', 'broadcast-clear', 'apply', 'rollback', 'fleet-policy', 'deploy-config', 'export']);

/** Activity entries after `since` (ISO), newest first; members see only team-wide changes. */
export function eventsSince(entries, since, { admin = false, limit = 25 } = {}) {
  const from = Date.parse(since || '') || 0;
  return (Array.isArray(entries) ? entries : [])
    .filter((e) => Date.parse(e.at || '') > from)
    .filter((e) => admin || MEMBER_ACTIONS.has(e.action))
    .slice(0, limit);
}

function when(iso) {
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : '';
}

/** Markdown lines for a list of events, for the brief prompt and the event_list fallback. */
export function eventLines(events) {
  return events.map((e) => `- ${when(e.at)} · ${e.actor || 'Teamspace'}: ${String(e.detail || e.action).replace(/\s+/g, ' ').trim()}`);
}

export function eventListReply({ events, since, broadcast = null }) {
  const head = since ? `Since your last visit (${when(since)}):` : 'Recent changes in this Teamspace:';
  const lines = [];
  if (broadcast?.text) lines.push(`**${broadcast.severityLabel || 'Broadcast'}:** ${broadcast.text}`, '');
  if (events.length) lines.push(head, '', ...eventLines(events));
  else lines.push(since ? 'Nothing has changed since your last visit.' : 'No recent changes.');
  return lines.join('\n');
}

const SECRET_RE = /\b(ev_agent_|ev_deploy_|tc_mcp_)[A-Za-z0-9_-]+|\b(?:api[_-]?key|apikey|password|secret|token)\s*[:=]\s*\S+/gi;

/** Tidy rough notes into a Team Notes entry without a model: trims, normalizes bullets, adds a dated heading. */
export function rawCleanup(text, now = new Date()) {
  const raw = String(text || '').replace(/\r\n?/g, '\n').trim();
  if (!raw) return '';
  let removed = false;
  const cleanLines = raw
    .replace(SECRET_RE, () => {
      removed = true;
      return '[removed]';
    })
    .split('\n')
    .map((l) => l.replace(/\s+$/g, '').replace(/^\s*(?:[*•·–—]|-(?!-))\s*/, '- ').replace(/^\s*(\d+)[.)]\s*/, '$1. '))
    .reduce((acc, line) => {
      if (!line.trim() && (!acc.length || !acc[acc.length - 1].trim())) return acc;
      acc.push(line);
      return acc;
    }, []);
  const first = cleanLines[0].replace(/^[-#\d.\s]+/, '').trim();
  const title = first.length > 0 && first.length <= 60 && cleanLines.length > 1 ? first : 'Team note';
  const body = title === first ? cleanLines.slice(1) : cleanLines;
  const date = now.toISOString().slice(0, 10);
  return [`### ${title} (${date})`, '', ...body.map((l) => (l && !/^(- |\d+\. |#)/.test(l) ? `- ${l.trim()}` : l)), ...(removed ? ['', '_Secrets were removed._'] : [])]
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Errors from Ask that a fallback may stand in for. */
export function isAskUnavailable(err) {
  return ['ai_team_cap', 'ai_person_cap', 'watsonx_unavailable', 'ai_disabled'].includes(err?.code) || err?.statusCode === 502;
}
