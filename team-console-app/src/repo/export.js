/**
 * Converts between the console's stored state, a plain "repo model" and the files in the repo folder.
 *
 * Model: { console, notes: { title, markdown }, skills: { [name]: { content, enabled } }, cards: { [name]: { card, enabled } }, catalog: { prune, offerings, ibmArchitectures } }
 *
 * Only team configuration goes into the repo: never secrets, tokens, member emails, AI usage or anyone's
 * personal preferences. Uploaded (data:) images stay in the console; the repo only holds https URLs.
 */
import { DEFAULT_ICON_PACK, normalizeIconPack } from '../../public/iconPacks.js';
import { DEFAULT_ASK_SUBTITLE, DEFAULT_FONTS, DEFAULT_THEME, FONT_ROLES, normalizeFonts, themeShared, themeTokens } from '../../public/themes.js';
import {
  cardFileText,
  CATALOG_SCHEMA,
  CONSOLE_SCHEMA,
  MAX_FOLDER_FILES,
  MAX_REPO_FILE_BYTES,
  MAX_SKILL_FILES,
  isHttpsUrl,
  stripEnabledFlag,
  validateCardFile,
  validateJsonFile,
  validateSkillFile,
  withEnabledFlag
} from './schemas.js';

import { ephemeralPolicy } from '../ephemeral.js';
import { cleanGroupList } from '../resourceGroups.js';
import { agentsJsonFromConfig, sanitizeAgentsPolicy } from '../agentActions.js';
import { sanitizeNotifications } from '../../public/notificationEvents.js';
import { isFoundByName } from '../services/ibmCatalog.js';
import { cleanActivityTypes } from '../../public/activityTypes.js';
import { CARD_LIMITS, cleanPins, NO_CHIP, pinsWithoutChip } from '../../public/cardTypes.js';
import { STARTER_CARDS } from '../cards/starters.js';

export const REPO_FILES = ['console.json', 'notes.md', 'catalog.json', 'README.md'];

/** Which change category each synced console.json field belongs to (see GOVERNANCE_CATEGORIES). */
export const CONSOLE_FIELD_CATEGORY = {
  title: 'look',
  brand: 'look',
  statusPulse: 'look',
  // A safety policy: reviewed like project configuration.
  ephemeral: 'project-config',
  // Where team catalog templates may deploy: reviewed like project configuration.
  deploy: 'project-config',
  homeLayout: 'look',
  sampleData: 'look',
  aiAllowanceRequests: 'ai',
  notesMode: 'notes',
  broadcasts: 'notes',
  // Who hears about what (routing only: webhook URLs never go to the repo).
  notifications: 'notes',
  activity: 'ai',
  mcp: 'ai',
  agents: 'ai',
  skillLabels: 'skills-toggle',
  skillOrder: 'skills-toggle',
  assistant: 'ai',
  aiMonthlyTokensPerPerson: 'ai',
  apps: 'apps',
  shortcuts: 'shortcuts',
  cards: 'cards-toggle',
  pinnedOutputs: 'pins',
  projectRepos: 'pins'
};

/** JSON with object keys sorted, so two values compare equal whatever their key order. */
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

function httpsOrEmpty(raw) {
  return isHttpsUrl(raw) ? String(raw) : '';
}

