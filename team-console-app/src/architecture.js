// Live architecture: each project's deployed resources as a graph, read from the latest Terraform state of its
// configurations' Schematics workspaces (public Schematics API, through IBM Cloud Projects), or from the Projects
// API's resource list when the state can't be read. Only safe fields survive: type, name, module, id or CRN,
// region, dependencies and status. Attribute values, outputs and sensitive attributes never leave sanitizeState().
import { keywordsForResourceType } from './services/statusMatch.js';
import { projectNotices } from '../public/projectNotices.js';
import { DEFAULT_DIAGRAM_STYLE, edgeKind, laneOverride, layoutGraph, parseDiagramStyle, reduceEdges, renderSvg, toMermaid, toText } from '../public/architectureLayout.js';
import { connectionsFrom } from './connections.js';
import { httpError, logError } from './errors.js';
import { retailPlatformState } from './sampleRetailPlatform.js';

export const DIAGRAM_SKILL = 'carbon-diagram-style';
export const MAX_NODES = 150;

/**
 * IAM and policy plumbing: collapsed into one side group ("Access and policies") instead of drawn as nodes. Terraform
 * helpers (time, random, null…) join it as "Terraform helpers"; resource groups (containers every resource depends
 * on, so drawn edges to them are noise) as "resource groups".
 */
const PLUMBING = [
  { re: /^ibm_iam_authorization_policy/, label: 'service authorizations' },
  { re: /^ibm_iam_(access_group|trusted_profile|service|user)_(policy|members|claim_rule|link|identity|dynamic_rule)|^ibm_iam_.*policy|^ibm_iam_access_group_(members|account_settings|dynamic_rule)/, label: 'IAM policies' },
  { re: /^ibm_resource_key$|^ibm_iam_(api_key|service_api_key)$/, label: 'credentials' },
  { re: /^ibm_resource_tag$|^ibm_.*_tag(s|_attachment)?$/, label: 'tags' },
  { re: /^ibm_cbr_/, label: 'context-based restrictions' },
  { re: /^ibm_resource_group$/, label: 'resource groups' },
  { re: /^(time|random|null|terraform_data|local|external|tls|http)_|^null_resource$|^terraform_data$/, label: 'Terraform helpers' }
];

/**
 * Curated Terraform type → function lane, icon and product name, first match wins. Lanes are functions (never
 * products); the product name is the thing itself ("Subnet", "Load balancer"), not the service it belongs to, so a
 * VPC diagram doesn't read "VPC" on every box. Icons are neutral names (generic Carbon glyphs from the icon picker
 * set, see architectureLayout.js), so a team icon pack redraws them where it maps the name. A blank product falls
 * back to the CRN's service, then the status service map, then the type in words.
 */
