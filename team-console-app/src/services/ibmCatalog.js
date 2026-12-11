import { logError } from '../errors.js';

const CURATED_IBM_ARCHITECTURES = [
  {
    id: 'da-enterprise-vibes',
    catalogId: 'ibm-cloud-curated',
    name: 'enterprise-vibes',
    label: 'Enterprise Vibes Clubhouse',
    description: 'AI-ready static website studio and hosted site on free Code Engine, COS Lite, and watsonx.ai Lite.',
    flavor: 'Quickstart ($0)',
    region: 'us-south',
    costTier: '$0 Lite',
    consoleUrl: 'https://cloud.ibm.com/catalog/architecture/deployable-architectures',
    variables: [
      { key: 'prefix', label: 'Deployment Prefix', default: 'evibes', required: false },
      { key: 'region', label: 'Region', default: 'us-south', required: false }
    ]
  },
  {
    id: 'da-vpc-landing-zone',
    catalogId: 'ibm-cloud-curated',
    name: 'deploy-arch-ibm-slz-vpc',
    label: 'VPC Landing Zone (Quickstart)',
    description: 'Secure multi-zone IBM Cloud VPC with subnets, security groups, and public gateway defaults.',
    flavor: 'Quickstart',
    region: 'us-south',
    costTier: 'Usage-based',
    consoleUrl: 'https://cloud.ibm.com/catalog/architecture/deploy-arch-ibm-slz-vpc',
    variables: [
      { key: 'prefix', label: 'Resource Prefix', default: 'team-vpc', required: true },
      { key: 'region', label: 'Region', default: 'us-south', required: false }
    ]
  },
  {
    id: 'da-roks-quickstart',
    catalogId: 'ibm-cloud-curated',
    name: 'deploy-arch-ibm-slz-ocp',
    label: 'Red Hat OpenShift on IBM Cloud',
    description: 'Managed ROKS cluster foundation configured with IAM policies and VPC networking.',
    flavor: 'Quickstart',
    region: 'us-east',
    costTier: 'Paid cluster',
    consoleUrl: 'https://cloud.ibm.com/catalog/architecture/deploy-arch-ibm-slz-ocp',
    variables: [
      { key: 'prefix', label: 'Cluster Prefix', default: 'team-ocp', required: true },
      { key: 'region', label: 'Region', default: 'us-east', required: false }
    ]
  },
  {
    id: 'da-watsonx-starter',
    catalogId: 'ibm-cloud-curated',
    name: 'deploy-arch-ibm-watsonx-ai',
    label: 'watsonx.ai Studio & Runtime',
    description: 'Deploy watsonx.ai Studio, Runtime, and a backed Cloud Object Storage project.',
    flavor: 'Lite / Free',
    region: 'us-south',
    costTier: '$0 Lite',
    consoleUrl: 'https://cloud.ibm.com/catalog/architecture/deploy-arch-ibm-watsonx-ai',
    variables: [
      { key: 'prefix', label: 'Workspace Prefix', default: 'team-wx', required: true },
      { key: 'region', label: 'Region', default: 'us-south', required: false }
    ]
  }
];

export function createCatalogService(config, { iamClient, fetchImpl = globalThis.fetch } = {}) {
  async function getTeamCatalog() {
    const teamCatalogUrl = config.teamCatalogId
      ? `https://cloud.ibm.com/catalog#private_catalog?catalogId=${encodeURIComponent(config.teamCatalogId)}`
      : 'https://cloud.ibm.com/admin/catalogs/private';

    let privateOfferings = [];
    if (!config.demoMode && iamClient?.isConfigured() && config.teamCatalogId) {
      try {
        const token = await iamClient.getAccessToken();
        const res = await fetchImpl(
          `${config.catalogApiUrl}/api/v1-beta/catalogs/${encodeURIComponent(config.teamCatalogId)}/offerings`,
          { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } }
        );
        if (res.ok) {
          const data = await res.json();
          const list = Array.isArray(data?.resources) ? data.resources : [];
          privateOfferings = list.map((o) => ({
            id: o.id,
            catalogId: config.teamCatalogId,
            name: o.name,
            label: o.label || o.name,
            description: o.short_description || 'Private team catalog offering',
            flavor: o.kinds?.[0]?.flavors?.[0]?.label || 'Default',
            region: config.region,
            consoleUrl: teamCatalogUrl,
            variables: [{ key: 'prefix', label: 'Prefix', default: 'team', required: false }]
          }));
        }
      } catch (err) {
        logError('Private catalog lookup failed', err);
      }
    }

    return {
      teamCatalogId: config.teamCatalogId || null,
      teamCatalogUrl,
      privateOfferings,
      curatedOfferings: CURATED_IBM_ARCHITECTURES
    };
  }

  return { getTeamCatalog };
}