/** console.json content from a stored console config. */
export function consoleJsonFromConfig(cfg) {
  const out = {
    version: 1,
    title: cfg.title,
    brand: {
      icon: cfg.brandIcon || 'team',
      customIconUrl: httpsOrEmpty(cfg.customBrandIconUrl),
      // Written only when not the defaults, so repos from before themes and fonts don't change.
      ...(cfg.theme && cfg.theme !== DEFAULT_THEME ? { theme: cfg.theme } : {}),
      ...(cfg.iconPack && cfg.iconPack !== DEFAULT_ICON_PACK ? { iconPack: normalizeIconPack(cfg.iconPack) } : {}),
      ...(cfg.fonts && FONT_ROLES.some((r) => normalizeFonts(cfg.fonts)[r] !== DEFAULT_FONTS[r]) ? { fonts: normalizeFonts(cfg.fonts) } : {}),
      tokens: {
        light: { ...(cfg.tokens?.light || {}) },
        dark: { ...(cfg.tokens?.dark || {}) },
        shared: { ...(cfg.tokens?.shared || {}) }
      }
    },
    assistant: {
      enabled: cfg.aiEnabled !== false,
      name: cfg.assistantName || 'Workplane',
      subtitle: cfg.assistantSubtitle || DEFAULT_ASK_SUBTITLE,
      icon: cfg.assistantIcon || 'spark',
      customIconUrl: httpsOrEmpty(cfg.customAssistantIconUrl),
      ...(cfg.aiModelId ? { model: cfg.aiModelId } : {}),
      attachments: cfg.aiAttachments !== false
    },
    aiMonthlyTokensPerPerson: Number.isInteger(cfg.aiMonthlyTokensPerPerson) ? cfg.aiMonthlyTokensPerPerson : 30000,
    sampleData: cfg.sampleData === true,
    aiAllowanceRequests: cfg.aiAllowanceRequests !== false,
    ...(cfg.notesMode === 'admins' ? { notesMode: 'admins' } : {}),
    apps: (cfg.apps || []).map((a) => {
      const app = {
        id: a.id,
        name: a.name,
        description: a.description || '',
        url: a.url,
        icon: a.icon || 'paver',
        badge: a.badge || '',
        visibility: a.visibility || 'included'
      };
      if (a.iconId) app.iconId = a.iconId;
      if (a.statusComponent) app.statusComponent = a.statusComponent;
      if (Array.isArray(a.statusKeywords) && a.statusKeywords.length) app.statusKeywords = [...a.statusKeywords];
      if (Array.isArray(a.categories) && a.categories.length) app.categories = [...a.categories];
      return app;
    }),
    shortcuts: (cfg.shortcuts || []).map((s) => ({ id: s.id, label: s.label, url: s.url, adminOnly: Boolean(s.adminOnly), ...(s.iconId ? { iconId: s.iconId } : {}) })),
    statusPulse: {
      ciAlerts: cfg.statusPulse?.ciAlerts !== false,
      repoAlerts: cfg.statusPulse?.repoAlerts !== false
    },
    skillLabels: { ...(cfg.skillLabels || {}) },
    ...(Array.isArray(cfg.skillOrder) && cfg.skillOrder.length ? { skillOrder: [...cfg.skillOrder] } : {}),
    homeLayout: {
      // Cards right under Ask is where every layout has them, so it isn't written: a layout nobody changed stays as it is in the repo.
      order: (cfg.homeLayout?.order || []).filter((id, i, all) => id !== 'cards' || all[i - 1] !== 'ask'),
      hidden: [...(cfg.homeLayout?.hidden || [])]
    },
    pinnedOutputs: structuredClone(cfg.pinnedOutputs || {}),
    projectRepos: { ...(cfg.projectRepos || {}) }
  };
  // Written only when off, so repos that never mention broadcasts don't change.
  if (cfg.broadcastsEnabled === false) out.broadcasts = { enabled: false };
  // Activity is for everyone, with every type, unless an Admin narrowed it: written only then.
  const hiddenTypes = cleanActivityTypes(cfg.activityHiddenTypes);
  if (cfg.activityAdminsOnly === true || hiddenTypes.length) {
    out.activity = { ...(cfg.activityAdminsOnly === true ? { adminsOnly: true } : {}), ...(hiddenTypes.length ? { hiddenTypes } : {}) };
  }
  // Cards: written only when turned off or when the team has some on everyone's Home.
  const teamPins = cleanPins(cfg.cards?.teamPins);
  if (cfg.cards?.enabled === false || teamPins.length) out.cards = { ...(cfg.cards?.enabled === false ? { enabled: false } : {}), ...(teamPins.length ? { teamPins } : {}) };
  // Live architecture links in IBM Cloud project descriptions: written only when an Admin turned them on.
  // The self-destruct timer policy: written only when it differs from the defaults.
  const eph = ephemeralPolicy(cfg);
  if (JSON.stringify(eph) !== JSON.stringify(ephemeralPolicy({}))) out.ephemeral = eph;
  // Allowed resource groups for deploys: written only when an Admin picked some (empty = Workplane's own group).
  const groups = cleanGroupList(cfg.deploy?.allowedResourceGroups);
  if (groups.length) out.deploy = { allowedResourceGroups: groups };
  // Notifications routing: written only when it differs from the defaults. Webhook URLs and secrets are never here.
  const notif = sanitizeNotifications(cfg.notifications);
  if (canonical(notif) !== canonical(sanitizeNotifications({}))) out.notifications = notif;
  // Agent actions: written only when they differ from the defaults (off).
  const agents = agentsJsonFromConfig(cfg);
  if (agents) out.agents = agents;
  // Likewise MCP: written only when something is turned off.
  const scopeOff = Object.entries(cfg.mcpScope || {}).filter(([, v]) => v === false);
  const oauthDays = Number.isInteger(cfg.mcpOauthMaxSessionDays) && cfg.mcpOauthMaxSessionDays !== 30 ? cfg.mcpOauthMaxSessionDays : null;
  if (cfg.mcpEnabled === false || cfg.mcpUserTokensEnabled === false || cfg.mcpOauthEnabled === false || oauthDays || scopeOff.length) {
    out.mcp = {
      enabled: cfg.mcpEnabled !== false,
      ...(cfg.mcpUserTokensEnabled === false ? { userTokens: false } : {}),
      ...(cfg.mcpOauthEnabled === false ? { oauthEnabled: false } : {}),
      ...(oauthDays ? { oauthMaxSessionDays: oauthDays } : {}),
      scope: Object.fromEntries(['projects', 'notes', 'skills', 'diagrams'].map((k) => [k, cfg.mcpScope?.[k] !== false]))
    };
  }
  return out;
}

