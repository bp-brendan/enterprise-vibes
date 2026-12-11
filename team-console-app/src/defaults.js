import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BUNDLED_DEFAULT_LINKS_PATH = path.resolve(__dirname, '..', 'config', 'default-links.json');

export const DEFAULT_DESIGN_TOKENS = {
  light: {
    '--tc-canvas': '#F4F5F7',
    '--tc-surface': '#FFFFFF',
    '--tc-border': '#E6E8EC',
    '--tc-ink-primary': '#161616',
    '--tc-ink-secondary': '#525252',
    '--tc-cta-bg': '#262626',
    '--tc-cta-ink': '#FFFFFF',
    '--tc-accent-blue': '#0F62FE',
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
    '--tc-border': '#393939',
    '--tc-ink-primary': '#F4F4F4',
    '--tc-ink-secondary': '#C6C6C6',
    '--tc-cta-bg': '#F4F4F4',
    '--tc-cta-ink': '#161616',
    '--tc-accent-blue': '#78A9FF',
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
export const DEFAULT_ENABLED_SKILLS = ['project-export-lookup', 'team-da-architect'];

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
    : 'https://cloud.ibm.com/admin/catalogs/private';
  return (shortcuts || []).map((s) => (s.id === 'team-catalog' ? { ...s, url: catalogUrl } : { ...s }));
}

export function buildDefaultShortcuts(config, manifest = BUNDLED_LINKS) {
  return applyCatalogLinkToShortcuts(manifest.shortcuts, config);
}

export function buildDefaultConfig(config, manifest = BUNDLED_LINKS) {
  return {
    version: 1,
    title: config.teamName || 'Team Console',
    brandIcon: 'grid',
    customBrandIconUrl: '',
    aiEnabled: config.watsonxEnabled !== false,
    assistantName: 'Team Console',
    assistantIcon: 'spark',
    customAssistantIconUrl: '',
    enabledSkills: [...DEFAULT_ENABLED_SKILLS],
    loginUi: {
      headerColor: '#0f62fe',
      tabTitle: config.teamName || 'Team Console',
      footnote: 'Sign in with your team credentials to access your IBM Cloud workspace.',
      logoDataUrl: ''
    },
    teamCatalogDAs: [],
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
  return {
    title: `${config.teamName || 'Team'} Workspace Notes`,
    markdown: [
      '- Welcome to **Team Console** — shared notes are visible and editable by all team members.',
      '- Use **+ New project** to deploy from your Team Catalog, or click **Connect AI** to wire IBM Bob / Claude Code to `/mcp`.',
      '- Add release schedules, runbook links, and environment notes here.'
    ].join('\n'),
    updatedBy: 'System',
    updatedAt: new Date().toISOString()
  };
}
