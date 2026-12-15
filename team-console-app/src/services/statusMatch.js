// IBM Cloud status notices matched to the team: which of the team's projects (by their deployed resources' service
// types and regions), Workplane itself, the team's apps or the platform as a whole a notice may affect, and how high
// it ranks. Notices that touch nothing the team uses are "other IBM Cloud notices".

const ESC = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Whole-word, case-insensitive keyword match ("iam" does not match "william"). */
export function hasKeyword(text, keyword) {
  const kw = String(keyword || '').trim().toLowerCase();
  if (!kw) return false;
  return new RegExp(`(^|[^a-z0-9])${ESC(kw)}($|[^a-z0-9])`).test(String(text || '').toLowerCase());
}

/**
 * Curated map from how the IBM Cloud status feed names a service (`feed`, whole-word phrases) to the resource types
 * that run on it (`types`: Terraform resource types and CRN service names, as IBM Cloud Projects reports them).
 */
export const STATUS_SERVICE_MAP = [
  { label: 'Code Engine', feed: ['code engine'], types: [/^ibm_code_engine/, /^codeengine$/] },
  { label: 'Object Storage', feed: ['object storage', 'cos'], types: [/^ibm_cos_/, /^ibm_iam_.*cos/, /^cloud-object-storage$/] },
  { label: 'VPC', feed: ['vpc', 'virtual private cloud', 'vpc infrastructure', 'virtual server for vpc', 'virtual servers for vpc', 'block storage for vpc', 'load balancer', 'floating ip'], types: [/^ibm_is_/, /^is$/] },
  { label: 'Kubernetes Service', feed: ['kubernetes service', 'kubernetes', 'iks'], types: [/^ibm_container_(vpc_)?cluster/, /^ibm_container_/, /^containers-kubernetes$/] },
  { label: 'Red Hat OpenShift', feed: ['openshift', 'roks'], types: [/openshift/, /^ibm_container_vpc_cluster$/] },
  { label: 'Container Registry', feed: ['container registry'], types: [/^ibm_cr_/, /^container-registry$/] },
  { label: 'Cloud Logs', feed: ['cloud logs', 'log analysis', 'logging'], types: [/^ibm_logs_/, /^logs$/, /^logdna$/] },
  { label: 'Monitoring', feed: ['monitoring', 'cloud monitoring'], types: [/^ibm_.*monitoring/, /^sysdig-monitor$/] },
  { label: 'Activity Tracker', feed: ['activity tracker', 'atracker'], types: [/^ibm_atracker_/, /^logdnaat$/, /^atracker$/] },
  { label: 'Secrets Manager', feed: ['secrets manager'], types: [/^ibm_sm_/, /^ibm_secrets_manager/, /^secrets-manager$/] },
  { label: 'Key Protect', feed: ['key protect'], types: [/^ibm_kms_/, /^ibm_kp_/, /^kms$/] },
  { label: 'Hyper Protect Crypto Services', feed: ['hyper protect crypto', 'hpcs'], types: [/^ibm_hpcs/, /^hs-crypto$/] },
  { label: 'App ID', feed: ['app id'], types: [/^ibm_appid_/, /^appid$/] },
  { label: 'Schematics', feed: ['schematics'], types: [/^ibm_schematics_/, /^schematics$/] },
  { label: 'Cloudant', feed: ['cloudant'], types: [/^ibm_cloudant/, /^cloudantnosqldb$/] },
  { label: 'Databases', feed: ['databases for', 'cloud databases', 'icd'], types: [/^ibm_database/, /^databases-for-/, /^messages-for-rabbitmq$/] },
  { label: 'Event Streams', feed: ['event streams'], types: [/^ibm_event_streams/, /^messagehub$/] },
  { label: 'Transit Gateway', feed: ['transit gateway'], types: [/^ibm_tg_/, /^transit$/] },
  { label: 'Direct Link', feed: ['direct link'], types: [/^ibm_dl_/, /^directlink$/] },
  { label: 'DNS Services', feed: ['dns services', 'dns'], types: [/^ibm_dns_/, /^dns-svcs$/] },
  { label: 'Internet Services', feed: ['internet services', 'cis'], types: [/^ibm_cis/, /^internet-svcs$/] },
  { label: 'Power Virtual Server', feed: ['power virtual server', 'powervs'], types: [/^ibm_pi_/, /^power-iaas$/] },
  { label: 'watsonx.ai', feed: ['watsonx.ai', 'watsonx', 'watson machine learning', 'machine learning'], types: [/^pm-20$/, /watsonx|machine.learning/] },
  { label: 'watsonx.data', feed: ['watsonx.data'], types: [/^lakehouse$/, /watsonx.?data/] },
  { label: 'watsonx Orchestrate', feed: ['watsonx orchestrate', 'orchestrate'], types: [/orchestrate/] },
  { label: 'Event Notifications', feed: ['event notifications'], types: [/^ibm_en_/, /^event-notifications$/] },
  { label: 'Security and Compliance Center', feed: ['security and compliance center', 'scc'], types: [/^ibm_scc_/, /^compliance$/] },
  { label: 'IBM Cloud Projects', feed: ['ibm cloud projects', 'projects'], types: [/^ibm_project/, /^project$/] }
];

