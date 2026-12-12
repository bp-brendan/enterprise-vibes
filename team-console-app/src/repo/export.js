/**
 * Converts between the console's stored state, a plain "repo model" and the files in the repo folder.
 *
 * Model: { console, notes: { title, markdown }, skills: { [name]: { content, enabled } }, catalog: { prune, offerings, ibmArchitectures } }
 *
 * Only team configuration goes into the repo: never secrets, tokens, member emails, AI usage or anyone's
 * personal preferences. Uploaded (data:) images stay in the console; the repo only holds https URLs.
 */
import {
  CATALOG_SCHEMA,
  CONSOLE_SCHEMA,
  MAX_FOLDER_FILES,
  MAX_REPO_FILE_BYTES,
  MAX_SKILL_FILES,
  isHttpsUrl,
  stripEnabledFlag,
  validateJsonFile,
  validateSkillFile,
  withEnabledFlag
} from './schemas.js';

export const REPO_FILES = ['console.json', 'notes.md', 'catalog.json', 'README.md'];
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
      tokens: {
        light: { ...(cfg.tokens?.light || {}) },
        dark: { ...(cfg.tokens?.dark || {}) },
        shared: { ...(cfg.tokens?.shared || {}) }
      }
    },
    assistant: {
      enabled: cfg.aiEnabled !== false,
      name: cfg.assistantName || 'Teamspace',
      icon: cfg.assistantIcon || 'spark',
      customIconUrl: httpsOrEmpty(cfg.customAssistantIconUrl)
    },
    aiMonthlyTokensPerPerson: Number.isInteger(cfg.aiMonthlyTokensPerPerson) ? cfg.aiMonthlyTokensPerPerson : 30000,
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
      if (a.statusUrl) app.statusUrl = a.statusUrl;
      if (a.statusComponent) app.statusComponent = a.statusComponent;
      if (Array.isArray(a.statusKeywords) && a.statusKeywords.length) app.statusKeywords = [...a.statusKeywords];
      return app;
    }),
    shortcuts: (cfg.shortcuts || []).map((s) => ({ id: s.id, label: s.label, url: s.url, adminOnly: Boolean(s.adminOnly) })),
    statusPulse: {
      ciAlerts: cfg.statusPulse?.ciAlerts !== false,
      repoAlerts: cfg.statusPulse?.repoAlerts !== false
    },
    pinnedOutputs: structuredClone(cfg.pinnedOutputs || {}),
    projectRepos: { ...(cfg.projectRepos || {}) }
  };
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
    if (json.brand.tokens) patch.tokens = json.brand.tokens;
  }
  if (json.assistant) {
    if (typeof json.assistant.enabled === 'boolean') patch.aiEnabled = json.assistant.enabled;
    if (json.assistant.name) patch.assistantName = json.assistant.name;
    if (json.assistant.icon) patch.assistantIcon = json.assistant.icon;
    const keepUploaded = json.assistant.icon === 'custom' && !json.assistant.customIconUrl && String(currentCfg.customAssistantIconUrl || '').startsWith('data:');
    patch.customAssistantIconUrl = keepUploaded ? currentCfg.customAssistantIconUrl : json.assistant.customIconUrl || '';
  }
  if (json.aiMonthlyTokensPerPerson !== undefined) patch.aiMonthlyTokensPerPerson = json.aiMonthlyTokensPerPerson;
  if (json.apps) patch.apps = json.apps;
  if (json.shortcuts) patch.shortcuts = json.shortcuts;
  patch.statusPulse = { ciAlerts: json.statusPulse?.ciAlerts !== false, repoAlerts: json.statusPulse?.repoAlerts !== false };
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
      return entry;
    })
  };
}

/** Never let an email address into notes written to the repo by accident of an author line. */
export function scrubEmails(text) {
  return String(text || '').replace(EMAIL_RE, '[email removed]');
}

export function notesToMarkdown(notes) {
  const title = String(notes?.title || 'Team Notes').trim() || 'Team Notes';
  const body = String(notes?.markdown || '').replace(/\s+$/, '');
  return `# ${title}\n\n${body}${body ? '\n' : ''}`;
}

export function notesFromMarkdown(text) {
  const raw = String(text || '').replace(/\r\n/g, '\n');
  const m = raw.match(/^#\s+(.+)\n?/);
  if (!m) return { title: 'Team Notes', markdown: raw.trim() };
  return { title: m[1].trim().slice(0, 120), markdown: raw.slice(m[0].length).replace(/^\n+/, '').replace(/\s+$/, '') };
}

export function buildReadme({ repoPath = 'teamspace', title = 'Teamspace' } = {}) {
  return [
    `# ${title}`,
    '',
    'This folder is the configuration of a Teamspace deployment, kept as code. Teamspace reads it on start,',
    'whenever a push to this branch reaches its webhook, and when an Admin clicks **Sync now**.',
    '',
    '| File | What it holds |',
    '| --- | --- |',
    '| `console.json` | Title, brand (logo and colours), apps with their visibility and order, shortcuts, the AI allowance per person, Status Pulse preferences, pinned outputs and project repos |',
    '| `notes.md` | Team Notes (the first `#` heading is the title) |',
    '| `skills/<name>/SKILL.md` | One folder per Team Skill; `enabled: false` in the frontmatter keeps it as a template |',
    '| `catalog.json` | Team Catalog offerings (https tarballs) and IBM Cloud deployable architectures. Removing an offering from the catalog needs `"prune": true` |',
    '',
    '## How changes flow',
    '',
    '- Edits made in Teamspace arrive here as pull requests (or direct commits, depending on the sync mode).',
    '- Team Notes and pinned outputs follow Teamspace: edits there are committed here directly, and edits to them here only take effect on a Teamspace with none.',
    '- Merge a pull request to apply it. Teamspace keeps using this branch until then.',
    '- To roll back, use **Settings → Repo → Roll back to this version** in Teamspace, or revert the commit here.',
    '- If a file fails validation, Teamspace applies nothing and keeps the last good configuration.',
    '',
    '## What never goes here',
    '',
    'Secrets, tokens, member emails and personal preferences. Team membership stays in IBM Cloud IAM access groups.',
    '',
    `To deploy a fresh Teamspace from this folder, deploy it with \`team_repo\` set to this repository and \`team_repo_path = "${repoPath}"\`.`,
    ''
  ].join('\n');
}

/** Files (relative to the repo folder) for a model. */
export function filesFromModel(model, { repoPath = 'teamspace' } = {}) {
  const files = new Map();
  files.set('console.json', `${JSON.stringify(model.console, null, 2)}\n`);
  files.set('notes.md', scrubEmails(notesToMarkdown(model.notes)));
  files.set('catalog.json', `${JSON.stringify(model.catalog, null, 2)}\n`);
  for (const name of Object.keys(model.skills || {}).sort()) {
    const s = model.skills[name];
    files.set(`skills/${name}/SKILL.md`, withEnabledFlag(s.content, name, s.enabled));
  }
  files.set('README.md', buildReadme({ repoPath, title: model.console?.title || 'Teamspace' }));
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

  for (const file of files.keys()) {
    if (!REPO_FILES.includes(file) && !file.startsWith('skills/')) warnings.push(`${file} is not a Teamspace file and was ignored`);
  }

  if (errors.length) return { model: null, errors, warnings };
  return { model: { console: consoleRes.value, notes, skills, catalog }, errors, warnings };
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
  }
  return [...sections].sort();
}
