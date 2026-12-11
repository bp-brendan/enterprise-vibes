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

export const DEFAULT_APPS = [
  {
    id: 'ibm-paver',
    name: 'IBM Paver',
    description: 'Agentic cloud ops & insights',
    url: 'https://cloud.ibm.com/catalog/services/paver',
    icon: 'paver',
    badge: 'New'
  },
  {
    id: 'watsonx-ai',
    name: 'watsonx.ai',
    description: 'Prompt Lab, studio & Granite models',
    url: 'https://dataplatform.cloud.ibm.com/wx/home',
    icon: 'watsonx',
    badge: ''
  },
  {
    id: 'watsonx-orchestrate',
    name: 'watsonx Orchestrate',
    description: 'AI agents & workflow automation',
    url: 'https://cloud.ibm.com/catalog/services/watsonx-orchestrate',
    icon: 'orchestrate',
    badge: ''
  },
  {
    id: 'ibm-quantum',
    name: 'IBM Quantum Platform',
    description: 'Quantum systems & Qiskit Runtime',
    url: 'https://quantum.cloud.ibm.com/',
    icon: 'quantum',
    badge: ''
  },
  {
    id: 'openshift',
    name: 'Red Hat OpenShift',
    description: 'Managed ROKS enterprise cluster hub',
    url: 'https://cloud.ibm.com/kubernetes/overview?platformType=openshift',
    icon: 'openshift',
    badge: ''
  },
  {
    id: 'infrastructure',
    name: 'Infrastructure',
    description: 'VPC, Virtual Servers & networking',
    url: 'https://cloud.ibm.com/infrastructure/overview',
    icon: 'infrastructure',
    badge: ''
  },
  {
    id: 'observability',
    name: 'Observability',
    description: 'Logs, metrics & monitoring hub',
    url: 'https://cloud.ibm.com/observe',
    icon: 'observability',
    badge: ''
  },
  {
    id: 'security-compliance',
    name: 'Security & Compliance',
    description: 'SCC posture & governance',
    url: 'https://cloud.ibm.com/security-compliance/overview',
    icon: 'security',
    badge: ''
  },
  {
    id: 'cloudability',
    name: 'IBM Cloudability',
    description: 'FinOps & cloud spend optimization',
    url: 'https://cloud.ibm.com/billing',
    icon: 'cloudability',
    badge: ''
  }
];

export const RECOMMENDED_IBM_SAAS = [
  {
    id: 'watsonx-governance',
    name: 'IBM watsonx.governance',
    description: 'AI governance, model risk & agent discovery',
    url: 'https://cloud.ibm.com/catalog/services/watsonxgovernance',
    icon: 'security',
    badge: ''
  },
  {
    id: 'watsonx-data-integration',
    name: 'IBM watsonx.data integration',
    description: 'Multitenant data observability & visual ETL/ELT',
    url: 'https://cloud.ibm.com/catalog/services/watsonx-data-integration',
    icon: 'watsonx',
    badge: ''
  },
  {
    id: 'watsonx-code-assistant',
    name: 'IBM watsonx Code Assistant',
    description: 'Generative AI coding & modernization assistant',
    url: 'https://cloud.ibm.com/catalog/services/watsonx-code-assistant',
    icon: 'orchestrate',
    badge: ''
  },
  {
    id: 'ibm-verify',
    name: 'IBM Verify',
    description: 'SaaS identity, SSO & MFA',
    url: 'https://cloud.ibm.com/catalog/services/security-verify',
    icon: 'security',
    badge: ''
  },
  {
    id: 'cognos-analytics',
    name: 'IBM Cognos Analytics',
    description: 'Multitenant BI & dashboarding SaaS',
    url: 'https://cloud.ibm.com/catalog/services/cognos-analytics',
    icon: 'observability',
    badge: ''
  }
];

export function buildDefaultShortcuts(config) {
  const catalogUrl = config.teamCatalogId
    ? `https://cloud.ibm.com/catalog#private_catalog?catalogId=${encodeURIComponent(config.teamCatalogId)}`
    : 'https://cloud.ibm.com/admin/catalogs/private';
  return [
    { id: 'resource-list', label: 'Resource list', url: 'https://cloud.ibm.com/resources', adminOnly: false },
    { id: 'support-center', label: 'Support center', url: 'https://cloud.ibm.com/unifiedsupport/supportcenter', adminOnly: false },
    { id: 'iam-access', label: 'IAM Access', url: 'https://cloud.ibm.com/iam/overview', adminOnly: false },
    { id: 'team-catalog', label: 'Team Catalog', url: catalogUrl, adminOnly: false },
    { id: 'billing-usage', label: 'Billing & usage', url: 'https://cloud.ibm.com/billing', adminOnly: true }
  ];
}

export function buildDefaultConfig(config) {
  return {
    version: 1,
    title: config.teamName || 'Team Console',
    brandIcon: 'grid',
    customBrandIconUrl: '',
    tokens: {
      light: { ...DEFAULT_DESIGN_TOKENS.light },
      dark: { ...DEFAULT_DESIGN_TOKENS.dark },
      shared: { ...DEFAULT_DESIGN_TOKENS.shared }
    },
    apps: DEFAULT_APPS.map((a) => ({ ...a })),
    shortcuts: buildDefaultShortcuts(config),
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
