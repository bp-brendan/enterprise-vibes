import { applyDirectAppLinks } from './appLinks.js';
/**
 * One compact, shared picture of the workspace for everything an AI reads: the Ask assistant's
 * system prompt, AGENTS.md / WORKSPACE.md (and so the Agent Kit) and the MCP tools.
 *
 * Personal details (which Available apps someone pinned, their Home order) appear only when `prefs`
 * is passed, which callers do for a signed-in person and never for an MCP token. Nothing here
 * includes secrets, tokens or member emails.
 */
import { activityHeadline, activitySource } from '../public/activityText.js';
import { activityTypes } from '../public/activityTypes.js';
import { isStarterOrEmptyNotes } from '../public/starterNotes.js';
import { stateLabel } from './services/ibmProjects.js';

export const VISIBILITY_LABELS = {
  included: "Included (on everyone's Home)",
  available: 'Available (people can pin it to Home)',
  excluded: 'Excluded (not used by this team; do not recommend)'
};

export function appVisibility(app) {
  const v = String(app?.visibility || '').trim().toLowerCase();
  if (v === 'available' || v === 'optional') return 'available';
  if (v === 'excluded' || v === 'hidden') return 'excluded';
  return 'included';
}

/** Apps for agents: name, URL and team visibility; with `prefs`, also this person's pins and Home order. */
export function describeApps(apps = [], prefs = null) {
  const pinned = new Set(prefs?.optionalAppIds || []);
  const list = (apps || []).map((a) => {
    const visibility = appVisibility(a);
    const item = { id: a.id, name: a.name, url: a.url, visibility, teamVisibility: VISIBILITY_LABELS[visibility] };
    if (a.description) item.description = a.description;
    if (prefs && visibility === 'available') item.pinnedByYou = pinned.has(a.id);
    return item;
  });
  if (!prefs) return { apps: list };
  const home = list.filter((a) => a.visibility === 'included' || a.pinnedByYou);
  const order = Array.isArray(prefs.appOrder) ? prefs.appOrder : [];
  const rank = (id) => {
    const i = order.indexOf(id);
    return i === -1 ? order.length : i;
  };
  const homeOrder = home
    .map((a, i) => ({ a, i }))
    .sort((x, y) => rank(x.a.id) - rank(y.a.id) || x.i - y.i)
    .map(({ a }) => a.name);
  return { apps: list, homeOrder };
}

/** Pinned outputs first, then the rest, capped; `more` says how many were left out. */
export function projectOutputs(project, pinnedKeys = [], cap = 6) {
  const pinned = new Set(pinnedKeys);
  const outs = [...(project?.outputs || [])].sort((x, y) => Number(pinned.has(y.key)) - Number(pinned.has(x.key)));
  return {
    outputs: outs.slice(0, cap).map((o) => ({ key: o.key, value: o.value, pinned: pinned.has(o.key) })),
    more: Math.max(0, outs.length - cap)
  };
}

function repoForProject(project, consoleConfig) {
  const map = consoleConfig?.projectRepos || {};
  return map[project.id] || map[project.name] || project.repo || '';
}

function ciText(ci) {
  if (!ci) return '';
  return `CI ${ci.conclusion || ci.status || 'unknown'}${ci.branch ? ` on ${ci.branch}` : ''}`;
}

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const TOKEN_RE = /\b(?:tc_mcp|ev_agent|ev_deploy)_[A-Za-z0-9_-]+|\bgh[pousr]_[A-Za-z0-9]{20,}/g;

/** Agents never see member emails or tokens, wherever they turn up (actors, details, broadcasts, notes). */
export function redactForAgents(text) {
  return String(text ?? '').replace(TOKEN_RE, '[token hidden]').replace(EMAIL_RE, '[email hidden]');
}

/** Per-section caps, so a busy workspace still fits the watsonx.ai Lite allowance. */
export const SECTION_CAPS = { resourceProjects: 6, resourcesPerProject: 6, activity: 10, ibmStatus: 6, attention: 10, catalog: 30 };

function when(iso) {
  const d = new Date(iso || '');
  return Number.isFinite(d.getTime()) ? `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC` : '';
}

