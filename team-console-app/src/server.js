import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { createAuthManager, createSamlStatus } from './auth.js';
import { assertSafeRuntimeMode, loadConfig } from './config.js';
import { DEFAULT_DESIGN_TOKENS } from './defaults.js';
import { buildAgentsMd, buildAgentSetupPrompt, buildDesignMd, buildWorkspaceMd } from './docs.js';
import { createIamClient } from './iam.js';
import { httpError, isExposable, logError, publicErrorInfo } from './errors.js';
import { buildLlmsTxt, createMcpHandler } from './mcp.js';
import { createAppIdUiService } from './services/ibmAppId.js';
import { createCatalogService } from './services/ibmCatalog.js';
import { createIamService } from './services/ibmIam.js';
import { createProjectsService, safeListProjects } from './services/ibmProjects.js';
import { createStatusService } from './services/ibmStatus.js';
import { createWatsonxService } from './services/watsonx.js';
import { createStore } from './store.js';
import { createZip } from './zip.js';

const MAX_JSON_BODY_BYTES = 1024 * 1024; // 1 MB

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png'
};

function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: https:; connect-src 'self'; frame-ancestors 'none'"
  );
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(body);
}

function sendText(res, statusCode, text, contentType = 'text/plain; charset=utf-8', extraHeaders = {}) {
  res.writeHead(statusCode, {
    'Content-Type': contentType,
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(text);
}

function sendRedirect(res, location, cookies = []) {
  const headers = { Location: location, 'Cache-Control': 'no-store' };
  if (cookies.length) headers['Set-Cookie'] = cookies;
  res.writeHead(302, headers);
  res.end();
}

async function readJsonBody(req) {
  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  if (!contentType.includes('application/json')) {
    throw httpError(415, 'Expected Content-Type: application/json.');
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_JSON_BODY_BYTES) {
      throw httpError(413, 'Request payload too large.');
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw httpError(400, 'Invalid JSON body.');
  }
}

function isHttpsRequest(req) {
  return String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase() === 'https';
}

export function createTeamConsoleServer(customConfig = null, overrides = {}) {
  const config = customConfig || loadConfig();
  assertSafeRuntimeMode(config, overrides.env || process.env);
  const iamClient = overrides.iamClient || createIamClient(config, { productLabel: 'Team Console' });
  const store = overrides.store || createStore(config, { iamClient });
  const projectsService = overrides.projectsService || createProjectsService(config, { iamClient });
  const iamService = overrides.iamService || createIamService(config, { iamClient });
  const catalogService = overrides.catalogService || createCatalogService(config, { iamClient });
  const appIdUiService = overrides.appIdUiService || createAppIdUiService(config, { iamClient });
  const statusService = overrides.statusService || createStatusService(config, { projectsService });
  const watsonxService = overrides.watsonxService || createWatsonxService(config, { iamClient, store });
  const samlStatus = overrides.samlStatus || createSamlStatus(config, { iamClient });
  const auth = overrides.auth || createAuthManager(config, { store, iamService, samlStatus });

  const docsBuilder = {
    async renderDoc(rawName, baseUrl = config.publicBaseUrl || 'http://localhost:8080') {
      const name = String(rawName || '').trim();
      const [consoleConfig, notes, enabledSkills, projectsResult, catalog] = await Promise.all([
        store.getConfig(),
        store.getNotes(),
        store.listEnabledSkills(),
        safeListProjects(projectsService),
        catalogService.getTeamCatalog()
      ]);
      const projects = projectsResult.projects;
      if (name === 'AGENTS.md') {
        return buildAgentsMd({ baseUrl, config, consoleConfig, notes, enabledSkills });
      }
      if (name === 'DESIGN.md') {
        return buildDesignMd({ consoleConfig });
      }
      if (name === 'WORKSPACE.md') {
        const statusPulse = await statusService.getStatusPulse({ appsCount: consoleConfig.apps.length });
        return buildWorkspaceMd({ baseUrl, config, projects, catalog, statusPulse });
      }
      return null;
    }
  };

  const mcp = createMcpHandler({ store, projectsService, catalogService, statusService, config, docsBuilder });

  async function serveStatic(res, relPath) {
    const clean = relPath === '/' ? 'index.html' : relPath.replace(/^\/+/, '');
    if (clean.includes('..') || clean.includes('\0')) return sendText(res, 404, 'Not found');
    const full = path.resolve(config.publicDir, clean);
    if (!full.startsWith(config.publicDir + path.sep) && full !== config.publicDir) {
      return sendText(res, 404, 'Not found');
    }
    try {
      const content = await fs.readFile(full);
      const ext = path.extname(full).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_MAP[ext] || 'application/octet-stream',
        'Cache-Control': ext === '.html' ? 'no-store' : 'public, max-age=300'
      });
      res.end(content);
    } catch {
      sendText(res, 404, 'Not found');
    }
  }

  async function handleRequest(req, res) {
    setSecurityHeaders(res);
    const url = new URL(req.url || '/', 'http://localhost');
    const pathname = url.pathname;
    const method = (req.method || 'GET').toUpperCase();
    const isHttps = isHttpsRequest(req);

    try {
      if (pathname === '/healthz' && method === 'GET') {
        return sendJson(res, 200, {
          ok: true,
          demoMode: config.demoMode,
          storageMode: config.storageMode,
          watsonxMock: config.watsonxMock
        });
      }

      if (pathname === '/.well-known/llms.txt' && method === 'GET') {
        const base = auth.getBaseUrl(req);
        return sendText(res, 200, buildLlmsTxt(base, config));
      }

      const docRouteMatch = pathname.match(/^\/(?:api\/docs\/)?(AGENTS\.md|DESIGN\.md|WORKSPACE\.md)$/);
      if (docRouteMatch && method === 'GET') {
        const session = await auth.authenticateRequest(req);
        if (!session && !config.demoMode) {
          return sendJson(res, 401, { error: 'Authentication required.' });
        }
        const base = auth.getBaseUrl(req);
        const md = await docsBuilder.renderDoc(docRouteMatch[1], base);
        return sendText(res, 200, md || '', 'text/markdown; charset=utf-8');
      }

      if (pathname === '/api/agent-kit.zip' && method === 'GET') {
        const session = await auth.authenticateRequest(req);
        if (!session && !config.demoMode) {
          return sendJson(res, 401, { error: 'Authentication required.' });
        }
        const base = auth.getBaseUrl(req);
        const [agentsMd, designMd, workspaceMd, skillFiles] = await Promise.all([
          docsBuilder.renderDoc('AGENTS.md', base),
          docsBuilder.renderDoc('DESIGN.md', base),
          docsBuilder.renderDoc('WORKSPACE.md', base),
          store.getAllSkillFiles()
        ]);
        const mcpJson = JSON.stringify(
          {
            mcpServers: {
              'team-console': {
                type: 'streamable-http',
                url: `${base}/mcp`,
                headers: {
                  Authorization: config.demoMode ? 'Bearer demo-local-token' : 'Bearer <YOUR_SCOPED_MCP_TOKEN>'
                }
              }
            }
          },
          null,
          2
        );
        const entries = new Map();
        entries.set('AGENTS.md', Buffer.from(agentsMd, 'utf8'));
        entries.set('DESIGN.md', Buffer.from(designMd, 'utf8'));
        entries.set('WORKSPACE.md', Buffer.from(workspaceMd, 'utf8'));
        entries.set('mcp.json', Buffer.from(mcpJson, 'utf8'));
        for (const [relPath, buf] of skillFiles.entries()) {
          entries.set(`skills/${relPath}`, buf);
        }
        const zipBuf = createZip(entries);
        res.writeHead(200, {
          'Content-Type': 'application/zip',
          'Content-Disposition': 'attachment; filename="team-console-agent-kit.zip"',
          'Content-Length': String(zipBuf.length),
          'Cache-Control': 'no-store'
        });
        return res.end(zipBuf);
      }

      if (pathname === '/mcp') {
        if (method !== 'POST') {
          return sendText(res, 405, 'Method Not Allowed', 'text/plain; charset=utf-8', { Allow: 'POST' });
        }
        const origin = req.headers.origin;
        if (origin && !config.demoMode && origin !== auth.getBaseUrl(req)) {
          return sendJson(res, 403, { error: 'Cross-origin browser requests to /mcp are forbidden.' });
        }
        const session = await auth.authenticateRequest(req);
        if (!session) {
          return sendJson(res, 401, { error: 'Bearer token or session required for /mcp.' });
        }
        const body = await readJsonBody(req);
        const rpcResponse = await mcp.handlePayload(body);
        if (rpcResponse === null) {
          res.writeHead(202);
          return res.end();
        }
        return sendJson(res, 200, rpcResponse);
      }

      // Auth routes
      if (pathname === '/auth/login' && method === 'GET') {
        if (config.demoMode) return sendRedirect(res, '/');
        const login = await auth.createOidcLogin(req, isHttps);
        if (!login) return sendText(res, 503, 'App ID OIDC is not configured yet.');
        return sendRedirect(res, login.url, [login.cookie]);
      }

      if (pathname === '/auth/callback' && method === 'GET') {
        const code = url.searchParams.get('code') || '';
        const state = url.searchParams.get('state') || '';
        const result = await auth.handleOidcCallback(req, code, state);
        const clearOidc = auth.buildClearOidcCookieHeader(isHttps);
        if (!result.ok) {
          return sendText(res, result.status || 401, result.reason || 'Sign-in failed', 'text/plain; charset=utf-8', {
            'Set-Cookie': clearOidc
          });
        }
        return sendRedirect(res, '/', [clearOidc, auth.buildSessionCookieHeader(result.session, isHttps)]);
      }

      if (pathname === '/auth/logout' && method === 'POST') {
        await auth.logout();
        return sendJson(res, 200, { ok: true }, { 'Set-Cookie': auth.buildClearCookieHeader(isHttps) });
      }

      if (pathname === '/launch' && method === 'GET') {
        const token = url.searchParams.get('token') || '';
        const result = await auth.handleBootstrap(token);
        if (!result.ok) return sendText(res, result.status, result.reason);
        return sendRedirect(res, '/', [auth.buildSessionCookieHeader(result.session, isHttps)]);
      }

      if (pathname === '/api/demo/role' && method === 'POST') {
        if (!config.demoMode) throw httpError(404, 'Not found');
        const body = await readJsonBody(req);
        const role = body.role === 'user' ? 'user' : 'admin';
        return sendJson(
          res,
          200,
          { ok: true, role },
          { 'Set-Cookie': auth.buildDemoRoleCookieHeader(role, isHttps) }
        );
      }

      // Skills bundle ZIP (publicly downloadable by CLI/curl if demoMode or authenticated)
      if (pathname === '/api/skills/bundle.zip' && method === 'GET') {
        const session = await auth.authenticateRequest(req);
        if (!session && !config.demoMode) {
          return sendJson(res, 401, { error: 'Authentication required.' });
        }
        const files = await store.getAllSkillFiles();
        const zipBuf = createZip(files);
        res.writeHead(200, {
          'Content-Type': 'application/zip',
          'Content-Disposition': 'attachment; filename="team-skills-bundle.zip"',
          'Content-Length': String(zipBuf.length),
          'Cache-Control': 'no-store'
        });
        return res.end(zipBuf);
      }

      // All /api/* routes below require an authenticated human user session (never scoped MCP bearer tokens)
      if (pathname.startsWith('/api/')) {
        const session = await auth.authenticateRequest(req);
        if (!session) {
          return sendJson(res, 401, {
            error: 'Sign in required.',
            loginUrl: '/auth/login'
          });
        }
        if (session.scope === 'mcp-readonly') {
          return sendJson(res, 403, { error: 'Scoped MCP tokens may only call /mcp, /api/docs/*, /api/agent-kit.zip, and /api/skills/bundle.zip.' });
        }
        const isAdmin = session.role === 'admin';

        if (pathname === '/api/me' && method === 'GET') {
          const base = auth.getBaseUrl(req);
          const [recommendedSaas, consoleConfig, enabledSkills, userPrefs] = await Promise.all([
            store.getRecommendedSaas(),
            store.getConfig(),
            store.listEnabledSkills(),
            store.getUserPrefs(session.email)
          ]);
          return sendJson(res, 200, {
            user: {
              email: session.email,
              name: session.name,
              initials: session.initials,
              avatarUrl: userPrefs.avatarDataUrl || session.avatarUrl || '',
              role: session.role,
              method: session.method || (config.demoMode ? 'demo' : 'appid-oidc')
            },
            demoMode: config.demoMode,
            region: config.region,
            accountId: config.accountId || null,
            resourceGroupId: config.resourceGroupId || null,
            teamCatalogId: config.teamCatalogId || null,
            usersAccessGroupId: config.usersAccessGroupId || null,
            adminsAccessGroupId: config.adminsAccessGroupId || null,
            apiBaseUrl: base,
            mcpUrl: `${base}/mcp`,
            skillsBundleUrl: `${base}/api/skills/bundle.zip`,
            agentKitUrl: `${base}/api/agent-kit.zip`,
            docsUrls: {
              agents: `${base}/AGENTS.md`,
              design: `${base}/DESIGN.md`,
              workspace: `${base}/WORKSPACE.md`
            },
            agentSetupPrompt: buildAgentSetupPrompt({
              baseUrl: base,
              config,
              consoleConfig,
              enabledSkills
            }),
            ownerSignin: config.ownerSignin,
            loginUrl: '/auth/login',
            logoutUrl: '/auth/logout',
            cbrEnforcementMode: config.cbrEnforcementMode,
            watsonxEnabled: config.watsonxEnabled,
            invitesEnabled: config.invitesEnabled !== false,
            aiMonthlyTokensPerPersonDefault: config.aiMonthlyTokensPerPerson,
            aiTeamMonthlyTokenLimit: config.watsonxMonthlyTokenLimit,
            recommendedSaas,
            defaultTokens: DEFAULT_DESIGN_TOKENS
          });
        }

        if (pathname === '/api/me/avatar' && method === 'PUT') {
          const body = await readJsonBody(req);
          const avatarUrl = await store.setUserAvatar(session.email, body.avatarDataUrl || '');
          return sendJson(res, 200, { avatarUrl });
        }

        if (pathname === '/api/me/app-prefs' && method === 'PUT') {
          const body = await readJsonBody(req);
          const patch = {};
          if (body.optionalAppIds !== undefined) {
            const cfg = await store.getConfig();
            const optionalSet = new Set(cfg.apps.filter((a) => a.visibility === 'available').map((a) => a.id));
            const requested = Array.isArray(body.optionalAppIds) ? body.optionalAppIds : [];
            patch.optionalAppIds = requested.filter((id) => optionalSet.has(id));
          }
          if (Array.isArray(body.appOrder)) {
            patch.appOrder = body.appOrder;
          }
          if (Array.isArray(body.projectOrder)) {
            patch.projectOrder = body.projectOrder;
          }
          const saved = await store.updateUserPrefs(session.email, patch);
          return sendJson(res, 200, saved);
        }

        if (pathname === '/api/mcp-tokens' && method === 'GET') {
          auth.requireAdmin(session);
          return sendJson(res, 200, { tokens: await auth.listMcpTokens() });
        }
        if (pathname === '/api/mcp-tokens' && method === 'POST') {
          auth.requireAdmin(session);
          const body = await readJsonBody(req);
          return sendJson(res, 201, await auth.createMcpToken({ label: body.label, ttlDays: body.ttlDays }));
        }
        const mcpTokMatch = pathname.match(/^\/api\/mcp-tokens\/([^/]+)$/);
        if (mcpTokMatch && method === 'DELETE') {
          auth.requireAdmin(session);
          return sendJson(res, 200, await auth.revokeMcpToken(decodeURIComponent(mcpTokMatch[1])));
        }

        if (pathname === '/api/config' && method === 'GET') {
          const [cfg, userPrefs] = await Promise.all([
            store.getConfig(),
            store.getUserPrefs(session.email)
          ]);
          const filteredShortcuts = isAdmin ? cfg.shortcuts : cfg.shortcuts.filter((s) => !s.adminOnly);
          const filteredApps = isAdmin ? cfg.apps : cfg.apps.filter((a) => a.visibility !== 'excluded');
          return sendJson(res, 200, {
            ...cfg,
            apps: filteredApps,
            shortcuts: filteredShortcuts,
            userOptionalApps: userPrefs.optionalAppIds,
            userAppOrder: userPrefs.appOrder,
            userProjectOrder: userPrefs.projectOrder
          });
        }

        if (pathname === '/api/config' && method === 'PUT') {
          auth.requireAdmin(session);
          const body = await readJsonBody(req);
          const updated = await store.updateConfig(body);
          return sendJson(res, 200, updated);
        }

        if (pathname === '/api/config/pinned-outputs' && method === 'PUT') {
          const body = await readJsonBody(req);
          const pinnedOutputs = await store.updatePinnedOutputs(body.projectId, body.outputKey, body.pinned);
          return sendJson(res, 200, { pinnedOutputs });
        }

        if (pathname === '/api/login-ui' && method === 'PUT') {
          auth.requireAdmin(session);
          const body = await readJsonBody(req);
          const updated = await store.updateConfig({ loginUi: body });
          const sync = await appIdUiService.applyLoginUi({
            ...updated.loginUi,
            clearLogo: body.clearLogo === true
          });
          return sendJson(res, 200, { loginUi: updated.loginUi, sync });
        }

        if (pathname === '/api/notes' && method === 'GET') {
          return sendJson(res, 200, await store.getNotes());
        }

        if (pathname === '/api/notes' && method === 'PUT') {
          const body = await readJsonBody(req);
          const saved = await store.saveNotes(body, session.name || session.email);
          return sendJson(res, 200, saved);
        }

        if (pathname === '/api/status' && method === 'GET') {
          const [cfg, userPrefs] = await Promise.all([store.getConfig(), store.getUserPrefs(session.email)]);
          const scenario = config.demoMode ? url.searchParams.get('scenario') || 'alerts' : 'live';
          const showAll = ['1', 'true'].includes(String(url.searchParams.get('all') || '').toLowerCase());
          const pulse = await statusService.getStatusPulse({
            apps: cfg.apps,
            appsCount: cfg.apps.length,
            scenario,
            pinnedAppIds: userPrefs.optionalAppIds,
            showAll
          });
          return sendJson(res, 200, pulse);
        }

        if (pathname === '/api/projects' && method === 'GET') {
          try {
            const projects = await projectsService.listProjects();
            return sendJson(res, 200, { projects });
          } catch (err) {
            if (err?.code !== 'projects_unavailable') throw err;
            return sendJson(res, 503, { error: err.message, code: err.code, projects: [] });
          }
        }

        if (pathname === '/api/projects' && method === 'POST') {
          const body = await readJsonBody(req);
          const created = await projectsService.createProject(body);
          return sendJson(res, 201, { project: created });
        }

        const projOutputsMatch = pathname.match(/^\/api\/projects\/([^/]+)\/outputs$/);
        if (projOutputsMatch && method === 'GET') {
          const proj = await projectsService.getProjectOutputs(decodeURIComponent(projOutputsMatch[1]));
          return sendJson(res, 200, { project: proj });
        }

        if (pathname === '/api/catalog' && method === 'GET') {
          const consoleConfig = await store.getConfig();
          return sendJson(res, 200, await catalogService.getTeamCatalog(consoleConfig));
        }

        if (pathname === '/api/catalog/public-das' && method === 'GET') {
          const consoleConfig = await store.getConfig();
          return sendJson(res, 200, {
            architectures: await catalogService.listPublicCatalogDAs(consoleConfig)
          });
        }

        if (pathname === '/api/catalog/team-das' && method === 'POST') {
          auth.requireAdmin(session);
          const body = await readJsonBody(req);
          const consoleConfig = await store.getConfig();
          const result = await catalogService.addDaToTeamCatalog({
            da: body,
            consoleConfig,
            actorEmail: session.email
          });
          if (!result.alreadyPresent) {
            const nextList = [...(consoleConfig.teamCatalogDAs || []), result.item];
            await store.updateConfig({ teamCatalogDAs: nextList });
          }
          return sendJson(res, result.alreadyPresent ? 200 : 201, {
            item: result.item,
            alreadyPresent: result.alreadyPresent,
            synced: result.synced
          });
        }

        const teamDaMatch = pathname.match(/^\/api\/catalog\/team-das\/([^/]+)$/);
        if (teamDaMatch && method === 'DELETE') {
          auth.requireAdmin(session);
          const consoleConfig = await store.getConfig();
          const result = await catalogService.removeDaFromTeamCatalog({
            id: decodeURIComponent(teamDaMatch[1]),
            consoleConfig
          });
          await store.updateConfig({ teamCatalogDAs: result.remaining });
          return sendJson(res, 200, {
            removedId: result.removed.id,
            synced: result.synced
          });
        }

        if (pathname === '/api/team' && method === 'GET') {
          const userAvatars = await store.getAllUserAvatars();
          return sendJson(res, 200, await iamService.listTeam(userAvatars));
        }

        if (pathname === '/api/team/account-users' && method === 'GET') {
          auth.requireAdmin(session);
          return sendJson(res, 200, { users: await iamService.listAccountUsers() });
        }

        if (pathname === '/api/team/members' && method === 'POST') {
          auth.requireAdmin(session);
          const body = await readJsonBody(req);
          const member = await iamService.addMember(body);
          return sendJson(res, 201, { member });
        }

        const memberMatch = pathname.match(/^\/api\/team\/members\/([^/]+)$/);
        if (memberMatch && method === 'PATCH') {
          auth.requireAdmin(session);
          const body = await readJsonBody(req);
          const member = await iamService.setMemberRole(decodeURIComponent(memberMatch[1]), body.role);
          return sendJson(res, 200, { member });
        }

        if (memberMatch && method === 'DELETE') {
          auth.requireAdmin(session);
          return sendJson(res, 200, await iamService.removeMember(decodeURIComponent(memberMatch[1])));
        }

        if (pathname === '/api/skills' && method === 'GET') {
          return sendJson(res, 200, { skills: await store.listSkills() });
        }

        const skillEnableMatch = pathname.match(/^\/api\/skills\/([^/]+)\/enabled$/);
        if (skillEnableMatch && method === 'PUT') {
          auth.requireAdmin(session);
          const body = await readJsonBody(req);
          return sendJson(res, 200, await store.setSkillEnabled(decodeURIComponent(skillEnableMatch[1]), Boolean(body.enabled)));
        }

        const skillMatch = pathname.match(/^\/api\/skills\/([^/]+)$/);
        if (skillMatch && method === 'GET') {
          return sendJson(res, 200, await store.getSkill(decodeURIComponent(skillMatch[1])));
        }
        if (skillMatch && method === 'PUT') {
          auth.requireAdmin(session);
          const body = await readJsonBody(req);
          return sendJson(res, 200, await store.putSkill(decodeURIComponent(skillMatch[1]), body.content));
        }
        if (skillMatch && method === 'DELETE') {
          auth.requireAdmin(session);
          return sendJson(res, 200, await store.deleteSkill(decodeURIComponent(skillMatch[1])));
        }

        if (pathname === '/api/chat' && method === 'POST') {
          const body = await readJsonBody(req);
          const consoleConfig = await store.getConfig();
          if (consoleConfig.aiEnabled === false) {
            return sendJson(res, 403, { error: 'AI features are disabled by your Team Console admin.' });
          }
          const [projectsResult, catalog, skills, notes, statusPulse] = await Promise.all([
            safeListProjects(projectsService),
            catalogService.getTeamCatalog(consoleConfig),
            store.listEnabledSkills(),
            store.getNotes(),
            statusService.getStatusPulse({ apps: consoleConfig.apps, appsCount: consoleConfig.apps.length, scenario: body.scenario || 'alerts' })
          ]);
          const result = await watsonxService.chat({
            prompt: body.prompt,
            history: body.history,
            email: session.email,
            contextData: { projects: projectsResult.projects, catalog, consoleConfig, skills, notes, statusPulse }
          });
          return sendJson(res, 200, result);
        }

        if (pathname === '/api/ai/usage' && method === 'GET') {
          const consoleConfig = await store.getConfig();
          const allowance = await watsonxService.getAllowance(session.email, consoleConfig);
          const payload = { ...allowance, aiEnabled: consoleConfig.aiEnabled !== false && config.watsonxEnabled !== false };
          if (isAdmin) {
            const usage = await store.getTokenUsage();
            payload.people = Object.entries(usage.byUser || {})
              .map(([email, u]) => ({ email, used: u.totalTokens, requests: u.requests }))
              .sort((a, b) => b.used - a.used);
          }
          return sendJson(res, 200, payload);
        }

        return sendJson(res, 404, { error: 'API route not found.' });
      }

      // Static frontend assets
      if (method === 'GET') {
        const session = await auth.authenticateRequest(req);
        if (!session && pathname === '/' && !config.demoMode && auth.isAppIdConfigured) {
          return sendRedirect(res, '/auth/login');
        }
        return serveStatic(res, pathname);
      }

      return sendText(res, 405, 'Method Not Allowed');
    } catch (err) {
      const info = publicErrorInfo(err);
      if (info.status >= 500) logError(`${method} ${pathname} failed`, err);
      const extra = {};
      if (isExposable(err) && typeof err.code === 'string') extra.code = err.code;
      if (isExposable(err) && err.allowance) extra.allowance = err.allowance;
      return sendJson(res, info.status, { error: info.message, ...extra });
    }
  }

  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch((err) => {
      logError('Unhandled request error', err);
      if (!res.headersSent) sendJson(res, 500, { error: 'Internal server error' });
    });
  });

  return { server, config, store, auth, mcp };
}
