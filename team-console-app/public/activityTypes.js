/**
 * The types of activity an Admin can hide from members (Customize → Content & layout → Activity; console.json
 * `activity.hiddenTypes`). Shared by the settings (browser) and the filter (server, src/activityView.js).
 *
 * Every entry has at least one type, read from its action and the wording Workplane itself writes ("Started project …",
 * "Update apps and theme"). An entry with several types needs all of them shown, so hiding one never leaks it through
 * another. Anything not recognised is "setup", never guessed.
 */
export const ACTIVITY_TYPES = [
  { id: 'projects', label: 'Projects and deploys', help: 'Projects, deploys, timers, owners, pinned outputs' },
  { id: 'look', label: 'Apps, shortcuts and look', help: 'Home layout, theme, icons, sign-in page' },
  { id: 'notes', label: 'Team notes and broadcasts', help: 'Notes edits and banners' },
  { id: 'skills', label: 'Skills and AI', help: 'Team skills, Ask and its allowance' },
  { id: 'catalog', label: 'Team catalog', help: 'Templates added, updated or removed' },
  { id: 'people', label: 'People and access', help: 'Who joined or left, roles, photos' },
  { id: 'agents', label: 'Agent activity', help: 'What agents did and read, keys and sign-ins' },
  { id: 'setup', label: 'Repo and other settings', help: 'Repo syncs, notification channels, anything else' }
];
export const ACTIVITY_TYPE_IDS = ACTIVITY_TYPES.map((t) => t.id);

/** A clean list of hidden types: known ids, once each, in display order. */
export function cleanActivityTypes(list) {
  const want = new Set(Array.isArray(list) ? list : []);
  return ACTIVITY_TYPE_IDS.filter((id) => want.has(id));
}

const ACTION_TYPES = {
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
  rollback: 'setup',
  'rollback-pr': 'setup'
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
  'notification routing': 'setup'
};

/** Files in the team repo folder, as a background sync or a sample names them. */
const FILE_TYPES = [
  [/(?:^|\/)notes\.md$/, 'notes'],
  [/(?:^|\/)skills(?:\/|$)/, 'skills'],
  [/(?:^|\/)catalog\.json$/, 'catalog']
];

// Anchored on the words Workplane writes first, so a name typed by a person never decides the type.
const WORDING = [
  [/^(?:started (?:project|deploying|validating) |one click deploy|start project |added project |extend(?:ed)? the self-destruct timer on |undid the timer extension on |(?:un)?pin(?:ned)? )/i, 'projects'],
  [/^(?:add|remove|change the team settings for|allow the self-destruct timer on|stop the self-destruct timer on|update|retried the update of|retried importing|finished importing)\s.+\s(?:to|from|in|into) the team catalog(?: to v\S+)?$/i, 'catalog'],
  [/^kept .+ at v\S+ \(skipped v\S+\)$/i, 'catalog'],
  [/^(?:updated? team notes|add to team notes)/i, 'notes'],
  [/^(?:post a \S* ?broadcast|posted an? \S+ broadcast|clear the broadcast banner)/i, 'notes'],
  [/^(?:propose|update|delete|turn(?:ed)? (?:on|off)) the \S+ skill$/i, 'skills'],
  [/^(?:update the sign-in page$|reorder their apps|included .+ on Home$)/i, 'look']
];

function typesOfText(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  for (const [re, type] of WORDING) if (re.test(t)) return [type];
  const settings = t.match(/^update (.+)$/i);
  if (settings) {
    return settings[1].split(/, | and /).map((name) => SETTING_TYPES[name] || 'setup');
  }
  return ['setup'];
}

/** What an agent entry says the agent did, without the agent's own (person-given) label. */
function agentText(entry) {
  const label = String(entry.agent?.label || '');
  const detail = String(entry.detail || '');
  if (entry.action === 'agent-undo') return detail.replace(`Undid ${label}: `, '');
  if (entry.action === 'agent-request' && detail.startsWith('Denied ')) return detail.slice(detail.indexOf('): ') + 3);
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
  if (ACTION_TYPES[action]) types.add(ACTION_TYPES[action]);
  else if (action.startsWith('agent-')) for (const t of typesOfText(agentText({ ...entry, detail }))) types.add(t);
  else if (action === 'export') for (const t of typesOfText(detail.replace(/^direct commit: /, ''))) types.add(t);
  else if (action === 'background-sync' || /^applied \S+\/\S+ from the team repo$/i.test(detail)) {
    for (const word of detail.replace(/^(?:synced|applied) /i, '').replace(/ from the team repo$/i, '').split(' and ')) types.add(FILE_TYPES.find(([re]) => re.test(word))?.[1] || 'setup');
  } else if (action === 'apply') {
    // "reason: "Workplane: update apps (by Ana)" by Ana": Workplane's own commits name the change; others are setup.
    const m = detail.match(/"Workplane: (.+) \(by [^()]*\)(?: \(#\d+\))?"/);
    for (const t of typesOfText(m ? m[1] : '')) types.add(t);
  } else if (!action.startsWith('mcp-')) for (const t of typesOfText(detail)) types.add(t);
  return [...types];
}