function ageText(seconds) {
  const s = Number(seconds) || 0;
  return s < 90 ? `${s}s` : `${Math.round(s / 60)} min`;
}

function truncate(text, max) {
  const s = String(text || '').trim();
  return s.length > max ? `${s.slice(0, max).trimEnd()}…` : s;
}

/**
 * Markdown sections describing the workspace. `sections` picks what to include; `projectDetail: false`
 * gives a one-line project summary instead of outputs (used to keep chat prompts small).
 */
export function buildTeamContextMd({
  consoleConfig = {},
  projects = [],
  catalog = {},
  statusPulse = {},
  skills = [],
  notes = null,
  repo = null,
  projectCi = {},
  prefs = null,
  broadcast = null,
  workspace = null,
  recentActivity = [],
  resources = {},
  ibmStatus = null,
  projectsUnavailable = '',
  sections = ['apps', 'shortcuts', 'projects', 'resources', 'attention', 'ibmstatus', 'catalog', 'skills', 'notes', 'repo', 'workspace', 'fleet', 'activity'],
  projectDetail = true,
  outputsPerProject = 6,
  notesLimit = 1500,
  diagrams = true
} = {}) {
  let diagramCount = 0;
  const diagramLines = (list = [], indent = '  ') => {
    diagramCount += list.length;
    if (!diagrams) return [];
    return list.map((d) => `${indent}- Diagram: ${d.caption || 'Architecture'} (${d.url})${d.description ? `: ${truncate(d.description, 240)}` : ''}`);
  };
  const want = new Set(sections);
  const out = [];

  // An Admin's broadcast shared with AI comes first: it's what the team most needs to know right now.
  if (broadcast) {
    out.push(
      '## Team broadcast (from an Admin)',
      `- [${broadcast.label || broadcast.severity}] ${broadcast.text}${broadcast.runbookUrl ? ` · Runbook: ${broadcast.runbookUrl}` : ''}`,
      // Spelled out so triage skills file it under the right heading: a Warning is Yellow, never Red.
      `- Triage: ${{ red_alert: 'counts as RED', warning: 'counts as YELLOW (not red)', info: 'informational; not red or yellow' }[broadcast.severity] || 'informational; not red or yellow'}.`,
      `- Posted by ${broadcast.postedBy || 'an Admin'} at ${broadcast.postedAt}${broadcast.expiresAt ? `, until ${broadcast.expiresAt}` : ', until cleared'}.`,
      ''
    );
  }

  if (want.has('apps')) {
    const { apps, homeOrder } = describeApps(applyDirectAppLinks(consoleConfig.apps, { region: workspace?.region }), prefs);
    out.push('## Apps', `Team visibility: Included = on everyone's Home; Available = can be pinned; Excluded = not used, don't recommend.`);
    for (const a of apps) {
      const mine = a.pinnedByYou === true ? ' · pinned by you' : '';
      const label = a.visibility === 'included' ? 'Included' : a.visibility === 'available' ? 'Available' : 'Excluded';
      out.push(`- ${a.name} [${label}${mine}]: ${a.url}`);
    }
    if (!apps.length) out.push('- No apps configured.');
    if (homeOrder) out.push(`Your Home order: ${homeOrder.join(', ') || '(empty)'}`);
    out.push('');
  }

  if (want.has('shortcuts')) {
    const shortcuts = (consoleConfig.shortcuts || []).filter((s) => !s.adminOnly);
    if (shortcuts.length) {
      out.push('## Shortcuts', ...shortcuts.map((s) => `- ${s.label}: ${s.url}`), '');
    }
  }

  if (want.has('projects')) {
    out.push('## Projects');
    if (projectsUnavailable) out.push(`- IBM Cloud Projects unavailable right now (${truncate(projectsUnavailable, 120)}).`);
    else if (!projects.length) out.push('- No IBM Cloud Projects yet.');
    if (projects.length && !projectDetail) {
      out.push(`- ${projects.map((p) => `${p.name} (${p.region}, ${p.statusLabel || p.status || 'unknown'})`).join('; ')}`);
      out.push('- Ask about projects or outputs for details (or use the list_projects_and_exports MCP tool).');
    } else {
      for (const p of projects) {
        const repoName = repoForProject(p, consoleConfig);
        const ci = ciText(projectCi?.[p.id]?.ci);
        const repoBit = repoName ? ` · repo ${repoName}${ci ? ` (${ci})` : ''}` : '';
        const timerBit = p.expiresAt && !p.selfDestruct?.tornDownAt ? `, self-destructs ${p.expiresAt}` : p.selfDestruct?.tornDownAt ? ', torn down by its self-destruct timer' : '';
        out.push(`- **${p.name}** (${p.region}, ${p.statusLabel || p.status || 'unknown'}, ${p.configCount ?? 0} configs${timerBit})${repoBit}${p.consoleUrl ? ` · ${p.consoleUrl}` : ''}`);
        for (const n of (p.needsAttentionState || []).slice(0, 3)) {
          const msg = String(n?.message || n?.event_id || '').trim();
          if (msg) out.push(`  - Attention: ${truncate(msg, 180)}`);
        }
        const { outputs, more } = projectOutputs(p, consoleConfig.pinnedOutputs?.[p.id] || [], outputsPerProject);
        for (const o of outputs) out.push(`  - \`${o.key}\`: \`${truncate(o.value, 160)}\`${o.pinned ? ' (pinned)' : ''}`);
        if (more) out.push(`  - …${more} more (get_project_outputs)`);
        for (const a of p.architectures || []) {
          if (!a.da) continue;
          out.push(`  - Config ${a.configName || ''} deployed from ${a.da.name}${a.da.version ? ` ${a.da.version}` : ''}${a.da.catalogUrl ? ` (${a.da.catalogUrl})` : ''}`);
          out.push(...diagramLines(a.da.diagrams, '    '));
        }
      }
    }
    out.push('');
  }

  if (want.has('resources') && projects.length) {
    const lines = [];
    for (const p of projects.slice(0, SECTION_CAPS.resourceProjects)) {
      const r = resources?.[p.id];
      if (!r) continue;
      if (r.unavailable) {
        lines.push(`- **${p.name}**: resources unavailable right now.`);
        continue;
      }
      for (const c of r.configs || []) {
        const last = c.lastDeploy ? `, last deploy ${c.lastDeploy.result || 'unknown'}${c.lastDeploy.at ? ` ${when(c.lastDeploy.at) || c.lastDeploy.at}` : ''}` : '';
        lines.push(`- **${p.name}** / ${c.name} (${stateLabel(c.state)}${last})`);
        for (const n of (c.needsAttention || []).slice(0, 2)) lines.push(`  - Attention: ${truncate(n, 160)}`);
        if (c.resourcesUnavailable) {
          lines.push('  - Resources unavailable right now.');
          continue;
        }
        const list = c.resources || [];
        for (const res of list.slice(0, SECTION_CAPS.resourcesPerProject)) lines.push(`  - ${res.type} \`${res.name}\` (${res.region}, ${res.status})`);
        const more = Math.max(c.resourceCount || list.length, list.length) - Math.min(list.length, SECTION_CAPS.resourcesPerProject);
        if (more > 0) lines.push(`  - …${more} more (get_project_resources)`);
        if (!list.length) lines.push('  - No deployed resources.');
      }
    }
    if (projects.length > SECTION_CAPS.resourceProjects) lines.push(`- …${projects.length - SECTION_CAPS.resourceProjects} more projects (get_project_resources).`);
    if (lines.length) out.push('## Deployed resources', ...lines, '');
  }

  if (want.has('attention')) {
    const blocks = (statusPulse?.blocks || []).filter((b) => b.tone && b.tone !== 'green' && b.tone !== 'neutral');
    const lines = blocks.map((b) => `- [${String(b.tone).toUpperCase()}] ${b.badge}: ${b.text}`);
    const seenText = new Set(blocks.map((b) => b.text));
    for (const st of Object.values(statusPulse?.appStatuses || {})) {
      if (st?.title && !seenText.has(st.title)) {
        seenText.add(st.title);
        lines.push(`- [${String(st.tone || 'yellow').toUpperCase()}] ${st.label || 'App Status'}: ${st.title}`);
      }
    }
    out.push('## Needs attention (status pulse)', ...(lines.length ? lines.slice(0, SECTION_CAPS.attention) : [statusPulse?.counts?.healthy ? '- Nothing pending; all healthy.' : '- Nothing pending. No project is deployed.']), '');
  }

  if (want.has('ibmstatus') && ibmStatus) {
    out.push('## IBM Cloud status');
    if (!ibmStatus.available) out.push(`- Unavailable: ${ibmStatus.reason || 'the status feed could not be read'}.`);
    else {
      out.push(`- From the IBM Cloud status feed, cached ${ageText(ibmStatus.ageSeconds)} ago.`);
      const list = (ibmStatus.notices || []).slice(0, SECTION_CAPS.ibmStatus);
      for (const n of list) {
        const affects = n.affects?.length ? ` · affects ${n.affects.map((a) => `${a.project}, ${a.region}`).join('; ')}` : '';
        out.push(`- [${n.kind}] ${n.title}${n.regions?.length ? ` (${n.regions.join(', ')})` : ''}${n.publishedAt ? ` · ${when(n.publishedAt)}` : ''}${affects} · ${n.url}`);
      }
      if (!list.length) out.push('- No active incidents or maintenance.');
      const hidden = (ibmStatus.unrelatedHidden || 0) + Math.max(0, (ibmStatus.notices || []).length - list.length);
      if (hidden) out.push(`- …${hidden} more notices unrelated to team projects (get_ibm_cloud_status).`);
    }
    out.push('');
  }

  if (want.has('catalog')) {
    const ibmIds = new Set((consoleConfig.teamCatalogDAs || []).map((d) => String(d.id || d.name).toLowerCase()));
    const items = catalog?.privateOfferings || [];
    out.push('## Team catalog');
    if (!items.length) out.push('- Empty.');
    for (const o of items.slice(0, 30)) {
      const kind = o.source === 'community' ? 'community architecture' : ibmIds.has(String(o.id || o.name).toLowerCase()) ? 'IBM architecture' : 'offering';
      // A private offering Workplane can't deploy says what it is, so nobody is told to start it.
      const blocked = o.deployable === false ? `, ${o.productTypeLabel || 'other type'}, can't be deployed from Workplane` : '';
      const meta = [o.version, o.variations?.length ? `variations: ${o.variations.join(', ')}` : ''].filter(Boolean).join('; ');
      out.push(`- **${o.label || o.name}** [${kind}${blocked}${o.oneClick ? ', one click deploy' : ''}]${meta ? ` (${meta})` : ''}${o.description ? `: ${truncate(o.description, 160)}` : ''}${o.consoleUrl ? ` · ${o.consoleUrl}` : ''}`);
      out.push(...diagramLines(o.diagrams));
    }
    out.push('');
  }
  if (!diagrams && diagramCount) out.push(`Architecture diagrams: ${diagramCount} available (ask about architecture for captions and links).`, '');

  if (want.has('skills')) {
    out.push('## Enabled team skills', ...(skills.length ? skills.map((s) => `- ${s.name}: ${truncate(s.summary || 'Team skill', 140)}`) : ['- None enabled.']), '');
  }

  if (want.has('notes')) {
    // The untouched starter example is UI only; Ask and agents see "No team notes yet."
    const md = isStarterOrEmptyNotes(notes?.markdown) ? '' : String(notes?.markdown || '').trim();
    const heading = notes?.heading && !/^team notes$/i.test(notes.heading) ? `Team notes (${notes.heading})` : 'Team notes';
    out.push(`## ${heading}`);
    if (notes?.title) out.push(`### ${notes.title}`);
    out.push(md ? truncate(md, notesLimit) : '_No team notes yet._');
    if (md.length > notesLimit) out.push('_(Truncated; the get_team_notes MCP tool has the full text.)_');
    out.push('');
  }

  if (want.has('workspace') && workspace) {
    const parts = [];
    if (workspace.region) parts.push(`region ${workspace.region}`);
    if (Number.isFinite(workspace.teamCount) && workspace.teamCount > 0) parts.push(`${workspace.teamCount} members (${workspace.adminCount || 0} admins)`);
    parts.push(`MCP ${workspace.mcpEnabled !== false ? 'on' : 'off'}`);
    if (workspace.aiModelId) parts.push(`Ask model ${workspace.aiModelId}`);
    out.push('## Workspace posture', `- ${parts.join(' · ')}`, '');
  }

  if (want.has('fleet') && consoleConfig.fleetPolicy?.lockedFields?.length) {
    out.push('## Fleet policy', `- The Platform Team locked: ${consoleConfig.fleetPolicy.lockedFields.slice(0, 12).join(', ')}. Admins can't change these here.`, '');
  }

  if (want.has('activity')) {
    if (recentActivity === null) out.push('## Recent team changes', '- Activity log unavailable right now.', '');
    else if (Array.isArray(recentActivity) && recentActivity.length) {
      out.push('## Recent team changes (newest first)');
      for (const e of recentActivity.slice(0, SECTION_CAPS.activity)) {
        out.push(`- ${when(e.at) ? `${when(e.at)} · ` : ''}${e.actor || 'Workplane'}: ${truncate(e.detail || e.action, 160)}`);
      }
      if (recentActivity.length > SECTION_CAPS.activity) out.push(`- …${recentActivity.length - SECTION_CAPS.activity} more (get_recent_activity).`);
      out.push('');
    }
  }

  if (want.has('repo')) {
    out.push(
      '## Config repo',
      repo?.connected
        ? `- ${repo.repo} (branch ${repo.branch}, folder ${repo.path}/), sync mode ${repo.syncMode || 'pull-request'}${repo.folderUrl ? ` · ${repo.folderUrl}` : ''}${repo.pendingPullRequests?.length ? ` · ${repo.pendingPullRequests.length} pull request(s) awaiting review` : ''}`
        : '- Not linked.',
      ''
    );
  }

  return redactForAgents(out.join('\n').trim());
}

