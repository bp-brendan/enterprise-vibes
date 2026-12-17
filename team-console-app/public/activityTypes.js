/**
 * The types of activity an Admin can hide from members (Customize → Content & layout → Activity; console.json
 * `activity.hiddenTypes`). Shared by the settings (browser) and the filter (server, src/activityView.js).
 *
 * Every entry has at least one type, read from its action and the wording Workplane itself writes ("Started project …",
 * "Update apps and theme"). An entry with several types needs all of them shown, so hiding one never leaks it through
 * another. Entries about the team repo and rollbacks are "setup" plus whatever they name. A change that can't be worked
 * out is `UNKNOWN_TYPE`, never guessed: it shows only while nothing is hidden.
 */
export const UNKNOWN_TYPE = 'unknown';
export const ACTIVITY_TYPES = [
  { id: 'projects', label: 'Projects and deploys', help: 'Projects, deploys, timers, owners, pinned outputs' },
  { id: 'look', label: 'Apps, shortcuts and look', help: 'Home layout, theme, icons, sign-in page' },
  { id: 'notes', label: 'Team notes and broadcasts', help: 'Notes edits and banners' },
  { id: 'skills', label: 'Skills and AI', help: 'Team skills, Ask and its allowance' },
  { id: 'catalog', label: 'Team catalog', help: 'Templates added, updated or removed' },
  { id: 'people', label: 'People and access', help: 'Who joined or left, roles, photos' },
  { id: 'agents', label: 'Agent activity', help: 'What agents did and read, keys and sign-ins' },
  { id: 'setup', label: 'Repo and other settings', help: 'Repo syncs, rollbacks, notification channels' }
];
export const ACTIVITY_TYPE_IDS = ACTIVITY_TYPES.map((t) => t.id);

/** A clean list of hidden types: known ids, once each, in display order. */
export function cleanActivityTypes(list) {
  const want = new Set(Array.isArray(list) ? list : []);
  return ACTIVITY_TYPE_IDS.filter((id) => want.has(id));
}

/**
 * How people sign in: passkeys and sign-in links. Only Admins see these, in Activity: never members, agents, Ask or the
 * workspace docs (store.getAuditLog leaves them out unless it's asked for them).
 */
export const SIGN_IN_ACTIONS = ['signin-link', 'signin-reset', 'passkey-add', 'passkey-remove'];

const ACTION_TYPES = {
  ...Object.fromEntries(SIGN_IN_ACTIONS.map((a) => [a, 'people'])),
  'project-create': 'projects',
  'project-deploy': 'projects',
  'project-owner': 'projects',
  'team-avatar': 'people',
  'team-member': 'people',
  'broadcast-post': 'notes',
  'broadcast-edit': 'notes',
  'broadcast-clear': 'notes',
  'broadcast-keep': 'notes',
  'url-preview': 'look',
  notifications: 'setup',
  connect: 'setup',
  disconnect: 'setup',
  // Only keys with no owner ever read these (Admin internals): they name settings, not what changed in them.
  'fleet-policy': 'setup',
  'deploy-config': 'setup'
};

/** Settings names as Workplane writes them in "Update a, b and c" (CONFIG_FIELD_LABELS in src/server.js). */
export const SETTING_TYPES = {
  title: 'look',
  brand: 'look',
  'brand colors': 'look',
  theme: 'look',
  'icon pack': 'look',
  fonts: 'look',
  apps: 'look',
  shortcuts: 'look',
  'home page layout': 'look',
  'AI allowance': 'skills',
  'AI assistant': 'skills',
  'Ask subtitle': 'skills',
  'Ask model': 'skills',
  'AI allowance requests': 'skills',
  'skill button text': 'skills',
  'skill order': 'skills',
  'Team skills': 'skills',
  'pinned outputs': 'projects',
  'project repos': 'projects',
  'self-destruct timer policy': 'projects',
  'allowed resource groups for deploys': 'projects',
  'Activity visibility': 'people',
  'MCP server': 'agents',
  'MCP member keys': 'agents',
  'MCP OAuth sign-in': 'agents',
  'MCP OAuth sign-in length': 'agents',
  'MCP scope': 'agents',
  'agent actions': 'agents',
  'Team catalog': 'catalog',
  'Status pulse preferences': 'setup',
  'Demo mode': 'setup',
  'notification routing': 'setup',
  // Names used by earlier versions, and by the repo sync's own commits.
  'brand colours': 'look',
  look: 'look',
  'team notes': 'notes',
  'AI settings': 'skills',
  'skill switches': 'skills',
  cards: 'look',
  'card switches': 'look',
  pins: 'projects',
  'sample projects': 'setup',
  'Live architecture description links': 'projects'
};
const SETTING_BY_NAME = new Map(Object.entries(SETTING_TYPES).map(([name, type]) => [name.toLowerCase(), type]));

/** Files in the team repo folder, as a background sync or a sample names them. */
const FILE_TYPES = [
  [/(?:^|\/)notes\.md$/, 'notes'],
  [/(?:^|\/)skills(?:\/|$)/, 'skills'],
  [/(?:^|\/)cards(?:\/|$)/, 'look'],
  [/(?:^|\/)catalog\.json$/, 'catalog']
];

