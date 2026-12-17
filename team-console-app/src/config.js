import { cleanOrchestrateCrn } from './orchestrate.js';
import { parseGroupIds, parseGroupList } from './resourceGroups.js';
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

// Like parseIntOr, but 0 is a valid value (used for "0 = no cap").
function parseNonNegativeIntOr(value, fallback) {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const n = Number.parseInt(String(value), 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export const DEFAULT_AI_TOKENS_PER_PERSON = 30000;

function sanitizeHttpsUrl(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  try {
    const u = new URL(trimmed);
    return u.protocol === 'https:' ? u.toString() : '';
  } catch {
    return '';
  }
}

export const OWNER_SIGNIN_MODES = ['password', 'google', 'both'];
// signin_method in Terraform: who signs people in. 'app-id' = IBM Cloud App ID; 'passkey' = Workplane itself, with passkeys.
export const SIGNIN_METHODS = ['app-id', 'passkey'];
export const REPO_SYNC_MODES = ['pull-request', 'direct', 'read-only'];

function oneOf(value, allowed, fallback) {
  const v = String(value ?? '').trim().toLowerCase();
  return allowed.includes(v) ? v : fallback;
}

/**
 * The address passkeys belong to: PUBLIC_BASE_URL, else what Code Engine says this app's own address is. Never a request
 * header there. '' when neither is an address: then nobody can sign in, except in local development (passkeys.js).
 */
function ownOrigin(publicBaseUrl, env) {
  const { CE_APP, CE_SUBDOMAIN, CE_DOMAIN } = env;
  for (const url of [publicBaseUrl, CE_APP && CE_SUBDOMAIN && CE_DOMAIN ? `https://${CE_APP}.${CE_SUBDOMAIN}.${CE_DOMAIN}` : '']) {
    try {
      if (url && /^https?:$/.test(new URL(url).protocol)) return new URL(url).origin;
    } catch {
      // not an address: the next one
    }
  }
  return '';
}

export function assertSafeRuntimeMode(config, env = process.env) {
  const runningInCodeEngine = Boolean(String(env.CE_APP || '').trim() || String(env.CE_SUBDOMAIN || '').trim());
  if (config.demoMode && runningInCodeEngine) {
    throw new Error('Refusing to start: DEMO_MODE=true is strictly forbidden when running in IBM Cloud Code Engine (CE_APP or CE_SUBDOMAIN detected).');
  }
}

export function loadConfig(env = process.env) {
  const cosBucket = (env.COS_BUCKET || '').trim();
  const storageMode = (env.STORAGE_MODE || (cosBucket ? 'cos' : 'local')).trim().toLowerCase();
  const appIdOauthServerUrl = (env.APPID_OAUTH_SERVER_URL || '').trim().replace(/\/+$/, '');
  const appIdClientId = (env.APPID_CLIENT_ID || '').trim();
  const appIdClientSecret = (env.APPID_CLIENT_SECRET || '').trim();
  const iamApiKey = (env.IBMCLOUD_API_KEY || env.IAM_API_KEY || '').trim();
  const trustedProfileId = (env.TRUSTED_PROFILE_ID || '').trim();

  const hasAppId = Boolean(appIdOauthServerUrl && appIdClientId && appIdClientSecret);
  const signinMethod = oneOf(env.SIGNIN_METHOD, SIGNIN_METHODS, 'app-id');
  // Asking for passkeys is asking for a real sign-in: then demo mode needs DEMO_MODE=true, it's never assumed.
  const demoMode = parseBool(env.DEMO_MODE, storageMode === 'local' && !hasAppId && !trustedProfileId && !iamApiKey && signinMethod !== 'passkey');

  const adminEmailsRaw = (env.ADMIN_EMAILS || env.ADMIN_EMAIL || '').trim();
  const adminEmails = adminEmailsRaw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  const publicBaseUrl = (env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
  // Demo mode signs nobody in, so passkeys are off there too.
  const passkeyMode = signinMethod === 'passkey' && !demoMode;

  const cfg = {
    port: parseIntOr(env.PORT, 8080),
    publicBaseUrl,
    passkeyMode,
    passkeyOrigin: passkeyMode ? ownOrigin(publicBaseUrl, env) : '',
    demoMode,
    storageMode,
    dataDir: path.resolve(env.DATA_DIR || env.LOCAL_DATA_DIR || path.join(APP_ROOT, 'data')),
    defaultSkillsDir: path.join(APP_ROOT, 'default-skills'),
    defaultLinksPath: path.resolve(env.DEFAULT_LINKS_PATH || path.join(APP_ROOT, 'config', 'default-links.json')),
    defaultLinksUrl: sanitizeHttpsUrl(env.DEFAULT_LINKS_URL),
    publicDir: path.join(APP_ROOT, 'public'),

    cosEndpoint: (env.COS_ENDPOINT || 'https://s3.us-south.cloud-object-storage.appdomain.cloud').trim().replace(/\/+$/, ''),
    cosBucket,
    cosInstanceId: (env.COS_INSTANCE_ID || '').trim(),

    iamUrl: (env.IAM_URL || 'https://iam.cloud.ibm.com').trim().replace(/\/+$/, ''),
    trustedProfileId,
    // One click deploy: the trusted profile IBM Cloud Projects deploys new configurations with (optional).
    projectDeployTrustedProfileId: (env.PROJECT_DEPLOY_TRUSTED_PROFILE_ID || '').trim(),
    crTokenPath: (env.CR_TOKEN_PATH || '/var/run/secrets/codeengine.cloud.ibm.com/compute-resource-token/token').trim(),
    iamApiKey,

    region: (env.IBM_REGION || 'us-south').trim(),
    accountId: (env.ACCOUNT_ID || '').trim(),
    resourceGroupId: (env.RESOURCE_GROUP_ID || '').trim(),
    // Workplane's own resource group by name, never shortened (the Projects API takes the name, and deploys fill
    // templates' resource group inputs with it), and the extra
    // groups the deploy trusted profile was given access to (deploy_allowed_resource_groups, JSON list or commas).
    resourceGroupName: (env.RESOURCE_GROUP_NAME || (demoMode ? 'workplane-demo' : '')).trim(),
    deployAllowedResourceGroups: parseGroupList(env.DEPLOY_ALLOWED_RESOURCE_GROUPS),
    // Their IDs by name (Terraform), for templates whose resource group input takes an ID.
    deployResourceGroupIds: parseGroupIds(env.DEPLOY_ALLOWED_RESOURCE_GROUP_IDS),
    teamName: (env.TEAM_NAME || 'Workplane').trim() || 'Workplane',
    teamCatalogId: (env.TEAM_CATALOG_ID || '').trim(),
    usersAccessGroupId: (env.USERS_ACCESS_GROUP_ID || '').trim(),
    adminsAccessGroupId: (env.ADMINS_ACCESS_GROUP_ID || '').trim(),

    projectsApiUrl: (env.IBM_PROJECTS_API_URL || 'https://projects.api.cloud.ibm.com').trim().replace(/\/+$/, ''),
    catalogApiUrl: (env.IBM_CATALOG_API_URL || 'https://cm.globalcatalog.cloud.ibm.com').trim().replace(/\/+$/, ''),
    iamGroupsApiUrl: (env.IBM_IAM_GROUPS_API_URL || 'https://iam.cloud.ibm.com').trim().replace(/\/+$/, ''),
    userManagementApiUrl: (env.IBM_USER_MANAGEMENT_API_URL || 'https://user-management.cloud.ibm.com').trim().replace(/\/+$/, ''),

    watsonxEnabled: parseBool(env.WATSONX_ENABLED, true),
    watsonxMock: parseBool(env.WATSONX_MOCK, demoMode),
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
    // External AI for Ask (DA ai_provider, src/services/aiProvider.js). watsonx.ai stays the default.
    aiProvider: oneOf(env.AI_PROVIDER, ['watsonx', 'openai_compatible'], 'watsonx'),
    aiFallbackToWatsonx: parseBool(env.AI_FALLBACK_TO_WATSONX, true),
    llmBaseUrl: (env.LLM_BASE_URL || '').trim(),
    llmModel: (env.LLM_MODEL || '').trim(),
    llmApiKeySecretCrn: (env.LLM_API_KEY_SECRET_CRN || '').trim(),
    // Default per-person monthly AI allowance (0 = no personal cap). Admins can change it in Settings.
    aiMonthlyTokensPerPerson: parseNonNegativeIntOr(env.AI_MONTHLY_TOKENS_PER_PERSON, DEFAULT_AI_TOKENS_PER_PERSON),
    // When false, the Team panel can only add people who already exist in the IBM Cloud account.
    invitesEnabled: parseBool(env.INVITES_ENABLED, true),

    appIdOauthServerUrl,
    appIdClientId,
    appIdClientSecret,
    appIdManagementUrl: (env.APPID_MANAGEMENT_URL || '').trim().replace(/\/+$/, ''),
    appIdTenantId: (env.APPID_TENANT_ID || '').trim(),
    adminEmail: adminEmails[0] || '',
    adminEmails,
    ownerSignin: oneOf(env.OWNER_SIGNIN, OWNER_SIGNIN_MODES, 'both'),

    sessionSecret: (env.SESSION_SECRET || '').trim(),
    bootstrapToken: (env.BOOTSTRAP_TOKEN || '').trim(),
    // When Terraform issued the launch token (RFC 3339). The link works for 7 days from then; missing or invalid = expired.
    bootstrapTokenIssuedAt: (env.BOOTSTRAP_TOKEN_ISSUED_AT || '').trim(),
    mcpApiToken: (env.MCP_API_TOKEN || '').trim(),
    mcpUserTokensEnabled: parseBool(env.MCP_USER_TOKENS_ENABLED, true),
    // Optional watsonx Orchestrate instance (tile deep link + guided setup). Never created or changed by Workplane.
    orchestrateInstanceCrn: cleanOrchestrateCrn(env.ORCHESTRATE_INSTANCE_CRN),
    // Deploy-time Orchestrate key (auto_register_orchestrate): stored hashed as a normal revocable MCP key at start.
    orchestrateMcpKey: (env.ORCHESTRATE_MCP_KEY || '').trim(),
    // orchestrate_write_access: the deploy key stays read-only; Connected agents asks an Admin for a 7-day write key.
    orchestrateWriteAccess: parseBool(env.ORCHESTRATE_WRITE_ACCESS, false),
    cbrEnforcementMode: (env.CBR_ENFORCEMENT_MODE || 'disabled').trim().toLowerCase(),

    // Configuration as code: the team's GitHub repo folder. The token and webhook secret come only from the
    // deploy inputs (Code Engine secret) and are never sent to the browser or logged.
    teamRepo: (env.TEAM_REPO || '').trim().replace(/^https:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/\/+$/, ''),
    teamRepoBranch: (env.TEAM_REPO_BRANCH || 'main').trim() || 'main',
    teamRepoPath: (env.TEAM_REPO_PATH || 'workplane').trim().replace(/^\/+|\/+$/g, '') || 'workplane',
    repoSyncMode: oneOf(env.REPO_SYNC_MODE, REPO_SYNC_MODES, 'pull-request'),
    githubToken: (env.GITHUB_TOKEN || '').trim(),
    repoWebhookSecret: (env.REPO_WEBHOOK_SECRET || '').trim(),
    // Secret rotation overlap: the previous secret is still accepted until this time (ISO 8601); no date, no overlap.
    repoWebhookSecretPrevious: (env.REPO_WEBHOOK_SECRET_PREVIOUS || '').trim(),
    repoWebhookSecretPreviousUntil: (env.REPO_WEBHOOK_SECRET_PREVIOUS_UNTIL || '').trim(),
    demoRepo: parseBool(env.DEMO_REPO, false),
    disableLiveStatusFetch: parseBool(env.DISABLE_LIVE_STATUS_FETCH, false),
    // Settings from the deployable architecture's inputs (base64 JSON); applied at startup when they change.
    daConfigRaw: (env.WORKPLANE_DA_CONFIG || '').trim(),
    // Opt-in (DA enable_project_discovery): Workplane can see every project, and suggests the others to Admins.
    projectDiscovery: parseBool(env.PROJECT_DISCOVERY, false),
    // The account-wide IBM Cloud Projects role Workplane creates projects with (DA create_projects), by name; '' without one.
    projectCreateRole: (env.PROJECT_CREATE_ROLE || '').trim(),
    // The Platform Team's defaults and locks for Admin settings (DA fleet_policy, JSON). See src/policy.js.
    fleetPolicyRaw: (env.FLEET_POLICY || '').trim(),
    // Self-destruct timer teardown (DA ephemeral_teardown_mode): off (no timers offered), warn-only or on.
    // Demo mode shows timers (nothing is ever torn down there).
    ephemeralTeardownMode: oneOf(env.EPHEMERAL_TEARDOWN_MODE, ['off', 'warn-only', 'on'], demoMode ? 'on' : 'off'),
    appRole: oneOf(env.APP_ROLE, ['console', 'teardown'], 'console'),
    // Outbound notifications (src/notifications.js). URLs saved in Customize live in the <prefix>-notify Code Engine
    // secret, read and written through the Code Engine API (CE_PROJECT_ID, NOTIFY_SECRET_NAME), so they apply at once.
    ceProjectId: (env.CE_PROJECT_ID || '').trim(),
    notifySecretName: (env.NOTIFY_SECRET_NAME || '').trim(),
    // Optional Event Notifications (DA event_notifications_mode): the instance, Workplane's API source and whether
    // Workplane may manage workplane- destinations and topics there (Manager) or only publish (Publisher).
    enMode: oneOf(env.EVENT_NOTIFICATIONS_MODE, ['off', 'auto', 'existing'], 'off'),
    enInstanceCrn: (env.EVENT_NOTIFICATIONS_INSTANCE_CRN || '').trim(),
    enSourceId: (env.EVENT_NOTIFICATIONS_SOURCE_ID || '').trim(),
    enManageDestinations: parseBool(env.EVENT_NOTIFICATIONS_MANAGE, false),
    taggingApiUrl: (env.IBM_TAGGING_API_URL || 'https://tags.global-search-tagging.cloud.ibm.com').trim().replace(/\/+$/, ''),
    schematicsApiUrl: (env.IBM_SCHEMATICS_API_URL || 'https://schematics.cloud.ibm.com').trim().replace(/\/+$/, '')
  };
  // The llm_api_key input (Code Engine secret). Not enumerable, so logging or serializing the config never shows it.
  Object.defineProperty(cfg, 'llmApiKey', { value: (env.LLM_API_KEY || '').trim(), enumerable: false });
  // Deploy-time notification webhooks (slack_webhook_url, teams_webhook_url; Code Engine secret). Not enumerable either.
  Object.defineProperty(cfg, 'notifyDeploy', { value: { 'slack.url': (env.SLACK_WEBHOOK_URL || '').trim(), 'teams.url': (env.TEAMS_WEBHOOK_URL || '').trim() }, enumerable: false });
  return cfg;
}
