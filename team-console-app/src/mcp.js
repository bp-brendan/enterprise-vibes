import { activeBroadcast, viewForAgents } from './broadcast.js';
import { VISIBILITY_LABELS, activityForAgents, describeApps } from './context.js';
import { applyDirectAppLinks } from './appLinks.js';
import { canViewActivity, hiddenActivityTypes, memberEntries } from './activityView.js';
import { eventsSince } from './skillFallback.js';
import { notesForAgents } from '../public/starterNotes.js';
import { httpError, isExposable, logError } from './errors.js';
import { clientMessage } from './platformLimits.js';
import { parseFrontmatter, skillInputs, skillTextForAgents } from './repo/schemas.js';
import { WRITE_TOOL_NAMES } from './agentActions.js';
import { toMermaid, toText } from '../public/architectureLayout.js';
import { appsForRole, configForAgents, pulseForAgents, shortcutsForRole } from './agentViews.js';
import { estimateForAgents } from '../public/costEstimate.js';

/** Templates that get a cost estimate in one list_team_catalog call. */
const MAX_ESTIMATES = 20;

/** A skill as agents see it: no UI-only frontmatter or display fields, and no Admin-only skills. */
function skillForAgents({ name, summary, bytes, enabled, content, steps }) {
  return {
    name,
    summary,
    ...(bytes !== undefined ? { bytes } : {}),
    enabled,
    // A step-by-step skill lists its step titles; get_team_skill spells the steps out in the text.
    ...(Array.isArray(steps) && steps.length ? { steps: steps.map((st) => st.title) } : {}),
    ...(content !== undefined ? { content: skillTextForAgents(content) } : {})
  };
}
async function agentSkills(store) {
  return (await store.listSkills()).filter((s) => s.visibility !== 'admin');
}
async function agentSkill(store, name) {
  const skill = await store.getSkill(name);
  if (skill.visibility === 'admin') throw Object.assign(new Error(`Skill not found: ${skill.name}`), { rpcCode: -32602 });
  return skillForAgents(skill);
}

/* ---------- Team skills as MCP prompts (prompts/list, prompts/get) ---------- */

const MAX_ARG_CHARS = 2000;

/** The prompt arguments for a skill: its `inputs:`, a `step` for step-by-step skills, and a free-text `request`. */
function promptArguments(skill) {
  const inputs = skillInputs(parseFrontmatter(skill.content || '') || {});
  const args = inputs.map((it) => ({ name: it.name, description: it.description, required: it.required }));
  const steps = Array.isArray(skill.steps) ? skill.steps : [];
  if (steps.length && !args.some((a) => a.name === 'step')) {
    const titles = steps.map((st, i) => `${i + 1}. ${st.title}`).join('; ');
    args.push({ name: 'step', description: `Run only this step, 1–${steps.length} (${titles}). Leave empty to run every step in order.`, required: false });
  }
  if (!args.some((a) => a.name === 'request')) {
    args.push({ name: 'request', description: 'What you need from this skill, in your own words (optional): a project, app, person or question to focus on.', required: false });
  }
  return args;
}

/** A prompt description for prompts/list. watsonx Orchestrate and other clients need one for every prompt. */
function promptDescription(skill) {
  const base = String(skill.summary || '').trim() || `Run the team skill "${skill.name}" from this Workplane.`;
  const steps = Array.isArray(skill.steps) ? skill.steps.length : 0;
  return `${base}${/[.!?]$/.test(base) ? '' : '.'} Team skill${steps ? `, ${steps} steps` : ''}; uses live Workplane data over MCP.`.slice(0, 1024);
}

const SCOPE_AREA_LABELS = { projects: 'projects and outputs', notes: 'team notes', diagrams: 'architecture diagrams' };

/** Which MCP scope (Admin setting mcp.scope.*) each tool and resource needs. Diagrams are a field, not a tool. */
const TOOL_SCOPE = {
  list_projects_and_exports: 'projects',
  get_project_outputs: 'projects',
  get_project_resources: 'projects',
  get_project_architecture: 'projects',
  get_team_notes: 'notes',
  list_team_skills: 'skills',
  get_team_skill: 'skills'
};
function resourceScope(uri) {
  if (uri === 'team://projects' || uri === 'team://docs/WORKSPACE.md') return 'projects';
  if (uri === 'team://notes') return 'notes';
  if (uri.startsWith('team://skills/')) return 'skills';
  return '';
}

/** The MCP scope from a console config: every area is on unless an Admin (or fleet_policy) turned it off. */
export function mcpScopeOf(cfg) {
  const s = cfg?.mcpScope || {};
  return { projects: s.projects !== false, notes: s.notes !== false, skills: s.skills !== false, diagrams: s.diagrams !== false };
}

