// Demo mode only: cost estimates in the shape IBM Cloud's catalog publishes them (made-up amounts), so "What you'll
// get" can be tried without IBM Cloud. One resource of every state: priced, billed by usage and no price listed.
const service = (name, service_, plan, monthlyCost, costComponents) => ({
  name,
  metadata: { catalog: { configuration: { location: service_ === 'cloud-object-storage' ? 'global' : 'us-south', plan, service: service_ } } },
  ...(monthlyCost === undefined ? {} : { monthlyCost }),
  costComponents
});
const usage = (name, unit, price) => ({ name, unit, price });
const fixed = (name, unit, quantity, price) => ({ name, unit, price, monthlyQuantity: quantity, monthlyCost: String(Number(quantity) * Number(price)) });

export const SAMPLE_COST_ESTIMATES = {
  'deploy-arch-ibm-slz-ocp': {
    version: '0.9',
    currency: 'USD',
    timeGenerated: '2026-11-03T10:15:00Z',
    totalMonthlyCost: '775.1',
    summary: { totalDetectedResources: 41, totalNoPriceResources: 31, totalUnsupportedResources: 1 },
    projects: [{
      name: 'sample',
      breakdown: {
        resources: [
          {
            name: 'sample-workload-cluster',
            metadata: { catalog: { serviceId: 'containers.kubernetes.cluster.roks', configuration: { flavor: 'bx2.4x16', kube_version: '4.20_openshift', region: 'us-south', worker_count: 1, zones_count: 2 } } },
            monthlyCost: '655.4',
            costComponents: [fixed('Worker zone us-south-1 (bx2.4x16), 1 worker', 'hours', '730', '0.4489'), fixed('Worker zone us-south-2 (bx2.4x16), 1 worker', 'hours', '730', '0.4489')].map((c) => ({ ...c, monthlyCost: '327.7' }))
          },
          { name: 'module.vpn[0].ibm_is_vpn_gateway.gateway', metadata: { catalog: { configuration: { region: 'us-south' } } }, monthlyCost: '69.85', costComponents: [{ ...fixed('VPN instance hours', 'Hours', '730', '0.0957'), monthlyCost: '69.85' }] },
          { name: 'module.vpn[1].ibm_is_vpn_gateway.gateway', metadata: { catalog: { configuration: { region: 'us-south' } } }, monthlyCost: '49.85', costComponents: [{ ...fixed('VPN instance hours', 'Hours', '730', '0.0683'), monthlyCost: '49.85' }] },
          { name: 'module.vpc.ibm_is_vpc.vpc[0]', metadata: { catalog: { configuration: { region: 'us-south' } } }, monthlyCost: '0', costComponents: [fixed('VPC instance', 'Instance', '1', '0')] },
          service('module.cos.ibm_resource_instance.cos_instance[0]', 'cloud-object-storage', 'standard', undefined, []),
          { name: 'module.cos.ibm_cos_bucket.registry[0]', metadata: { catalog: { configuration: { location: 'us-south', plan: 'standard', storage_class: 'smart' } } }, costComponents: [usage('Storage capacity', 'GB', '0.0248'), usage('Class A requests', '1k API calls', '0.0052')] },
          service('module.kms.ibm_resource_instance.key_protect_instance[0]', 'kms', 'tiered-pricing', undefined, [usage('Key versions free allowance (first 5)', 'Key Versions', '0'), usage('Key versions', 'Key Versions', '1.05')]),
          service('module.logs.ibm_resource_instance.cloud_logs[0]', 'logs', 'standard', undefined, [usage('Store and search', 'GB/Hour', '0.45'), usage('Analyze and alert', 'GB/Hour', '0.7')])
        ]
      }
    }]
  }
};

/** Demo mode only: the diagrams IBM publishes for that template (public files, shown as pictures like any other). */
const OCP_DIAGRAMS = 'https://raw.githubusercontent.com/terraform-ibm-modules/terraform-ibm-base-ocp-vpc/refs/heads/main/reference-architectures';
export const SAMPLE_DIAGRAMS = {
  'deploy-arch-ibm-slz-ocp': [
    { url: `${OCP_DIAGRAMS}/deployable-architecture-ocp-cluster-qs.svg`, caption: 'Red Hat OpenShift cluster topology - QuickStart (Basic and simple)', description: 'An OpenShift cluster in one zone of a VPC, with a bucket for its image registry.' },
    { url: `${OCP_DIAGRAMS}/deployable-architecture-ocp-cluster.svg`, caption: 'Red Hat OpenShift cluster topology - Standard', description: 'The same cluster across three zones, with optional logging, monitoring and key management.' }
  ]
};
