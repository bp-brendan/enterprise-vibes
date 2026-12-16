import { VISIBILITY_LABELS, appVisibility, describeApps } from './context.js';
import { applyDirectAppLinks } from './appLinks.js';

/**
 * What MCP callers may read, by role and MCP scope. A member's key (or OAuth sign-in) sees what a member sees in the
 * UI: no excluded apps, no Admin-only shortcuts and no Admin settings. Nobody gets a secret over MCP, and an area an
 * Admin turned off (mcp.scope.*) leaves no trace in the answer.
 */

/** Config fields every caller may read: the look, Home layout and the team's own links. */
const MEMBER_FIELDS = ['title', 'brandIcon', 'customBrandIconUrl', 'theme', 'iconPack', 'fonts', 'tokens', 'assistantName', 'assistantSubtitle', 'assistantIcon', 'customAssistantIconUrl', 'homeLayout', 'notesMode'];
/** Fields that describe projects: only with mcp.scope.projects on. */
const PROJECT_FIELDS = ['pinnedOutputs', 'projectRepos', 'importedProjects'];
/** Fields that describe team skills: only with mcp.scope.skills on. */
const SKILL_FIELDS = ['enabledSkills', 'skillLabels', 'skillOrder'];

const SECRET_KEY = /(secret|password|passwd|api[_-]?key|apikey|credential|private[_-]?key|bearer|access[_-]?token|refresh[_-]?token|webhook[_-]?url|signing[_-]?key)$/i;
const SECRET_VALUE = /^(tc_mcp_|ev_agent_|ev_deploy_|ghp_|gho_|github_pat_|xox[abposr]-)|hooks\.slack\.com\/|\.logic\.azure\.com\/workflows\//i;

/** A deep copy without anything that looks like a secret (by key name or by value). */
export function stripSecrets(value) {
  if (Array.isArray(value)) return value.map(stripSecrets).filter((v) => v !== undefined);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SECRET_KEY.test(k)) continue;
      const clean = stripSecrets(v);
      if (clean !== undefined) out[k] = clean;
    }
    return out;
  }
  if (typeof value === 'string' && SECRET_VALUE.test(value)) return undefined;
  return value;
}

/** Apps a caller may see: Admins every app (excluded ones labelled "do not recommend"), members the ones they can use. */
export function appsForRole(apps, admin) {
  return (apps || []).filter((a) => admin || appVisibility(a) !== 'excluded');
}

/** Shortcuts a caller may see. */
export function shortcutsForRole(shortcuts, admin) {
  return (shortcuts || []).filter((s) => admin || !s.adminOnly);
}

/** team://config for one caller: `admin` (the key owner's current role) and `scope` (mcpScopeOf). */
export function configForAgents(cfg, { admin = false, scope, region = '', orchestrateCrn = '' } = {}) {
  const sc = scope || { projects: true, notes: true, skills: true, diagrams: true };
  let view;
  if (admin) {
    view = { ...cfg };
  } else {
    view = Object.fromEntries(MEMBER_FIELDS.filter((k) => k in (cfg || {})).map((k) => [k, cfg[k]]));
    for (const k of [...PROJECT_FIELDS.filter((f) => f !== 'importedProjects'), ...SKILL_FIELDS]) if (k in (cfg || {})) view[k] = cfg[k];
    // The effective fleet policy without its default values (which can carry Admin settings).
    if (cfg?.fleetPolicy) {
      const { defaults: _d, ...fp } = cfg.fleetPolicy;
      view.fleetPolicy = fp;
    }
  }
  if (!sc.projects) for (const k of PROJECT_FIELDS) delete view[k];
  if (!sc.skills) for (const k of SKILL_FIELDS) delete view[k];
  view.apps = describeApps(applyDirectAppLinks(appsForRole(cfg?.apps, admin), { region, orchestrateCrn })).apps;
  view.appVisibilityKey = admin ? VISIBILITY_LABELS : { included: VISIBILITY_LABELS.included, available: VISIBILITY_LABELS.available };
  view.shortcuts = shortcutsForRole(cfg?.shortcuts, admin);
  view.mcpScope = { ...sc };
  view.viewer = admin ? 'admin' : 'member';
  return stripSecrets(view);
}

/**
 * A status pulse limited to the MCP scope: with projects off, no project alerts, project names, regions or counts;
 * IBM Cloud notices stay, without what they affect.
 */
export function pulseForAgents(pulse, scope) {
  if (!pulse || typeof pulse !== 'object' || scope?.projects !== false) return pulse;
  const blocks = [];
  let urgent = 0;
  let attention = 0;
  for (const b of pulse.blocks || []) {
    if (b.projectId || b.projectName || b.actionType === 'outputs' || b.id === 'projects-unavailable') continue;
    if (['all-healthy', 'operational-summary', 'no-projects', 'none-running'].includes(b.id)) continue;
    const { affects: _a, detail: _d, ...rest } = b;
    blocks.push(rest);
    if (b.tone === 'red') urgent += 1;
    else if (b.tone === 'yellow') attention += 1;
  }
  const url = 'https://cloud.ibm.com/status';
  blocks.push(
    urgent || attention
      ? { id: 'operational-summary', tone: 'green', badge: 'Apps', text: 'operational', actionType: 'external', url }
      : { id: 'all-healthy', tone: 'green', badge: 'All clear', text: 'No alerts for team apps', actionType: 'external', url }
  );
  const { projectNotices: _pn, projectsError: _pe, noticeFilter, counts: _c, ...rest } = pulse;
  return {
    ...rest,
    blocks,
    counts: { urgent, attention },
    ...(noticeFilter ? { noticeFilter: { ...noticeFilter, regions: [] } } : {}),
    projectsInScope: false
  };
}
