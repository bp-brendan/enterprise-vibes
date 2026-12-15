/**
 * $0 skill fallbacks: what a skill with `fallback_mode` does when Ask can't run (turned off, out of allowance or
 * watsonx.ai unreachable). No model call and no tokens.
 *
 * - event_list: the Activity entries since the person last caught up, newest first.
 * - raw_cleanup: the person's text tidied into a team notes entry (whitespace, bullets, a dated heading).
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
  return events.map((e) => `- ${when(e.at)} · ${e.actor || 'Workplane'}: ${String(e.detail || e.action).replace(/\s+/g, ' ').trim()}`);
}

/**
 * The shape every skill answer shares (and the default SKILL.md templates ask for): a bold headline, up to three
 * `###` sections of bullets, then numbered Next steps. Empty sections are dropped.
 */
export function structuredReply({ headline, sections = [], next = [] }) {
  const out = [`**${String(headline || '').trim()}**`];
  for (const sec of sections) {
    const lines = (sec?.lines || []).filter(Boolean);
    if (lines.length) out.push('', `### ${sec.title}`, ...lines);
  }
  const steps = next.filter(Boolean);
  if (steps.length) out.push('', '### Next steps', ...steps.map((s, i) => `${i + 1}. ${s}`));
  return out.join('\n');
}

const EVENT_LIMIT = 12;

/**
 * The catch-me-up $0 reply, in the skill's template: headline, Needs action (broadcast and red or yellow status pulse
 * items), What changed (the Activity entries), Next steps.
 */
export function eventListReply({ events = [], since, broadcast = null, urgent = [] }) {
  const n = events.length;
  const plural = `${n} change${n === 1 ? '' : 's'}`;
  const headline = since ? (n ? `${plural} since ${when(since)}` : `Nothing new since ${when(since)}`) : n ? `${plural} recently` : 'No recent changes';
  const action = [
    ...(broadcast?.text ? [`- **${broadcast.severityLabel || 'Broadcast'}:** ${broadcast.text}`] : []),
    ...(Array.isArray(urgent) ? urgent : []).filter((b) => b && (b.tone === 'red' || b.tone === 'yellow')).map((b) => `- **${b.badge}**: ${String(b.text || '').replace(/\s+/g, ' ').trim()}`)
  ];
  const changed = eventLines(events.slice(0, EVENT_LIMIT));
  if (n > EVENT_LIMIT) changed.push(`- …and ${n - EVENT_LIMIT} more in **Activity**`);
  return structuredReply({
    headline,
    sections: [
      { title: 'Needs action', lines: action },
      { title: 'What changed', lines: changed }
    ],
    next: [action.length ? 'Check the items under **Needs action** first.' : '', n ? 'Open **Activity** for the full log and rollback.' : 'Run **What needs attention** for live project status.']
  });
}

const SECRET_RE = /\b(ev_agent_|ev_deploy_|tc_mcp_)[A-Za-z0-9_-]+|\b(?:api[_-]?key|apikey|password|secret|token)\s*[:=]\s*\S+/gi;

/** Tidy rough notes into a team notes entry without a model: trims, normalizes bullets, adds a dated heading. */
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
  // Lines that read as actions ("action: ...", "todo ...", "AI: ...") move to an **Actions** list, like the skill's template.
  const ACTION_RE = /^(?:- |\d+\. )?(?:\[ \]\s*|(?:action(?: item)?s?|todo|to-do)\s*[:\-]\s*|ai:\s*)(.+)$/i;
  const facts = [];
  const actions = [];
  for (const l of body) {
    const m = l.trim().match(ACTION_RE);
    if (m) actions.push(`- ${m[1].trim()}`);
    else facts.push(l && !/^(- |\d+\. |#)/.test(l) ? `- ${l.trim()}` : l);
  }
  return [`### ${title} (${date})`, '', ...facts, ...(actions.length ? ['', '**Actions**', ...actions] : []), ...(removed ? ['', '_Secrets were removed._'] : [])]
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Errors from Ask that a fallback may stand in for. */
export function isAskUnavailable(err) {
  return ['ai_team_cap', 'ai_person_cap', 'watsonx_unavailable', 'ai_provider_unavailable', 'ai_disabled'].includes(err?.code) || err?.statusCode === 502;
}

/**
 * The $0 reply for one step of a step-by-step skill: the step's title as the headline, then its instructions (the
 * SKILL.md `instructions:`, else its `prompt:`) as a short list, one sentence per bullet.
 */
export function stepFallbackReply(step) {
  if (!step) return '';
  const text = String(step.instructions || step.prompt || '').replace(/\s+/g, ' ').trim();
  const lines = text.split(/(?<=[.!?])\s+(?=[A-Z0-9*`"'(])/).map((s) => s.trim()).filter(Boolean).map((s) => `- ${s}`);
  return structuredReply({ headline: `Step ${step.index + 1} of ${step.total}: ${step.title}`, sections: [{ title: 'Do this', lines }] });
}
