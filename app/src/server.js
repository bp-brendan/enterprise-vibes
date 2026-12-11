import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { buildAgentGuideMarkdown, buildBobSkillMarkdown, buildLlmsTxt, buildMcpClientConfig } from './agent-guide.js';
import { createAuthManager } from './auth.js';
import { CARBON_VERSION, designFields, getCarbonTemplate, listCarbonTemplates, validateCarbon } from './carbon/index.js';
import { loadConfig } from './config.js';
import { httpError, logError, publicErrorInfo } from './errors.js';
import { createIamClient } from './iam.js';
import { createMcpHandler } from './mcp.js';
import { createOwnerManager } from './owner.js';
import { createShareManager } from './share.js';
import { createStorage } from './storage.js';
import { createWatsonxClient } from './watsonx.js';
import {
  ALLOWED_EXTENSIONS,
  MAX_UPLOAD_BODY_BYTES,
  createZip,
  extractZip,
  getMimeType,
  sanitizeRelativePath
} from './zip.js';

const MAX_FORM_BODY = 8 * 1024;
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
  main{width:min(520px,100%);background:#262626;border:1px solid #393939;border-top:3px solid #0f62fe;padding:2rem}
  .brand{font-size:.75rem;letter-spacing:.08em;text-transform:uppercase;color:#a56eff;font-weight:600;margin-bottom:.75rem}
  h1{font-size:1.5rem;font-weight:500;margin:0 0 .75rem} p{color:#c6c6c6;line-height:1.55;margin:0 0 1.25rem}
  code{font-family:'IBM Plex Mono',monospace;background:#161616;padding:.1rem .3rem}
  .btn{display:inline-block;border:0;background:#0f62fe;color:#fff;padding:.8rem 1.2rem;font-size:.9rem;text-decoration:none;cursor:pointer;font-family:inherit}
  .btn:hover{background:#0353e9} .actions{display:flex;gap:.75rem;flex-wrap:wrap}`;

/** Small self-contained HTML page (no script) for browser-facing errors and confirmations. */
function renderPage({ title, heading, messageHtml, actions = [], formHtml = '' }) {
  const actionHtml = actions
    .map((a) => `<a class="btn" href="${escapeHtml(a.href)}">${escapeHtml(a.label)}</a>`)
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
<div class="brand">Enterprise Vibes Clubhouse</div>
<h1>${escapeHtml(heading || title)}</h1>
<p>${messageHtml}</p>
${formHtml}
${actionHtml ? `<div class="actions">${actionHtml}</div>` : ''}
</main>
</body>
</html>
`;
}

function sendPage(res, status, page, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex, nofollow',
    ...extraHeaders
  });
  res.end(renderPage(page));
}

async function readBodyBuffer(req, maxBytes = MAX_UPLOAD_BODY_BYTES) {
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw httpError(413, 'Request payload exceeds maximum allowed size');
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw httpError(413, 'Request payload exceeds maximum allowed size');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function isJsonContentType(req) {
  return /^application\/json\s*(;|$)/i.test(String(req.headers['content-type'] || '').trim());
}

async function readJsonBody(req) {
  if (!isJsonContentType(req)) {
    throw httpError(415, 'Content-Type must be application/json');
  }
  const buf = await readBodyBuffer(req);
  if (buf.length === 0) return {};
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch {
    throw httpError(400, 'Invalid JSON request body');
  }
}

async function readFormBody(req) {
  const buf = await readBodyBuffer(req, MAX_FORM_BODY);
  return new URLSearchParams(buf.toString('utf8'));
}

function isHttpsRequest(req, config) {
  if (config.publicBaseUrl.startsWith('https://')) return true;
  const xfProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return xfProto === 'https';
}

function studioCsp(config) {
  const frameSrc = ["'self'", 'blob:', config.siteOrigin].filter(Boolean).join(' ');
  return `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; frame-src ${frameSrc}; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self';`;
}

function siteCsp(config, { sandbox }) {
  let frameAncestors = "'self'";
  if (config.appRole === 'site') {
    // Only the studio may frame hosted pages (preview + Revibe). If its origin is unknown (CE_SUBDOMAIN /
    // CE_DOMAIN missing), deny cross-origin framing; any origin is allowed only for local development.
    if (config.studioOrigin) frameAncestors = `'self' ${config.studioOrigin}`;
    else if (config.storageMode === 'local') frameAncestors = '*';
  }
  const base = `default-src 'self' https: data: blob:; script-src 'self' 'unsafe-inline' https:; style-src 'self' 'unsafe-inline' https:; img-src 'self' data: blob: https:; frame-ancestors ${frameAncestors};`;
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

/** Parses the request target without ever trusting the Host header. */
function parseRequestUrl(rawUrl) {
  const raw = String(rawUrl || '/');
  if (raw.startsWith('/')) return new URL(`http://localhost${raw}`);
  const abs = new URL(raw); // absolute-form (proxy style) request targets
  return new URL(`http://localhost${abs.pathname}${abs.search}`);
}

export function createApp(overrides = {}, deps = {}) {
  const config = { ...loadConfig(), ...overrides };
  if (overrides.shareMode === undefined && overrides.publicHostedSite !== undefined) {
    config.shareMode = overrides.publicHostedSite ? 'public' : 'private';
  }
  if (!['public', 'link', 'private'].includes(config.shareMode)) config.shareMode = 'link';
  config.publicHostedSite = config.shareMode === 'public';
  config.appRole = config.appRole === 'site' ? 'site' : 'studio';
  config.siteOrigin = String(config.siteOrigin || '').replace(/\/+$/, '');
  config.studioOrigin = String(config.studioOrigin || '').replace(/\/+$/, '');

  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  const iamClient = deps.iamClient || createIamClient(config, { fetchImpl });
  const storage = deps.storage || createStorage(config, { iamClient, fetchImpl });
  const watsonx = deps.watsonx || createWatsonxClient(config, { iamClient, storage, fetchImpl });
  const auth = deps.auth || createAuthManager(config, { storage, fetchImpl });
  const share = deps.share || createShareManager(config, { storage });
  const owner = deps.owner || createOwnerManager(config, { storage, auth, iamClient, fetchImpl });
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

  function previewUrl(req) {
    return `${siteBase(req)}/s/${share.createPreviewToken()}/`;
  }

  function publicSiteUrl(req) {
    return config.shareMode === 'public' ? `${siteBase(req)}/` : null;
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
        singleUserLocked: Boolean(await auth.getOwnerEmail()),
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
        mcpEndpointEnabled: true
      },
      storage: {
        mode: storage.mode,
        cosBucket: config.cosBucket || null
      },
      // Design-system mode (DESIGN_SYSTEM / DESIGN_ENFORCEMENT, set in IBM Cloud Projects).
      designSystem: config.designSystem === 'carbon' ? 'carbon' : 'none',
      designEnforcement: config.designSystem === 'carbon' ? config.designEnforcement : 'off',
      carbon: config.designSystem === 'carbon' ? { version: CARBON_VERSION, assetBase: `/_carbon/${CARBON_VERSION}` } : null,
      watsonx: {
        enabled: config.watsonxEnabled,
        mockMode: config.watsonxMock || !config.watsonxProjectId,
        projectId: config.watsonxProjectId || null,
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
    getSiteUrl: previewUrl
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
   */
  async function serveSiteFile(req, res, rawRel, { sandbox = false, shared = false } = {}) {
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
      'Cache-Control': shared ? 'private, no-cache' : 'no-cache',
      ...robotsHeaders
    }, data, servedPath);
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
    const resolved = await share.resolveToken(token, { kinds: ['link', 'preview'] });
    if (!resolved) {
      sendLinkInvalid(res);
      return;
    }
    return serveSiteFile(req, res, m[2].slice(1), { sandbox, shared: true });
  }

  // ---------------- APP_ROLE=site ----------------
  async function handleSiteRole(req, res, url, method) {
    const pathname = url.pathname;
    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method not allowed');
      return;
    }
    if (pathname === '/healthz') {
      return sendJson(res, 200, { status: 'ok', service: 'enterprise-vibes-site' });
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
      return sendRedirect(res, `${previewUrl(req)}${rel}${url.search}`, { 'Referrer-Policy': 'no-referrer' });
    }
    // Single-origin fallback: always sandboxed (opaque origin, no access to studio cookies/APIs).
    if (config.shareMode !== 'public') {
      const session = await auth.getSession(req);
      if (!session) return sendRedirect(res, '/studio');
    }
    return serveSiteFile(req, res, rel, { sandbox: true, shared: config.shareMode !== 'public' });
  }

  function bootstrapUsedMessage() {
    return 'This one-time launch link has already been used, so it cannot sign you in again. ' +
      'Sign in instead: with Google if you use Google for IBM Cloud, or with your email and password. ' +
      'No password yet? Use <em>Email me a link to set my password</em> on the sign-in page, or the ' +
      '<code>admin_initial_password</code> output from your IBM Cloud Projects deployment. ' +
      'If sign-in was never set up (no owner email), set <code>rotate_bootstrap_token</code> to a new value in ' +
      'IBM Cloud Projects and deploy: that issues a fresh <code>studio_launch_url</code>.';
  }

  function sendBootstrapFailure(res, result) {
    const map = {
      used: { title: 'Launch link already used', messageHtml: bootstrapUsedMessage() },
      invalid: {
        title: 'Launch link not valid',
        messageHtml: 'This launch link is not valid. Copy the <code>studio_launch_url</code> output from IBM Cloud Projects again, or sign in with App ID.'
      },
      disabled: {
        title: 'Launch link not enabled',
        messageHtml: 'The one-time launch link is not enabled for this studio. Sign in instead.'
      }
    };
    const page = map[result.code] || { title: 'Sign-in failed', messageHtml: escapeHtml(result.reason) };
    sendPage(res, result.status || 400, { ...page, actions: [{ href: '/auth/login', label: 'Sign in' }] }, {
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
    if (pathname === '/auth/bootstrap' && method === 'GET') {
      const token = url.searchParams.get('token') || '';
      const check = await auth.checkBootstrapToken(token);
      if (!check.ok) return sendBootstrapFailure(res, check);
      // Do NOT consume on GET: link-preview bots and scanners would burn the one-time link.
      return sendPage(
        res,
        200,
        {
          title: 'Open your studio',
          messageHtml:
            'This one-time launch link signs you in to your Enterprise Vibes Clubhouse studio. It works once; after that, sign in with IBM Cloud App ID.',
          formHtml: `<form method="post" action="/auth/bootstrap"><input type="hidden" name="token" value="${escapeHtml(token)}" /><button class="btn" type="submit">Continue to studio</button></form>`
        },
        { 'Referrer-Policy': 'no-referrer' }
      );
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
      if (!result.ok) return sendBootstrapFailure(res, result);
      const cookie = auth.buildSessionCookieHeader(result.session, isHttpsRequest(req, config));
      return sendRedirect(res, '/studio', { 'Set-Cookie': cookie, 'Referrer-Policy': 'no-referrer' }, 303);
    }

    if (pathname === '/auth/login' && method === 'GET') {
      const isHttps = isHttpsRequest(req, config);
      const problem = auth.isAppIdConfigured ? await auth.getOidcConfigProblem() : null;
      if (problem) {
        return sendPage(res, 503, { title: 'Sign-in not set up yet', messageHtml: escapeHtml(problem) });
      }
      const login = await auth.createOidcLogin(req, isHttps);
      if (login) {
        return sendRedirect(res, login.url, { 'Set-Cookie': login.cookie });
      }
      if (await auth.getSession(req)) {
        return sendRedirect(res, '/studio');
      }
      return serveStaticPublic(req, res, 'login.html', 'text/html; charset=utf-8');
    }

    if (pathname === '/auth/callback' && method === 'GET') {
      const isHttps = isHttpsRequest(req, config);
      const clearOidc = auth.buildClearOidcCookieHeader(isHttps);
      const retry = [{ href: '/auth/login', label: 'Sign in again' }];
      if (url.searchParams.get('error')) {
        return sendPage(
          res,
          400,
          { title: 'Sign-in cancelled', messageHtml: 'IBM Cloud App ID did not complete the sign-in.', actions: retry },
          { 'Set-Cookie': clearOidc }
        );
      }
      const code = url.searchParams.get('code') || '';
      const state = url.searchParams.get('state') || '';
      if (!code || !state) {
        return sendPage(
          res,
          400,
          { title: 'Sign-in failed', messageHtml: 'The sign-in response was incomplete. Please try again.', actions: retry },
          { 'Set-Cookie': clearOidc }
        );
      }
      const result = await auth.handleOidcCallback(req, code, state);
      if (!result.ok) {
        return sendPage(
          res,
          result.status || 400,
          { title: 'Sign-in failed', messageHtml: escapeHtml(result.reason), actions: retry },
          { 'Set-Cookie': clearOidc }
        );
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
      const askAgain = [{ href: '/auth/login', label: 'Go to sign-in' }];
      const failurePage = (reason) => {
        const pages = {
          invalid: {
            title: 'This link has expired',
            messageHtml:
              'This set-password link has expired or was already used. On the sign-in page, use <em>Email me a link to set my password</em> to get a new one.'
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
          'Choose a password for your Enterprise Vibes Clubhouse studio. Use at least 8 characters; a long passphrase is best.',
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
      const session = await auth.getSession(req);
      if (session && session.method !== 'local-dev') {
        await auth.logout();
      }
      const clearCookie = auth.buildClearCookieHeader(isHttpsRequest(req, config));
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': clearCookie });
    }

    if (pathname === '/api/auth/status' && method === 'GET') {
      const session = await auth.getSession(req);
      return sendJson(res, 200, {
        authenticated: Boolean(session),
        session: session ? { email: session.email, method: session.method } : null,
        appIdConfigured: auth.isAppIdConfigured,
        bootstrapConfigured: auth.isBootstrapConfigured,
        ownerSignin: auth.ownerSignin,
        passwordEmail: auth.isAppIdConfigured && owner.passwordEmailEnabled && owner.managementConfigured
      });
    }

    // 5. Public studio static assets (CSS/JS needed for login/studio shell; APIs stay strictly gated)
    if (isRead) {
      const staticAssets = {
        '/studio.css': ['studio.css', 'text/css; charset=utf-8'],
        '/studio.js': ['studio.js', 'application/javascript; charset=utf-8'],
        '/revibe.js': ['revibe.js', 'application/javascript; charset=utf-8'],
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
        return serveStaticPublic(req, res, 'login.html', 'text/html; charset=utf-8');
      }
      return serveStaticPublic(req, res, 'studio.html', 'text/html; charset=utf-8');
    }

    // 7a. Public Revibe API (matched BEFORE the /api auth gate)
    if (pathname.startsWith('/api/public/revibe/') && isRead) {
      return handlePublicRevibeApi(req, res, url);
    }

    // 7. Authenticated Studio & Agent APIs
    if (pathname.startsWith('/api/')) {
      return handleApi(req, res, url, method);
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  }

  async function handleApi(req, res, url, method) {
    const pathname = url.pathname;
    const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(method);

    // MCP endpoint: reject cross-origin browsers for every auth type.
    if (pathname === '/api/mcp' && req.headers.origin !== undefined && !isSameOriginRequest(req)) {
      return sendJson(res, 403, { error: 'Cross-origin MCP requests are not allowed' });
    }

    const session = await auth.authenticateRequest(req);
    if (!session) {
      return sendJson(res, 401, { error: 'Authentication required' });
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
          hostedSiteUrl: pub || previewUrl(req)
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

    const revokeMatch = pathname.match(/^\/api\/agent\/tokens\/([a-zA-Z0-9_-]+)$/);
    if (revokeMatch && method === 'DELETE') {
      if (!session.isOwnerBrowser) return ownerOnly('Agent tokens');
      return sendJson(res, 200, await auth.revokeAgentToken(revokeMatch[1]));
    }

    // ---- Sharing (owner cookie session only) ----
    if (pathname === '/api/share' || pathname.startsWith('/api/share/')) {
      if (!session.isOwnerBrowser) return ownerOnly('Share links');

      if (pathname === '/api/share' && method === 'GET') {
        return sendJson(res, 200, {
          mode: config.shareMode,
          siteOrigin: siteBase(req),
          publicSiteUrl: publicSiteUrl(req),
          previewUrl: previewUrl(req),
          links: await share.listLinks(bases(req))
        });
      }
      if (pathname === '/api/share/preview' && method === 'GET') {
        return sendJson(res, 200, { url: previewUrl(req) });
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
      // Only prompt the signed-in owner, and only when there is an App ID sign-in to set up.
      return sendJson(res, 200, {
        email: status.email,
        claimable: status.claimable && Boolean(session.isOwnerBrowser) && auth.isAppIdConfigured
      });
    }
    if (pathname === '/api/owner/claim' && method === 'POST') {
      if (!session.isOwnerBrowser) return ownerOnly('Studio ownership');
      const body = await readJsonBody(req);
      return sendJson(res, 200, await owner.claim(body.email));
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
        siteUrl: previewUrl(req),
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

      if (lower.endsWith('.zip')) {
        const extracted = extractZip(rawBuf);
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

      return sendJson(res, 200, { ok: true, manifest, ...designFields(manifest) });
    }

    if (pathname === '/api/site/file' && method === 'PUT') {
      const body = await readJsonBody(req);
      const filePath = String(body.path || '').trim();
      if (!filePath || typeof body.content !== 'string') {
        return sendJson(res, 400, { error: 'path and string content are required' });
      }
      // The studio marks edits it applied from the AI assistant (owner only; agents are always "agent").
      const editActor =
        session.isOwnerBrowser && body.via === 'ai'
          ? { kind: 'ai', name: typeof body.model === 'string' ? body.model : 'watsonx.ai' }
          : actor;
      const manifest = await storage.updateSingleFile(filePath, Buffer.from(body.content, 'utf8'), body.summary, { actor: editActor });
      return sendJson(res, 200, { ok: true, manifest, ...designFields(manifest) });
    }

    if (pathname === '/api/site/file' && method === 'DELETE') {
      const targetPath = url.searchParams.get('path') || '';
      const manifest = await storage.deleteSingleFile(targetPath, { actor });
      return sendJson(res, 200, { ok: true, manifest });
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
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Disposition': 'attachment; filename="enterprise-vibes-bundle.zip"',
        'Cache-Control': 'no-store'
      });
      res.end(createZip(files));
      return;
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
        attachments: body.attachments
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

  async function handleRequest(req, res) {
    let pathname = '/';
    try {
      let url;
      try {
        url = parseRequestUrl(req.url);
      } catch {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Bad request');
        return;
      }
      pathname = url.pathname;
      const method = String(req.method || 'GET').toUpperCase();
      if (config.appRole === 'site') {
        await handleSiteRole(req, res, url, method);
      } else {
        await handleStudioRole(req, res, url, method);
      }
    } catch (err) {
      const info = publicErrorInfo(err);
      if (info.status >= 500) {
        logError(`Request failed: ${req.method} ${pathname}`, err);
      }
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (pathname.startsWith('/api/')) {
        // Carbon enforce mode: 422 carries the violations so the studio/agent can fix them.
        const design = err?.designReport && info.status === 422 ? { designReport: err.designReport } : {};
        return sendJson(res, info.status, { error: info.message, ...design });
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

  const server = http.createServer((req, res) => {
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

  return { server, config, storage, auth, iamClient, watsonx, share, owner };
}
