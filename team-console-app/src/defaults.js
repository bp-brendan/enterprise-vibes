import { DEFAULT_EPHEMERAL_POLICY } from './ephemeral.js';
import { defaultRoutes } from '../public/notificationEvents.js';
import { DEFAULT_AGENTS_POLICY } from './agentActions.js';
import fs from 'node:fs';
import { DEFAULT_ICON_PACK } from '../public/iconPacks.js';
import { DEFAULT_ASK_SUBTITLE, DEFAULT_FONTS, DEFAULT_THEME, themeShared, themeTokens } from '../public/themes.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BUNDLED_DEFAULT_LINKS_PATH = path.resolve(__dirname, '..', 'config', 'default-links.json');

export const DEFAULT_DESIGN_TOKENS = {
  ...themeTokens(DEFAULT_THEME),
  shared: {
    '--tc-radius-card': '20px',
    '--tc-radius-tile': '16px',
    '--tc-radius-pill': '999px',
    '--tc-font-sans': "'IBM Plex Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    '--tc-font-mono': "'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
    ...themeShared(DEFAULT_THEME)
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
  'carbon-diagram-style',
  'catch-me-up',
  'connect-coding-agent',
  'deploy-first-project',
  'format-team-note',
  'make-a-card',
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

/** The default line on the sign-in page, per sign-in method. An unchanged one follows when the method changes (store.js). */
export const SIGN_IN_FOOTNOTES = {
  'app-id': 'Sign in with your team credentials to access your IBM Cloud workspace.',
  passkey: 'Sign in to open your team’s IBM Cloud workspace.'
};

export function buildDefaultConfig(config, manifest = BUNDLED_LINKS) {
  return {
    version: 1,
    title: config.teamName || 'Workplane',
    brandIcon: 'team',
    customBrandIconUrl: '',
    aiEnabled: config.watsonxEnabled !== false,
    mcpUserTokensEnabled: config.mcpUserTokensEnabled !== false,
    aiMonthlyTokensPerPerson: Number.isInteger(config.aiMonthlyTokensPerPerson) ? config.aiMonthlyTokensPerPerson : 30000,
    // Sample projects next to the real ones, for trying Workplane out (Customize → Content & layout, or the DA).
    sampleData: false,
    // People who run out of AI tokens can ask an Admin for more (Customize → AI). Admins can turn it off.
    aiAllowanceRequests: true,
    aiAttachments: true,
    notesMode: 'everyone',
    // No chips on Home until someone pins one. The cards themselves are in Ask and in Choose cards.
    cards: { enabled: true, teamPins: [] },
    // Who sees Activity (everyone) and which types members don't see (none).
    activityAdminsOnly: false,
    activityHiddenTypes: [],
    // Governed agent writes (Customize → AI → Agent actions): off until an Admin turns them on.
    agents: { writeEnabled: false, readOnly: false, actions: { ...DEFAULT_AGENTS_POLICY.actions } },
    notifications: { enabled: true, routes: defaultRoutes() },
    // Projects outside Workplane's resource group that an Admin added (by ID).
    importedProjects: [],
    assistantName: 'Workplane',
    assistantSubtitle: DEFAULT_ASK_SUBTITLE,
    assistantIcon: 'spark',
    customAssistantIconUrl: '',
    enabledSkills: [...DEFAULT_ENABLED_SKILLS],
    loginUi: {
      headerColor: '#0f62fe',
      tabTitle: config.teamName || 'Workplane',
      footnote: SIGN_IN_FOOTNOTES[config.passkeyMode ? 'passkey' : 'app-id'],
      logoDataUrl: ''
    },
    teamCatalogDAs: [],
    statusPulse: { ciAlerts: true, repoAlerts: true },
    ephemeral: { ...DEFAULT_EPHEMERAL_POLICY },
    // Team catalog deploys go to these resource groups; empty means Workplane's own group only.
    deploy: { allowedResourceGroups: [] },
    skillLabels: { ...DEFAULT_SKILL_LABELS },
    skillOrder: [],
    homeLayout: { order: ['ask', 'cards', 'glance', 'apps', 'projects', 'shortcuts'], hidden: [] },
    projectRepos: {},
    theme: DEFAULT_THEME,
    iconPack: DEFAULT_ICON_PACK,
    fonts: { ...DEFAULT_FONTS },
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
        '- Connect IBM Bob via `/mcp` endpoint or [download team skills bundle](https://cloud.ibm.com/docs/codeengine)',
        '- Weekly DA architecture review on Thursdays at 10 AM EST'
      ].join('\n'),
      updatedBy: 'Maya',
      updatedAt: new Date(Date.now() - 4 * 60 * 1000).toISOString()
    };
  }
  // A fresh deployment starts with no notes; the UI invites the team to add the first one.
  return {
    title: '',
    markdown: '',
    updatedBy: '',
    updatedAt: ''
  };
}