// Anchored on the words Workplane writes first, so a name typed by a person never decides the type.
const WORDING = [
  [/^started .+ with an? \d+-hour self-destruct timer$/i, 'projects'],
  [/^add the live architecture link to .+'s IBM Cloud project description$/i, 'projects'],
  [/^(?:started (?:project|deploying|validating) |one click deploy|start project |added project |extend(?:ed)? the self-destruct timer on |undid the timer extension on |(?:un)?pin(?:ned)? )/i, 'projects'],
  [/^(?:add|remove|change the team settings for|allow the self-destruct timer on|stop the self-destruct timer on|update|retried the update of|retried importing|finished importing)\s.+\s(?:to|from|in|into) the team catalog(?: to v\S+)?$/i, 'catalog'],
  [/^kept .+ at v\S+ \(skipped v\S+\)$/i, 'catalog'],
  [/^(?:updated? team notes|add to team notes)/i, 'notes'],
  [/^(?:post a \S* ?broadcast|posted an? \S+ broadcast|clear the broadcast banner)/i, 'notes'],
  [/^(?:propose|update|delete|turn(?:ed)? (?:on|off)) the \S+ skill$/i, 'skills'],
  [/^(?:update|delete|turn(?:ed)? (?:on|off)|show) the \S+ card(?: on everyone’s Home)?$/i, 'look'],
  [/^(?:update the sign-in page$|reorder their apps|included .+ on Home$)/i, 'look']
];

function typesOfText(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  for (const [re, type] of WORDING) if (re.test(t)) return [type];
  const settings = t.match(/^(?:update|sync) (.+)$/i);
  if (settings) return settings[1].split(/, | and /).map((name) => SETTING_BY_NAME.get(name.toLowerCase()) || UNKNOWN_TYPE);
  return [UNKNOWN_TYPE];
}

// Where Workplane cuts a change's wording (pull request titles, snapshot labels, Activity details). A list of settings cut
// there may have lost some, so it counts as not worked out.
const CUTS = new Set([80, 160, 300]);
const cutShort = (text) => CUTS.has(text.length) && /^(?:update|sync) /i.test(text);

/** The types of a change as the repo and rollbacks name it: the change itself, or the one a rollback quotes. */
function typesOfChange(text) {
  const t = String(text || '');
  const back = t.match(/^(?:restored|roll back to) before "(.*)"(?: \([^"]*\))?$/);
  const change = back ? back[1] : t;
  return cutShort(change) ? [UNKNOWN_TYPE] : typesOfText(change);
}

/** The types of files in the team repo folder ("notes.md", "skills/triage/SKILL.md"). console.json holds every setting. */
const typesOfFiles = (files) => files.map((f) => FILE_TYPES.find(([re]) => re.test(f))?.[1] || UNKNOWN_TYPE);

/** What an entry about the team repo, or a rollback, names; null for any other entry. */
function repoTypes(action, detail) {
  switch (action) {
    case 'export':
      return typesOfChange(detail.replace(/^direct commit: /, ''));
    case 'export-pr':
    case 'rollback':
    case 'rollback-pr':
      return typesOfChange(detail);
    case 'background-sync':
      return detail.length >= 300 ? [UNKNOWN_TYPE] : typesOfFiles(detail.replace(/^synced /, '').split(' and '));
    case 'apply-failed':
      // "webhook: skills/triage/SKILL.md /name is required": only the first problem's file is named.
      return typesOfFiles([detail.match(/^[^:]*: (\S+)/)?.[1] || '']);
    case 'apply': {
      const sample = detail.match(/^applied (\S+) from the team repo$/i);
      if (sample) return typesOfFiles([sample[1]]);
      // webhook: "Workplane: update apps (by Ana)" by Ana. Workplane's own commits name the change; others can't be placed.
      const own = detail.replace(/\s+/g, ' ').match(/"Workplane: (.+?) \(by .+\)(?: \(#\d+\))?" by /);
      return own ? typesOfChange(own[1]) : [UNKNOWN_TYPE];
    }
    default:
      return null;
  }
}

/** What an agent entry says the agent did, without the agent's own (person-given) label. */
function agentText(entry) {
  const label = String(entry.agent?.label || '');
  const detail = String(entry.detail || '');
  if (entry.action === 'agent-undo') return detail.replace(`Undid ${label}: `, '');
  // "Denied <label> (<owner>): <what>": the label goes first, because it may hold "): " itself.
  const denied = `Denied ${label || 'an agent'} (`;
  if (entry.action === 'agent-request' && detail.startsWith(denied)) return detail.slice(detail.indexOf('): ', denied.length) + 3);
  for (const [lead, tail] of [[`${label}: `, / \(pull request opened\)$/], [`${label} could not `, /: [^:]*$/], [`${label} asks to `, /\. Waiting for an Admin\.$/]]) {
    if (detail.startsWith(lead)) return detail.slice(lead.length).replace(tail, '');
  }
  return detail;
}

/** The types of one Activity entry: all of them must be shown for a member to see it. */
export function activityTypes(entry) {
  const action = String(entry?.action || '');
  const detail = String(entry?.detail || '').replace(/^Sample:\s*/i, '');
  const agent = Boolean(entry?.agent) || action.startsWith('agent-') || action.startsWith('mcp-');
  const types = new Set(agent ? ['agents'] : []);
  const repo = repoTypes(action, detail);
  if (ACTION_TYPES[action]) types.add(ACTION_TYPES[action]);
  else if (action.startsWith('agent-')) for (const t of typesOfText(agentText({ ...entry, detail }))) types.add(t);
  else if (repo) for (const t of ['setup', ...repo]) types.add(t);
  else if (!action.startsWith('mcp-')) for (const t of cutShort(detail) ? [UNKNOWN_TYPE] : typesOfText(detail)) types.add(t);
  return [...types];
}

/** Whether an entry shows while these types are hidden. */
export function typeShown(entry, hidden = []) {
  return !hidden.length || !activityTypes(entry).some((t) => t === UNKNOWN_TYPE || hidden.includes(t));
}
