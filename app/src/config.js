import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, '..');

function parseBool(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (['true', '1', 'yes', 'on'].includes(normalized)) return true;
  if (['false', '0', 'no', 'off'].includes(normalized)) return false;
  return fallback;
}

function parseIntOr(value, fallback) {
  const n = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function normalizeOrigin(value) {
  const raw = String(value || '').trim().replace(/\/+$/, '');
  if (!raw) return '';
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
    return `${u.protocol}//${u.host}`;
  } catch {
    return '';
  }
}

export const SHARE_MODES = ['public', 'link', 'private', 'users'];
export const COLLEAGUE_ACCESS_MODES = ['none', 'invite'];
export const DESIGN_SYSTEMS = ['none', 'carbon'];
export const SITE_CSP_MODES = ['relaxed', 'strict'];
export const DESIGN_ENFORCEMENTS = ['off', 'report', 'enforce'];
// owner_signin in Terraform: which App ID providers may sign the owner in.
export const OWNER_SIGNIN_MODES = ['password', 'google', 'both'];

// signin_method in Terraform: who signs people in. 'app-id' = IBM Cloud App ID; 'passkey' = this app, with passkeys.
export const SIGNIN_METHODS = ['app-id', 'passkey'];

function oneOf(value, allowed, fallback) {
  const v = String(value ?? '').trim().toLowerCase();
  return allowed.includes(v) ? v : fallback;
}

/**
 * SHARE_MODE wins when set. When unset, the deprecated PUBLIC_HOSTED_SITE flag is honoured
 * (true -> public, false -> private); with neither set the default is "link".
 */
export function resolveShareMode(env) {
  const explicit = String(env.SHARE_MODE || '').trim().toLowerCase();
  if (SHARE_MODES.includes(explicit)) return explicit;
  const legacy = env.PUBLIC_HOSTED_SITE;
  if (legacy !== undefined && legacy !== null && String(legacy).trim() !== '') {
    const parsed = parseBool(legacy, null);
    if (parsed === true) return 'public';
    if (parsed === false) return 'private';
  }
  return 'link';
}