/** A deep copy without any `diagrams` field, for when diagrams are out of MCP scope. */
export function withoutDiagrams(value) {
  if (Array.isArray(value)) return value.map(withoutDiagrams);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).filter(([k]) => k !== 'diagrams').map(([k, v]) => [k, withoutDiagrams(v)]));
  }
  return value;
}

/** The agent context (Ask/AGENTS.md/WORKSPACE.md) limited to the MCP scope. */
export function scopeContext(ctx, scope) {
  const out = { ...ctx };
  if (!scope.projects) {
    out.projects = [];
    out.resources = {};
    out.projectsUnavailable = '';
    if (out.ibmStatus?.notices) out.ibmStatus = { ...out.ibmStatus, notices: out.ibmStatus.notices.map((n) => ({ ...n, affects: [] })) };
  }
  if (Array.isArray(out.recentActivity)) out.recentActivity = activityForAgents(out.recentActivity, { scope, limit: out.recentActivity.length });
  if (out.statusPulse) out.statusPulse = pulseForAgents(out.statusPulse, scope);
  if (!scope.notes) out.notes = { title: 'Team notes', markdown: '' };
  if (!scope.skills) out.skills = [];
  if (!scope.diagrams) {
    out.projects = withoutDiagrams(out.projects || []);
    out.catalog = withoutDiagrams(out.catalog);
  }
  return out;
}

function outOfScope(area) {
  return httpError(403, `An Admin turned off ${area === 'projects' ? 'projects and outputs' : area === 'notes' ? 'team notes' : 'team skills'} for MCP in this Workplane.`);
}

export const MCP_SERVER_VERSION = '1.0.0';
// Newest first. initialize echoes the client's version when supported, otherwise offers the newest (MCP spec).
export const SUPPORTED_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
export function negotiateProtocolVersion(requested) {
  return SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : SUPPORTED_PROTOCOL_VERSIONS[0];
}
const MAX_BATCH = 20;

const TOOL_DEFINITIONS = [
  {
    name: 'list_projects_and_exports',
    description: 'List active IBM Cloud Projects for the team, including region, deployment status, config counts, and key outputs. Projects on a self-destruct timer have expiresAt (ISO UTC) and selfDestruct (tornDownAt, teardownFailedAt). owner is the display name of the person who owns the project (started it from Workplane, created it in IBM Cloud, or was set by an Admin; ownerSource says which), or null.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'get_project_outputs',
    description: 'Get full Terraform/deployment outputs and pinned output keys for a specific project by ID or name.',
    inputSchema: {
      type: 'object',
      properties: {
        project_id: { type: 'string', description: 'Project ID or project name.' }
      },
      required: ['project_id'],
      additionalProperties: false
    }
  },
  {
    name: 'get_project_resources',
    description: "What a project deployed: each configuration's state, last deploy result and time, needs-attention items, and its resources (type, name, CRN, region, status) from IBM Cloud Projects. Returns unavailable: true when Projects can't be reached.",
    inputSchema: {
      type: 'object',
      properties: { project_id: { type: 'string', description: 'Project ID or project name.' } },
      required: ['project_id'],
      additionalProperties: false
    }
  },
  {
    name: 'get_project_architecture',
    description: "A project's live architecture as a graph from its latest Terraform state (or the IBM Cloud Projects resource list): nodes (type, name, product, function lane, region, CRN, status, drift and incident flags), dependency edges (from depends on to), IAM and policy plumbing collapsed into one group, a Mermaid flowchart, a text alternative and the team's diagram style (carbon-diagram-style skill). Attribute values are never included.",
    inputSchema: {
      type: 'object',
      properties: { project_id: { type: 'string', description: 'Project ID or project name.' } },
      required: ['project_id'],
      additionalProperties: false
    }
  },
  {
    name: 'get_recent_activity',
    description: 'Recent team changes from the Activity log, newest first: deploys, config edits, repo syncs and rollbacks, broadcasts posted or cleared, skill and notes changes. No emails.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'integer', minimum: 1, maximum: 50, description: 'How many entries (default 20, max 50).' },
        since: { type: 'string', description: 'Only entries after this ISO time.' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'get_ibm_cloud_status',
    description: 'IBM Cloud incidents, degradations and planned maintenance (regions, services, publish time), notices that may affect team projects first with affects: [{project, region}], unrelated ones capped. Cached; ageSeconds says how old. available: false when the feed is unreachable.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'list_team_catalog',
    description: 'List private offerings in the team catalog plus curated IBM Cloud Deployable Architectures. Each item has source (ibm: added from the IBM Cloud catalog; community: added from the IBM Cloud community registry; custom: the team\'s own Private Catalog or repo offering), oneClick (true for one click deploy: a flavor deploys with zero user inputs because every required input has a default), oneClickFlavors, productType and productTypeLabel (what it is: a Terraform deployable architecture, stack, Helm chart, operator, virtual server image and so on), deployable (false: start_project_from_team_catalog refuses it, and deployReason says why; open its consoleUrl instead), and deployTarget (your-group: Workplane fills its resource group inputs with one of allowedResourceGroups; own-group: it has no resource group input Workplane can fill, so only Admins can start it, as a draft they deploy in IBM Cloud Projects with their own access; checking: its real inputs are read from IBM Cloud when it is started). With includeCostEstimates, up to 20 deployable templates also get costEstimate: the publisher\'s own estimate for one set of inputs (fixed monthly total, what is billed by usage, what has no listed price, when it was made), or null when the publisher gives none. It is not a quote: say so, and never call a template free because of it.',
    inputSchema: { type: 'object', properties: { includeCostEstimates: { type: 'boolean', description: "Also add each template's published cost estimate (slower)." } }, additionalProperties: false }
  },
  {
    name: 'list_team_apps_and_shortcuts',
    description: 'List registered cloud apps and team navigation shortcuts configured in Workplane.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'list_team_skills',
    description: 'List shared team skills (enabled by default; pass includeDisabled=true for templates).',
    inputSchema: {
      type: 'object',
      properties: {
        includeDisabled: { type: 'boolean', description: 'Include disabled template skills.' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'get_team_skill',
    description: 'Read the full Markdown instructions of a specific team skill by name.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Skill folder name (e.g., team-da-architect).' }
      },
      required: ['name'],
      additionalProperties: false
    }
  },
  {
    name: 'get_team_notes',
    description: 'Read the shared team notes editable by the team on the Workplane home screen.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'get_urgent_status',
    description: 'Get the Urgent status pulse across team Projects and Apps (Red urgent failures, Yellow attention/drift, Green operational summary), IBM Cloud notices matched to the services and regions the team uses (`matched: true`, with what each affects; unrelated ones counted in `otherCount`), plus the Admin broadcast banner (info, warning or red_alert) when shared with AI.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'get_team_repo',
    description: "Get the GitHub repo that holds this Workplane's configuration as code: repo, branch, folder, sync mode, last applied commit and pull requests waiting for review.",
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'list_config_history',
    description: "List recent commits to the Workplane configuration folder in the team's GitHub repo (author, date, message, link).",
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  }
];

function jsonRpcSuccess(id, result) {
  return { jsonrpc: '2.0', id, result };
}

function jsonRpcError(id, code, message) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

function toolResult(data) {
  return {
    content: [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }],
    isError: false
  };
}

