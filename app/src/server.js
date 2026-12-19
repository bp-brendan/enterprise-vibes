import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { buildAgentGuideMarkdown, buildBobSkillMarkdown, buildLlmsTxt, buildMcpClientConfig } from './agent-guide.js';
import { createAuthManager, parseStateHints } from './auth.js';
import { CARBON_VERSION, designFields, getCarbonTemplate, listCarbonTemplates, validateCarbon } from './carbon/index.js';
import { loadConfig } from './config.js';
import { httpError, logError, publicErrorInfo } from './errors.js';
import { createIamClient } from './iam.js';
import { IBM_STATUS_URL, OUTAGE_CODE, asOutage, createOutageTracker, serviceFetch, wrapIamClient } from './outage.js';
import { ACCESS_DESCRIPTIONS, ACCESS_MODES, MAX_COLLECTIONS } from './data/rules.js';
import { MAX_DOC_BYTES, MAX_LIMIT, createDataService } from './data/service.js';
import { createDataStore } from './data/store.js';
import { DEPLOY_KEY_PREFIX, MAX_HOOK_BODY_BYTES, createDeployManager, deployErrorBody, parseDeployInfo } from './deploy.js';
import { buildCurlSnippet, buildWorkflowYaml } from './deploy-templates.js';
import { createMcpHandler } from './mcp.js';
import { createOwnerManager } from './owner.js';
import { createPasskeyManager } from './passkeys.js';
import { TOO_MANY_SIGN_INS, createSignInLimiter } from './signInLimits.js';
import { createSamlStatus } from './saml.js';
import { BODY_TIMEOUT_MS, SERVER_OPTIONS, beginRequest, readBody, readHook, requestUrl, settleBody } from './request.js';
import { needsFresh } from './session-policy.js';
import { createShareManager } from './share.js';
import { createSiteAuth, isValidNonceHash, sanitizeReturnPath } from './site-auth.js';
import { DATA_BACKUP_PREFIX, createStorage, isReservedSitePath } from './storage.js';
import { USERS_CACHE_MS, createUserDirectory, createUserManager } from './users.js';
import { createWatsonxClient } from './watsonx.js';
import { createWatsonxProject } from './watsonxProject.js';
import {
  ALLOWED_EXTENSIONS,
  MAX_UPLOAD_BODY_BYTES,
  MAX_ZIP_FILES,
  createZip,
  extractZip,
  getMimeType,
  sanitizeRelativePath
} from './zip.js';

/** `baseSha` in a save: the SHA-256 of the file it starts from, or null when there's none yet. */
const isBaseSha = (v) => v === undefined || v === null || /^[0-9a-f]{64}$/.test(v);
const BASE_SHA_HELP = 'baseSha must be the SHA-256 of the file you started from (hex), or null for a new file';
const MAX_FORM_BODY = 8 * 1024;
// /_data request bodies: one document (64 KB of fields) plus JSON overhead.
const MAX_DATA_BODY = MAX_DOC_BYTES + 8 * 1024;
const DATA_BACKUP_PATH = `${DATA_BACKUP_PREFIX}data.json`;
// Build tools put content-hashed files in these folders (Vite assets/, Next _next/static/, Astro _astro/). Only a name
// with a hash (8+ characters with a digit or capital, before the extension) is treated as immutable, so a hand-edited
// file such as assets/site-styles.css still revalidates on every visit.
const HASHED_ASSET_RE = /^(?:assets|_next\/static|_astro)\/(?:[^/]+\/)*[^/]*[.-](?=[A-Za-z0-9_-]*[0-9A-Z])[A-Za-z0-9_-]{8,}\.[a-z0-9]+$/;

export function isHashedAssetPath(p) {
  return HASHED_ASSET_RE.test(String(p || '')) && !/\.html?$/i.test(String(p || ''));
}

const SANDBOX_DIRECTIVE = 'sandbox allow-scripts allow-forms allow-popups allow-modals';
const CARBON_CACHE_CONTROL = 'public, max-age=604800';

// gzip for text files (studio assets, /_carbon, hosted pages). Never applied to API/JSON responses built
// from request data, so secrets are never compressed next to attacker-chosen input.
const GZIP_MIN_BYTES = 1024;
const GZIP_EXTENSIONS = new Set(['.js', '.mjs', '.css', '.html', '.htm', '.json', '.svg', '.txt', '.md', '.xml']);
const gzipAsync = promisify(zlib.gzip);

/** True when Accept-Encoding allows gzip (explicit "gzip;q=0" wins over "*"). */
function acceptsGzip(req) {
  const header = String(req?.headers?.['accept-encoding'] || '');
  const qualities = new Map();
  for (const part of header.split(',')) {
    const [coding, ...params] = part.trim().split(';');
    const name = coding.trim().toLowerCase();
    if (!name) continue;
    const q = params.map((p) => p.trim().toLowerCase()).find((p) => p.startsWith('q='));
    qualities.set(name, q ? Number(q.slice(2)) : 1);
  }
  const q = qualities.has('gzip') ? qualities.get('gzip') : qualities.get('*');
  return typeof q === 'number' && q > 0;
}

function isGzipCandidate(fileName, body) {
  return body.length >= GZIP_MIN_BYTES && GZIP_EXTENSIONS.has(path.extname(fileName).toLowerCase());
}

/**
 * Writes a file response, gzipped when the file type is text, it is at least 1 KB and the client accepts
 * gzip. Compressible responses always carry Vary: Accept-Encoding. `getGzipped` may return cached bytes.
 */
async function sendFileBody(req, res, status, headers, body, fileName, getGzipped = () => gzipAsync(body)) {
  if (!isGzipCandidate(fileName, body)) {
    res.writeHead(status, headers);
    res.end(body);
    return;
  }
  const varied = { ...headers, Vary: 'Accept-Encoding' };
  if (acceptsGzip(req)) {
    let gz = null;
    try {
      gz = await getGzipped();
    } catch (err) {
      logError(`gzip failed for ${fileName}; sending uncompressed`, err);
    }
    if (gz && gz.length < body.length) {
      res.writeHead(status, { ...varied, 'Content-Encoding': 'gzip', 'Content-Length': gz.length });
      res.end(gz);
      return;
    }
  }
  res.writeHead(status, varied);
  res.end(body);
}

const PREVIEW_PAGE_SCRIPT = '/_ev/preview-page.js';
/** An HTML page with a script put first in its <head>, or where that would start. The bytes around it stay as they are. */
export function withScript(page, tag) {
  const start = page.subarray(0, 65536).toString('latin1'); // one character per byte
  if (/^(?:\xff\xfe|\xfe\xff)/.test(start)) return page; // UTF-16
  const before = /^(?:\xef\xbb\xbf)?(?:\s+|<!--[\s\S]*?-->|<!doctype[^>]*>|<html(?=[\s>])(?:"[^"]*"|'[^']*'|[^"'>])*>)*/i.exec(start)[0].length;
  const head = /^<head(?=[\s>])(?:"[^"]*"|'[^']*'|[^"'>])*>/i.exec(start.slice(before))?.[0].length || 0;
  return Buffer.concat([page.subarray(0, before + head), Buffer.from(tag, 'utf8'), page.subarray(before + head)]);
}

function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(body);
}