const T = (re, lane, icon, product = '') => ({ re, lane, icon, product });
export const CLASSIFICATION = [
  // VPC: security first (security groups, ACLs, SSH keys), then compute, storage, networking.
  T(/^ibm_is_security_group_rule/, 'Security', 'security', 'Security group rule'),
  T(/^ibm_is_security_group/, 'Security', 'security', 'Security group'),
  T(/^ibm_is_network_acl_rule/, 'Security', 'security', 'Network ACL rule'),
  T(/^ibm_is_network_acl/, 'Security', 'security', 'Network ACL'),
  T(/^ibm_is_ssh_key/, 'Security', 'password', 'SSH key'),
  T(/^ibm_is_flow_log/, 'Observability', 'activity', 'Flow logs'),
  T(/^ibm_is_instance_group/, 'Compute', 'virtual-machine', 'Instance group'),
  T(/^ibm_is_instance_template/, 'Compute', 'virtual-machine', 'Instance template'),
  T(/^ibm_is_instance/, 'Compute', 'virtual-machine', 'Virtual server'),
  T(/^ibm_is_bare_metal/, 'Compute', 'server--proxy', 'Bare metal server'),
  T(/^ibm_is_(dedicated_host|placement_group)/, 'Compute', 'server--proxy', 'Dedicated host'),
  T(/^ibm_is_volume/, 'Storage', 'save', 'Block volume'),
  T(/^ibm_is_share/, 'Storage', 'save', 'File share'),
  T(/^ibm_is_snapshot/, 'Storage', 'save', 'Snapshot'),
  T(/^ibm_is_backup_policy/, 'Storage', 'save', 'Backup policy'),
  T(/^ibm_is_lb_listener/, 'Networking', 'load-balancer--global', 'LB listener'),
  T(/^ibm_is_lb_pool_member/, 'Networking', 'load-balancer--global', 'LB pool member'),
  T(/^ibm_is_lb_pool/, 'Networking', 'load-balancer--global', 'LB pool'),
  T(/^ibm_is_lb/, 'Networking', 'load-balancer--global', 'Load balancer'),
  T(/^ibm_is_subnet/, 'Networking', 'network--3', 'Subnet'),
  T(/^ibm_is_vpc_address_prefix/, 'Networking', 'network--3', 'Address prefix'),
  T(/^ibm_is_vpc_routing_table/, 'Networking', 'router', 'Routing table'),
  T(/^ibm_is_vpc$/, 'Networking', 'network--3', 'VPC'),
  T(/^ibm_is_public_gateway/, 'Networking', 'router', 'Public gateway'),
  T(/^ibm_is_floating_ip/, 'Networking', 'globe', 'Floating IP'),
  T(/^ibm_is_vpn_gateway_connection/, 'Networking', 'link', 'VPN connection'),
  T(/^ibm_is_vpn_gateway/, 'Networking', 'router', 'VPN gateway'),
  T(/^ibm_is_vpn_server_route/, 'Networking', 'router', 'VPN server route'),
  T(/^ibm_is_vpn_server/, 'Networking', 'router', 'Client VPN server'),
  T(/^ibm_is_virtual_endpoint_gateway/, 'Networking', 'link', 'Private endpoint'),
  T(/^ibm_is_/, 'Networking', 'network--3'),
  T(/^ibm_tg_connection/, 'Networking', 'link', 'Transit connection'),
  T(/^ibm_tg_/, 'Networking', 'router', 'Transit Gateway'),
  T(/^ibm_dl_/, 'Networking', 'router', 'Direct Link'),
  T(/^ibm_dns_zone/, 'Networking', 'globe', 'DNS zone'),
  T(/^ibm_dns_resource_record/, 'Networking', 'globe', 'DNS record'),
  T(/^ibm_dns_permitted_network/, 'Networking', 'globe', 'DNS permitted network'),
  T(/^ibm_cis_dns_record/, 'Networking', 'globe', 'CIS DNS record'),
  T(/^ibm_cis_domain$/, 'Networking', 'globe', 'CIS domain'),
  T(/^ibm_cis_domain_settings/, 'Networking', 'globe', 'CIS domain settings'),
  T(/^ibm_cis_waf/, 'Networking', 'security', 'CIS WAF'),
  T(/^ibm_(dns|cis|cdn|private_dns)_?/, 'Networking', 'globe'),
  T(/^ibm_(lb|network|subnet|vpn|ipsec)_?/, 'Networking', 'network--3'),
  // Compute.
  T(/^ibm_code_engine_project/, 'Compute', 'container-software', 'Code Engine project'),
  T(/^ibm_code_engine_app/, 'Compute', 'application', 'Code Engine app'),
  T(/^ibm_code_engine_job/, 'Compute', 'task', 'Code Engine job'),
  T(/^ibm_code_engine_function/, 'Compute', 'lightning', 'Code Engine function'),
  T(/^ibm_code_engine_build/, 'Compute', 'build-tool', 'Code Engine build'),
  T(/^ibm_code_engine_secret/, 'Compute', 'password', 'Code Engine secret'),
  T(/^ibm_code_engine_config_map/, 'Compute', 'settings--adjust', 'Code Engine config map'),
  T(/^ibm_code_engine_domain_mapping/, 'Compute', 'globe', 'Code Engine domain'),
  T(/^ibm_code_engine_/, 'Compute', 'container-software'),
  T(/^ibm_container_vpc_worker_pool|^ibm_container_worker_pool/, 'Compute', 'kubernetes--pod', 'Worker pool'),
  T(/^ibm_container_addons/, 'Compute', 'kubernetes--pod', 'Cluster add-ons'),
  T(/^ibm_container_ingress/, 'Compute', 'kubernetes--pod', 'Ingress secret'),
  T(/^ibm_container_(vpc_)?cluster/, 'Compute', 'kubernetes--pod', 'Kubernetes cluster'),
  T(/^ibm_container_|^ibm_satellite_/, 'Compute', 'kubernetes--pod'),
  T(/^helm_release$/, 'Compute', 'kubernetes--pod', 'Helm release'),
  T(/^kubernetes_namespace/, 'Compute', 'kubernetes--pod', 'Kubernetes namespace'),
  T(/^kubernetes_config_map/, 'Compute', 'kubernetes--pod', 'Kubernetes config map'),
  T(/^kubernetes_secret/, 'Compute', 'kubernetes--pod', 'Kubernetes secret'),
  T(/^kubernetes_/, 'Compute', 'kubernetes--pod', 'Kubernetes object'),
  T(/^ibm_cr_namespace/, 'Compute', 'package', 'Registry namespace'),
  T(/^ibm_cr_retention/, 'Compute', 'package', 'Registry retention'),
  T(/^ibm_cr_/, 'Compute', 'package', 'Container Registry'),
  T(/^ibm_pi_instance/, 'Compute', 'virtual-machine', 'Power virtual server'),
  T(/^ibm_pi_volume/, 'Storage', 'save', 'Power volume'),
  T(/^ibm_pi_network/, 'Networking', 'network--3', 'Power network'),
  T(/^ibm_pi_key/, 'Security', 'password', 'Power SSH key'),
  T(/^ibm_pi_workspace/, 'Compute', 'chip', 'Power workspace'),
  T(/^ibm_pi_|^ibm_compute_/, 'Compute', 'chip'),
  T(/^ibm_function_/, 'Compute', 'lightning'),
  // Data.
  T(/^ibm_cos_bucket/, 'Storage', 'data--1', 'Bucket'),
  T(/^ibm_cos_/, 'Storage', 'data--1', 'Object Storage'),
  T(/^ibm_db2/, 'Storage', 'data--base', 'Db2'),
  T(/^ibm_database/, 'Storage', 'data--base'),
  T(/^ibm_cloudant_database/, 'Storage', 'data--base', 'Cloudant database'),
  T(/^ibm_cloudant/, 'Storage', 'data--base', 'Cloudant'),
  T(/^ibm_storage_/, 'Storage', 'save'),
  // AI.
  T(/^restapi_object$/, 'Other', 'api', 'REST API object'),
  T(/watsonx|machine_learning|^ibm_pm|^ibm_watson/, 'AI', 'machine-learning-model'),
  // Security.
  T(/^ibm_(kms|kp|hpcs)_key_ring/, 'Security', 'password', 'Key ring'),
  T(/^ibm_(kms|kp)_key/, 'Security', 'password', 'Root key'),
  T(/^ibm_(kms|kp|hpcs)/, 'Security', 'password'),
  T(/^ibm_sm_secret_group/, 'Security', 'locked', 'Secret group'),
  T(/^ibm_sm_.*certificate/, 'Security', 'certificate', 'Certificate'),
  T(/^ibm_sm_arbitrary_secret/, 'Security', 'locked', 'Arbitrary secret'),
  T(/^ibm_sm_iam_credentials/, 'Security', 'locked', 'IAM credentials secret'),
  T(/^ibm_sm_|^ibm_secrets_manager/, 'Security', 'locked', 'Secret'),
  T(/^ibm_appid_application/, 'Security', 'fingerprint-recognition', 'App ID application'),
  T(/^ibm_appid_idp/, 'Security', 'fingerprint-recognition', 'App ID provider'),
  T(/^ibm_appid_redirect/, 'Security', 'fingerprint-recognition', 'App ID redirect URLs'),
  T(/^ibm_appid_theme/, 'Security', 'fingerprint-recognition', 'App ID theme'),
  T(/^ibm_appid/, 'Security', 'fingerprint-recognition', 'App ID'),
  T(/^ibm_scc_/, 'Security', 'security-services', 'SCC profile attachment'),
  T(/^ibm_iam_trusted_profile$/, 'Security', 'fingerprint-recognition', 'Trusted profile'),
  T(/^ibm_iam_access_group$/, 'Security', 'user--multiple', 'Access group'),
  T(/^ibm_iam_service_id$/, 'Security', 'user--admin', 'Service ID'),
  // IAM policies and members only show folded into their access group, trusted profile or service ID.
  T(/^ibm_iam_access_group_members/, 'Security', 'user--multiple', 'Access group members'),
  T(/^ibm_iam_access_group_dynamic_rule/, 'Security', 'user--multiple', 'Dynamic rule'),
  T(/^ibm_iam_trusted_profile_claim_rule/, 'Security', 'fingerprint-recognition', 'Claim rule'),
  T(/^ibm_iam_trusted_profile_(link|identity)/, 'Security', 'fingerprint-recognition', 'Trusted profile link'),
  T(/^ibm_iam_.*policy/, 'Security', 'security', 'IAM policy'),
  T(/^ibm_iam_custom_role/, 'Security', 'user--admin', 'Custom role'),
  T(/^ibm_iam_account_settings/, 'Security', 'settings--adjust', 'IAM account settings'),
  T(/^ibm_en_destination_smtp/, 'Security', 'email', 'EN SMTP destination'),
  // Observability.
  T(/^ibm_atracker_route/, 'Observability', 'view', 'Activity route'),
  T(/^ibm_atracker_target/, 'Observability', 'view', 'Activity target'),
  T(/^ibm_atracker_/, 'Observability', 'view', 'Activity Tracker'),
  T(/^ibm_metrics_router_route/, 'Observability', 'chart--line', 'Metrics route'),
  T(/^ibm_metrics_router_target/, 'Observability', 'chart--line', 'Metrics target'),
  T(/^ibm_metrics_router/, 'Observability', 'chart--line', 'Metrics Routing'),
  T(/^ibm_logs_router_tenant/, 'Observability', 'flow', 'Logs routing tenant'),
  T(/^ibm_logs_router/, 'Observability', 'flow', 'Logs Routing'),
  T(/^ibm_ob_logging/, 'Observability', 'report', 'Cluster logging'),
  T(/^ibm_ob_monitoring/, 'Observability', 'chart--line', 'Cluster monitoring'),
  T(/^ibm_logs_|^ibm_cloud_logs/, 'Observability', 'report', 'Cloud Logs'),
  T(/^ibm_ob_|monitoring/, 'Observability', 'chart--line'),
  // Integration and delivery.
  T(/^ibm_event_streams_topic/, 'Integration', 'flow', 'Event Streams topic'),
  T(/^ibm_event_streams_schema/, 'Integration', 'flow', 'Schema rule'),
  T(/^ibm_event_streams/, 'Integration', 'flow', 'Event Streams'),
  T(/^ibm_en_topic/, 'Integration', 'notification', 'Notifications topic'),
  T(/^ibm_en_subscription/, 'Integration', 'notification', 'EN subscription'),
  T(/^ibm_en_destination/, 'Integration', 'notification', 'EN destination'),
  T(/^ibm_en_/, 'Integration', 'notification', 'Event Notifications'),
  T(/^ibm_mq/, 'Integration', 'forum', 'MQ'),
  T(/^ibm_api_gateway/, 'Integration', 'api', 'API Gateway'),
  T(/^ibm_app_config_feature/, 'Integration', 'settings--adjust', 'Feature flag'),
  T(/^ibm_app_config_environment/, 'Integration', 'settings--adjust', 'App Config environment'),
  T(/^ibm_app_config_property/, 'Integration', 'settings--adjust', 'App Config property'),
  T(/^ibm_app_config/, 'Integration', 'settings--adjust', 'App Configuration'),
  T(/^ibm_cd_tekton_pipeline_trigger/, 'Integration', 'continuous-integration', 'Tekton trigger'),
  T(/^ibm_cd_tekton_pipeline_definition/, 'Integration', 'continuous-integration', 'Tekton definition'),
  T(/^ibm_cd_tekton_pipeline_property/, 'Integration', 'continuous-integration', 'Tekton property'),
  T(/^ibm_cd_tekton_pipeline/, 'Integration', 'continuous-integration', 'Tekton pipeline'),
  T(/^ibm_cd_toolchain_tool_(github|gitlab|hostedgit|bitbucket)/, 'Integration', 'repo--source-code', 'Git repo tool'),
  T(/^ibm_cd_toolchain_tool_pipeline/, 'Integration', 'continuous-integration', 'Pipeline tool'),
  T(/^ibm_cd_toolchain_tool_secretsmanager/, 'Integration', 'locked', 'Secrets Manager tool'),
  T(/^ibm_cd_toolchain_tool_/, 'Integration', 'tool-kit', 'Toolchain tool'),
  T(/^ibm_cd_toolchain$|^ibm_toolchain/, 'Integration', 'continuous-integration', 'Toolchain'),
  T(/^ibm_cd_/, 'Integration', 'continuous-integration', 'Continuous Delivery'),
  T(/^ibm_cm_catalog/, 'Integration', 'catalog', 'Private catalog'),
  T(/^ibm_cm_offering/, 'Integration', 'catalog', 'Catalog offering'),
  T(/^ibm_cm_version/, 'Integration', 'catalog', 'Offering version'),
  T(/^ibm_cm_/, 'Integration', 'catalog', 'Catalog Management'),
  T(/^ibm_onboarding_/, 'Integration', 'partnership', 'Partner onboarding'),
  T(/^ibm_schematics_/, 'Integration', 'deploy', 'Schematics workspace'),
  T(/^ibm_project_config/, 'Integration', 'deploy', 'Project configuration'),
  T(/^ibm_project/, 'Integration', 'deploy', 'IBM Cloud Projects')
];

