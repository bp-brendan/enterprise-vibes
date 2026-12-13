/**
 * One compact, shared picture of the workspace for everything an AI reads: the Ask assistant's
 * system prompt, AGENTS.md / WORKSPACE.md (and so the Agent Kit) and the MCP tools.
 *
 * Personal details (which Available apps someone pinned, their Home order) appear only when `prefs`
 * is passed, which callers do for a signed-in person and never for an MCP token. Nothing here
 * includes secrets, tokens or member emails.
 */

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
    if (a.statusUrl) item.statusUrl = a.statusUrl;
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
  sections = ['apps', 'shortcuts', 'projects', 'attention', 'catalog', 'skills', 'notes', 'repo', 'workspace', 'activity'],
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
      `- Posted by ${broadcast.postedBy || 'an Admin'} at ${broadcast.postedAt}${broadcast.expiresAt ? `, until ${broadcast.expiresAt}` : ', until cleared'}.`,
      ''
    );
  }

  if (want.has('apps')) {
    const { apps, homeOrder } = describeApps(consoleConfig.apps, prefs);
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
    if (!projects.length) out.push('- No IBM Cloud Projects yet.');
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

  if (want.has('attention')) {
    const blocks = (statusPulse?.blocks || []).filter((b) => b.tone && b.tone !== 'green');
    const lines = blocks.map((b) => `- [${String(b.tone).toUpperCase()}] ${b.badge}: ${b.text}`);
    const seenText = new Set(blocks.map((b) => b.text));
    for (const st of Object.values(statusPulse?.appStatuses || {})) {
      if (st?.title && !seenText.has(st.title)) {
        seenText.add(st.title);
        lines.push(`- [${String(st.tone || 'yellow').toUpperCase()}] ${st.label || 'App Status'}: ${st.title}`);
      }
    }
    out.push('## Needs attention (Status Pulse)', ...(lines.length ? lines : ['- Nothing pending; all healthy.']), '');
  }

  if (want.has('catalog')) {
    const ibmIds = new Set((consoleConfig.teamCatalogDAs || []).map((d) => String(d.id || d.name).toLowerCase()));
    const items = catalog?.privateOfferings || [];
    out.push('## Team Catalog');
    if (!items.length) out.push('- Empty.');
    for (const o of items.slice(0, 30)) {
      const kind = ibmIds.has(String(o.id || o.name).toLowerCase()) ? 'IBM architecture' : 'offering';
      const meta = [o.version, o.variations?.length ? `variations: ${o.variations.join(', ')}` : ''].filter(Boolean).join('; ');
      out.push(`- **${o.label || o.name}** [${kind}]${meta ? ` (${meta})` : ''}${o.description ? `: ${truncate(o.description, 160)}` : ''}${o.consoleUrl ? ` · ${o.consoleUrl}` : ''}`);
      out.push(...diagramLines(o.diagrams));
    }
    out.push('');
  }
  if (!diagrams && diagramCount) out.push(`Architecture diagrams: ${diagramCount} available (ask about architecture for captions and links).`, '');

  if (want.has('skills')) {
    out.push('## Enabled Team Skills', ...(skills.length ? skills.map((s) => `- ${s.name}: ${truncate(s.summary || 'Team skill', 140)}`) : ['- None enabled.']), '');
  }

  if (want.has('notes')) {
    const md = String(notes?.markdown || '').trim();
    const heading = notes?.heading && notes.heading !== 'Team Notes' ? `Team Notes (${notes.heading})` : 'Team Notes';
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

  if (want.has('activity') && Array.isArray(recentActivity) && recentActivity.length) {
    out.push('## Recent team changes');
    for (const e of recentActivity.slice(0, 8)) {
      out.push(`- ${e.action}: ${truncate(e.detail || '', 160)} (${e.actor || 'Teamspace'})`);
    }
    out.push('');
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

  return out.join('\n').trim();
}