export function buildLlmsTxt(baseUrl, config, repo = null) {
  const origin = String(baseUrl || '').replace(/\/+$/, '');
  const repoLines = repo?.connected
    ? [
        '',
        '## Configuration as code',
        `- Workplane configuration lives in https://github.com/${repo.repo} (branch \`${repo.branch}\`, folder \`${repo.path}/\`, sync mode \`${repo.syncMode}\`).`,
        '- Propose changes to apps, shortcuts, team skills and the team catalog as pull requests to that folder; Workplane applies them after merge.',
        '- Team notes and pinned outputs follow the console: people edit them in Workplane, which commits them to the repo in the background.',
        '- MCP tokens are read-only: use get_team_repo and list_config_history to inspect it.'
      ]
    : [];
  return [
    `# ${config.teamName || 'Workplane'} — AI Agent Discovery`,
    '',
    '## Single-Prompt Agent Kit',
    `- Unified ZIP bundle (AGENTS.md, DESIGN.md, WORKSPACE.md, mcp.json, enabled skills): ${origin}/api/agent-kit.zip`,
    `- Personalized guide: ${origin}/AGENTS.md`,
    `- UI design tokens & spec: ${origin}/DESIGN.md`,
    `- Live workspace snapshot & CLI: ${origin}/WORKSPACE.md`,
    '',
    '## Shared Team MCP Server',
    `- Endpoint: ${origin}/mcp`,
    '- Transport: streamable-http (JSON-RPC 2.0 POST)',
    `- OAuth: MCP authorization (2025-06-18) with dynamic client registration and PKCE; metadata at ${origin}/.well-known/oauth-protected-resource`,
    `- Auth: ${config.demoMode ? 'Open in DEMO_MODE on localhost (use Authorization: Bearer <token> in production)' : 'Authorization: Bearer ${WORKPLANE_MCP_TOKEN} (keep the key in that environment variable)'}`,
    '',
    '## MCP Tools',
    ...TOOL_DEFINITIONS.map((t) => `- ${t.name}: ${t.description}`),
    '',
    '## MCP Resources',
    '- team://docs/AGENTS.md — Personalized Workplane AGENTS.md',
    '- team://docs/DESIGN.md — Auto-generated DESIGN.md from live design tokens',
    '- team://docs/WORKSPACE.md — Live Projects, Outputs, status pulse & CLI quick reference',
    '- team://config — Brand title, design tokens, apps, shortcuts, pinned output keys, and the effective fleet policy (settings the Platform Team locked); keys owned by members get the member view, Admin-owned keys also see Admin settings, and nobody gets secrets',
    '- team://projects — Active IBM Cloud Projects and their outputs',
    '- team://status — Live status pulse (project alerts and IBM Cloud notices)',
    '- team://notes — Shared team notes (Markdown)',
    '- team://skills/<name> — Individual shared team skill SKILL.md instructions',
    '',
    '## MCP prompts',
    '- prompts/list and prompts/get: every enabled team skill is also a prompt named after the skill, with arguments from its inputs, a `step` for step-by-step skills, and an optional `request`.',
    '',
    '## Team skills Bundle',
    `- ZIP download: ${origin}/api/skills/bundle.zip`,
    `- List JSON: ${origin}/api/skills`,
    ...repoLines
  ].join('\n');
}

