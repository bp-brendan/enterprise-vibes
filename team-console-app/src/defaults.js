import { DEFAULT_EPHEMERAL_POLICY } from './ephemeral.js';
import { DEFAULT_AGENTS_POLICY } from './agentActions.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BUNDLED_DEFAULT_LINKS_PATH = path.resolve(__dirname, '..', 'config', 'default-links.json');

export const DEFAULT_DESIGN_TOKENS = {
  light: {
    '--tc-canvas': '#F4F5F7',
    '--tc-surface': '#FFFFFF',
    '--tc-surface-subtle': '#F7F8FA',
    '--tc-border': '#E6E8EC',
    '--tc-ink-primary': '#161616',
    '--tc-ink-secondary': '#525252',
    '--tc-cta-bg': '#262626',
    '--tc-cta-ink': '#FFFFFF',
    '--tc-accent-blue': '#0F62FE',
    '--tc-header-bg': '#FFFFFF',
    '--tc-header-ink': '#161616',
    '--tc-chip-new-bg': '#A7F0BA',
    '--tc-chip-new-ink': '#0E6027',
    '--tc-status-red-bg': '#FFD7D9',
    '--tc-status-red-border': '#DA1E28',
    '--tc-status-red-ink': '#750E13',
    '--tc-status-yellow-bg': '#FCF4D6',
    '--tc-status-yellow-border': '#F1C21B',
    '--tc-status-yellow-ink': '#684E00',
    '--tc-status-green-bg': '#DEFBE6',
    '--tc-status-green-border': '#24A148',
    '--tc-status-green-ink': '#0E6027'
  },
  dark: {
    '--tc-canvas': '#161616',
    '--tc-surface': '#262626',
    '--tc-surface-subtle': '#1F1F1F',
    '--tc-border': '#393939',
    '--tc-ink-primary': '#F4F4F4',
    '--tc-ink-secondary': '#C6C6C6',
    '--tc-cta-bg': '#F4F4F4',
    '--tc-cta-ink': '#161616',
    '--tc-accent-blue': '#78A9FF',
    '--tc-header-bg': '#262626',
    '--tc-header-ink': '#F4F4F4',
    '--tc-chip-new-bg': '#198038',
    '--tc-chip-new-ink': '#DEFBE6',
    '--tc-status-red-bg': '#520408',
    '--tc-status-red-border': '#FA4D56',
    '--tc-status-red-ink': '#FFD7D9',
    '--tc-status-yellow-bg': '#483700',
    '--tc-status-yellow-border': '#F1C21B',
    '--tc-status-yellow-ink': '#FCF4D6',
    '--tc-status-green-bg': '#044317',
    '--tc-status-green-border': '#42BE65',
    '--tc-status-green-ink': '#DEFBE6'
  },
  shared: {
    '--tc-radius-card': '20px',
    '--tc-radius-tile': '16px',
    '--tc-radius-pill': '999px',
    '--tc-font-sans': "'IBM Plex Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    '--tc-font-mono': "'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, monospace"
  }
};

export function loadDefaultLinksSync(customPath = BUNDLED_DEFAULT_LINKS_PATH) {
  const raw = fs.readFileSync(customPath || BUNDLED_DEFAULT_LINKS_PATH, 'utf8');
  return JSON.parse(raw);
}

const BUNDLED_LINKS = loadDefaultLinksSync();
export const DEFAULT_APPS = BUNDLED_LINKS.apps;
export const RECOMMENDED_IBM_SAAS = BUNDLED_LINKS.recommendedSaas;
export const DEFAULT_ENABLED_SKILLS = [
  'catch-me-up',
  'connect-coding-agent',
  'deploy-first-project',
  'format-team-note',
  'project-export-lookup',
  'set-up-workspace',
  'summarize-projects',
  'team-da-architect',
  'what-needs-attention'
];