const ACTIVITY_AREAS = [
  { area: 'projects', re: /\b(deploy|project|undeploy|output|self-destruct|timer)/i, actions: ['deploy-config', 'export'] },
  { area: 'notes', re: /\bnotes?\b/i },
  { area: 'skills', re: /\bskills?\b/i }
];

/**
 * The MCP scope areas an Activity entry belongs to (none for team-wide changes such as broadcasts or Customize): by its
 * words, and by its Activity type, so "Changed the owner of web" is a project change without saying "project".
 */
export function activityAreas(entry) {
  const named = ACTIVITY_AREAS.find((a) => a.actions?.includes(entry?.action) || a.re.test(String(entry?.detail || '')));
  const types = activityTypes(entry);
  return [...new Set([
    ...(named ? [named.area] : []),
    ...(types.includes('projects') ? ['projects'] : []),
    ...(types.includes('notes') && !String(entry?.action).startsWith('broadcast-') ? ['notes'] : [])
  ])];
}

/** Activity entries as agents see them: no emails, newest first, only what the scope allows. */
export function activityForAgents(entries = [], { scope = null, limit = 20, since = '' } = {}) {
  const from = Date.parse(since || '') || 0;
  return (Array.isArray(entries) ? entries : [])
    .filter((e) => Date.parse(e?.at || '') > from)
    .filter((e) => !scope || activityAreas(e).every((a) => scope[a] !== false))
    .sort((a, b) => String(b.at).localeCompare(String(a.at)))
    .slice(0, limit)
    .map((e) => ({
      at: e.at,
      action: e.action,
      // The change itself as a heading ("Updated brand colors"), the same words the Activity drawer shows.
      summary: redactForAgents(activityHeadline(e)),
      source: activitySource(e),
      actor: redactForAgents(e.actor || 'Workplane'),
      detail: redactForAgents(String(e.detail || e.action).replace(/\s+/g, ' ').trim())
    }));
}