export function loadConfig(env = process.env) {
  const cosBucket = (env.COS_BUCKET || '').trim();
  const storageMode = (env.STORAGE_MODE || (cosBucket ? 'cos' : 'local')).trim().toLowerCase();
  const initialHtmlB64 = (env.INITIAL_HTML_B64 || '').trim();
  let initialHtml = (env.INITIAL_HTML || '').trim();
  if (initialHtmlB64) {
    try {
      initialHtml = Buffer.from(initialHtmlB64, 'base64').toString('utf8').trim();
    } catch {
      initialHtml = '';
    }
  }

  const appRole = String(env.APP_ROLE || 'studio').trim().toLowerCase() === 'site' ? 'site' : 'studio';
  const shareMode = resolveShareMode(env);

  return {
    appRole,
    siteOrigin: normalizeOrigin(env.SITE_ORIGIN),
    // Optional, site role only: the studio origin allowed to frame hosted pages (preview + Revibe).
    // Terraform can't pass STUDIO_ORIGIN without a dependency cycle, so derive it from the studio app name
    // plus the CE_SUBDOMAIN / CE_DOMAIN values Code Engine injects into every app.
    studioOrigin:
      normalizeOrigin(env.STUDIO_ORIGIN) ||
      (env.STUDIO_APP_NAME && env.CE_SUBDOMAIN && env.CE_DOMAIN
        ? normalizeOrigin(`https://${env.STUDIO_APP_NAME}.${env.CE_SUBDOMAIN}.${env.CE_DOMAIN}`)
        : ''),
    shareMode,
    signinMethod: oneOf(env.SIGNIN_METHOD, SIGNIN_METHODS, 'app-id'),
    // This app's own address on Code Engine, from the values it injects. Passkeys are tied to it when PUBLIC_BASE_URL
    // is not set, so that the address never comes from a request header there.
    selfOrigin: env.CE_APP && env.CE_SUBDOMAIN && env.CE_DOMAIN
      ? normalizeOrigin(`https://${env.CE_APP}.${env.CE_SUBDOMAIN}.${env.CE_DOMAIN}`)
      : '',
    port: parseIntOr(env.PORT, 8080),
    publicBaseUrl: (env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, ''),
    storageMode,
    initialHtml,
    cosEndpoint: (env.COS_ENDPOINT || 'https://s3.us-south.cloud-object-storage.appdomain.cloud').trim().replace(/\/+$/, ''),
    cosBucket,
    cosInstanceId: (env.COS_INSTANCE_ID || '').trim(),
    iamUrl: (env.IAM_URL || 'https://iam.cloud.ibm.com').trim().replace(/\/+$/, ''),
    trustedProfileId: (env.TRUSTED_PROFILE_ID || '').trim(),
    crTokenPath: (env.CR_TOKEN_PATH || '/var/run/secrets/codeengine.cloud.ibm.com/compute-resource-token/token').trim(),
    iamApiKey: (env.IAM_API_KEY || '').trim(),
    watsonxEnabled: parseBool(env.WATSONX_ENABLED, true),
    watsonxMock: parseBool(env.WATSONX_MOCK, false),
    watsonxUrl: (env.WATSONX_URL || 'https://us-south.ml.cloud.ibm.com').trim().replace(/\/+$/, ''),
    watsonxProjectId: (env.WATSONX_PROJECT_ID || '').trim(),
    // The project this deployment made: found by name (src/watsonxProject.js), because only existing ones have a known ID.
    watsonxProjectName: (env.WATSONX_PROJECT_NAME || '').trim(),
    // The ID this deployment used before the app looked after its project, kept by Terraform for updates.
    watsonxKnownProjectId: (env.WATSONX_KNOWN_PROJECT_ID || '').trim(),
    watsonxStorageGuid: (env.WATSONX_STORAGE_GUID || '').trim(),
    watsonxRuntimeGuid: (env.WATSONX_RUNTIME_GUID || '').trim(),
    watsonxProjectsApi: (env.WATSONX_PROJECTS_API || '').trim().replace(/\/+$/, ''),
    watsonxProjectsUi: (env.WATSONX_PROJECTS_UI || '').trim().replace(/\/+$/, ''),
    watsonxModelId: (env.WATSONX_MODEL_ID || 'ibm/granite-4-h-small').trim(),
    watsonxMonthlyTokenLimit: parseIntOr(env.WATSONX_MONTHLY_TOKEN_LIMIT, 300000),
    appIdOauthServerUrl: (env.APPID_OAUTH_SERVER_URL || '').trim().replace(/\/+$/, ''),
    appIdClientId: (env.APPID_CLIENT_ID || '').trim(),
    appIdClientSecret: (env.APPID_CLIENT_SECRET || '').trim(),
    // First-run owner claim: App ID management API (Cloud Directory sign_up)
    appIdManagementUrl: (env.APPID_MANAGEMENT_URL || '').trim().replace(/\/+$/, ''),
    appIdTenantId: (env.APPID_TENANT_ID || '').trim(),
    adminEmail: (env.ADMIN_EMAIL || '').trim().toLowerCase(),
    // 'password' | 'google' | 'both' (default). Cloud Directory (email and password) is always accepted;
    // Google sign-in is accepted unless this is 'password'; the set-password email is off for 'google'.
    ownerSignin: oneOf(env.OWNER_SIGNIN, OWNER_SIGNIN_MODES, 'both'),
    bootstrapToken: (env.BOOTSTRAP_TOKEN || '').trim(),
    // When Terraform issued the launch token (RFC 3339). The link works for 7 days from then; missing or invalid = expired.
    bootstrapTokenIssuedAt: (env.BOOTSTRAP_TOKEN_ISSUED_AT || '').trim(),
    // True once rotate_bootstrap_token has been set in Terraform: launch-link markers written before v2
    // (which carry no token hash) then no longer block the new token.
    bootstrapTokenRotated: parseBool(env.BOOTSTRAP_TOKEN_ROTATED, false),
    // Signs studio session and OIDC cookies. The site app never receives it.
    sessionSecret: (env.SESSION_SECRET || '').trim(),
    // Signs share-link and preview tokens; the only secret the site app receives.
    // Falls back to SESSION_SECRET when unset (local development).
    shareSecret: (env.SHARE_SECRET || '').trim(),
    // Deprecated compatibility flag; derived from shareMode.
    publicHostedSite: shareMode === 'public',
    // 'report' | 'enabled' | 'disabled', or 'off' when this deployment creates no CBR rule (enable_cbr = false).
    cbrEnforcementMode: (env.CBR_ENFORCEMENT_MODE || 'report').trim(),
    // Internal Tools (v2.1): colleagues invited by email sign in to USE hosted tools (never the studio).
    colleagueAccess: oneOf(env.COLLEAGUE_ACCESS, COLLEAGUE_ACCESS_MODES, 'none'),
    // Vibes Data: per-deployment Cloudant database behind the site app's /_data API (IAM only).
    dataEnabled: parseBool(env.DATA_ENABLED, false),
    cloudantUrl: normalizeOrigin(env.CLOUDANT_URL),
    cloudantDb: (env.CLOUDANT_DB || '').trim(),
    // Design system mode: 'carbon' grounds the AI in Carbon Web Components and checks every HTML write.
    designSystem: oneOf(env.DESIGN_SYSTEM, DESIGN_SYSTEMS, 'none'),
    // off = no checks; report = save and return designReport; enforce = reject writes with errors (422).
    designEnforcement: oneOf(env.DESIGN_ENFORCEMENT, DESIGN_ENFORCEMENTS, 'report'),
    // Hosted-site CSP: relaxed = inline scripts and any https: script; strict = same-origin scripts only.
    siteCspMode: oneOf(env.SITE_CSP_MODE, SITE_CSP_MODES, 'relaxed'),
    region: (env.IBM_REGION || 'us-south').trim(),
    projectId: (env.IBM_PROJECT_ID || '').trim(),
    projectEnvironment: (env.IBM_PROJECT_ENVIRONMENT || 'production').trim(),
    localDataDir: path.resolve(env.LOCAL_DATA_DIR || path.join(APP_ROOT, 'data')),
    publicDir: path.join(APP_ROOT, 'public')
  };
}