/** A config patch (for sanitizeConsoleConfig) from a validated console.json. */
export function configPatchFromConsoleJson(json, currentCfg = {}) {
  const patch = { title: json.title };
  if (json.brand) {
    if (json.brand.icon) patch.brandIcon = json.brand.icon;
    patch.brandIconChosen = true;
    // An uploaded logo can't live in the repo; keep it when the repo still asks for the custom logo.
    const keepUploaded = json.brand.icon === 'custom' && !json.brand.customIconUrl && String(currentCfg.customBrandIconUrl || '').startsWith('data:');
    patch.customBrandIconUrl = keepUploaded ? currentCfg.customBrandIconUrl : json.brand.customIconUrl || '';
    patch.theme = json.brand.theme || DEFAULT_THEME;
    patch.iconPack = normalizeIconPack(json.brand.iconPack);
    patch.fonts = normalizeFonts(json.brand.fonts || {});
    // A theme without colors of its own takes the theme's colors.
    if (json.brand.tokens) patch.tokens = json.brand.tokens;
    else if (json.brand.theme) patch.tokens = { ...themeTokens(json.brand.theme), shared: { ...(currentCfg.tokens?.shared || {}), ...themeShared(json.brand.theme) } };
  }
  if (json.assistant) {
    if (typeof json.assistant.enabled === 'boolean') patch.aiEnabled = json.assistant.enabled;
    if (typeof json.assistant.attachments === 'boolean') patch.aiAttachments = json.assistant.attachments;
    if (json.assistant.name) patch.assistantName = json.assistant.name;
    if (json.assistant.subtitle) patch.assistantSubtitle = json.assistant.subtitle;
    if (json.assistant.icon) patch.assistantIcon = json.assistant.icon;
    patch.aiModelId = json.assistant.model || '';
    const keepUploaded = json.assistant.icon === 'custom' && !json.assistant.customIconUrl && String(currentCfg.customAssistantIconUrl || '').startsWith('data:');
    patch.customAssistantIconUrl = keepUploaded ? currentCfg.customAssistantIconUrl : json.assistant.customIconUrl || '';
  }
  if (json.aiMonthlyTokensPerPerson !== undefined) patch.aiMonthlyTokensPerPerson = json.aiMonthlyTokensPerPerson;
  if (typeof json.sampleData === 'boolean') patch.sampleData = json.sampleData;
  if (typeof json.aiAllowanceRequests === 'boolean') patch.aiAllowanceRequests = json.aiAllowanceRequests;
  patch.notesMode = json.notesMode === 'admins' ? 'admins' : 'everyone';
  patch.broadcastsEnabled = json.broadcasts?.enabled !== false;
  patch.activityAdminsOnly = json.activity?.adminsOnly === true;
  patch.activityHiddenTypes = cleanActivityTypes(json.activity?.hiddenTypes);
  patch.cards = { enabled: json.cards?.enabled !== false, teamPins: cleanPins(json.cards?.teamPins) };
  patch.agents = sanitizeAgentsPolicy(json.agents || {}, {});
  patch.notifications = sanitizeNotifications(json.notifications || {});
  patch.mcpEnabled = json.mcp?.enabled !== false;
  if (typeof json.mcp?.userTokens === 'boolean') patch.mcpUserTokensEnabled = json.mcp.userTokens;
  patch.mcpOauthEnabled = json.mcp?.oauthEnabled !== false;
  patch.mcpOauthMaxSessionDays = Number.isInteger(json.mcp?.oauthMaxSessionDays) ? json.mcp.oauthMaxSessionDays : 30;
  patch.mcpScope = Object.fromEntries(['projects', 'notes', 'skills', 'diagrams'].map((k) => [k, json.mcp?.scope?.[k] !== false]));
  if (json.apps) patch.apps = json.apps;
  if (json.shortcuts) patch.shortcuts = json.shortcuts;
  patch.statusPulse = { ciAlerts: json.statusPulse?.ciAlerts !== false, repoAlerts: json.statusPulse?.repoAlerts !== false };
  patch.ephemeral = ephemeralPolicy({ ephemeral: json.ephemeral || {} });
  patch.deploy = { allowedResourceGroups: cleanGroupList(json.deploy?.allowedResourceGroups) };
  if (json.homeLayout) patch.homeLayout = json.homeLayout;
  if (json.skillLabels) patch.skillLabels = json.skillLabels;
  if (Array.isArray(json.skillOrder)) patch.skillOrder = json.skillOrder;
  patch.pinnedOutputs = json.pinnedOutputs || {};
  patch.projectRepos = json.projectRepos || {};
  return patch;
}