/** Button text for the starter skills' pills in Ask. */
export const DEFAULT_SKILL_LABELS = {
  'what-needs-attention': 'What needs attention?',
  'summarize-projects': 'Summarize our projects',
  'deploy-first-project': 'Deploy our first project',
  'set-up-workspace': 'Set up this workspace',
  'connect-coding-agent': 'Connect IBM Bob / Claude',
  'project-export-lookup': 'Look up project outputs',
  'team-da-architect': 'Plan new infrastructure',
  'pr-and-release-check': 'Check a PR or release',
  'onboard-teammate': 'Onboard a teammate'
};

export async function resolveDefaultLinks(config, { fetchImpl = globalThis.fetch } = {}) {
  let manifest = loadDefaultLinksSync(config?.defaultLinksPath);
  if (config?.defaultLinksUrl && fetchImpl) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);
      const res = await fetchImpl(config.defaultLinksUrl, {
        headers: { Accept: 'application/json' },
        signal: controller.signal
      }).finally(() => clearTimeout(timer));
      if (res.ok) {
        const remote = await res.json();
        if (remote && Array.isArray(remote.apps) && Array.isArray(remote.shortcuts)) {
          manifest = {
            version: remote.version || manifest.version,
            apps: remote.apps,
            recommendedSaas: Array.isArray(remote.recommendedSaas) ? remote.recommendedSaas : manifest.recommendedSaas,
            shortcuts: remote.shortcuts
          };
        }
      }
    } catch {
      // Fall back silently to bundled default-links.json
    }
  }
  return manifest;
}

export function applyCatalogLinkToShortcuts(shortcuts, config) {
  const catalogUrl = config?.teamCatalogId
    ? `https://cloud.ibm.com/catalog#private_catalog?catalogId=${encodeURIComponent(config.teamCatalogId)}`
    : 'https://cloud.ibm.com/catalog';
  return (shortcuts || []).map((s) => (s.id === 'team-catalog' ? { ...s, url: catalogUrl } : { ...s }));
}

/**
 * Default shortcuts that duplicated an App tile once billing, IAM, account and the like became Apps (before
 * default-links 1.4.0). A saved shortcut still equal to one of these (same id and URL) was never changed by the team,
 * so it is retired; anything a team added or edited is kept.
 */
export const RETIRED_DEFAULT_SHORTCUTS = [
  { id: 'support-center', url: 'https://cloud.ibm.com/unifiedsupport/supportcenter' },
  { id: 'iam-access', url: 'https://cloud.ibm.com/iam/overview' },
  { id: 'billing-usage', url: 'https://cloud.ibm.com/billing' },
  { id: 'account', url: 'https://cloud.ibm.com/account' },
  { id: 'enterprise', url: 'https://cloud.ibm.com/enterprise' },
  { id: 'cbr', url: 'https://cloud.ibm.com/context-based-restrictions' }
];

/**
 * Retire untouched app-duplicating defaults from saved shortcuts. When any were retired, the current defaults the
 * team doesn't have yet (by id or URL) are added at the end, so the row keeps its everyday pages. Idempotent.
 */
export function migrateDefaultShortcuts(shortcuts, defaults) {
  if (!Array.isArray(shortcuts)) return shortcuts;
  // The old "Catalogs" default opened Catalog Management (now an App); untouched, it becomes today's Catalog default.
  const catalogDefault = (defaults || []).find((d) => d.id === 'team-catalog');
  if (catalogDefault && shortcuts.some((s) => s?.id === 'team-catalog' && s.label === 'Catalogs' && s.url === 'https://cloud.ibm.com/content-mgmt/catalogs')) {
    shortcuts = shortcuts.map((s) => (s?.id === 'team-catalog' && s.label === 'Catalogs' && s.url === 'https://cloud.ibm.com/content-mgmt/catalogs' ? { ...s, label: catalogDefault.label, url: catalogDefault.url } : s));
  }
  const retired = (s) => RETIRED_DEFAULT_SHORTCUTS.some((r) => s && s.id === r.id && String(s.url || '').replace(/\/+$/, '') === r.url);
  if (!shortcuts.some(retired)) return shortcuts;
  const kept = shortcuts.filter((s) => !retired(s));
  const ids = new Set(kept.map((s) => s?.id));
  const urls = new Set(kept.map((s) => String(s?.url || '').replace(/\/+$/, '')));
  for (const d of defaults || []) {
    if (!ids.has(d.id) && !urls.has(String(d.url).replace(/\/+$/, ''))) kept.push({ ...d });
  }
  return kept;
}