/** Catalog service names (CRN segment 4) for generic `ibm_resource_instance` and `ibm_database` resources. */
const S = (re, lane, icon, product = '') => ({ re, lane, icon, product });
const SERVICE_LANES = [
  S(/^cloud-object-storage$/, 'Storage', 'data--1', 'Object Storage'),
  S(/^dashdb/, 'Storage', 'data--base', 'Db2'),
  S(/^cloudantnosqldb$/, 'Storage', 'data--base', 'Cloudant'),
  S(/^databases-for-|^messages-for-/, 'Storage', 'data--base'),
  S(/^pm-20$/, 'AI', 'machine-learning-model', 'watsonx.ai Runtime'),
  S(/^data-science-experience$/, 'AI', 'machine-learning', 'watsonx.ai Studio'),
  S(/^aiopenscale$/, 'AI', 'list--checked', 'watsonx.governance'),
  S(/^lakehouse$/, 'AI', 'data-vis--1', 'watsonx.data'),
  S(/^conversation$/, 'AI', 'bot', 'watsonx Assistant'),
  S(/^watsonx-orchestrate$/, 'AI', 'bot', 'watsonx Orchestrate'),
  S(/^discovery$/, 'AI', 'search', 'Watson Discovery'),
  S(/watsonx|^natural-language|^speech-to-text$|^text-to-speech$/, 'AI', 'machine-learning-model'),
  S(/^kms$/, 'Security', 'password', 'Key Protect'),
  S(/^hs-crypto$/, 'Security', 'password', 'Hyper Protect Crypto'),
  S(/^secrets-manager$/, 'Security', 'locked', 'Secrets Manager'),
  S(/^appid$/, 'Security', 'fingerprint-recognition', 'App ID'),
  S(/^compliance$/, 'Security', 'security-services', 'Compliance Center'),
  S(/^sysdig-secure$/, 'Security', 'security-services', 'Workload Protection'),
  S(/^logs$/, 'Observability', 'report', 'Cloud Logs'),
  S(/^logdna$/, 'Observability', 'report', 'Log Analysis'),
  S(/^sysdig-monitor$/, 'Observability', 'chart--line', 'Monitoring'),
  S(/^atracker$|^logdnaat$/, 'Observability', 'view', 'Activity Tracker'),
  S(/^logs-router$/, 'Observability', 'flow', 'Logs Routing'),
  S(/^metrics-router$/, 'Observability', 'chart--line', 'Metrics Routing'),
  S(/^messagehub$/, 'Integration', 'flow', 'Event Streams'),
  S(/^event-notifications$/, 'Integration', 'notification', 'Event Notifications'),
  S(/^mqcloud$/, 'Integration', 'forum', 'MQ'),
  S(/^apiconnect$/, 'Integration', 'api', 'API Connect'),
  S(/^apprapp$/, 'Integration', 'settings--adjust', 'App Configuration'),
  S(/^continuous-delivery$/, 'Integration', 'continuous-integration', 'Continuous Delivery'),
  S(/^codeengine$/, 'Compute', 'container-software', 'Code Engine'),
  S(/^containers-kubernetes$/, 'Compute', 'kubernetes--pod', 'Kubernetes Service'),
  S(/^power-iaas$/, 'Compute', 'chip', 'Power workspace'),
  S(/^container-registry$/, 'Compute', 'package', 'Container Registry'),
  S(/^is$/, 'Networking', 'network--3', 'VPC'),
  S(/^transit$/, 'Networking', 'router', 'Transit Gateway'),
  S(/^dns-svcs$/, 'Networking', 'globe', 'DNS Services'),
  S(/^internet-svcs$/, 'Networking', 'globe', 'Internet Services'),
  S(/^directlink$/, 'Networking', 'router', 'Direct Link')
];

/** A Databases for X / Messages for X service, short enough for a node ("databases-for-postgresql" → "PostgreSQL database"). */
const DB_NAMES = { postgresql: 'PostgreSQL', mysql: 'MySQL', mongodb: 'MongoDB', redis: 'Redis', valkey: 'Valkey', elasticsearch: 'Elasticsearch', etcd: 'etcd', rabbitmq: 'RabbitMQ', 'enterprisedb': 'EnterpriseDB', 'mongodb-enterprise': 'MongoDB EE', datastax: 'DataStax' };
function serviceProduct(svc) {
  const m = /^(databases|messages)-for-([a-z0-9-]+)$/.exec(svc);
  if (m) return `${DB_NAMES[m[2]] || m[2]} ${m[1] === 'databases' ? 'database' : 'messaging'}`;
  return '';
}

/** Types whose real product is the CRN's catalog service (one Terraform type for many services). */
const GENERIC_TYPES = /^ibm_resource_instance$|^ibm_database$/;

/** The type in words when nothing names it: ibm_foo_bar_baz → "Foo bar baz". */
function typeWords(t) {
  const w = String(t || '').replace(/^ibm_/, '').replace(/_/g, ' ').trim();
  return w ? w[0].toUpperCase() + w.slice(1) : '';
}

/**
 * Types that may land in "Other" on purpose (nothing to say about them). Everything else must be classified; the
 * fixture test enforces this.
 */
export const OTHER_ALLOWLIST = Object.freeze(['resource']);

/**
 * Child resources folded into their parent: a rule, listener, record, key or policy is part of the thing it
 * configures, so it is listed on that node ("+N", expandable in the inspect panel) instead of drawn as its own box.
 * `parents` are tried in order among the child's dependencies; a parent that is itself folded resolves to its own
 * parent, so an LB pool member lands on the load balancer. A child whose parent isn't in the state stays a node.
 * IAM policies and members fold into their access group, trusted profile or service ID (then their other
 * dependencies become dashed "access" connectors); without one they stay in the collapsed access group.
 */
const ty = (re) => (n) => re.test(n.type);
const svc = (re) => (n) => re.test(crnService(n.crn).toLowerCase());
const F = (child, ...parents) => ({ child, parents });
export const FOLDS = [
  F(/^ibm_is_security_group_(rule|target)/, ty(/^ibm_is_security_group$/)),
  F(/^ibm_is_network_acl_rule/, ty(/^ibm_is_network_acl$/)),
  F(/^ibm_is_lb_(listener|pool)/, ty(/^ibm_is_lb_pool$/), ty(/^ibm_is_lb_listener$/), ty(/^ibm_is_lb$/)),
  F(/^ibm_is_vpc_(address_prefix|routing_table)/, ty(/^ibm_is_vpc_routing_table$/), ty(/^ibm_is_vpc$/)),
  F(/^ibm_code_engine_(secret|config_map|build)/, ty(/^ibm_code_engine_project$/)),
  F(/^ibm_appid_application_(scopes|roles)/, ty(/^ibm_appid_application$/), svc(/^appid$/)),
  F(/^ibm_appid_(?!application)/, svc(/^appid$/)),
  F(/^ibm_dns_(resource_record|permitted_network|custom_resolver|glb)/, ty(/^ibm_dns_zone$/), svc(/^dns-svcs$/)),
  F(/^ibm_cis_(?!domain$)/, ty(/^ibm_cis_domain$/), ty(/^ibm_cis$/), svc(/^internet-svcs$/)),
  F(/^ibm_sm_/, ty(/^ibm_sm_secret_group$/), svc(/^secrets-manager$/)),
  F(/^ibm_(kms|kp|hpcs)_key/, ty(/^ibm_(kms|kp|hpcs)_key_rings?$/), svc(/^(kms|hs-crypto)$/), ty(/^ibm_hpcs$/)),
  F(/^ibm_event_streams_/, svc(/^messagehub$/), ty(/^ibm_event_streams$/)),
  F(/^ibm_cloudant_database/, ty(/^ibm_cloudant$/), svc(/^cloudantnosqldb$/)),
  // Connections, routes and settings are part of the gateway, workspace, cluster or toolchain they configure.
  F(/^ibm_is_flow_log/, ty(/^ibm_is_(vpc|subnet|instance|virtual_network_interface)$/)),
  F(/^ibm_is_vpn_gateway_connection/, ty(/^ibm_is_vpn_gateway$/)),
  F(/^ibm_is_vpn_server_(route|client)/, ty(/^ibm_is_vpn_server$/)),
  F(/^ibm_tg_(connection|route_report|prefix_filter)/, ty(/^ibm_tg_gateway$/)),
  F(/^ibm_dl_(virtual_connection|route_report)/, ty(/^ibm_dl_gateway$/)),
  F(/^ibm_atracker_route/, ty(/^ibm_atracker_target$/)),
  F(/^ibm_metrics_router_route/, ty(/^ibm_metrics_router_target$/)),
  F(/^ibm_logs_router_(tenant|target)/, svc(/^logs$/)),
  F(/^ibm_app_config_/, ty(/^ibm_app_config_environment$/), svc(/^apprapp$/)),
  F(/^ibm_scc_/, svc(/^compliance$/)),
  F(/^ibm_ob_(logging|monitoring)/, ty(/^ibm_container_(vpc_)?cluster$/)),
  F(/^ibm_container_(vpc_worker_pool|worker_pool|addons|ingress|alb|cluster_feature|api_key)/, ty(/^ibm_container_(vpc_)?cluster$/)),
  F(/^(kubernetes_|helm_release$)/, ty(/^kubernetes_namespace$/), ty(/^ibm_container_(vpc_)?cluster$/)),
  F(/^ibm_pi_key/, ty(/^ibm_pi_workspace$/)),
  F(/^ibm_cr_retention/, ty(/^ibm_cr_namespace$/)),
  F(/^ibm_cd_tekton_pipeline/, ty(/^ibm_cd_tekton_pipeline$/), ty(/^ibm_cd_toolchain_tool_pipeline$/), ty(/^ibm_cd_toolchain$/)),
  F(/^ibm_cd_toolchain_tool_/, ty(/^ibm_cd_toolchain$/)),
  F(/^ibm_iam_(access_group_(policy|members|dynamic_rule)|trusted_profile_(policy|claim_rule|link|identity)|service_policy)/, ty(/^ibm_iam_access_group$/), ty(/^ibm_iam_trusted_profile$/), ty(/^ibm_iam_service_id$/))
];
/** IAM policy and member types that fold into their identity (they grant access, so their connectors are dashed). */
const IAM_FOLD = FOLDS[FOLDS.length - 1].child;
const foldRule = (type) => FOLDS.find((f) => f.child.test(String(type || '')));

