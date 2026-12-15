// Direct, region-aware links for IBM product app tiles. Each tile opens the product itself (its regional web app,
// which signs people in) rather than an IBM Cloud console overview. Hosts come from public IBM docs and the products'
// own region switchers; unknown regions fall back to the product's default (Dallas, us-south) host.
import { cleanOrchestrateCrn } from './orchestrate.js';

export const DEFAULT_REGION = 'us-south';

/** The console overview the watsonx tiles used to open (default-links before 1.6.0). */
export const LEGACY_WATSONX_OVERVIEW = 'https://cloud.ibm.com/watsonx/overview';

// IBM watsonx (watsonx.ai and watsonx.governance) region switcher hosts, as listed by
// https://dataplatform.cloud.ibm.com/docs/content/wsj/getting-started/regional-datactr.html?context=wx
const WATSONX_HOSTS = {
  'us-south': 'dataplatform.cloud.ibm.com',
  'eu-de': 'eu-de.dataplatform.cloud.ibm.com',
  'eu-gb': 'eu-gb.dataplatform.cloud.ibm.com',
  'jp-tok': 'jp-tok.dataplatform.cloud.ibm.com',
  'au-syd': 'au-syd.dai.cloud.ibm.com',
  'ca-tor': 'ca-tor.dai.cloud.ibm.com'
};
// watsonx Orchestrate on IBM Cloud: https://<region>.watson-orchestrate.cloud.ibm.com/ (API: api.<region>.…).
const ORCHESTRATE_REGIONS = ['us-south', 'us-east', 'br-sao', 'ca-tor', 'eu-de', 'eu-gb', 'jp-tok', 'au-syd'];
// watsonx.data web console: https://<region>.lakehouse.cloud.ibm.com/ (API: <region>.lakehouse.cloud.ibm.com/lakehouse/api/v2).
const DATA_REGIONS = ['us-south', 'us-east', 'eu-de', 'eu-gb', 'jp-tok'];

// watsonx Code Assistant on IBM Cloud is used from IDE extensions (VS Code, Eclipse) with a service API key; IBM
// documents no web product URL, so its tile opens the service's IBM Cloud docs (set up the IDE extension and key).
const CODE_ASSISTANT_URL = 'https://cloud.ibm.com/docs/watsonx-code-assistant';

const pick = (list, region) => (list.includes(region) ? region : DEFAULT_REGION);
const watsonxHost = (region) => WATSONX_HOSTS[region] || WATSONX_HOSTS[DEFAULT_REGION];
const orchestrateHome = (region) => `https://${pick(ORCHESTRATE_REGIONS, region)}.watson-orchestrate.cloud.ibm.com/`;

/** The region segment of a CRN (crn:v1:bluemix:public:<service>:<region>:a/<account>:<guid>::), or ''. */
export function crnRegion(crn) {
  return String(crn || '').split(':')[5] || '';
}

const RESOLVERS = {
  'watsonx-ai': ({ region }) => `https://${watsonxHost(region)}/wx/home?context=wx`,
  // watsonx.governance runs on the IBM watsonx platform (AI governance in its menu), so it shares watsonx.ai's host;
  // the bare home keeps the two tiles' URLs distinct (saved app URLs must be unique).
  'watsonx-governance': ({ region }) => `https://${watsonxHost(region)}/wx/home`,
  // With an instance CRN, open Orchestrate in the instance's own region.
  'watsonx-orchestrate': ({ region, orchestrateCrn }) => orchestrateHome(crnRegion(cleanOrchestrateCrn(orchestrateCrn)) || region),
  'watsonx-data': ({ region }) => `https://${pick(DATA_REGIONS, region)}.lakehouse.cloud.ibm.com/`,
  'watsonx-code-assistant': () => CODE_ASSISTANT_URL
};

const norm = (u) => String(u || '').trim().replace(/\/+$/, '');
const REGIONS = [...new Set([DEFAULT_REGION, ...Object.keys(WATSONX_HOSTS), ...ORCHESTRATE_REGIONS, ...DATA_REGIONS])];

/** The direct product URL for an app id in a region, or '' when Teamspace has no resolver for it. */
export function resolveAppUrl(id, { region = DEFAULT_REGION, orchestrateCrn = '' } = {}) {
  const fn = RESOLVERS[id];
  return fn ? fn({ region: String(region || DEFAULT_REGION).trim().toLowerCase(), orchestrateCrn }) : '';
}

/** True when a saved URL is one Teamspace set (old console overview or any region's direct link), not a team edit. */
export function isStockAppUrl(id, url) {
  if (!RESOLVERS[id]) return false;
  const u = norm(url);
  if (!u || u === LEGACY_WATSONX_OVERVIEW) return true;
  if (id === 'watsonx-orchestrate' && u.startsWith('https://cloud.ibm.com/services/watsonx-orchestrate/')) return true;
  // watsonx.ai's tile opened the bare Dallas home before default-links 1.6.0.
  if (id === 'watsonx-ai' && u === 'https://dataplatform.cloud.ibm.com/wx/home') return true;
  return REGIONS.some((r) => norm(resolveAppUrl(id, { region: r })) === u);
}

/** Point untouched IBM product tiles at their direct, regional URL; team-edited URLs are kept. */
export function applyDirectAppLinks(apps, { region, orchestrateCrn } = {}) {
  if (!Array.isArray(apps)) return apps;
  return apps.map((a) => {
    if (!a || !isStockAppUrl(a.id, a.url)) return a;
    const url = resolveAppUrl(a.id, { region, orchestrateCrn });
    return url && url !== a.url ? { ...a, url } : a;
  });
}