export function buildDefaultShortcuts(config, manifest = BUNDLED_LINKS) {
  return applyCatalogLinkToShortcuts(manifest.shortcuts, config);
}

export function buildDefaultConfig(config, manifest = BUNDLED_LINKS) {
  return {
    version: 1,
    title: config.teamName || 'Teamspace',
    brandIcon: 'team',
    customBrandIconUrl: '',
    aiEnabled: config.watsonxEnabled !== false,
    mcpUserTokensEnabled: config.mcpUserTokensEnabled !== false,
    aiMonthlyTokensPerPerson: Number.isInteger(config.aiMonthlyTokensPerPerson) ? config.aiMonthlyTokensPerPerson : 30000,
    // Sample projects next to the real ones, for trying Teamspace out (Customize → Content & layout, or the DA).
    sampleData: false,
    // People who run out of AI tokens can ask an Admin for more (Customize → AI). Admins can turn it off.
    aiAllowanceRequests: true,
    notesMode: 'everyone',
    // Governed agent writes (Customize → AI → Agent actions): off until an Admin turns them on.
    agents: { writeEnabled: false, readOnly: false, actions: { ...DEFAULT_AGENTS_POLICY.actions } },
    // Projects outside Teamspace's resource group that an Admin added (by ID).
    importedProjects: [],
    assistantName: 'Teamspace',
    assistantIcon: 'spark',
    customAssistantIconUrl: '',
    enabledSkills: [...DEFAULT_ENABLED_SKILLS],
    loginUi: {
      headerColor: '#0f62fe',
      tabTitle: config.teamName || 'Teamspace',
      footnote: 'Sign in with your team credentials to access your IBM Cloud workspace.',
      logoDataUrl: ''
    },
    teamCatalogDAs: [],
    statusPulse: { ciAlerts: true, repoAlerts: true },
    ephemeral: { ...DEFAULT_EPHEMERAL_POLICY },
    skillLabels: { ...DEFAULT_SKILL_LABELS },
    skillOrder: [],
    homeLayout: { order: ['ask', 'glance', 'apps', 'projects', 'shortcuts'], hidden: [] },
    projectRepos: {},
    tokens: {
      light: { ...DEFAULT_DESIGN_TOKENS.light },
      dark: { ...DEFAULT_DESIGN_TOKENS.dark },
      shared: { ...DEFAULT_DESIGN_TOKENS.shared }
    },
    apps: (manifest.apps || []).map((a) => ({ ...a })),
    shortcuts: buildDefaultShortcuts(config, manifest),
    pinnedOutputs: config.demoMode
      ? {
          'proj-radio': ['app_url', 'catalog_id'],
          'proj-sandbox': ['vpc_id', 'subnet_cidr'],
          'proj-lake': ['cos_bucket', 'spark_cluster']
        }
      : {}
  };
}

export function buildDefaultNotes(config) {
  if (config.demoMode) {
    return {
      title: 'Q4 Release & Sandbox Notes',
      markdown: [
        '- Deploying new Paver agent on `prod-internal-radio` ([docs/deploy-guide](https://cloud.ibm.com/docs/projects))',
        '- Team sandbox active on `dev-sandbox-vpc` with subnet `10.240.0.0/24`',
        '- Connect IBM Bob via `/mcp` endpoint or [download Team Skills bundle](https://cloud.ibm.com/docs/codeengine)',
        '- Weekly DA architecture review on Thursdays at 10 AM EST'
      ].join('\n'),
      updatedBy: 'Maya',
      updatedAt: new Date(Date.now() - 4 * 60 * 1000).toISOString()
    };
  }
  // A fresh deployment starts with no notes; the UI invites the team to add the first one.
  return {
    title: 'Team Notes',
    markdown: '',
    updatedBy: '',
    updatedAt: ''
  };
}