function sendRedirect(res, location, extraHeaders = {}, status = 302) {
  res.writeHead(status, {
    Location: location,
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end();
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const PAGE_STYLE = `
  body{margin:0;min-height:100vh;display:grid;place-items:center;background:#161616;color:#f4f4f4;
  font-family:'IBM Plex Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;padding:2rem;box-sizing:border-box}
  *,*::before,*::after{box-sizing:inherit}
  main{width:min(520px,100%);background:#262626;border:1px solid #393939;border-top:3px solid #0f62fe;padding:2rem}
  .brand{display:flex;align-items:center;gap:.5rem;font-size:.75rem;letter-spacing:.08em;text-transform:uppercase;color:#a56eff;font-weight:600;margin-bottom:.75rem}
  .brand svg{width:22px;height:22px;flex-shrink:0}
  .legal{margin:1.5rem 0 0;font-size:.6875rem;color:#c6c6c6}
  h1{font-size:1.5rem;font-weight:500;margin:0 0 .75rem;overflow-wrap:anywhere}
  p{color:#c6c6c6;line-height:1.55;margin:0 0 1.25rem;overflow-wrap:anywhere}
  code{font-family:'IBM Plex Mono',monospace;background:#161616;padding:.1rem .3rem;overflow-wrap:anywhere}
  .btn{display:inline-flex;align-items:center;justify-content:center;min-height:44px;border:0;background:#0f62fe;color:#fff;padding:.8rem 1.2rem;font-size:.9rem;text-decoration:none;cursor:pointer;font-family:inherit;text-align:center}
  .btn:hover{background:#0353e9} .btn:focus-visible{outline:2px solid #fff;outline-offset:2px}
  .actions{display:flex;gap:.75rem;flex-wrap:wrap}
  @media (max-width:480px){body{padding:.75rem;place-items:start center}main{padding:1.25rem 1rem}h1{font-size:1.25rem}
  .btn,form .btn{width:100%}.actions{flex-direction:column}}`;

// The studio's mark (public/icon.svg), inline so it shows under every page's CSP, the site's included. Same look as the
// sign-in page and the App ID page before it: Carbon Gray 100 with the Clubhouse mark.
const BRAND_MARK = '<svg aria-hidden="true" focusable="false" viewBox="0 0 128 128"><rect width="128" height="128" rx="24" fill="#bfe8fe"/><g fill="none" stroke="#151515" stroke-width="3.8" stroke-linecap="round" stroke-linejoin="round"><path d="M36.5 58.5 L17.5 68.5 L36.5 78"/><path d="M89.5 57 L109.5 67.5 L90 77.5"/></g><path fill="#151515" d="M64.5 53.0 C64.50 58.51 73.80 67.50 79.50 67.50 C73.80 67.50 64.50 76.49 64.50 82.00 C64.50 76.49 55.20 67.50 49.50 67.50 C55.20 67.50 64.50 58.51 64.50 53.00 Z"/></svg>';
const INDEPENDENCE = 'An independent product by Quo Vadimus. Not affiliated with or endorsed by IBM. IBM, IBM Cloud, watsonx and Carbon are trademarks of IBM.';

/** Small self-contained HTML page (no script) for browser-facing errors and confirmations. */
function renderPage({ title, heading, messageHtml, actions = [], formHtml = '' }) {
  const actionHtml = actions
    .map((a) =>
      a.newTab
        ? `<a class="btn" href="${escapeHtml(a.href)}" target="_blank" rel="noopener">${escapeHtml(a.label)}</a>`
        : `<a class="btn" href="${escapeHtml(a.href)}">${escapeHtml(a.label)}</a>`
    )
    .join('');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex, nofollow" />
<title>${escapeHtml(title)} — Enterprise Vibes Clubhouse</title>
<style>${PAGE_STYLE}</style>
</head>
<body>
<main>
<div class="brand">${BRAND_MARK}Enterprise Vibes Clubhouse</div>
<h1>${escapeHtml(heading || title)}</h1>
<p>${messageHtml}</p>
${formHtml}
${actionHtml ? `<div class="actions">${actionHtml}</div>` : ''}
<p class="legal">${INDEPENDENCE}</p>
</main>
</body>
</html>
`;
}

// Launch links that were genuine but no longer work: someone already signed in just goes in.
const BOOTSTRAP_SPENT = new Set(['used', 'expired']);

function sendPage(res, status, page, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex, nofollow',
    ...extraHeaders
  });
  res.end(renderPage(page));
}

function isJsonContentType(req) {
  return /^application\/json\s*(;|$)/i.test(String(req.headers['content-type'] || '').trim());
}

async function readJsonBody(req, maxBytes = MAX_UPLOAD_BODY_BYTES) {
  if (!isJsonContentType(req)) {
    throw httpError(415, 'Content-Type must be application/json');
  }
  const buf = await readBody(req, maxBytes);
  if (buf.length === 0) return {};
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch {
    throw httpError(400, 'Invalid JSON request body');
  }
}

async function readFormBody(req) {
  const buf = await readBody(req, MAX_FORM_BODY);
  return new URLSearchParams(buf.toString('utf8'));
}

function isHttpsRequest(req, config) {
  if (config.publicBaseUrl.startsWith('https://') || config.passkeyOrigin?.startsWith('https://')) return true;
  const xfProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return xfProto === 'https';
}

function studioCsp(config) {
  const frameSrc = ["'self'", 'blob:', config.siteOrigin].filter(Boolean).join(' ');
  return `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; frame-src ${frameSrc}; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self';`;
}

// The page that handles passkeys and their links: nothing inline, nothing from elsewhere, never in a frame.
const PASSKEY_PAGE_CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none';";
const MAX_PASSKEY_BODY = 32 * 1024;

function siteCsp(config, { sandbox }) {
  let frameAncestors = "'self'";
  if (config.appRole === 'site') {
    // Only the studio may frame hosted pages (preview + Revibe). If its origin is unknown (CE_SUBDOMAIN /
    // CE_DOMAIN missing), deny cross-origin framing; any origin is allowed only for local development.
    if (config.studioOrigin) frameAncestors = `'self' ${config.studioOrigin}`;
    else if (config.storageMode === 'local') frameAncestors = '*';
  }
  // strict (SITE_CSP_MODE=strict): scripts only from the site's own origin, which also serves Carbon at
  // /_carbon/<version>/ and Vibes Data at _data/client.js. No inline scripts, no third-party script hosts.
  const base = config.siteCspMode === 'strict'
    ? `default-src 'self' data: blob:; script-src 'self'; style-src 'self' 'unsafe-inline' https:; img-src 'self' data: blob: https:; font-src 'self' data: https:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors ${frameAncestors};`
    : `default-src 'self' https: data: blob:; script-src 'self' 'unsafe-inline' https:; style-src 'self' 'unsafe-inline' https:; img-src 'self' data: blob: https:; frame-ancestors ${frameAncestors};`;
  return sandbox ? `${base} ${SANDBOX_DIRECTIVE};` : base;
}

function applySecurityHeaders(res, config, routeKind = 'studio', { sandbox = false } = {}) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  // The studio may use the microphone for dictation into the AI box; hosted sites never get it.
  res.setHeader(
    'Permissions-Policy',
    routeKind === 'studio' ? 'camera=(), microphone=(self), geolocation=()' : 'camera=(), microphone=(), geolocation=()'
  );

  if (routeKind === 'site') {
    // Hosted user sites never share an origin (or, in the single-origin fallback, never share a
    // non-opaque origin) with studio APIs or cookies.
    res.setHeader('Content-Security-Policy', siteCsp(config, { sandbox }));
  } else if (routeKind === 'plain') {
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none';");
  } else {
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', studioCsp(config));
  }
}

/** The most a changing request may send, or null for a route that reads its own body because it checks no session. */
function bodyLimit(pathname, config) {
  if (pathname === '/api/hooks/github') return null;
  if (config.appRole === 'site') return MAX_DATA_BODY;
  return pathname.startsWith('/api/') ? MAX_UPLOAD_BODY_BYTES : MAX_FORM_BODY;
}

function webOrigin(address) {
  try {
    const { protocol, origin } = new URL(address);
    return ['http:', 'https:'].includes(protocol) ? origin : '';
  } catch {
    return '';
  }
}

/** Owner-visible security events (agent keys) go to the app log as structured lines (IBM Cloud Logs keeps them). */
function logAudit(action, detail) {
  try {
    console.log(JSON.stringify({ level: 'info', msg: 'audit', action, detail, at: new Date().toISOString() }));
  } catch {
    // never throw from logging
  }
}

export function createApp(overrides = {}, deps = {}) {
  const config = { ...loadConfig(), ...overrides };
  if (overrides.shareMode === undefined && overrides.publicHostedSite !== undefined) {
    config.shareMode = overrides.publicHostedSite ? 'public' : 'private';
  }
  if (!['public', 'link', 'private', 'users'].includes(config.shareMode)) config.shareMode = 'link';
  if (!['none', 'invite'].includes(config.colleagueAccess)) config.colleagueAccess = 'none';
  const passkeyMode = config.signinMethod === 'passkey';
  // The address passkeys belong to: configured, or what Code Engine says this app's own is. Never a request header there
  // (passkeys.js): with neither, or only an unreadable PUBLIC_BASE_URL, nobody can sign in.
  config.passkeyOrigin = '';
  if (passkeyMode && config.appRole !== 'site') {
    config.passkeyOrigin = [config.publicBaseUrl, config.selfOrigin].map(webOrigin).find(Boolean) || '';
    if (config.publicBaseUrl && !webOrigin(config.publicBaseUrl)) {
      logError(`PUBLIC_BASE_URL is not a web address; ${config.passkeyOrigin ? "using this app's own address instead" : 'nobody can sign in until it is fixed'}`, new Error('config'));
    }
  }
  config.dataEnabled = config.dataEnabled === true;
  config.publicHostedSite = config.shareMode === 'public';
  config.appRole = config.appRole === 'site' ? 'site' : 'studio';
  config.siteOrigin = String(config.siteOrigin || '').replace(/\/+$/, '');
  config.studioOrigin = String(config.studioOrigin || '').replace(/\/+$/, '');

  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  // IBM Cloud outages: IAM and Object Storage calls get a timeout and one retry for reads, and failures say plainly
  // that IBM Cloud is down (src/outage.js). Scale-to-zero wake errors are separate (the studio page retries those).
  const outageTracker = createOutageTracker();
  const viaOutage = (key) => serviceFetch(fetchImpl, key, { tracker: outageTracker, ...(deps.outageRetryDelayMs !== undefined ? { retryDelayMs: deps.outageRetryDelayMs } : {}) });
  const iamClient = wrapIamClient(
    deps.iamClient || createIamClient(config, { fetchImpl: viaOutage('iam'), productLabel: 'The studio', ...(deps.iamRetryWindowMs !== undefined ? { retryWindowMs: deps.iamRetryWindowMs } : {}) }),
    outageTracker,
    'the studio'
  );
  const storage = deps.storage || createStorage(config, { iamClient, fetchImpl: viaOutage('cos') });
  const watsonxProject = deps.watsonxProject || createWatsonxProject(config, { iamClient, fetchImpl, load: () => storage.getWatsonxProject(), save: (v) => storage.saveWatsonxProject(v) });
  const watsonx = deps.watsonx || createWatsonxClient(config, { iamClient, storage, fetchImpl, project: watsonxProject });
  const userDirectory = deps.userDirectory || createUserDirectory(config, { storage });
  // Company SSO (SAML) discovery: only the studio handles App ID callbacks, so only it reads App ID's SAML settings.
  const samlStatus = deps.samlStatus || (config.appRole === 'studio' ? createSamlStatus(config, { iamClient, fetchImpl, cacheMs: config.samlStatusCacheMs }) : null);
  const passkeys = passkeyMode
    ? createPasskeyManager(config, {
      storage,
      now: deps.now,
      getOwnerEmail: () => auth.getOwnerEmail(),
      checkLaunchLink: (token) => auth.checkBootstrapToken(token),
      audit: logAudit,
      guard: () => auth.guard,
      onChange: () => auth.guard.forget()
    })
    : null;
  const auth = deps.auth || createAuthManager(config, { storage, fetchImpl, userDirectory, samlStatus, passkeys, ...(passkeyMode ? { now: deps.now } : {}) });
  // Launch links, invite links and passkey sign-in, per caller and overall (src/signInLimits.js).
  const signInLimiter = deps.signInLimiter || createSignInLimiter({ now: deps.now });
  const share = deps.share || createShareManager(config, { storage });
  const owner = deps.owner || createOwnerManager(config, { storage, auth, iamClient, fetchImpl });
  // Site-user tickets and cookies are signed with SHARE_SECRET: the only secret the site app holds.
  const siteAuth = deps.siteAuth || createSiteAuth(config);
  const users = deps.users || createUserManager(config, { storage, directory: userDirectory, auth, iamClient, passkeys, fetchImpl });
  const dataStore = config.dataEnabled ? (deps.dataStore || createDataStore(config, { iamClient, fetchImpl })) : null;
  const data = deps.data || createDataService(config, { storage, store: dataStore });
  const deploy = deps.deploy || createDeployManager(config, { storage, fetchImpl, now: deps.now });
  // Site sign-in routes (/_auth/*) exist when someone other than anonymous visitors can use hosted tools.
  const siteAuthEnabled = config.shareMode === 'users' || config.colleagueAccess === 'invite' || config.dataEnabled;
  if (config.dataEnabled && !dataStore) {
    logError('DATA_ENABLED is set but CLOUDANT_URL / CLOUDANT_DB are missing; Vibes Data is off', new Error('config'));
  }
  const publicBaseOrigin = (() => {
    try {
      return config.publicBaseUrl ? new URL(config.publicBaseUrl).origin : '';
    } catch {
      return '';
    }
  })();

  if (config.storageMode === 'cos') {
    if (config.appRole === 'studio' && !config.sessionSecret) {
      logError('SESSION_SECRET is not set; sign-in sessions will not survive restarts', new Error('config'));
    }
    if (!config.shareSecret) {
      logError(
        config.sessionSecret
          ? 'SHARE_SECRET is not set; share links fall back to SESSION_SECRET'
          : 'SHARE_SECRET is not set; share links will not survive restarts',
        new Error('config')
      );
    }
  }

  function siteBase(req) {
    return config.siteOrigin || auth.getBaseUrl(req);
  }

  /**
   * The 2-hour preview link. The owner's acts for the owner (the preview pane can save data); an agent token gets one
   * that opens the pages but only reads saved data, which is what agents may do through data_query.
   */
  function previewUrl(req, session) {
    const agent = session.method === 'agent-token';
    const stamp = agent || session.method === 'local-dev' ? null : auth.guard.stamp(session);
    return `${siteBase(req)}/s/${share.createPreviewToken({ agent, stamp })}/`;
  }

  /** The token in a /s/<token>/ address, or null. The owner's preview counts only while the session it came from may. */
  async function resolveSiteLink(token, { fresh = false } = {}) {
    const resolved = await share.resolveToken(token, { kinds: ['link', 'preview'] });
    const p = resolved?.payload;
    if (p?.k !== 'preview' || p.a === true) return resolved;
    return (p.e === undefined ? !passkeyMode : await auth.guard.stampHolds(p, { fresh })) ? resolved : null;
  }

  function publicSiteUrl(req) {
    return config.shareMode === 'public' ? `${siteBase(req)}/` : null;
  }

  /** share_mode "users": the bare site address, open to signed-in colleagues (and the owner). */
  function teamSiteUrl(req) {
    return config.shareMode === 'users' && config.siteOrigin ? `${config.siteOrigin}/` : null;
  }

  function bases(req) {
    return { siteBase: siteBase(req), studioBase: auth.getBaseUrl(req) };
  }

  /**
   * Same-origin check for browser requests: Origin (when present) must match this studio;
   * otherwise Sec-Fetch-Site (when present) must be same-origin/none. Non-browser clients
   * that send neither header are allowed (they cannot carry a victim's cookies cross-site).
   */
  function isSameOriginRequest(req) {
    const origin = req.headers.origin;
    const sfs = String(req.headers['sec-fetch-site'] || '').toLowerCase();
    if (origin !== undefined) {
      // Browsers send `Origin: null` for same-origin POSTs from pages with Referrer-Policy: no-referrer (the launch
      // page, shared and preview pages). Accept it only when the browser itself says the request is same-origin;
      // opaque (sandboxed) and cross-site origins get `Sec-Fetch-Site: cross-site`, and old browsers fail closed.
      if (origin === 'null') return sfs === 'same-origin';
      if (!origin) return false;
      let parsed;
      try {
        parsed = new URL(origin);
      } catch {
        return false;
      }
      if (publicBaseOrigin && parsed.origin === publicBaseOrigin) return true;
      if (config.appRole === 'site' && config.siteOrigin && parsed.origin === config.siteOrigin) return true;
      const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
      return Boolean(host) && parsed.host.toLowerCase() === host;
    }
    if (sfs && sfs !== 'same-origin' && sfs !== 'none') return false;
    return true;
  }

  async function buildPosture(_req, session) {
    const trustedProfileReady = await iamClient.isTrustedProfileReady();
    const bootstrapConsumed = await auth.isBootstrapConsumed();
    const usage = await storage.getTokenUsage();
    const agentTokensActiveCount = await auth.countActiveAgentTokens();
    const passkeyStatus = passkeyMode ? await passkeys.status(_req) : null;
    return {
      product: 'Enterprise Vibes Clubhouse',
      region: config.region,
      managementPlane: {
        provider: 'IBM Cloud Projects',
        projectId: config.projectId || null,
        environment: config.projectEnvironment,
        consoleUrl: config.projectId
          ? `https://cloud.ibm.com/projects/${config.projectId}`
          : 'https://cloud.ibm.com/projects'
      },
      user: {
        email: session.email,
        authMethod: session.method
      },
      security: {
        appIdOidcEnabled: auth.isAppIdConfigured,
        singleUserLocked: passkeyMode ? passkeyStatus.count > 0 : Boolean(await auth.getOwnerEmail()),
        ...(passkeyMode ? { signinMethod: 'passkey', ownerPasskeys: passkeyStatus.count, passkeyHostname: passkeyStatus.hostname, userVerification: 'required' } : {}),
        bootstrapOneTimeUsed: bootstrapConsumed,
        trustedProfileId: config.trustedProfileId || null,
        trustedProfileTokenMounted: trustedProfileReady,
        iamAuthMethod: iamClient.getAuthMethod(),
        cbrEnforcementMode: config.cbrEnforcementMode,
        shareMode: config.shareMode,
        siteOrigin: config.siteOrigin || null,
        siteIsolation: config.siteOrigin ? 'separate-origin' : 'sandboxed-same-origin',
        publicHostedSite: config.shareMode === 'public',
        sandboxedPreview: true,
        nonRootContainerUid: 1000,
        agentTokensActiveCount,
        deployKeysActiveCount: await deploy.countActiveKeys(),
        mcpEndpointEnabled: true,
        colleagueAccess: config.colleagueAccess,
        teamSiteUrl: config.shareMode === 'users' && config.siteOrigin ? `${config.siteOrigin}/` : null
      },
      colleagues: {
        access: config.colleagueAccess,
        inviteEnabled: users.enabled,
        removalTakesEffectSeconds: Math.round(USERS_CACHE_MS / 1000)
      },
      data: {
        enabled: data.enabled,
        backend: dataStore ? dataStore.kind : null,
        database: data.enabled && dataStore?.kind === 'cloudant' ? config.cloudantDb : null,
        endpoint: data.enabled ? `${config.siteOrigin || auth.getBaseUrl(_req)}/_data/` : null
      },
      storage: {
        mode: storage.mode,
        cosBucket: config.cosBucket || null
      },
      // Design-system mode (DESIGN_SYSTEM / DESIGN_ENFORCEMENT, set in IBM Cloud Projects).
      designSystem: config.designSystem === 'carbon' ? 'carbon' : 'none',
      designEnforcement: config.designSystem === 'carbon' ? config.designEnforcement : 'off',
      carbon: config.designSystem === 'carbon' ? { version: CARBON_VERSION, assetBase: `/_carbon/${CARBON_VERSION}` } : null,
      // Hosted-site Content-Security-Policy (SITE_CSP_MODE): relaxed or strict.
      siteCspMode: config.siteCspMode === 'strict' ? 'strict' : 'relaxed',
      watsonx: {
        enabled: config.watsonxEnabled,
        mockMode: config.watsonxMock || !watsonxProject.configured,
        projectId: config.watsonxProjectId || null,
        projectName: config.watsonxProjectName || null,
        defaultModelId: config.watsonxModelId,
        supportedModels: watsonx.supportedModels,
        monthlyTokenLimit: config.watsonxMonthlyTokenLimit,
        usage
      }
    };
  }

  const mcpHandler = createMcpHandler({
    config,
    storage,
    buildPosture,
    getBaseUrl: auth.getBaseUrl,
    getSiteUrl: previewUrl,
    data,
    getSiteBase: siteBase
  });

  async function serveStaticPublic(req, res, fileName, contentType, extraHeaders = {}) {
    const full = path.join(config.publicDir, fileName);
    let content;
    try {
      content = await fs.readFile(full);
    } catch (err) {
      if (err.code === 'ENOENT') throw httpError(404, 'Not found');
      throw err;
    }
    await sendFileBody(req, res, 200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-cache',
      ...extraHeaders
    }, content, fileName);
  }

  // /_carbon files are versioned and immutable, so each file is gzipped once per process.
  const carbonGzipCache = new Map();
  function cachedCarbonGzip(full, content) {
    return () => {
      let pending = carbonGzipCache.get(full);
      if (!pending) {
        pending = gzipAsync(content, { level: zlib.constants.Z_BEST_COMPRESSION });
        pending.catch(() => carbonGzipCache.delete(full));
        carbonGzipCache.set(full, pending);
      }
      return pending;
    };
  }

  async function serveCarbonAsset(req, res, rawRel) {
    let rel;
    try {
      rel = sanitizeRelativePath(decodeURIComponent(rawRel));
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const base = path.join(config.publicDir, '_carbon');
    const full = path.resolve(base, rel);
    if (!full.startsWith(base + path.sep)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    let content;
    try {
      content = await fs.readFile(full);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    await sendFileBody(req, res, 200, {
      'Content-Type': getMimeType(rel),
      'Cache-Control': CARBON_CACHE_CONTROL,
      'Access-Control-Allow-Origin': '*',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'X-Content-Type-Options': 'nosniff'
    }, content, rel, cachedCarbonGzip(full, content));
  }

  /** Clean-URL candidates: "" -> index.html, "about" -> about.html, about/index.html. */
  function sitePathCandidates(rel) {
    if (!rel || rel.endsWith('/')) return [`${rel}index.html`];
    const last = rel.split('/').pop();
    const ext = path.posix.extname(last).toLowerCase();
    if (!ext) return [`${rel}.html`, `${rel}/index.html`];
    if (ALLOWED_EXTENSIONS.has(ext)) return [rel];
    return [`${rel}.html`];
  }

  /**
   * Serves a hosted-site file. `rawRel` is still percent-encoded.
   * opts.sandbox  -> add CSP sandbox (single-origin fallback)
   * opts.shared   -> share/preview response headers (noindex, no-referrer, private cache)
   * opts.tellStudio -> in the owner's preview frame: the script that tells the studio which page this is
   */
  async function serveSiteFile(req, res, rawRel, { sandbox = false, shared = false, tellStudio = null } = {}) {
    let rel;
    try {
      rel = decodeURIComponent(rawRel);
    } catch {
      applySecurityHeaders(res, config, 'plain');
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Invalid path');
      return;
    }

    let data = null;
    let servedPath = null;
    let anyValid = false;
    for (const candidate of sitePathCandidates(rel)) {
      let safe;
      try {
        safe = sanitizeRelativePath(candidate);
      } catch {
        continue;
      }
      anyValid = true;
      data = await storage.getLiveFile(safe);
      if (data) {
        servedPath = safe;
        break;
      }
    }

    const robotsHeaders = shared || config.shareMode !== 'public'
      ? { 'X-Robots-Tag': 'noindex, nofollow' }
      : {};

    if (!data) {
      applySecurityHeaders(res, config, 'plain');
      // The read-only site app never seeds the workspace (the studio does on boot). Until it has, say so
      // instead of a bare "file not found".
      if (anyValid && storage.readOnly && storage.hasPublishedSite && !(await storage.hasPublishedSite())) {
        sendPage(res, 404, {
          title: 'Not published yet',
          messageHtml: "This site hasn't been published yet. If it's yours, open your studio once and it will appear here."
        }, robotsHeaders);
        return;
      }
      res.writeHead(anyValid ? 404 : 400, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...robotsHeaders });
      res.end(anyValid ? 'File not found in hosted workspace' : 'Invalid path');
      return;
    }

    applySecurityHeaders(res, config, 'site', { sandbox });
    if (shared) res.setHeader('Referrer-Policy', 'no-referrer');
    await sendFileBody(req, res, 200, {
      'Content-Type': getMimeType(servedPath),
      'Cache-Control': isHashedAssetPath(servedPath)
        ? `${shared ? 'private' : 'public'}, max-age=31536000, immutable`
        : shared ? 'private, no-cache' : 'no-cache',
      ...robotsHeaders
    }, tellStudio && /\.html?$/i.test(servedPath) ? withScript(data, `<script src="${tellStudio}" data-page="${escapeHtml(servedPath)}"></script>`) : data, servedPath);
  }

  function sendLinkInvalid(res) {
    applySecurityHeaders(res, config, 'plain');
    sendPage(
      res,
      404,
      {
        title: 'Link not available',
        messageHtml: 'This link is invalid, has expired, or was revoked by the site owner. Ask them for a new link.'
      },
      { 'Referrer-Policy': 'no-referrer' }
    );
  }

  async function handleShareRoute(req, res, url, { sandbox }) {
    const m = url.pathname.match(/^\/s\/([^/]+)(\/.*)?$/);
    if (!m) {
      sendLinkInvalid(res);
      return;
    }
    const token = m[1];
    if (m[2] === undefined) {
      return sendRedirect(res, `/s/${token}/${url.search}`, { 'Referrer-Policy': 'no-referrer' });
    }
    const resolved = await resolveSiteLink(token);
    if (!resolved) {
      sendLinkInvalid(res);
      return;
    }
    // The owner's preview (not an agent's, and not a share link) can say which page it shows, inside a frame only.
    const ownersPreview = resolved.payload.k === 'preview' && resolved.payload.a !== true;
    if (ownersPreview && m[2] === PREVIEW_PAGE_SCRIPT) {
      applySecurityHeaders(res, config, 'site', { sandbox });
      return serveStaticPublic(req, res, 'preview-page.js', 'application/javascript; charset=utf-8', { 'X-Robots-Tag': 'noindex, nofollow' });
    }
    const framed = String(req.headers['sec-fetch-dest'] || '').toLowerCase() === 'iframe';
    return serveSiteFile(req, res, m[2].slice(1), { sandbox, shared: true, tellStudio: ownersPreview && framed ? `/s/${token}${PREVIEW_PAGE_SCRIPT}` : null });
  }

  // ---------------- APP_ROLE=site: signed-in people (share_mode "users", Vibes Data) ----------------

  /**
   * Tells anonymous visitors apart, for the limits on saved data only. IBM doesn't document which hop of X-Forwarded-For
   * can be trusted, so it's all of it: a caller can add to the header but not take out what the platform put in, so
   * nobody can use up someone else's limit. They can get around their own, so it's no protection, just good manners.
   */
  function visitorKey(req) {
    return crypto.createHash('sha256').update(`${req.headers['x-forwarded-for'] || ''}|${req.socket?.remoteAddress || ''}`).digest('base64url');
  }

  /**
   * A ticket or site cookie counts only while what it was made for does: the studio session's epoch (owner) or, with
   * passkeys, the person's signInId on the invite list (colleague). One that doesn't say is from before that was added.
   */
  async function stillSignedIn({ email, role, bound }, { fresh = false } = {}) {
    if (!bound) return !passkeyMode;
    if (role === 'owner') return auth.guard.stampHolds(bound, { fresh });
    return Boolean(bound.u) && (await userDirectory.lookup(email, { fresh }))?.signInId === bound.u;
  }

  /**
   * The person behind a site request, from the site's own ev_site_user cookie (never the studio's).
   * Re-checked on every request: an owner cookie must still name the owner of record, and a colleague must
   * still be on the invite list (cached for at most USERS_CACHE_MS, fail-closed when unreadable). `fresh`: both are
   * read now, for a request that changes something.
   */
  async function siteCookiePrincipal(req, { fresh = false } = {}) {
    if (!siteAuthEnabled) return null;
    const s = siteAuth.readSession(req);
    if (!s || !(await stillSignedIn(s, { fresh }))) return null;
    if (s.role === 'owner') {
      const ownerEmail = await auth.getOwnerEmail();
      if (ownerEmail && s.email !== ownerEmail) return null;
      return { kind: 'owner', email: s.email, via: 'site-cookie' };
    }
    if (s.role === 'user') {
      if (config.shareMode === 'private') return null;
      if (!(await userDirectory.isAllowed(s.email, { fresh: fresh && !s.bound }))) return null; // else just read, above
      return { kind: 'user', email: s.email, via: 'site-cookie' };
    }
    return null;
  }

  /**
   * Who may use hosted pages and /_data. shareToken is the /s/<token>/ prefix, when present.
   * Returns a principal, null (nobody: sign in), or 'invalid-link'.
   */
  async function resolveSitePrincipal(req, shareToken) {
    const fresh = needsFresh(req.method, requestUrl(req).pathname);
    const fromCookie = await siteCookiePrincipal(req, { fresh });
    if (shareToken) {
      const resolved = await resolveSiteLink(shareToken, { fresh });
      if (!resolved) return 'invalid-link';
      // The owner's 2-hour preview link (studio preview pane) acts for the owner.
      // An agent's preview link reads what the owner can, as data_query does, and writes nothing; a person who is
      // signed in on this site keeps their own access when they open it.
      if (resolved.payload.k === 'preview' && resolved.payload.a === true) {
        return fromCookie || { kind: 'owner', email: (await auth.getOwnerEmail()) || 'owner', via: 'agent-preview', agent: true };
      }
      if (resolved.payload.k === 'preview') return { kind: 'owner', email: (await auth.getOwnerEmail()) || 'owner', via: 'preview' };
      return fromCookie || { kind: 'anon', key: `link:${resolved.payload.id}` };
    }
    if (fromCookie) return fromCookie;
    if (config.shareMode === 'public') return { kind: 'anon', key: `visitor:${visitorKey(req)}` };
    return null;
  }

  /** True when the browser is loading a page (not a stylesheet, image or fetch), so an HTML answer makes sense. */
  function wantsPage(req) {
    const dest = String(req.headers['sec-fetch-dest'] || '').toLowerCase();
    if (dest) return dest === 'document' || dest === 'iframe' || dest === 'frame';
    return /\btext\/html\b/i.test(String(req.headers.accept || ''));
  }

  /** The friendly page for an IBM Cloud outage (503), worded for the studio's owner or for a site visitor. */
  function sendOutagePage(req, res, outage, pathname) {
    const isSite = config.appRole === 'site';
    // /auth/* steps can't simply be reloaded, so they start again from the sign-in they belong to.
    const hints = pathname === '/auth/callback' ? parseStateHints(requestUrl(req).searchParams.get('state')) : null;
    const retryHref = pathname.startsWith('/_auth/') ? '/' : pathname.startsWith('/auth/') ? signInAgainHref(hints) : sanitizeReturnPath(pathname);
    const message = isSite
      ? "IBM Cloud isn't responding right now, so this page can't be shown. Nothing is wrong on your side; try again in a few minutes."
      : outage.message;
    applySecurityHeaders(res, config, isSite ? 'site' : 'studio');
    sendPage(res, 503, {
      title: isSite ? "This site can't be reached right now" : "IBM Cloud isn't responding",
      messageHtml: escapeHtml(message),
      actions: [{ href: retryHref, label: 'Try again' }, { href: IBM_STATUS_URL, label: 'IBM Cloud status', newTab: true }]
    }, { 'Referrer-Policy': 'no-referrer' });
  }

  /** Where "Sign in again" goes: back to the tool the sign-in was for (from the state's hints), else the studio. */
  function signInAgainHref(hints) {
    if (hints?.site && siteAuthEnabled && config.siteOrigin) return `${config.siteOrigin}${signInPath(hints.site.ret)}`;
    return '/auth/login';
  }

  function signInPath(returnPath) {
    return `/_auth/login?return=${encodeURIComponent(sanitizeReturnPath(returnPath))}`;
  }

  function sendOpenInNewTab(res, url) {
    applySecurityHeaders(res, config, 'site');
    sendPage(res, 401, {
      title: 'Sign in to continue',
      messageHtml: 'These tools need you to sign in, which works only in a full browser tab (not inside a frame).',
      actions: [{ href: url, label: 'Open in a new tab', newTab: true }]
    }, { 'X-Robots-Tag': 'noindex, nofollow', Vary: 'Cookie' });
  }

  async function handleSiteAuthRoute(req, res, url, method) {
    const isHttps = isHttpsRequest(req, config);
    const noStore = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' };
    applySecurityHeaders(res, config, 'plain');
    if (url.pathname === '/_auth/login' && (method === 'GET' || method === 'HEAD')) {
      const ret = sanitizeReturnPath(url.searchParams.get('return') || '/');
      if (String(req.headers['sec-fetch-dest'] || '').toLowerCase() === 'iframe') {
        return sendOpenInNewTab(res, signInPath(ret));
      }
      if (!config.studioOrigin) {
        return sendPage(res, 503, {
          title: 'Sign-in not available',
          messageHtml: "This site can't find its studio to sign you in. The owner should redeploy it from IBM Cloud Projects."
        }, noStore);
      }
      // The automatic retry after an expired sign-in: someone who is signed in already (a reloaded sign-in page) goes
      // straight back to the tool.
      const retry = url.searchParams.get('retry') === '1';
      if (retry && (await siteCookiePrincipal(req))) return sendRedirect(res, ret, noStore);
      const { nonce, hash } = siteAuth.newLoginNonce();
      const target = `${config.studioOrigin}/auth/login?for=site&h=${hash}&return=${encodeURIComponent(ret)}${retry ? '&retry=1' : ''}`;
      return sendRedirect(res, target, { ...noStore, 'Set-Cookie': siteAuth.buildLoginCookie(nonce, isHttps) });
    }
    if (url.pathname === '/_auth/ticket' && method === 'GET') {
      const clearLogin = siteAuth.buildClearLoginCookie(isHttps);
      const rawTicket = url.searchParams.get('t') || '';
      const redeemed = siteAuth.redeemTicket(rawTicket, siteAuth.readLoginNonce(req));
      let allowed = false;
      if (redeemed?.role === 'owner') {
        const ownerEmail = await auth.getOwnerEmail();
        allowed = !ownerEmail || redeemed.email === ownerEmail;
      } else if (redeemed?.role === 'user') {
        allowed = config.shareMode !== 'private' && (await userDirectory.isAllowed(redeemed.email, { fresh: true }));
      }
      if (allowed) allowed = await stillSignedIn(redeemed, { fresh: true });
      if (!redeemed || !allowed) {
        const ret = siteAuth.ticketReturnPath(rawTicket);
        // A reloaded ticket page: already signed in, so go to the tool.
        if (!redeemed && (await siteCookiePrincipal(req))) return sendRedirect(res, ret, { ...noStore, 'Set-Cookie': clearLogin }, 303);
        return sendPage(res, 400, {
          title: 'Sign-in link expired',
          messageHtml: 'This sign-in link has expired or was already used. Please sign in again.',
          actions: [{ href: signInPath(ret), label: 'Sign in again' }]
        }, { ...noStore, 'Set-Cookie': clearLogin });
      }
      const cookie = siteAuth.buildSessionCookie({ email: redeemed.email, role: redeemed.role, bound: redeemed.bound }, isHttps);
      return sendRedirect(res, redeemed.ret, { ...noStore, 'Set-Cookie': [cookie, clearLogin] }, 303);
    }
    if (url.pathname === '/_auth/logout' && method === 'POST') {
      if (!isSameOriginRequest(req)) return sendJson(res, 403, { error: 'Cross-origin request blocked' });
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': siteAuth.buildClearSessionCookie(isHttps) });
    }
    return sendJson(res, 404, { error: 'Not found' });
  }

  async function handleDataRoute(req, res, url, method, shareToken, sub) {
    const isRead = method === 'GET' || method === 'HEAD';
    if (sub === '/client.js' && isRead) {
      applySecurityHeaders(res, config, 'site');
      return serveStaticPublic(req, res, 'vibes-data-client.js', 'application/javascript; charset=utf-8');
    }
    applySecurityHeaders(res, config, 'plain');
    const headers = { 'Cache-Control': 'no-store', Vary: 'Cookie', 'X-Robots-Tag': 'noindex, nofollow' };
    try {
      // CSRF / cross-origin reads: only pages on this site may call the data API.
      if (!isSameOriginRequest(req)) return sendJson(res, 403, { error: 'Cross-origin request blocked' }, headers);
      const mutating = !isRead;
      if (mutating && method !== 'DELETE' && !isJsonContentType(req)) {
        return sendJson(res, 415, { error: 'Content-Type must be application/json' }, headers);
      }
      const principal = await resolveSitePrincipal(req, shareToken);
      if (principal === 'invalid-link') return sendJson(res, 404, { error: 'This link is invalid, has expired, or was revoked.' }, headers);

      if (sub === '/me' && isRead) {
        return sendJson(res, 200, {
          signedIn: Boolean(principal && principal.kind !== 'anon'),
          email: principal && principal.kind !== 'anon' ? principal.email : null,
          role: principal ? principal.kind : null,
          ...(principal?.agent ? { readOnly: true } : {}),
          signInUrl: siteAuthEnabled ? '/_auth/login' : null
        }, headers);
      }
      if (!principal) {
        return sendJson(res, 401, { error: 'Sign in to use this tool.', signInUrl: siteAuthEnabled ? '/_auth/login' : null }, headers);
      }
      if (principal.agent && mutating && !(method === 'POST' && /^\/[^/]+\/_query\/?$/.test(sub))) {
        return sendJson(res, 403, { error: "An agent's preview link can read saved data but not change it. Open the tool from the studio to add or edit items." }, headers);
      }
      const m = sub.match(/^\/([^/]+)(?:\/([^/]+))?\/?$/);
      if (!m) return sendJson(res, 404, { error: 'Not found' }, headers);
      const collection = m[1];
      const second = m[2];
      if (!second) {
        if (isRead) {
          const q = Object.fromEntries(['sort', 'order', 'limit', 'bookmark'].map((k) => [k, url.searchParams.get(k) ?? undefined]));
          return sendJson(res, 200, await data.list(principal, collection, q), headers);
        }
        if (method === 'POST') {
          const body = await readJsonBody(req, MAX_DATA_BODY);
          return sendJson(res, 201, await data.create(principal, collection, body), headers);
        }
        return sendJson(res, 405, { error: 'Method not allowed' }, { ...headers, Allow: 'GET, POST' });
      }
      if (second === '_query') {
        if (method !== 'POST') return sendJson(res, 405, { error: 'Use POST' }, { ...headers, Allow: 'POST' });
        const body = await readJsonBody(req, 16 * 1024);
        return sendJson(res, 200, await data.list(principal, collection, body), headers);
      }
      if (isRead) return sendJson(res, 200, await data.get(principal, collection, second), headers);
      if (method === 'PATCH' || method === 'PUT') {
        const body = await readJsonBody(req, MAX_DATA_BODY);
        return sendJson(res, 200, await data.update(principal, collection, second, body), headers);
      }
      if (method === 'DELETE') return sendJson(res, 200, await data.remove(principal, collection, second), headers);
      return sendJson(res, 405, { error: 'Method not allowed' }, { ...headers, Allow: 'GET, PATCH, DELETE' });
    } catch (err) {
      const info = asOutage(err)
        ? { status: 503, message: "IBM Cloud isn't responding right now, so saved data can't be reached. Try again in a few minutes." }
        : publicErrorInfo(err);
      if (info.status >= 500) logError(`Data request failed: ${method} ${url.pathname}`, err);
      const extra = err?.retryAfterSec ? { 'Retry-After': String(err.retryAfterSec) } : {};
      return sendJson(res, info.status, { error: info.message }, { ...headers, ...extra });
    }
  }

  // ---------------- APP_ROLE=site ----------------
  async function handleSiteRole(req, res, url, method) {
    const pathname = url.pathname;
    const isRead = method === 'GET' || method === 'HEAD';
    if (pathname === '/healthz' && isRead) {
      return sendJson(res, 200, { status: 'ok', service: 'enterprise-vibes-site' });
    }
    if (siteAuthEnabled && pathname.startsWith('/_auth/')) {
      return handleSiteAuthRoute(req, res, url, method);
    }
    if (data.enabled) {
      const dm = pathname.match(/^(?:\/s\/([^/]+))?\/_data(\/.*)?$/);
      if (dm) return handleDataRoute(req, res, url, method, dm[1] || null, dm[2] || '/');
    }
    if (!isRead) {
      res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method not allowed');
      return;
    }
    if (pathname.startsWith('/_carbon/')) {
      return serveCarbonAsset(req, res, pathname.slice('/_carbon/'.length));
    }
    if (pathname === '/s' || pathname.startsWith('/s/')) {
      return handleShareRoute(req, res, url, { sandbox: false });
    }
    if (config.shareMode === 'public') {
      return serveSiteFile(req, res, pathname.slice(1), { sandbox: false, shared: false });
    }
    if (pathname === '/robots.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
      res.end('User-agent: *\nDisallow: /\n');
      return;
    }
    if (config.shareMode === 'users') {
      // The bare site address is for signed-in people: invited colleagues and the owner.
      const principal = await siteCookiePrincipal(req);
      res.setHeader('Vary', 'Cookie');
      if (principal) return serveSiteFile(req, res, pathname.slice(1), { sandbox: false, shared: true });
      const loginUrl = signInPath(`${pathname}${url.search}`);
      if (String(req.headers['sec-fetch-dest'] || '').toLowerCase() === 'iframe') return sendOpenInNewTab(res, loginUrl);
      applySecurityHeaders(res, config, 'plain');
      return sendRedirect(res, loginUrl, { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' });
    }
    applySecurityHeaders(res, config, 'plain');
    sendPage(res, 404, {
      title: 'Private site',
      messageHtml: 'This site is only available through a share link from its owner.'
    });
  }

  // ---------------- APP_ROLE=studio ----------------
  async function handleStudioSiteRoute(req, res, url) {
    const pathname = url.pathname;
    if (pathname === '/site') {
      return sendRedirect(res, `/site/${url.search}`);
    }
    const rel = pathname.slice('/site/'.length);
    if (config.siteOrigin) {
      if (config.shareMode === 'public') {
        return sendRedirect(res, `${config.siteOrigin}/${rel}${url.search}`);
      }
      const session = await auth.getSession(req);
      if (!session) return sendRedirect(res, '/studio');
      return sendRedirect(res, `${previewUrl(req, session)}${rel}${url.search}`, { 'Referrer-Policy': 'no-referrer' });
    }
    // Single-origin fallback: always sandboxed (opaque origin, no access to studio cookies/APIs).
    if (config.shareMode !== 'public') {
      const session = await auth.getSession(req);
      if (!session) return sendRedirect(res, '/studio');
    }
    return serveSiteFile(req, res, rel, { sandbox: true, shared: config.shareMode !== 'public' });
  }

  /** What to do when the launch link no longer works: sign in normally, or get a fresh link. */
  function bootstrapNextSteps(hasOwner) {
    const fresh = "in IBM Cloud Projects, change the hidden input <code>rotate_bootstrap_token</code> to any new value (today's " +
      'date works) and deploy. Then open the <code>launch_link_page</code> output, choose <strong>Show</strong> and open the new link. Your site is not affected.';
    if (passkeyMode) return `Sign in with the passkey you created instead.<br /><br /><strong>Lost every device with a passkey?</strong> Get a new link: ${fresh}`;
    if (!hasOwner) return `Sign-in was never set up for this studio, so get a new link: ${fresh}`;
    const noPassword = 'No password yet? Use <em>Email me a link to set my password</em> on the sign-in page.';
    const signIn = {
      password: `Sign in with your email and password instead. ${noPassword}`,
      google: 'Sign in with Google instead, using the account you use for IBM Cloud.'
    }[config.ownerSignin] || `Sign in instead: with Google if you use Google for IBM Cloud, or with your email and password. ${noPassword}`;
    return `${signIn}<br /><br /><strong>Can't sign in?</strong> Get a new link: ${fresh}`;
  }

  async function sendBootstrapFailure(res, result) {
    const nextSteps = BOOTSTRAP_SPENT.has(result.code) ? bootstrapNextSteps(Boolean(await auth.getOwnerEmail())) : '';
    const map = {
      used: { title: 'Launch link already used', messageHtml: `This one-time launch link has already been used. ${nextSteps}` },
      expired: { title: 'This launch link has expired', messageHtml: `Launch links work for 7 days after they are issued. ${nextSteps}` },
      invalid: {
        title: 'Launch link not valid',
        messageHtml: 'This launch link is not valid. Copy it again (open the <code>launch_link_page</code> output in IBM Cloud Projects and choose <strong>Show</strong>), or sign in with ' + (passkeyMode ? 'your passkey.' : 'App ID.')
      },
      disabled: {
        title: 'Launch link not enabled',
        messageHtml: 'The one-time launch link is not enabled for this studio. Sign in instead.'
      }
    };
    const page = map[result.code] || { title: 'Sign-in failed', messageHtml: escapeHtml(result.reason) };
    sendPage(res, result.status || 400, { ...page, actions: [{ href: '/studio', label: 'Go to sign-in' }] }, {
      'Referrer-Policy': 'no-referrer'
    });
  }

  async function handlePublicRevibeApi(req, res, url) {
    const m = url.pathname.match(/^\/api\/public\/revibe\/([^/]+)(\/bundle\.zip)?$/);
    const noIndex = { 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' };
    const resolved = m ? await share.resolveToken(m[1], { kinds: ['link'], requireRevibe: true }) : null;
    if (!resolved) {
      return sendJson(res, 404, { error: 'This Revibe link is invalid, has expired, or was revoked.' }, noIndex);
    }
    const token = m[1];
    const { manifest, files } = await storage.getAllLiveFiles();
    if (m[2]) {
      const zipBuf = createZip(files);
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="revibe-${resolved.payload.id.replace(/[^A-Za-z0-9_-]/g, '')}.zip"`,
        'Cache-Control': 'no-store',
        ...noIndex
      });
      res.end(zipBuf);
      return;
    }
    const contents = {};
    for (const f of manifest.files) {
      const buf = files.get(f.path);
      if (buf && f.editable) contents[f.path] = buf.toString('utf8');
    }
    return sendJson(
      res,
      200,
      {
        label: resolved.link?.label || 'Shared site',
        updatedAt: manifest.updatedAt,
        siteUrl: `${siteBase(req)}/s/${token}/`,
        files: manifest.files.map((f) => ({ path: f.path, size: f.size, editable: Boolean(f.editable) })),
        contents
      },
      noIndex
    );
  }

  /**
   * Studio side of hosted-tool sign-in (GET /auth/login?for=site&h=...&return=...), reached by a top-level
   * redirect from the site's /_auth/login. An owner already signed in to the studio gets a ticket straight
   * away; everyone else signs in with App ID first. Only an owner or an invited colleague ever gets a ticket.
   */
  async function handleSiteLoginStart(req, res, url) {
    const isHttps = isHttpsRequest(req, config);
    const noRef = { 'Referrer-Policy': 'no-referrer' };
    const h = url.searchParams.get('h') || '';
    const ret = sanitizeReturnPath(url.searchParams.get('return') || '/');
    if (!siteAuthEnabled || !config.siteOrigin) {
      return sendPage(res, 404, { title: 'Not available', messageHtml: 'Signing in to hosted tools is not turned on for this studio.' }, noRef);
    }
    if (!isValidNonceHash(h)) {
      return sendPage(res, 400, {
        title: 'Sign-in failed',
        messageHtml: 'This sign-in request is not valid. Open the tool again and sign in from there.',
        actions: [{ href: `${config.siteOrigin}/`, label: 'Open the tools' }]
      }, noRef);
    }
    // A colleague who created their passkey a moment ago goes straight on, also in a browser where the owner is signed in.
    const arrived = passkeyMode ? await passkeys.readArrival(req) : null;
    if (arrived) {
      await users.markSignedIn(arrived.email);
      return sendRedirect(res, ticketUrl({ email: arrived.email, role: 'user', h, ret, bound: { u: arrived.uid } }), { ...noRef, 'Set-Cookie': passkeys.clearArrival(req) });
    }
    const session = await auth.getSession(req);
    if (session) {
      const bound = session.method === 'local-dev' ? null : auth.guard.stamp(session);
      return sendRedirect(res, ticketUrl({ email: session.email, role: 'owner', h, ret, bound }), noRef);
    }
    if (passkeyMode) return servePasskeyPage(req, res);
    const problem = auth.isAppIdConfigured ? await auth.getOidcConfigProblem() : 'App ID sign-in is not set up for this studio.';
    if (problem) {
      return sendPage(res, 503, {
        title: 'Sign-in not set up yet',
        messageHtml: `${escapeHtml(problem)} If you are the owner, open your studio first, then open the tool again.`,
        actions: [{ href: '/studio', label: 'Open the studio' }]
      }, noRef);
    }
    const login = await auth.createOidcLogin(req, isHttps, { site: { h, ret }, retry: url.searchParams.get('retry') === '1' });
    if (!login) return sendPage(res, 503, { title: 'Sign-in not available', messageHtml: 'Sign-in is not available right now. Please try again.' }, noRef);
    return sendRedirect(res, login.url, { 'Set-Cookie': login.cookie, ...noRef });
  }

  function ticketUrl(ticket) {
    return `${config.siteOrigin}/_auth/ticket?t=${encodeURIComponent(siteAuth.issueTicket(ticket))}`;
  }

  /** '' when this caller may go on with a sign-in step, else the seconds to wait (for Retry-After). Logs refusals, not who. */
  function slowDown(req, family) {
    const allowed = signInLimiter.take(family, req);
    if (allowed.ok) return '';
    req.resume();
    console.log(JSON.stringify({ level: 'info', msg: 'audit', action: 'sign-in-limited', detail: { family, scope: allowed.scope }, at: new Date().toISOString() }));
    return String(allowed.retryAfterSec);
  }

  /** The page for a launch link opened or used too often just now. */
  function sendSlowDownPage(res, retryAfter) {
    return sendPage(res, 429, { title: 'Try again in a minute', messageHtml: escapeHtml(TOO_MANY_SIGN_INS) }, { 'Retry-After': retryAfter, 'Referrer-Policy': 'no-referrer' });
  }

  /** Sign-in and links, in one page (public/passkey.html). What it may do is decided by /api/auth/passkey/*. */
  function servePasskeyPage(req, res) {
    res.setHeader('Content-Security-Policy', PASSKEY_PAGE_CSP);
    return serveStaticPublic(req, res, 'passkey.html', 'text/html; charset=utf-8', {
      'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow'
    });
  }

  /**
   * POST /api/auth/passkey/*: the public side of passkeys. Same-origin JSON only. Links are 256-bit secrets and a sign-in
   * needs a signature; the limits (slowDown) only keep one caller from making the studio do a lot of work.
   *   link             what a launch or invite link is for (never uses it up)
   *   register/start   options for creating a passkey, for the holder of a link or the owner who just signed in
   *   register/finish  saves the passkey and uses the link up
   *   signin/start, signin/finish
   */
  async function handlePasskeyAuth(req, res, pathname, method) {
    if (method !== 'POST') return sendJson(res, 405, { error: 'Use POST' }, { Allow: 'POST' });
    if (!isSameOriginRequest(req)) return sendJson(res, 403, { error: 'Cross-origin request blocked' });
    const family = pathname.startsWith('/api/auth/passkey/signin/') ? 'sign-in' : 'links';
    const limited = slowDown(req, family);
    if (limited) return sendJson(res, 429, { error: TOO_MANY_SIGN_INS, code: 'slow_down' }, { 'Retry-After': limited });
    const sendCookies = (body, ...cookies) => sendJson(res, 200, body, cookies.length ? { 'Set-Cookie': cookies } : {});
    const action = pathname.slice('/api/auth/passkey/'.length);
    try {
      const body = (await readJsonBody(req, MAX_PASSKEY_BODY)) || {};
      // Without a link, only the signed-in owner's browser counts: never an agent token.
      const proof = async () => (body.launch !== undefined ? { launch: body.launch }
        : body.invite !== undefined ? { invite: body.invite } : { session: await auth.getSession(req) });

      if (action === 'link') {
        const who = await passkeys.authorize(body.launch !== undefined ? { launch: body.launch } : { invite: body.invite ?? '' });
        return sendCookies({ ok: true, for: who.by, email: who.email || null, hasPasskey: Boolean(who.account?.passkeys.length) });
      }
      if (action === 'register/start') {
        const started = await passkeys.registerStart(req, await proof());
        return sendCookies({ options: started.options }, started.cookie);
      }
      if (action === 'register/finish') {
        const start = await auth.guard.begin(); // before the passkey is saved: signed out everywhere meanwhile counts
        const made = await passkeys.registerFinish(req, await proof(), body);
        const clear = passkeys.clearCeremony(req);
        if (made.by === 'session') return sendCookies({ ok: true }, clear);
        if (made.role === 'owner') {
          return sendCookies({ ok: true, role: 'owner', next: '/studio' }, clear, passkeySessionCookie(req, start, { recordId: made.record.recordId, gen: made.gen }));
        }
        // A colleague never gets a studio session: the site sends them back here for a ticket.
        const next = toolsHref();
        return next ? sendCookies({ ok: true, role: 'user', next }, clear, passkeys.arrivalCookie(req, made.uid)) : sendCookies({ ok: true, role: 'user', next: null }, clear);
      }
      if (action === 'signin/start') {
        let site = null;
        if (body.site) {
          if (!siteAuthEnabled || !config.siteOrigin || !isValidNonceHash(body.site.h)) return sendJson(res, 400, { error: 'This sign-in request is not valid. Open the tool again and sign in from there.' });
          site = { h: body.site.h, ret: body.site.ret };
        }
        const started = passkeys.signInStart(req, site);
        return sendCookies({ options: started.options }, started.cookie);
      }
      if (action === 'signin/finish') {
        const start = await auth.guard.begin();
        const who = await passkeys.signInFinish(req, body);
        const clear = passkeys.clearCeremony(req);
        if (who.site) {
          // Like App ID's: a sign-in for hosted tools gives a ticket for them, never a studio session.
          const email = who.role === 'owner' ? (await auth.getOwnerEmail()) || 'owner@enterprise-vibes' : who.email;
          if (who.role === 'user') await users.markSignedIn(email);
          const bound = who.role === 'owner' ? auth.guard.stamp(start) : { u: who.uid };
          return sendCookies({ ok: true, next: ticketUrl({ email, role: who.role, h: who.site.h, ret: who.site.ret, bound }) }, clear);
        }
        if (who.role !== 'owner') {
          return sendJson(res, 403, {
            error: 'The studio is only for its owner. To use the tools you were invited to, open the tool link you were sent.', code: 'not_owner', toolsUrl: toolsHref() || null
          }, { 'Set-Cookie': clear });
        }
        return sendCookies({ ok: true, next: '/studio' }, clear, passkeySessionCookie(req, start, who));
      }
      return sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      return sendPasskeyError(res, err);
    }
  }

  function passkeySessionCookie(req, start, used) {
    return auth.buildSessionCookieHeader({ ...passkeys.sessionFor(used), ep: start.ep }, isHttpsRequest(req, config));
  }

  /** Refusals the page acts on carry a code; anything else (an outage too) is answered as for every API. */
  function sendPasskeyError(res, err) {
    if (err?.passkey) return sendJson(res, err.statusCode, { error: err.message, code: err.code });
    throw err;
  }

  /** The owner's passkeys, managed in the studio. */
  async function handlePasskeys(req, res, session, pathname, method) {
    try {
      if (pathname === '/api/passkeys' && method === 'GET') return sendJson(res, 200, await passkeys.list(req, session));
      const id = pathname.match(/^\/api\/passkeys\/(pk_[A-Za-z0-9_-]{1,32})$/)?.[1];
      if (id && method === 'PATCH') return sendJson(res, 200, await passkeys.rename(session, id, (await readJsonBody(req, 4096)).name));
      if (id && method === 'DELETE') {
        const { gen, links } = await passkeys.remove(req, session, id);
        const keep = session.pk !== id;
        let cookie;
        try {
          cookie = await auth.endOtherSessions(session, isHttpsRequest(req, config), { keep, gen });
        } catch (err) {
          logError('Ending sessions after a passkey was removed failed', err);
          return sendJson(res, 503, { error: "The passkey was removed and can't be used any more, but tools and previews open in other browsers couldn't be closed because the studio can't reach its storage. Sign in again, and sign out later to close them." });
        }
        return sendJson(res, 200, { ok: true, signedOut: !keep, links }, { 'Set-Cookie': cookie });
      }
      return sendJson(res, 404, { error: 'API route not found' });
    } catch (err) {
      return sendPasskeyError(res, err);
    }
  }

  /** Where colleagues sign in to the tools, or '' when the bare site address isn't open to them (share links only). */
  function toolsHref() {
    if (!siteAuthEnabled || !config.siteOrigin || !['users', 'public'].includes(config.shareMode)) return '';
    return `${config.siteOrigin}${signInPath('/')}`;
  }

  /** Who this is after they set a password ('owner' or 'colleague'); 'unknown' when App ID can't say, and the page offers both. */
  async function passwordAudience(uuid) {
    if (config.colleagueAccess !== 'invite') return 'owner';
    try {
      if (await users.isColleagueUserId(uuid)) return 'colleague';
      const email = await owner.emailOfUser(uuid);
      if (email) return email === (await auth.getOwnerEmail()) ? 'owner' : 'colleague';
    } catch (err) {
      logError('Working out who set a password failed', err);
    }
    return 'unknown';
  }

  async function handleStudioRole(req, res, url, method) {
    const pathname = url.pathname;
    const isRead = method === 'GET' || method === 'HEAD';

    // 1. Health check (always public for Code Engine)
    if (pathname === '/healthz' && isRead) {
      return sendJson(res, 200, { status: 'ok', service: 'enterprise-vibes' });
    }

    // 1b. Public machine-readable AI agent discovery guide (no secrets)
    if (pathname === '/llms.txt' && isRead) {
      applySecurityHeaders(res, config, 'studio');
      res.writeHead(200, {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Cache-Control': 'no-cache'
      });
      res.end(buildLlmsTxt(config, auth.getBaseUrl(req)));
      return;
    }

    if (pathname.startsWith('/_carbon/') && isRead) {
      return serveCarbonAsset(req, res, pathname.slice('/_carbon/'.length));
    }

    // 2. Share links + hosted site routes
    if ((pathname === '/s' || pathname.startsWith('/s/')) && isRead) {
      if (config.siteOrigin) {
        return sendRedirect(res, `${config.siteOrigin}${pathname}${url.search}`, { 'Referrer-Policy': 'no-referrer' });
      }
      return handleShareRoute(req, res, url, { sandbox: true });
    }
    if ((pathname === '/site' || pathname.startsWith('/site/')) && isRead) {
      return handleStudioSiteRoute(req, res, url);
    }

    applySecurityHeaders(res, config, 'studio');

    // 3. Root redirect
    if (pathname === '/' && isRead) {
      return sendRedirect(res, '/studio');
    }

    // 4. Auth routes (browser-facing: HTML pages, never raw JSON)
    if (pathname === '/auth/bootstrap' && (method === 'GET' || method === 'POST')) {
      const limited = slowDown(req, 'launch');
      if (limited) return sendSlowDownPage(res, limited);
    }
    if (pathname === '/auth/bootstrap' && method === 'GET') {
      const token = url.searchParams.get('token') || '';
      const check = await auth.checkBootstrapToken(token);
      if (BOOTSTRAP_SPENT.has(check.code) && (await auth.getSession(req))) return sendRedirect(res, '/studio', { 'Referrer-Policy': 'no-referrer' });
      if (!check.ok) return sendBootstrapFailure(res, check);
      // The page gets the link after a "#", so it is in no further request line, Referer or (the page clears it) history.
      if (passkeyMode) return sendRedirect(res, `/auth/passkey#launch=${encodeURIComponent(token)}`, { 'Referrer-Policy': 'no-referrer' });
      // Do NOT consume on GET: link-preview bots and scanners would burn the one-time link.
      return sendPage(
        res,
        200,
        {
          title: 'Open your studio',
          messageHtml:
            'This one-time launch link signs you in to your Enterprise Vibes Clubhouse studio. It works once, within 7 days of being issued; after that, sign in with IBM Cloud App ID.',
          formHtml: `<form method="post" action="/auth/bootstrap"><input type="hidden" name="token" value="${escapeHtml(token)}" /><button class="btn" type="submit">Continue to studio</button></form>`
        },
        { 'Referrer-Policy': 'no-referrer' }
      );
    }

    if (passkeyMode && pathname === '/auth/passkey' && isRead) return servePasskeyPage(req, res);
    if (passkeyMode && pathname.startsWith('/api/auth/passkey/')) return handlePasskeyAuth(req, res, pathname, method);
    // App ID's own pages and answers have nothing to do here.
    if (passkeyMode && (['/auth/callback', '/auth/password-email', '/auth/set-password'].includes(pathname) || (pathname === '/auth/bootstrap' && method === 'POST'))) {
      return sendPage(res, 404, {
        title: 'Not used here',
        messageHtml: 'This studio signs people in with passkeys, so this page is not used.',
        actions: [{ href: '/auth/login', label: 'Go to sign-in' }]
      }, { 'Referrer-Policy': 'no-referrer' });
    }

    if (pathname === '/auth/bootstrap' && method === 'POST') {
      if (!isSameOriginRequest(req)) {
        return sendPage(res, 403, {
          title: 'Request blocked',
          messageHtml: 'This sign-in request did not come from the studio page. Open the launch link again.'
        });
      }
      const form = await readFormBody(req);
      const result = await auth.handleBootstrap(form.get('token') || '');
      if (BOOTSTRAP_SPENT.has(result.code) && (await auth.getSession(req))) return sendRedirect(res, '/studio', { 'Referrer-Policy': 'no-referrer' }, 303);
      if (!result.ok) return sendBootstrapFailure(res, result);
      const cookie = auth.buildSessionCookieHeader(result.session, isHttpsRequest(req, config));
      return sendRedirect(res, '/studio', { 'Set-Cookie': cookie, 'Referrer-Policy': 'no-referrer' }, 303);
    }

    if (pathname === '/auth/login' && method === 'GET' && url.searchParams.get('for') === 'site') {
      return handleSiteLoginStart(req, res, url);
    }

    if (pathname === '/auth/login' && method === 'GET') {
      const isHttps = isHttpsRequest(req, config);
      const problem = auth.isAppIdConfigured ? await auth.getOidcConfigProblem() : null;
      if (problem) {
        return sendPage(res, 503, { title: 'Sign-in not set up yet', messageHtml: escapeHtml(problem) });
      }
      const login = await auth.createOidcLogin(req, isHttps, { retry: url.searchParams.get('retry') === '1' });
      if (login) {
        return sendRedirect(res, login.url, { 'Set-Cookie': login.cookie });
      }
      if (await auth.getSession(req)) {
        return sendRedirect(res, '/studio');
      }
      if (passkeyMode) return servePasskeyPage(req, res);
      return serveStaticPublic(req, res, 'login.html', 'text/html; charset=utf-8');
    }

    if (pathname === '/auth/callback' && method === 'GET') {
      const isHttps = isHttpsRequest(req, config);
      const clearOidc = auth.buildClearOidcCookieHeader(isHttps);
      const state = url.searchParams.get('state') || '';
      // App ID returns the state unchanged, so these say which sign-in this was even when its cookie is gone.
      const hints = parseStateHints(state);
      const retry = [{ href: signInAgainHref(hints), label: 'Sign in again' }];
      if (url.searchParams.get('error')) {
        return sendPage(
          res,
          400,
          { title: 'Sign-in cancelled', messageHtml: 'IBM Cloud App ID did not complete the sign-in.', actions: retry },
          { 'Set-Cookie': clearOidc }
        );
      }
      const code = url.searchParams.get('code') || '';
      if (!code || !state) {
        return sendPage(
          res,
          400,
          { title: 'Sign-in failed', messageHtml: 'The sign-in response was incomplete. Please try again.', actions: retry },
          { 'Set-Cookie': clearOidc }
        );
      }
      const result = await auth.handleOidcCallback(req, code, state);
      if (!result.ok && result.expired) {
        // An expired or reloaded sign-in. Already signed in: just go in. Otherwise start a fresh one once, from the
        // site for hosted tools (its own 10-minute sign-in cookie is as old as this one), then show a way back in.
        const back = signInAgainHref(hints);
        const forTool = back !== '/auth/login';
        if (!forTool && (await auth.getSession(req))) return sendRedirect(res, '/studio', { 'Set-Cookie': clearOidc });
        if (!hints.retried) return sendRedirect(res, `${back}${forTool ? '&' : '?'}retry=1`, { 'Set-Cookie': clearOidc, 'Referrer-Policy': 'no-referrer' });
        return sendPage(res, 400, {
          title: 'Your sign-in timed out',
          messageHtml: "The sign-in page was open too long, or it was reloaded. Nothing is wrong with your account. If this keeps happening, allow cookies for this site and try again.",
          actions: retry
        }, { 'Set-Cookie': clearOidc, 'Referrer-Policy': 'no-referrer' });
      }
      if (!result.ok) {
        const actions = result.code === 'not_owner' && result.invited && toolsHref() ? [{ href: toolsHref(), label: 'Open your tools' }]
          : result.code === 'not_invited' || result.code === 'not_owner' ? [] : retry;
        return sendPage(
          res,
          result.status || 400,
          { title: 'Sign-in failed', messageHtml: escapeHtml(result.reason), actions },
          { 'Set-Cookie': clearOidc }
        );
      }
      if (result.forSite) {
        // Hosted-tool sign-in: hand the site a short-lived ticket. Never set the studio session here.
        if (!siteAuthEnabled || !config.siteOrigin || !isValidNonceHash(result.forSite.h)) {
          return sendPage(res, 400, { title: 'Sign-in failed', messageHtml: 'This sign-in request is not valid. Open the tool again.' }, { 'Set-Cookie': clearOidc });
        }
        if (result.role === 'user') await users.markSignedIn(result.email);
        const ticket = siteAuth.issueTicket({ email: result.email, role: result.role, h: result.forSite.h, ret: result.forSite.ret, bound: result.bound });
        return sendRedirect(res, `${config.siteOrigin}/_auth/ticket?t=${encodeURIComponent(ticket)}`, {
          'Set-Cookie': clearOidc,
          'Referrer-Policy': 'no-referrer'
        });
      }
      const cookie = auth.buildSessionCookieHeader(result.session, isHttps);
      return sendRedirect(res, '/studio', { 'Set-Cookie': [cookie, clearOidc] });
    }

    // "Email me a link to set my password" on the sign-in page. Unauthenticated by design (the owner is signed
    // out), so it takes no address: App ID's reset email only ever goes to the owner of record, rate-limited,
    // and the answer is the same whether or not an email was sent.
    if (pathname === '/auth/password-email' && method === 'POST') {
      if (!isSameOriginRequest(req)) {
        return sendPage(res, 403, {
          title: 'Request blocked',
          messageHtml: 'This request did not come from the studio sign-in page. Open your studio and try again.'
        });
      }
      await readFormBody(req);
      try {
        await owner.sendPasswordEmail();
      } catch (err) {
        logError('Password email failed', err);
      }
      return sendPage(res, 200, {
        title: 'Check your email',
        messageHtml:
          "If this studio uses password sign-in, we've emailed its owner a link to set a new password. " +
          'Check your inbox and spam folder. The link works once and expires; you can ask for another in a few minutes.',
        actions: [{ href: '/auth/login', label: 'Sign in' }]
      });
    }

    // Our own set-password page. App ID's reset email link goes to App ID, which sends the user here (its
    // on_reset_password action URL, set by Terraform) with a one-time `context`. The page posts the new password
    // back here; the studio rechecks the context with App ID and sets the password, so the flow ends on the
    // studio's sign-in instead of App ID's dead-end "password changed" page.
    if (pathname === '/auth/set-password' && (method === 'GET' || method === 'POST')) {
      const noRef = { 'Referrer-Policy': 'no-referrer' };
      const invites = config.colleagueAccess === 'invite';
      const askAgain = [{ href: '/auth/login', label: invites ? 'Studio sign-in (owner)' : 'Go to sign-in' }];
      const failurePage = (reason) => {
        const pages = {
          invalid: {
            title: 'This link has expired',
            messageHtml:
              'This set-password link has expired or was already used. ' +
              (invites ? 'If you were invited to use a tool, ask the person who invited you to send the invite again. If this is your studio, use' : 'On the sign-in page, use') +
              ' <em>Email me a link to set my password</em>' + (invites ? ' on the sign-in page.' : ' to get a new one.')
          },
          'rate-limited': {
            title: 'Too many attempts',
            messageHtml: 'Too many password attempts in the last few minutes. Wait 10 minutes, then try again.'
          },
          disabled: {
            title: 'Password sign-in is off',
            messageHtml: 'This studio uses Google sign-in only. Sign in with Google instead.'
          }
        };
        return (
          pages[reason] || {
            title: 'Could not set your password',
            messageHtml: 'IBM Cloud App ID could not be reached to set your password. Try the link again in a minute.'
          }
        );
      };
      const formPage = (context, problem = '') => ({
        title: 'Set your password',
        messageHtml:
          (problem ? `<strong>${escapeHtml(problem)}</strong><br /><br />` : '') +
          'Choose a password for your Enterprise Vibes Clubhouse sign-in. Use at least 8 characters; a long passphrase is best.',
        formHtml:
          '<form method="post" action="/auth/set-password" style="display:grid;gap:.75rem;margin-bottom:1.25rem">' +
          `<input type="hidden" name="context" value="${escapeHtml(context)}" />` +
          '<label style="display:grid;gap:.35rem;color:#c6c6c6;font-size:.85rem">New password' +
          '<input name="password" type="password" autocomplete="new-password" minlength="8" maxlength="256" required style="padding:.7rem;background:#161616;color:#f4f4f4;border:1px solid #6f6f6f;font-size:1rem" /></label>' +
          '<label style="display:grid;gap:.35rem;color:#c6c6c6;font-size:.85rem">Confirm password' +
          '<input name="confirm" type="password" autocomplete="new-password" minlength="8" maxlength="256" required style="padding:.7rem;background:#161616;color:#f4f4f4;border:1px solid #6f6f6f;font-size:1rem" /></label>' +
          '<div><button class="btn" type="submit">Set password</button></div></form>'
      });

      if (method === 'GET') {
        const context = url.searchParams.get('context') || '';
        const check = await owner.checkResetContext(context);
        if (!check.ok) return sendPage(res, check.reason === 'invalid' ? 400 : 503, { ...failurePage(check.reason), actions: askAgain }, noRef);
        return sendPage(res, 200, formPage(context), noRef);
      }

      if (!isSameOriginRequest(req)) {
        return sendPage(res, 403, {
          title: 'Request blocked',
          messageHtml: 'This request did not come from the studio set-password page. Open the link in your email again.'
        }, noRef);
      }
      const form = await readFormBody(req);
      const context = form.get('context') || '';
      const password = form.get('password') || '';
      if (password !== (form.get('confirm') || '')) {
        return sendPage(res, 400, formPage(context, 'The two passwords do not match.'), noRef);
      }
      const result = await owner.setPasswordWithContext(context, password);
      if (result.ok) {
        const who = await passwordAudience(result.uuid);
        if (who !== 'owner') {
          const tools = toolsHref();
          return sendPage(res, 200, {
            title: 'Password set',
            messageHtml: 'Your password is set. ' +
              (tools ? 'Open your tools and sign in with your email address and your new password.' : 'Open the tool link you were sent and sign in with your email address and your new password.'),
            actions: [
              ...(tools ? [{ href: tools, label: 'Open your tools' }] : []),
              ...(who === 'unknown' ? [{ href: '/auth/login', label: 'Studio sign-in (owner)' }] : [])
            ]
          }, noRef);
        }
        return sendPage(res, 200, {
          title: 'Password set',
          messageHtml: 'Your password is set. Sign in to your studio with your email address and your new password.',
          actions: [{ href: '/auth/login', label: 'Sign in to your studio' }]
        }, noRef);
      }
      if (result.reason === 'weak') {
        return sendPage(res, 400, formPage(context, 'Use at least 8 characters.'), noRef);
      }
      if (result.reason === 'rejected') {
        const why = result.detail ? `IBM Cloud App ID did not accept that password: ${result.detail}` : 'IBM Cloud App ID did not accept that password. Try a longer one.';
        return sendPage(res, 400, formPage(context, why), noRef);
      }
      return sendPage(res, result.reason === 'invalid' ? 400 : 503, { ...failurePage(result.reason), actions: askAgain }, noRef);
    }

    if (pathname === '/auth/logout' && method === 'POST') {
      if (!isSameOriginRequest(req)) {
        return sendJson(res, 403, { error: 'Cross-origin request blocked' });
      }
      const clearCookie = auth.buildClearCookieHeader(isHttpsRequest(req, config));
      try {
        const session = await auth.getSession(req);
        if (session && session.method !== 'local-dev') {
          await auth.logout();
        }
      } catch (err) {
        // Storage is down: this browser is signed out, but other open sessions can't be ended now. Say so.
        logError('Sign out could not end other sessions', err);
        return sendJson(res, 503, { error: "You're signed out in this browser, but sessions in other browsers couldn't be ended because the studio can't reach its storage. Sign in and sign out again later to end them." }, { 'Set-Cookie': clearCookie });
      }
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': clearCookie });
    }

    if (pathname === '/api/auth/status' && method === 'GET') {
      const session = await auth.getSession(req);
      return sendJson(res, 200, {
        authenticated: Boolean(session),
        session: session ? { email: session.email, method: session.method } : null,
        appIdConfigured: auth.isAppIdConfigured,
        bootstrapConfigured: auth.isBootstrapConfigured,
        ...(passkeyMode ? { signinMethod: 'passkey', passkeys: await (async () => {
          const { origin, supportedHere, state } = await passkeys.status(req);
          return { origin, supportedHere, state, toolsUrl: toolsHref() || null };
        })() } : {}),
        ownerSignin: auth.ownerSignin,
        sso: await (async () => {
          if (!auth.isAppIdConfigured || !samlStatus) return null;
          const st = await samlStatus.getStatus();
          return st.active ? { displayName: st.displayName } : null;
        })(),
        passwordEmail: auth.isAppIdConfigured && owner.passwordEmailEnabled && owner.managementConfigured
      });
    }

    // 5. Public studio static assets (CSS/JS needed for login/studio shell; APIs stay strictly gated)
    if (isRead) {
      const staticAssets = {
        '/studio.css': ['studio.css', 'text/css; charset=utf-8'],
        '/studio.js': ['studio.js', 'application/javascript; charset=utf-8'],
        '/header-layout.js': ['header-layout.js', 'application/javascript; charset=utf-8'],
        '/agent-prompt.js': ['agent-prompt.js', 'application/javascript; charset=utf-8'],
        '/token-meter.js': ['token-meter.js', 'application/javascript; charset=utf-8'],
        '/ai-edits.js': ['ai-edits.js', 'application/javascript; charset=utf-8'],
        '/pick-file.js': ['pick-file.js', 'application/javascript; charset=utf-8'],
        '/shared-parts.js': ['shared-parts.js', 'application/javascript; charset=utf-8'],
        '/revibe.js': ['revibe.js', 'application/javascript; charset=utf-8'],
        '/passkey-client.js': ['passkey-client.js', 'application/javascript; charset=utf-8'],
        '/passkey.js': ['passkey.js', 'application/javascript; charset=utf-8'],
        '/login.js': ['login.js', 'application/javascript; charset=utf-8'],
        '/icon.svg': ['icon.svg', 'image/svg+xml; charset=utf-8']
      };
      const asset = staticAssets[pathname];
      if (asset) return serveStaticPublic(req, res, asset[0], asset[1]);
    }

    // 5b. Public Revibe page (token-gated, read-only)
    const revibeMatch = pathname.match(/^\/revibe\/([^/]+)\/?$/);
    if (revibeMatch && isRead) {
      res.setHeader('Referrer-Policy', 'no-referrer');
      const resolved = await share.resolveToken(revibeMatch[1], { kinds: ['link'], requireRevibe: true });
      if (!resolved) return sendLinkInvalid(res);
      return serveStaticPublic(req, res, 'revibe.html', 'text/html; charset=utf-8', { 'X-Robots-Tag': 'noindex, nofollow' });
    }

    // 6. Studio UI gate
    if ((pathname === '/studio' || pathname === '/studio/') && isRead) {
      const session = await auth.getSession(req);
      if (!session) {
        if (passkeyMode) return servePasskeyPage(req, res);
        return serveStaticPublic(req, res, 'login.html', 'text/html; charset=utf-8');
      }
      return serveStaticPublic(req, res, 'studio.html', 'text/html; charset=utf-8');
    }

    // 7a. Public Revibe API (matched BEFORE the /api auth gate)
    if (pathname.startsWith('/api/public/revibe/') && isRead) {
      return handlePublicRevibeApi(req, res, url);
    }

    // 7b. GitHub webhook for a watched public repo (authenticated by its HMAC signature, not a session)
    if (pathname === '/api/hooks/github') {
      return handleGithubHook(req, res, method);
    }

    // 7. Authenticated Studio & Agent APIs
    if (pathname.startsWith('/api/')) {
      return handleApi(req, res, url, method);
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  }

  /** Data principal for studio callers: the owner (browser session or agent token). */
  function ownerPrincipal(session) {
    return { kind: 'owner', email: session.email, agent: session.method === 'agent-token' };
  }

  /** Drops _vibes/* (data backups) from an uploaded ZIP so private data is never published. */
  function stripDataBackup(fileMap) {
    let found = false;
    for (const key of [...fileMap.keys()]) {
      let safe = key;
      try {
        safe = sanitizeRelativePath(key);
      } catch {
        // invalid paths are rejected by saveSiteFiles
      }
      if (isReservedSitePath(safe)) {
        fileMap.delete(key);
        found = true;
      }
    }
    return found;
  }

  /** Data restore upload: data.json itself, or an Export ZIP that contains _vibes/data.json. */
  function parseDataBackupUpload(body) {
    const fileName = String(body?.fileName || '').toLowerCase();
    const raw = Buffer.from(String(body?.dataBase64 || ''), 'base64');
    if (!raw.length) throw httpError(400, 'Choose a data.json file or an Export ZIP.');
    let text;
    if (fileName.endsWith('.zip')) {
      const files = extractZip(raw);
      let found = null;
      for (const [key, buf] of files) {
        if (key.replace(/^[^/]+\/(?=_vibes\/)/, '') === DATA_BACKUP_PATH) found = buf;
      }
      if (!found) throw httpError(400, 'That ZIP has no data backup (_vibes/data.json).');
      text = found.toString('utf8');
    } else {
      text = raw.toString('utf8');
    }
    try {
      return JSON.parse(text);
    } catch {
      throw httpError(400, 'The data backup is not valid JSON.');
    }
  }

  async function handleGithubHook(req, res, method) {
    if (method !== 'POST') return sendJson(res, 405, { ok: false, error: 'Use POST', errors: [{ message: 'Use POST' }] }, { Allow: 'POST' });
    let rawBody;
    try {
      rawBody = await readHook(req, MAX_HOOK_BODY_BYTES);
    } catch (err) {
      const { status, body } = deployErrorBody(err);
      return sendJson(res, status, body);
    }
    const result = await deploy.handleGithubHook({
      rawBody,
      event: req.headers['x-github-event'],
      signature: req.headers['x-hub-signature-256'],
      contentType: req.headers['content-type'],
      deliveryId: req.headers['x-github-delivery']
    });
    return sendJson(res, result.status, result.body, result.headers || {});
  }

  /** POST /api/site/upload with a deploy key: zip or html only, labelled snapshot, rate limit, CI-friendly errors. */
  async function handleDeployKeyUpload(req, res, session) {
    try {
      const body = await readJsonBody(req);
      const fileName = String(body.fileName || '').trim();
      const base64Data = String(body.dataBase64 || '').trim();
      if (!fileName || !base64Data) throw httpError(400, 'fileName and dataBase64 are required');
      const lower = fileName.toLowerCase();
      const isZip = lower.endsWith('.zip');
      if (!isZip && !lower.endsWith('.html') && !lower.endsWith('.htm')) {
        throw httpError(400, 'Deploy keys upload a whole site: send a .zip bundle or a single .html page.');
      }
      const info = parseDeployInfo(body, session.keyLabel);
      await deploy.reserveDeploy(session.keyId);
      const rawBuf = Buffer.from(base64Data, 'base64');
      let files;
      let dataBackupFound = false;
      if (isZip) {
        files = extractZip(rawBuf);
        dataBackupFound = stripDataBackup(files);
      } else {
        files = new Map([['index.html', rawBuf]]);
      }
      const manifest = await deploy.deployFiles(files, info, 'deploy-key');
      return sendJson(res, 200, {
        ok: true,
        versionId: manifest.versionId,
        summary: manifest.summary,
        files: manifest.files.length,
        deploy: manifest.deploy,
        siteUrl: publicSiteUrl(req) || teamSiteUrl(req),
        manifest,
        ...designFields(manifest),
        ...(dataBackupFound ? { dataBackupFound: true } : {})
      });
    } catch (err) {
      const { status, body } = deployErrorBody(err);
      if (body.code === 'server_error') logError('Deploy-key upload failed', err);
      return sendJson(res, status, body, body.retryAfterSec ? { 'Retry-After': String(body.retryAfterSec) } : {});
    }
  }

  async function handleApi(req, res, url, method) {
    const pathname = url.pathname;
    const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(method);

    // MCP endpoint: reject cross-origin browsers for every auth type.
    if (pathname === '/api/mcp' && req.headers.origin !== undefined && !isSameOriginRequest(req)) {
      return sendJson(res, 403, { error: 'Cross-origin MCP requests are not allowed' });
    }

    const bearer = String(req.headers.authorization || '').replace(/^bearer\s+/i, '').trim();
    const isDeployBearer = /^bearer\s+/i.test(String(req.headers.authorization || '')) && bearer.startsWith(DEPLOY_KEY_PREFIX);
    const session = isDeployBearer ? await deploy.authenticate(bearer) : await auth.authenticateRequest(req);
    if (!session) {
      return sendJson(res, 401, isDeployBearer
        ? { ok: false, code: 'unauthorized', error: 'This deploy key is not valid: it may have expired or been revoked.', errors: [{ message: 'This deploy key is not valid: it may have expired or been revoked.' }] }
        : { error: 'Authentication required' });
    }

    // Deploy keys may only upload a whole site and list versions. Everything else is refused.
    if (session.method === 'deploy-key') {
      if (pathname === '/api/site/versions' && method === 'GET') {
        return sendJson(res, 200, { versions: await storage.listVersions() });
      }
      if (pathname === '/api/site/upload' && method === 'POST') {
        if (!isJsonContentType(req)) return sendJson(res, 415, { ok: false, code: 'invalid_bundle', error: 'Content-Type must be application/json', errors: [{ message: 'Content-Type must be application/json' }] });
        return handleDeployKeyUpload(req, res, session);
      }
      const msg = 'Deploy keys can only upload a site (POST /api/site/upload) and list versions (GET /api/site/versions).';
      return sendJson(res, 403, { ok: false, code: 'forbidden', error: msg, errors: [{ message: msg }] });
    }

    if (mutating) {
      // CSRF: cookie-authenticated (browser) requests must be same-origin. Bearer tokens are exempt.
      if (session.method !== 'agent-token' && !isSameOriginRequest(req)) {
        return sendJson(res, 403, { error: 'Cross-origin request blocked' });
      }
      // JSON-only bodies make cross-site "simple" form posts impossible (forces a CORS preflight).
      if (method !== 'DELETE' && !isJsonContentType(req)) {
        return sendJson(res, 415, { error: 'Content-Type must be application/json' });
      }
    }

    // Who is making this change, recorded with the version it creates.
    const actor = session.method === 'agent-token' ? { kind: 'agent', name: session.tokenLabel || 'Agent' } : { kind: 'owner' };
    // The studio marks edits it applied from the AI assistant (owner only; agents are always "agent").
    const editActor = (body) =>
      session.isOwnerBrowser && body.via === 'ai'
        ? { kind: 'ai', name: typeof body.model === 'string' ? body.model : 'watsonx.ai' }
        : actor;

    const ownerOnly = (what) =>
      sendJson(res, 403, { error: `${what} can only be managed by the owner in the studio (agent tokens are not allowed).` });

    if (pathname === '/api/agent-guide' && method === 'GET') {
      const baseUrl = auth.getBaseUrl(req);
      const posture = await buildPosture(req, session);
      const markdown = buildAgentGuideMarkdown(config, baseUrl, posture);
      const bobSkillMarkdown = buildBobSkillMarkdown(config, baseUrl, posture);
      const mcpConfig = buildMcpClientConfig(baseUrl);
      const format = (url.searchParams.get('format') || 'markdown').toLowerCase();
      const isDownload = url.searchParams.get('download') === '1';

      if (format === 'json') {
        const pub = publicSiteUrl(req);
        return sendJson(res, 200, {
          markdown,
          bobSkillMarkdown,
          mcpConfig,
          llmsTxtUrl: `${baseUrl}/llms.txt`,
          mcpUrl: `${baseUrl}/api/mcp`,
          studioUrl: `${baseUrl}/studio`,
          shareMode: config.shareMode,
          siteOrigin: siteBase(req),
          publicSiteUrl: pub,
          hostedSiteUrl: pub || previewUrl(req, session)
        });
      }

      const downloads = {
        'bob-skill': ['text/markdown; charset=utf-8', 'SKILL.md', bobSkillMarkdown],
        'bob-mcp': ['application/json; charset=utf-8', 'mcp.json', JSON.stringify(mcpConfig, null, 2)]
      };
      const [contentType, fileName, body] = downloads[format] || ['text/markdown; charset=utf-8', 'AGENTS.md', markdown];
      const headers = { 'Content-Type': contentType, 'Cache-Control': 'no-store' };
      if (isDownload) headers['Content-Disposition'] = `attachment; filename="${fileName}"`;
      res.writeHead(200, headers);
      res.end(body);
      return;
    }

    if (pathname === '/api/agent/tokens' && method === 'GET') {
      if (!session.isOwnerBrowser) return ownerOnly('Agent tokens');
      return sendJson(res, 200, { tokens: await auth.listAgentTokens() });
    }

    if (pathname === '/api/agent/tokens' && method === 'POST') {
      if (!session.isOwnerBrowser) return ownerOnly('Agent tokens');
      const body = await readJsonBody(req);
      const created = await auth.createAgentToken({ label: body.label, ttlDays: body.ttlDays ?? 30 });
      return sendJson(res, 201, created);
    }

    // Regenerate prompt: a replacement key (same label and expiry choice); the old key is revoked. Both are logged.
    const regenMatch = pathname.match(/^\/api\/agent\/tokens\/([a-zA-Z0-9_-]+)\/regenerate$/);
    if (regenMatch && method === 'POST') {
      if (!session.isOwnerBrowser) return ownerOnly('Agent tokens');
      const regenerated = await auth.regenerateAgentToken(regenMatch[1]);
      logAudit('agent-token-revoke', `Replaced access key "${regenerated.replaced.label}" (${regenerated.replaced.prefix}) to regenerate its prompt`);
      logAudit('agent-token-create', `Created access key "${regenerated.record.label}" (${regenerated.record.prefix}) to replace ${regenerated.replaced.prefix}`);
      return sendJson(res, 201, regenerated);
    }

    const revokeMatch = pathname.match(/^\/api\/agent\/tokens\/([a-zA-Z0-9_-]+)$/);
    if (revokeMatch && method === 'DELETE') {
      if (!session.isOwnerBrowser) return ownerOnly('Agent tokens');
      return sendJson(res, 200, await auth.revokeAgentToken(revokeMatch[1]));
    }

    // ---- Deploy from a repo (owner browser only) ----
    if (pathname === '/api/deploy' || pathname.startsWith('/api/deploy/')) {
      if (!session.isOwnerBrowser) return ownerOnly('Deploy keys and repo connections');
      const studioUrl = auth.getBaseUrl(req);
      if (pathname === '/api/deploy' && method === 'GET') {
        return sendJson(res, 200, {
          keys: await deploy.listKeys(),
          watch: await deploy.getWatch(),
          usage: await deploy.deployUsage(),
          studioUrl,
          uploadUrl: `${studioUrl}/api/site/upload`,
          hookUrl: `${studioUrl}/api/hooks/github`,
          workflowYaml: buildWorkflowYaml(studioUrl),
          curlSnippet: buildCurlSnippet(studioUrl)
        });
      }
      if (pathname === '/api/deploy/keys' && method === 'GET') return sendJson(res, 200, { keys: await deploy.listKeys() });
      if (pathname === '/api/deploy/keys' && method === 'POST') {
        const body = await readJsonBody(req, 4096);
        return sendJson(res, 201, await deploy.createKey({ label: body.label, ttlDays: body.ttlDays ?? 90 }));
      }
      const keyMatch = pathname.match(/^\/api\/deploy\/keys\/([A-Za-z0-9_-]{1,64})$/);
      if (keyMatch && method === 'DELETE') return sendJson(res, 200, await deploy.revokeKey(keyMatch[1]));
      if (pathname === '/api/deploy/watch' && method === 'GET') return sendJson(res, 200, { watch: await deploy.getWatch(), hookUrl: `${studioUrl}/api/hooks/github` });
      if (pathname === '/api/deploy/watch' && method === 'PUT') {
        const body = await readJsonBody(req, 4096);
        return sendJson(res, 200, { ...(await deploy.setWatch(body)), hookUrl: `${studioUrl}/api/hooks/github` });
      }
      if (pathname === '/api/deploy/watch' && method === 'DELETE') return sendJson(res, 200, await deploy.removeWatch());
      if (pathname === '/api/deploy/watch/secret' && method === 'POST') {
        return sendJson(res, 200, { ...(await deploy.regenerateSecret()), hookUrl: `${studioUrl}/api/hooks/github` });
      }
      return sendJson(res, 404, { error: 'API route not found' });
    }

    // ---- Sharing (owner cookie session only) ----
    if (pathname === '/api/share' || pathname.startsWith('/api/share/')) {
      if (!session.isOwnerBrowser) return ownerOnly('Share links');

      if (pathname === '/api/share' && method === 'GET') {
        return sendJson(res, 200, {
          mode: config.shareMode,
          siteOrigin: siteBase(req),
          publicSiteUrl: publicSiteUrl(req),
          previewUrl: previewUrl(req, session),
          links: await share.listLinks(bases(req))
        });
      }
      if (pathname === '/api/share/preview' && method === 'GET') {
        return sendJson(res, 200, { url: previewUrl(req, session) });
      }
      if (pathname === '/api/share/links' && method === 'POST') {
        const body = await readJsonBody(req);
        const link = await share.createLink(
          { label: body.label, ttlDays: body.ttlDays, revibe: body.revibe === true },
          bases(req)
        );
        return sendJson(res, 201, { link });
      }
      const linkMatch = pathname.match(/^\/api\/share\/links\/([A-Za-z0-9_-]{1,64})$/);
      if (linkMatch && method === 'DELETE') {
        return sendJson(res, 200, await share.revokeLink(linkMatch[1]));
      }
      return sendJson(res, 404, { error: 'API route not found' });
    }

    // ---- First-run owner claim ----
    if (pathname === '/api/owner' && method === 'GET') {
      const status = await owner.getStatus();
      // Only prompt the signed-in owner, and only when there is an App ID sign-in to set up. With passkeys the address is
      // needed only to tell people apart in hosted tools.
      return sendJson(res, 200, {
        email: status.email,
        claimable: status.claimable && Boolean(session.isOwnerBrowser) && (passkeyMode ? siteAuthEnabled && session.method === 'passkey' : auth.isAppIdConfigured),
        ...(passkeyMode ? { signinMethod: 'passkey' } : {})
      });
    }
    if (pathname === '/api/owner/claim' && method === 'POST') {
      if (!session.isOwnerBrowser) return ownerOnly('Studio ownership');
      const body = await readJsonBody(req);
      return sendJson(res, 200, await owner.claim(body.email));
    }

    if (passkeyMode && (pathname === '/api/passkeys' || pathname.startsWith('/api/passkeys/'))) {
      if (!session.isOwnerBrowser) return ownerOnly('Passkeys');
      return handlePasskeys(req, res, session, pathname, method);
    }

    if (pathname === '/api/mcp' && method === 'GET') {
      return sendJson(
        res,
        405,
        { error: 'Use POST /api/mcp with JSON-RPC 2.0 (Streamable HTTP MCP)' },
        { Allow: 'POST' }
      );
    }

    if (pathname === '/api/mcp' && method === 'POST') {
      const rpcBody = await readJsonBody(req);
      const mcpResult = await mcpHandler.handle(rpcBody, req, session);
      if (mcpResult.body === null) {
        res.writeHead(mcpResult.status || 202, { 'Cache-Control': 'no-store' });
        res.end();
        return;
      }
      return sendJson(res, mcpResult.status || 200, mcpResult.body);
    }

    if (pathname === '/api/site' && method === 'GET') {
      const { manifest, files } = await storage.getAllLiveFiles();
      const contents = {};
      for (const f of manifest.files) {
        const buf = files.get(f.path);
        if (buf && f.editable) {
          contents[f.path] = buf.toString('utf8');
        }
      }
      return sendJson(res, 200, {
        manifest,
        contents,
        siteUrl: previewUrl(req, session),
        publicSiteUrl: publicSiteUrl(req),
        shareMode: config.shareMode,
        siteOrigin: siteBase(req),
        sitePath: '/site/'
      });
    }

    if (pathname === '/api/site/upload' && method === 'POST') {
      const body = await readJsonBody(req);
      const fileName = String(body.fileName || '').trim();
      const base64Data = String(body.dataBase64 || '').trim();
      if (!fileName || !base64Data) {
        return sendJson(res, 400, { error: 'fileName and dataBase64 are required' });
      }

      const rawBuf = Buffer.from(base64Data, 'base64');
      const lower = fileName.toLowerCase();
      let manifest;

      let dataBackupFound = false;
      if (lower.endsWith('.zip')) {
        const extracted = extractZip(rawBuf);
        dataBackupFound = stripDataBackup(extracted);
        manifest = await storage.saveSiteFiles(extracted, {
          source: 'zip-upload',
          summary: `Uploaded ZIP bundle (${fileName})`,
          actor
        });
      } else if (lower.endsWith('.html') || lower.endsWith('.htm')) {
        manifest = await storage.saveSiteFiles(new Map([['index.html', rawBuf]]), {
          source: 'html-upload',
          summary: `Uploaded ${fileName}`,
          actor
        });
      } else {
        manifest = await storage.updateSingleFile(fileName, rawBuf, `Uploaded asset ${fileName}`, { actor });
      }

      return sendJson(res, 200, {
        ok: true,
        manifest,
        ...designFields(manifest),
        ...(dataBackupFound
          ? { dataBackupFound: true, dataNote: 'This ZIP has a data backup (_vibes/data.json). It was not published; restore it from the Data panel if you want it.' }
          : {})
      });
    }

    if (pathname === '/api/site/file' && method === 'GET') {
      // Raw bytes of one live file (images and fonts included), so agents can back up and round-trip any file
      // without going through the preview link.
      let safe;
      try {
        safe = sanitizeRelativePath(url.searchParams.get('path') || '');
      } catch {
        return sendJson(res, 400, { error: 'A valid path is required, for example ?path=index.html' });
      }
      const buf = await storage.getLiveFile(safe);
      if (!buf) return sendJson(res, 404, { error: `No live file at ${safe}` });
      res.writeHead(200, {
        'Content-Type': getMimeType(safe),
        'Content-Length': buf.length,
        'Content-Disposition': `attachment; filename="${path.posix.basename(safe).replace(/["\\\r\n]/g, '_')}"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Content-SHA256': crypto.createHash('sha256').update(buf).digest('hex') // `baseSha` for a save that mustn't overwrite newer work
      });
      return res.end(buf);
    }

    if (pathname === '/api/site/file' && method === 'PUT') {
      const body = await readJsonBody(req);
      const filePath = String(body.path || '').trim();
      if (!filePath || typeof body.content !== 'string') {
        return sendJson(res, 400, { error: 'path and string content are required' });
      }
      // Optional: save only if the file still has this SHA-256 (null: only if there's no such file). Without it, always save.
      const { baseSha } = body;
      if (!isBaseSha(baseSha)) return sendJson(res, 400, { error: BASE_SHA_HELP });
      const manifest = await storage.updateSingleFile(filePath, Buffer.from(body.content, 'utf8'), body.summary, { actor: editActor(body), baseSha });
      return sendJson(res, 200, { ok: true, manifest, ...designFields(manifest) });
    }

    // Several files in one save and one version: all of them, or (a refused `baseSha`, the Carbon check) none.
    if (pathname === '/api/site/files' && method === 'PUT') {
      const body = await readJsonBody(req);
      const list = Array.isArray(body.files) ? body.files : [];
      if (!list.length || list.length > MAX_ZIP_FILES) return sendJson(res, 400, { error: `files must be a list of 1 to ${MAX_ZIP_FILES} { path, content, baseSha? }` });
      const files = [];
      for (const f of list) {
        const filePath = String(f?.path || '').trim();
        if (!filePath || !(typeof f.content === 'string' || f.content === null)) {
          return sendJson(res, 400, { error: 'Each file needs a path, and string content (or null to delete it)' });
        }
        if (!isBaseSha(f.baseSha)) return sendJson(res, 400, { error: `${filePath}: ${BASE_SHA_HELP}` });
        files.push({ path: filePath, content: f.content === null ? null : Buffer.from(f.content, 'utf8'), baseSha: f.baseSha });
      }
      const manifest = await storage.updateFiles(files, body.summary, { actor: editActor(body) });
      return sendJson(res, 200, { ok: true, manifest, ...designFields(manifest) });
    }

    if (pathname === '/api/site/file' && method === 'DELETE') {
      const targetPath = url.searchParams.get('path') || '';
      const manifest = await storage.deleteSingleFile(targetPath, { actor });
      return sendJson(res, 200, { ok: true, manifest });
    }

    // The watsonx.ai project behind the AI assistant: how it is, adding its owner, and deleting it before an undeploy.
    if (pathname === '/api/ai-project') {
      if (!session.isOwnerBrowser) return ownerOnly('The AI project');
      // Who may be offered a place in the project: the signed-in owner, with an address Google or the company vouches for,
      // or the one this deployment was set up with. Not a launch link, and not an address typed into the studio.
      const real = (session.method === 'passkey' && Boolean(config.adminEmail) && session.email === config.adminEmail) || session.method === 'appid-oidc' && (['google', 'saml'].includes(session.idp) || (Boolean(config.adminEmail) && session.email === config.adminEmail));
      const person = real && session.email === (await auth.getOwnerEmail()) ? { email: session.email } : null;
      if (method === 'GET') return sendJson(res, 200, { project: await watsonxProject.status(person) });
      if (method === 'POST') {
        if (!person && passkeyMode) return sendJson(res, 403, { error: 'Set admin_email to your IBM Cloud email in IBM Cloud Projects and deploy, then sign in with your passkey and try again.' });
        if (!person) return sendJson(res, 403, { error: 'Sign in to the studio as its owner first (with Google, if you typed your address into the studio yourself).' });
        return sendJson(res, 200, await watsonxProject.addMe(person));
      }
      if (method === 'DELETE') return sendJson(res, 200, await watsonxProject.remove());
      return sendJson(res, 405, { error: 'Method not allowed' });
    }

    if (pathname === '/api/site/reset' && method === 'POST') {
      const manifest = await storage.saveSiteFiles(
        new Map([['index.html', Buffer.from(storage.getInitialHtml(), 'utf8')]]),
        { source: 'starter-reset', summary: 'Reset workspace to initial template', actor }
      );
      return sendJson(res, 200, { ok: true, manifest });
    }

    if (pathname === '/api/site/export' && method === 'GET') {
      const format = (url.searchParams.get('format') || 'zip').toLowerCase();
      const { files } = await storage.getAllLiveFiles();
      if (format === 'html') {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Disposition': 'attachment; filename="enterprise-vibes-site.html"',
          'Cache-Control': 'no-store'
        });
        res.end(files.get('index.html') || Buffer.from('', 'utf8'));
        return;
      }
      const bundle = new Map(files);
      // Owner exports include the Vibes Data backup (agent tokens get site files only, like the Revibe bundle).
      if (data.enabled && session.isOwnerBrowser && url.searchParams.get('data') !== '0') {
        const backup = await data.exportAll(ownerPrincipal(session));
        bundle.set(DATA_BACKUP_PATH, Buffer.from(JSON.stringify(backup, null, 2), 'utf8'));
      }
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Disposition': 'attachment; filename="enterprise-vibes-bundle.zip"',
        'Cache-Control': 'no-store'
      });
      res.end(createZip(bundle));
      return;
    }

    // ---- Invited colleagues (owner browser only) ----
    if (pathname === '/api/users' || pathname.startsWith('/api/users/')) {
      if (!session.isOwnerBrowser) return ownerOnly('People');
      if (pathname === '/api/users' && method === 'GET') return sendJson(res, 200, await users.list());
      if (pathname === '/api/users' && method === 'POST') {
        const body = await readJsonBody(req, 4096);
        return sendJson(res, 201, await users.invite(body.email, req, session));
      }
      if (pathname === '/api/users/resend' && method === 'POST') {
        const body = await readJsonBody(req, 4096);
        return sendJson(res, 200, await users.resend(body.email, req, session));
      }
      if (pathname === '/api/users' && method === 'DELETE') {
        return sendJson(res, 200, await users.remove(url.searchParams.get('email') || ''));
      }
      return sendJson(res, 404, { error: 'API route not found' });
    }

    // ---- Vibes Data management (owner browser only; agents use the MCP data tools) ----
    if (pathname === '/api/data' || pathname.startsWith('/api/data/')) {
      if (!session.isOwnerBrowser) return ownerOnly('Vibes Data');
      if (pathname === '/api/data' && method === 'GET') {
        return sendJson(res, 200, {
          enabled: data.enabled,
          endpoint: data.enabled ? `${siteBase(req)}/_data/` : null,
          accessModes: ACCESS_MODES.map((name) => ({ name, description: ACCESS_DESCRIPTIONS[name] })),
          maxCollections: MAX_COLLECTIONS,
          maxDocBytes: MAX_DOC_BYTES,
          collections: data.enabled ? await data.listCollections(ownerPrincipal(session)) : []
        });
      }
      if (!data.enabled) return sendJson(res, 404, { error: 'Vibes Data is not enabled for this deployment.' });
      const p = ownerPrincipal(session);
      if (pathname === '/api/data/export' && method === 'GET') {
        const backup = await data.exportAll(p);
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': 'attachment; filename="data.json"',
          'Cache-Control': 'no-store'
        });
        res.end(JSON.stringify(backup, null, 2));
        return;
      }
      if (pathname === '/api/data/import' && method === 'POST') {
        const body = await readJsonBody(req);
        return sendJson(res, 200, await data.importAll(p, parseDataBackupUpload(body)));
      }
      const ruleMatch = pathname.match(/^\/api\/data\/rules\/([^/]+)$/);
      if (ruleMatch && method === 'PUT') {
        const body = await readJsonBody(req, 4096);
        return sendJson(res, 200, { ok: true, rule: await data.putRule(p, ruleMatch[1], body) });
      }
      const colMatch = pathname.match(/^\/api\/data\/collections\/([^/]+)$/);
      if (colMatch && method === 'DELETE') return sendJson(res, 200, await data.deleteCollection(p, colMatch[1]));
      const docsMatch = pathname.match(/^\/api\/data\/collections\/([^/]+)\/docs$/);
      if (docsMatch && method === 'GET') {
        const q = Object.fromEntries(['sort', 'order', 'limit', 'bookmark'].map((k) => [k, url.searchParams.get(k) ?? undefined]));
        return sendJson(res, 200, await data.list(p, docsMatch[1], q));
      }
      const docMatch = pathname.match(/^\/api\/data\/collections\/([^/]+)\/docs\/([^/]+)$/);
      if (docMatch && method === 'DELETE') return sendJson(res, 200, await data.remove(p, docMatch[1], docMatch[2]));
      return sendJson(res, 404, { error: 'API route not found' });
    }

    if (pathname === '/api/site/versions' && method === 'GET') {
      return sendJson(res, 200, { versions: await storage.listVersions() });
    }

    const versionMatch = pathname.match(/^\/api\/site\/versions\/([a-zA-Z0-9_-]+)$/);
    if (versionMatch && method === 'GET') {
      return sendJson(res, 200, { version: await storage.getVersion(versionMatch[1]) });
    }

    const versionFileMatch = pathname.match(/^\/api\/site\/versions\/([a-zA-Z0-9_-]+)\/file$/);
    if (versionFileMatch && method === 'GET') {
      const { meta, buf } = await storage.readVersionFile(versionFileMatch[1], url.searchParams.get('path') || '');
      if (!meta.editable) {
        return sendJson(res, 415, { error: `${meta.path} is not a text file, so it can't be compared line by line.` });
      }
      return sendJson(res, 200, { path: meta.path, content: buf.toString('utf8') });
    }

    const pinMatch = pathname.match(/^\/api\/site\/versions\/([a-zA-Z0-9_-]+)\/pin$/);
    if (pinMatch && method === 'POST') {
      const body = await readJsonBody(req);
      const versions = await storage.setVersionPinned(pinMatch[1], body.pinned !== false);
      return sendJson(res, 200, { ok: true, versions });
    }

    const restoreMatch = pathname.match(/^\/api\/site\/versions\/([a-zA-Z0-9_-]+)\/restore$/);
    if (restoreMatch && method === 'POST') {
      const body = await readJsonBody(req);
      const restorePath = typeof body.path === 'string' && body.path.trim() ? body.path.trim() : undefined;
      const manifest = await storage.restoreVersion(restoreMatch[1], { path: restorePath, actor });
      return sendJson(res, 200, { ok: true, manifest });
    }

    if (pathname === '/api/vibe' && method === 'POST') {
      if (!session.isOwnerBrowser) {
        return sendJson(res, 403, { error: 'Browser owner session required for watsonx.ai Vibe Assistant' });
      }
      const body = await readJsonBody(req);
      const result = await watsonx.generateEdit({
        prompt: body.prompt,
        filePath: typeof body.filePath === 'string' && body.filePath ? body.filePath : 'index.html',
        fileContent: typeof body.fileContent === 'string' ? body.fileContent : '',
        modelId: body.modelId,
        template: typeof body.template === 'string' ? body.template : undefined,
        attachments: body.attachments,
        problems: body.problems,
        part: body.part
      });
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/posture' && method === 'GET') {
      return sendJson(res, 200, await buildPosture(req, session));
    }

    // ---- Carbon design system (read-only helpers; writes are checked in storage) ----
    if (pathname === '/api/carbon/templates' && method === 'GET') {
      return sendJson(res, 200, { designSystem: config.designSystem, version: CARBON_VERSION, templates: listCarbonTemplates() });
    }
    const carbonTemplateMatch = pathname.match(/^\/api\/carbon\/templates\/([a-z0-9-]{1,40})$/);
    if (carbonTemplateMatch && method === 'GET') {
      const template = getCarbonTemplate(carbonTemplateMatch[1]);
      if (!template) return sendJson(res, 404, { error: 'Unknown Carbon template' });
      return sendJson(res, 200, template);
    }
    if (pathname === '/api/carbon/validate' && method === 'POST') {
      const body = await readJsonBody(req);
      if (typeof body.html !== 'string') return sendJson(res, 400, { error: 'html (string) is required' });
      return sendJson(res, 200, validateCarbon(body.html, {
        mode: config.designEnforcement === 'enforce' ? 'enforce' : 'report',
        fragment: body.fragment === true
      }));
    }

    return sendJson(res, 404, { error: 'API route not found' });
  }

  /** Whether a large upload comes from someone with a key or a session. What they may do is checked once it's here. */
  async function knownSender(req) {
    const bearer = String(req.headers.authorization || '').match(/^\s*bearer\s+(.+?)\s*$/i)?.[1];
    if (bearer?.startsWith(DEPLOY_KEY_PREFIX)) return Boolean(await deploy.authenticate(bearer));
    return auth.knows(req);
  }

  async function handleRequest(req, res) {
    beginRequest(req, res);
    let pathname = '/';
    try {
      let url;
      try {
        url = requestUrl(req);
      } catch {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Bad request');
        return;
      }
      pathname = url.pathname;
      const method = String(req.method || 'GET').toUpperCase();
      // Everything a changing request sends arrives before anyone asks who sent it, or whether they still may (request.js).
      const limit = bodyLimit(pathname, config);
      if (limit !== null && !['GET', 'HEAD', 'OPTIONS'].includes(method)) await settleBody(req, { limit, known: () => knownSender(req) });
      if (config.appRole === 'site') {
        await handleSiteRole(req, res, url, method);
      } else {
        await handleStudioRole(req, res, url, method);
      }
    } catch (err) {
      const info = publicErrorInfo(err);
      if (info.status >= 500 && err?.code !== 'busy') {
        logError(`Request failed: ${req.method} ${pathname}`, err);
      }
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (err?.retryAfterSec) res.setHeader('Retry-After', String(err.retryAfterSec));
      if (pathname.startsWith('/api/')) {
        // IBM Cloud is down (IAM or Object Storage): the plain message and the status link, with the upstream status.
        const outage = err?.code === 'saved_not_live' ? null : asOutage(err, 'the studio'); // that one says what became of the save
        if (outage) {
          return sendJson(res, 503, { error: outage.message, code: OUTAGE_CODE, outage: true, statusUrl: IBM_STATUS_URL, upstream: { ...outage.upstream } });
        }
        // Carbon enforce mode: 422 carries the violations so the studio/agent can fix them.
        const design = err?.designReport && info.status === 422 ? { designReport: err.designReport } : {};
        const changed = ['file_changed', 'saved_not_live'].includes(err?.code) ? { code: err.code } : {};
        return sendJson(res, info.status, { error: info.message, ...design, ...changed });
      }
      const down = asOutage(err, 'the studio');
      if (down && wantsPage(req)) return sendOutagePage(req, res, down, pathname);
      if (down) {
        res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end("IBM Cloud isn't responding right now. Try again in a few minutes.");
      }
      if (pathname.startsWith('/auth/')) {
        return sendPage(res, info.status, {
          title: 'Something went wrong',
          messageHtml: escapeHtml(info.message),
          actions: [{ href: '/auth/login', label: 'Sign in' }]
        });
      }
      res.writeHead(info.status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(info.message);
    }
  }

  const server = http.createServer(SERVER_OPTIONS, (req, res) => {
    handleRequest(req, res).catch((err) => {
      logError('Unhandled request failure', err);
      try {
        if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Internal server error');
      } catch {
        res.destroy();
      }
    });
  });

  // The whole request, body included: a little more than settleBody() waits (request.js).
  server.requestTimeout = BODY_TIMEOUT_MS + 10_000;

  return { server, config, storage, auth, iamClient, watsonx, share, owner, deploy, passkeys };
}