/** "Security group rule" → "Security group rules" (names that already end in s stay). */
function plural(word, n) {
  if (n === 1 || /[^s]s$/.test(word)) return word;
  if (/[^aeiou]y$/.test(word)) return `${word.slice(0, -1)}ies`;
  if (/(x|ch|sh|ss)$/.test(word)) return `${word}es`;
  return `${word}s`;
}

export function crnService(crn) {
  return String(crn || '').split(':')[4] || '';
}

/** The side-group label when a type is IAM/policy plumbing, else ''. */
export function plumbingLabel(type) {
  const t = String(type || '').toLowerCase();
  return PLUMBING.find((p) => p.re.test(t))?.label || '';
}

/** Lane, icon and product name for a resource type (and its CRN's service), with the skill's overrides first. */
export function classifyResource(type, { crn = '', module = '', name = '', style = DEFAULT_DIAGRAM_STYLE } = {}) {
  const t = String(type || '').toLowerCase();
  // A REST call says nothing about what it makes; IBM's watsonx.ai module makes the project with one.
  if (t === 'restapi_object' && /watsonx/i.test(module) && /project/i.test(`${module}.${name}`) && !laneOverride(t, style)) return { lane: 'AI', icon: 'machine-learning', product: 'watsonx.ai project', service: 'watsonx.ai' };
  const svc = crnService(crn).toLowerCase();
  const byType = CLASSIFICATION.find((c) => c.re.test(t));
  const bySvc = svc ? SERVICE_LANES.find((c) => c.re.test(svc)) : null;
  // A generic type (resource instance, database) is what its service is; anything else is what its type is.
  const hit = GENERIC_TYPES.test(t) ? bySvc || byType : byType || bySvc;
  const curated = keywordsForResourceType(t);
  const svcLabel = svc && !keywordsForResourceType(svc).fuzzy ? keywordsForResourceType(svc).label : '';
  const product = (GENERIC_TYPES.test(t) ? bySvc?.product || serviceProduct(svc) || svcLabel : '')
    || hit?.product
    || (!curated.fuzzy && curated.label) || svcLabel || serviceProduct(svc) || typeWords(t);
  const override = laneOverride(t, style);
  const lane = override || hit?.lane || 'Other';
  const iconByLane = { Networking: 'network--3', Compute: 'chip', Storage: 'data--base', AI: 'machine-learning-model', Integration: 'flow', Security: 'security', Observability: 'activity', Other: 'cloud' };
  // The service family a resource belongs to (VPC, Code Engine…), for the overview that groups by service.
  const service = (GENERIC_TYPES.test(t) ? product : '') || (!curated.fuzzy && curated.label) || svcLabel || product;
  return { lane, icon: hit?.icon || iconByLane[lane], product, service };
}
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9:._/-]{0,199}$/;
const SAFE_CRN = /^crn:v1:[A-Za-z0-9:._/-]{1,300}$/;
const SAFE_REGION = /^[a-z]{2}-[a-z]+(-\d)?$|^global$/;
const SAFE_NAME = /^[A-Za-z0-9_.-]{1,128}$/;
const SAFE_MODULE = /^module\.[A-Za-z0-9_.\-[\]"#/ ]{1,300}$/;

/** True when an instance marks `attr` as sensitive (Terraform 0.15+ path lists, both encodings). */
function isSensitive(instance, attr) {
  for (const p of Array.isArray(instance?.sensitive_attributes) ? instance.sensitive_attributes : []) {
    const first = Array.isArray(p) ? p[0] : p?.path?.[0] || p;
    const v = typeof first === 'string' ? first : first?.value;
    if (v === attr) return true;
  }
  return false;
}

/** module.a["k"].module.b[0] → module.a.module.b: every module key and resource index removed. */
export function stripIndexes(address) {
  return String(address || '').replace(/\[[^\]]*\]/g, '');
}

/**
 * The module calls of an address as [{ name, key }] (key: the raw for_each key or count index, or null), plus the
 * resource part after them; null when it isn't a well-formed address.
 */
function parseAddress(address) {
  const s = String(address || '');
  const segs = [];
  const re = /^module\.([A-Za-z0-9_-]{1,64})(?:\[(\d{1,6}|"(?:[^"\\]|\\.){0,200}")\])?(?:\.|$)/;
  let rest = s;
  for (let m = re.exec(rest); m; m = re.exec(rest)) {
    segs.push({ name: m[1], key: m[2] === undefined ? null : m[2] });
    rest = rest.slice(m[0].length);
    if (segs.length > 20) return null;
  }
  return { segs, rest: rest.replace(/\[[^\]]*\]$/, '') };
}

// For_each keys are values someone chose; they are shown only when they read as a plain label ("management",
// "zone-1"), never when they look like they could carry something private. Others become "#1", "#2"… by key order.
const SAFE_KEY = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
const RISKY_KEY = /secret|passw|token|cred|api.?key|private|key$|^key|cert|\d{6,}/i;

/**
 * Instance labels for module keys. Only a module call that has several instances in the state keeps its keys (a
 * single instance needs no key, so its key never leaves); each key is shown as itself when safe, else by its order.
 */
function moduleKeyPolicy(addresses) {
  const keysAt = new Map();
  for (const a of addresses) {
    const p = parseAddress(a);
    if (!p) continue;
    let prefix = '';
    for (const s of p.segs) {
      prefix += `module.${s.name}`;
      if (s.key !== null) {
        if (!keysAt.has(prefix)) keysAt.set(prefix, new Set());
        keysAt.get(prefix).add(s.key);
      }
      prefix += '.';
    }
  }
  const labelOf = new Map();
  for (const [prefix, keys] of keysAt) {
    if (keys.size < 2) continue;
    const sorted = [...keys].sort((a, b) => (/^\d+$/.test(a) && /^\d+$/.test(b) ? Number(a) - Number(b) : a < b ? -1 : a > b ? 1 : 0));
    sorted.forEach((k, i) => {
      const raw = k.startsWith('"') ? k.slice(1, -1) : k;
      const label = /^\d+$/.test(raw) ? raw : SAFE_KEY.test(raw) && !RISKY_KEY.test(raw) ? raw : `#${i + 1}`;
      labelOf.set(`${prefix}[${k}]`, label);
    });
  }
  // Rewrite an address: keys kept (as labels) only where the call has several instances; resource index dropped.
  return (address) => {
    const p = parseAddress(address);
    if (!p) return { module: '', address: stripIndexes(address), keys: [] };
    let prefix = '';
    let module = '';
    const keys = [];
    for (const s of p.segs) {
      prefix += `module.${s.name}`;
      const label = s.key !== null ? labelOf.get(`${prefix}[${s.key}]`) : undefined;
      module += `${module ? '.' : ''}module.${s.name}${label !== undefined ? `["${label}"]` : ''}`;
      if (label !== undefined) keys.push(label);
      prefix += '.';
    }
    return { module, address: `${module ? `${module}.` : ''}${p.rest}`, keys };
  };
}