// Words too generic to identify a service on their own (fuzzy fallback).
const GENERIC = new Set(['ibm', 'instance', 'instances', 'resource', 'resources', 'key', 'keys', 'policy', 'policies', 'binding', 'bindings', 'attachment', 'rule', 'rules', 'group', 'groups', 'config', 'configuration', 'service', 'services', 'app', 'apps', 'job', 'secret', 'target', 'route', 'settings', 'access', 'authorization', 'iam', 'id', 'user', 'tag', 'tags', 'network', 'interface', 'cloud', 'data', 'resource_instance']);

/** The status-feed keywords for one resource type: the curated table first, then a fuzzy phrase from the type name. */
export function keywordsForResourceType(type = '') {
  const t = String(type || '').toLowerCase();
  if (!t) return { keywords: [], label: '', fuzzy: false };
  const hit = STATUS_SERVICE_MAP.find((e) => e.types.some((re) => re.test(t)));
  if (hit) return { keywords: hit.feed, label: hit.label, fuzzy: false };
  const words = t.replace(/^ibm_/, '').split(/[^a-z0-9.]+/).filter((w) => w && !GENERIC.has(w) && !/^\d+$/.test(w));
  const phrases = [];
  if (words.length >= 2) phrases.push(words.slice(0, 2).join(' '));
  for (const w of words) if (w.length >= 6) phrases.push(w);
  return { keywords: [...new Set(phrases)], label: words.slice(0, 2).join(' '), fuzzy: true };
}

/** The curated services a notice names. */
export function noticeServiceLabels(text = '') {
  return STATUS_SERVICE_MAP.filter((e) => e.feed.some((kw) => hasKeyword(text, kw))).map((e) => e.label);
}

// What Workplane itself runs on, and platform services every team depends on.
export const WORKPLANE_KEYWORDS = ['code engine', 'object storage', 'app id', 'watsonx', 'ibm cloud projects', 'deployable architecture'];
export const PLATFORM_KEYWORDS = ['ibm cloud console', 'identity and access', 'iam', 'all services', 'resource controller'];

/**
 * Who the team is, for matching: one entity per project (keywords from its deployed resources' types plus
 * `extraKeywords(project)`, regions from the project and its resources), Workplane itself (deployment region), the
 * team's apps (any team region) and the platform (any team region).
 */
