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

  return {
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
    watsonxModelId: (env.WATSONX_MODEL_ID || 'ibm/granite-3-3-8b-instruct').trim(),
    watsonxMonthlyTokenLimit: parseIntOr(env.WATSONX_MONTHLY_TOKEN_LIMIT, 300000),
    appIdOauthServerUrl: (env.APPID_OAUTH_SERVER_URL || '').trim().replace(/\/+$/, ''),
    appIdClientId: (env.APPID_CLIENT_ID || '').trim(),
    appIdClientSecret: (env.APPID_CLIENT_SECRET || '').trim(),
    adminEmail: (env.ADMIN_EMAIL || '').trim().toLowerCase(),
    bootstrapToken: (env.BOOTSTRAP_TOKEN || '').trim(),
    sessionSecret: (env.SESSION_SECRET || '').trim(),
    publicHostedSite: parseBool(env.PUBLIC_HOSTED_SITE, true),
    cbrEnforcementMode: (env.CBR_ENFORCEMENT_MODE || 'report').trim(),
    region: (env.IBM_REGION || 'us-south').trim(),
    projectId: (env.IBM_PROJECT_ID || '').trim(),
    projectEnvironment: (env.IBM_PROJECT_ENVIRONMENT || 'production').trim(),
    localDataDir: path.resolve(env.LOCAL_DATA_DIR || path.join(APP_ROOT, 'data')),
    publicDir: path.join(APP_ROOT, 'public')
  };
}
