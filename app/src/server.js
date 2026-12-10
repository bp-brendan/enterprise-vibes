import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { buildAgentGuideMarkdown, buildBobSkillMarkdown, buildLlmsTxt, buildMcpClientConfig } from './agent-guide.js';
import { createAuthManager } from './auth.js';
import { loadConfig } from './config.js';
import { createIamClient } from './iam.js';
import { createMcpHandler } from './mcp.js';
import { createStorage } from './storage.js';
import { createWatsonxClient } from './watsonx.js';
import { createZip, extractZip, getMimeType, isTextExtension, sanitizeRelativePath } from './zip.js';

const MAX_JSON_BODY = 20 * 1024 * 1024; // 20 MB base64 uploads

function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(body);
}

function sendRedirect(res, location, extraHeaders = {}) {
  res.writeHead(302, {
    Location: location,
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end();
}

async function readBodyBuffer(req, maxBytes = MAX_JSON_BODY) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      const err = new Error('Request payload exceeds maximum allowed size');
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJsonBody(req) {
  const buf = await readBodyBuffer(req);
  if (buf.length === 0) return {};
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch {
    const err = new Error('Invalid JSON request body');
    err.statusCode = 400;
    throw err;
  }
}

function isHttpsRequest(req, config) {
  if (config.publicBaseUrl.startsWith('https://')) return true;
  const xfProto = (req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return xfProto === 'https';
}

function applySecurityHeaders(res, routeKind = 'studio') {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

  if (routeKind === 'site') {
    // Hosted user sites are isolated from studio APIs/cookies
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self' https: data: blob:; script-src 'self' 'unsafe-inline' https:; style-src 'self' 'unsafe-inline' https:; img-src 'self' data: blob: https:; frame-ancestors 'self';"
    );
  } else {
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; frame-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self';"
    );
  }
}

export function createApp(overrides = {}, deps = {}) {
  const config = { ...loadConfig(), ...overrides };
  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  const iamClient = deps.iamClient || createIamClient(config, { fetchImpl });
  const storage = deps.storage || createStorage(config, { iamClient, fetchImpl });
  const watsonx = deps.watsonx || createWatsonxClient(config, { iamClient, storage, fetchImpl });
  const auth = deps.auth || createAuthManager(config, { storage, fetchImpl });

  async function buildPosture(_req, session) {
    const trustedProfileReady = await iamClient.isTrustedProfileReady();
    const bootstrapConsumed = await storage.isBootstrapConsumed();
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
        singleUserLocked: Boolean(config.adminEmail),
        bootstrapOneTimeUsed: bootstrapConsumed,
        trustedProfileId: config.trustedProfileId || null,
        trustedProfileTokenMounted: trustedProfileReady,
        iamAuthMethod: iamClient.getAuthMethod(),
        cbrEnforcementMode: config.cbrEnforcementMode,
        publicHostedSite: config.publicHostedSite,
        sandboxedPreview: true,
        nonRootContainerUid: 1000,
        agentTokensActiveCount,
        mcpEndpointEnabled: true
      },
      storage: {
        mode: storage.mode,
        cosBucket: config.cosBucket || null
      },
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
    getBaseUrl: auth.getBaseUrl
  });

  async function serveStaticPublic(res, fileName, contentType) {
    const full = path.join(config.publicDir, fileName);
    const content = await fs.readFile(full);
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-cache'
    });
    res.end(content);
  }

  async function serveHostedSite(req, res, pathname) {
    if (!config.publicHostedSite && !auth.getSession(req)) {
      return sendRedirect(res, '/studio');
    }

    let relPath = pathname.replace(/^\/site\/?/, '');
    if (!relPath || relPath.endsWith('/')) {
      relPath = `${relPath}index.html`;
    }

    let safePath;
    try {
      safePath = sanitizeRelativePath(relPath);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Invalid path');
      return;
    }

    let data = await storage.getLiveFile(safePath);
    if (!data && !path.posix.extname(safePath)) {
      // Clean URL fallback to .html if present
      try {
        const htmlCandidate = sanitizeRelativePath(`${safePath}.html`);
        data = await storage.getLiveFile(htmlCandidate);
        if (data) safePath = htmlCandidate;
      } catch {
        // ignore
      }
    }

    if (!data) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('File not found in hosted workspace');
      return;
    }

    applySecurityHeaders(res, 'site');
    res.writeHead(200, {
      'Content-Type': getMimeType(safePath),
      'Cache-Control': 'no-cache'
    });
    res.end(data);
  }

  async function handleRequest(req, res) {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;
    const method = (req.method || 'GET').toUpperCase();

    try {
      // 1. Health check (always public for Code Engine)
      if (pathname === '/healthz' && method === 'GET') {
        return sendJson(res, 200, { status: 'ok', service: 'enterprise-vibes' });
      }

      // 1b. Public machine-readable AI agent discovery guide (no secrets)
      if (pathname === '/llms.txt' && method === 'GET') {
        applySecurityHeaders(res, 'studio');
        const body = buildLlmsTxt(config, auth.getBaseUrl(req));
        res.writeHead(200, {
          'Content-Type': 'text/markdown; charset=utf-8',
          'Cache-Control': 'no-cache'
        });
        res.end(body);
        return;
      }

      // 2. Hosted site routes
      if (pathname === '/site' || pathname.startsWith('/site/')) {
        if (pathname === '/site') {
          return sendRedirect(res, '/site/');
        }
        return await serveHostedSite(req, res, pathname);
      }

      applySecurityHeaders(res, 'studio');

      // 3. Root redirect
      if (pathname === '/' && method === 'GET') {
        return sendRedirect(res, '/studio');
      }

      // 4. Auth routes
      if (pathname === '/auth/bootstrap' && method === 'GET') {
        const token = url.searchParams.get('token') || '';
        const result = await auth.handleBootstrap(token);
        if (!result.ok) {
          return sendJson(res, result.status, { error: result.reason });
        }
        const cookie = auth.buildSessionCookieHeader(result.session, isHttpsRequest(req, config));
        return sendRedirect(res, '/studio', { 'Set-Cookie': cookie });
      }

      if (pathname === '/auth/login' && method === 'GET') {
        const oidcUrl = auth.createOidcLoginUrl(req);
        if (oidcUrl) {
          return sendRedirect(res, oidcUrl);
        }
        if (auth.isLocalDevAutoMode) {
          return sendRedirect(res, '/studio');
        }
        return await serveStaticPublic(res, 'login.html', 'text/html; charset=utf-8');
      }

      if (pathname === '/auth/callback' && method === 'GET') {
        const code = url.searchParams.get('code') || '';
        const state = url.searchParams.get('state') || '';
        if (!code || !state) {
          return sendJson(res, 400, { error: 'Missing OIDC code or state' });
        }
        const result = await auth.handleOidcCallback(req, code, state);
        if (!result.ok) {
          return sendJson(res, result.status, { error: result.reason });
        }
        const cookie = auth.buildSessionCookieHeader(result.session, isHttpsRequest(req, config));
        return sendRedirect(res, '/studio', { 'Set-Cookie': cookie });
      }

      if (pathname === '/auth/logout' && method === 'POST') {
        const clearCookie = auth.buildClearCookieHeader(isHttpsRequest(req, config));
        return sendJson(res, 200, { ok: true }, { 'Set-Cookie': clearCookie });
      }

      if (pathname === '/api/auth/status' && method === 'GET') {
        const session = auth.getSession(req);
        return sendJson(res, 200, {
          authenticated: Boolean(session),
          session: session ? { email: session.email, method: session.method } : null,
          appIdConfigured: auth.isAppIdConfigured,
          bootstrapConfigured: auth.isBootstrapConfigured
        });
      }

      // 5. Public studio static assets (CSS/JS needed for login/studio shell; APIs stay strictly gated)
      if (pathname === '/studio.css' && method === 'GET') {
        return await serveStaticPublic(res, 'studio.css', 'text/css; charset=utf-8');
      }
      if (pathname === '/studio.js' && method === 'GET') {
        return await serveStaticPublic(res, 'studio.js', 'application/javascript; charset=utf-8');
      }
      if (pathname === '/icon.svg' && method === 'GET') {
        return await serveStaticPublic(res, 'icon.svg', 'image/svg+xml; charset=utf-8');
      }

      // 6. Studio UI gate
      if ((pathname === '/studio' || pathname === '/studio/') && method === 'GET') {
        const session = auth.getSession(req);
        if (!session) {
          return await serveStaticPublic(res, 'login.html', 'text/html; charset=utf-8');
        }
        return await serveStaticPublic(res, 'studio.html', 'text/html; charset=utf-8');
      }

      // 7. Authenticated Studio & Agent APIs
      if (pathname.startsWith('/api/')) {
        const session = await auth.authenticateRequest(req);
        if (!session) {
          return sendJson(res, 401, { error: 'Authentication required' });
        }

        if (pathname === '/api/agent-guide' && method === 'GET') {
          const baseUrl = auth.getBaseUrl(req);
          const posture = await buildPosture(req, session);
          const markdown = buildAgentGuideMarkdown(config, baseUrl, posture);
          const bobSkillMarkdown = buildBobSkillMarkdown(config, baseUrl, posture);
          const mcpConfig = buildMcpClientConfig(baseUrl);
          const format = (url.searchParams.get('format') || 'markdown').toLowerCase();
          const isDownload = url.searchParams.get('download') === '1';

          if (format === 'json') {
            return sendJson(res, 200, {
              markdown,
              bobSkillMarkdown,
              mcpConfig,
              llmsTxtUrl: `${baseUrl}/llms.txt`,
              mcpUrl: `${baseUrl}/api/mcp`,
              studioUrl: `${baseUrl}/studio`,
              hostedSiteUrl: `${baseUrl}/site/`
            });
          }

          if (format === 'bob-skill') {
            const headers = {
              'Content-Type': 'text/markdown; charset=utf-8',
              'Cache-Control': 'no-store'
            };
            if (isDownload) {
              headers['Content-Disposition'] = 'attachment; filename="SKILL.md"';
            }
            res.writeHead(200, headers);
            res.end(bobSkillMarkdown);
            return;
          }

          if (format === 'bob-mcp') {
            const headers = {
              'Content-Type': 'application/json; charset=utf-8',
              'Cache-Control': 'no-store'
            };
            if (isDownload) {
              headers['Content-Disposition'] = 'attachment; filename="mcp.json"';
            }
            res.writeHead(200, headers);
            res.end(JSON.stringify(mcpConfig, null, 2));
            return;
          }

          const headers = {
            'Content-Type': 'text/markdown; charset=utf-8',
            'Cache-Control': 'no-store'
          };
          if (isDownload) {
            headers['Content-Disposition'] = 'attachment; filename="AGENTS.md"';
          }
          res.writeHead(200, headers);
          res.end(markdown);
          return;
        }

        if (pathname === '/api/agent/tokens' && method === 'GET') {
          if (!session.isOwnerBrowser) {
            return sendJson(res, 403, { error: 'Browser owner session required for agent token management' });
          }
          const tokens = await auth.listAgentTokens();
          return sendJson(res, 200, { tokens });
        }

        if (pathname === '/api/agent/tokens' && method === 'POST') {
          if (!session.isOwnerBrowser) {
            return sendJson(res, 403, { error: 'Browser owner session required for agent token management' });
          }
          const body = await readJsonBody(req);
          const created = await auth.createAgentToken({
            label: body.label,
            ttlDays: body.ttlDays ?? 30
          });
          return sendJson(res, 201, created);
        }

        const revokeMatch = pathname.match(/^\/api\/agent\/tokens\/([a-zA-Z0-9_-]+)$/);
        if (revokeMatch && method === 'DELETE') {
          if (!session.isOwnerBrowser) {
            return sendJson(res, 403, { error: 'Browser owner session required for agent token management' });
          }
          const revoked = await auth.revokeAgentToken(revokeMatch[1]);
          return sendJson(res, 200, revoked);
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
            siteUrl: `${auth.getBaseUrl(req)}/site/`,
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
              summary: `Uploaded ZIP bundle (${fileName})`
            });
          } else if (lower.endsWith('.html') || lower.endsWith('.htm')) {
            const map = new Map([['index.html', rawBuf]]);
            manifest = await storage.saveSiteFiles(map, {
              source: 'html-upload',
              summary: `Uploaded ${fileName}`
            });
          } else {
            // Add or replace individual asset inside existing workspace
            manifest = await storage.updateSingleFile(fileName, rawBuf, `Uploaded asset ${fileName}`);
          }

          return sendJson(res, 200, { ok: true, manifest });
        }

        if (pathname === '/api/site/file' && method === 'PUT') {
          const body = await readJsonBody(req);
          const filePath = String(body.path || '').trim();
          if (!filePath || typeof body.content !== 'string') {
            return sendJson(res, 400, { error: 'path and string content are required' });
          }
          const manifest = await storage.updateSingleFile(filePath, Buffer.from(body.content, 'utf8'), body.summary);
          return sendJson(res, 200, { ok: true, manifest });
        }

        if (pathname === '/api/site/file' && method === 'DELETE') {
          const targetPath = url.searchParams.get('path') || '';
          const manifest = await storage.deleteSingleFile(targetPath);
          return sendJson(res, 200, { ok: true, manifest });
        }

        if (pathname === '/api/site/reset' && method === 'POST') {
          const initialHtml = storage.getInitialHtml();
          const manifest = await storage.saveSiteFiles(
            new Map([['index.html', Buffer.from(initialHtml, 'utf8')]]),
            { source: 'starter-reset', summary: 'Reset workspace to initial template' }
          );
          return sendJson(res, 200, { ok: true, manifest });
        }

        if (pathname === '/api/site/export' && method === 'GET') {
          const format = (url.searchParams.get('format') || 'zip').toLowerCase();
          const { files } = await storage.getAllLiveFiles();
          if (format === 'html') {
            const indexBuf = files.get('index.html') || Buffer.from('', 'utf8');
            res.writeHead(200, {
              'Content-Type': 'text/html; charset=utf-8',
              'Content-Disposition': 'attachment; filename="enterprise-vibes-site.html"'
            });
            res.end(indexBuf);
            return;
          }
          const zipBuf = createZip(files);
          res.writeHead(200, {
            'Content-Type': 'application/zip',
            'Content-Disposition': 'attachment; filename="enterprise-vibes-bundle.zip"'
          });
          res.end(zipBuf);
          return;
        }

        if (pathname === '/api/site/versions' && method === 'GET') {
          const versions = await storage.listVersions();
          return sendJson(res, 200, { versions });
        }

        const restoreMatch = pathname.match(/^\/api\/site\/versions\/([a-zA-Z0-9_-]+)\/restore$/);
        if (restoreMatch && method === 'POST') {
          const manifest = await storage.restoreVersion(restoreMatch[1]);
          return sendJson(res, 200, { ok: true, manifest });
        }

        if (pathname === '/api/vibe' && method === 'POST') {
          if (!session.isOwnerBrowser) {
            return sendJson(res, 403, { error: 'Browser owner session required for watsonx.ai Vibe Assistant' });
          }
          const body = await readJsonBody(req);
          const result = await watsonx.generateEdit({
            prompt: body.prompt,
            filePath: body.filePath || 'index.html',
            fileContent: typeof body.fileContent === 'string' ? body.fileContent : '',
            modelId: body.modelId
          });
          return sendJson(res, 200, result);
        }

        if (pathname === '/api/posture' && method === 'GET') {
          const posture = await buildPosture(req, session);
          return sendJson(res, 200, posture);
        }

        return sendJson(res, 404, { error: 'API route not found' });
      }

      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    } catch (err) {
      const status = err.statusCode || 400;
      if (pathname.startsWith('/api/')) {
        return sendJson(res, status, { error: err.message || 'Request failed' });
      }
      res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(err.message || 'Internal error');
    }
  }

  const server = http.createServer((req, res) => {
    void handleRequest(req, res);
  });

  return { server, config, storage, auth, iamClient, watsonx };
}