export function buildTeamFootprint({ projects = [], resourcesByProject = {}, apps = [], deploymentRegion = '', extraKeywords = () => [], product = 'Workplane' } = {}) {
  const teamRegions = new Set();
  const here = String(deploymentRegion || '').toLowerCase();
  if (here) teamRegions.add(here);
  const entities = [];
  for (const p of Array.isArray(projects) ? projects : []) {
    if (!p) continue;
    const regions = new Set();
    if (p.region) regions.add(String(p.region).toLowerCase());
    const keywords = new Set(extraKeywords(p) || []);
    const resources = (resourcesByProject?.[p.id]?.configs || []).flatMap((c) => c.resources || []);
    for (const r of resources) {
      const reg = String(r.region || '').toLowerCase();
      if (reg && reg !== 'global') regions.add(reg);
      const crnService = String(r.crn || '').split(':')[4] || '';
      for (const kw of [...keywordsForResourceType(r.type).keywords, ...keywordsForResourceType(crnService).keywords]) keywords.add(kw);
    }
    regions.forEach((r) => teamRegions.add(r));
    if (keywords.size) entities.push({ kind: 'project', name: String(p.name || p.id), id: p.id, regions, keywords: [...keywords] });
  }
  entities.push({ kind: 'workplane', name: product, regions: new Set(here ? [here] : []), keywords: WORKPLANE_KEYWORDS });
  for (const a of Array.isArray(apps) ? apps : []) {
    const kws = Array.isArray(a?.statusKeywords) && a.statusKeywords.length ? a.statusKeywords : [a?.name].filter(Boolean);
    if (kws.length) entities.push({ kind: 'app', name: String(a.name || a.id), id: a.id, regions: teamRegions, keywords: kws.map((k) => String(k).toLowerCase()) });
  }
  entities.push({ kind: 'platform', name: 'IBM Cloud', regions: teamRegions, keywords: PLATFORM_KEYWORDS });
  return { entities, regions: teamRegions };
}

/**
 * Match one notice ({ title, searchText, tone, publishedAt }) against the footprint, given the regions it names
 * (`noticeRegions`, a Set) and whether it is global. Returns { matched, affects, score, label }.
 */
export function matchNotice(notice, footprint, { noticeRegions = new Set(), isGlobal = false } = {}) {
  const text = notice?.searchText || String(notice?.title || '').toLowerCase();
  const regionless = isGlobal || noticeRegions.size === 0;
  const affects = [];
  for (const e of footprint?.entities || []) {
    if (!e.keywords.some((kw) => hasKeyword(text, kw))) continue;
    let region = [...noticeRegions].find((r) => e.regions.has(r)) || '';
    if (!region && !regionless) continue;
    if (!region) region = e.kind === 'project' || e.kind === 'workplane' ? [...e.regions][0] || 'global' : 'global';
    affects.push({ kind: e.kind, name: e.name, ...(e.id ? { id: e.id } : {}), region });
  }
  const kinds = new Set(affects.map((a) => a.kind));
  const projects = affects.filter((a) => a.kind === 'project').length;
  let score = notice?.tone === 'red' ? 100 : 0;
  if (projects) score += 40 + 5 * Math.min(projects, 4);
  if (kinds.has('workplane')) score += 30;
  if (kinds.has('platform')) score += 25;
  if (kinds.has('app')) score += 20;
  if (affects.length && !regionless) score += 10;
  return { matched: affects.length > 0, affects, score, label: affectsLabel(affects) };
}

/** "Affects dev-sandbox-vpc · us-south", "Affects lake, net +1 · eu-de, us-east", or '' when nothing matched. */
export function affectsLabel(affects = []) {
  if (!affects.length) return '';
  const order = { project: 0, workplane: 1, app: 2, platform: 3 };
  const sorted = [...affects].sort((a, b) => order[a.kind] - order[b.kind]);
  const named = sorted.filter((a) => a.kind !== 'platform');
  const names = named.length ? [...new Set(named.map((a) => a.name))] : ['all IBM Cloud work'];
  const shown = names.slice(0, 2).join(', ') + (names.length > 2 ? ` +${names.length - 2}` : '');
  const regions = [...new Set(sorted.map((a) => a.region).filter((r) => r && r !== 'global'))];
  return `Affects ${shown}${regions.length ? ` · ${regions.slice(0, 2).join(', ')}` : ''}`;
}

/** Rank matches: higher score first, then newest. Each item is { notice, match }. */
export function rankMatches(items = []) {
  return [...items].sort((a, b) => b.match.score - a.match.score || String(b.notice.publishedAt || '').localeCompare(String(a.notice.publishedAt || '')));
}

/** "3 other IBM Cloud notices" (or '' for none). */
export function otherNoticesLabel(n) {
  return n > 0 ? `${n} other IBM Cloud notice${n === 1 ? '' : 's'}` : '';
}