/**
 * A Terraform state (v4 JSON) reduced to safe fields: one entry per managed resource with address, type, name,
 * module, instance count, id (IBM types only, never when sensitive), CRN, region, dependencies and status (tainted).
 * Data sources, outputs, attribute values and sensitive attributes are dropped. Module instances (a module called
 * with for_each or count) stay separate resources, labelled by `instance` (see moduleKeyPolicy); resources that end
 * up with the same address are merged (instances added up), never dropped. `connects` lists what a resource is set up to
 * connect to, as addresses and reason codes (see connections.js).
 */
export function sanitizeState(state) {
  const list = (Array.isArray(state?.resources) ? state.resources : []).filter((r) => r && (!r.mode || r.mode === 'managed'));
  const rewrite = moduleKeyPolicy(list.map((r) => (typeof r.module === 'string' ? `${r.module}.x.y` : '')));
  const byAddress = new Map();
  const out = [];
  const read = [];
  for (const r of list) {
    const type = String(r.type || '');
    const name = String(r.name || '');
    if (!/^[a-z0-9_]{1,80}$/.test(type) || !SAFE_NAME.test(name)) continue;
    const mod = typeof r.module === 'string' && r.module ? rewrite(`${r.module}.${type}.${name}`) : { module: '', keys: [] };
    const module = mod.module && SAFE_MODULE.test(mod.module) ? mod.module : '';
    const address = `${module ? `${module}.` : ''}${type}.${name}`;
    const instances = Array.isArray(r.instances) ? r.instances : [];
    const deps = new Set();
    for (const inst of instances) {
      for (const d of Array.isArray(inst?.dependencies) ? inst.dependencies : []) {
        // A data source (data.x.y, module.m.data.x.y) is skipped; a module named "data" (module.data.x.y) is not one.
        if (typeof d !== 'string' || d.length > 400 || /^(module\.[A-Za-z0-9_-]+\.)*data\./.test(stripIndexes(d))) continue;
        const dep = rewrite(d).address;
        if (dep !== address && SAFE_DEP.test(dep)) deps.add(dep);
      }
    }
    read.push({ type, address, instances, deps: [...deps] });
    const prev = byAddress.get(address);
    if (prev) {
      prev.count += Math.max(1, instances.length);
      prev.dependencies = [...new Set([...prev.dependencies, ...deps])].sort();
      if (instances.some((i) => i?.status === 'tainted')) prev.status = 'tainted';
      continue;
    }
    const first = instances[0] || {};
    const attrs = first.attributes && typeof first.attributes === 'object' ? first.attributes : {};
    const crnRaw = [attrs.crn, attrs.resource_crn].find((v) => typeof v === 'string');
    const crn = crnRaw && SAFE_CRN.test(crnRaw) && !isSensitive(first, 'crn') && !isSensitive(first, 'resource_crn') ? crnRaw : '';
    const id = type.startsWith('ibm_') && typeof attrs.id === 'string' && SAFE_ID.test(attrs.id) && !isSensitive(first, 'id') ? attrs.id : '';
    const regionRaw = String(crn.split(':')[5] || (typeof attrs.region === 'string' ? attrs.region : '') || (typeof attrs.location === 'string' ? attrs.location : '')).toLowerCase();
    const entry = {
      address,
      type,
      name,
      ...(module ? { module } : {}),
      ...(module && mod.keys.length ? { instance: mod.keys.join(' / ') } : {}),
      count: Math.max(1, instances.length),
      ...(id ? { id } : {}),
      ...(crn ? { crn } : {}),
      ...(SAFE_REGION.test(regionRaw) ? { region: regionRaw } : {}),
      dependencies: [...deps].sort(),
      ...(instances.some((i) => i?.status === 'tainted') ? { status: 'tainted' } : {})
    };
    byAddress.set(address, entry);
    out.push(entry);
  }
  // The diagram never depends on this: unexpected state gives no connections. The message says nothing about the values.
  let found = [];
  try {
    found = connectionsFrom(read);
  } catch {
    logError('Connections', new Error('couldn’t be read from this Terraform state'));
  }
  for (const { from, ...c } of found) (byAddress.get(from).connects ||= []).push(c);
  return out;
}