export function catalogJsonFromState(catalogSpec = {}, teamCatalogDAs = []) {
  return {
    prune: Boolean(catalogSpec.prune),
    offerings: (catalogSpec.offerings || []).map((o) => ({ ...o })),
    ibmArchitectures: (teamCatalogDAs || []).map((d) => {
      const entry = { id: d.id, name: d.name, label: d.label || d.name };
      if (d.description) entry.description = d.description;
      if (d.category) entry.category = d.category;
      if (isHttpsUrl(d.consoleUrl)) entry.consoleUrl = d.consoleUrl;
      if (d.ephemeral === true) entry.ephemeral = true;
      if (d.source === 'community') entry.source = 'community';
      if (d.variation?.name) {
        entry.variation = d.variation.label || d.variation.name;
        if (d.templateLabel) entry.templateLabel = d.templateLabel;
      }
      // Where it was imported from (not for a template found by name: it's looked up again), the version the team is on and the team's settings for it.
      if (d.upstream?.catalogId && d.upstream?.offeringId && !isFoundByName(d, d.upstream.catalogId)) {
        entry.catalogId = d.upstream.catalogId;
        entry.offeringId = d.upstream.offeringId;
      }
      const version = d.updating?.version || d.version || d.targetVersion;
      if (version) entry.version = version;
      if (d.team && (Object.keys(d.team.defaults || {}).length || d.team.hidden?.length || d.team.locked?.length || d.team.note || typeof d.team.oneClick === 'boolean')) {
        entry.team = { ...d.team, ...(d.team.note ? { note: scrubEmails(d.team.note) } : {}) };
      }
      return entry;
    })
  };
}