export function createMcpHandler({ store, projectsService, catalogService, statusService, architectureService = null, config, docsBuilder = null, repoSync = null, getCatalog = null, agentWrites = null, projectOwners = null, viewerRole = null }) {
  /**
   * True when the caller may see Admin-only apps, shortcuts and settings: a write or read key (or OAuth sign-in) whose
   * owner is an Admin now (server.js passes viewerRole), or a signed-in Admin. Everyone else gets the member view.
   */
  async function callerIsAdmin(call = {}) {
    const session = call?.session;
    if (!session) return false;
    if (viewerRole) return (await Promise.resolve(viewerRole(session)).catch(() => 'user')) === 'admin';
    return session.isBrowser === true && session.role === 'admin';
  }
  /** Whose agent is calling: the key's owner, or the signed-in person. Empty for team keys. */
  const callerEmail = (call = {}) => String(call?.session?.ownerEmail || (call?.session?.isBrowser ? call.session.email : '') || '');
  /** The status pulse for one caller: their apps and the MCP scope. */
  async function pulseFor(cfg, scope, admin) {
    const apps = appsForRole(cfg.apps, admin);
    let pulse = await statusService.getStatusPulse({ apps, appsCount: apps.length });
    if (repoSync) {
      const blocks = await repoSync.pulseBlocks({ projects: [], consoleConfig: cfg }).catch(() => []);
      pulse = repoSync.mergePulse(pulse, blocks);
    }
    return pulseForAgents(pulse, scope);
  }
  /** Projects with pinned output keys, linked repo and each configuration's deployable architecture (diagrams included). */
  async function projectsForAgents() {
    const [raw, cfg] = await Promise.all([projectsService.listProjects(), store.getConfig()]);
    const resolved = catalogService.resolveProjectArchitectures ? await catalogService.resolveProjectArchitectures(raw).catch(() => raw) : raw;
    // The owner's display name only (src/projectOwners.js): never an email or IAM ID.
    const projects = projectOwners ? await projectOwners.withOwners(resolved).catch(() => resolved) : resolved;
    return projects.map((p) => {
      const repo = cfg.projectRepos?.[p.id] || cfg.projectRepos?.[p.name] || p.repo || '';
      const { owner, ...rest } = p;
      return { ...rest, owner: owner?.name || null, ...(owner?.name ? { ownerSource: owner.source } : {}), pinnedKeys: cfg.pinnedOutputs?.[p.id] || [], ...(repo ? { repo } : {}) };
    });
  }
  /** IBM Cloud status matched against team projects (project names only when projects are in MCP scope). */
  async function ibmCloudStatus(scope) {
    if (!statusService.getIbmCloudStatus) return { available: false, reason: 'IBM Cloud status unavailable.', notices: [] };
    if (!scope.projects) {
      const st = await statusService.getIbmCloudStatus({ projects: [] }).catch(() => null);
      return st || { available: false, reason: 'IBM Cloud status feed unavailable right now.', notices: [] };
    }
    const projects = await projectsService.listProjects().catch(() => []);
    const resourcesByProject = {};
    if (projectsService.getProjectResources) {
      await Promise.all(projects.slice(0, 6).map(async (p) => (resourcesByProject[p.id] = await projectsService.getProjectResources(p.id).catch(() => null))));
    }
    return (await statusService.getIbmCloudStatus({ projects, resourcesByProject }).catch(() => null)) || { available: false, reason: 'IBM Cloud status feed unavailable right now.', notices: [] };
  }
  async function teamCatalog() {
    if (getCatalog) return getCatalog();
    return catalogService.getTeamCatalog(await store.getConfig());
  }

  /** The team catalog with each deployable template's published estimate, when asked: a small summary, never a quote. */
  async function withCostEstimates(catalog, include) {
    if (!include || !catalogService.templatePreview) return catalog;
    const offerings = Array.isArray(catalog?.privateOfferings) ? catalog.privateOfferings : [];
    const out = [...offerings];
    const wanted = offerings.map((o, i) => [o, i]).filter(([o]) => o.deployable !== false).slice(0, MAX_ESTIMATES);
    for (let i = 0; i < wanted.length; i += 5) {
      await Promise.all(wanted.slice(i, i + 5).map(async ([item, at]) => {
        const p = await catalogService.templatePreview({ item }).catch(() => null);
        out[at] = { ...item, costEstimate: p?.estimate ? estimateForAgents(p.estimate, p) : null };
      }));
    }
    return { ...catalog, privateOfferings: out };
  }

  async function executeTool(name, args = {}, call = {}) {
    if (typeof name !== 'string' || !name) {
      throw Object.assign(new Error('Tool name is required'), { rpcCode: -32602 });
    }
    if (!args || typeof args !== 'object' || Array.isArray(args)) {
      throw Object.assign(new Error('Tool arguments must be an object'), { rpcCode: -32602 });
    }

    // Governed agent writes: write keys only, through the same server functions as the UI (src/agentActions.js).
    if (WRITE_TOOL_NAMES.has(name)) {
      if (!agentWrites) throw Object.assign(new Error(`Unknown MCP tool: ${name}`), { rpcCode: -32601 });
      return agentWrites.run(name, args, call);
    }
    const scope = mcpScopeOf(await store.getConfig());
    if (TOOL_SCOPE[name] && !scope[TOOL_SCOPE[name]]) throw outOfScope(TOOL_SCOPE[name]);
    const result = await runTool(name, args, scope, call);
    return scope.diagrams ? result : withoutDiagrams(result);
  }

  async function runTool(name, args, scope, call = {}) {
    switch (name) {
      case 'get_project_resources': {
        const projectId = String(args.project_id || '').trim();
        if (!projectId) throw Object.assign(new Error('project_id is required'), { rpcCode: -32602 });
        if (!projectsService.getProjectResources) return { id: projectId, unavailable: true, configs: [] };
        return projectsService.getProjectResources(projectId);
      }
      case 'get_project_architecture': {
        const projectId = String(args.project_id || '').trim();
        if (!projectId) throw Object.assign(new Error('project_id is required'), { rpcCode: -32602 });
        if (!scope.diagrams) throw httpError(403, 'An Admin turned off architecture diagrams for MCP in this Workplane.');
        if (!architectureService) return { id: projectId, unavailable: true, nodes: [], edges: [] };
        // The member view (no workspace IDs, serials or snapshots), plus Mermaid and the text alternative.
        const arch = await architectureService.getArchitecture(projectId, { admin: false });
        return { ...arch, mermaid: toMermaid(arch, arch.style), text: toText(arch, arch.style) };
      }
      case 'get_recent_activity': {
        const limit = Math.min(50, Math.max(1, Number.parseInt(args.limit, 10) || 20));
        const since = typeof args.since === 'string' ? args.since : '';
        if (since && !Number.isFinite(Date.parse(since))) throw Object.assign(new Error('since must be an ISO date-time'), { rpcCode: -32602 });
        const raw = await store.getAuditLog(200).catch(() => null);
        if (raw === null) return { available: false, entries: [] };
        // An Admin-owned key reads the team-wide changes. Anyone else's agent reads what that person sees in Activity
        // (Admins only, hidden types, their own actions), never more. Both follow the MCP scope.
        const cfg = await store.getConfig();
        const admin = await callerIsAdmin(call);
        if (!admin && !canViewActivity(cfg, false)) return { available: false, reason: 'Activity is for Admins in this Workplane.', entries: [] };
        const seen = admin ? eventsSince(raw, '', { admin: false, limit: 200 }) : memberEntries(raw, cfg, callerEmail(call));
        return {
          available: true,
          ...(!admin && hiddenActivityTypes(cfg).length ? { note: 'Admins hide some types of activity from members here.' } : {}),
          entries: activityForAgents(seen, { scope, limit, since })
        };
      }
      case 'get_ibm_cloud_status':
        return ibmCloudStatus(scope);
      case 'list_projects_and_exports':
        return { projects: await projectsForAgents() };
      case 'get_project_outputs': {
        const projectId = String(args.project_id || '').trim();
        if (!projectId) throw Object.assign(new Error('project_id is required'), { rpcCode: -32602 });
        const [proj, cfg] = await Promise.all([projectsService.getProjectOutputs(projectId), store.getConfig()]);
        return {
          ...proj,
          pinnedKeys: cfg.pinnedOutputs?.[proj.id] || []
        };
      }
      case 'list_team_catalog':
        return withCostEstimates(await teamCatalog(), args.includeCostEstimates === true);
      case 'list_team_apps_and_shortcuts': {
        // Team-level only: MCP tokens never see anyone's personal pins.
        // Members see what they see in the UI: no excluded apps, no Admin-only shortcuts.
        const cfg = await store.getConfig();
        const admin = await callerIsAdmin(call);
        return {
          title: cfg.title,
          visibilityKey: admin ? VISIBILITY_LABELS : { included: VISIBILITY_LABELS.included, available: VISIBILITY_LABELS.available },
          apps: describeApps(applyDirectAppLinks(appsForRole(cfg.apps, admin), { region: config.region, orchestrateCrn: config.orchestrateInstanceCrn })).apps,
          shortcuts: shortcutsForRole(cfg.shortcuts, admin)
        };
      }
      case 'list_team_skills': {
        const allSkills = await agentSkills(store);
        const skills = args.includeDisabled === true ? allSkills : allSkills.filter((s) => s.enabled !== false);
        return { skills: skills.map(skillForAgents) };
      }
      case 'get_team_skill': {
        const skillName = String(args.name || '').trim();
        if (!skillName) throw Object.assign(new Error('name is required'), { rpcCode: -32602 });
        return agentSkill(store, skillName);
      }
      case 'get_team_notes':
        // The starter example on Home is UI only: no notes (or untouched starter text) reads as "No team notes yet."
        return notesForAgents(await store.getNotes());
      case 'get_urgent_status': {
        const cfg = await store.getConfig();
        // Project alerts only when projects are in MCP scope; apps as the caller's role sees them.
        const pulse = await pulseFor(cfg, scope, await callerIsAdmin(call));
        // An Admin's broadcast, when they shared it with AI & MCP (on by default for Warning and Red Alert).
        const broadcast = viewForAgents(await activeBroadcast(store, cfg).catch(() => null));
        // IBM Cloud notices that may affect team projects (the full list is get_ibm_cloud_status).
        const st = await ibmCloudStatus(scope);
        // Same matching as the Status pulse: `matched: true` notices touch what the team uses; the rest are counted.
        const others = st.available ? st.notices.filter((n) => !n.matched) : [];
        const ibmCloud = st.available
          ? {
              available: true,
              cachedAt: st.cachedAt,
              ageSeconds: st.ageSeconds,
              affecting: st.notices.filter((n) => n.affects?.length),
              notices: st.notices.filter((n) => n.matched),
              otherNotices: others,
              otherCount: others.length + (st.unrelatedHidden || 0)
            }
          : { available: false, reason: st.reason };
        return broadcast ? { broadcast, ...pulse, ibmCloud } : { ...pulse, ibmCloud };
      }
      case 'get_team_repo':
        return repoSync ? repoSync.describeForAgents() : { connected: false };
      case 'list_config_history': {
        if (!repoSync || !(await repoSync.getConnection())) return { connected: false, commits: [] };
        const st = await repoSync.describeForAgents();
        return { connected: true, repo: st.repo, path: st.path, commits: await repoSync.history() };
      }
      default:
        throw Object.assign(new Error(`Unknown MCP tool: ${name}`), { rpcCode: -32601 });
    }
  }

  async function listResources() {
    const scope = mcpScopeOf(await store.getConfig());
    const skills = scope.skills ? await agentSkills(store) : [];
    const all = [
      { uri: 'team://docs/AGENTS.md', name: 'AGENTS.md', mimeType: 'text/markdown', description: 'Personalized Workplane guide, team notes, MCP setup, and guardrails.' },
      { uri: 'team://docs/DESIGN.md', name: 'DESIGN.md', mimeType: 'text/markdown', description: 'Auto-generated UI design system and token specification.' },
      { uri: 'team://docs/WORKSPACE.md', name: 'WORKSPACE.md', mimeType: 'text/markdown', description: 'Live snapshot of Projects, Outputs, status pulse, and CLI commands.' },
      { uri: 'team://config', name: 'Workplane Config', mimeType: 'application/json', description: 'Apps, shortcuts, branding, tokens, pinned outputs, and fleetPolicy (Admin settings the Platform Team locked or defaulted; read-only).' },
      { uri: 'team://projects', name: 'Team Projects & Outputs', mimeType: 'application/json', description: 'Active IBM Cloud Projects and exported outputs.' },
      { uri: 'team://status', name: 'Live status pulse', mimeType: 'application/json', description: 'Live project alerts and IBM Cloud notices.' },
      { uri: 'team://notes', name: 'Team notes', mimeType: 'application/json', description: 'Shared team notes visible on the console home.' },
      ...skills.map((s) => ({
        uri: `team://skills/${s.name}`,
        name: `Skill: ${s.name}${s.enabled === false ? ' (Off)' : ''}`,
        mimeType: 'text/markdown',
        description: s.summary
      }))
    ];
    return all.filter((r) => !resourceScope(r.uri) || scope[resourceScope(r.uri)]);
  }

  async function readResource(uri, call = {}) {
    const target = String(uri || '').trim();
    const scope = mcpScopeOf(await store.getConfig());
    if (resourceScope(target) && !scope[resourceScope(target)]) throw outOfScope(resourceScope(target));
    if (target === 'team://projects' && !scope.diagrams) {
      return { contents: [{ uri: target, mimeType: 'application/json', text: JSON.stringify(withoutDiagrams(await projectsForAgents()), null, 2) }] };
    }
    if (target.startsWith('team://docs/') && docsBuilder) {
      const docName = target.slice('team://docs/'.length);
      // Links use this request's own origin (server.js: PUBLIC_BASE_URL, else the Code Engine proxy's host).
      const md = await docsBuilder.renderDoc(docName, call.baseUrl, { scope, admin: await callerIsAdmin(call), viewerEmail: callerEmail(call) });
      if (md !== null) {
        return { contents: [{ uri: target, mimeType: 'text/markdown', text: md }] };
      }
    }
    if (target === 'team://config') {
      const cfg = await store.getConfig();
      const view = configForAgents(cfg, { admin: await callerIsAdmin(call), scope, region: config.region, orchestrateCrn: config.orchestrateInstanceCrn });
      const out = scope.diagrams ? view : withoutDiagrams(view);
      return { contents: [{ uri: target, mimeType: 'application/json', text: JSON.stringify(out, null, 2) }] };
    }
    if (target === 'team://projects') {
      const projects = await projectsForAgents();
      return { contents: [{ uri: target, mimeType: 'application/json', text: JSON.stringify(projects, null, 2) }] };
    }
    if (target === 'team://status') {
      const pulse = await pulseFor(await store.getConfig(), scope, await callerIsAdmin(call));
      return { contents: [{ uri: target, mimeType: 'application/json', text: JSON.stringify(pulse, null, 2) }] };
    }
    if (target === 'team://notes') {
      const notes = notesForAgents(await store.getNotes());
      return { contents: [{ uri: target, mimeType: 'application/json', text: JSON.stringify(notes, null, 2) }] };
    }
    if (target.startsWith('team://skills/')) {
      const skillName = target.slice('team://skills/'.length);
      const skill = await agentSkill(store, skillName);
      return { contents: [{ uri: target, mimeType: 'text/markdown', text: skill.content }] };
    }
    throw Object.assign(new Error(`Unknown resource URI: ${target}`), { rpcCode: -32602 });
  }

  /** Enabled, member-visible team skills (starter or team-authored), when skills are in MCP scope. */
  async function promptSkills(scope) {
    if (!scope.skills) return [];
    return (await agentSkills(store)).filter((s) => s.enabled === true);
  }

  async function listPrompts() {
    const scope = mcpScopeOf(await store.getConfig());
    const skills = await promptSkills(scope);
    const out = [];
    for (const s of skills) {
      const full = await store.getSkill(s.name).catch(() => null);
      if (!full) continue;
      out.push({ name: s.name, title: s.buttonLabel || s.name, description: promptDescription(full), arguments: promptArguments(full) });
    }
    return out;
  }

  async function getPrompt(name, rawArgs = {}) {
    const promptName = String(name || '').trim();
    if (!promptName) throw Object.assign(new Error('Prompt name is required'), { rpcCode: -32602 });
    if (!rawArgs || typeof rawArgs !== 'object' || Array.isArray(rawArgs)) throw Object.assign(new Error('Prompt arguments must be an object'), { rpcCode: -32602 });
    const scope = mcpScopeOf(await store.getConfig());
    if (!scope.skills) throw outOfScope('skills');
    const notFound = () => Object.assign(new Error(`Prompt not found: ${promptName}`), { rpcCode: -32602 });
    const skill = await store.getSkill(promptName).catch(() => null);
    if (!skill || skill.visibility === 'admin' || skill.enabled !== true) throw notFound();

    const defs = promptArguments(skill);
    const values = {};
    for (const d of defs) {
      const v = rawArgs[d.name];
      const text = v === undefined || v === null ? '' : String(v).trim().slice(0, MAX_ARG_CHARS);
      if (d.required && !text) throw Object.assign(new Error(`Missing required argument: ${d.name}`), { rpcCode: -32602 });
      if (text) values[d.name] = text;
    }
    const steps = Array.isArray(skill.steps) ? skill.steps : [];
    let stepLine = '';
    if (values.step && steps.length && !skillInputs(parseFrontmatter(skill.content || '') || {}).some((it) => it.name === 'step')) {
      const n = Number(values.step);
      if (!Number.isInteger(n) || n < 1 || n > steps.length) throw Object.assign(new Error(`step must be a number from 1 to ${steps.length}`), { rpcCode: -32602 });
      const st = steps[n - 1];
      stepLine = `Run only step ${n} of ${steps.length}: **${st.title}**: ${st.prompt}${st.link ? ` (${st.link})` : ''}`;
      delete values.step;
    }
    const off = Object.keys(SCOPE_AREA_LABELS).filter((k) => !scope[k]).map((k) => SCOPE_AREA_LABELS[k]);
    const request = values.request;
    delete values.request;
    const lines = [
      `Run the Workplane team skill "${skill.name}" below. Read live values (projects, outputs, notes, status) with this Workplane's MCP tools; never guess them.`,
      ...(off.length ? [`An Admin turned off ${off.join(', ')} for MCP in this Workplane: don't ask for or invent them.`] : []),
      ...(Object.keys(values).length ? ['', 'Inputs:', ...Object.entries(values).map(([k, v]) => `- ${k}: ${v}`)] : []),
      ...(stepLine ? ['', stepLine] : []),
      ...(request ? ['', `Request: ${request}`] : []),
      '',
      '---',
      '',
      skillTextForAgents(skill.content)
    ];
    return { description: promptDescription(skill), messages: [{ role: 'user', content: { type: 'text', text: lines.join('\n') } }] };
  }

  async function handleOne(message, call = {}) {
    if (!message || typeof message !== 'object' || Array.isArray(message)) {
      return jsonRpcError(null, -32600, 'Invalid JSON-RPC request object.');
    }
    const { jsonrpc, id, method, params } = message;
    if (jsonrpc !== '2.0' || typeof method !== 'string') {
      return jsonRpcError(id ?? null, -32600, 'Invalid Request: expected jsonrpc="2.0" and method.');
    }
    if (method === 'notifications/initialized' || (id === undefined && method.startsWith('notifications/'))) {
      return null;
    }

    try {
      switch (method) {
        case 'initialize':
          return jsonRpcSuccess(id, {
            protocolVersion: negotiateProtocolVersion(params?.protocolVersion),
            capabilities: { tools: {}, resources: {}, prompts: {} },
            serverInfo: { name: config.teamName || 'Workplane', version: MCP_SERVER_VERSION }
          });
        case 'ping':
          return jsonRpcSuccess(id, {});
        case 'tools/list': {
          const scope = mcpScopeOf(await store.getConfig());
          const writeTools = agentWrites && call.session ? await agentWrites.toolsFor(call.session) : [];
          return jsonRpcSuccess(id, { tools: [...TOOL_DEFINITIONS.filter((t) => !TOOL_SCOPE[t.name] || scope[TOOL_SCOPE[t.name]]), ...writeTools] });
        }
        case 'tools/call': {
          const toolName = params?.name;
          const result = await executeTool(toolName, params?.arguments || {}, call);
          return jsonRpcSuccess(id, toolResult(result));
        }
        case 'resources/list':
          return jsonRpcSuccess(id, { resources: await listResources() });
        case 'resources/templates/list':
          // No parameterised resources; an empty list (not "method not found") for clients that list templates
          // whenever the resources capability is advertised, such as gateways built on the Python SDK.
          return jsonRpcSuccess(id, { resourceTemplates: [] });
        case 'resources/read':
          return jsonRpcSuccess(id, await readResource(params?.uri, call));
        case 'prompts/list':
          return jsonRpcSuccess(id, { prompts: await listPrompts() });
        case 'prompts/get':
          return jsonRpcSuccess(id, await getPrompt(params?.name, params?.arguments || {}));
        default:
          return jsonRpcError(id, -32601, `Method not found: ${method}`);
      }
    } catch (err) {
      if (Number.isInteger(err?.rpcCode)) {
        return jsonRpcError(id, err.rpcCode, err.message);
      }
      // A known IBM Cloud limit (platformLimits.js) reads the same to an agent as to a person.
      if (isExposable(err) || err?.friendly) {
        return jsonRpcSuccess(id, { content: [{ type: 'text', text: `Error: ${clientMessage(err)}` }], isError: true });
      }
      logError(`MCP ${method} failed`, err);
      return jsonRpcError(id, -32603, 'Internal error executing MCP request.');
    }
  }

  /** `call` = { session, clientName, ctx } for write tools and their audit; read tools ignore it. */
  async function handlePayload(payload, call = {}) {
    if (Array.isArray(payload)) {
      if (payload.length === 0) return jsonRpcError(null, -32600, 'Empty batch request');
      if (payload.length > MAX_BATCH) return jsonRpcError(null, -32600, `Batch size exceeds max ${MAX_BATCH}`);
      const results = [];
      for (const item of payload) {
        const res = await handleOne(item, call);
        if (res !== null) results.push(res);
      }
      return results.length > 0 ? results : null;
    }
    return handleOne(payload, call);
  }

  return { handlePayload, TOOL_DEFINITIONS };
}