const SAFE_DEP = /^[A-Za-z0-9_.\-[\]"#/ ]{1,400}$/;

/** Module call segments of a (keyed) module path, for matching module instances: ['module.a', 'module.b["x"]']. */
function moduleSegs(module) {
  return String(module || '').match(/module\.[A-Za-z0-9_-]+(?:\["[^"]*"\])?/g) || [];
}

/** The last module call of a node, in words: module.landing_zone.module.vpc["workload"] → "vpc workload". */
function moduleWords(n) {
  const last = moduleSegs(n.module).pop();
  if (!last) return n.module ? '' : 'root';
  const m = /^module\.([^[]+)(?:\["([^"]*)"\])?$/.exec(last);
  return m ? [m[1], m[2]].filter(Boolean).join(' ') : '';
}

/**
 * What a resource is called in the diagram. "this" is Terraform's way of saying "the only one": the module's name says
 * more, or without a module the type. Its address keeps the real name.
 */
function resourceLabel(r) {
  if (r.name !== 'this') return r.name;
  const mod = /^module\.([A-Za-z0-9_-]+)/.exec(moduleSegs(r.module).pop() || '')?.[1];
  return mod && mod !== 'this' ? mod : String(r.type || '').replace(/^ibm_/, '') || r.name;
}

/**
 * Give nodes that would read the same (same name and product) a `qualifier` that tells them apart, in the diagram
 * and the text alternative: the module instance, else the module, else the configuration, else the type, else a
 * number. Nodes that already read differently get none.
 */
export function disambiguate(nodes) {
  const groups = new Map();
  for (const n of nodes) {
    delete n.qualifier;
    const k = `${n.name}|${n.product || n.type}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(n);
  }
  const ways = [(n) => n.instance || '', moduleWords, (n) => n.config || '', (n) => String(n.type || '').replace(/^ibm_/, '')];
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const way = ways.find((f) => {
      const vals = group.map(f);
      return vals.every(Boolean) && new Set(vals).size === vals.length;
    });
    group.forEach((n, i) => { n.qualifier = way ? way(n) : `#${i + 1}`; });
  }
  return nodes;
}

/** A console link for a node: the service instance page for a CRN, else the project's configurations. */
export function nodeConsoleUrl(node, projectId) {
  const svc = crnService(node.crn);
  if (node.crn && svc && /^[a-z0-9-]{2,64}$/.test(svc)) return `https://cloud.ibm.com/services/${encodeURIComponent(svc)}/${encodeURIComponent(node.crn)}`;
  return `https://cloud.ibm.com/projects/${encodeURIComponent(projectId || '')}/configurations`;
}

/**
 * The graph from sanitized resources: drawable nodes with lane, icon and product, dependency edges (dependent →
 * dependency, bridged through collapsed plumbing), and the plumbing side group. Child resources fold into their
 * parent (FOLDS: `folded` groups and a `foldedCount` on the parent); edges implied by others are dropped
 * (reduceEdges); each edge has a `kind`: "depends", "data" (reads or writes a store or stream) or "access" (granted
 * by an IAM policy). Deterministic for the same input.
 */
export function buildGraph(resources, { style = DEFAULT_DIAGRAM_STYLE, projectId = '', configName = '' } = {}) {
  const list = (Array.isArray(resources) ? resources : []).slice().sort((a, b) => (a.address < b.address ? -1 : a.address > b.address ? 1 : 0));
  const nodes = [];
  const plumbing = new Map();
  const plumbingItems = [];
  const deps = new Map();
  const iamCandidates = [];
  const prefix = configName ? `${configName}:` : '';
  const makeNode = (r, id) => {
    const cls = classifyResource(r.type, { crn: r.crn, module: r.module, name: r.name, style });
    const node = {
      id,
      address: r.address,
      type: r.type,
      name: resourceLabel(r),
      ...(r.module ? { module: r.module } : {}),
      ...(r.instance ? { instance: r.instance } : {}),
      ...(configName ? { config: configName } : {}),
      lane: cls.lane,
      icon: cls.icon,
      product: cls.product,
      ...(cls.service && cls.service !== cls.product ? { service: cls.service } : {}),
      region: r.region || 'global',
      ...(r.crn ? { crn: r.crn } : {}),
      ...(r.id ? { resourceId: r.id } : {}),
      count: r.count || 1,
      status: r.status || 'active'
    };
    node.consoleUrl = nodeConsoleUrl(node, projectId);
    return node;
  };
  for (const r of list) {
    const id = `${prefix}${r.address}`;
    deps.set(id, (r.dependencies || []).map((d) => `${prefix}${d}`));
    const label = plumbingLabel(r.type);
    if (label && IAM_FOLD.test(r.type)) {
      iamCandidates.push({ r, id, label });
      continue;
    }
    if (label) {
      plumbing.set(label, (plumbing.get(label) || 0) + 1);
      plumbingItems.push({ id, type: r.type, name: r.name });
      continue;
    }
    nodes.push(makeNode(r, id));
  }
  // A dependency names a resource exactly, or (Terraform records dependencies without module keys) every instance
  // of it: then the instances in the dependent's own module instance win, else all of them.
  const byStripped = new Map();
  for (const id of deps.keys()) {
    const k = stripIndexes(id);
    if (!byStripped.has(k)) byStripped.set(k, []);
    byStripped.get(k).push(id);
  }
  const moduleOfId = new Map(list.map((r) => [`${prefix}${r.address}`, r.module || '']));
  const resolve = (d, fromId) => {
    if (deps.has(d)) return [d];
    const cands = byStripped.get(stripIndexes(d)) || [];
    if (cands.length < 2) return cands;
    const mine = moduleSegs(moduleOfId.get(fromId));
    const shared = (id) => {
      const theirs = moduleSegs(moduleOfId.get(id));
      let i = 0;
      while (i < mine.length && i < theirs.length && mine[i] === theirs[i]) i += 1;
      return i;
    };
    const best = Math.max(...cands.map(shared));
    return cands.filter((id) => shared(id) === best);
  };
  const byId = new Map(nodes.map((n) => [n.id, n]));
  /** The first dependency of `id` (in the rule's parent order) that is a node matching a parent test, or ''. */
  const parentOf = (id, rule) => {
    const ds = (deps.get(id) || []).flatMap((d) => resolve(d, id)).filter((t) => t !== id && byId.has(t)).sort();
    for (const test of rule.parents) {
      const hit = ds.find((t) => test(byId.get(t)));
      if (hit) return hit;
    }
    return '';
  };
  // IAM policies and members: folded into their identity when it is drawn, else collapsed with the plumbing.
  const parent = new Map();
  for (const c of iamCandidates) {
    const p = parentOf(c.id, foldRule(c.r.type));
    if (!p) {
      plumbing.set(c.label, (plumbing.get(c.label) || 0) + 1);
      plumbingItems.push({ id: c.id, type: c.r.type, name: c.r.name });
      continue;
    }
    const node = makeNode(c.r, c.id);
    nodes.push(node);
    byId.set(node.id, node);
    parent.set(node.id, p);
  }
  for (const n of nodes) {
    const rule = parent.has(n.id) ? null : foldRule(n.type);
    if (!rule) continue;
    const p = parentOf(n.id, rule);
    if (p) parent.set(n.id, p);
  }
  // Each folded child resolves to its top parent (cycle-safe).
  const rootOf = (id) => {
    let cur = id;
    const seen = new Set();
    while (parent.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      cur = parent.get(cur);
    }
    return cur;
  };
  const drawn = new Set(nodes.map((n) => n.id));
  const plumbingIds = new Set(plumbingItems.map((p) => p.id));
  const accessPlumbing = new Set(plumbingItems.filter((p) => /policy|policies|authorization/i.test(plumbingLabel(p.type))).map((p) => p.id));
  // When one pair ends up with several kinds: data, then depends, then access.
  const rank = { data: 3, depends: 2, access: 1 };
  const raw = new Map();
  const addEdge = (from, to, kind) => {
    const k = `${from}>${to}`;
    const prev = raw.get(k);
    if (!prev || rank[kind] > rank[prev.kind]) raw.set(k, { from, to, kind });
  };
  // A trusted profile link points from the profile to the compute resource that assumes it: drawn the other way
  // round (the resource → the profile), as access.
  const LINK = /^ibm_iam_trusted_profile_(link|identity)/;
  for (const n of nodes) {
    // Walk through plumbing (an app → its authorization policy → the bucket becomes app → bucket, granted access).
    const stack = (deps.get(n.id) || []).map((d) => [d, n.id, false]);
    const seen = new Set();
    while (stack.length) {
      const [d, via, policy] = stack.pop();
      for (const t of resolve(d, via)) {
        if (seen.has(t)) continue;
        seen.add(t);
        if (drawn.has(t) && t !== n.id) {
          if (LINK.test(n.type) && parent.has(n.id)) addEdge(t, n.id, 'access');
          else if (policy || (IAM_FOLD.test(n.type) && parent.has(n.id))) addEdge(n.id, t, 'access');
          else addEdge(n.id, t, edgeKind(byId.get(n.id), byId.get(t)));
        }
        else if (plumbingIds.has(t)) stack.push(...(deps.get(t) || []).map((x) => [x, t, policy || accessPlumbing.has(t)]));
      }
    }
  }
  // Fold: children leave the node list and are listed on their top parent; their connectors move to it.
  const kept = nodes.filter((n) => !parent.has(n.id));
  const keptIds = new Set(kept.map((n) => n.id));
  const groupsOf = new Map();
  for (const n of nodes.filter((x) => parent.has(x.id)).sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const root = rootOf(n.id);
    if (!keptIds.has(root)) continue;
    if (!groupsOf.has(root)) groupsOf.set(root, new Map());
    const g = groupsOf.get(root);
    const key = n.product || n.type;
    if (!g.has(key)) g.set(key, { product: key, count: 0, items: [] });
    const grp = g.get(key);
    grp.count += n.count || 1;
    if (grp.items.length < 50) grp.items.push({ name: n.name, type: n.type, count: n.count || 1, ...(n.module ? { module: n.module } : {}), ...(n.status && n.status !== 'active' ? { status: n.status } : {}) });
  }
  for (const n of kept) {
    const g = groupsOf.get(n.id);
    if (!g) continue;
    n.folded = [...g.values()].map((x) => ({ label: plural(x.product, x.count), count: x.count, items: x.items })).sort((a, b) => b.count - a.count || (a.label < b.label ? -1 : 1));
    n.foldedCount = n.folded.reduce((a, x) => a + x.count, 0);
  }
  const edges = new Map();
  for (const e of raw.values()) {
    const from = rootOf(e.from);
    const to = rootOf(e.to);
    if (from === to || !keptIds.has(from) || !keptIds.has(to)) continue;
    const k = `${from}>${to}`;
    const prev = edges.get(k);
    if (!prev || rank[e.kind] > rank[prev.kind]) edges.set(k, { from, to, kind: e.kind });
  }
  disambiguate(kept);
  const shown = kept.slice(0, MAX_NODES);
  const shownIds = new Set(shown.map((n) => n.id));
  // Connections: the same folding, one entry per pair with every reason found.
  const labelOf = new Map(list.map((r) => [`${prefix}${r.address}`, { name: resourceLabel(r), what: classifyResource(r.type, { crn: r.crn, module: r.module, name: r.name, style }).product || r.type }]));
  const links = new Map();
  for (const r of list) {
    for (const c of r.connects || []) {
      const [from, to] = [rootOf(`${prefix}${r.address}`), rootOf(`${prefix}${c.to}`)];
      if (from === to || !shownIds.has(from) || !shownIds.has(to)) continue;
      const k = `${from}>${to}`;
      if (!links.has(k)) links.set(k, { from, to, why: [] });
      const why = links.get(k).why;
      if (why.length < 20) why.push({ kind: c.kind, how: c.how, from: labelOf.get(`${prefix}${r.address}`), to: labelOf.get(`${prefix}${c.to}`), ...(c.port ? { port: c.port } : {}), ...(c.protocol ? { protocol: c.protocol } : {}) });
    }
  }
  return {
    nodes: shown,
    edges: reduceEdges([...edges.values()].filter((e) => shownIds.has(e.from) && shownIds.has(e.to))),
    connections: [...links.values()],
    plumbing: { count: plumbingItems.length, groups: [...plumbing.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count || (a.label < b.label ? -1 : 1)), items: plumbingItems.slice(0, 50).map(({ type, name }) => ({ type, name })) },
    ...(kept.length > MAX_NODES ? { truncated: kept.length - MAX_NODES } : {})
  };
}

/** Nodes from the Projects API resource list (no Terraform state): no dependencies, so no edges. */
export function resourcesFromProjects(resources = []) {
  return (Array.isArray(resources) ? resources : []).map((r, i) => {
    const name = SAFE_NAME.test(String(r.name || '')) ? String(r.name) : `resource-${i + 1}`;
    const type = /^[a-z0-9_-]{1,80}$/.test(String(r.type || '')) ? String(r.type) : 'resource';
    return {
      address: `${type}.${name}`,
      type,
      name,
      count: 1,
      ...(r.crn && SAFE_CRN.test(r.crn) ? { crn: r.crn } : {}),
      ...(SAFE_REGION.test(String(r.region || '')) ? { region: r.region } : {}),
      dependencies: [],
      ...(r.status && r.status !== 'active' ? { status: String(r.status).slice(0, 20) } : {})
    };
  });
}

/**
 * Notices and badges from the project's one notices model (public/projectNotices.js): drift, deploy failures, other
 * attention events, the self-destruct timer and IBM Cloud incidents, each with a stable id. Nodes a notice is about
 * get its badge (drift, incident) and its id in `noticeIds`, so the diagram's badges, the legend and the project
 * panel's notices always match. `project` is the project as listed (needsAttentionState, status, selfDestruct).
 */
export function annotate(graph, { project = null, needsAttention = [], notices = [], now = Date.now() } = {}) {
  const proj = project || { needsAttentionState: needsAttention };
  const keywordsOf = (n) => keywordsForResourceType(n.type).keywords.concat(n.crn ? keywordsForResourceType(crnService(n.crn)).keywords : []);
  const nodes = graph.nodes.map((n) => {
    const { drift, incident, noticeIds, ...rest } = n;
    return rest;
  });
  const model = projectNotices(proj, { nodes, incidents: notices, keywordsOf, now });
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const notice of model) {
    for (const id of notice.nodes || []) {
      const n = byId.get(id);
      if (!n) continue;
      n.noticeIds = [...(n.noticeIds || []), notice.id];
      if (notice.kind === 'drift' && !n.drift) n.drift = notice.text;
      if (notice.kind === 'incident' && !n.incident) n.incident = { title: notice.text, url: notice.url || '' };
    }
  }
  const drift = model.filter((x) => x.kind === 'drift');
  return {
    ...graph,
    nodes,
    notices: model,
    badges: {
      drift: drift.length ? { count: drift.length, messages: drift.slice(0, 5).map((x) => x.text) } : null,
      incidents: nodes.filter((n) => n.incident).length
    }
  };
}

/* ---------- demo states (DEMO_MODE and sample projects): synthetic, no real values ---------- */

const st = (type, name, deps = [], extra = {}) => ({ mode: 'managed', type, name, ...(extra.module ? { module: extra.module } : {}), instances: [{ attributes: { id: `${name}-id`, ...(extra.crn ? { crn: extra.crn } : {}), ...(extra.region ? { region: extra.region } : {}), ...(extra.attrs || {}), secret_value: 'demo-secret-never-shown' }, sensitive_attributes: [[{ type: 'get_attr', value: 'secret_value' }]], dependencies: deps, ...(extra.status ? { status: extra.status } : {}) }] });
const dcrn = (svc, region, id) => `crn:v1:bluemix:public:${svc}:${region}:a/demo::${id}::`;
export const DEMO_STATES = {
  'prod-internal-radio': (r) => ({
    serial: 42,
    resources: [
      st('ibm_resource_instance', 'cos', [], { crn: dcrn('cloud-object-storage', 'global', 'cos'), region: 'global' }),
      st('ibm_cos_bucket', 'media', ['ibm_resource_instance.cos'], { crn: dcrn('cloud-object-storage', r, 'bucket'), region: r, attrs: { bucket_name: 'radio-media-demo' } }),
      st('ibm_code_engine_project', 'radio', [], { crn: dcrn('codeengine', r, 'proj'), region: r }),
      st('ibm_code_engine_app', 'radio_app', ['ibm_code_engine_project.radio', 'ibm_iam_authorization_policy.ce_to_cos', 'ibm_code_engine_secret.cos'], { region: r, status: 'tainted', attrs: { project_id: 'radio', name: 'radio-app', run_env_variables: [{ type: 'literal', name: 'MEDIA_BUCKET', value: 'radio-media-demo' }, { type: 'secret_full_reference', reference: 'cos' }, { type: 'literal', name: 'WATSONX', value: dcrn('pm-20', r, 'wx') }] } }),
      st('ibm_code_engine_secret', 'cos', ['ibm_code_engine_project.radio', 'ibm_resource_key.cos'], { attrs: { project_id: 'radio', name: 'cos' } }),
      st('ibm_resource_key', 'cos', ['ibm_resource_instance.cos'], { attrs: { source_crn: dcrn('cloud-object-storage', 'global', 'cos') } }),
      st('ibm_iam_authorization_policy', 'ce_to_cos', ['ibm_code_engine_project.radio', 'ibm_cos_bucket.media']),
      st('ibm_iam_trusted_profile', 'radio', []),
      st('ibm_iam_trusted_profile_policy', 'radio_cos', ['ibm_iam_trusted_profile.radio', 'ibm_resource_instance.cos']),
      st('ibm_resource_instance', 'logs', [], { crn: dcrn('logs', r, 'logs'), region: r }),
      st('ibm_atracker_target', 'radio', ['ibm_cos_bucket.media'], { attrs: { cos_endpoint: [{ bucket: 'radio-media-demo' }] } }),
      st('ibm_resource_instance', 'watsonx', [], { crn: dcrn('pm-20', r, 'wx'), region: r }),
      st('ibm_kms_key', 'root', [], { module: 'module.kms' }),
      st('random_string', 'suffix', [])
    ]
  }),
  'dev-sandbox-vpc': (r) => ({
    serial: 7,
    resources: [
      st('ibm_is_vpc', 'sandbox', [], { crn: dcrn('is', r, 'vpc'), region: r }),
      st('ibm_is_subnet', 'sandbox_subnet_1', ['ibm_is_vpc.sandbox', 'ibm_is_public_gateway.gw'], { region: r, status: 'tainted' }),
      st('ibm_is_public_gateway', 'gw', ['ibm_is_vpc.sandbox'], { region: r }),
      st('ibm_is_security_group', 'bastion', ['ibm_is_vpc.sandbox']),
      st('ibm_is_security_group_rule', 'ssh_in', ['ibm_is_security_group.bastion']),
      st('ibm_is_instance', 'bastion', ['ibm_is_subnet.sandbox_subnet_1', 'ibm_is_security_group.bastion'], { region: r }),
      st('ibm_is_floating_ip', 'bastion', ['ibm_is_instance.bastion'], { region: r }),
      st('ibm_is_flow_log', 'vpc', ['ibm_is_vpc.sandbox'])
    ]
  }),
  'stage-analytics-lake': (r) => ({
    serial: 19,
    resources: [
      st('ibm_resource_instance', 'cos', [], { crn: dcrn('cloud-object-storage', 'global', 'lake') }),
      st('ibm_cos_bucket', 'lake', ['ibm_resource_instance.cos', 'ibm_kms_key.lake'], { region: r }),
      st('ibm_kms_key', 'lake', ['ibm_resource_instance.kms']),
      st('ibm_resource_instance', 'kms', [], { crn: dcrn('kms', r, 'kms'), region: r }),
      st('ibm_resource_instance', 'lakehouse', ['ibm_cos_bucket.lake'], { crn: dcrn('lakehouse', r, 'lh'), region: r }),
      st('ibm_iam_access_group', 'readers', []),
      st('ibm_iam_access_group_policy', 'readers_cos', ['ibm_iam_access_group.readers', 'ibm_cos_bucket.lake'])
    ]
  }),
  'team-ai-gateway': (r) => ({
    serial: 11,
    resources: [
      st('ibm_code_engine_project', 'gw', [], { region: r }),
      st('ibm_code_engine_app', 'gateway', ['ibm_code_engine_project.gw', 'ibm_resource_instance.watsonx'], { region: r, attrs: { name: 'gateway', run_env_variables: [{ type: 'literal', name: 'WATSONX', value: dcrn('pm-20', r, 'wx') }] } }),
      st('ibm_resource_instance', 'watsonx', [], { crn: dcrn('pm-20', r, 'wx'), region: r }),
      st('ibm_cos_bucket', 'audit', [], { region: r }),
      st('ibm_atracker_route', 'audit', ['ibm_cos_bucket.audit'])
    ]
  }),
  'retail-platform-prod': (r) => retailPlatformState(r, r === 'us-east' ? 'us-south' : 'us-east'),
  'edge-observability-hub': (r) => ({
    serial: 5,
    resources: [
      st('ibm_resource_instance', 'logs', [], { crn: dcrn('logs', r, 'logs'), region: r }),
      st('ibm_resource_instance', 'monitoring', [], { crn: dcrn('sysdig-monitor', r, 'mon'), region: r }),
      st('ibm_logs_router_tenant', 'hub', ['ibm_resource_instance.logs']),
      st('ibm_iam_trusted_profile', 'hub', [])
    ]
  })
};

/* ---------- service ---------- */

const CACHE_MS = 10 * 60 * 1000;

/**
 * Architecture for a project, cached per project and keyed by its configurations' state serials. The cache is
 * re-checked after a new deploy (the last-deploy time moved) or on demand (refresh). A new deploy also stores a
 * snapshot (SVG + JSON) in Workplane's bucket (last 10 per project).
 */
export function createArchitectureService({ config, projectsService, store, statusService = null, now = () => Date.now() }) {
  const cache = new Map();

  async function diagramStyle() {
    try {
      const skill = await store.getSkill(DIAGRAM_SKILL);
      if (skill?.enabled) return parseDiagramStyle(skill.content);
      return { style: parseDiagramStyle('').style, warnings: [], source: skill ? 'disabled' : 'default' };
    } catch {
      return { style: parseDiagramStyle('').style, warnings: [], source: 'default' };
    }
  }

  async function readStates(proj) {
    if (config.demoMode || proj.sample) {
      const make = DEMO_STATES[String(proj.name).replace(/^sample-/, '')];
      if (!make) return { source: 'none', configs: [] };
      const s = make(proj.region || 'us-south');
      return { source: 'terraform-state', configs: [{ id: `${proj.id}-cfg`, name: 'main', workspaceId: `demo-${proj.id}`, serial: s.serial, resources: sanitizeState(s) }] };
    }
    if (!projectsService.readArchitectureStates) return { source: 'none', configs: [] };
    return projectsService.readArchitectureStates(proj.id);
  }

  async function snapshot(projectId, value, style) {
    if (!store.saveArchitectureSnapshot) return;
    const layout = layoutGraph(value, style);
    const svg = renderSvg(layout, style, { title: `${value.project.name} architecture`, description: toText(value, style).split('\n')[0] });
    await store.saveArchitectureSnapshot(projectId, { stateKey: value.stateKey, at: value.generatedAt, json: JSON.stringify(publicView(value), null, 2), svg }).catch((err) => logError('Architecture snapshot', err));
  }

  /** The member view: no workspace IDs, serials or snapshot list. */
  function publicView(v) {
    const { admin, stateKey, ...rest } = v;
    return rest;
  }

  async function build(proj, resources, style) {
    const states = await readStates(proj).catch((err) => (logError(`Architecture state for ${proj.id}`, err), { source: 'none', configs: [] }));
    const usable = (states.configs || []).filter((c) => Array.isArray(c.resources));
    let graph;
    let source;
    const multi = usable.length > 1;
    if (usable.length) {
      const parts = usable.map((c) => buildGraph(c.resources, { style, projectId: proj.id, configName: multi ? c.name : '' }));
      const nodes = disambiguate(parts.flatMap((p) => p.nodes)).slice(0, MAX_NODES);
      const drawn = new Set(nodes.map((n) => n.id));
      graph = {
        nodes,
        edges: parts.flatMap((p) => p.edges),
        connections: parts.flatMap((p) => p.connections).filter((c) => drawn.has(c.from) && drawn.has(c.to)),
        plumbing: {
          count: parts.reduce((a, p) => a + p.plumbing.count, 0),
          groups: Object.entries(parts.flatMap((p) => p.plumbing.groups).reduce((m, g) => ({ ...m, [g.label]: (m[g.label] || 0) + g.count }), {})).map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count || (a.label < b.label ? -1 : 1)),
          items: parts.flatMap((p) => p.plumbing.items).slice(0, 50)
        }
      };
      source = 'terraform-state';
    } else {
      const fromProjects = (resources?.configs || []).flatMap((c) => resourcesFromProjects(c.resources || []));
      graph = buildGraph(fromProjects, { style, projectId: proj.id });
      source = fromProjects.length ? 'projects-resources' : 'none';
    }
    // Live status from the Projects resource list where the CRN matches.
    const statusByCrn = new Map((resources?.configs || []).flatMap((c) => c.resources || []).filter((r) => r.crn).map((r) => [r.crn, r.status]));
    for (const n of graph.nodes) if (n.crn && statusByCrn.get(n.crn) && n.status === 'active') n.status = statusByCrn.get(n.crn);
    const stateKey = usable.map((c) => `${c.id}:${c.serial ?? '?'}`).join(',') || `resources:${graph.nodes.length}`;
    return {
      project: { id: proj.id, name: proj.name, region: proj.region, status: proj.status, statusLabel: proj.statusLabel, consoleUrl: proj.consoleUrl || `https://cloud.ibm.com/projects/${encodeURIComponent(proj.id)}` },
      source,
      generatedAt: new Date(now()).toISOString(),
      configs: (resources?.configs || []).map((c) => ({ name: c.name, state: c.state, ...(c.lastDeploy ? { lastDeploy: c.lastDeploy } : {}) })),
      ...graph,
      stateKey,
      admin: {
        workspaces: (states.configs || []).filter((c) => c.workspaceId).map((c) => ({ config: c.name, workspaceId: c.workspaceId, serial: c.serial ?? null, url: `https://cloud.ibm.com/schematics/workspaces/${encodeURIComponent(c.workspaceId)}` })),
        stateKey,
        ...(states.errors?.length ? { errors: states.errors.slice(0, 5) } : {})
      }
    };
  }

  /** IBM Cloud notices matched to this project (for its incidents), fetched fresh on every request. */
  async function incidentsFor(proj, resources) {
    if (!statusService?.getIbmCloudStatus) return [];
    const st2 = await statusService.getIbmCloudStatus({ projects: [proj], resourcesByProject: resources ? { [proj.id]: resources } : {} }).catch(() => null);
    return (st2?.notices || []).filter((n) => !n.affects?.length || n.affects.some((a) => a.project === proj.name));
  }

  /** The graph for a project. `admin` adds workspace links, serials and snapshots; `refresh` re-reads the state. */
  async function getArchitecture(projectId, { admin = false, refresh = false } = {}) {
    const key = String(projectId || '').trim();
    let projects;
    try {
      projects = await projectsService.listProjects();
    } catch (err) {
      if (err?.code === 'projects_unavailable') throw httpError(503, err.message, { expose: true });
      throw err;
    }
    const proj = projects.find((p) => p.id === key || p.name === key);
    if (!proj) throw httpError(404, `Project not found: ${key}`);
    const [resources, styleInfo] = await Promise.all([
      projectsService.getProjectResources ? projectsService.getProjectResources(proj.id).catch(() => null) : null,
      diagramStyle()
    ]);
    const deployKey = JSON.stringify((resources?.configs || []).map((c) => [c.id, c.state, c.lastDeploy?.at || '']));
    const styleKey = JSON.stringify(styleInfo.style);
    const hit = cache.get(proj.id);
    let value;
    let newDeploy = false;
    if (hit && !refresh && hit.deployKey === deployKey && hit.styleKey === styleKey && now() - hit.at < CACHE_MS) {
      value = hit.value;
    } else {
      const built = await build(proj, resources, styleInfo.style);
      // Same state serials: keep the cached graph (the picture didn't change), just note the check.
      value = hit && hit.value.stateKey === built.stateKey && hit.styleKey === styleKey ? { ...built, generatedAt: hit.value.generatedAt } : built;
      newDeploy = !hit || hit.deployKey !== deployKey || hit.value.stateKey !== built.stateKey;
      cache.set(proj.id, { value, deployKey, styleKey, at: now() });
    }
    // Notices and badges are never cached with the picture: they come fresh from the project and IBM Cloud status on
    // every request (one model, see annotate), so the diagram and the project panel always show the same ones.
    value = {
      ...annotate(value, { project: proj, notices: await incidentsFor(proj, resources), now: now() }),
      project: { ...value.project, status: proj.status, statusLabel: proj.statusLabel }
    };
    if (newDeploy && value.source !== 'none') await snapshot(proj.id, value, styleInfo.style);
    const out = { ...publicView(value), style: styleInfo.style, styleSource: styleInfo.source, ...(styleInfo.warnings.length ? { styleWarnings: styleInfo.warnings } : {}) };
    if (admin) {
      const snapshots = store.listArchitectureSnapshots ? await store.listArchitectureSnapshots(proj.id).catch(() => []) : [];
      out.admin = { ...value.admin, snapshots };
    }
    return out;
  }

  return { getArchitecture, diagramStyle, invalidate: (id) => cache.delete(id) };
}

export { toMermaid, toText, layoutGraph, renderSvg };