/** Never let an email address into notes written to the repo by accident of an author line. */
export function scrubEmails(text) {
  return String(text || '').replace(EMAIL_RE, '[email removed]');
}

export function notesToMarkdown(notes) {
  const title = String(notes?.title || 'Team notes').trim() || 'Team notes';
  const body = String(notes?.markdown || '').replace(/\s+$/, '');
  return `# ${title}\n\n${body}${body ? '\n' : ''}`;
}

export function notesFromMarkdown(text) {
  const raw = String(text || '').replace(/\r\n/g, '\n');
  const m = raw.match(/^#\s+(.+)\n?/);
  if (!m) return { title: 'Team notes', markdown: raw.trim() };
  return { title: m[1].trim().slice(0, 120), markdown: raw.slice(m[0].length).replace(/^\n+/, '').replace(/\s+$/, '') };
}

export function buildReadme({ repoPath = 'workplane', title = 'Workplane' } = {}) {
  return [
    `# ${title}`,
    '',
    'This folder is the configuration of a Workplane deployment, kept as code. Workplane reads it on start,',
    'whenever a push to this branch reaches its webhook, and when an Admin clicks **Sync now**.',
    '',
    '| File | What it holds |',
    '| --- | --- |',
    '| `console.json` | Title, brand (logo and colors), apps with their visibility and order, shortcuts, the AI allowance per person, status pulse preferences, pinned outputs and project repos |',
    '| `notes.md` | Team notes (the first `#` heading is the title) |',
    '| `skills/<name>/SKILL.md` | One folder per team skill; `enabled: false` in the frontmatter keeps it as a template |',
    '| `cards/<name>.json` | One file per card (a small view of Workplane data for Ask and Home); `"enabled": false` switches it off |',
    '| `catalog.json` | Team catalog offerings (https tarballs) and IBM Cloud deployable architectures. Removing an offering from the catalog needs `"prune": true` |',
    '',
    '## How changes flow',
    '',
    '- Everyday edits made in Workplane (look, apps, shortcuts, AI settings, team notes, pins, and skill and card switches) are committed here directly in the background, changing only the edited fields.',
    '- Governed changes arrive as pull requests: by default team catalog changes, team skill and card content, and rollbacks. Set `governance.prRequiredFor` in `console.json` to choose the list.',
    '- Edits made here apply to Workplane on the next push, except for a value someone changed in Workplane since the last sync: Workplane keeps that one and writes it back.',
    '- Merge a pull request to apply it. Workplane keeps using this branch until then.',
    '- To roll back, use **Settings → Repo → Roll back to this version** in Workplane, or revert the commit here.',
    '- If a file fails validation, Workplane applies nothing and keeps the last good configuration.',
    '',
    '## What never goes here',
    '',
    'Secrets, tokens, member emails and personal preferences. Team membership stays in IBM Cloud IAM access groups.',
    '',
    `To deploy a fresh Workplane from this folder, deploy it with \`team_repo\` set to this repository and \`team_repo_path = "${repoPath}"\`.`,
    ''
  ].join('\n');
}

/** Files (relative to the repo folder) for a model. */
export function filesFromModel(model, { repoPath = 'workplane' } = {}) {
  const files = new Map();
  files.set('console.json', `${JSON.stringify(model.console, null, 2)}\n`);
  files.set('notes.md', scrubEmails(notesToMarkdown(model.notes)));
  files.set('catalog.json', `${JSON.stringify(model.catalog, null, 2)}\n`);
  for (const name of Object.keys(model.skills || {}).sort()) {
    const s = model.skills[name];
    files.set(`skills/${name}/SKILL.md`, withEnabledFlag(s.content, name, s.enabled));
  }
  for (const name of Object.keys(model.cards || {}).sort()) files.set(`cards/${name}.json`, cardFileText(model.cards[name].card, model.cards[name].enabled));
  files.set('README.md', buildReadme({ repoPath, title: model.console?.title || 'Workplane' }));
  return files;
}

/**
 * Parse and validate the files of a repo folder. Returns `{ model, errors, warnings }`; the model is only
 * set when there are no errors.
 */
export function modelFromFiles(files) {
  const errors = [];
  const warnings = [];
  if (files.size > MAX_FOLDER_FILES) {
    errors.push({ file: '.', path: '/', message: `has ${files.size} files; the limit is ${MAX_FOLDER_FILES}` });
  }
  for (const [file, text] of files) {
    if (Buffer.byteLength(text, 'utf8') > MAX_REPO_FILE_BYTES) {
      errors.push({ file, path: '/', message: 'is larger than 256 KB' });
    }
  }
  const skillFiles = [...files.keys()].filter((f) => f.startsWith('skills/'));
  if (skillFiles.length > MAX_SKILL_FILES) {
    errors.push({ file: 'skills/', path: '/', message: `has ${skillFiles.length} files; the limit is ${MAX_SKILL_FILES}` });
  }

  if (!files.has('console.json')) errors.push({ file: 'console.json', path: '/', message: 'is missing' });
  const consoleRes = files.has('console.json') ? validateJsonFile('console.json', files.get('console.json'), CONSOLE_SCHEMA) : { value: null, errors: [] };
  errors.push(...consoleRes.errors);

  // notes.md and catalog.json are optional: when a file is missing (null here) the console keeps its own.
  let catalog = null;
  if (files.has('catalog.json')) {
    const res = validateJsonFile('catalog.json', files.get('catalog.json'), CATALOG_SCHEMA);
    errors.push(...res.errors);
    if (res.value) {
      catalog = { prune: Boolean(res.value.prune), offerings: res.value.offerings || [], ibmArchitectures: res.value.ibmArchitectures || [] };
      const names = new Set();
      for (const o of catalog.offerings) {
        if (names.has(o.name)) errors.push({ file: 'catalog.json', path: '/offerings', message: `lists "${o.name}" twice` });
        names.add(o.name);
      }
    }
  }

  const notes = files.has('notes.md') ? notesFromMarkdown(files.get('notes.md')) : null;

  const skills = {};
  for (const file of skillFiles) {
    const m = file.match(/^skills\/([^/]+)\/SKILL\.md$/);
    if (!m) {
      warnings.push(`${file} is not a SKILL.md and was ignored`);
      continue;
    }
    const res = validateSkillFile(m[1], files.get(file));
    errors.push(...res.errors);
    skills[m[1]] = { content: stripEnabledFlag(files.get(file)), enabled: res.enabled };
  }

  // cards/ is optional: with none at all (a repo from before cards), Workplane keeps its own.
  const cardFiles = [...files.keys()].filter((f) => f.startsWith('cards/'));
  const cards = cardFiles.length ? {} : null;
  if (cardFiles.length > CARD_LIMITS.cards) errors.push({ file: 'cards/', path: '/', message: `has ${cardFiles.length} files; the limit is ${CARD_LIMITS.cards}` });
  for (const file of cardFiles) {
    const name = file.match(/^cards\/([^/]+)\.json$/)?.[1];
    if (!name) {
      warnings.push(`${file} is not a card (cards/<name>.json) and was ignored`);
      continue;
    }
    const res = validateCardFile(name, files.get(file));
    errors.push(...res.errors);
    cards[name] = { card: res.card, enabled: res.enabled };
  }

  // Home shows chips only, so a team pin must lead to a card that has one (a starter keeps its own without a file here).
  for (const { index, card } of pinsWithoutChip(consoleRes.value?.cards?.teamPins, { ...Object.fromEntries(Object.entries(STARTER_CARDS).map(([n, c]) => [n, { card: c }])), ...Object.fromEntries(Object.entries(cards || {}).filter(([, c]) => c.card)) })) {
    errors.push({ file: 'console.json', path: `/cards/teamPins/${index}`, message: `${card} ${NO_CHIP}` });
  }

  for (const file of files.keys()) {
    // projects/ is reserved for project configuration that Workplane proposes through governedChange.
    if (!REPO_FILES.includes(file) && !file.startsWith('skills/') && !file.startsWith('cards/') && !file.startsWith('projects/')) warnings.push(`${file} is not a Workplane file and was ignored`);
  }

  if (errors.length) return { model: null, errors, warnings };
  return { model: { console: consoleRes.value, notes, skills, cards, catalog }, errors, warnings };
}

/** Which folder files differ between two file maps: `[{ path, content|null }]` (null = delete). */
export function diffFiles(before, after) {
  const changes = [];
  for (const [p, content] of after) {
    if (before.get(p) !== content) changes.push({ path: p, content });
  }
  for (const p of before.keys()) {
    if (!after.has(p)) changes.push({ path: p, content: null });
  }
  return changes.sort((a, b) => a.path.localeCompare(b.path));
}

/** Human summary of which sections a set of changed files touches. */
export function sectionsForChanges(changes) {
  const sections = new Set();
  for (const c of changes) {
    if (c.path === 'console.json') sections.add('config');
    else if (c.path === 'notes.md') sections.add('notes');
    else if (c.path === 'catalog.json') sections.add('catalog');
    else if (c.path.startsWith('skills/')) sections.add('skills');
    else if (c.path.startsWith('cards/')) sections.add('cards');
  }
  return [...sections].sort();
}

/** notes.md text for a notes record (what the repo holds). */
export function notesText(notes) {
  return scrubEmails(notesToMarkdown(notes));
}

/**
 * The change categories between two models: console.json fields by CONSOLE_FIELD_CATEGORY, `notes`,
 * `catalog`, `skills-content` (a skill added, removed or rewritten) and `skills-toggle` (only `enabled`), and the same
 * pair for cards.
 */
export function changedCategories(before, after) {
  const out = new Set();
  for (const [field, cat] of Object.entries(CONSOLE_FIELD_CATEGORY)) {
    if (canonical(before.console?.[field]) !== canonical(after.console?.[field])) out.add(cat);
  }
  if (notesText(before.notes) !== notesText(after.notes)) out.add('notes');
  if (canonical(before.catalog) !== canonical(after.catalog)) out.add('catalog');
  const a = before.skills || {};
  const b = after.skills || {};
  for (const name of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (!a[name] || !b[name] || stripEnabledFlag(a[name].content) !== stripEnabledFlag(b[name].content)) out.add('skills-content');
    else if (Boolean(a[name].enabled) !== Boolean(b[name].enabled)) out.add('skills-toggle');
  }
  const x = before.cards || {};
  const y = after.cards || {};
  for (const name of new Set([...Object.keys(x), ...Object.keys(y)])) {
    if (!x[name] || !y[name] || canonical(x[name].card) !== canonical(y[name].card)) out.add('cards-content');
    else if (Boolean(x[name].enabled) !== Boolean(y[name].enabled)) out.add('cards-toggle');
  }
  return [...out].sort();
}

/**
 * console.json text with only the fields that differ between `before` and `after` written onto the repo's
 * current file, so unrelated edits made on GitHub are kept. An unreadable repo file is replaced.
 */
export function mergeConsoleJson(repoText, before, after) {
  let json = null;
  try {
    json = repoText ? JSON.parse(repoText) : null;
  } catch {
    json = null;
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) return `${JSON.stringify(after, null, 2)}\n`;
  for (const key of new Set([...Object.keys(before || {}), ...Object.keys(after || {})])) {
    if (key === 'governance' || canonical(before?.[key]) === canonical(after?.[key])) continue;
    if (after[key] === undefined) delete json[key];
    else json[key] = structuredClone(after[key]);
  }
  return `${JSON.stringify(json, null, 2)}\n`;
}
