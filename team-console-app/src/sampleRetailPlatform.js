// A large, realistic but entirely synthetic Terraform v4 state for the sample project "retail-platform-prod" (a
// fictional retailer), used by DEMO_MODE and sample data to pressure-test the architecture diagram, and as a test
// fixture (test/fixtures/architecture/g-retail-platform-prod.state.json is this output for us-south / us-east).
// No real IDs or secrets: CRNs use a placeholder account, names use workplane.example, and every "sensitive" value
// is a marker string that sanitizeState must drop (its tests check that none of them leak).

export const RETAIL_SECRET_MARKER = 'retail-demo-secret-never-shown'; // pragma: allowlist secret
const ACCOUNT = 'a/0123456789abcdef0123456789abcdef';
const ZONES = ['zone-1', 'zone-2', 'zone-3'];

/**
 * The state for a primary region (default us-south) with a disaster-recovery footprint in `dr` (default us-east).
 * Deterministic: the same arguments always give the same JSON.
 */
export function retailPlatformState(region = 'us-south', dr = 'us-east') {
  const resources = [];
  let seq = 0;
  const crn = (svc, reg, kind) => `crn:v1:bluemix:public:${svc}:${reg}:${ACCOUNT}:${String((seq += 1)).padStart(4, '0')}-${kind}::`;
  /**
   * One resource block. `inst` is a list of instances ({ key, deps, svc, reg, secret, status }); instance keys become
   * index_key (count or for_each on the resource). `flag` adds a sensitive attribute flagged in sensitive_attributes.
   */
  const add = (module, type, name, inst = [{}]) => {
    resources.push({
      mode: 'managed',
      type,
      name,
      provider: `provider["registry.terraform.io/${type.split('_')[0] === 'ibm' ? 'ibm-cloud/ibm' : `hashicorp/${type.split('_')[0]}`}"]`,
      ...(module ? { module } : {}),
      instances: inst.map((i) => {
        const reg = i.reg || region;
        const attrs = {
          id: `${name.replace(/_/g, '-')}${i.key !== undefined ? `-${i.key}` : ''}-0000`,
          name: `retail-${name.replace(/_/g, '-')}${i.key !== undefined ? `-${i.key}` : ''}`,
          ...(i.svc ? { crn: crn(i.svc, i.svc === 'cloud-object-storage' && !i.regional ? 'global' : reg, type.replace(/^ibm_/, '')) } : {}),
          ...(i.svc || type.startsWith('ibm_') ? { region: i.svc === 'cloud-object-storage' && !i.regional ? 'global' : reg } : {}),
          tags: ['env:prod', 'app:retail-platform', 'owner:platform-team'],
          ...(i.flag ? { [i.flag]: `${RETAIL_SECRET_MARKER}-${name}` } : {})
        };
        return {
          ...(i.key !== undefined ? { index_key: i.key } : {}),
          schema_version: 0,
          attributes: attrs,
          sensitive_attributes: i.flag ? [[{ type: 'get_attr', value: i.flag }]] : [],
          dependencies: [...(i.deps || [])].sort(),
          ...(i.status ? { status: i.status } : {})
        };
      })
    });
  };
  const each = (keys, f) => keys.map((key, n) => ({ key, ...f(key, n) }));
  const count = (n, f = () => ({})) => Array.from({ length: n }, (_, i) => ({ key: i, ...f(i) }));

  /* ---------- landing zone: management + workload VPCs, 3 zones each, transit and VPN ---------- */
  const LZ = 'module.landing_zone';
  add(LZ, 'ibm_resource_group', 'platform');
  add(LZ, 'ibm_resource_group', 'workload');
  add(LZ, 'ibm_resource_group', 'observability');
  add(LZ, 'ibm_resource_instance', 'flow_logs_cos', [{ svc: 'cloud-object-storage', deps: [`${LZ}.ibm_resource_group.observability`] }]);
  add(LZ, 'ibm_cos_bucket', 'flow_logs', [{ svc: 'cloud-object-storage', regional: true, deps: [`${LZ}.ibm_resource_instance.flow_logs_cos`, 'module.ocp.module.kms.ibm_kms_key.cos'] }]);
  add(LZ, 'ibm_iam_authorization_policy', 'flow_logs_to_cos', [{ deps: [`${LZ}.ibm_cos_bucket.flow_logs`] }]);
  for (const net of ['management', 'workload']) {
    const M = `${LZ}.module.vpc["${net}"]`;
    const rg = `${LZ}.ibm_resource_group.${net === 'management' ? 'platform' : 'workload'}`;
    add(M, 'ibm_is_vpc', 'vpc', [{ svc: 'is', deps: [rg] }]);
    add(M, 'ibm_is_vpc_address_prefix', 'prefix', count(3, () => ({ deps: [`${M}.ibm_is_vpc.vpc`] })));
    add(M, 'ibm_is_vpc_routing_table', 'routes', [{ deps: [`${M}.ibm_is_vpc.vpc`] }]);
    add(M, 'ibm_is_public_gateway', 'gateway', each(ZONES, () => ({ svc: 'is', deps: [`${M}.ibm_is_vpc.vpc`] })));
    add(M, 'ibm_is_network_acl', 'acl', [{ svc: 'is', deps: [`${M}.ibm_is_vpc.vpc`] }]);
    add(M, 'ibm_is_network_acl_rule', 'rule', count(net === 'workload' ? 8 : 6, () => ({ deps: [`${M}.ibm_is_network_acl.acl`] })));
    const tiers = net === 'workload' ? ['app', 'data', 'edge'] : ['ops'];
    for (const tier of tiers) {
      add(M, 'ibm_is_subnet', `${tier}_subnet`, each(ZONES, () => ({ svc: 'is', deps: [`${M}.ibm_is_vpc.vpc`, `${M}.ibm_is_public_gateway.gateway`, `${M}.ibm_is_network_acl.acl`, `${M}.ibm_is_vpc_address_prefix.prefix`] })));
    }
    add(M, 'ibm_is_security_group', 'base', [{ svc: 'is', deps: [`${M}.ibm_is_vpc.vpc`] }]);
    add(M, 'ibm_is_security_group_rule', 'base_rules', count(net === 'workload' ? 10 : 6, () => ({ deps: [`${M}.ibm_is_security_group.base`] })));
    add(M, 'ibm_is_flow_log', 'flow_logs', [{ svc: 'is', deps: [`${M}.ibm_is_vpc.vpc`, `${LZ}.ibm_cos_bucket.flow_logs`, `${LZ}.ibm_iam_authorization_policy.flow_logs_to_cos`] }]);
    const vpes = net === 'workload' ? ['cos', 'postgres', 'redis', 'event-streams', 'secrets-manager'] : ['cos', 'kms'];
    add(M, 'ibm_is_virtual_endpoint_gateway', 'vpe', each(vpes, () => ({ svc: 'is', deps: [`${M}.ibm_is_vpc.vpc`, `${M}.ibm_is_subnet.${tiers[0]}_subnet`, `${M}.ibm_is_security_group.base`] })));
  }
  // The management VPC's bastion security group: its rule is the one Projects reports as drifted.
  const MGMT = `${LZ}.module.vpc["management"]`;
  add(MGMT, 'ibm_is_security_group', 'bastion', [{ svc: 'is', deps: [`${MGMT}.ibm_is_vpc.vpc`] }]);
  add(MGMT, 'ibm_is_security_group_rule', 'bastion_ssh_in', [{ deps: [`${MGMT}.ibm_is_security_group.bastion`] }]);
  add(MGMT, 'ibm_is_vpn_gateway', 'vpn', [{ svc: 'is', deps: [`${MGMT}.ibm_is_subnet.ops_subnet`] }]);
  add(MGMT, 'ibm_is_ike_policy', 'store_network', [{ svc: 'is' }]);
  add(MGMT, 'ibm_is_ipsec_policy', 'store_network', [{ svc: 'is' }]);
  add(MGMT, 'ibm_is_vpn_gateway_connection', 'store_network', [{ deps: [`${MGMT}.ibm_is_vpn_gateway.vpn`, `${MGMT}.ibm_is_ike_policy.store_network`, `${MGMT}.ibm_is_ipsec_policy.store_network`], flag: 'preshared_key' }]);
  add(LZ, 'ibm_tg_gateway', 'transit', [{ svc: 'transit', deps: [`${LZ}.ibm_resource_group.platform`] }]);
  add(LZ, 'ibm_tg_connection', 'vpc', each(['management', 'workload', 'dr'], (k) => ({ deps: [`${LZ}.ibm_tg_gateway.transit`, k === 'dr' ? 'module.dr_landing_zone.ibm_is_vpc.vpc' : `${LZ}.module.vpc["${k}"].ibm_is_vpc.vpc`] })));

  /* ---------- disaster recovery footprint (us-east) ---------- */
  const DR = 'module.dr_landing_zone';
  add(DR, 'ibm_is_vpc', 'vpc', [{ svc: 'is', reg: dr, deps: [`${LZ}.ibm_resource_group.workload`] }]);
  add(DR, 'ibm_is_public_gateway', 'gateway', each(ZONES, () => ({ svc: 'is', reg: dr, deps: [`${DR}.ibm_is_vpc.vpc`] })));
  add(DR, 'ibm_is_subnet', 'app_subnet', each(ZONES, () => ({ svc: 'is', reg: dr, deps: [`${DR}.ibm_is_vpc.vpc`, `${DR}.ibm_is_public_gateway.gateway`] })));
  add(DR, 'ibm_is_security_group', 'base', [{ svc: 'is', reg: dr, deps: [`${DR}.ibm_is_vpc.vpc`] }]);
  add(DR, 'ibm_is_security_group_rule', 'base_rules', count(6, () => ({ deps: [`${DR}.ibm_is_security_group.base`] })));
  add(DR, 'ibm_is_virtual_endpoint_gateway', 'cos', [{ svc: 'is', reg: dr, deps: [`${DR}.ibm_is_subnet.app_subnet`, `${DR}.ibm_is_security_group.base`] }]);
  add(DR, 'ibm_cos_bucket', 'dr_backups', [{ svc: 'cloud-object-storage', regional: true, reg: dr, deps: ['module.ocp.module.cos.ibm_resource_instance.cos', 'module.ocp.module.kms.ibm_kms_key.cos'] }]);

  /* ---------- Red Hat OpenShift on VPC, with backup, keys, secrets and observability agents ---------- */
  const OCP = 'module.ocp';
  const W = `${LZ}.module.vpc["workload"]`;
  const KMS = `${OCP}.module.kms`;
  add(KMS, 'ibm_resource_instance', 'key_protect', [{ svc: 'kms', deps: [`${LZ}.ibm_resource_group.platform`] }]);
  add(KMS, 'ibm_kms_key_rings', 'retail', [{ deps: [`${KMS}.ibm_resource_instance.key_protect`] }]);
  for (const k of ['cluster', 'cos', 'databases', 'event_streams']) add(KMS, 'ibm_kms_key', k, [{ deps: [`${KMS}.ibm_resource_instance.key_protect`, `${KMS}.ibm_kms_key_rings.retail`], flag: 'payload' }]);
  add(KMS, 'ibm_iam_authorization_policy', 'block_storage_to_kms', [{ deps: [`${KMS}.ibm_resource_instance.key_protect`] }]);
  const COS = `${OCP}.module.cos`;
  add(COS, 'ibm_resource_instance', 'cos', [{ svc: 'cloud-object-storage', deps: [`${LZ}.ibm_resource_group.platform`] }]);
  add(COS, 'ibm_iam_authorization_policy', 'cos_to_kms', [{ deps: [`${COS}.ibm_resource_instance.cos`, `${KMS}.ibm_resource_instance.key_protect`] }]);
  add(COS, 'ibm_cos_bucket', 'registry_backup', [{ svc: 'cloud-object-storage', regional: true, deps: [`${COS}.ibm_resource_instance.cos`, `${KMS}.ibm_kms_key.cos`, `${COS}.ibm_iam_authorization_policy.cos_to_kms`] }]);
  add(COS, 'ibm_cos_bucket', 'cluster_backup', [{ svc: 'cloud-object-storage', regional: true, deps: [`${COS}.ibm_resource_instance.cos`, `${KMS}.ibm_kms_key.cos`, `${COS}.ibm_iam_authorization_policy.cos_to_kms`] }]);
  add(COS, 'ibm_resource_key', 'backup_hmac', [{ deps: [`${COS}.ibm_resource_instance.cos`], flag: 'credentials_json' }]);
  const CL = `${OCP}.module.cluster`;
  const clusterDeps = [`${W}.ibm_is_vpc.vpc`, `${W}.ibm_is_subnet.app_subnet`, `${W}.ibm_is_security_group.base`, `${KMS}.ibm_kms_key.cluster`, `${COS}.ibm_resource_instance.cos`, `${KMS}.ibm_iam_authorization_policy.block_storage_to_kms`];
  add(CL, 'ibm_container_vpc_cluster', 'cluster', [{ svc: 'containers-kubernetes', deps: clusterDeps }]);
  for (const pool of ['infra', 'storefront', 'batch']) add(CL, 'ibm_container_vpc_worker_pool', pool, [{ deps: [`${CL}.ibm_container_vpc_cluster.cluster`, `${W}.ibm_is_subnet.app_subnet`] }]);
  add(CL, 'ibm_container_addons', 'addons', [{ deps: [`${CL}.ibm_container_vpc_cluster.cluster`] }]);
  add(CL, 'ibm_container_vpc_alb', 'public', each(ZONES, () => ({ deps: [`${CL}.ibm_container_vpc_cluster.cluster`] })));
  add(CL, 'ibm_container_ingress_secret_tls', 'storefront', [{ deps: [`${CL}.ibm_container_vpc_cluster.cluster`, `${OCP}.module.secrets_manager.ibm_sm_public_certificate.storefront`] }]);
  add(CL, 'ibm_iam_authorization_policy', 'cluster_to_secrets_manager', [{ deps: [`${CL}.ibm_container_vpc_cluster.cluster`, `${OCP}.module.secrets_manager.ibm_resource_instance.secrets_manager`] }]);
  const SM = `${OCP}.module.secrets_manager`;
  add(SM, 'ibm_resource_instance', 'secrets_manager', [{ svc: 'secrets-manager', deps: [`${LZ}.ibm_resource_group.platform`, `${KMS}.ibm_kms_key.cluster`] }]);
  add(SM, 'ibm_sm_secret_group', 'group', each(['ingress', 'apps', 'databases', 'ci'], () => ({ deps: [`${SM}.ibm_resource_instance.secrets_manager`] })));
  add(SM, 'ibm_sm_public_certificate', 'storefront', [{ deps: [`${SM}.ibm_sm_secret_group.group`, 'module.edge.ibm_cis_domain.shop'], flag: 'private_key' }]);
  add(SM, 'ibm_sm_arbitrary_secret', 'postgres_conn', [{ deps: [`${SM}.ibm_sm_secret_group.group`, 'module.data.ibm_database.postgres'], flag: 'payload' }]);
  add(SM, 'ibm_sm_arbitrary_secret', 'redis_conn', [{ deps: [`${SM}.ibm_sm_secret_group.group`, 'module.data.ibm_database.redis'], flag: 'payload' }]);
  add(SM, 'ibm_sm_iam_credentials_secret', 'ci_deployer', [{ deps: [`${SM}.ibm_sm_secret_group.group`, 'module.iam.ibm_iam_service_id.ci'], flag: 'api_key' }]);
  add(SM, 'ibm_sm_service_credentials_secret', 'event_streams', [{ deps: [`${SM}.ibm_sm_secret_group.group`, 'module.data.ibm_resource_instance.event_streams'], flag: 'credentials' }]);
  const OBS = `${OCP}.module.observability_agents`;
  add(OBS, 'kubernetes_namespace', 'observability', [{ deps: [`${CL}.ibm_container_vpc_cluster.cluster`] }]);
  add(OBS, 'kubernetes_secret', 'logs_ingestion', [{ deps: [`${OBS}.kubernetes_namespace.observability`, 'module.observability.ibm_resource_instance.cloud_logs'], flag: 'data' }]);
  add(OBS, 'kubernetes_secret', 'monitoring_access_key', [{ key: 'monitoring', deps: [`${OBS}.kubernetes_namespace.observability`, 'module.observability.ibm_resource_key.monitoring'], flag: 'data' }]);
  add(OBS, 'kubernetes_config_map', 'agent_config', [{ deps: [`${OBS}.kubernetes_namespace.observability`] }]);
  add(OBS, 'kubernetes_service_account', 'agents', [{ deps: [`${OBS}.kubernetes_namespace.observability`] }]);
  add(OBS, 'helm_release', 'logs_agent', [{ deps: [`${OBS}.kubernetes_secret.logs_ingestion`, `${OBS}.kubernetes_config_map.agent_config`, `${OBS}.kubernetes_service_account.agents`] }]);
  add(OBS, 'helm_release', 'monitoring_agent', [{ deps: [`${OBS}.kubernetes_secret.monitoring_access_key`, `${OBS}.kubernetes_service_account.agents`] }]);

  /* ---------- data tier ---------- */
  const D = 'module.data';
  const dbDeps = [`${KMS}.ibm_kms_key.databases`, `${LZ}.ibm_resource_group.workload`, 'module.data.ibm_iam_authorization_policy.databases_to_kms'];
  add(D, 'ibm_iam_authorization_policy', 'databases_to_kms', [{ deps: [`${KMS}.ibm_resource_instance.key_protect`] }]);
  add(D, 'ibm_database', 'postgres', [{ svc: 'databases-for-postgresql', deps: dbDeps, flag: 'adminpassword' }]);
  add(D, 'ibm_database', 'postgres_replica', [{ svc: 'databases-for-postgresql', reg: dr, deps: [`${D}.ibm_database.postgres`, `${KMS}.ibm_kms_key.databases`], flag: 'adminpassword' }]);
  add(D, 'ibm_database', 'redis', [{ svc: 'databases-for-redis', deps: dbDeps, flag: 'adminpassword' }]);
  add(D, 'ibm_resource_key', 'postgres_app', [{ deps: [`${D}.ibm_database.postgres`], flag: 'credentials' }]);
  add(D, 'ibm_resource_key', 'redis_app', [{ deps: [`${D}.ibm_database.redis`], flag: 'credentials' }]);
  add(D, 'ibm_resource_instance', 'event_streams', [{ svc: 'messagehub', deps: [`${LZ}.ibm_resource_group.workload`, `${KMS}.ibm_kms_key.event_streams`, `${D}.ibm_iam_authorization_policy.event_streams_to_kms`] }]);
  add(D, 'ibm_iam_authorization_policy', 'event_streams_to_kms', [{ deps: [`${KMS}.ibm_resource_instance.key_protect`] }]);
  for (const t of ['orders', 'inventory', 'payments', 'clickstream', 'price_changes']) add(D, 'ibm_event_streams_topic', t, [{ deps: [`${D}.ibm_resource_instance.event_streams`] }]);
  add(D, 'ibm_event_streams_schema', 'order_v2', [{ deps: [`${D}.ibm_resource_instance.event_streams`] }]);
  add(D, 'ibm_resource_key', 'event_streams_writer', [{ deps: [`${D}.ibm_resource_instance.event_streams`], flag: 'credentials' }]);
  add(D, 'ibm_cloudant', 'catalog', [{ svc: 'cloudantnosqldb', deps: [`${LZ}.ibm_resource_group.workload`] }]);
  for (const db of ['products', 'carts', 'sessions', 'reviews']) add(D, 'ibm_cloudant_database', db, [{ deps: [`${D}.ibm_cloudant.catalog`] }]);

  /* ---------- serverless edge: Code Engine behind Internet Services (CIS) ---------- */
  const E = 'module.edge';
  add(E, 'ibm_cr_namespace', 'retail', [{ deps: [`${LZ}.ibm_resource_group.workload`] }]);
  add(E, 'ibm_cr_retention_policy', 'retail', [{ deps: [`${E}.ibm_cr_namespace.retail`] }]);
  add(E, 'ibm_code_engine_project', 'edge', [{ svc: 'codeengine', deps: [`${LZ}.ibm_resource_group.workload`] }]);
  add(E, 'ibm_code_engine_secret', 'registry', [{ deps: [`${E}.ibm_code_engine_project.edge`, `${E}.ibm_cr_namespace.retail`], flag: 'data' }]);
  add(E, 'ibm_code_engine_secret', 'event_streams', [{ deps: [`${E}.ibm_code_engine_project.edge`, `${D}.ibm_resource_key.event_streams_writer`], flag: 'data' }]);
  add(E, 'ibm_code_engine_secret', 'postgres', [{ deps: [`${E}.ibm_code_engine_project.edge`, `${D}.ibm_resource_key.postgres_app`], flag: 'data' }]);
  add(E, 'ibm_code_engine_config_map', 'app_config', [{ deps: [`${E}.ibm_code_engine_project.edge`] }]);
  const appDeps = (extra) => [`${E}.ibm_code_engine_project.edge`, `${E}.ibm_code_engine_secret.registry`, `${E}.ibm_code_engine_config_map.app_config`, ...extra];
  add(E, 'ibm_code_engine_app', 'storefront_api', [{ deps: appDeps([`${E}.ibm_code_engine_secret.postgres`, `${D}.ibm_database.redis`, `${D}.ibm_cloudant.catalog`]) }]);
  add(E, 'ibm_code_engine_app', 'checkout', [{ deps: appDeps([`${E}.ibm_code_engine_secret.postgres`, `${E}.ibm_code_engine_secret.event_streams`, `${D}.ibm_database.postgres`]) }]);
  add(E, 'ibm_code_engine_app', 'webhooks', [{ deps: appDeps([`${E}.ibm_code_engine_secret.event_streams`]) }]);
  add(E, 'ibm_code_engine_job', 'nightly_export', [{ deps: appDeps([`${D}.ibm_database.postgres`, `${COS}.ibm_cos_bucket.cluster_backup`]) }]);
  // The one resource left tainted by the last apply (a failed rollout of the reindex job).
  add(E, 'ibm_code_engine_job', 'search_reindex', [{ deps: appDeps([`${D}.ibm_cloudant.catalog`, 'module.ai.ibm_resource_instance.watsonx_data']), status: 'tainted' }]);
  add(E, 'ibm_code_engine_domain_mapping', 'api', [{ deps: [`${E}.ibm_code_engine_app.storefront_api`, `${SM}.ibm_sm_public_certificate.storefront`] }]);
  add(E, 'ibm_cis', 'edge', [{ svc: 'internet-svcs', reg: 'global', deps: [`${LZ}.ibm_resource_group.workload`] }]);
  add(E, 'ibm_cis_domain', 'shop', [{ deps: [`${E}.ibm_cis.edge`] }]);
  add(E, 'ibm_cis_dns_record', 'records', each(['www', 'api', 'checkout', 'status'], () => ({ deps: [`${E}.ibm_cis_domain.shop`] })));
  add(E, 'ibm_cis_healthcheck', 'storefront', [{ deps: [`${E}.ibm_cis.edge`] }]);
  add(E, 'ibm_cis_origin_pool', 'storefront', each([region, dr], () => ({ deps: [`${E}.ibm_cis_healthcheck.storefront`, `${CL}.ibm_container_vpc_alb.public`] })));
  add(E, 'ibm_cis_global_load_balancer', 'storefront', [{ deps: [`${E}.ibm_cis_domain.shop`, `${E}.ibm_cis_origin_pool.storefront`] }]);
  add(E, 'ibm_cis_ruleset_entrypoint_version', 'waf', [{ deps: [`${E}.ibm_cis_domain.shop`] }]);
  add(E, 'ibm_cis_rate_limit', 'checkout', [{ deps: [`${E}.ibm_cis_domain.shop`] }]);

  /* ---------- AI: watsonx.ai, watsonx.data and watsonx.governance ---------- */
  const AI = 'module.ai';
  add(AI, 'ibm_resource_instance', 'watsonx_ai_runtime', [{ svc: 'pm-20', deps: [`${LZ}.ibm_resource_group.workload`] }]);
  add(AI, 'ibm_resource_instance', 'watsonx_studio', [{ svc: 'data-science-experience', deps: [`${LZ}.ibm_resource_group.workload`, `${AI}.ibm_resource_instance.watsonx_ai_runtime`] }]);
  add(AI, 'ibm_cos_bucket', 'lakehouse', [{ svc: 'cloud-object-storage', regional: true, deps: [`${COS}.ibm_resource_instance.cos`, `${KMS}.ibm_kms_key.cos`] }]);
  add(AI, 'ibm_resource_instance', 'watsonx_data', [{ svc: 'lakehouse', deps: [`${AI}.ibm_cos_bucket.lakehouse`, `${LZ}.ibm_resource_group.workload`] }]);
  add(AI, 'ibm_resource_instance', 'watsonx_governance', [{ svc: 'aiopenscale', deps: [`${AI}.ibm_resource_instance.watsonx_ai_runtime`, `${LZ}.ibm_resource_group.workload`] }]);
  add(AI, 'ibm_iam_authorization_policy', 'lakehouse_to_cos', [{ deps: [`${AI}.ibm_resource_instance.watsonx_data`, `${AI}.ibm_cos_bucket.lakehouse`] }]);
  add(AI, 'ibm_resource_key', 'watsonx_ai', [{ deps: [`${AI}.ibm_resource_instance.watsonx_ai_runtime`], flag: 'credentials' }]);

  /* ---------- observability and compliance ---------- */
  const O = 'module.observability';
  add(O, 'ibm_resource_instance', 'cloud_logs', [{ svc: 'logs', deps: [`${LZ}.ibm_resource_group.observability`, `${COS}.ibm_cos_bucket.cluster_backup`] }]);
  add(O, 'ibm_resource_instance', 'monitoring', [{ svc: 'sysdig-monitor', deps: [`${LZ}.ibm_resource_group.observability`] }]);
  add(O, 'ibm_resource_key', 'monitoring', [{ key: 'monitoring', deps: [`${O}.ibm_resource_instance.monitoring`], flag: 'credentials' }]);
  add(O, 'ibm_logs_router_tenant', 'platform_logs', [{ deps: [`${O}.ibm_resource_instance.cloud_logs`], flag: 'targets' }]);
  add(O, 'ibm_atracker_target', 'cloud_logs', [{ deps: [`${O}.ibm_resource_instance.cloud_logs`] }]);
  add(O, 'ibm_atracker_target', 'cos_archive', [{ deps: [`${LZ}.ibm_cos_bucket.flow_logs`] }]);
  add(O, 'ibm_atracker_route', 'platform', [{ deps: [`${O}.ibm_atracker_target.cloud_logs`, `${O}.ibm_atracker_target.cos_archive`] }]);
  add(O, 'ibm_atracker_settings', 'account', [{ deps: [`${O}.ibm_atracker_target.cloud_logs`] }]);
  add(O, 'ibm_metrics_router_target', 'monitoring', [{ deps: [`${O}.ibm_resource_instance.monitoring`] }]);
  add(O, 'ibm_metrics_router_route', 'all_regions', [{ deps: [`${O}.ibm_metrics_router_target.monitoring`] }]);
  add(O, 'ibm_resource_instance', 'event_notifications', [{ svc: 'event-notifications', deps: [`${LZ}.ibm_resource_group.observability`] }]);
  add(O, 'ibm_en_topic', 'incidents', [{ deps: [`${O}.ibm_resource_instance.event_notifications`] }]);
  add(O, 'ibm_en_destination_email', 'sre', [{ deps: [`${O}.ibm_resource_instance.event_notifications`] }]);
  add(O, 'ibm_en_subscription_email', 'sre_incidents', [{ deps: [`${O}.ibm_en_topic.incidents`, `${O}.ibm_en_destination_email.sre`] }]);
  const SCC = `${O}.module.scc`;
  add(SCC, 'ibm_resource_instance', 'scc', [{ svc: 'compliance', deps: [`${LZ}.ibm_resource_group.observability`, `${COS}.ibm_cos_bucket.cluster_backup`] }]);
  add(SCC, 'ibm_resource_instance', 'workload_protection', [{ svc: 'sysdig-secure', deps: [`${LZ}.ibm_resource_group.observability`] }]);
  add(SCC, 'ibm_scc_provider_type_instance', 'workload_protection', [{ deps: [`${SCC}.ibm_resource_instance.scc`, `${SCC}.ibm_resource_instance.workload_protection`] }]);
  add(SCC, 'ibm_scc_profile_attachment', 'fs_cloud', [{ deps: [`${SCC}.ibm_resource_instance.scc`] }]);
  add(SCC, 'ibm_scc_profile_attachment', 'cis_benchmark', [{ deps: [`${SCC}.ibm_resource_instance.scc`] }]);
  add(SCC, 'ibm_iam_authorization_policy', 'scc_to_cos', [{ deps: [`${SCC}.ibm_resource_instance.scc`, `${COS}.ibm_resource_instance.cos`] }]);

  /* ---------- IAM: access groups, service IDs, trusted profiles, context-based restrictions ---------- */
  const I = 'module.iam';
  for (const g of ['platform_admins', 'sre', 'developers', 'data_engineers']) {
    add(I, 'ibm_iam_access_group', g);
    add(I, 'ibm_iam_access_group_policy', `${g}_access`, count(g === 'platform_admins' ? 3 : 2, () => ({ deps: [`${I}.ibm_iam_access_group.${g}`, `${LZ}.ibm_resource_group.${g === 'data_engineers' ? 'workload' : 'platform'}`] })));
    add(I, 'ibm_iam_access_group_members', g, [{ deps: [`${I}.ibm_iam_access_group.${g}`] }]);
  }
  add(I, 'ibm_iam_service_id', 'ci');
  add(I, 'ibm_iam_service_policy', 'ci_deployer', count(2, () => ({ deps: [`${I}.ibm_iam_service_id.ci`, `${E}.ibm_code_engine_project.edge`] })));
  add(I, 'ibm_iam_service_api_key', 'ci', [{ deps: [`${I}.ibm_iam_service_id.ci`], flag: 'apikey' }]);
  add(I, 'ibm_iam_trusted_profile', 'storefront_workloads');
  add(I, 'ibm_iam_trusted_profile_link', 'cluster', [{ deps: [`${I}.ibm_iam_trusted_profile.storefront_workloads`, `${CL}.ibm_container_vpc_cluster.cluster`] }]);
  add(I, 'ibm_iam_trusted_profile_policy', 'storefront_data', count(2, () => ({ deps: [`${I}.ibm_iam_trusted_profile.storefront_workloads`, `${D}.ibm_resource_instance.event_streams`] })));
  add(I, 'ibm_iam_trusted_profile', 'code_engine_runtime');
  add(I, 'ibm_iam_trusted_profile_identity', 'code_engine', [{ deps: [`${I}.ibm_iam_trusted_profile.code_engine_runtime`, `${E}.ibm_code_engine_project.edge`] }]);
  add(I, 'ibm_iam_trusted_profile_policy', 'code_engine_cos', [{ deps: [`${I}.ibm_iam_trusted_profile.code_engine_runtime`, `${COS}.ibm_resource_instance.cos`] }]);
  add(I, 'ibm_cbr_zone', 'workload_vpcs', [{ deps: [`${W}.ibm_is_vpc.vpc`, `${DR}.ibm_is_vpc.vpc`] }]);
  add(I, 'ibm_cbr_rule', 'databases', count(2, () => ({ deps: [`${I}.ibm_cbr_zone.workload_vpcs`, `${D}.ibm_database.postgres`] })));
  add(I, 'ibm_cbr_rule', 'cos', [{ deps: [`${I}.ibm_cbr_zone.workload_vpcs`, `${COS}.ibm_resource_instance.cos`] }]);

  /* ---------- partner integrations: providers the diagram doesn't know (shown under "Other") ---------- */
  const P = 'module.partner_integrations';
  add(P, 'restapi_object', 'loyalty_partner_webhook', [{ deps: [`${E}.ibm_code_engine_app.webhooks`], flag: 'data' }]);
  add(P, 'pagerduty_service', 'storefront', [{ deps: [] }]);
  add(P, 'pagerduty_service_integration', 'event_notifications', [{ deps: ['module.partner_integrations.pagerduty_service.storefront', `${O}.ibm_resource_instance.event_notifications`], flag: 'integration_key' }]);
  add(P, 'statuspage_component', 'checkout', [{ deps: [`${E}.ibm_code_engine_app.checkout`] }]);

  /* ---------- Terraform helpers ---------- */
  add('', 'random_string', 'suffix', [{ flag: 'result' }]);
  add('', 'time_sleep', 'wait_for_authorizations', [{ deps: [`${KMS}.ibm_iam_authorization_policy.block_storage_to_kms`, `${COS}.ibm_iam_authorization_policy.cos_to_kms`] }]);

  /* ---------- settings that name other resources (what the Connections view reads) ---------- */
  const find = (module, type, name, key) => resources.find((r) => (r.module || '') === module && r.type === type && r.name === name).instances.find((i) => i.index_key === key).attributes;
  const set = (module, type, name, more, key) => Object.assign(find(module, type, name, key), more);
  const PROJECT = '11111111-2222-4333-8444-555555555555';
  const CATALOG = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const crnOf = (module, type, name) => find(module, type, name).crn;
  for (const s of ['registry', 'event_streams', 'postgres']) set(E, 'ibm_code_engine_secret', s, { project_id: PROJECT, name: `retail-${s.replace('_', '-')}` });
  set(D, 'ibm_resource_key', 'redis_app', { source_crn: crnOf(D, 'ibm_database', 'redis') });
  // Service access secrets: Code Engine records which service credential and instance each one holds.
  const access = (secret, key, guid, crn, type, role) => {
    set(D, 'ibm_resource_key', key, { guid, source_crn: crn });
    set(E, 'ibm_code_engine_secret', secret, {
      format: 'service_access',
      service_access: [{
        resource_key: [{ id: guid, name: find(D, 'ibm_resource_key', key).name }],
        role: [{ crn: `crn:v1:bluemix:public:iam::::${role}`, name: role.split(':')[1] }],
        service_instance: [{ id: crn.split(':')[7], type }]
      }]
    });
  };
  access('postgres', 'postgres_app', 'bbbbbbbb-1111-4222-8333-444444444444', crnOf(D, 'ibm_database', 'postgres'), 'databases-for-postgresql', 'role:Administrator');
  access('event_streams', 'event_streams_writer', 'cccccccc-1111-4222-8333-444444444444', crnOf(D, 'ibm_resource_instance', 'event_streams'), 'messagehub', 'serviceRole:Writer');
  set(O, 'ibm_resource_key', 'monitoring', { source_crn: crnOf(O, 'ibm_resource_instance', 'monitoring') }, 'monitoring');
  set(D, 'ibm_cloudant', 'catalog', { guid: CATALOG });
  set(COS, 'ibm_cos_bucket', 'cluster_backup', { bucket_name: 'retail-cluster-backup' });
  set(LZ, 'ibm_cos_bucket', 'flow_logs', { bucket_name: 'retail-flow-logs' });
  const host = (name) => `${name}.edge.${region}.codeengine.workplane.example`;
  const fromSecret = (name) => ({ type: 'secret_full_reference', reference: `retail-${name}`, key: '', name: '', value: '' });
  const literal = (name, value) => ({ type: 'literal', reference: '', key: '', name, value });
  const catalogUrl = literal('CATALOG_URL', `https://${CATALOG}-bluemix.cloudantnosqldb.workplane.example`);
  const app = (type, name, env) => set(E, type, name, { project_id: PROJECT, name: `retail-${name.replace('_', '-')}`, run_env_variables: env, ...(type.endsWith('app') ? { endpoint: `https://${host(name.replace('_', '-'))}` } : {}) });
  app('ibm_code_engine_app', 'storefront_api', [fromSecret('postgres'), catalogUrl, literal('CHECKOUT_URL', `https://${host('checkout')}/v2`)]);
  app('ibm_code_engine_app', 'checkout', [fromSecret('postgres'), fromSecret('event-streams')]);
  app('ibm_code_engine_app', 'webhooks', [fromSecret('event-streams')]);
  app('ibm_code_engine_job', 'nightly_export', [fromSecret('postgres'), literal('EXPORT_BUCKET', 'retail-cluster-backup')]);
  app('ibm_code_engine_job', 'search_reindex', [catalogUrl, literal('LAKEHOUSE', crnOf(AI, 'ibm_resource_instance', 'watsonx_data'))]);
  set(E, 'ibm_code_engine_domain_mapping', 'api', { project_id: PROJECT, name: 'api.shop.workplane.example', component: [{ name: 'retail-storefront-api', resource_type: 'app_v2' }] });
  for (const zone of ZONES) set(CL, 'ibm_container_vpc_alb', 'public', { load_balancer_hostname: `${zone}.alb.${region}.workplane.example` }, zone);
  set(E, 'ibm_cis_origin_pool', 'storefront', { origins: ZONES.map((z) => ({ name: z, address: `${z}.alb.${region}.workplane.example`, enabled: true })) }, region);
  set(E, 'ibm_cis_dns_record', 'records', { type: 'CNAME', content: 'api.shop.workplane.example' }, 'api');
  set(E, 'ibm_cis_dns_record', 'records', { type: 'CNAME', content: host('checkout') }, 'checkout');
  set(E, 'ibm_cis_dns_record', 'records', { type: 'CNAME', content: 'status.partner.example' }, 'status');
  for (const net of ['management', 'workload']) {
    const M = `${LZ}.module.vpc["${net}"]`;
    // Network IDs are unique in IBM Cloud; the sample's are only unique with their network's name.
    set(M, 'ibm_is_vpc', 'vpc', { id: `r006-${net}-vpc` });
    set(M, 'ibm_is_flow_log', 'flow_logs', { target: `r006-${net}-vpc`, storage_bucket: 'retail-flow-logs' });
    const targets = { cos: [COS, 'ibm_resource_instance', 'cos'], postgres: [D, 'ibm_database', 'postgres'], redis: [D, 'ibm_database', 'redis'], 'event-streams': [D, 'ibm_resource_instance', 'event_streams'], 'secrets-manager': [SM, 'ibm_resource_instance', 'secrets_manager'], kms: [KMS, 'ibm_resource_instance', 'key_protect'] };
    for (const key of net === 'workload' ? ['cos', 'postgres', 'redis', 'event-streams', 'secrets-manager'] : ['cos', 'kms']) set(M, 'ibm_is_virtual_endpoint_gateway', 'vpe', { vpc: `r006-${net}-vpc`, target: [{ crn: crnOf(...targets[key]), resource_type: 'provider_cloud_service' }] }, key);
    set(LZ, 'ibm_tg_connection', 'vpc', { gateway: 'transit-0000', network_type: 'vpc', network_id: crnOf(M, 'ibm_is_vpc', 'vpc') }, net);
  }
  set(DR, 'ibm_is_vpc', 'vpc', { id: 'r014-dr-vpc' });
  set(LZ, 'ibm_tg_connection', 'vpc', { gateway: 'transit-0000', network_type: 'vpc', network_id: crnOf(DR, 'ibm_is_vpc', 'vpc') }, 'dr');
  set(O, 'ibm_resource_instance', 'cloud_logs', { parameters: { logs_bucket_crn: crnOf(COS, 'ibm_cos_bucket', 'cluster_backup') } });
  set(O, 'ibm_atracker_target', 'cloud_logs', { cloudlogs_endpoint: [{ target_crn: crnOf(O, 'ibm_resource_instance', 'cloud_logs') }] });
  set(O, 'ibm_atracker_target', 'cos_archive', { cos_endpoint: [{ bucket: 'retail-flow-logs', target_crn: crnOf(LZ, 'ibm_resource_instance', 'flow_logs_cos') }] });
  set(O, 'ibm_metrics_router_target', 'monitoring', { destination_crn: crnOf(O, 'ibm_resource_instance', 'monitoring') });
  const keyService = crnOf(KMS, 'ibm_resource_instance', 'key_protect');
  const policy = (module, name, from, to) => set(module, 'ibm_iam_authorization_policy', name, { source_service_name: from, target_service_name: to });
  policy(COS, 'cos_to_kms', 'cloud-object-storage', 'kms');
  policy(D, 'event_streams_to_kms', 'messagehub', 'kms');
  policy(AI, 'lakehouse_to_cos', 'lakehouse', 'cloud-object-storage');
  policy(SCC, 'scc_to_cos', 'compliance', 'cloud-object-storage');
  policy(CL, 'cluster_to_secrets_manager', 'containers-kubernetes', 'secrets-manager');
  for (const db of ['postgres', 'postgres_replica', 'redis']) set(D, 'ibm_database', db, { key_protect_key: keyService });
  set(I, 'ibm_iam_trusted_profile_link', 'cluster', { profile_id: 'storefront-workloads-0000', link: [{ crn: crnOf(CL, 'ibm_container_vpc_cluster', 'cluster') }] });
  for (const k of [0, 1]) set(I, 'ibm_iam_trusted_profile_policy', 'storefront_data', { profile_id: 'storefront-workloads-0000', resources: [{ service: 'messagehub', resource_instance_id: '' }] }, k);

  return {
    version: 4,
    terraform_version: '1.10.5',
    serial: 318,
    lineage: '00000000-0000-4000-8000-000000000318',
    outputs: {
      api_url: { value: 'https://api.shop.workplane.example', type: 'string' },
      postgres_admin_password: { value: RETAIL_SECRET_MARKER, type: 'string', sensitive: true }
    },
    resources: [
      // A data source: read by the configuration, never drawn.
      { mode: 'data', type: 'ibm_iam_account_settings', name: 'account', provider: 'provider["registry.terraform.io/ibm-cloud/ibm"]', instances: [{ attributes: { id: RETAIL_SECRET_MARKER } }] },
      ...resources
    ],
    check_results: null
  };
}
