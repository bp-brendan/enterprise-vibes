import crypto, { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { BODY_TIMEOUT_MS, SERVER_OPTIONS, beginRequest, readBody, readHook, requestUrl, settleBody } from './request.js';
import { fromOwnPage, originAllowed } from './requestOrigin.js';
import { applyDaConfig } from './daConfig.js';
import { applyFleetPolicy, LOCKED_BY } from './policy.js';
import { activityReader, canViewActivity, hiddenActivityTypes, memberActivity, memberEntries, readerEntries } from './activityView.js';
import { activeBroadcast, broadcastsEnabled, buildBroadcast, isExpired, SEVERITY_LABELS, viewForAgents, viewForMember } from './broadcast.js';
import { buildAdminLinks } from './adminLinks.js';
import http from 'node:http';
import path from 'node:path';
import { createAuthManager, createSamlStatus, timingSafeEqualStr } from './auth.js';
import { createPasskeyManager, forgetPasskeys, passkeyError } from './passkeys.js';
import { noticePage, signInPage } from './signInPage.js';
import { TOO_MANY_SIGN_INS, createSignInLimiter } from './signInLimits.js';
import { assertSafeRuntimeMode, loadConfig } from './config.js';
import { DEFAULT_DESIGN_TOKENS } from './defaults.js';
import { readFileSync } from 'node:fs';
import { buildAgentOauthPrompt, buildAgentsMd, buildAgentSetupPrompt, buildDesignMd, buildWorkspaceMd, MCP_TOKEN_CLIENT_NOTES, MCP_TOKEN_ENV, MCP_TOKEN_REF } from './docs.js';
import { createIamClient } from './iam.js';
import { createIbmClient, ibmEndpoints } from './services/ibmClient.js';
import { createCards } from './cards/routes.js';
import { httpError, isExposable, logError, publicErrorInfo } from './errors.js';
import { canChangeOwner, isEmail, OWNER_EMAIL_KEY, ownerEmailInput } from '../public/ownerEmail.js';
import { errorPayload, keepUpstream, shownMessage } from './upstream.js';
import { MCP_ACTIVE_KEY_LIMIT, MEMBER_KEY_LIMIT, OAUTH_SIGNINS_PER_PERSON, limitMessages } from './platformLimits.js';
import { IBM_STATUS_URL, OUTAGE_CODE, asOutage, createOutageTracker, serviceFetch, wrapIamClient } from './outage.js';
import { buildLlmsTxt, createMcpHandler, mcpScopeOf, scopeContext, SUPPORTED_PROTOCOL_VERSIONS } from './mcp.js';
import { appsForRole, shortcutsForRole } from './agentViews.js';
import { createOAuthServer, oauthPolicyOf } from './oauth.js';
import { mcpCallContext, orchestrateInstanceUrl, testMcpConnection, toolCallAuditEntries } from './orchestrate.js';
import { applyDirectAppLinks } from './appLinks.js';
import { ACCENT_TOKEN, createAppIdUiService, fitsConsoleLogo, isValidHexColor, loginUiFromStyles } from './services/ibmAppId.js';
import { createCatalogService, inputsToSend, isSensitiveInput, sanitizeTeamSettings, teamDefaultsToSend, variationSlug, withTeamSettings } from './services/ibmCatalog.js';
import { createCatalogImporter } from './catalogImport.js';
import { createIamService } from './services/ibmIam.js';
import { createProjectOwners } from './projectOwners.js';
import { SECTION_CAPS, activityForAgents } from './context.js';
import { PROJECTS_UNAVAILABLE_MESSAGE, createProjectsService, parseProjectRef, projectImportSteps, safeListProjects } from './services/ibmProjects.js';
import { AWAKE_HEADER, AWAKE_PATH, createStayAwake, ownAddress } from './stayAwake.js';
import { ACTIVE_STAGES as ACTIVE_DEPLOY_STAGES, createDeployPipeline, deployStageActivity, pollDelayMs, teamEstimate, withDeployment } from './services/deployPipeline.js';
import { createStatusService } from './services/ibmStatus.js';
import { createArchitectureService } from './architecture.js';
import { createWatsonxService } from './services/watsonx.js';
import { createWatsonxProject } from './watsonxProject.js';
import { createAiProvider } from './services/aiProvider.js';
import { blendWithUsage, computeAiEstimates } from './aiEstimates.js';
import { attachmentsView, prepareAttachments } from './attachments.js';
import { cleanMentions, resolveMentions } from './mentions.js';
import { catalogJsonFromState, consoleJsonFromConfig } from './repo/export.js';
import { stripEnabledFlag, validateSkillFile, withEnabledFlag } from './repo/schemas.js';
import { createRepoSync, displayName } from './repo/sync.js';
import { createStore, sanitizeSkillName, togglePinnedOutput } from './store.js';
import { designTokensCss, isDarkSurface } from '../public/brandTokens.js';
import { DEFAULT_ICON_PACK, normalizeIconPack } from '../public/iconPacks.js';
import { DEFAULT_ASK_SUBTITLE, fontCss, fontPreloads } from '../public/themes.js';
import { eventListReply, eventLines, eventsSince, isAskUnavailable, rawCleanup, stepFallbackReply } from './skillFallback.js';
import { sampleBroadcast, sampleNotes, withSampleActivity } from './sampleContent.js';
import { createZip } from './zip.js';
import { AGENT_ACTIONS, agentsPolicyOf, createAgentWriteRunner, createRateLimiter } from './agentActions.js';
import { createUrlPreviewer, iconIdFor, PreviewError } from './urlPreview.js';
import { channelUrlProblem, CHANNEL_LABELS, createNotifier, maskUrl } from './notifications.js';
import { createNotifySecrets } from './notifySecrets.js';
import { createEventNotifications } from './eventNotifications.js';
import { EN_LITE_LIMITS, NOTIFICATION_CHANNELS, NOTIFICATION_EVENT_BY_ID, NOTIFICATION_EVENTS, NOTIFICATION_GROUPS, sanitizeNotifications } from '../public/notificationEvents.js';
import { REPLAY_WINDOW_SECONDS } from './safeWebhook.js';
import { DEPLOYABLE_TYPE } from './offeringTypes.js';
import { NETWORK_RULE_KEY, checkConfigNetworkRule, deployProfileInputs, withDeployProfileInputs } from './deployProfileInputs.js';
import { allowedResourceGroups, availableResourceGroups, checkConfigResourceGroup, enforceResourceGroup, mergeResourceGroupVars, resourceGroupIds, unavailableGroups, withResourceGroupPolicy } from './resourceGroups.js';
import {
  EXPIRES_TAG,
  OWNER_TAG,
  TIMER_ELSEWHERE,
  TORN_DOWN_TAG,
  WARN_BEFORE_MS,
  ephemeralPolicy,
  expiryTags,
  extendedExpiry,
  formatExpiry,
  isActiveSandbox,
  isEphemeralEligible,
  ownerHash,
  parseExpiry,
  resolveTtl,
  selfDestructFromTags,
  selfDestructPulseBlocks,
  teardownMarks,
  ttlChoices
} from './ephemeral.js';

// Release version baked into the image (package.json is bumped with every tc-vX.Y.Z tag).
const APP_VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

const MAX_JSON_BODY_BYTES = 1024 * 1024; // 1 MB

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8'
};

function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: https:; connect-src 'self'; frame-ancestors 'none'"
  );
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(Buffer.byteLength(body)),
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

const escapeHtml = (text) => String(text).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** Manage team → Sign-in: the most invite links one request makes. */
const MAX_BULK_INVITES = 50;

/** The routes anyone can use before signing in, and the allowance each uses (src/signInLimits.js). /auth/passkey/* only with passkeys. */
const SIGN_IN_FAMILIES = new Map([
  ['GET /launch', 'launch'],
  ['POST /launch', 'launch'],
  ['POST /auth/passkey/link', 'links'],
  ['POST /auth/passkey/register/start', 'links'],
  ['POST /auth/passkey/register/finish', 'links'],
  ['POST /auth/passkey/signin/start', 'sign-in'],
  ['POST /auth/passkey/signin/finish', 'sign-in']
]);

/** The page shown when a sign-in attempt expired twice in a row: plain words and one way back in. */
function signInExpiredPage(loginHref) {
  return { title: 'Sign in again', heading: 'Your sign-in timed out', bodyHtml: `<p>The sign-in page was open too long, or it was reloaded after you'd signed in. Nothing is wrong with your account.</p>
<p><a class="btn" href="${escapeHtml(loginHref)}">Sign in again</a></p>
<p>If this keeps happening, allow cookies for this site and try again.</p>` };
}

/** After signing in again from an open page: this tab closes itself where the browser lets it. */
function signedInPage() {
  return { title: 'Signed in', heading: 'You’re signed in', bodyHtml: `<p>Go back to the tab you came from. It’s as you left it, and this one can be closed.</p>
<p><a class="btn" href="/">Open Workplane here instead</a></p>`, script: '/signedIn.js' };
}

/** A launch link that can't sign anyone in: why, and both ways forward (sign in normally, or get a fresh link). */
function launchFailedPage(code) {
  const [heading, why] = {
    used: ['Launch link already used', 'This launch link has already been used. It works once.'],
    expired: ['This launch link has expired', 'Launch links work for 7 days after they are issued.'],
    invalid: ['Launch link not valid', 'This launch link is not valid. Copy it again: open the <code>launch_link_page</code> output in IBM Cloud Projects and choose <strong>Show</strong>.']
  }[code] || ['Launch link not enabled', 'The launch link is not enabled for this Workplane.'];
  return { title: heading, heading, bodyHtml: `<p>${why}</p>
<p>In your team already? Sign in with your IBM Cloud email.</p>
<p><a class="btn" href="/auth/login">Sign in</a></p>
<p><strong>Can't sign in?</strong> In IBM Cloud Projects, change the hidden input <code>rotate_bootstrap_token</code> to any new value (today's date works) and deploy. Then open the <code>launch_link_page</code> output, choose <strong>Show</strong> and open the new link. Your Workplane's settings are not affected.</p>` };
}

function sendRedirect(res, location, cookies = []) {
  const headers = { Location: location, 'Cache-Control': 'no-store' };
  if (cookies.length) headers['Set-Cookie'] = cookies;
  res.writeHead(302, headers);
  res.end();
}

async function readJsonBody(req, maxBytes = MAX_JSON_BODY_BYTES) {
  // Exactly JSON: a browser sends "text/plain; application/json" to another site without asking first.
  if (!/^application\/json\s*(;|$)/i.test(String(req.headers['content-type'] || '').trim())) {
    throw httpError(415, 'Expected Content-Type: application/json.');
  }
  const raw = (await readBody(req, maxBytes)).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw httpError(400, 'Invalid JSON body.');
  }
}

const MAX_ASK_BODY_BYTES = 2 * 1024 * 1024; // Ask with up to 3 text attachments of 200 KB (JSON-escaped)
const MAX_WEBHOOK_BODY_BYTES = 2 * 1024 * 1024; // 2 MB

const CONFIG_FIELD_LABELS = {
  title: 'title',
  brandIcon: 'brand',
  customBrandIconUrl: 'brand',
  tokens: 'brand colors',
  theme: 'theme',
  iconPack: 'icon pack',
  fonts: 'fonts',
  apps: 'apps',
  shortcuts: 'shortcuts',
  aiMonthlyTokensPerPerson: 'AI allowance',
  aiEnabled: 'AI assistant',
  aiAttachments: 'AI assistant',
  assistantName: 'AI assistant',
  assistantSubtitle: 'Ask subtitle',
  assistantIcon: 'AI assistant',
  customAssistantIconUrl: 'AI assistant',
  pinnedOutputs: 'pinned outputs',
  projectRepos: 'project repos',
  statusPulse: 'Status pulse preferences',
  ephemeral: 'self-destruct timer policy',
  deploy: 'allowed resource groups for deploys',
  homeLayout: 'home page layout',
  sampleData: 'Demo mode',
  aiAllowanceRequests: 'AI allowance requests',
  skillLabels: 'skill button text',
  skillOrder: 'skill order',
  enabledSkills: 'Team skills',
  aiModelId: 'Ask model',
  mcpEnabled: 'MCP server',
  mcpUserTokensEnabled: 'MCP member keys',
  activityAdminsOnly: 'Activity visibility',
  activityHiddenTypes: 'Activity visibility',
  cards: 'cards',
  mcpOauthEnabled: 'MCP OAuth sign-in',
  mcpOauthMaxSessionDays: 'MCP OAuth sign-in length',
  mcpScope: 'MCP scope',
  agents: 'agent actions',
  notifications: 'notification routing',
  teamCatalogDAs: 'Team catalog'
};

/** "update apps and shortcuts" style summary of a config patch, for commit messages and PR titles. */
function describeConfigPatch(patch) {
  const labels = [...new Set(Object.keys(patch || {}).map((k) => CONFIG_FIELD_LABELS[k]).filter(Boolean))];
  if (!labels.length) return 'update console settings';
  if (labels.length === 1) return `update ${labels[0]}`;
  return `update ${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;
}

/** Activity text for a revoked key: its label and owner (people read Activity), with the key id kept at the end. */
export function revokeAuditDetail(rec = {}) {
  const kind = rec.source === 'oauth' ? 'agent sign-in' : rec.access === 'write' ? 'write MCP key' : 'MCP key';
  const owner = rec.source === 'deploy' ? 'the deployment' : rec.ownerName || String(rec.ownerEmail || '').split('@')[0];
  const label = rec.label ? `"${rec.label}"` : rec.prefix || rec.id;
  return `Revoked ${kind} ${label}${owner ? ` owned by ${owner}` : ''} (id ${rec.id}${rec.prefix && rec.label ? `, ${rec.prefix}` : ''})`;
}

function isHttpsRequest(req) {
  return String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase() === 'https';
}

export function createTeamConsoleServer(customConfig = null, overrides = {}) {
  const config = customConfig || loadConfig();
  assertSafeRuntimeMode(config, overrides.env || process.env);
  // IBM Cloud outages: every IBM Cloud call goes through serviceFetch (timeout, one retry for reads, failures noted),
  // and the IAM client says plainly when IAM itself is down (src/outage.js).
  const outageTracker = createOutageTracker();
  const ibmFetch = overrides.ibmFetch || globalThis.fetch;
  const viaOutage = (key) => serviceFetch(ibmFetch, key, { tracker: outageTracker, ...(overrides.outageRetryDelayMs !== undefined ? { retryDelayMs: overrides.outageRetryDelayMs } : {}) });
  // The shared IBM Cloud client (src/services/ibmClient.js): cache, coalescing, retries and limits for the service
  // readers; serviceFetch on top only records outages. The IAM token exchange keeps its own path (da-kit iam.js).
  const ibmClient =
    overrides.ibmClient ||
    createIbmClient({
      fetchImpl: ibmFetch,
      endpoints: ibmEndpoints(config),
      ...(overrides.outageRetryDelayMs !== undefined ? { retryBaseMs: overrides.outageRetryDelayMs } : {}),
      ...(overrides.ibmClientOptions || {})
    });
  const viaClient = (key) => serviceFetch(ibmClient.fetch, key, { tracker: outageTracker, retries: 0, timeoutMs: 0 });
  const iamClient = wrapIamClient(
    overrides.iamClient || createIamClient(config, { productLabel: 'Workplane', fetchImpl: viaOutage('iam'), ...(overrides.iamRetryWindowMs !== undefined ? { retryWindowMs: overrides.iamRetryWindowMs } : {}) }),
    outageTracker,
    'Workplane'
  );
  const store = overrides.store || createStore(config, { iamClient, fetchImpl: viaOutage('cos') });
  const projectsService =
    overrides.projectsService ||
    createProjectsService(config, {
      iamClient,
      fetchImpl: viaClient('projects'),
      sampleDataEnabled: () => store.getConfig().then((c) => c.sampleData === true).catch(() => false),
      importedProjectIds: () => store.getConfig().then((c) => c.importedProjects || []).catch(() => [])
    });
  // One click deploy (src/services/deployPipeline.js): validate → approve → deploy, each stage recorded in Activity.
  const deployPipeline =
    overrides.deployPipeline ||
    createDeployPipeline({
      projects: projectsService,
      store,
      ...(overrides.deployDelayMs ? { delayMs: overrides.deployDelayMs } : config.demoMode ? { delayMs: () => 2000 } : { delayMs: pollDelayMs }),
      onStage: (record) => recordEdit(record.actor, deployStageActivity(record), { action: 'project-deploy' })
    });
  // Without this, a deploy would stop between its steps once everyone closed Workplane and the app scaled to zero.
  const stayAwake = createStayAwake({
    address: overrides.ownAddress ?? (config.demoMode ? '' : ownAddress(config)),
    secret: config.sessionSecret,
    records: () => deployPipeline.records(),
    resume: () => deployPipeline.resumeDue(),
    ...(overrides.stayAwake || {})
  });
  async function startDeployment(options) {
    const record = await deployPipeline.start(options);
    stayAwake.whileActive();
    return record;
  }
  /** The project list with one click deploys overlaid (and any due deploy carried on after a restart). */
  async function projectsWithDeployments(projects, viewer = '') {
    deployPipeline.resumeDue().then(() => stayAwake.whileActive()).catch((err) => logError('One click deploy resume', err));
    const records = await deployPipeline.records().catch(() => ({}));
    return projects.map((p) => withDeployment(p, records[p.id], { viewer }));
  }
  const iamService = overrides.iamService || createIamService(config, { iamClient, fetchImpl: viaClient('iam') });
  const catalogService = overrides.catalogService || createCatalogService(config, { iamClient, fetchImpl: viaClient('catalog') });
  const appIdUiService = overrides.appIdUiService || createAppIdUiService(config, { iamClient, fetchImpl: viaOutage('appid') });
  // Outbound notifications (src/notifications.js): webhook URLs in the notify secret, optional Event Notifications.
  const notifyFetch = ibmClient.wrap(overrides.notifyFetch || globalThis.fetch);
  const notifySecrets = overrides.notifySecrets || createNotifySecrets({ config, store, iamClient, fetchImpl: notifyFetch });
  const eventNotifications = createEventNotifications({ config, iamClient, fetchImpl: notifyFetch });
  const notifier = createNotifier({ config, store, secrets: notifySecrets, en: eventNotifications, logError, ...(overrides.notifierOptions || {}) });
  // Recording an event is quick (delivery runs in the background queue) and never throws, so callers await it.
  const notify = (type, data) => notifier.emit(type, data).catch(() => ({ queued: 0 }));
  /** A person's name for a notification: their display name, never an email address. */
  const notifyName = (session) => {
    const n = String(session?.name || '').trim();
    return n && !n.includes('@') ? n.slice(0, 60) : 'An Admin';
  };
  // Team catalog import jobs (src/catalogImport.js): copy added architectures into the private catalog in the background.
  const catalogImporter = createCatalogImporter({ config, store, catalogService, ...(overrides.catalogImporterOptions || {}) });

  /** Bring the sign-in page (stored loginUi and App ID) in step with the console's logo and accent color. */
  async function syncLoginUiToConsole(cfg, { logoPng, loginText } = {}) {
    const next = loginUiFromStyles(cfg, { logoPng, loginText });
    const prev = cfg.loginUi || {};
    if (['headerColor', 'logoDataUrl', 'tabTitle', 'footnote'].every((k) => (next[k] || '') === (prev[k] || ''))) return { config: cfg };
    const saved = await store.updateConfig({ loginUi: next });
    let loginUiSync;
    try {
      loginUiSync = await appIdUiService.applyLoginUi(saved.loginUi);
    } catch (err) {
      loginUiSync = { synced: false, mode: 'error', message: `Saved. The sign-in page wasn't updated: ${err.upstream ? shownMessage(err) : err.message}`, ...(err.upstream ? { upstream: err.upstream } : {}) };
    }
    return { config: saved, loginUiSync };
  }
  const statusService = overrides.statusService || createStatusService(config, {
    // The same projects the tiles show: a deploy Workplane runs, or one that failed, is overlaid here too.
    projectsService: { ...projectsService, listProjects: async () => projectsWithDeployments(await projectsService.listProjects()) },
    fetchImpl: ibmClient.wrap(globalThis.fetch)
  });
  // Live architecture diagrams (src/architecture.js): Terraform state → sanitized graph, cached by state serial.
  const projectOwners = createProjectOwners({ config, store, iamService, projectsService });
  const architectureService = overrides.architectureService || createArchitectureService({ config, projectsService, store, statusService });
  const architectureRefreshLimiter = createRateLimiter({ perMinute: 6, perHour: 60 });
  // URL previews for custom apps and shortcuts (src/urlPreview.js): Admin only, rate-limited, audited.
  const urlPreviewer = overrides.urlPreviewer || createUrlPreviewer();
  const previewLimiter = createRateLimiter({ perMinute: 10, perHour: 120 });
  // External AI for Ask (ai_provider): the key is read here only and never leaves src/services/aiProvider.js.
  const aiProvider = overrides.aiProvider || createAiProvider(config, { iamClient, store, fetchImpl: ibmClient.wrap(overrides.aiFetch || globalThis.fetch) });
  const watsonxProject =
    overrides.watsonxProject ||
    createWatsonxProject(config, { iamClient, appName: 'Workplane', peopleNote: "Removing an Admin from Workplane doesn't remove them from this project. Do that in watsonx, under Manage → Access control.", fetchImpl: ibmClient.wrap(overrides.aiFetch || globalThis.fetch), load: () => store.getWatsonxProject(), save: (v) => store.saveWatsonxProject(v) });
  const watsonxService = overrides.watsonxService || createWatsonxService(config, { iamClient, store, aiProvider, project: watsonxProject, fetchImpl: ibmClient.wrap(overrides.aiFetch || globalThis.fetch) });
  /** Allowance estimates priced from the current workspace context, cached for 5 minutes. */
  let aiEstimatesCache = null;
  const samlStatus = overrides.samlStatus || createSamlStatus(config, { iamClient });
  // SIGNIN_METHOD=passkey (src/passkeys.js): Workplane signs people in itself. Their role still comes from IBM Cloud.
  const passkeyMode = Boolean(config.passkeyMode);
  const passkeys = passkeyMode
    ? createPasskeyManager(config, {
      store,
      now: overrides.now,
      checkLaunchLink: (token) => auth.checkBootstrapToken(token),
      roleOf: (email) => auth.canSignIn(email),
      hasLeft: (email) => auth.hasLeft(email),
      guard: () => auth.guard,
      // Members may read that channel too: no names, and nothing about who signs in how.
      onFormerAdmin: (email) => notify('team.adminDemoted', { key: `${email}|${Date.now()}`, summary: 'Someone isn’t an Admin any more, and it wasn’t changed in Workplane. Admins: open Workplane to check what they set up.', path: '/' }),
      record: (action, who, detail) =>
        store.appendAudit({ action, ...(action.startsWith('passkey-') ? { kind: 'member' } : {}), actor: displayName(who), actorEmail: who.email, detail })
    })
    : null;
  const auth = overrides.auth || createAuthManager(config, { store, iamService, samlStatus, passkeys, ...(passkeyMode ? { now: overrides.now } : {}) });
  // Launch links, invite links and passkey sign-in, per caller and overall (src/signInLimits.js).
  const signInLimiter = overrides.signInLimiter || createSignInLimiter({ now: overrides.now });
  // Destructive Admin actions need a fresh IAM check, not a role kept from before an IAM outage (src/roleGrace.js).
  const requireFreshAdmin = (session) => (auth.requireFreshAdmin || auth.requireAdmin)(session);
  const repoSync =
    overrides.repoSync ||
    createRepoSync({
      config,
      store,
      catalogService,
      fetchImpl: overrides.githubFetch || globalThis.fetch,
      // Architectures the repo adds (or changes) are imported into the private catalog straight away.
      onImported: () => catalogImporter.kick(),
      ...(overrides.repoSyncDelayMs !== undefined ? { backgroundSyncDelayMs: overrides.repoSyncDelayMs } : {})
    });

  /**
   * Run a console edit to a repo-managed section. With no linked repo it is saved as before. With a repo:
   * read-only mode refuses it; an everyday edit saves at once and commits in the background
   * (`repoSyncing`); a governed change opens a PR and keeps the current state until it merges
   * (`pendingReview`); any other change commits directly, then saves (`repoCommit`).
   */
  /** One Activity entry per Admin edit made in Workplane (Customize, notes, skills, catalog, pins). Never blocks the edit. */
  async function recordEdit(session, what, extra = {}) {
    if (!what) return;
    const actor = String(session?.name || session?.email || 'An Admin');
    const actorEmail = String(session?.email || '').trim().toLowerCase();
    const text = String(what);
    const kind = session?.role && session.role !== 'admin' ? 'member' : undefined;
    await store.appendAudit({ action: 'edit', actor, actorEmail, detail: text.charAt(0).toUpperCase() + text.slice(1), ...(kind ? { kind } : {}), ...extra }).catch((err) => logError('Activity log', err));
  }

  async function managedEdit({ session, what, buildNext, applyLocally, unchanged, forceReview = false }) {
    const actor = String(session?.name || session?.email || 'An Admin');
    const conn = await repoSync.getConnection();
    // No repo, or a repo folder that hasn't been exported yet: the console stays the source of truth.
    if (!conn || (await repoSync.isAwaitingExport())) {
      const snapshotId = await store.saveSnapshot({ label: what, actor }).catch(() => null);
      const result = await applyLocally();
      await recordEdit(session, what, snapshotId ? { snapshotId } : {});
      return { result };
    }
    await repoSync.assertWritable(conn);
    const snapshotId = await store.saveSnapshot({ label: what, actor }).catch(() => null);
    const next = await buildNext(await repoSync.currentModel());
    const outcome = await repoSync.proposeChange({ next, what, actor: session, applyLocally, forceReview });
    if (outcome.mode === 'background') {
      await recordEdit(session, what, snapshotId ? { snapshotId } : {});
      return { result: outcome.result, repoSyncing: true };
    }
    if (outcome.mode === 'direct' || outcome.noChange) {
      if (!outcome.noChange) await recordEdit(session, what, { commitSha: outcome.commitSha, ...(snapshotId ? { snapshotId } : {}) });
      return { result: outcome.result, commitSha: outcome.commitSha };
    }
    return { result: await unchanged(), pendingReview: outcome.pendingReview };
  }

  /* ---------- self-destruct timer ---------- */

  const timersOn = () => config.ephemeralTeardownMode !== 'off';
  const ownerOf = (session) => ownerHash(config.sessionSecret, session?.email);
  /**
   * Whether this person owns the project: the opaque owner tag set when they started it, or the owner Workplane
   * resolved or an Admin set (src/projectOwners.js). Owners may extend its timer; it counts toward their sandbox limit.
   */
  async function ownedIds(projects, session) {
    const out = new Set();
    if (!session?.email || !projects.length) return out;
    const tag = ownerOf(session);
    const emails = await projectOwners.ownerEmails(projects).catch(() => ({}));
    const me = String(session.email).toLowerCase();
    // The resolved owner wins (an Admin may have changed it); the opaque tag counts only when there's none.
    for (const p of projects) if (emails[p.id] ? emails[p.id] === me : Boolean(p.selfDestruct?.owner) && p.selfDestruct.owner === tag) out.add(p.id);
    return out;
  }
  async function ownsProject(proj, session) {
    return Boolean(proj) && (await ownedIds([proj], session)).has(proj.id);
  }
  async function mySandboxCount(projects, session) {
    const sandboxes = projects.filter((p) => isActiveSandbox(p));
    return (await ownedIds(sandboxes, session)).size;
  }

  /** The timer settings the picker needs, or null when the deployment's teardown mode is off. */
  function selfDestructInfo(cfg) {
    if (!timersOn()) return null;
    const policy = ephemeralPolicy(cfg);
    // Which values the Platform Team locked (fleet_policy), so members see "Locked by Platform Team" not "Set by your Admin".
    const lockedList = cfg?.fleetPolicy?.lockedFields || [];
    const locked = Object.fromEntries(Object.keys(policy).map((k) => [k, lockedList.includes(`ephemeral.${k}`)]));
    return { mode: config.ephemeralTeardownMode, policy, choices: ttlChoices(policy), locked };
  }

  /**
   * Mark the team catalog templates that allow the timer (Admin flag or offering tag). With a viewer, also how many
   * sandboxes they have running against the per-person limit (a count only), so the picker can say so up front.
   */
  async function markSelfDestruct(catalog, cfg, viewer = null) {
    const info = selfDestructInfo(cfg);
    await flagSpecEphemeral(catalog);
    await addDeployFacts(catalog);
    for (const o of catalog.privateOfferings || []) o.ephemeralReady = Boolean(info) && isEphemeralEligible(o);
    if (info && viewer?.email && info.policy.maxActivePerUser > 0) {
      const { projects } = await safeListProjects(projectsService);
      info.usage = { mine: await mySandboxCount(projects, viewer), limit: info.policy.maxActivePerUser };
    }
    if (info) catalog.selfDestruct = info;
    return catalog;
  }

  /** The version of a catalog item a flavor deploys (its tile's own flavor by default). */
  const versionFor = (item, flavor = item?.flavor) => {
    const want = String(flavor || '').trim().toLowerCase();
    return (item?.privateVersions || []).find((v) => [v.flavor, v.label].some((f) => f && f.toLowerCase() === want)) || item?.privateVersions?.[0] || null;
  };
  /** The publisher's figure for a version, when it has one. */
  const publisherEstimate = (version) => (version?.estimateMs ? { ms: version.estimateMs, source: 'publisher' } : null);

  /** Each template's facts for the exact version it deploys: whether it was validated, and how long it takes. */
  async function addDeployFacts(catalog) {
    const records = await deployPipeline.records().catch(() => ({}));
    for (const o of catalog.privateOfferings || []) {
      const v = versionFor(o);
      const estimate = v && (teamEstimate(records, v.locator) || publisherEstimate(v));
      if (v && (v.validated || estimate)) o.deployFacts = { ...(v.validated ? { validated: v.validated } : {}), ...(estimate ? { estimate } : {}) };
    }
  }

  const stickyCache = new Map();
  /** Sticky resources for projects inside the 2-hour warning window (cached 10 minutes; at most 3 lookups a pass). */
  async function stickyFor(projects) {
    const out = {};
    let budget = 3;
    for (const p of projects) {
      const sd = p.selfDestruct;
      if (!sd || sd.tornDownAt) continue;
      const left = new Date(sd.expiresAt).getTime() - Date.now();
      if (left > WARN_BEFORE_MS || left <= 0) continue;
      const hit = stickyCache.get(p.id);
      if (hit && Date.now() - hit.at < 10 * 60 * 1000) {
        out[p.id] = hit.value;
        continue;
      }
      if (budget <= 0 || !projectsService.stickyResources) continue;
      budget -= 1;
      const value = await projectsService.stickyResources(p.id).catch(() => []);
      stickyCache.set(p.id, { at: Date.now(), value });
      out[p.id] = value;
    }
    return out;
  }

  async function selfDestructBlocks(viewer) {
    if (!timersOn()) return [];
    const { projects } = await safeListProjects(projectsService);
    const timed = projects.filter((p) => p.selfDestruct);
    if (!timed.length) return [];
    const owned = await ownedIds(timed, viewer);
    return selfDestructPulseBlocks({
      projects: timed,
      ownedIds: owned,
      mode: config.ephemeralTeardownMode,
      sticky: await stickyFor(timed),
      viewerOwner: viewer?.email ? ownerOf(viewer) : '',
      admin: viewer?.role === 'admin',
      policy: ephemeralPolicy(await store.getConfig())
    });
  }

  /** Offerings the Team Catalog spec (catalog.json or the team_catalog input) marks `ephemeral: true` allow the timer too. */
  async function flagSpecEphemeral(catalog) {
    const spec = await store.getCatalogSpec().catch(() => ({ offerings: [] }));
    const names = new Set((spec.offerings || []).filter((o) => o?.ephemeral === true).map((o) => String(o.name || '').toLowerCase()));
    if (!names.size) return catalog;
    for (const o of catalog.privateOfferings || []) if (names.has(String(o.name || '').toLowerCase())) o.ephemeral = true;
    return catalog;
  }

  /** The team catalog, knowing which offerings Workplane imported from catalog.json (see src/offeringTypes.js). */
  async function readTeamCatalog(cfg, { flavor = '' } = {}) {
    const spec = await store.getCatalogSpec().catch(() => ({ offerings: [] }));
    return catalogService.getTeamCatalog(cfg, { flavor, imported: spec.offerings || [] });
  }

  /** A team catalog template by ID or name: the saved entry, else an offering read from the private catalog; or null. */
  async function teamTemplate(id, cfg, flavor = '') {
    const same = (d) => [d?.id, d?.name].some((x) => x && String(x).toLowerCase() === String(id || '').toLowerCase());
    const saved = (Array.isArray(cfg.teamCatalogDAs) ? cfg.teamCatalogDAs : []);
    return saved.find((d) => String(d.id || '').toLowerCase() === String(id || '').toLowerCase()) || (await readTeamCatalog(cfg, { flavor }).catch(() => null))?.privateOfferings?.find(same) || null;
  }

  /** Refuse (409) a template Workplane can't deploy: another product type, or no ready version. */
  function requireDeployable(item) {
    if (item?.deployable !== false) return;
    const what = item.productType && ![DEPLOYABLE_TYPE, 'unknown'].includes(item.productType) ? ` (${item.productTypeLabel})` : '';
    throw httpError(409, `${item.label || item.name}${what} can't be started from Workplane. ${item.deployReason || ''}`.trim());
  }

  /** The team catalog item a create request names (by catalogId + offeringId, and flavor when given), or a 400. */
  async function teamCatalogItemFor(body, cfg) {
    const offeringKey = String(body?.offeringId || '').trim().toLowerCase();
    if (!offeringKey) throw httpError(400, 'Pick a template from the team catalog to start a project.');
    // "Default" is how a private offering's only variation used to be named.
    const flavor = String(body?.flavorName || '').trim().toLowerCase().replace(/^default$/, '');
    const catalog = await flagSpecEphemeral(await readTeamCatalog(cfg, { flavor }));
    const item = (catalog.privateOfferings || []).find((o) => [o.id, o.privateOfferingId].some((v) => v && String(v).toLowerCase() === offeringKey));
    if (!item) throw httpError(400, "Projects can only be started from the team catalog, and this template isn't in it. Ask an Admin to add it.");
    const catalogKey = String(body?.catalogId || '').trim().toLowerCase();
    if (catalogKey && item.catalogId && catalogKey !== String(item.catalogId).toLowerCase()) {
      throw httpError(400, "That template's catalog doesn't match the team catalog entry.");
    }
    // Not a deployable type, or no ready version: the caller refuses it with the reason (requireDeployable).
    if (flavor && !(item.liveOffering && !item.deployable)) {
      if ((item.flavorsNotReady || []).some((f) => f.toLowerCase() === flavor)) {
        throw httpError(409, `The ${String(body.flavorName).slice(0, 60)} variation of ${item.label || item.name} has no version that's ready to deploy. An Admin validates one in Catalog Management.`);
      }
      const allowed = [item.flavor, ...(item.liveOffering ? item.privateVersions.flatMap((v) => [v.flavor, v.label]) : []), ...(Array.isArray(item.flavors) ? item.flavors : []), ...(Array.isArray(item.oneClickFlavors) ? item.oneClickFlavors : [])]
        .map((f) => String((f && typeof f === 'object' ? f.label || f.name : f) || '').trim().toLowerCase())
        .filter(Boolean);
      // An entry Workplane imported starts only the flavors it imported, never another one's version.
      const imported = item.liveOffering ? [] : (item.privateVersions || []).flatMap((v) => [v.flavor, v.label]).filter(Boolean).map((f) => f.toLowerCase());
      const missing = imported.length > 0 && !imported.includes(flavor) && flavor !== String(item.flavor || '').trim().toLowerCase();
      if (missing || (allowed.length && !allowed.includes(flavor))) throw httpError(400, `The ${item.label || item.name} template in the team catalog has no "${String(body.flavorName).slice(0, 60)}" flavor.`);
    }
    return item;
  }

  /**
   * The resource group plan for a start request. A template whose real inputs aren't known yet ("checking": import
   * pending or failed, a local run, a curated placeholder) has them read from IBM Cloud's catalog first, so a
   * placeholder never decides; then the allowed group is filled and anything else refused (src/resourceGroups.js).
   * Fails closed for members: no team resource group input, unreadable inputs or no allowed group refuse the start.
   */
  async function resourceGroupPlan(item, { chosen, inputs, cfg, role, flavor }) {
    const allowed = allowedResourceGroups(cfg, config);
    const ids = resourceGroupIds(config);
    let resolved = item;
    if (item?.deployTarget === 'checking' && typeof catalogService.realInputsFor === 'function') {
      const real = await catalogService.realInputsFor(item, flavor).catch(() => null);
      if (real) resolved = withDeployProfileInputs(withResourceGroupPolicy({ ...item, variables: mergeResourceGroupVars(item.variables, real), inputsKnown: true }, allowed, ids), config);
    }
    const groups = enforceResourceGroup(resolved, { chosen, inputs, allowed, ids, role, unknownOk: config.demoMode });
    if (groups.adminsOnly) return { item: resolved, groups }; // created without the deploy profile
    // What the deploy profile can't create (the account-level network rule) is turned off, and said so.
    const { rest, fill, note } = deployProfileInputs(resolved, groups.rest, config);
    return { item: resolved, groups: { ...groups, rest, fill: { ...groups.fill, ...fill }, ...(note ? { note } : {}) } };
  }

  /**
   * The template's owner input (public/ownerEmail.js) for a start request: the address the person gave, or their own
   * when nobody set one. { send, filled }: personal data, so it goes to IBM Cloud Projects and nowhere else.
   */
  function ownerEmailFor(item, inputs, session) {
    const given = inputs && typeof inputs === 'object' ? inputs[OWNER_EMAIL_KEY] : undefined;
    const known = (item?.variables || []).some((v) => v?.key === OWNER_EMAIL_KEY);
    if (known && given !== undefined && given !== null) {
      if (String(given).trim() && !isEmail(given)) throw httpError(400, "The owner's email isn't a valid address.");
      return { send: {}, filled: false }; // their choice (blank too) goes through inputsToSend
    }
    const own = String(session?.email || '').trim();
    return ownerEmailInput(item) && isEmail(own) ? { send: { [OWNER_EMAIL_KEY]: own }, filled: true } : { send: {}, filled: false };
  }

  /**
   * Whether Deploy on this draft still has an owner to set: the template asks for one (admin_email), nobody gave it and
   * nothing was deployed yet. `secrets`: the template has a secret input, or its inputs aren't known. IBM Cloud never
   * returns secrets, so one that's set couldn't be seen or sent back with the owner; it's left alone then.
   */
  async function draftOwnerInput(def, detail, item) {
    const inputs = def.inputs && typeof def.inputs === 'object' ? def.inputs : {};
    if (String(inputs[OWNER_EMAIL_KEY] ?? '').trim() || detail?.last_deployed || detail?.deployed_version || !item) return null;
    const real = item.inputsKnown === false ? await catalogService.realInputsFor?.(item, item.flavor).catch(() => null) : null;
    const full = { ...item, variables: real || item.variables || [] };
    if (!ownerEmailInput(full)) return null;
    return { inputs, canChange: canChangeOwner(full), secrets: (item.inputsKnown === false && !real) || full.variables.some((v) => isSensitiveInput(v) || v?.kind === 'secret') };
  }

  /** Who a draft's deploy belongs to: the project's recorded owner (an Admin may be the one deploying), else the presser. */
  async function draftOwnerEmail(proj, session) {
    const recorded = String((await projectOwners.ownerEmail(proj).catch(() => '')) || '').trim();
    const own = String(session?.email || '').trim();
    return [recorded, own].find(isEmail) || '';
  }

  /**
   * Deploy on a draft with no owner set: give it one, like a new project, and only before its first deploy. `chosen` is
   * what the person deploying it put in the confirm (blank: no owner). Returns a warning when it couldn't.
   */
  async function setDraftOwner(def, detail, item, proj, configId, session, chosen) {
    const draft = await draftOwnerInput(def, detail, item);
    if (!draft) return '';
    const email = chosen !== undefined && draft.canChange ? chosen : await draftOwnerEmail(proj, session);
    if (!email) return '';
    const warning = "Workplane couldn't set this project's owner, so whoever opens its one-time sign-in link first becomes the owner. Its owner should open that link as soon as it's deployed.";
    if (draft.secrets) return warning;
    let same;
    try {
      same = await projectsService.setConfigInput(proj.id, configId, draft.inputs, OWNER_EMAIL_KEY, email);
    } catch (err) {
      logError(`Could not set the owner on project ${proj.id}`, err);
      return warning;
    }
    if (!same) throw httpError(409, `IBM Cloud changed other settings while Workplane set ${proj.name}'s owner, so nothing was deployed. An Admin checks its inputs in IBM Cloud Projects (${proj.consoleUrl || 'https://cloud.ibm.com/projects'}), then choose Deploy again.`);
    return '';
  }

  /**
   * GET /api/projects/:id/deploy-owner, for the confirm, to whoever may deploy it: whose the project will be
   * ({ needed, email?, canChange? }) and, when its self-destruct timer ran out, the new one ({ timer: { hours, expiresAt } }).
   */
  async function deployOwner(projectId, session) {
    const { projects } = await safeListProjects(projectsService);
    const proj = projects.find((p) => p.id === projectId);
    if (!proj) throw httpError(404, 'That project is not on the team list.');
    if (session.role !== 'admin' && !(await ownsProject(proj, session))) throw httpError(403, "Only the project's owner, or an Admin, can deploy it.");
    const configs = Array.isArray(proj.configs) ? proj.configs : proj.configId ? [{ id: proj.configId }] : [];
    if (configs.length !== 1) return { needed: false };
    const next = await restartedTimer(proj);
    const timer = next?.expiry ? { timer: { hours: next.hours, expiresAt: next.expiresAt } } : {};
    if (config.demoMode) return { needed: false, ...timer };
    const detail = await projectsService.getConfigDetail(proj.id, configs[0].id);
    const def = detail?.definition && typeof detail.definition === 'object' ? detail.definition : detail || {};
    const draft = await draftOwnerInput(def, detail, await catalogItemForLocator(def.locator_id, await store.getConfig()));
    if (!draft || draft.secrets) return { needed: false, ...timer };
    return { ...timer, needed: true, email: await draftOwnerEmail(proj, session), canChange: draft.canChange };
  }

  /** A project's trust problem for the tile (Workplane couldn't add it to the deploy profile's trust), or cleared. */
  async function noteDeployTrust(projectId, issue) {
    if (typeof store.updateDeployTrust !== 'function') return;
    await store
      .updateDeployTrust((cur) => {
        const next = { ...cur };
        if (issue) next[projectId] = { reason: String(issue.reason || '').slice(0, 240), ...(issue.transactionId ? { transactionId: String(issue.transactionId).slice(0, 128) } : {}), at: new Date().toISOString() };
        else delete next[projectId];
        return next;
      })
      .catch((err) => logError('Deploy trust', err));
  }

  /**
   * Create a project from a team catalog item (for Admins too). On a template that allows the self-destruct timer the
   * team's policy always applies: no choice means the default timer, and Never only when the policy allows it.
   * Every creation is audited.
   */
  async function createProjectWithTimer(body, session) {
    const cfg = await store.getConfig();
    let item = await teamCatalogItemFor(body, cfg);
    const choice = body?.selfDestruct && typeof body.selfDestruct === 'object' ? body.selfDestruct : null;
    const eligible = timersOn() && isEphemeralEligible(item);
    if (choice && timersOn() && !eligible) throw httpError(400, "This template doesn't allow the self-destruct timer. Ask an Admin to allow it in the team catalog.");
    let timer = null;
    let owner = '';
    const policy = ephemeralPolicy(cfg);
    if (eligible) {
      timer = resolveTtl(choice || {}, policy);
      if (timer.never) timer = null;
      else {
        owner = ownerOf(session);
        if (policy.maxActivePerUser > 0) {
          const { projects } = await safeListProjects(projectsService);
          const mine = await mySandboxCount(projects, session);
          if (mine >= policy.maxActivePerUser) {
            throw httpError(409, `You already have ${mine} project${mine === 1 ? '' : 's'} on a self-destruct timer, the most this team allows (${policy.maxActivePerUser}). Extend or tear one down first, or choose Never if it's allowed.`);
          }
        }
      }
    }
    // A template still being copied into the team catalog (or whose copy failed) can't start projects yet.
    if (item.importState === 'importing' && !item.privateVersions?.length) throw httpError(409, `${item.label || item.name} is still being added to the team catalog. Try again in a minute.`);
    if (item.importState === 'failed' && !item.privateVersions?.length && !config.demoMode) throw httpError(409, `${item.label || item.name} isn't ready: its import into the team catalog didn't finish. Ask an Admin to retry it.`);
    requireDeployable(item);
    // One click deploy: only on a template (and flavor) the team catalog marks One click, so it needs no inputs.
    const deploy = body?.deploy === true;
    if (deploy) {
      const flavorAsked = String(body?.flavorName || item.flavor || '').trim().toLowerCase();
      const ready = (item.oneClickFlavors || []).map((f) => String((f && typeof f === 'object' ? f.label || f.name : f) || '').trim().toLowerCase());
      if (!item.oneClick || (ready.length && flavorAsked && !ready.includes(flavorAsked))) {
        throw httpError(400, `${item.label || item.name} isn't set up for one click deploy. Use Configure & launch to start it as a draft.`);
      }
    }
    // Resource group: only an allowed group (first by default, or the picker's choice), filled into every resource
    // group input; anything else is refused here, before IBM Cloud Projects. Templates that create their own group
    // are Admins only.
    const plan = await resourceGroupPlan(item, { chosen: body?.resourceGroup, inputs: body?.inputs, cfg, role: session?.role, flavor: body?.flavorName || item.flavor });
    item = plan.item;
    const groups = plan.groups;
    const ownerEmail = ownerEmailFor(item, body?.inputs, session);
    const privateVersion = versionFor(item, body?.flavorName || item.flavor);
    // The deploy profile is a catalog Viewer, so a version still in draft has to be made available first.
    if (privateVersion?.locator) await catalogService.ensureVersionUsable?.(privateVersion.locator);
    // Only the team catalog's own identifiers reach IBM Cloud, never ones from the request.
    const created = await projectsService.createProject({
      name: body?.name,
      description: body?.description,
      region: body?.region,
      // Only inputs changed from the template's defaults go to IBM Cloud Projects (Catalog Management stays the source
      // of defaults); read-only inputs can't change and values are typed. Secret values pass through, never stored.
      // The team's own input defaults go too, so they apply even before the private catalog has them; locked inputs
      // are read-only, so a changed value is refused.
      inputs: item.variables?.length ? { ...teamDefaultsToSend(item), ...inputsToSend(item.variables, groups.rest), ...groups.fill, ...ownerEmail.send } : { ...groups.rest, ...groups.fill },
      offeringName: item.label || item.name,
      catalogId: item.catalogId,
      offeringId: item.privateOfferingId || item.id,
      versionLocator: privateVersion?.locator || '',
      flavorName: body?.flavorName || item.flavor,
      // A template whose known inputs have no region doesn't get one: Projects would be sent an input it doesn't declare.
      sendRegion: item.inputsKnown === false || !item.variables?.length || item.variables.some((v) => v?.key === 'region'),
      useDeployProfile: !groups.adminsOnly
    });
    await projectOwners.recordStarted(created.id, session);
    // Workplane set its deploy profile on the configuration, but couldn't add the project to the profile's trust:
    // say so on the tile and in the reply (Deploy tries again), not only in the logs.
    const auth = created.deployAuthorization || {};
    const trustIssue = auth.trustedProfileId && !auth.trusted ? { reason: auth.reason || 'IAM refused it.', transactionId: auth.transactionId || '' } : null;
    if (trustIssue) await noteDeployTrust(created.id, trustIssue);
    const trustWarning = trustIssue ? `The project was created, but Workplane couldn't add it to its deploy profile's trust (${trustIssue.reason}), so deploying it may fail. Deploy tries again; an Admin can add the project in IBM Cloud IAM.` : '';
    const withGroupWarning = (out) => {
      const warning = [out.warning, groups.warning, trustWarning].filter(Boolean).join(' ');
      const notice = [out.notice, groups.note, ownerEmail.filled ? 'You’re set as its owner.' : ''].filter(Boolean).join(' ');
      return { ...out, ...(warning ? { warning } : {}), ...(notice ? { notice } : {}) };
    };
    const flavorText = String(body?.flavorName || item.flavor || 'default flavor').slice(0, 60);
    // Admins-only templates aren't deployed with Workplane's deploy profile: a draft the Admin finishes in IBM Cloud
    // Projects with their own access (Workplane still tracks its status, Activity and diagram).
    const runDeploy = deploy && !groups.adminsOnly;
    const modeText = runDeploy ? 'one click deploy' : 'as a draft';
    const audit = (timerText) =>
      recordEdit(session, `started project ${created.name} from ${item.label || item.name} (${flavorText}) ${modeText}, ${groups.group ? `in resource group ${groups.group}` : groups.adminsOnly ? 'no team resource group input (Admins only, without the deploy profile)' : groups.warning ? 'resource group not checked' : 'resource group from the template'}${groups.note ? ', network rule off' : ''}, ${timerText}`, { action: 'project-create' });
    /** After the audit (and tags): start validating, so the project's tile shows real progress from here on. */
    const finish = groups.adminsOnly
      ? { finishInProjects: { url: created.consoleUrl, text: 'Finish in IBM Cloud Projects: deploy with your own access' } }
      : {};
    const startDeploy = async (project) => {
      if (!runDeploy) return { ...project, ...finish };
      if (!created.configId) {
        return withDeployment(project, { stage: 'failed', reason: "IBM Cloud Projects didn't return the new configuration, so it can't be deployed from here.", consoleUrl: created.consoleUrl, startedAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
      }
      const actor = { name: session?.name || '', email: session?.email || '', role: session?.role || 'member' };
      // What the new configuration really authorizes deploys with: Workplane's deploy profile, when it set one.
      const authorized = config.demoMode || Boolean(auth.trustedProfileId);
      const record = await startDeployment({ projectId: created.id, configId: created.configId, projectName: created.name, consoleUrl: created.consoleUrl, actor, authorized, isNew: true, locator: privateVersion?.locator || '', estimate: config.demoMode && /slow/i.test(created.name) ? { ms: 8000, source: 'team', runs: 3 } : publisherEstimate(privateVersion), ...(trustIssue ? { trustIssue: trustIssue.reason } : {}) });
      return { ...withDeployment(project, record, { viewer: session?.email }), canDeploy: true };
    };
    if (!timer) {
      await audit(eligible ? 'self-destruct timer: Never' : 'no self-destruct timer');
      return withGroupWarning({ project: await startDeploy(created) });
    }
    const expiresAt = formatExpiry(new Date(Date.now() + timer.hours * 60 * 60 * 1000));
    try {
      await projectsService.attachTags(created.id, [`${EXPIRES_TAG}:${expiresAt}`, `${OWNER_TAG}:${owner}`], { crn: created.crn });
    } catch (err) {
      logError(`Self-destruct tags failed for project ${created.id}`, err);
      await audit(`self-destruct timer of ${timer.hours} hours could not be set`);
      return withGroupWarning({ project: await startDeploy(created), warning: "The project was created, but its self-destruct timer couldn't be set, so it won't self-destruct. Try Extend on the project later, or remove it yourself." });
    }
    const iso = new Date(`${expiresAt.slice(0, -1)}:00Z`).toISOString();
    await audit(`${timer.hours}-hour self-destruct timer`);
    return withGroupWarning({
      project: await startDeploy({ ...created, expiresAt: iso, selfDestruct: { expiresAt: iso, owner, tornDownAt: '', teardownFailedAt: '', teardownTransactionId: '', expiresTag: `${EXPIRES_TAG}:${expiresAt}` } }),
      ...(timer.clamped ? { notice: `The timer was capped at ${timer.hours} hours by the team's policy.` } : {}),
      ...(!choice ? { notice: `This template runs on the team's ${timer.hours}-hour self-destruct timer.` } : {})
    });
  }

  /** Extend +24h (bounded by the max TTL): only the project's owner or an Admin. */
  async function extendTimer(projectId, session) {
    if (!timersOn()) throw httpError(404, 'Self-destruct timers are off for this Workplane.');
    const { projects } = await safeListProjects(projectsService);
    const proj = projects.find((p) => p.id === projectId);
    if (proj?.timerElsewhere) throw httpError(409, TIMER_ELSEWHERE);
    if (!proj?.selfDestruct || proj.selfDestruct.tornDownAt) throw httpError(404, 'That project has no self-destruct timer running.');
    if (session.role !== 'admin' && !(await ownsProject(proj, session))) throw httpError(403, "Only the project's owner, or an Admin, can extend its timer.");
    const policy = ephemeralPolicy(await store.getConfig());
    const next = extendedExpiry(proj.selfDestruct.expiresAt, policy);
    const tag = `${EXPIRES_TAG}:${formatExpiry(next)}`;
    if (tag.toLowerCase() === proj.selfDestruct.expiresTag.toLowerCase()) throw httpError(409, `The timer is already at the team's maximum of ${policy.maxTtlHours} hours.`);
    // Old tag off first: if adding the new one fails, the project has no timer (never torn down) rather than two.
    // A failed teardown's marks go with it: the new timer gets its own teardown.
    const now = typeof projectsService.readTimerTags === 'function' ? await projectsService.readTimerTags(proj.id, { crn: proj.crn }) : [proj.selfDestruct.expiresTag];
    if (now.some((t) => t.toLowerCase().startsWith(`${TORN_DOWN_TAG}:`))) throw httpError(409, `${proj.name} was just torn down, so there's no timer to extend. Deploy starts a new one.`);
    await projectsService.detachTags(proj.id, [...new Set([...expiryTags(now), ...teardownMarks(now), proj.selfDestruct.expiresTag])], { crn: proj.crn });
    await projectsService.attachTags(proj.id, [tag], { crn: proj.crn });
    stickyCache.delete(proj.id);
    await recordEdit(session, `extended the self-destruct timer on ${proj.name}`);
    await notify('selfDestruct.extended', { key: `${proj.id}|${tag}`, summary: `${notifyName(session)} extended the self-destruct timer on ${proj.name} to ${formatExpiry(next).replace('T', ' ')} UTC.`, path: `/#project=${encodeURIComponent(proj.id)}` });
    return { projectId: proj.id, expiresAt: new Date(`${formatExpiry(next).slice(0, -1)}:00Z`).toISOString(), previousTag: proj.selfDestruct.expiresTag, tag };
  }

  /** Undo an extension: put the earlier expiry tag back (same owner-or-Admin rule as Extend). */
  async function restoreTimer(projectId, previousTag, currentTag, session) {
    if (!timersOn()) throw httpError(404, 'Self-destruct timers are off for this Workplane.');
    const { projects } = await safeListProjects(projectsService);
    const proj = projects.find((p) => p.id === projectId);
    if (!proj?.selfDestruct || proj.selfDestruct.tornDownAt) throw httpError(404, 'That project has no self-destruct timer running.');
    if (session.role !== 'admin' && !(await ownsProject(proj, session))) throw httpError(403, "Only the project's owner, or an Admin, can change its timer.");
    if (String(proj.selfDestruct.expiresTag).toLowerCase() !== String(currentTag).toLowerCase()) throw httpError(409, 'The timer changed since, so this extension can no longer be undone.');
    await projectsService.detachTags(proj.id, [proj.selfDestruct.expiresTag], { crn: proj.crn });
    await projectsService.attachTags(proj.id, [previousTag], { crn: proj.crn });
    stickyCache.delete(proj.id);
    await recordEdit(session, `undid the timer extension on ${proj.name}`);
    return { projectId: proj.id };
  }

  /** The team catalog entry a configuration's locator_id came from (team catalog copy or offering), or null. */
  async function catalogItemForLocator(locator, cfg) {
    const loc = String(locator || '').trim();
    if (!loc) return null;
    const match = (catalog) => (catalog?.privateOfferings || []).find((o) => (o.privateVersions || []).some((v) => v.locator === loc) || (o.catalogId && loc === `${o.catalogId}.${o.privateOfferingId || o.id}`)) || null;
    const item = match(await readTeamCatalog(cfg).catch(() => null));
    // A private offering's inputs are for one variation at a time: read the one this version belongs to.
    const version = item?.liveOffering ? item.privateVersions.findIndex((v) => v.locator === loc) : 0;
    if (version <= 0) return item;
    const { flavor, label } = item.privateVersions[version];
    return match(await readTeamCatalog(cfg, { flavor: flavor || label }).catch(() => null)) || item;
  }

  // Projects with a Deploy being set up in this process: a second click (or a second person) gets 409, not two runs.
  const deployStarting = new Set();

  /**
   * Deploy (or retry) a project's configuration from Workplane: validate → approve → deploy, run by Workplane's own
   * identity. Members are Viewers in IBM Cloud Projects, so Workplane is where they finish a draft; only the project's
   * owner or an Admin may, and only for a project with one configuration that isn't deploying already. For a member,
   * the configuration must deploy with Workplane's deploy profile (never someone else's authorization) and into a
   * resource group the Admins allow now; templates with no team resource group input stay Admins only.
   */
  async function deployExistingProject(projectId, session, body = {}) {
    const chosen = body?.ownerEmail === undefined || body.ownerEmail === null ? undefined : String(body.ownerEmail).trim();
    if (chosen && !isEmail(chosen)) throw httpError(400, "The owner's email isn't a valid address.");
    const key = String(projectId);
    if (deployStarting.has(key)) throw httpError(409, 'This project is already being deployed.');
    deployStarting.add(key);
    try {
      return await startExistingDeploy(projectId, session, chosen);
    } finally {
      deployStarting.delete(key);
    }
  }

  /** Refuse (409) a configuration on the deploy profile whose template would create its account-level network rule. */
  async function requireNetworkRuleOff(def, proj) {
    let hasInput = false;
    if (!(NETWORK_RULE_KEY in (def.inputs || {}))) {
      const item = await catalogItemForLocator(def.locator_id, await store.getConfig());
      const real = item?.inputsKnown === false ? await catalogService.realInputsFor?.(item, item.flavor).catch(() => null) : null;
      hasInput = (real || item?.variables || []).some((v) => v?.key === NETWORK_RULE_KEY);
    }
    checkConfigNetworkRule(def.inputs, { hasInput, label: proj.name, consoleUrl: proj.consoleUrl });
  }

  /** What the person reads is that nothing was deployed, also when IBM Cloud itself is down; its IDs come along. */
  const timerProblem = (message, cause) => Object.assign(keepUpstream(httpError(503, message), cause), { friendly: { message, code: 'self-destruct-timer' } });

  /**
   * Deploy on a project whose timer ran out (torn down, failed or not): the new timer it gets, the team's default, or
   * null when its timer is still running or it has none. Read from the tags as they are now: a stale expired timer
   * would let the next teardown pass undeploy what's being deployed, so tags that can't be read stop the deploy.
   */
  async function restartedTimer(proj) {
    if (!timersOn() || proj.outsideGroup || typeof projectsService.readTimerTags !== 'function') return null;
    let tags;
    try {
      tags = await projectsService.readTimerTags(proj.id, { crn: proj.crn });
    } catch (err) {
      logError(`Self-destruct timer of project ${proj.id}`, err);
      throw timerProblem(`Workplane couldn't check ${proj.name}'s self-destruct timer, so nothing was deployed. Try again in a minute.`, err);
    }
    const sd = selfDestructFromTags(tags);
    if (!sd) return null;
    const expired = new Date(sd.expiresAt).getTime() <= Date.now();
    if (!expired && !teardownMarks(tags).length) return null;
    const { hours } = resolveTtl({}, ephemeralPolicy(await store.getConfig()));
    const expiry = expired || sd.tornDownAt ? formatExpiry(new Date(Date.now() + hours * 60 * 60 * 1000)) : '';
    return { tags, sd, hours, expiry, expiresAt: expiry ? parseExpiry(expiry).toISOString() : sd.expiresAt };
  }

  /** Start that timer: the new end first, then the old one and the last teardown's marks off. Throws (503) if it can't. */
  async function startTimerAgain(proj, next) {
    const tag = next.expiry ? `${EXPIRES_TAG}:${next.expiry}` : '';
    const old = [...(tag ? expiryTags(next.tags).filter((t) => t.toLowerCase() !== tag.toLowerCase()) : []), ...teardownMarks(next.tags)];
    try {
      if (tag) await projectsService.attachTags(proj.id, [tag], { crn: proj.crn });
      if (old.length) await projectsService.detachTags(proj.id, old, { crn: proj.crn });
    } catch (err) {
      logError(`Self-destruct timer of project ${proj.id}`, err);
      throw timerProblem(`Workplane couldn't start a new self-destruct timer for ${proj.name}, so nothing was deployed: with the old one it would be torn down again. Try again in a minute.`, err);
    }
    stickyCache.delete(proj.id);
    const { sd } = next;
    return { ...proj, expiresAt: next.expiresAt, selfDestruct: { expiresAt: next.expiresAt, expiresTag: tag || sd.expiresTag, owner: sd.owner, tornDownAt: '', teardownFailedAt: '', teardownTransactionId: '' } };
  }

  async function startExistingDeploy(projectId, session, ownerEmail) {
    const { projects } = await safeListProjects(projectsService);
    const proj = projects.find((p) => p.id === projectId);
    if (!proj) throw httpError(404, 'That project is not on the team list.');
    const admin = session.role === 'admin';
    if (!admin && !(await ownsProject(proj, session))) throw httpError(403, "Only the project's owner, or an Admin, can deploy it.");
    const configs = Array.isArray(proj.configs) ? proj.configs : proj.configId ? [{ id: proj.configId, state: proj.status }] : [];
    if (configs.length !== 1) throw httpError(409, configs.length ? 'This project has more than one configuration. An Admin deploys it in IBM Cloud Projects.' : 'This project has no configuration to deploy.');
    const existing = await deployPipeline.get(proj.id);
    if (existing && ACTIVE_DEPLOY_STAGES.has(existing.stage)) throw httpError(409, `${proj.name} is already being deployed.`);
    const state = String(configs[0].state || '').toLowerCase();
    if (/^undeploy(ing)?_failed$/.test(state)) throw httpError(409, `${proj.name} can't be deployed yet: undeploying it didn't finish. An Admin undeploys it again in IBM Cloud Projects first (${proj.consoleUrl || 'https://cloud.ibm.com/projects'}).`);
    if (['deployed', 'deploying', 'validating', 'deleting', 'deleted', 'undeploying'].includes(state)) throw httpError(409, `${proj.name} can't be deployed now (IBM Cloud Projects says ${state}).`);
    // The configuration as IBM Cloud Projects has it now: its authorization and inputs decide, not what Workplane sent.
    const detail = config.demoMode ? null : await projectsService.getConfigDetail(proj.id, configs[0].id);
    // The list can be a minute old: the teardown job, or someone in IBM Cloud Projects, may have started a run since.
    if (['deploying', 'undeploying', 'deleting', 'deleted'].includes(String(detail?.state || '').toLowerCase())) throw httpError(409, `${proj.name} can't be deployed now (IBM Cloud Projects says ${detail.state}).`);
    const def = detail?.definition && typeof detail.definition === 'object' ? detail.definition : detail || {};
    const authz = def.authorizations || detail?.authorizations || {};
    const profileId = String(authz.trusted_profile_id || authz.trusted_profile?.id || '');
    const usesProfile = Boolean(config.projectDeployTrustedProfileId) && profileId === config.projectDeployTrustedProfileId;
    const cfgNow = await store.getConfig();
    const item = config.demoMode ? null : await catalogItemForLocator(def.locator_id, cfgNow);
    // Another product type is refused, for Admins too. The version's state isn't checked: only new projects need a ready
    // one, so a change to catalog.json or the catalog never strands an existing project.
    const found = config.demoMode ? null : catalogService.privateVersionType?.(def.locator_id);
    if (found?.known && !found.deployableType) {
      throw httpError(409, `${proj.name} can't be deployed from Workplane: it uses a catalog product of another type (${found.label}), and Workplane deploys Terraform deployable architectures only.`);
    }
    if (!admin && !config.demoMode) {
      if (!usesProfile) {
        throw httpError(403, config.projectDeployTrustedProfileId
          ? `${proj.name}'s configuration doesn't deploy with Workplane's deploy profile, so only an Admin can deploy it. An Admin sets Workplane's deploy profile on this configuration in IBM Cloud Projects (or deploys it there).`
          : `Workplane has no deploy profile (One Click Deploy Profile is off), so only an Admin can deploy ${proj.name}.`);
      }
      checkConfigResourceGroup(def.inputs, { item, allowed: allowedResourceGroups(cfgNow, config), ids: resourceGroupIds(config), label: proj.name });
    }
    // No authorization at all (an Admins-only template Workplane created without its deploy profile): IBM Cloud
    // Projects can't validate it, so the Admin finishes it there with their own access.
    if (admin && !config.demoMode && !usesProfile && !authz.method && !profileId && !authz.api_key) {
      throw httpError(409, `${proj.name} has no deploy authorization, because Workplane doesn't deploy Admins-only templates with its deploy profile. Finish in IBM Cloud Projects: deploy with your own access (${proj.consoleUrl || 'https://cloud.ibm.com/projects'}).`);
    }
    if (usesProfile && !config.demoMode) await requireNetworkRuleOff(def, proj);
    // Only a version the team catalog still offers: an old project's dropped version isn't published again.
    if (usesProfile && (item?.privateVersions || []).some((v) => v.locator === def.locator_id)) await catalogService.ensureVersionUsable?.(def.locator_id);
    // Nothing above changed anything. From here on the project gets its owner, its timer and its trust, then deploys.
    const nextTimer = await restartedTimer(proj);
    const ownerWarning = config.demoMode ? '' : await setDraftOwner(def, detail, item, proj, configs[0].id, session, ownerEmail);
    // Before the trust: the teardown job takes a torn down project's trust off only while its timer is still the old one.
    const timed = nextTimer ? await startTimerAgain(proj, nextTimer) : proj;
    // IBM Cloud Projects uses the profile only for projects it trusts: add this one again (no change when it's there).
    let trustIssue = null;
    if (usesProfile && typeof projectsService.ensureDeployTrust === 'function') {
      const t = await projectsService.ensureDeployTrust(String(proj.crn || ''), proj.name);
      trustIssue = t?.ok ? null : { reason: t?.reason || 'IAM refused it.', transactionId: t?.transactionId || '' };
      await noteDeployTrust(proj.id, trustIssue);
    }
    const actor = { name: session?.name || '', email: session?.email || '', role: session?.role || 'member' };
    const record = await startDeployment({ projectId: proj.id, configId: configs[0].id, projectName: proj.name, consoleUrl: proj.consoleUrl, actor, authorized: config.demoMode || usesProfile, locator: def.locator_id || '', estimate: publisherEstimate((item?.privateVersions || []).find((v) => v.locator === def.locator_id)), ...(trustIssue ? { trustIssue: trustIssue.reason } : {}) });
    await recordEdit(session, `started deploying project ${proj.name} from Workplane${nextTimer?.expiry ? `, with a new ${nextTimer.hours}-hour self-destruct timer` : ''}`, { action: 'project-deploy' });
    return { project: withDeployment(timed, record, { viewer: session?.email }), ...(ownerWarning ? { warning: ownerWarning } : {}) };
  }

  /* ---------- UI actions that agents may also take (see src/agentActions.js) ---------- */

  /** PUT /api/notes. Team notes follow the console: save now, then sync to the repo in the background, unless
   * the team requires pull requests for notes (governance.prRequiredFor in console.json). */
  async function saveTeamNotes(body, session) {
    const isAdmin = session.role === 'admin';
    if (!isAdmin && (await store.getConfig()).notesMode === 'admins') {
      throw httpError(403, 'Only Admins can edit team notes here (Customize → Team notes editing).');
    }
    if (await repoSync.isGoverned('notes')) {
      // Same rule as pins: a governed change opens a pull request, and only Admins propose those.
      if (!isAdmin) throw httpError(403, 'Team notes changes need a reviewed pull request here, so only Admins can change them.');
      const edit = await managedEdit({
        session,
        what: 'update team notes',
        buildNext: async (model) => ({ ...model, notes: { heading: String(body?.heading ?? model.notes.heading ?? ''), title: String(body?.title ?? model.notes.title), markdown: String(body?.markdown ?? '') } }),
        applyLocally: () => store.saveNotes(body, session.name || session.email),
        unchanged: () => store.getNotes()
      });
      return withRepo(edit.result, edit);
    }
    const saved = await store.saveNotes(body, session.name || session.email);
    if (session.agent) await recordEdit(session, 'updated team notes');
    repoSync.scheduleBackgroundSync({ actor: session });
    return saved;
  }

  /** PUT /api/config/pinned-outputs. Pins save now and sync in the background, unless pins are governed. */
  async function pinOutput(body, session) {
    if (await repoSync.isGoverned('pins')) {
      if (session.role !== 'admin') throw httpError(403, 'Pins need a reviewed pull request here, so only Admins can change them.');
      const edit = await managedEdit({
        session,
        what: `${body.pinned === false ? 'unpin' : 'pin'} ${String(body.outputKey || 'an output').slice(0, 40)}`,
        buildNext: async (model) => {
          const preview = await store.previewConfig({ pinnedOutputs: togglePinnedOutput(model.console.pinnedOutputs, body.projectId, body.outputKey, body.pinned) });
          model.console = { ...model.console, pinnedOutputs: consoleJsonFromConfig(preview).pinnedOutputs };
          return model;
        },
        applyLocally: async () => (await store.updatePinnedOutputs(body.projectId, body.outputKey, body.pinned)),
        unchanged: async () => (await store.getConfig()).pinnedOutputs || {}
      });
      return withRepo({ pinnedOutputs: edit.result }, edit);
    }
    const pinnedOutputs = await store.updatePinnedOutputs(body.projectId, body.outputKey, body.pinned);
    if (session.agent) await recordEdit(session, `${body.pinned === false ? 'unpinned' : 'pinned'} ${String(body.outputKey).slice(0, 40)}`);
    repoSync.scheduleBackgroundSync({ actor: session });
    return { pinnedOutputs };
  }

  /** PUT /api/me/app-prefs: the signed-in person's own app choices and order. */
  async function saveAppPrefs(body, session) {
    const patch = {};
    if (body.optionalAppIds !== undefined) {
      const cfg = await store.getConfig();
      const optionalSet = new Set(cfg.apps.filter((a) => a.visibility === 'available').map((a) => a.id));
      const requested = Array.isArray(body.optionalAppIds) ? body.optionalAppIds : [];
      patch.optionalAppIds = requested.filter((id) => optionalSet.has(id));
    }
    if (Array.isArray(body.appOrder)) patch.appOrder = body.appOrder;
    if (Array.isArray(body.projectOrder)) patch.projectOrder = body.projectOrder;
    return store.updateUserPrefs(session.email, patch);
  }

  /** PUT /api/broadcast (Admins). */
  async function postBroadcast(body, session) {
    auth.requireAdmin(session);
    const cfg = await store.getConfig();
    if (!broadcastsEnabled(cfg)) {
      throw httpError(403, cfg.fleetPolicy?.lockedFields?.includes('broadcastsEnabled') ? `Broadcast banners are turned off by the ${LOCKED_BY} (fleet_policy).` : 'Broadcast banners are turned off. Turn them on in Customize first.');
    }
    const prev = await activeBroadcast(store, cfg);
    const next = buildBroadcast(body, { actor: displayName(session), prev });
    await store.saveBroadcast(next);
    const expires = next.expiresAt ? `until ${next.expiresAt}` : 'until cleared';
    await store.appendAudit({ action: prev ? 'broadcast-edit' : 'broadcast-post', actor: displayName(session), actorEmail: session.email || '', detail: `${SEVERITY_LABELS[next.severity]} ${expires}: ${next.text}` });
    if (next.severity === 'red_alert' && !(prev?.severity === 'red_alert' && prev?.text === next.text)) {
      await notify('team.redAlert', { key: `${next.id}|${next.text}`, summary: `Red Alert from ${notifyName(session)}: ${next.text}`, path: '/' });
    }
    return { prev, next };
  }

  /** DELETE /api/broadcast (Admins). */
  async function clearBroadcast(session) {
    auth.requireAdmin(session);
    const prev = await store.getBroadcast();
    await store.saveBroadcast(null);
    if (prev) await store.appendAudit({ action: 'broadcast-clear', actor: displayName(session), actorEmail: session.email || '', detail: `Cleared ${SEVERITY_LABELS[prev.severity] || ''}: ${prev.text}`.slice(0, 300) });
    return { prev };
  }

  /** Undo for an agent's broadcast change: put the earlier banner back (or clear it). Admins only, like the UI. */
  async function restoreBroadcast(prev, session) {
    auth.requireAdmin(session);
    if (!prev) return clearBroadcast(session);
    await store.saveBroadcast(prev);
    await store.appendAudit({ action: 'broadcast-edit', actor: displayName(session), actorEmail: session.email || '', detail: `Restored ${SEVERITY_LABELS[prev.severity] || ''}: ${prev.text}`.slice(0, 300) });
    return { restored: true };
  }

  /** PUT /api/skills/<name> (Admins). `forceReview` always opens a pull request (an agent's proposal). */
  async function saveSkill(rawName, rawContent, session, { forceReview = false, approved = false } = {}) {
    if (!approved) auth.requireAdmin(session);
    const name = sanitizeSkillName(rawName);
    const content = String(rawContent ?? '');
    if (await repoSync.getConnection()) {
      // Skills saved to the repo must pass the same checks the import applies.
      const { errors } = validateSkillFile(name, withEnabledFlag(content, name, true));
      if (errors.length) throw httpError(400, `SKILL.md ${errors[0].path === '/' ? '' : `${errors[0].path} `}${errors[0].message}.`);
    }
    const edit = await managedEdit({
      session,
      what: `${forceReview ? 'propose' : 'update'} the ${name} skill`,
      forceReview,
      buildNext: async (model) => {
        if (!content.trim()) throw httpError(400, 'Skill content cannot be empty.');
        if (Buffer.byteLength(content, 'utf8') > 256 * 1024) throw httpError(400, 'Skill file is too large (max 256 KB).');
        const existing = model.skills[name];
        model.skills[name] = { content: stripEnabledFlag(content), enabled: existing ? existing.enabled : true };
        return model;
      },
      applyLocally: () => store.putSkill(name, content),
      unchanged: async () => store.getSkill(name).catch(() => ({ name, content: '', enabled: false }))
    });
    return withRepo(edit.result, edit);
  }

  /**
   * Passkeys: whoever opens an invite link becomes the person it's for, so someone who loses the Admin role may have kept a
   * way in as somebody else. Takes the role away (`act`, which asks IBM Cloud), then ends the sign-in, and the agents' keys,
   * of everyone who got in through their links, except the people the Admin doing this vouches for (`keepSignIn`). Until
   * then nobody can use that person's links; if IBM Cloud refuses, nobody is reset. `gone`: they leave the team, so what they
   * sign in with goes first. Returns { out, reset }: what `act` said and the addresses that were reset.
   */
  async function endAdmin(session, email, body, { gone = false } = {}, act = async () => null) {
    const hold = await passkeys.holdInvites(session, email, { gone, keep: body?.keepSignIn });
    const out = await act().catch(async (err) => {
      await passkeys.letGo(hold).catch((e) => logError('Letting someone invite again after a failed role change (in 10 minutes they can)', e));
      throw err;
    });
    const reset = await passkeys.endInvited(session, hold);
    for (const whose of reset) await auth.revokeTokensForOwner(whose).catch((err) => logError('Revoking agent keys after a sign-in reset', err));
    return { out, reset };
  }

  /**
   * Before a role change or removal: Admins set by the deployment's admin_emails can't be demoted here (409), and the
   * last Admin (team Admins plus admin_emails) can't be demoted or removed (409). With passkeys only Admins who have one
   * count: the others can't get in. Nobody removes themselves. Returns the member, when found.
   */
  async function guardAdminChange(req, memberId, change, session = null) {
    const team = await iamService.listTeam();
    const members = team.members || [];
    const target = members.find((m) => m.iamId === memberId) || null;
    if (change === 'promote') return target;
    const email = String(target?.email || '').toLowerCase();
    const fixedAdmins = (config.adminEmails || []).map((e) => String(e).toLowerCase());
    if (change === 'demote' && email && fixedAdmins.includes(email)) {
      throw httpError(409, "This Admin is set by the deployment's admin_emails input, so the role can't be changed here. Change admin_emails in the project configuration instead.");
    }
    if (change === 'remove' && email && email === String(session?.email || '').toLowerCase()) {
      throw httpError(409, 'You can’t remove yourself from the team. Ask another Admin to do it.');
    }
    const admins = new Set([...members.filter((m) => m.role === 'admin').map((m) => String(m.email || m.iamId).toLowerCase()), ...fixedAdmins]);
    const targetKey = email || String(memberId).toLowerCase();
    if (passkeyMode) {
      // Removing someone takes their passkeys too, also from an admin_emails Admin.
      if (target?.role !== 'admin' && !fixedAdmins.includes(email)) return target;
      const canGetIn = await passkeys.canGetIn(req);
      if (![...admins].some((a) => a !== targetKey && canGetIn.has(a))) {
        throw httpError(409, `Workplane needs at least one other Admin who has a passkey. Make someone else an Admin, and wait until they have signed in, before you ${change === 'remove' ? 'remove' : 'demote'} this one.`);
      }
      return target;
    }
    // An admin_emails Admin stays an Admin after removal from the access groups, so they still count.
    if (target?.role === 'admin' && !fixedAdmins.includes(email)) admins.delete(targetKey);
    else if (target?.role === 'admin') return target;
    if (target?.role === 'admin' && admins.size === 0) {
      throw httpError(409, `Workplane needs at least one Admin. Make someone else an Admin before you ${change === 'remove' ? 'remove' : 'demote'} the last one.`);
    }
    return target;
  }

  function withRepo(payload, edit) {
    if (edit.pendingReview) return { ...payload, pendingReview: edit.pendingReview };
    if (edit.commitSha) return { ...payload, repoCommit: edit.commitSha };
    if (edit.repoSyncing) return { ...payload, repoSyncing: true };
    return payload;
  }

  // Cards (src/cards/): small views of what's already here, for Home and Ask.
  const cards = createCards({
    store,
    managedEdit,
    withRepo,
    requireAdmin: (session) => auth.requireAdmin(session),
    requireFreshAdmin,
    sources: {
      listProjects: async () => projectsWithDeployments(await projectOwners.withOwners(await projectsService.listProjects())),
      statusPulse: async (session, cfg) => statusWithRepo(cfg, { viewer: session, apps: cfg.apps, appsCount: cfg.apps.length, scenario: config.demoMode ? 'alerts' : 'live', pinnedAppIds: (await store.getUserPrefs(session.email)).optionalAppIds }),
      auditLog: () => auditLog(200),
      teamCatalog: (cfg) => readTeamCatalog(cfg),
      allowance: (email, cfg) => watsonxService.getAllowance(email, cfg)
    }
  });

  async function addTeamDaLocally(body, actorEmail) {
    const consoleConfig = await store.getConfig();
    const result = await catalogService.addDaToTeamCatalog({ da: body, consoleConfig, actorEmail });
    if (!result.alreadyPresent) {
      await store.updateConfig({ teamCatalogDAs: [...(consoleConfig.teamCatalogDAs || []), result.item] });
    }
    return result;
  }

  async function removeTeamDaLocally(id) {
    const consoleConfig = await store.getConfig();
    const result = await catalogService.removeDaFromTeamCatalog({ id, consoleConfig });
    await store.updateConfig({ teamCatalogDAs: result.remaining });
    return result;
  }

  /** Team catalog offerings sourced from a repo get their diagrams from that repo's ibm_catalog.json. */
  async function addRepoOfferingDiagrams(catalog) {
    const spec = await store.getCatalogSpec().catch(() => ({ offerings: [] }));
    const list = catalog.privateOfferings || (catalog.privateOfferings = []);
    for (const o of (spec.offerings || []).slice(0, 20)) {
      if (!o.repo) continue;
      const arch = await repoSync.repoArchitecture(o.repo, o.name).catch(() => null);
      const existing = list.find((x) => String(x.name || '').toLowerCase() === o.name.toLowerCase());
      if (existing?.deployable === false) continue;
      const oneClickFlavors = existing?.oneClick ? existing.oneClickFlavors : arch?.oneClickFlavors || [];
      const extra = {
        oneClick: oneClickFlavors.length > 0,
        oneClickFlavors,
        version: existing?.version || o.version,
        variations: existing?.variations?.length ? existing.variations : arch?.variations?.length ? arch.variations : o.flavors || [],
        diagrams: existing?.diagrams?.length ? existing.diagrams : arch?.diagrams || [],
        ...(!existing?.variables?.length && arch?.variables?.length ? { variables: arch.variables } : {})
      };
      if (existing) Object.assign(existing, extra);
      else list.push({ id: o.name, name: o.name, label: o.label, description: o.description || '', consoleUrl: catalog.teamCatalogUrl, inTeamCatalog: true, source: 'custom', ...extra, productType: DEPLOYABLE_TYPE, productTypeLabel: 'Deployable architecture', deployable: false, deployReason: "Workplane can't find it in the team's private catalog right now (it's imported from catalog.json on a sync).", oneClick: false, oneClickFlavors: [] });
    }
    return catalog;
  }

  /** Each project's configurations and deployed resources (capped, cached by the service); unavailable ones are marked, never invented. */
  async function projectResourcesFor(projects) {
    if (!projectsService.getProjectResources) return {};
    const list = (projects || []).slice(0, SECTION_CAPS.resourceProjects);
    const pairs = await Promise.all(
      list.map(async (p) => [p.id, await projectsService.getProjectResources(p.id).catch(() => ({ id: p.id, unavailable: true, configs: [] }))])
    );
    return Object.fromEntries(pairs);
  }

  /**
   * Everything the AI context needs, gathered once; `prefs` (a signed-in person's app prefs) adds their pins, and
   * `admin` lets Admins see every Activity entry; otherwise `reader` (activityReader) decides, and without one it's the
   * team-wide changes.
   */
  async function gatherAgentContext({ prefs = null, admin = false, reader = null } = {}) {
    const consoleConfig = await store.getConfig();
    const [notes, skills, projectsResult, catalog, repo, teamResult, rawAudit] = await Promise.all([
      notesWithSamples(consoleConfig),
      store.listEnabledSkills(),
      safeListProjects(projectsService).catch((err) => (logError('AI context projects', err), { projects: [], error: PROJECTS_UNAVAILABLE_MESSAGE })),
      readTeamCatalog(consoleConfig),
      repoSync.describeForAgents(),
      iamService.listTeam().catch(() => null),
      auditLog(60, consoleConfig).catch(() => null)
    ]);
    const projects = catalogService.resolveProjectArchitectures
      ? await catalogService.resolveProjectArchitectures(projectsResult.projects).catch(() => projectsResult.projects)
      : projectsResult.projects;
    await addRepoOfferingDiagrams(catalog);
    const resources = await projectResourcesFor(projects);
    const [statusPulse, ci, ibmStatus] = await Promise.all([
      statusWithRepo(consoleConfig, {
        apps: consoleConfig.apps,
        appsCount: consoleConfig.apps.length,
        pinnedAppIds: prefs?.optionalAppIds || [],
        scenario: config.demoMode ? 'alerts' : 'live'
      }).catch(() => ({ blocks: [] })),
      Object.keys(consoleConfig.projectRepos || {}).length
        ? repoSync.insights({ projects, consoleConfig }).catch(() => ({ projects: {} }))
        : { projects: {} },
      statusService.getIbmCloudStatus
        ? statusService.getIbmCloudStatus({ projects, resourcesByProject: resources }).catch(() => ({ available: false, reason: 'IBM Cloud status feed unavailable right now.', notices: [] }))
        : null
    ]);
    const broadcast = viewForAgents((await activeBroadcast(store, consoleConfig).catch(() => null)) || (demoContentOn(consoleConfig) && broadcastsEnabled(consoleConfig) ? sampleBroadcast() : null));
    const members = Array.isArray(teamResult?.members) ? teamResult.members : [];
    const workspace = {
      region: config.region,
      teamCount: members.length,
      adminCount: members.filter((m) => m.role === 'admin').length,
      mcpEnabled: consoleConfig.mcpEnabled !== false,
      broadcastsEnabled: consoleConfig.broadcastsEnabled !== false,
      aiModelId: consoleConfig.aiModelId || config.watsonxModelId || ''
    };
    const seenAudit = reader && rawAudit ? readerEntries(rawAudit, consoleConfig, reader) : rawAudit;
    const recentActivity = rawAudit === null ? null : activityForAgents(admin ? rawAudit : eventsSince(seenAudit, '', { admin: false, limit: 60 }), { limit: 20 });
    return {
      consoleConfig, notes, skills, projects, catalog, repo, statusPulse, projectCi: ci.projects || {}, prefs, broadcast, workspace, recentActivity,
      resources, ibmStatus, projectsUnavailable: projectsResult.error || ''
    };
  }

  /**
   * Demo mode (console `sampleData`): sample notes, a broadcast and Activity on top of the real ones, built on read and
   * never stored (see sampleContent.js). The local DEMO_MODE has its own sample workspace, so it adds nothing there.
   */
  /** The request's attachments, or a 403 when attachments or Ask are off. Returns the raw list for prepareAttachments. */
  function checkAttachmentsAllowed(cfg, list) {
    if (!Array.isArray(list) || !list.length) return list;
    if (cfg.aiEnabled === false || config.watsonxEnabled === false) throw httpError(403, 'Attachments need the AI assistant, which is turned off in this Workplane.');
    if (cfg.aiAttachments === false) {
      throw httpError(403, cfg.fleetPolicy?.lockedFields?.includes('aiAttachments') ? `Ask attachments are turned off by the ${LOCKED_BY} (fleet_policy).` : 'Ask attachments are turned off in this Workplane.');
    }
    return list;
  }

  function demoContentOn(cfg) {
    return cfg?.sampleData === true && !config.demoMode;
  }
  async function auditLog(limit, cfg = null, options = {}) {
    const consoleConfig = cfg || (await store.getConfig());
    return withSampleActivity(await store.getAuditLog(limit, options), { on: demoContentOn(consoleConfig), limit });
  }
  /** The changes since `since` for a signed-in person (Catch me up and its count); members read only what Activity shows them. */
  async function eventsFor(session, since, cfg = null) {
    const consoleConfig = cfg || (await store.getConfig());
    const admin = session.role === 'admin';
    const entries = await auditLog(200, consoleConfig);
    return eventsSince(admin ? entries : memberEntries(entries, consoleConfig, session.email), since, { admin });
  }
  async function notesWithSamples(cfg) {
    const notes = await store.getNotes();
    return demoContentOn(cfg) && !String(notes?.markdown || '').trim() ? { ...notes, ...sampleNotes() } : notes;
  }

  /** A signed-in person's app prefs for session-based docs; MCP tokens are team-level and get none. */
  async function personalPrefs(session) {
    if (!session || String(session.scope || '').startsWith('mcp') || !session.email) return null;
    return store.getUserPrefs(session.email).catch(() => null);
  }

  const docsBuilder = {
    async renderDoc(rawName, requestBase = '', { prefs = null, scope = null, admin = null, reader = null } = {}) {
      // Links point at this Workplane: the caller's request origin (auth.getBaseUrl), else PUBLIC_BASE_URL; localhost only
      // for a local demo, never in a deployed Workplane.
      const baseUrl = requestBase || config.publicBaseUrl || (config.demoMode ? `http://localhost:${config.port}` : '');
      const name = String(rawName || '').trim();
      if (name === 'DESIGN.md') {
        return buildDesignMd({ consoleConfig: await store.getConfig() });
      }
      if (name !== 'AGENTS.md' && name !== 'WORKSPACE.md') return null;
      // Over MCP, the docs follow the Admin's MCP scope.
      // `reader`: the docs show the Activity their reader may see (activityReader).
      const full = await gatherAgentContext({ prefs, reader });
      const scoped = scope ? scopeContext(full, scope) : full;
      // Over MCP a member's key reads the member view: no excluded apps or Admin-only shortcuts (admin === false).
      const ctx = admin === false
        ? { ...scoped, consoleConfig: { ...scoped.consoleConfig, apps: appsForRole(scoped.consoleConfig.apps, false), shortcuts: shortcutsForRole(scoped.consoleConfig.shortcuts, false) } }
        : scoped;
      if (name === 'AGENTS.md') {
        return buildAgentsMd({ baseUrl, config, consoleConfig: ctx.consoleConfig, notes: ctx.notes, enabledSkills: ctx.skills, repo: ctx.repo, context: ctx });
      }
      return buildWorkspaceMd({ baseUrl, config, projects: ctx.projects, catalog: ctx.catalog, statusPulse: ctx.statusPulse, context: ctx });
    }
  };

  // MCP session id → client name (from initialize), so per-call audit entries name the client. Bounded, in memory.
  const mcpClients = new Map();
  function rememberMcpClient(id, name) {
    if (!id || !name) return;
    mcpClients.set(id, String(name).slice(0, 64));
    if (mcpClients.size > 500) mcpClients.delete(mcpClients.keys().next().value);
  }

  /**
   * One log line per /mcp request, written when the connection closes, so a client that stalls can be traced in the
   * Code Engine logs: HTTP method, JSON-RPC methods, status, time, whether the reply finished, and the transport
   * headers that decide the protocol path. Never the token, body or caller's email.
   */
  const mcpLog = overrides.mcpLog !== undefined ? overrides.mcpLog : process.env.NODE_TEST_CONTEXT ? null : (line) => console.log(line);
  function logMcpRequest(req, res) {
    if (!mcpLog) return;
    const started = Date.now();
    res.once('close', () => {
      const h = req.headers;
      mcpLog(JSON.stringify({
        level: res.statusCode >= 500 || !res.writableFinished ? 'warn' : 'info',
        msg: 'MCP request',
        method: req.method,
        rpc: res.mcpRpc || undefined,
        status: res.statusCode,
        ms: Date.now() - started,
        finished: res.writableFinished,
        accept: String(h.accept || '').slice(0, 80) || undefined,
        protocolVersion: String(h['mcp-protocol-version'] || '').slice(0, 20) || undefined,
        session: Boolean(h['mcp-session-id']),
        client: mcpClients.get(String(h['mcp-session-id'] || '').trim().slice(0, 64)) || res.mcpClient || undefined
      }));
    });
  }

  /*
   * Governed agent writes: each action calls the same function as its UI route, as the key's owner (current role).
   * check() refuses up front what the owner could never do, so nothing waits for approval in vain.
   */
  const NOTE_MAX = 4000;
  /** True when a linked, writable team repo can take a pull request now. */
  const repoCanReview = async () => {
    const conn = await repoSync.getConnection();
    if (!conn || (await repoSync.isAwaitingExport())) return false;
    return repoSync.assertWritable(conn).then(() => true, () => false);
  };
  const sameEmail = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
  const agentActionDefs = {
    extend_self_destruct: {
      describe: (a) => `extend the self-destruct timer on project ${String(a.project_id || '').slice(0, 64)}`,
      async check(a, owner) {
        if (!String(a.project_id || '').trim()) throw httpError(400, 'project_id is required.');
        if (!timersOn()) throw httpError(404, 'Self-destruct timers are off for this Workplane.');
        const { projects } = await safeListProjects(projectsService);
        const proj = projects.find((p) => p.id === a.project_id);
        if (!proj?.selfDestruct || proj.selfDestruct.tornDownAt) throw httpError(404, 'That project has no self-destruct timer running.');
        if (owner.role !== 'admin' && !(await ownsProject(proj, owner))) throw httpError(403, "Only the project's owner, or an Admin, can extend its timer.");
      },
      async apply(a, owner) {
        const out = await extendTimer(String(a.project_id), owner);
        const { previousTag, tag, ...result } = out;
        return { result, before: { expiresTag: previousTag }, after: { expiresTag: tag }, undo: { projectId: out.projectId, previousTag, tag } };
      },
      undo: (u, actor) => restoreTimer(u.projectId, u.previousTag, u.tag, actor)
    },
    start_project_from_team_catalog: {
      describe: (a) => `start project "${String(a.name || '').slice(0, 60)}" from the team catalog template ${String(a.offering_id || '').slice(0, 60)}`,
      async check(a, owner) {
        if (!String(a.name || '').trim()) throw httpError(400, 'name is required.');
        const cfg = await store.getConfig();
        const item = await teamCatalogItemFor({ offeringId: a.offering_id, catalogId: a.catalog_id, flavorName: a.flavor_name }, cfg);
        requireDeployable(item);
        // Refuse a resource group outside the allowed ones (or a member starting an Admins-only template) before approval.
        await resourceGroupPlan(item, { chosen: a.resource_group, cfg, role: owner?.role, flavor: a.flavor_name || item.flavor });
      },
      async apply(a, owner) {
        const hours = Number.parseInt(a.self_destruct_hours, 10);
        const body = { offeringId: a.offering_id, catalogId: a.catalog_id, flavorName: a.flavor_name, name: a.name, description: a.description, region: a.region, resourceGroup: a.resource_group, ...(hours > 0 ? { selfDestruct: { choice: 'custom', customHours: hours } } : {}) };
        const out = await createProjectWithTimer(body, owner);
        return { result: out, after: { projectId: out.project?.id, name: out.project?.name } };
      }
    },
    add_team_note: {
      describe: (a) => `add to team notes: "${String(a.text || '').replace(/\s+/g, ' ').slice(0, 80)}"`,
      async check(a, owner) {
        const text = String(a.text || '').trim();
        if (!text) throw httpError(400, 'text is required.');
        if (text.length > NOTE_MAX) throw httpError(400, `Keep a note to ${NOTE_MAX} characters.`);
        if (owner.role !== 'admin' && (await store.getConfig()).notesMode === 'admins') throw httpError(403, 'Only Admins can edit team notes here, so this key can not add notes.');
        if (owner.role !== 'admin' && (await repoSync.isGoverned('notes'))) throw httpError(403, 'Team notes changes need a reviewed pull request here, so only Admins can change them.');
      },
      async apply(a, owner) {
        const before = await store.getNotes();
        const markdown = `${String(before.markdown || '').replace(/\s+$/, '')}\n\n${String(a.text).trim()}`.trimStart();
        const result = await saveTeamNotes({ markdown }, owner);
        return { result: { updatedAt: result.updatedAt || null, ...(result.pendingReview ? { pendingReview: result.pendingReview } : {}) }, before: { markdown: before.markdown }, after: { markdown }, undo: { markdown: before.markdown, expected: markdown } };
      },
      async undo(u, actor) {
        const now = await store.getNotes();
        if (now.markdown !== u.expected) throw httpError(409, 'Team notes changed since, so this can no longer be undone in one click. Edit team notes instead.');
        return saveTeamNotes({ markdown: u.markdown }, actor);
      }
    },
    propose_skill: {
      describe: (a) => `propose the ${sanitizeSkillName(a.name)} skill`,
      async check(a) {
        sanitizeSkillName(a.name);
        const content = String(a.content || '');
        if (!content.trim()) throw httpError(400, 'Skill content cannot be empty.');
        if (Buffer.byteLength(content, 'utf8') > 256 * 1024) throw httpError(400, 'Skill file is too large (max 256 KB).');
        const { errors } = validateSkillFile(sanitizeSkillName(a.name), withEnabledFlag(content, sanitizeSkillName(a.name), true));
        if (errors.length) throw httpError(400, `SKILL.md ${errors[0].path === '/' ? '' : `${errors[0].path} `}${errors[0].message}.`);
      },
      // A pull request straight away only for an Admin-owned key with a writable team repo; otherwise an Admin approves.
      canPullRequest: async (owner) => owner.role === 'admin' && (await repoCanReview()),
      async apply(a, owner) {
        const repo = await repoCanReview();
        const approved = Boolean(owner.agent?.approvedBy);
        if (!repo && !approved) throw httpError(409, 'Skill proposals need an Admin to approve them.');
        const result = await saveSkill(a.name, a.content, owner, { forceReview: Boolean(repo), approved });
        return { result: { name: result.name || sanitizeSkillName(a.name), ...(result.pendingReview ? { pendingReview: result.pendingReview } : {}) } };
      }
    },
    pin_project_output: {
      describe: (a) => `${a.pinned === false ? 'unpin' : 'pin'} output ${String(a.output_key || '').slice(0, 60)} on project ${String(a.project_id || '').slice(0, 64)}`,
      async check(a, owner) {
        if (!String(a.project_id || '').trim() || !String(a.output_key || '').trim()) throw httpError(400, 'project_id and output_key are required.');
        if (owner.role !== 'admin' && (await repoSync.isGoverned('pins'))) throw httpError(403, 'Pins need a reviewed pull request here, so only Admins can change them.');
      },
      async apply(a, owner) {
        const pinned = a.pinned !== false;
        const before = ((await store.getConfig()).pinnedOutputs || {})[a.project_id] || [];
        const result = await pinOutput({ projectId: a.project_id, outputKey: a.output_key, pinned }, owner);
        const changed = before.includes(a.output_key) !== pinned;
        return { result, before: { pinned: before.includes(a.output_key) }, after: { pinned }, undo: changed ? { projectId: a.project_id, outputKey: a.output_key, pinned: !pinned } : null };
      },
      undo: (u, actor) => pinOutput(u, actor)
    },
    reorder_apps: {
      describe: (a) => `reorder their apps (${(Array.isArray(a.app_ids) ? a.app_ids : []).length} moved)`,
      async check(a) {
        if (!Array.isArray(a.app_ids) || !a.app_ids.length) throw httpError(400, 'app_ids must list at least one app id.');
      },
      async apply(a, owner) {
        const prefs = await store.getUserPrefs(owner.email);
        const ids = (await store.getConfig()).apps.map((x) => x.id);
        const wanted = [...new Set(a.app_ids.map(String))].filter((id) => ids.includes(id));
        const rest = (prefs.appOrder?.length ? prefs.appOrder : ids).filter((id) => !wanted.includes(id));
        const appOrder = [...wanted, ...rest];
        await saveAppPrefs({ appOrder }, owner);
        return { result: { appOrder }, before: { appOrder: prefs.appOrder || [] }, after: { appOrder }, undo: { email: owner.email, appOrder: prefs.appOrder || [] } };
      },
      async undo(u, actor) {
        if (!sameEmail(actor.email, u.email)) throw httpError(403, 'Only the key owner can undo a change to their own apps.');
        return saveAppPrefs({ appOrder: u.appOrder }, actor);
      }
    },
    post_broadcast: {
      describe: (a) => `post a ${String(a.severity || '')} broadcast: "${String(a.text || '').slice(0, 80)}"`,
      async check(a, owner) {
        auth.requireAdmin(owner);
        buildBroadcast({ severity: a.severity, text: a.text, runbookUrl: a.runbook_url, expiry: a.expiry || '4h' }, { actor: 'check' });
        if (!broadcastsEnabled(await store.getConfig())) throw httpError(403, 'Broadcast banners are turned off in this Workplane.');
      },
      async apply(a, owner) {
        const { prev, next } = await postBroadcast({ severity: a.severity, text: a.text, runbookUrl: a.runbook_url, expiry: a.expiry || '4h' }, owner);
        return { result: { broadcast: viewForMember(next, { isAdmin: true }) }, before: prev ? { text: prev.text, severity: prev.severity } : null, after: { text: next.text, severity: next.severity }, undo: { prev: prev || null, id: next.id } };
      },
      undo: (u, actor) => restoreBroadcast(u.prev, actor)
    },
    clear_broadcast: {
      describe: () => 'clear the broadcast banner',
      check: async (_a, owner) => auth.requireAdmin(owner),
      async apply(_a, owner) {
        const { prev } = await clearBroadcast(owner);
        return { result: { cleared: Boolean(prev) }, before: prev ? { text: prev.text, severity: prev.severity } : null, after: null, undo: prev ? { prev } : null };
      },
      undo: (u, actor) => restoreBroadcast(u.prev, actor)
    }
  };
  for (const k of Object.keys(AGENT_ACTIONS)) if (!agentActionDefs[k]) throw new Error(`Agent action ${k} has no server function`);
  const oauthServer = createOAuthServer({ config, store, auth, ...(overrides.oauthLimiter ? { limiter: overrides.oauthLimiter } : {}) });
  /** Bearer or cookie session; OAuth sign-ins stop working at once when an Admin or the fleet policy turns OAuth off. */
  async function authenticateAgentRoute(req) {
    const session = await auth.authenticateRequest(req);
    if (session?.method === 'mcp-oauth' && !oauthPolicyOf(await store.getConfig()).enabled) return null;
    return session;
  }
  const agentWrites = createAgentWriteRunner({ store, actions: agentActionDefs, ownerSession: (sess) => auth.ownerSessionFor(sess), onEvent: notify, ...(overrides.agentRateLimiter ? { limiter: overrides.agentRateLimiter } : {}) });

  /**
   * The role an MCP caller reads as: a key or OAuth sign-in reads as its owner's current role (an Admin-owned key gets
   * the Admin view; the shared deploy-time Orchestrate key, the MCP_API_TOKEN and member keys the member view); a
   * signed-in browser session as its own role.
   */
  async function mcpViewerRole(session) {
    if (!session) return 'user';
    if (session.isBrowser) return session.role === 'admin' ? 'admin' : 'user';
    if ((session.method !== 'mcp-token' && session.method !== 'mcp-oauth') || session.ownerRole !== 'admin' || !session.ownerEmail) return 'user';
    const owner = await auth.ownerSessionFor(session).catch(() => null);
    return owner?.role === 'admin' ? 'admin' : 'user';
  }

  /**
   * What a key or agent sign-in may read on the REST agent routes (/api/docs/*, /AGENTS.md, the Agent Kit and skills
   * bundle): the same role and MCP scope as over /mcp. Browser sessions keep their own docs (null: unchanged).
   */
  async function agentRouteView(session) {
    if (!session || session.isBrowser || !String(session.scope || '').startsWith('mcp')) return null;
    return { scope: mcpScopeOf(await store.getConfig()), admin: (await mcpViewerRole(session)) === 'admin' };
  }
  /** Who the workspace docs are for, so their Activity matches what that reader may see. */
  const docsReader = async (session) => activityReader(session, (await mcpViewerRole(session)) === 'admin');
  /** Skill files for the Agent Kit and skills bundle: no Admin-only skills for member keys, none with skills out of scope. */
  async function skillFilesFor(view) {
    const files = await store.getAllSkillFiles();
    if (!view) return files;
    if (!view.scope.skills) return new Map();
    if (view.admin) return files;
    const adminOnly = new Set((await store.listSkills()).filter((sk) => sk.visibility === 'admin').map((sk) => sk.name));
    return new Map([...files].filter(([rel]) => !adminOnly.has(rel.split('/')[0])));
  }

  const mcp = createMcpHandler({
    viewerRole: mcpViewerRole,
    agentWrites,
    projectOwners,
    store,
    projectsService,
    catalogService,
    statusService,
    architectureService,
    config,
    docsBuilder,
    repoSync,
    getCatalog: async () => {
      const cfg = await store.getConfig();
      return await markSelfDestruct(await addRepoOfferingDiagrams(await readTeamCatalog(cfg)), cfg);
    }
  });

  async function statusWithRepo(cfg, options) {
    const pulse = await statusService.getStatusPulse(options);
    const hasProjectRepos = Object.keys(cfg.projectRepos || {}).length > 0;
    const projects = hasProjectRepos ? (await safeListProjects(projectsService)).projects : [];
    const blocks = await repoSync.pulseBlocks({ projects, consoleConfig: cfg }).catch(() => []);
    const timerBlocks = await selfDestructBlocks(options.viewer).catch((err) => (logError('Self-destruct pulse', err), []));
    const agentBlocks = await agentWrites.pulseBlocks(options.viewer).catch((err) => (logError('Agent requests pulse', err), []));
    const notifyBlocks = await notifier.pulseBlocks(options.viewer).catch(() => []);
    return repoSync.mergePulse(pulse, [...agentBlocks, ...notifyBlocks, ...timerBlocks, ...blocks]);
  }

  /**
   * Derived notifications (self-destruct warnings and teardowns, failed deploys, drift, matched incidents) come from
   * the same Status pulse and project list people see. Checked at most every 5 minutes, when someone loads the pulse
   * and on a 10-minute timer while the app is awake; each notice is sent once (src/notifications.js dedupes by id).
   * Skipped in demo mode, whose sample alerts must never reach a real channel.
   */
  let lastNotificationScan = 0;
  let notificationScan = null;
  function scheduleNotificationScan() {
    if (config.demoMode || notificationScan || Date.now() - lastNotificationScan < 5 * 60_000) return notificationScan;
    lastNotificationScan = Date.now();
    notificationScan = (async () => {
      const cfg = await store.getConfig();
      if (!sanitizeNotifications(cfg.notifications).enabled) return;
      const ready = await notifier.readyChannels();
      if (!Object.values(ready).some(Boolean)) return;
      const { projects } = await safeListProjects(projectsService);
      const pulse = await statusWithRepo(cfg, { viewer: { role: 'admin', email: '', name: 'Workplane' }, apps: cfg.apps, appsCount: cfg.apps.length, scenario: 'live', showAll: true });
      await notifier.scan({ projects, pulse, teardownMode: config.ephemeralTeardownMode });
    })()
      .catch((err) => logError('Notification scan', err))
      .finally(() => { notificationScan = null; });
    return notificationScan;
  }
  const notificationScanTimer = setInterval(() => {
    scheduleNotificationScan();
    passkeys?.checkInviters().catch((err) => logError('Asking who is still an Admin', err));
  }, 10 * 60_000);
  notificationScanTimer.unref?.();

  /** Customize → Notifications: what is set up (never a URL or secret), the routing, recent deliveries and limits. */
  async function notificationsOverview() {
    const [vals, cfg, recent] = await Promise.all([notifySecrets.get(), store.getConfig(), notifier.overview()]);
    const channel = (kind) => ({
      configured: kind === 'webhook' ? Boolean(vals.webhook.url && vals.webhook.secret) : Boolean(vals[kind].url),
      source: vals[kind].source,
      hint: vals[kind].url ? maskUrl(vals[kind].url) : '',
      ...(kind === 'webhook' ? { hasSecret: Boolean(vals.webhook.secret) } : {})
    });
    let enDestinations = null;
    if (eventNotifications.manage) enDestinations = await eventNotifications.listDestinations().catch((err) => ({ error: err.message }));
    return {
      settings: sanitizeNotifications(cfg.notifications),
      events: NOTIFICATION_EVENTS,
      groups: NOTIFICATION_GROUPS,
      channels: NOTIFICATION_CHANNELS.map((c) => ({ ...c, ...(c.id === 'en' ? { configured: eventNotifications.enabled } : channel(c.id)) })),
      storage: notifySecrets.mode,
      deepLinks: Boolean(config.publicBaseUrl),
      eventNotifications: {
        mode: config.enMode,
        enabled: eventNotifications.enabled,
        manage: eventNotifications.manage,
        sourceId: eventNotifications.enabled ? eventNotifications.sourceId : '',
        eventTypes: NOTIFICATION_EVENTS.map((e) => `workplane.${e.id}`),
        destinations: Array.isArray(enDestinations) ? enDestinations : [],
        ...(enDestinations && !Array.isArray(enDestinations) ? { error: enDestinations.error } : {}),
        liteLimits: EN_LITE_LIMITS
      },
      replayWindowSeconds: REPLAY_WINDOW_SECONDS,
      recent: recent.deliveries,
      health: recent.health
    };
  }

  /** After a routing save: create Event Notifications topics lazily for groups that now route there (manage mode only). */
  function ensureEnRoutes(settings) {
    if (!eventNotifications.manage) return;
    const groups = new Set(Object.entries(settings.routes).filter(([, chs]) => chs.includes('en')).map(([id]) => NOTIFICATION_EVENT_BY_ID[id]?.group).filter(Boolean));
    for (const g of groups) eventNotifications.ensureGroupRoute(g).catch((err) => logError('Event Notifications topic', err));
  }

  function escapeHtmlText(str) {
    return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  /**
   * index.html with the team's look already in it, so the first paint isn't the default look: the design tokens as
   * inline :root variables, the title in the header, and an uploaded logo (as the mark and the favicon). Built-in
   * logo glyphs are drawn by the page; until then the mark is hidden in place (tc-brand-pending), so nothing jumps.
   * Values are the store's validated ones and are escaped again here; token CSS keeps only plain values.
   */
  function brandIndexHtml(html, cfg) {
    if (!cfg) return html;
    const attr = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const logoUrl = cfg.brandIcon === 'custom' ? String(cfg.customBrandIconUrl || '') : '';
    const safeLogo = /^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/i.test(logoUrl) || /^https:\/\/[^\s<>"]{1,300}$/i.test(logoUrl) ? logoUrl : '';
    let out = html
      .replace('<style id="tc-dynamic-tokens"></style>', `<style id="tc-dynamic-tokens">${designTokensCss(cfg.tokens)}</style>`)
      .replace('<style id="tc-dynamic-fonts"></style>', `${fontPreloads(cfg.fonts).map((href) => `<link rel="preload" href="${attr(href)}" as="font" type="font/woff2" crossorigin />`).join('\n  ')}\n  <style id="tc-dynamic-fonts">${fontCss(cfg.fonts)}</style>`)
      .replace('<html lang="en">', `<html lang="en" data-theme-mode="${isDarkSurface(cfg.tokens) ? 'dark' : 'light'}"${normalizeIconPack(cfg.iconPack) === DEFAULT_ICON_PACK ? '' : ` data-icon-pack="${normalizeIconPack(cfg.iconPack)}"`}${safeLogo ? '' : ' class="tc-brand-pending"'}>`)
      .replace(/(<span class="tc-brand-title" id="tc-brand-title">)[^<]*(<\/span>)/, `$1${escapeHtmlText(cfg.title || config.teamName || 'Workplane')}$2`)
      .replace(/(<h1 class="tc-hero-title" id="tc-hero-heading">)[^<]*(<\/h1>)/, `$1Ask ${escapeHtmlText(cfg.assistantName || 'Workplane')}$2`)
      .replace(/(<p class="tc-hero-sub" id="tc-hero-sub">)[^<]*(<\/p>)/, `$1${escapeHtmlText(cfg.assistantSubtitle || DEFAULT_ASK_SUBTITLE)}$2`);
    if (safeLogo) {
      out = out
        .replace('<span class="tc-brand-icon" id="tc-brand-icon" aria-hidden="true"></span>', `<span class="tc-brand-icon" id="tc-brand-icon" aria-hidden="true"><img src="${attr(safeLogo)}" alt="" /></span>`)
        .replace('<link rel="icon" id="tc-favicon" href="" />', `<link rel="icon" id="tc-favicon" href="${attr(safeLogo)}" />`);
    }
    return out;
  }

  /** Short content hash of the front-end bundle; index.html and app.js reference assets with ?v=<hash> so a new release is never served stale. */
  let assetVersionPromise = null;
  function assetVersion() {
    if (!assetVersionPromise) {
      assetVersionPromise = Promise.all(['app.js', 'styles.css', 'icons.js', 'iconPicker.js', 'pickerIcons.js', 'consoleLinks.js', 'agentActions.js', 'brandTokens.js', 'themes.js', 'iconPacks.js', 'iconPackPicker.js', 'iconPacks/lucide.js', 'iconPacks/phosphor.js', 'iconPacks/tabler.js', 'agentClients.js', 'connectAgent.js', 'cardTypes.js', 'cardPhrases.js', 'cards.js', 'cards.css', 'cardsPanel.js', 'architecture.js', 'architectureLayout.js', 'diagramStage.js', 'templatePreview.js', 'costEstimate.js', 'projectTile.js', 'passkeys.js', 'passkeyPanel.js', 'components.js', 'emptyStates.js', 'activityText.js', 'starterNotes.js', 'notificationsPanel.js', 'notificationEvents.js', 'memberCapabilities.js'].map((f) => fs.readFile(path.join(config.publicDir, f)).catch(() => Buffer.alloc(0))))
        .then((bufs) => {
          const h = createHash('sha256');
          for (const b of bufs) h.update(b);
          return h.digest('hex').slice(0, 12);
        });
    }
    return assetVersionPromise;
  }

  /** /favicon.ico: the team's uploaded logo when it is a PNG/JPEG/WEBP data URL, else the Workplane mark. */
  async function serveFavicon(res) {
    const cfg = await store.getConfig().catch(() => null);
    const logo = cfg?.brandIcon === 'custom' ? String(cfg.customBrandIconUrl || '') : '';
    const m = logo.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/i);
    const [type, data] = m ? [m[1].toLowerCase(), Buffer.from(m[2], 'base64')] : ['image/png', await fs.readFile(path.join(config.publicDir, 'brand/workplane-logo.png'))];
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'public, max-age=3600' });
    res.end(data);
  }

  async function serveStatic(res, relPath, search = '') {
    const clean = relPath === '/' ? 'index.html' : relPath.replace(/^\/+/, '');
    if (clean.includes('..') || clean.includes('\0')) return sendText(res, 404, 'Not found');
    const full = path.resolve(config.publicDir, clean);
    if (!full.startsWith(config.publicDir + path.sep) && full !== config.publicDir) {
      return sendText(res, 404, 'Not found');
    }
    try {
      let content = await fs.readFile(full);
      const ext = path.extname(full).toLowerCase();
      if (clean === 'index.html') {
        const [cfg, v] = await Promise.all([store.getConfig().catch(() => null), assetVersion()]);
        const pageTitle = escapeHtmlText(cfg?.title || config.teamName || 'Workplane');
        content = Buffer.from(
          brandIndexHtml(content.toString('utf8'), cfg)
            .replace(/<title>[^<]*<\/title>/i, `<title>${pageTitle}</title>`)
            .replace('href="styles.css"', `href="styles.css?v=${v}"`)
            .replace('href="cards.css"', `href="cards.css?v=${v}"`)
            .replace('src="app.js"', `src="app.js?v=${v}"`)
            // The team's icon pack loads with the page (the app waits for it before drawing icons), so no Carbon flash.
            .replace('<style id="tc-dynamic-tokens">', normalizeIconPack(cfg?.iconPack) === DEFAULT_ICON_PACK ? '<style id="tc-dynamic-tokens">' : `<link rel="modulepreload" href="iconPacks/${normalizeIconPack(cfg.iconPack)}.js?v=${v}" />\n  <style id="tc-dynamic-tokens">`),
          'utf8'
        );
      } else if (clean === 'app.js' || clean === 'architecture.js' || clean === 'architectureLayout.js' || clean === 'diagramStage.js' || clean === 'templatePreview.js' || clean === 'cards.js' || clean === 'cardsPanel.js' || clean === 'notificationsPanel.js' || clean === 'passkeyPanel.js') {
        const v = await assetVersion();
        content = Buffer.from(content.toString('utf8').replace(/from '\.\/(icons|consoleLinks|agentActions|brandTokens|themes|agentClients|connectAgent|cardTypes|cardPhrases|cards|cardsPanel|architecture|architectureLayout|diagramStage|templatePreview|costEstimate|projectTile|passkeys|passkeyPanel|components|emptyStates|activityText|starterNotes|notificationsPanel|notificationEvents|memberCapabilities)\.js';/g, (_, name) => `from './${name}.js?v=${v}';`), 'utf8');
      }
      // index.html revalidates every time; versioned assets are immutable; anything else gets a short max-age.
      const versioned = /(?:^|[?&])v=[a-f0-9]{6,}/.test(String(search || '').replace(/^\?/, ''));
      res.writeHead(200, {
        'Content-Type': MIME_MAP[ext] || 'application/octet-stream',
        'Cache-Control': ext === '.html' ? 'no-cache' : versioned ? 'public, max-age=31536000, immutable' : 'public, max-age=300'
      });
      res.end(content);
    } catch {
      sendText(res, 404, 'Not found');
    }
  }

  async function sendSignInPage(res) {
    const cfg = await store.getConfig().catch(() => ({})); // the team's look is a nicety: people can sign in without it
    const { html, csp } = signInPage({ cfg, title: cfg.title || config.teamName });
    res.setHeader('Content-Security-Policy', csp);
    return sendText(res, 200, html, 'text/html; charset=utf-8', { 'X-Robots-Tag': 'noindex, nofollow' });
  }

  /** A notice before sign-in, in the team's look (src/signInPage.js). `page`: { title, heading?, bodyHtml, script?, forms? }. */
  async function sendNotice(res, status, page, headers = {}) {
    const cfg = await store.getConfig().catch(() => ({}));
    const { html, csp } = noticePage({ ...page, cfg, teamName: config.teamName });
    res.setHeader('Content-Security-Policy', csp);
    return sendText(res, status, html, 'text/html; charset=utf-8', { 'X-Robots-Tag': 'noindex, nofollow', ...headers });
  }

  /**
   * /auth/passkey/*: the public side of passkeys. Links are 256-bit secrets and a sign-in needs a signature; the limits
   * (signInFamily, before this) only keep one caller from making Workplane do a lot of work.
   *   status           what the page says before anyone presses a button
   *   link             who a launch link or invite link is for; never uses it up
   *   register/start   options for creating a passkey, for the holder of a link or someone who just signed in
   *   register/finish  saves the passkey, uses the link up, and signs in when the person is in the team
   *   signin/start, signin/finish  signing in, or (confirm) showing it's still the person signed in here
   */
  async function handlePasskeyAuth(req, res, pathname, method, isHttps) {
    const action = pathname.slice('/auth/passkey/'.length);
    if (action === 'status' && method === 'GET') return sendJson(res, 200, await passkeys.status(req));
    if (method !== 'POST') return sendText(res, 405, 'Method Not Allowed');
    const body = await readJsonBody(req);
    const answer = (payload, ...cookies) => sendJson(res, 200, { ok: true, ...payload }, { 'Set-Cookie': cookies });
    const proof = async () => {
      if (body.launch !== undefined) return { launch: body.launch, email: body.email };
      if (body.invite !== undefined) return { invite: body.invite };
      return { session: await auth.authenticateRequest(req) };
    };
    switch (action) {
      case 'link': {
        const who = await passkeys.authorize(body.launch !== undefined ? { launch: body.launch } : { invite: body.invite ?? '' }, { choosing: true });
        return sendJson(res, 200, { for: who.by, email: who.email, choices: who.choices || [], hasPasskey: Boolean(who.account?.passkeys.length) });
      }
      case 'register/start': {
        const { options, cookie } = await passkeys.registerStart(req, await proof());
        return answer({ options }, cookie);
      }
      case 'register/finish': {
        const start = await auth.guard.begin(); // before the passkey is saved: signed out everywhere meanwhile counts
        const made = await passkeys.registerFinish(req, await proof(), body);
        const clear = passkeys.clearCeremony(req);
        if (made.by === 'session') return answer({ signedIn: true }, clear);
        // The passkey and the link are done. Whether this person may come in is up to admin_emails and the access groups.
        let code = 'not_in_team';
        const session = await auth.signInWithPasskey(start, made).catch((err) => {
          logError('Sign-in after creating a passkey', err);
          code = 'not_checked';
          return null;
        });
        return session ? answer({ signedIn: true }, clear, auth.buildSessionCookieHeader(session, isHttps)) : answer({ signedIn: false, code }, clear);
      }
      case 'signin/start': {
        const person = body.confirm === true ? (await auth.authenticateRequest(req))?.acc : '';
        if (body.confirm === true && !person) throw passkeyError(401, 'signed_out', 'You’ve been signed out. Sign in again first.');
        const { options, cookie } = passkeys.signInStart(req, { ret: auth.safeReturnTo(body.return), person });
        return answer({ options }, cookie);
      }
      case 'signin/finish': {
        const start = await auth.guard.begin();
        const used = await passkeys.signInFinish(req, body);
        const session = await auth.signInWithPasskey(start, used);
        if (!session) throw passkeyError(403, 'not_in_team', 'You’re not in this Workplane’s team. Ask an Admin to add you, then sign in again.');
        return answer({ next: used.ret || '/' }, passkeys.clearCeremony(req), auth.buildSessionCookieHeader(session, isHttps));
      }
      default:
        return sendJson(res, 404, { error: 'Not found.' });
    }
  }

  /** Which sign-in allowance a request uses, or '' for none: opening or using a link, or signing in with a passkey. */
  function signInFamily(pathname, method) {
    const family = SIGN_IN_FAMILIES.get(`${method} ${pathname}`) || '';
    return family && (passkeyMode || pathname === '/launch') ? family : '';
  }

  async function handleRequest(req, res) {
    beginRequest(req, res);
    setSecurityHeaders(res);
    let url;
    try {
      url = requestUrl(req);
    } catch (err) {
      return sendText(res, 400, err.message);
    }
    const pathname = url.pathname;
    const method = (req.method || 'GET').toUpperCase();
    const isHttps = passkeyMode ? passkeys.isHttps(req) : isHttpsRequest(req);

    try {
      // Everything a changing request sends arrives before anyone asks who sent it, or whether they still may (request.js).
      // The webhook and the app's own request check no session, and read their own body.
      if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && pathname !== '/hooks/github' && pathname !== AWAKE_PATH) {
        await settleBody(req, { limit: MAX_ASK_BODY_BYTES, known: () => auth.knows(req) });
      }
      // The app's own request while a deploy runs (src/stayAwake.js). Nobody else can hold a connection open here.
      if (pathname === AWAKE_PATH && method === 'POST') {
        if (!timingSafeEqualStr(String(req.headers[AWAKE_HEADER] || ''), stayAwake.proof)) return sendText(res, 404, 'Not found');
        await stayAwake.hold();
        res.setHeader('Connection', 'close'); // else a closing app waits for this idle connection
        return sendText(res, 200, 'ok');
      }
      if (pathname === '/healthz' && method === 'GET') {
        return sendJson(res, 200, {
          ok: true,
          version: APP_VERSION,
          demoMode: config.demoMode,
          storageMode: config.storageMode,
          watsonxMock: config.watsonxMock
        });
      }

      if (await oauthServer.handle(req, res, url)) return; // checks the origin of its consent form itself

      if (!originAllowed(req, pathname, auth.getBaseUrl(req))) {
        req.resume();
        return sendJson(res, 403, { error: "This request didn't come from Workplane's own page, so it was refused." });
      }

      if (pathname === '/.well-known/llms.txt' && method === 'GET') {
        const base = auth.getBaseUrl(req);
        return sendText(res, 200, buildLlmsTxt(base, config, await repoSync.describeForAgents()));
      }

      const docRouteMatch = pathname.match(/^\/(?:api\/docs\/)?(AGENTS\.md|DESIGN\.md|WORKSPACE\.md)$/);
      if (docRouteMatch && method === 'GET') {
        const session = await authenticateAgentRoute(req);
        if (!session && !config.demoMode) {
          return sendJson(res, 401, { error: 'Authentication required.' });
        }
        if (session?.tokenId) await auth.recordMcpTokenUsage(session.tokenId);
        const base = auth.getBaseUrl(req);
        const view = await agentRouteView(session);
        if (view && !view.scope.projects && docRouteMatch[1] === 'WORKSPACE.md') {
          return sendJson(res, 403, { error: 'An Admin turned off projects and outputs for MCP in this Workplane.' });
        }
        const md = await docsBuilder.renderDoc(docRouteMatch[1], base, { prefs: await personalPrefs(session), ...(view || {}), reader: await docsReader(session) });
        return sendText(res, 200, md || '', 'text/markdown; charset=utf-8');
      }

      if (pathname === '/api/agent-kit.zip' && method === 'GET') {
        const session = await authenticateAgentRoute(req);
        if (!session && !config.demoMode) {
          return sendJson(res, 401, { error: 'Authentication required.' });
        }
        if (session?.tokenId) await auth.recordMcpTokenUsage(session.tokenId);
        const base = auth.getBaseUrl(req);
        const prefs = await personalPrefs(session);
        const view = await agentRouteView(session);
        const reader = await docsReader(session);
        const [agentsMd, designMd, workspaceMd, skillFiles] = await Promise.all([
          docsBuilder.renderDoc('AGENTS.md', base, { prefs, ...(view || {}), reader }),
          docsBuilder.renderDoc('DESIGN.md', base),
          // WORKSPACE.md is all projects: a placeholder when projects are out of MCP scope.
          view && !view.scope.projects ? 'An Admin turned off projects and outputs for MCP in this Workplane.\n' : docsBuilder.renderDoc('WORKSPACE.md', base, { prefs, ...(view || {}), reader }),
          skillFilesFor(view)
        ]);
        const mcpJson = JSON.stringify(
          {
            mcpServers: {
              workplane: {
                type: 'streamable-http',
                url: `${base}/mcp`,
                headers: {
                  // Never the key itself: Claude Code expands ${VAR} here; Cursor and IBM Bob want ${env:VAR}.
                  Authorization: config.demoMode ? 'Bearer demo-local-token' : `Bearer ${MCP_TOKEN_REF}`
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
        logMcpRequest(req, res);
        // Streamable HTTP, stateless: POST carries every request. No server-initiated GET stream (the spec allows 405
        // for GET, and the official SDKs carry on without it). DELETE ends a session: nothing to tear down but the
        // remembered client name, so it answers 204 rather than leaving the client to log a refusal.
        if (method !== 'POST' && method !== 'DELETE') {
          return sendText(res, 405, 'Method Not Allowed', 'text/plain; charset=utf-8', { Allow: 'POST, DELETE' });
        }
        const origin = req.headers.origin;
        if (origin && !config.demoMode && origin !== auth.getBaseUrl(req)) {
          return sendJson(res, 403, { error: 'Cross-origin browser requests to /mcp are forbidden.' });
        }
        // Orchestrate's "API Key" connection type sends the key in a header instead of Authorization: Bearer.
        const apiKeyHeader = String(req.headers['x-api-key'] || '').trim();
        if (!req.headers.authorization && /^tc_mcp_[A-Za-z0-9_-]{20,80}$/.test(apiKeyHeader)) req.headers.authorization = `Bearer ${apiKeyHeader}`;
        const session = await authenticateAgentRoute(req);
        if (!session) {
          // MCP authorization: point the client at the Protected Resource Metadata so it can sign in with OAuth.
          const challenge = await oauthServer.challenge(auth.getBaseUrl(req), { invalidToken: /^bearer\s+\S/i.test(String(req.headers.authorization || '')) });
          return sendJson(res, 401, { error: 'Bearer token or session required for /mcp.' }, { 'WWW-Authenticate': challenge });
        }
        // Signed in by cookie, not by key: only our own page may use that session.
        if (session.isBrowser && !config.demoMode && !fromOwnPage(req, auth.getBaseUrl(req))) {
          return sendJson(res, 403, { error: 'Cross-origin browser requests to /mcp are forbidden.' });
        }
        if (method === 'DELETE') {
          const sid = String(req.headers['mcp-session-id'] || '').trim().slice(0, 64);
          if (sid) mcpClients.delete(sid);
          res.writeHead(204, { 'Cache-Control': 'no-store' });
          return res.end();
        }
        const mcpCfg = await store.getConfig();
        if (mcpCfg.mcpEnabled === false) {
          const lockedBy = mcpCfg.fleetPolicy?.lockedFields?.includes('mcpEnabled') ? LOCKED_BY : '';
          return sendJson(res, 503, {
            error: lockedBy
              ? `The Workplane MCP server is turned off by the ${LOCKED_BY} (fleet_policy).`
              : 'The Workplane MCP server is turned off. An Admin can turn it on in Customize → AI.',
            code: 'mcp_disabled',
            ...(lockedBy ? { lockedBy } : {})
          });
        }
        const askedVersion = String(req.headers['mcp-protocol-version'] || '').trim();
        if (askedVersion && !SUPPORTED_PROTOCOL_VERSIONS.includes(askedVersion)) {
          // Also the answer to the 2026 `server/discover` probe the newer Python SDK sends first: the listed versions are
          // all handshake-era, so it falls back to `initialize` at once.
          req.resume();
          return sendJson(res, 400, {
            jsonrpc: '2.0',
            id: null,
            error: {
              code: -32600,
              message: `Unsupported MCP-Protocol-Version: ${askedVersion.slice(0, 20)}. Supported: ${SUPPORTED_PROTOCOL_VERSIONS.join(', ')}.`,
              data: { supported: SUPPORTED_PROTOCOL_VERSIONS, requested: askedVersion.slice(0, 20) }
            }
          });
        }
        const body = await readJsonBody(req);
        const items = Array.isArray(body) ? body : [body];
        const initMsg = items.find((m) => m && m.method === 'initialize');
        res.mcpRpc = items.map((m) => String(m?.method || '?').slice(0, 40)).slice(0, 10);
        res.mcpClient = String(initMsg?.params?.clientInfo?.name || '').slice(0, 64) || undefined;
        const incomingSession = String(req.headers['mcp-session-id'] || '').trim().slice(0, 64);
        const mcpSessionId = initMsg ? crypto.randomUUID() : /^[\x21-\x7e]+$/.test(incomingSession) ? incomingSession : '';
        if (initMsg && mcpSessionId) rememberMcpClient(mcpSessionId, initMsg.params?.clientInfo?.name);
        if (session?.tokenId) {
          await auth.recordMcpTokenUsage(session.tokenId, {
            clientName: initMsg?.params?.clientInfo?.name || '',
            clientVersion: initMsg?.params?.clientInfo?.version || ''
          });
        }
        const rpcResponse = await mcp.handlePayload(body, { session, clientName: mcpClients.get(mcpSessionId) || initMsg?.params?.clientInfo?.name || '', ctx: mcpCallContext(req), baseUrl: auth.getBaseUrl(req) });
        const audit = toolCallAuditEntries(body, rpcResponse, {
          session,
          clientName: mcpClients.get(mcpSessionId) || '',
          ctx: mcpCallContext(req)
        });
        if (audit.length) await store.appendMcpAudit(audit).catch((err) => logError('MCP audit', err));
        const sessionHeader = mcpSessionId ? { 'Mcp-Session-Id': mcpSessionId } : {};
        if (rpcResponse === null) {
          // Notifications only: 202 with an explicit empty body (no chunked framing for a proxy to hold open).
          res.writeHead(202, { 'Content-Length': '0', 'Cache-Control': 'no-store', ...sessionHeader });
          return res.end();
        }
        // Clients that accept only an event stream (Accept: text/event-stream) get the reply as one SSE message.
        const accept = String(req.headers.accept || '').toLowerCase();
        if (accept.includes('text/event-stream') && !accept.includes('application/json') && !accept.includes('*/*')) {
          const event = `event: message\ndata: ${JSON.stringify(rpcResponse)}\n\n`;
          res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Content-Length': String(Buffer.byteLength(event)), 'Cache-Control': 'no-store', ...sessionHeader });
          return res.end(event);
        }
        return sendJson(res, 200, rpcResponse, sessionHeader);
      }

      // GitHub webhook: HMAC-checked (X-Hub-Signature-256), never a session.
      if (pathname === '/hooks/github') {
        if (method !== 'POST') {
          return sendText(res, 405, 'Method Not Allowed', 'text/plain; charset=utf-8', { Allow: 'POST' });
        }
        const raw = await readHook(req, MAX_WEBHOOK_BODY_BYTES);
        const check = repoSync.verifySignature(raw, req.headers['x-hub-signature-256']);
        if (!check.ok) {
          await repoSync.noteDelivery?.(req.headers['x-github-event'], 'rejected', check.reason === 'not-configured' ? 'no secret configured' : 'invalid signature', { deliveryId: req.headers['x-github-delivery'] });
          return check.reason === 'not-configured'
            ? sendJson(res, 503, { error: 'The repo webhook secret is not configured.' })
            : sendJson(res, 401, { error: 'Invalid webhook signature.' });
        }
        let payload;
        try {
          const text = raw.toString('utf8');
          payload = text.startsWith('payload=') ? JSON.parse(new URLSearchParams(text).get('payload') || '{}') : JSON.parse(text || '{}');
        } catch {
          throw httpError(400, 'Invalid JSON body.');
        }
        const result = await repoSync.handleWebhook(String(req.headers['x-github-event'] || ''), payload, {
          deliveryId: String(req.headers['x-github-delivery'] || ''),
          previousSecret: Boolean(check.previous)
        });
        return sendJson(res, result.importing ? 202 : 200, result);
      }

      // Auth routes. The ones anyone can use before signing in count requests first (src/signInLimits.js).
      const limitFamily = signInFamily(pathname, method);
      if (limitFamily) {
        const allowed = signInLimiter.take(limitFamily, req);
        if (!allowed.ok) {
          req.resume();
          console.log(JSON.stringify({ level: 'info', msg: 'audit', action: 'sign-in-limited', detail: { family: limitFamily, scope: allowed.scope }, at: new Date().toISOString() }));
          const retry = { 'Retry-After': String(allowed.retryAfterSec) };
          if (pathname === '/launch') return sendNotice(res, 429, { title: 'Try again in a minute', bodyHtml: `<p>${TOO_MANY_SIGN_INS}</p>` }, retry);
          return sendJson(res, 429, { error: TOO_MANY_SIGN_INS, code: 'slow_down' }, retry);
        }
      }

      if (pathname === '/auth/login' && method === 'GET') {
        if (config.demoMode) return sendRedirect(res, '/');
        if (passkeyMode) return sendSignInPage(res);
        const login = await auth.createOidcLogin(req, isHttps, url.searchParams.get('return') || '', { retry: url.searchParams.get('retry') === '1' });
        if (!login) return sendText(res, 503, 'App ID OIDC is not configured yet.');
        return sendRedirect(res, login.url, [login.cookie]);
      }

      if (passkeyMode && pathname === '/auth/passkey' && method === 'GET') return sendSignInPage(res);
      if (passkeyMode && pathname.startsWith('/auth/passkey/')) return await handlePasskeyAuth(req, res, pathname, method, isHttps);
      // With passkeys there is no App ID to come back from, and a launch link never signs anyone in by itself.
      if (passkeyMode && (pathname === '/auth/callback' || (pathname === '/launch' && method === 'POST'))) {
        return sendNotice(res, 404, { title: 'Page not used', heading: 'This page isn’t used here', bodyHtml: '<p>This Workplane signs people in with passkeys.</p>\n<p><a class="btn" href="/auth/login">Go to sign-in</a></p>' });
      }
      // After the "#" a link's secret stays in the browser: it's in no access log and no Referer from here on.
      if (passkeyMode && pathname === '/launch' && method === 'GET') return sendRedirect(res, `/auth/passkey#launch=${encodeURIComponent(url.searchParams.get('token') || '')}`);

      // Where a sign-in started from an open page ends (in its own tab): back to that page, where nothing was lost.
      if (pathname === '/auth/signed-in' && method === 'GET') {
        if (!config.demoMode && !(await auth.authenticateRequest(req).catch(() => null))) return sendRedirect(res, '/auth/login');
        return sendNotice(res, 200, signedInPage());
      }

      if (pathname === '/auth/callback' && method === 'GET') {
        const code = url.searchParams.get('code') || '';
        const state = url.searchParams.get('state') || '';
        const result = await auth.handleOidcCallback(req, code, state);
        const clearOidc = auth.buildClearOidcCookieHeader(isHttps);
        if (!result.ok && result.expired) {
          // An expired or stale sign-in attempt: start a fresh one once, then show a page with a way back in.
          // Already signed in (the callback page was reloaded after a sign-in that worked): just go in.
          const signedIn = req.headers.authorization ? null : await auth.authenticateRequest(req).catch(() => null);
          if (signedIn) return sendRedirect(res, result.returnTo || '/', [clearOidc]);
          const back = result.returnTo ? `return=${encodeURIComponent(result.returnTo)}` : '';
          if (!result.retried) return sendRedirect(res, `/auth/login?retry=1${back ? `&${back}` : ''}`, [clearOidc]);
          return sendNotice(res, 400, signInExpiredPage(`/auth/login${back ? `?${back}` : ''}`), { 'Set-Cookie': clearOidc });
        }
        if (!result.ok) {
          return sendText(res, result.status || 401, result.reason || 'Sign-in failed', 'text/plain; charset=utf-8', {
            'Set-Cookie': clearOidc
          });
        }
        return sendRedirect(res, result.returnTo || '/', [clearOidc, auth.buildSessionCookieHeader(result.session, isHttps)]);
      }

      if (pathname === '/auth/logout' && method === 'POST') {
        // Signs out the caller's own session only.
        const clear = { 'Set-Cookie': auth.buildClearCookieHeader(isHttps) };
        if (config.demoMode) return sendJson(res, 200, { ok: true }, clear);
        if (!(await auth.logout(req))) return sendJson(res, 401, { error: 'Not signed in.' }, clear);
        return sendJson(res, 200, { ok: true }, clear);
      }

      // One-time launch link. Opening it only shows a button: link scanners and chat previews open links, and would
      // otherwise use it up. The button posts the token back, which signs in.
      if (pathname === '/launch' && (method === 'GET' || method === 'POST')) {
        if (method === 'POST' && !fromOwnPage(req, auth.getBaseUrl(req))) {
          return sendNotice(res, 403, { title: 'Request blocked', bodyHtml: "<p>This sign-in didn't come from Workplane's own page. Open the launch link again.</p>" });
        }
        const token = (method === 'GET' ? url.searchParams : new URLSearchParams((await readBody(req, 4096)).toString('utf8'))).get('token') || '';
        const result = method === 'GET' ? await auth.checkBootstrapToken(token) : await auth.handleBootstrap(token);
        if (!result.ok) {
          // Used or expired, but already signed in: just go in.
          const signedIn = ['used', 'expired'].includes(result.code) && !req.headers.authorization && (await auth.authenticateRequest(req).catch(() => null));
          if (signedIn) return sendRedirect(res, '/');
          return sendNotice(res, result.status, launchFailedPage(result.code));
        }
        if (method === 'POST') return sendRedirect(res, '/', [auth.buildSessionCookieHeader(result.session, isHttps)]);
        return sendNotice(res, 200, { title: 'Open Workplane', forms: true, bodyHtml: `<p>This link signs you in as an Admin. It works once, within 7 days of being issued.</p>
<form method="post" action="/launch"><input type="hidden" name="token" value="${escapeHtml(token)}"><button class="btn" type="submit">Continue to Workplane</button></form>` });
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
        const session = await authenticateAgentRoute(req);
        if (!session && !config.demoMode) {
          return sendJson(res, 401, { error: 'Authentication required.' });
        }
        if (session?.tokenId) await auth.recordMcpTokenUsage(session.tokenId);
        const files = await skillFilesFor(await agentRouteView(session));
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
        if (String(session.scope || '').startsWith('mcp')) {
          return sendJson(res, 403, { error: 'Scoped MCP tokens may only call /mcp, /api/docs/*, /api/agent-kit.zip, and /api/skills/bundle.zip.' });
        }
        const isAdmin = session.role === 'admin';
        // IAM unavailable: the session runs on its last verified role; every response says so for the banner.
        if (session.iamGrace) res.setHeader('X-Workplane-Iam-Grace', encodeURIComponent(session.iamGrace.message));

        if (pathname === '/api/url-preview' && method === 'POST') {
          auth.requireAdmin(session);
          if (!previewLimiter.take(session.email || 'admin')) throw httpError(429, 'Too many link previews. Wait a minute and try again.');
          const body = await readJsonBody(req);
          let result;
          try {
            result = await urlPreviewer.preview(String(body?.url || '').slice(0, 2000));
          } catch (err) {
            if (err instanceof PreviewError) throw httpError(400, err.message);
            throw err;
          }
          let iconId = null;
          if (result.icon) {
            iconId = iconIdFor(result.icon.data);
            await store.putAppIcon(iconId, result.icon).catch((err) => {
              iconId = null;
              logError('Link preview icon', err);
            });
          }
          await store.appendAudit({
            action: 'url-preview',
            actor: String(session.name || session.email || 'An Admin'),
            actorEmail: String(session.email || '').toLowerCase(),
            detail: `Previewed a link to ${result.hostname}${result.ok ? '' : ' (no preview)'}`
          }).catch((err) => logError('Activity log', err));
          const { icon, ...rest } = result;
          return sendJson(res, 200, { ...rest, iconId });
        }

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
              method: session.method || (config.demoMode ? 'demo' : 'appid-oidc'),
              ...(session.iamGrace ? { iamGrace: { ...session.iamGrace } } : {})
            },
            demoMode: config.demoMode,
            region: config.region,
            accountId: config.accountId || null,
            resourceGroupId: config.resourceGroupId || null,
            resourceGroupName: config.resourceGroupName || null,
            // Where team catalog deploys go (first is the default) and, for Admins' Customize, the groups they can pick.
            deployResourceGroups: { allowed: allowedResourceGroups(consoleConfig, config), available: availableResourceGroups(config) },
            // Whether team catalog deploys run with Workplane's one click deploy profile (the Admin add-template note).
            oneClickDeployProfile: config.demoMode || Boolean(config.projectDeployTrustedProfileId),
            teamCatalogId: config.teamCatalogId || null,
            usersAccessGroupId: config.usersAccessGroupId || null,
            adminsAccessGroupId: config.adminsAccessGroupId || null,
            apiBaseUrl: base,
            mcpUrl: `${base}/mcp`,
            orchestrateInstanceUrl: orchestrateInstanceUrl(config.orchestrateInstanceCrn) || null,
            // orchestrate_write_access: the deploy key stays read-only; Workplane asks an Admin to create a write key.
            ...(config.orchestrateWriteAccess ? { orchestrateWriteRequested: true } : {}),
            skillsBundleUrl: `${base}/api/skills/bundle.zip`,
            agentKitUrl: `${base}/api/agent-kit.zip`,
            docsUrls: {
              agents: `${base}/AGENTS.md`,
              design: `${base}/DESIGN.md`,
              workspace: `${base}/WORKSPACE.md`
            },
            ...(isAdmin ? { adminLinks: buildAdminLinks(config) } : {}),
            agentSetupPrompt: buildAgentSetupPrompt({
              baseUrl: base,
              config,
              consoleConfig,
              enabledSkills
            }),
            // MCP OAuth (the default for coding agents): paste the URL, sign in and approve in the browser.
            mcpOauthEnabled: oauthPolicyOf(consoleConfig).enabled && !config.demoMode,
            agentOauthPrompt: buildAgentOauthPrompt({ baseUrl: base, config, consoleConfig, enabledSkills }),
            mcpTokenEnv: MCP_TOKEN_ENV,
            mcpTokenClientNotes: MCP_TOKEN_CLIENT_NOTES,
            ownerSignin: config.ownerSignin,
            ...(passkeyMode ? { signinMethod: 'passkey' } : {}),
            loginUrl: '/auth/login',
            logoutUrl: '/auth/logout',
            cbrEnforcementMode: config.cbrEnforcementMode,
            watsonxEnabled: config.watsonxEnabled,
            invitesEnabled: config.invitesEnabled !== false,
            mcpUserTokensEnabled: consoleConfig.mcpUserTokensEnabled !== false,
            // Key limits for Manage team's "What members can and can't do" (platformLimits.js).
            limits: { memberKeys: MEMBER_KEY_LIMIT, oauthSigninsPerPerson: OAUTH_SIGNINS_PER_PERSON, mcpActiveKeys: MCP_ACTIVE_KEY_LIMIT },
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

        if (pathname === '/api/team/avatar' && method === 'PUT') {
          auth.requireAdmin(session);
          const body = await readJsonBody(req);
          const email = String(body?.email || '').trim().toLowerCase();
          if (!email || !email.includes('@')) throw httpError(400, 'Member email is required.');
          const avatarUrl = await store.setUserAvatar(email, body?.avatarDataUrl || '');
          await recordEdit(session, avatarUrl ? `set the profile photo for ${email}` : `removed the profile photo for ${email}`, { action: 'team-avatar' });
          return sendJson(res, 200, { email, avatarUrl });
        }

        if (pathname === '/api/me/app-prefs' && method === 'PUT') {
          return sendJson(res, 200, await saveAppPrefs(await readJsonBody(req), session));
        }

        if (pathname === '/api/ai/allowance-request' && method === 'POST') {
          // Someone out of AI tokens asks the Admins for more. One a day per person; Admins can turn this off.
          const cfgNow = await store.getConfig();
          if (cfgNow.aiAllowanceRequests === false) return sendJson(res, 403, { error: 'Your Admins have turned off requests for more AI tokens.' });
          const who = String(session?.email || '').toLowerCase();
          if (!who) return sendJson(res, 403, { error: 'Sign in to ask for more AI tokens.' });
          const recent = await store.getAuditLog(200);
          const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
          if (recent.some((a) => a.action === 'allowance-request' && a.actor === who && Date.parse(a.at) > dayAgo)) return sendJson(res, 200, { ok: true, already: true });
          const allowance = await watsonxService.getAllowance(who, cfgNow);
          const used = allowance.person.cap > 0 ? `${allowance.person.used.toLocaleString('en-US')} of ${allowance.person.cap.toLocaleString('en-US')} tokens` : `${allowance.team.used.toLocaleString('en-US')} of the team's ${allowance.team.limit.toLocaleString('en-US')} tokens`;
          await store.appendAudit({ action: 'allowance-request', kind: 'member', actor: who, actorEmail: who, detail: `Asked for more AI tokens (used ${used} this month). Raise it in Customize → AI.` });
          return sendJson(res, 200, { ok: true });
        }

        if (pathname === '/api/sessions/sign-out-all' && method === 'POST') {
          requireFreshAdmin(session);
          await auth.signOutEveryone();
          await store.appendAudit({ action: 'sign-out-all', actor: displayName(session), actorEmail: session.email || '', detail: 'Signed everyone out of Workplane (every session, including their own).' });
          return sendJson(res, 200, { ok: true }, { 'Set-Cookie': auth.buildClearCookieHeader(isHttps) });
        }

        // Someone's own passkeys (src/passkeys.js).
        if (passkeyMode && pathname === '/api/me/passkeys' && method === 'GET') return sendJson(res, 200, await passkeys.list(req, session));
        const passkeyMatch = pathname.match(/^\/api\/me\/passkeys\/([^/]+)$/);
        if (passkeyMode && passkeyMatch && method === 'PATCH') {
          return sendJson(res, 200, await passkeys.rename(session, decodeURIComponent(passkeyMatch[1]), (await readJsonBody(req)).name));
        }
        if (passkeyMode && passkeyMatch && method === 'DELETE') {
          const { renewed, links } = await passkeys.remove(req, session, decodeURIComponent(passkeyMatch[1]));
          // Their other sessions ended. This one goes on, unless it was made with the passkey that's gone.
          const cookie = renewed ? auth.buildRenewedCookieHeader(renewed, isHttps) : auth.buildClearCookieHeader(isHttps);
          return sendJson(res, 200, { ok: true, signedOut: !renewed, links }, { 'Set-Cookie': cookie });
        }
        // What an Admin did to this person's sign-in (an invite used, a reset), until they say they've seen it.
        if (passkeyMode && pathname === '/api/me/sign-in-notices' && method === 'GET') {
          const [notices, former] = await Promise.all([passkeys.notices(session), isAdmin ? passkeys.formerAdmins(session) : null]);
          return sendJson(res, 200, { notices, ...(former ? { former } : {}) });
        }
        if (passkeyMode && pathname === '/api/me/sign-in-notices/seen' && method === 'POST') {
          return sendJson(res, 200, await passkeys.noticesSeen(session, (await readJsonBody(req)).ids));
        }

        if (pathname === '/api/activity' && method === 'GET') {
          // Everyone sees Activity (members a member-safe view) unless it's restricted to Admins (activity.adminsOnly).
          const actCfg = await store.getConfig();
          if (!canViewActivity(actCfg, isAdmin)) throw httpError(403, 'Activity is for Admins in this Workplane.');
          if (!isAdmin) {
            const hidden = hiddenActivityTypes(actCfg);
            return sendJson(res, 200, { ...memberActivity({ entries: await auditLog(100), mcpCalls: await store.getMcpAuditLog(100) }, session.email, hidden), member: true, typesHidden: hidden.length > 0, repoConnected: false, rollbackGoverned: false });
          }
          return sendJson(res, 200, {
            entries: await auditLog(100, null, { signIns: true }),
            mcpCalls: await store.getMcpAuditLog(100),
            repoConnected: Boolean(await repoSync.getConnection()),
            rollbackGoverned: await repoSync.isGoverned('rollback')
          });
        }
        if (pathname === '/api/activity/rollback' && method === 'POST') {
          requireFreshAdmin(session);
          const body = await readJsonBody(req);
          const snapshotId = String(body?.snapshotId || '').trim();
          if (!snapshotId) throw httpError(400, 'snapshotId is required.');
          const actor = session.name || session.email || 'Admin';
          if (await repoSync.isGoverned('rollback')) {
            // Rollbacks need review here: open a pull request with the restored state; nothing changes until it merges.
            const preview = await store.previewSnapshot(snapshotId);
            const what = `roll back to before "${preview.restoredFrom.label}"`.slice(0, 80);
            const model = await repoSync.currentModel();
            const restoredConsole = consoleJsonFromConfig(preview.config);
            if (model.console.governance) restoredConsole.governance = model.console.governance;
            const outcome = await repoSync.proposeChange({
              next: { ...model, console: restoredConsole, notes: { title: preview.notes.title, markdown: preview.notes.markdown } },
              what,
              actor: session,
              governedAs: 'rollback'
            });
            if (outcome.noChange) return sendJson(res, 200, { restored: false, noChange: true, restoredFrom: preview.restoredFrom });
            return sendJson(res, 202, { restored: false, pendingReview: outcome.pendingReview, restoredFrom: preview.restoredFrom });
          }
          const out = await store.restoreSnapshot(snapshotId, actor);
          const detail = `restored before "${out.restoredFrom.label}" (${new Date(out.restoredFrom.at).toLocaleString()})`;
          await store.appendAudit({ action: 'rollback', actor, actorEmail: session.email || '', detail });
          if (await repoSync.getConnection()) repoSync.scheduleBackgroundSync({ actor: session });
          return sendJson(res, 200, { restored: true, ...out });
        }
        if (pathname === '/api/mcp/test-connection' && method === 'POST') {
          // Connect your agent → Test connection: call this Workplane's /mcp over loopback HTTP with the key the
          // person just created (it is never stored in clear), the way Orchestrate does on import.
          const body = await readJsonBody(req);
          const token = String(body?.token || '').trim();
          if (!/^tc_mcp_[A-Za-z0-9_-]{20,80}$/.test(token)) throw httpError(400, 'Paste the MCP key you just created (it starts with tc_mcp_).');
          const port = server.address()?.port || config.port;
          const result = await testMcpConnection({ mcpUrl: `http://127.0.0.1:${port}/mcp`, token, timeoutMs: 30_000 });
          return sendJson(res, 200, { ...result, mcpUrl: `${auth.getBaseUrl(req)}/mcp` });
        }
        if (pathname === '/api/mcp-tokens' && method === 'GET') {
          const cfg = await store.getConfig();
          const userTokensEnabled = cfg.mcpUserTokensEnabled !== false;
          if (!isAdmin && !userTokensEnabled) {
            return sendJson(res, 403, { error: limitMessages.memberKeysOff() });
          }
          const all = await auth.listMcpTokens();
          const tokens = isAdmin ? all : all.filter((t) => String(t.ownerEmail || '').toLowerCase() === String(session.email || '').toLowerCase());
          return sendJson(res, 200, { tokens, userTokensEnabled });
        }
        if (pathname === '/api/mcp-tokens' && method === 'POST') {
          const cfg = await store.getConfig();
          const userTokensEnabled = cfg.mcpUserTokensEnabled !== false;
          if (!isAdmin && !userTokensEnabled) {
            return sendJson(res, 403, { error: limitMessages.memberKeysOff() });
          }
          if (!isAdmin && cfg.mcpEnabled === false) {
            return sendJson(res, 503, { error: 'The Workplane MCP server is currently turned off by your Admin.', code: 'mcp_disabled' });
          }
          const body = await readJsonBody(req);
          if (body.access === 'write') {
            const ap = agentsPolicyOf(cfg);
            if (!ap.writeEnabled || ap.readOnly) return sendJson(res, 403, { error: 'Write keys need agent actions turned on by an Admin (Customize → AI → Agent actions).' });
          }
          const created = await auth.createMcpToken({
            label: body.label,
            ttlDays: body.ttlDays ?? 30,
            ownerEmail: session.email,
            ownerName: session.name || session.email,
            ownerRole: isAdmin ? 'admin' : 'user',
            access: body.access === 'write' ? 'write' : 'read',
            replaceOldestUnused: body.replaceOldestUnused === true
          });
          if (created.replaced) {
            await store.appendAudit({
              action: 'mcp-token-revoke',
              ...(isAdmin ? {} : { kind: 'member' }),
              actor: displayName(session),
              actorEmail: session.email,
              detail: `Replaced unused MCP key "${created.replaced.label}" (${created.replaced.prefix}) at the key limit`
            }).catch(() => {});
          }
          await store.appendAudit({
            action: 'mcp-token-create',
            ...(isAdmin ? {} : { kind: 'member' }),
            actor: displayName(session),
            actorEmail: session.email,
            detail: `Created ${created.record.access === 'write' ? 'write ' : ''}MCP key "${created.record.label}" (${created.record.prefix})`
          }).catch(() => {});
          return sendJson(res, 201, created);
        }
        // Regenerate prompt: keys are hashed, so this issues a replacement (same label, access and expiry choice), revokes
        // the old key and returns the new one once.
        const mcpRegenMatch = pathname.match(/^\/api\/mcp-tokens\/([^/]+)\/regenerate$/);
        if (mcpRegenMatch && method === 'POST') {
          const cfg = await store.getConfig();
          if (!isAdmin && cfg.mcpUserTokensEnabled === false) return sendJson(res, 403, { error: limitMessages.memberKeysOff() });
          if (!isAdmin && cfg.mcpEnabled === false) return sendJson(res, 503, { error: 'The Workplane MCP server is currently turned off by your Admin.', code: 'mcp_disabled' });
          const ap = agentsPolicyOf(cfg);
          const regenerated = await auth.regenerateMcpToken(decodeURIComponent(mcpRegenMatch[1]), {
            actorEmail: session.email,
            isAdmin,
            writeAllowed: Boolean(ap.writeEnabled && !ap.readOnly)
          });
          const audit = { ...(isAdmin ? {} : { kind: 'member' }), actor: displayName(session), actorEmail: session.email };
          const writeWord = regenerated.record.access === 'write' ? 'write ' : '';
          await store.appendAudit({ ...audit, action: 'mcp-token-revoke', detail: `Replaced ${writeWord}MCP key "${regenerated.replaced.label}" (${regenerated.replaced.prefix}) to regenerate its prompt` }).catch(() => {});
          await store.appendAudit({ ...audit, action: 'mcp-token-create', detail: `Created ${writeWord}MCP key "${regenerated.record.label}" (${regenerated.record.prefix}) to replace ${regenerated.replaced.prefix}` }).catch(() => {});
          return sendJson(res, 201, regenerated);
        }
        const mcpTokMatch = pathname.match(/^\/api\/mcp-tokens\/([^/]+)$/);
        if (mcpTokMatch && method === 'DELETE') {
          const tokId = decodeURIComponent(mcpTokMatch[1]);
          const result = await auth.revokeMcpToken(tokId, { ownerEmail: session.email, isAdmin });
          await store.appendAudit({
            action: 'mcp-token-revoke',
            ...(isAdmin ? {} : { kind: 'member' }),
            actor: displayName(session),
            actorEmail: session.email,
            detail: revokeAuditDetail(result)
          }).catch(() => {});
          return sendJson(res, 200, result);
        }

        // Governed agent writes: approval queue and recent agent actions (Admins see all, others their own keys').
        if (pathname === '/api/agent-requests' && method === 'GET') {
          const cfgNow = await store.getConfig();
          return sendJson(res, 200, { ...(await agentWrites.overview(session)), policy: agentsPolicyOf(cfgNow) });
        }
        const agentReqMatch = pathname.match(/^\/api\/agent-requests\/([^/]+)\/approve$/);
        if (agentReqMatch && method === 'POST') {
          auth.requireAdmin(session);
          return sendJson(res, 200, await agentWrites.decide(decodeURIComponent(agentReqMatch[1]), session, true));
        }
        const agentDenyMatch = pathname.match(/^\/api\/agent-requests\/([^/]+)\/deny$/);
        if (agentDenyMatch && method === 'POST') {
          auth.requireAdmin(session);
          const body = await readJsonBody(req).catch(() => ({}));
          return sendJson(res, 200, await agentWrites.decide(decodeURIComponent(agentDenyMatch[1]), session, false, body?.reason));
        }
        const agentUndoMatch = pathname.match(/^\/api\/agent-actions\/([^/]+)\/undo$/);
        if (agentUndoMatch && method === 'POST') {
          return sendJson(res, 200, await agentWrites.undo(decodeURIComponent(agentUndoMatch[1]), session));
        }

        if (pathname === '/api/notifications' && method === 'GET') {
          auth.requireAdmin(session);
          return sendJson(res, 200, await notificationsOverview());
        }

        // Save a channel's webhook URL (and the signing secret). Write-only: the response never echoes them.
        const notifyChannelMatch = pathname.match(/^\/api\/notifications\/channels\/([^/]+)$/);
        if (notifyChannelMatch && method === 'PUT') {
          requireFreshAdmin(session);
          const kind = decodeURIComponent(notifyChannelMatch[1]);
          if (!['slack', 'teams', 'webhook'].includes(kind)) throw httpError(404, 'Unknown channel.');
          const body = (await readJsonBody(req)) || {};
          const url = String(body.url || '').trim();
          const problem = channelUrlProblem(kind, url);
          if (problem) throw httpError(400, problem);
          let secret = '';
          if (kind === 'webhook') {
            secret = String(body.secret || '').trim();
            const current = await notifySecrets.get();
            if (!secret && !current.webhook.secret) throw httpError(400, 'Add a signing secret (at least 24 characters) so receivers can check each delivery.');
            if (secret && (secret.length < 24 || secret.length > 256)) throw httpError(400, 'The signing secret must be 24 to 256 characters.');
          }
          await notifySecrets.set(kind, { url, secret });
          await recordEdit(session, `set the ${CHANNEL_LABELS[kind]} notification channel`, { action: 'notifications' });
          return sendJson(res, 200, await notificationsOverview());
        }
        if (notifyChannelMatch && method === 'DELETE') {
          requireFreshAdmin(session);
          const kind = decodeURIComponent(notifyChannelMatch[1]);
          if (!['slack', 'teams', 'webhook'].includes(kind)) throw httpError(404, 'Unknown channel.');
          await notifySecrets.clear(kind);
          await recordEdit(session, `removed the ${CHANNEL_LABELS[kind]} notification channel`, { action: 'notifications' });
          return sendJson(res, 200, await notificationsOverview());
        }

        if (pathname === '/api/notifications/test' && method === 'POST') {
          auth.requireAdmin(session);
          const body = (await readJsonBody(req)) || {};
          const channel = String(body.channel || '');
          if (!CHANNEL_LABELS[channel]) throw httpError(400, 'Choose a channel to test.');
          const result = await notifier.sendTest(channel, notifyName(session));
          return sendJson(res, 200, { ok: result.ok, status: result.status, error: result.ok ? '' : result.error });
        }

        // Event Notifications destinations (workplane- only), when the Platform Team allows Workplane to manage them.
        if (pathname === '/api/notifications/en/destinations' && method === 'POST') {
          requireFreshAdmin(session);
          const body = (await readJsonBody(req)) || {};
          const kind = String(body.kind || '');
          const url = String(body.url || '').trim();
          const problem = channelUrlProblem(kind, url);
          if (problem) throw httpError(400, problem);
          const dest = await eventNotifications.createDestination(kind, body.label, url);
          await recordEdit(session, `added the Event Notifications destination ${dest.name}`, { action: 'notifications' });
          ensureEnRoutes(sanitizeNotifications((await store.getConfig()).notifications));
          return sendJson(res, 201, { destination: dest });
        }
        const enDestMatch = pathname.match(/^\/api\/notifications\/en\/destinations\/([^/]+)$/);
        if (enDestMatch && method === 'DELETE') {
          requireFreshAdmin(session);
          await eventNotifications.deleteDestination(decodeURIComponent(enDestMatch[1]));
          await recordEdit(session, 'removed an Event Notifications destination', { action: 'notifications' });
          return sendJson(res, 200, { removed: true });
        }

        if (pathname === '/api/broadcast' && method === 'GET') {
          const [cfg, prefs, stored] = await Promise.all([store.getConfig(), store.getUserPrefs(session.email), store.getBroadcast()]);
          let live = broadcastsEnabled(cfg) && stored && !isExpired(stored) ? stored : null;
          if (!live && broadcastsEnabled(cfg) && demoContentOn(cfg)) live = sampleBroadcast();
          const payload = {
            enabled: broadcastsEnabled(cfg),
            lockedBy: cfg.fleetPolicy?.lockedFields?.includes('broadcastsEnabled') ? LOCKED_BY : '',
            // IBM Cloud incident notice (status feed), separate from team broadcasts: can't be dismissed, only shrunk.
            ibmIncident: statusService.getPlatformIncident ? await statusService.getPlatformIncident().catch(() => null) : null,
            broadcast: live?.sample ? { ...viewForMember(live, { isAdmin, dismissedVersion: prefs.dismissedBroadcast }), sample: true, stale: false } : viewForMember(live, { isAdmin, dismissedVersion: prefs.dismissedBroadcast })
          };
          if (isAdmin) {
            payload.history = (await store.getAuditLog(200)).filter((e) => String(e.action).startsWith('broadcast')).slice(0, 10);
          }
          return sendJson(res, 200, payload);
        }

        if (pathname === '/api/broadcast' && method === 'PUT') {
          auth.requireAdmin(session);
          const { next } = await postBroadcast(await readJsonBody(req), session);
          return sendJson(res, 200, { enabled: true, broadcast: viewForMember(next, { isAdmin: true }) });
        }

        if (pathname === '/api/broadcast' && method === 'DELETE') {
          await clearBroadcast(session);
          return sendJson(res, 200, { broadcast: null });
        }

        if (pathname === '/api/broadcast/keep' && method === 'POST') {
          // The 72-hour nudge for an open-ended broadcast: "Still needed" resets the clock without re-showing it.
          auth.requireAdmin(session);
          const b = await activeBroadcast(store);
          if (!b) throw httpError(404, 'There is no broadcast to keep.');
          const kept = { ...b, confirmedAt: new Date().toISOString() };
          await store.saveBroadcast(kept);
          await store.appendAudit({ action: 'broadcast-keep', actor: displayName(session), actorEmail: session.email || '', detail: `Kept: ${b.text}`.slice(0, 300) });
          return sendJson(res, 200, { broadcast: viewForMember(kept, { isAdmin: true }) });
        }

        if (pathname === '/api/broadcast/dismiss' && method === 'POST') {
          const dismissCfg = await store.getConfig();
          const b = (await activeBroadcast(store, dismissCfg)) || (demoContentOn(dismissCfg) && broadcastsEnabled(dismissCfg) ? sampleBroadcast() : null);
          if (!b) return sendJson(res, 200, { dismissed: false });
          if (b.severity !== 'info') throw httpError(400, 'Only Info broadcasts can be dismissed.');
          await store.updateUserPrefs(session.email, { dismissedBroadcast: viewForMember(b).version });
          return sendJson(res, 200, { dismissed: true });
        }

        if (pathname === '/api/config' && method === 'GET') {
          const [cfg, userPrefs] = await Promise.all([
            store.getConfig(),
            store.getUserPrefs(session.email)
          ]);
          const filteredShortcuts = isAdmin ? cfg.shortcuts : cfg.shortcuts.filter((s) => !s.adminOnly);
          const filteredApps = applyDirectAppLinks(isAdmin ? cfg.apps : cfg.apps.filter((a) => a.visibility !== 'excluded'), { region: config.region, orchestrateCrn: config.orchestrateInstanceCrn });
          return sendJson(res, 200, {
            ...(isAdmin ? cfg : await cards.configForMember(cfg, session)),
            apps: filteredApps,
            shortcuts: filteredShortcuts,
            userOptionalApps: userPrefs.optionalAppIds,
            userAppOrder: userPrefs.appOrder,
            userProjectOrder: userPrefs.projectOrder,
            // Home holds a place for the chips while they load only when there are some.
            userHasChips: userPrefs.cardPins.length + userPrefs.ownCards.length > 0
          });
        }

        if (pathname === '/api/config' && method === 'PUT') {
          auth.requireAdmin(session);
          // Customize keeps one logo and one accent color: the sign-in page follows the console.
          const { loginLogoDataUrl, loginUi: loginText, ...body } = (await readJsonBody(req)) || {};
          const styleTouched = ['brandIcon', 'customBrandIconUrl', 'tokens'].some((k) => k in body) || loginLogoDataUrl !== undefined || loginText !== undefined;
          if (!Object.keys(body).length) {
            const { config: cfg, loginUiSync } = await syncLoginUiToConsole(await store.getConfig(), { logoPng: loginLogoDataUrl, loginText });
            return sendJson(res, 200, loginUiSync ? { ...cfg, loginUiSync } : cfg);
          }
          // Name only what actually changes (Customize sends every field it shows), for Activity and repo commits.
          const beforeCfg = await store.getConfig();
          if (typeof body.aiModelId === 'string' && body.aiModelId && body.aiModelId !== beforeCfg.aiModelId && watsonxService.allowedModels) {
            const allowed = watsonxService.allowedModels(beforeCfg).map((m) => m.id);
            if (!allowed.includes(body.aiModelId)) throw httpError(400, `Ask can use only these models here: ${allowed.join(', ')}.`);
          }
          if (Array.isArray(body.deploy?.allowedResourceGroups)) {
            // Only groups the deploy trusted profile can reach, so the setting and IAM match.
            const missing = unavailableGroups(body.deploy.allowedResourceGroups, config);
            if (missing.length) {
              const avail = availableResourceGroups(config);
              throw httpError(400, `Workplane can't deploy to ${missing.join(', ')}: ${avail.length ? `it can deploy to ${avail.join(', ')}` : "it doesn't know its resource group"}. Add other groups to deploy_allowed_resource_groups in the Workplane deployment first.`);
            }
          }
          const changedPatch = Object.fromEntries(Object.entries(body).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(beforeCfg[k])));
          const edit = await managedEdit({
            session,
            what: describeConfigPatch(Object.keys(changedPatch).length ? changedPatch : body),
            buildNext: async (model) => {
              const preview = await store.previewConfig(body);
              const spec = await store.getCatalogSpec();
              return { ...model, console: consoleJsonFromConfig(preview), catalog: catalogJsonFromState(spec, preview.teamCatalogDAs) };
            },
            applyLocally: () => store.updateConfig(body),
            unchanged: async () => {
              // Uploaded images never go to the repo; keep them in the console while the PR is reviewed.
              const localOnly = {};
              for (const k of ['customBrandIconUrl', 'customAssistantIconUrl']) {
                if (typeof body[k] === 'string' && body[k].startsWith('data:')) localOnly[k] = body[k];
              }
              return Object.keys(localOnly).length ? store.updateConfig(localOnly) : store.getConfig();
            }
          });
          let result = edit.result;
          let loginUiSync;
          // While a pull request waits for review the console keeps its old look, so the sign-in logo waits too.
          if (styleTouched) ({ config: result, loginUiSync } = await syncLoginUiToConsole(result, { logoPng: edit.pendingReview ? undefined : loginLogoDataUrl, loginText }));
          const payload = withRepo(result, edit);
          if (body.notifications !== undefined && !edit.pendingReview) ensureEnRoutes(sanitizeNotifications(result.notifications));
          return sendJson(res, 200, loginUiSync ? { ...payload, loginUiSync } : payload);
        }

        if (pathname === '/api/config/pinned-outputs' && method === 'PUT') {
          return sendJson(res, 200, await pinOutput(await readJsonBody(req), session));
        }

        if (pathname === '/api/login-ui' && method === 'PUT') {
          auth.requireAdmin(session);
          const body = await readJsonBody(req);
          // The sign-in color and logo are the console's accent and logo: keep both in step.
          const current = await store.getConfig();
          const patch = { loginUi: body };
          if (isValidHexColor(body?.headerColor)) {
            const tokens = structuredClone(current.tokens);
            tokens.light[ACCENT_TOKEN] = body.headerColor.trim().toLowerCase();
            patch.tokens = tokens;
          }
          if (body?.clearLogo !== true && fitsConsoleLogo(body?.logoDataUrl)) {
            patch.brandIcon = 'custom';
            patch.customBrandIconUrl = body.logoDataUrl.trim();
          }
          // The normal edit path: snapshot, Activity entry, and the repo's sync or pull-request rules.
          const edit = await managedEdit({
            session,
            what: 'update the sign-in page',
            buildNext: async (model) => {
              const preview = await store.previewConfig(patch);
              return { ...model, console: { ...consoleJsonFromConfig(preview), ...(model.console.governance ? { governance: model.console.governance } : {}) } };
            },
            applyLocally: () => store.updateConfig(patch),
            unchanged: () => store.getConfig()
          });
          const updated = edit.result;
          if (edit.pendingReview) return sendJson(res, 200, withRepo({ loginUi: updated.loginUi }, edit));
          const sync = await appIdUiService.applyLoginUi({
            ...updated.loginUi,
            clearLogo: body.clearLogo === true
          });
          return sendJson(res, 200, withRepo({ loginUi: updated.loginUi, sync }, edit));
        }

        if (pathname === '/api/notes' && method === 'GET') {
          return sendJson(res, 200, await notesWithSamples(await store.getConfig()));
        }

        if (pathname === '/api/notes' && method === 'PUT') {
          return sendJson(res, 200, await saveTeamNotes(await readJsonBody(req), session));
        }

        // Configuration as code (GitHub)
        if (pathname === '/api/repo' && method === 'GET') {
          return sendJson(res, 200, await repoSync.status({ admin: isAdmin, baseUrl: auth.getBaseUrl(req) }));
        }
        if (pathname === '/api/repo' && method === 'PUT') {
          auth.requireAdmin(session);
          const body = await readJsonBody(req);
          const result = await repoSync.setConnection(body, session);
          return sendJson(res, 200, { result, repo: await repoSync.status({ admin: true, baseUrl: auth.getBaseUrl(req) }) });
        }
        if (pathname === '/api/repo/sync' && method === 'POST') {
          auth.requireAdmin(session);
          const result = await repoSync.importNow({ actor: displayName(session), reason: 'sync now', force: true });
          return sendJson(res, 200, { result, repo: await repoSync.status({ admin: true, baseUrl: auth.getBaseUrl(req) }) });
        }
        if (pathname === '/api/repo/webhook/test' && method === 'POST') {
          auth.requireAdmin(session);
          return sendJson(res, 200, await repoSync.testWebhook({ baseUrl: auth.getBaseUrl(req), ...(overrides.selfFetch ? { selfFetch: overrides.selfFetch } : {}) }));
        }
        if (pathname === '/api/repo/export' && method === 'POST') {
          auth.requireAdmin(session);
          return sendJson(res, 200, await repoSync.exportAll({ actor: session }));
        }
        if (pathname === '/api/repo/history' && method === 'GET') {
          auth.requireAdmin(session);
          return sendJson(res, 200, { commits: await repoSync.history() });
        }
        if (pathname === '/api/repo/rollback' && method === 'POST') {
          requireFreshAdmin(session);
          const body = await readJsonBody(req);
          return sendJson(res, 200, await repoSync.rollback({ sha: body.sha, actor: session }));
        }
        if (pathname === '/api/repo/insights' && method === 'GET') {
          const [cfg, catalogSpec] = await Promise.all([store.getConfig(), store.getCatalogSpec()]);
          const hasRepos = Object.keys(cfg.projectRepos || {}).length > 0;
          const projects = hasRepos ? (await safeListProjects(projectsService)).projects : [];
          return sendJson(res, 200, await repoSync.insights({ projects, consoleConfig: cfg, catalogSpec }));
        }
        if (pathname === '/api/demo/repo/merge' && method === 'POST') {
          if (!config.demoMode || !repoSync.demoGithub) throw httpError(404, 'Not found');
          auth.requireAdmin(session);
          const body = await readJsonBody(req);
          return sendJson(res, 200, { result: await repoSync.demoMerge(body.number) });
        }

        // Admin-only diagnostics for the shared IBM Cloud client: cache size and per-endpoint hits, misses, retries, errors.
        if (pathname === '/api/admin/ibm-client' && method === 'GET') {
          auth.requireAdmin(session);
          return sendJson(res, 200, ibmClient.metrics());
        }

        if (pathname === '/api/status' && method === 'GET') {
          const [cfg, userPrefs] = await Promise.all([store.getConfig(), store.getUserPrefs(session.email)]);
          const scenario = config.demoMode ? url.searchParams.get('scenario') || 'alerts' : 'live';
          const showAll = ['1', 'true'].includes(String(url.searchParams.get('all') || '').toLowerCase());
          const pulse = await statusWithRepo(cfg, {
            viewer: session,
            apps: cfg.apps,
            appsCount: cfg.apps.length,
            scenario,
            pinnedAppIds: userPrefs.optionalAppIds,
            showAll
          });
          scheduleNotificationScan();
          return sendJson(res, 200, pulse);
        }

        if (pathname === '/api/projects' && method === 'GET') {
          try {
            const listed = await projectsWithDeployments(await projectOwners.withOwners(await projectsService.listProjects()), session?.email);
            // Who may press Deploy (the project's owner or an Admin), and any deploy-profile trust problem to show.
            const mine = isAdmin ? null : await ownedIds(listed, session);
            const trust = typeof store.getDeployTrust === 'function' ? await store.getDeployTrust().catch(() => ({})) : {};
            const projects = listed.map((p) => ({
              ...p,
              canDeploy: isAdmin || Boolean(mine?.has(p.id)),
              ...(trust[p.id] ? { deployTrust: { ok: false, reason: trust[p.id].reason, ...(trust[p.id].transactionId ? { transactionId: trust[p.id].transactionId } : {}) } } : {})
            }));
            return sendJson(res, 200, { projects });
          } catch (err) {
            if (err?.code !== 'projects_unavailable') throw err;
            const outage = err.outage ? { outage: true, statusUrl: IBM_STATUS_URL, ...(isAdmin && err.upstream ? { upstream: { ...err.upstream } } : {}) } : {};
            return sendJson(res, 503, { error: err.message, code: err.code, projects: [], ...outage });
          }
        }

        if (pathname === '/api/projects/import' && method === 'POST') {
          // Bring in a project someone can already reach in IBM Cloud: Workplane says exactly what access to grant (the
          // person grants it with their own IBM Cloud rights), then checks. Once an Admin adds it, it is in everyone's
          // project list.
          const body = await readJsonBody(req);
          const projectId = parseProjectRef(body.project);
          if (!projectId) return sendJson(res, 400, { error: 'Paste a project link from cloud.ibm.com/projects, its ID or its CRN.' });
          const steps = projectImportSteps(config, projectId);
          const access = await projectsService.checkProjectAccess(projectId);
          // Workplane may see more of the account than the team should: outside its own group, only an Admin adds one.
          if (access.visible && !access.own && !isAdmin && !((await store.getConfig()).importedProjects || []).includes(projectId)) {
            return sendJson(res, 200, { projectId, visible: false, needsAdmin: true, ...steps });
          }
          if (access.visible) {
            // Remember it: that's what keeps a project from another resource group on the team's list.
            const cfgNow = await store.getConfig();
            const ids = cfgNow.importedProjects || [];
            if (!ids.includes(projectId)) {
              await store.updateConfig({ importedProjects: [...ids, projectId] });
              await store.appendAudit({ action: 'edit', actor: String(session?.name || session?.email || 'Someone'), actorEmail: session?.email || '', detail: `Added project ${access.name || projectId}` });
            }
          }
          const { own: _own, ...seen } = access;
          return sendJson(res, 200, { projectId, ...seen, ...steps });
        }

        if (pathname === '/api/projects/suggestions' && method === 'GET') {
          auth.requireAdmin(session);
          try {
            return sendJson(res, 200, await projectsService.listSuggestions());
          } catch (err) {
            if (err?.code !== 'projects_unavailable') throw err;
            return sendJson(res, 200, { enabled: true, suggestions: [], error: err.message });
          }
        }

        if (pathname === '/api/projects' && method === 'POST') {
          const body = await readJsonBody(req);
          return sendJson(res, 201, await createProjectWithTimer(body, session));
        }

        // Change a project's owner (Admins; people picker from team members). Audited in Activity.
        const ownerMatch = pathname.match(/^\/api\/projects\/([^/]+)\/owner$/);
        if (ownerMatch && method === 'POST') {
          auth.requireAdmin(session);
          const body = await readJsonBody(req);
          const { projects } = await safeListProjects(projectsService);
          const proj = projects.find((p) => p.id === decodeURIComponent(ownerMatch[1]));
          if (!proj) throw httpError(404, 'That project is not on the team list.');
          const out = await projectOwners.setOwner(proj, body?.member, session);
          await recordEdit(session, `changed the owner of ${proj.name} ${out.previous ? `from ${out.previous.name} ` : ''}to ${out.owner.name}`, { action: 'project-owner' });
          return sendJson(res, 200, { projectId: proj.id, owner: out.owner });
        }

        const extendMatch = pathname.match(/^\/api\/projects\/([^/]+)\/extend$/);
        if (extendMatch && method === 'POST') {
          return sendJson(res, 200, await extendTimer(decodeURIComponent(extendMatch[1]), session));
        }

        // Deploy a draft (or retry a failed deploy) from Workplane: the project's owner or an Admin.
        const deployMatch = pathname.match(/^\/api\/projects\/([^/]+)\/deploy$/);
        if (deployMatch && method === 'POST') {
          return sendJson(res, 200, await deployExistingProject(decodeURIComponent(deployMatch[1]), session, await readJsonBody(req)));
        }
        const deployOwnerMatch = pathname.match(/^\/api\/projects\/([^/]+)\/deploy-owner$/);
        if (deployOwnerMatch && method === 'GET') {
          return sendJson(res, 200, await deployOwner(decodeURIComponent(deployOwnerMatch[1]), session));
        }

        // Live architecture: members and Admins; Admins also get workspace links, state serials and snapshots.
        const archMatch = pathname.match(/^\/api\/projects\/([^/]+)\/architecture$/);
        if (archMatch && method === 'GET') {
          const refresh = ['1', 'true'].includes(String(url.searchParams.get('refresh') || ''));
          if (refresh && !architectureRefreshLimiter.take(session.email || 'someone')) throw httpError(429, 'Refreshed a lot just now. Wait a minute and try again.');
          return sendJson(res, 200, await architectureService.getArchitecture(decodeURIComponent(archMatch[1]), { admin: isAdmin, refresh }));
        }
        const archSnapMatch = pathname.match(/^\/api\/projects\/([^/]+)\/architecture\/snapshots\/([0-9TZ-]{10,40})\.(svg|json)$/);
        if (archSnapMatch && method === 'GET') {
          auth.requireAdmin(session);
          const buf = await store.getArchitectureSnapshot(decodeURIComponent(archSnapMatch[1]), archSnapMatch[2], archSnapMatch[3]);
          if (!buf) throw httpError(404, 'That snapshot is no longer kept (the last 10 deploys are).');
          res.writeHead(200, { 'Content-Type': archSnapMatch[3] === 'svg' ? 'image/svg+xml' : 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="architecture-${archSnapMatch[2]}.${archSnapMatch[3]}"`, 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" });
          return res.end(buf);
        }

        const projOutputsMatch = pathname.match(/^\/api\/projects\/([^/]+)\/outputs$/);
        if (projOutputsMatch && method === 'GET') {
          const proj = await projectsService.getProjectOutputs(decodeURIComponent(projOutputsMatch[1]));
          return sendJson(res, 200, { project: proj });
        }

        if (pathname === '/api/catalog' && method === 'GET') {
          const consoleConfig = await store.getConfig();
          return sendJson(res, 200, await markSelfDestruct(await readTeamCatalog(consoleConfig), consoleConfig, session));
        }

        if (pathname === '/api/catalog/public-das' && method === 'GET') {
          // Live, paginated search over public deployable architectures; the Recommended set on the first page.
          // Admin-only: members start projects from the team catalog (or import one), never from the IBM Cloud catalog.
          if (session?.role !== 'admin') throw httpError(403, 'Only Admins browse the IBM Cloud catalog. Start a project from your team catalog, or ask an Admin to add a template.');
          const consoleConfig = await store.getConfig();
          const q = url.searchParams.get('q') || '';
          const offset = url.searchParams.get('offset') || 0;
          const page = await catalogService.searchPublicDAs({ q, offset, limit: url.searchParams.get('limit') || 20, consoleConfig });
          return sendJson(res, 200, page.offset === 0 && !q.trim() ? { ...page, recommended: await catalogService.recommendedDAs(consoleConfig) } : page);
        }

        if (pathname === '/api/catalog/community-das' && method === 'GET') {
          // The IBM Cloud community registry's deployable architectures, filtered and paged. Admin-only, like the
          // IBM Cloud catalog: members start projects from the team catalog (or import one).
          if (session?.role !== 'admin') throw httpError(403, 'Only Admins browse the community registry. Start a project from your team catalog, or ask an Admin to add a template.');
          const consoleConfig = await store.getConfig();
          return sendJson(res, 200, await catalogService.searchCommunityDAs({
            q: url.searchParams.get('q') || '',
            offset: url.searchParams.get('offset') || 0,
            limit: url.searchParams.get('limit') || 20,
            consoleConfig
          }));
        }

        if (pathname === '/api/catalog/architecture-preview' && method === 'GET') {
          // A template's preview: the publisher's diagrams and published cost estimate, for one variation and the version
          // it would deploy. Members see it for team catalog templates; the public catalogs are Admin-only, like above.
          const id = String(url.searchParams.get('id') || '').trim().slice(0, 120);
          const flavor = String(url.searchParams.get('flavor') || '').trim().slice(0, 80);
          const consoleConfig = await store.getConfig();
          const fromPublic = url.searchParams.get('from') === 'public';
          const item = fromPublic ? null : await teamTemplate(id, consoleConfig, flavor);
          if (!item && session?.role !== 'admin') throw httpError(403, 'Only Admins preview templates outside the team catalog.');
          const [preview, styleInfo] = await Promise.all([catalogService.templatePreview({ item, id, flavor }), architectureService.diagramStyle()]);
          return sendJson(res, 200, {
            architecture: preview.diagrams.length || preview.version ? { version: preview.version, flavor: preview.flavor, diagrams: preview.diagrams } : null,
            estimate: preview.estimate,
            style: styleInfo.style
          });
        }

        if (pathname === '/api/catalog/team-das' && method === 'POST') {
          auth.requireAdmin(session);
          const sent = await readJsonBody(req);
          if (!sent || (!sent.id && !sent.name)) throw httpError(400, 'Architecture id or name is required.');
          // Where it comes from is Workplane's to work out: a community registry item is known by its ID.
          const { source: _source, upstream: _upstream, ...body } = sent;
          if (/^cr-/.test(String(body.id || ''))) body.source = 'community';
          const variationName = String((body.variation && typeof body.variation === 'object' ? body.variation.name || body.variation.label : body.variation) || '').trim().slice(0, 48);
          const variationLabel = String((body.variation && typeof body.variation === 'object' ? body.variation.label : '') || variationName).trim().slice(0, 48);
          const vSlug = variationSlug(variationName);
          const baseDaId = String(body.id || body.name).replace(/[^a-zA-Z0-9._-]/g, '');
          const daId = (vSlug && !baseDaId.toLowerCase().endsWith(`--${vSlug}`) ? `${baseDaId}--${vSlug}` : baseDaId).slice(0, 80);
          const daName = String(body.name || baseDaId).trim().slice(0, 80);
          const templateLabel = String(body.templateLabel || body.label || daName).trim().slice(0, 60);
          const daLabel = vSlug ? `${templateLabel} — ${variationLabel}`.slice(0, 90) : String(body.label || daName).trim().slice(0, 90);
          const edit = await managedEdit({
            session,
            what: `add ${daLabel.slice(0, 60)} to the team catalog`,
            buildNext: async (model) => {
              const list = model.catalog.ibmArchitectures;
              const dup = list.some((d) => d.id.toLowerCase() === daId.toLowerCase() || (!vSlug && !d.variation && d.name.toLowerCase() === daName.toLowerCase()));
              if (!dup) {
                const entry = { id: daId, name: daName, label: daLabel };
                if (vSlug) Object.assign(entry, { variation: variationLabel, templateLabel });
                if (body.description) entry.description = String(body.description).trim().slice(0, 220);
                if (body.category) entry.category = String(body.category).trim().slice(0, 48);
                if (typeof body.consoleUrl === 'string' && body.consoleUrl.startsWith('https://')) entry.consoleUrl = body.consoleUrl;
                if (body.source === 'community') entry.source = 'community';
                list.push(entry);
              }
              return model;
            },
            applyLocally: () => addTeamDaLocally(body, session.email),
            unchanged: async () => ({ item: { id: daId, name: daName, label: daLabel }, alreadyPresent: false, synced: false })
          });
          const result = edit.result;
          if (!edit.pendingReview) catalogImporter.kick();
          return sendJson(res, result.alreadyPresent ? 200 : 201, withRepo({
            item: result.item,
            alreadyPresent: result.alreadyPresent,
            synced: result.synced
          }, edit));
        }

        const teamDaMatch = pathname.match(/^\/api\/catalog\/team-das\/([^/]+)$/);
        if (teamDaMatch && method === 'PATCH') {
          // "Allow self-destruct timer" on a team catalog template (a catalog change: a PR by default with a repo).
          auth.requireAdmin(session);
          const id = decodeURIComponent(teamDaMatch[1]).toLowerCase();
          const body = await readJsonBody(req);
          if (typeof body?.ephemeral !== 'boolean') throw httpError(400, 'Send { "ephemeral": true } or false.');
          const flag = body.ephemeral;
          const same = (d) => String(d.id || '').toLowerCase() === id || String(d.name || '').toLowerCase() === id;
          const setFlag = (d) => (flag ? { ...d, ephemeral: true } : (({ ephemeral: _e, ...rest }) => rest)(d));
          const edit = await managedEdit({
            session,
            what: `${flag ? 'allow' : 'stop'} the self-destruct timer on ${id.slice(0, 60)} in the team catalog`,
            buildNext: async (model) => {
              if (!model.catalog.ibmArchitectures.some(same)) throw httpError(404, `"${id}" is not an IBM Cloud architecture in the team catalog. Tag Private Catalog offerings workplane:ephemeral_ready instead.`);
              model.catalog.ibmArchitectures = model.catalog.ibmArchitectures.map((d) => (same(d) ? setFlag(d) : d));
              return model;
            },
            applyLocally: async () => {
              const cfg = await store.getConfig();
              const list = cfg.teamCatalogDAs || [];
              if (!list.some(same)) throw httpError(404, `"${id}" is not an IBM Cloud architecture in the team catalog. Tag Private Catalog offerings workplane:ephemeral_ready instead.`);
              await store.updateConfig({ teamCatalogDAs: list.map((d) => (same(d) ? setFlag(d) : d)) });
              return { ephemeral: flag };
            },
            unchanged: async () => ({ ephemeral: !flag })
          });
          return sendJson(res, 200, withRepo({ id, ephemeral: edit.result.ephemeral }, edit));
        }
        if (teamDaMatch && method === 'DELETE') {
          requireFreshAdmin(session);
          const id = decodeURIComponent(teamDaMatch[1]);
          const edit = await managedEdit({
            session,
            what: `remove ${id.slice(0, 60)} from the team catalog`,
            buildNext: async (model) => {
              const before = model.catalog.ibmArchitectures.length;
              model.catalog.ibmArchitectures = model.catalog.ibmArchitectures.filter(
                (d) => d.id.toLowerCase() !== id.toLowerCase() && d.name.toLowerCase() !== id.toLowerCase()
              );
              if (model.catalog.ibmArchitectures.length === before) {
                throw httpError(404, `Deployable Architecture "${id}" is not in team catalog.`);
              }
              return model;
            },
            applyLocally: () => removeTeamDaLocally(id),
            unchanged: async () => ({ removed: { id }, synced: false })
          });
          return sendJson(res, 200, withRepo({
            removedId: edit.result.removed.id,
            synced: edit.result.synced
          }, edit));
        }

        // Team settings for one template (input defaults, hidden and locked inputs, note, One click): saved in
        // Workplane at once (a catalog change, so a pull request when the repo requires one), then synced quietly
        // into the private offering's version configuration.
        const teamDaSettingsMatch = pathname.match(/^\/api\/catalog\/team-das\/([^/]+)\/settings$/);
        if (teamDaSettingsMatch && method === 'PUT') {
          auth.requireAdmin(session);
          const id = decodeURIComponent(teamDaSettingsMatch[1]).toLowerCase();
          const body = await readJsonBody(req);
          const same = (d) => String(d.id || '').toLowerCase() === id || String(d.name || '').toLowerCase() === id;
          const current = ((await store.getConfig()).teamCatalogDAs || []).find(same);
          if (!current) throw httpError(404, `"${id.slice(0, 60)}" isn't an IBM Cloud architecture in the team catalog.`);
          const team = sanitizeTeamSettings(body?.team, current.variables);
          const edit = await managedEdit({
            session,
            what: `change the team settings for ${String(current.label || current.name).slice(0, 60)} in the team catalog`,
            buildNext: async (model) => {
              model.catalog.ibmArchitectures = model.catalog.ibmArchitectures.map((d) => (same(d) ? { ...d, team } : d));
              return model;
            },
            applyLocally: async () => {
              const cfg = await store.getConfig();
              await store.updateConfig({ teamCatalogDAs: (cfg.teamCatalogDAs || []).map((d) => (same(d) ? { ...d, team } : d)) });
              return catalogImporter.settingsChanged(current.id);
            },
            unchanged: async () => current
          });
          const saved = edit.result || current;
          return sendJson(res, 200, withRepo({ item: withTeamSettings(saved), sync: saved.sync || null }, edit));
        }

        // Retry a failed import or update, or finish an entry that only has the old empty private offering.
        const teamDaImportMatch = pathname.match(/^\/api\/catalog\/team-das\/([^/]+)\/import$/);
        if (teamDaImportMatch && method === 'POST') {
          auth.requireAdmin(session);
          const id = decodeURIComponent(teamDaImportMatch[1]);
          const before = ((await store.getConfig()).teamCatalogDAs || []).find((d) => [d.id, d.name].some((v) => String(v || '').toLowerCase() === id.toLowerCase()));
          if (!before) throw httpError(404, `"${id.slice(0, 60)}" isn't an IBM Cloud architecture in the team catalog.`);
          const next = await catalogImporter.retry(before.id);
          const verb = before.updating?.error ? 'retried the update of' : before.importState === 'failed' ? 'retried importing' : 'finished importing';
          await recordEdit(session, `${verb} ${String(before.label || before.name).slice(0, 60)} into the team catalog`);
          return sendJson(res, 202, { item: withTeamSettings(next || before) });
        }

        // Upstream updates: review the newer public version (changelog, inputs diff), pull it in, or stay pinned.
        const teamDaUpdateMatch = pathname.match(/^\/api\/catalog\/team-das\/([^/]+)\/update$/);
        if (teamDaUpdateMatch && method === 'GET') {
          auth.requireAdmin(session);
          const review = await catalogImporter.reviewUpdate(decodeURIComponent(teamDaUpdateMatch[1]));
          if (!review) throw httpError(404, "That template isn't in the team catalog.");
          return sendJson(res, 200, review);
        }
        if (teamDaUpdateMatch && method === 'POST') {
          auth.requireAdmin(session);
          const id = decodeURIComponent(teamDaUpdateMatch[1]).toLowerCase();
          const body = await readJsonBody(req);
          const same = (d) => String(d.id || '').toLowerCase() === id || String(d.name || '').toLowerCase() === id;
          const current = ((await store.getConfig()).teamCatalogDAs || []).find(same);
          if (!current) throw httpError(404, "That template isn't in the team catalog.");
          const version = String(body?.version || current.updateAvailable?.version || '').replace(/^v/i, '');
          if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) throw httpError(400, 'Send the version to pull in, like { "version": "1.4.0" }.');
          const label = String(current.label || current.name).slice(0, 60);
          const edit = await managedEdit({
            session,
            what: `update ${label} in the team catalog to v${version}`,
            buildNext: async (model) => {
              model.catalog.ibmArchitectures = model.catalog.ibmArchitectures.map((d) => (same(d) ? { ...d, version } : d));
              return model;
            },
            applyLocally: () => catalogImporter.startUpdate(current.id, version),
            unchanged: async () => current
          });
          return sendJson(res, 202, withRepo({ item: withTeamSettings(edit.result || current) }, edit));
        }
        const teamDaKeepMatch = pathname.match(/^\/api\/catalog\/team-das\/([^/]+)\/keep-version$/);
        if (teamDaKeepMatch && method === 'POST') {
          auth.requireAdmin(session);
          const id = decodeURIComponent(teamDaKeepMatch[1]);
          const before = ((await store.getConfig()).teamCatalogDAs || []).find((d) => [d.id, d.name].some((v) => String(v || '').toLowerCase() === id.toLowerCase()));
          if (!before) throw httpError(404, "That template isn't in the team catalog.");
          const next = await catalogImporter.keepVersion(before.id);
          if (before.updateAvailable) await recordEdit(session, `kept ${String(before.label || before.name).slice(0, 60)} at v${before.version} (skipped v${before.updateAvailable.version})`);
          return sendJson(res, 200, { item: withTeamSettings(next || before) });
        }

        if (pathname === '/api/team' && method === 'GET') {
          const [userAvatars, connectedAgents] = await Promise.all([
            store.getAllUserAvatars(),
            auth.listConnectedAgents({ viewerEmail: session.email, viewerAdmin: isAdmin })
          ]);
          const team = await iamService.listTeam(userAvatars);
          const fixedAdmins = new Set((config.adminEmails || []).map((e) => String(e).toLowerCase()));
          // Who can sign in, for Admins: passkeys (how many) and waiting invite links, also of people not in the team.
          const members = (team.members || []).map((m) => (fixedAdmins.has(String(m.email || '').toLowerCase()) ? { ...m, role: 'admin', fixedAdmin: true } : m));
          const admins = new Set([...fixedAdmins, ...members.filter((m) => m.role === 'admin').map((m) => String(m.email || '').toLowerCase())]);
          // `signInAdmins`: admin_emails, who are Admins even when they're in neither access group (Manage team → Sign-in).
          const signIn = passkeyMode && isAdmin ? { signIn: await passkeys.peopleStatus(admins).catch((err) => (logError('Sign-in status', err), null)), signInAdmins: [...fixedAdmins] } : {};
          return sendJson(res, 200, { ...team, members, connectedAgents, ...signIn });
        }

        if (pathname === '/api/team/account-users' && method === 'GET') {
          auth.requireAdmin(session);
          return sendJson(res, 200, { users: await iamService.listAccountUsers() });
        }

        if (pathname === '/api/team/members' && method === 'POST') {
          auth.requireAdmin(session);
          const body = await readJsonBody(req);
          const member = await iamService.addMember(body);
          const who = String(member?.email || body?.email || body?.iamId || 'a member').slice(0, 160);
          await recordEdit(session, `${member?.invited ? 'invited' : 'added'} ${who} as ${member?.role === 'admin' ? 'an Admin' : 'a Member'}`, { action: 'team-member' });
          await notify('team.memberInvited', { key: `${member?.id || who}|${Date.now()}`, summary: `${notifyName(session)} ${member?.invited ? 'invited' : 'added'} a new ${member?.role === 'admin' ? 'Admin' : 'Member'} to the team.`, path: '/' });
          return sendJson(res, 201, { member });
        }

        // Passkey sign-in: an Admin's one-time link for someone, and taking away what they sign in with. Neither changes
        // whether that person is in the team.
        if (passkeyMode && pathname === '/api/team/sign-in-link' && method === 'POST') {
          requireFreshAdmin(session);
          return sendJson(res, 201, await passkeys.createInvite(req, session, (await readJsonBody(req)).email));
        }
        // Manage team → Sign-in: invite links for several people at once (everyone not enrolled yet). Each is the same one
        // link as above, under the same rules; one that can't be made is said, and the rest are still made.
        if (passkeyMode && pathname === '/api/team/sign-in-links' && method === 'POST') {
          requireFreshAdmin(session);
          const { emails } = await readJsonBody(req);
          const wanted = [...new Set((Array.isArray(emails) ? emails : []).map((e) => String(e ?? '').trim().toLowerCase()).filter(Boolean))];
          if (!wanted.length) throw httpError(400, 'Choose who to create invite links for.');
          if (wanted.length > MAX_BULK_INVITES) throw httpError(400, `At most ${MAX_BULK_INVITES} invite links at once.`);
          const links = [];
          const failed = [];
          for (const [i, email] of wanted.entries()) {
            try {
              links.push(await passkeys.createInvite(req, session, email));
            } catch (err) {
              // Signed out, a sign-in that's no longer recent, or an outage: stop. Before any link, say so as for one link;
              // after, answer with the links made, since each replaced the one that person had, and name the rest.
              const stop = !err?.passkey || ['signed_out', 'confirm', 'role_changing', 'no_passkeys_here'].includes(err.code) || err.statusCode >= 500;
              if (stop && !links.length) throw err;
              if (!stop) {
                failed.push({ email, error: err.message, code: err.code });
                continue;
              }
              if (err.statusCode >= 500 || !err.passkey) logError('Creating invite links', err);
              const why = isExposable(err) ? err.message : 'Workplane couldn’t finish. Try again for them.';
              for (const rest of wanted.slice(i)) failed.push({ email: rest, error: `Not made: ${why}`, code: 'not_made' });
              break;
            }
          }
          return sendJson(res, 201, { links, failed });
        }
        if (passkeyMode && pathname === '/api/team/reset-sign-in' && method === 'POST') {
          requireFreshAdmin(session);
          const { email, keepAgentKeys } = await readJsonBody(req);
          // Their agents' keys and sign-ins go too, unless the Admin chose to keep them. If that fails the reset is still
          // done: `agentKeys` says how many still work.
          const revokeKeys = (whose) => auth.revokeTokensForOwner(whose).catch((err) => (logError('Revoking agent keys after a sign-in reset', err), 0));
          const done = await passkeys.reset(session, email, keepAgentKeys === true ? undefined : revokeKeys);
          const agentKeys = (await auth.listMcpTokens()).filter((t) => t.active && String(t.ownerEmail || '').toLowerCase() === done.email).length;
          return sendJson(res, 200, { ...done, agentKeys });
        }

        // Someone lost the Admin role in IBM Cloud itself: the people who got in through their invite links.
        if (passkeyMode && pathname === '/api/team/reset-invited' && method === 'POST') {
          requireFreshAdmin(session);
          const body = await readJsonBody(req);
          const email = passkeys.someoneElse(session, body.email, 'You can’t do this for the people you invited yourself. Ask another Admin.');
          if ((await auth.canSignIn(email)) === 'admin') throw passkeyError(409, 'still_admin', `${email} is still an Admin. Use Make user or Remove first: both also ask about the people they let in.`);
          if (!(await auth.isNotAdmin(email))) throw passkeyError(503, 'unsure', 'IBM Cloud didn’t say for certain who the Admins are, so nothing was changed. Try again in a few minutes.');
          const { reset } = await endAdmin(session, email, body);
          return sendJson(res, 200, { reset });
        }

        const memberMatch = pathname.match(/^\/api\/team\/members\/([^/]+)$/);
        if (memberMatch && method === 'PATCH') {
          requireFreshAdmin(session);
          const body = await readJsonBody(req);
          const memberId = decodeURIComponent(memberMatch[1]);
          const target = await guardAdminChange(req, memberId, body.role === 'admin' ? 'promote' : 'demote');
          const act = () => iamService.setMemberRole(memberId, body.role);
          const { out: member, reset } = passkeyMode && body.role !== 'admin' && target?.email
            ? await endAdmin(session, target.email, body, {}, act)
            : { out: await act(), reset: [] };
          await recordEdit(session, `${body.role === 'admin' ? 'made' : 'changed'} ${target?.email || memberId} ${body.role === 'admin' ? 'an Admin' : 'to a Member'}`, { action: 'team-member' });
          return sendJson(res, 200, { member, ...(reset.length ? { reset } : {}) });
        }

        if (memberMatch && method === 'DELETE') {
          requireFreshAdmin(session);
          const body = req.headers['content-type'] ? await readJsonBody(req) : {};
          const memberId = decodeURIComponent(memberMatch[1]);
          const removedMember = await guardAdminChange(req, memberId, 'remove', session);
          if (!passkeyMode && removedMember?.email) await forgetPasskeys(store, removedMember.email).catch((err) => logError('Clearing passkeys of a removed person (passkeys are off)', err));
          const act = () => iamService.removeMember(memberId);
          // First what they sign in with: if that can't be taken away, they're still in the list to try again.
          const { out, reset } = passkeyMode && removedMember?.email
            ? await endAdmin(session, removedMember.email, body, { gone: true }, act)
            : { out: await act(), reset: [] };
          if (removedMember?.email) await auth.revokeTokensForOwner(removedMember.email).catch(() => 0);
          await recordEdit(session, `removed ${removedMember?.email || memberId} from the team`, { action: 'team-member' });
          await notify('team.memberRemoved', { key: `${memberId}|${Date.now()}`, summary: `${notifyName(session)} removed a ${removedMember?.role === 'admin' ? 'Admin' : 'Member'} from the team.`, path: '/' });
          return sendJson(res, 200, reset.length ? { ...out, reset } : out);
        }

        // A member suggests a skill (name + what it should do): an approval request for an Admin, via propose_skill.
        if (pathname === '/api/skills/suggest' && method === 'POST') {
          const body = await readJsonBody(req);
          const what = String(body?.description || '').replace(/\s+/g, ' ').trim().slice(0, 400);
          const name = sanitizeSkillName(String(body?.name || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''));
          if (!what) throw httpError(400, 'Say what the skill should do.');
          const content = `---\nname: ${name}\ndescription: ${JSON.stringify(what)}\nvisibility: all\n---\n\n${what}\n`;
          return sendJson(res, 200, await agentWrites.suggest(session, { name, content }));
        }

        const cardAnswer = await cards.handle({ pathname, method, url, session, readBody: () => readJsonBody(req) });
        if (cardAnswer !== undefined) return sendJson(res, 200, cardAnswer);

        if (pathname === '/api/skills' && method === 'GET') {
          // Skills with `visibility: admin` are for Admins only.
          const skills = (await store.listSkills()).filter((s) => isAdmin || s.visibility !== 'admin');
          return sendJson(res, 200, { skills });
        }

        // Starter skills: the read-only templates shipped with Workplane. "Add to team" copies one with PUT /api/skills/<name>.
        if (pathname === '/api/skills/starters' && method === 'GET') {
          const [starters, team] = await Promise.all([store.listStarterSkills(), store.listSkills()]);
          const inTeam = new Set(team.map((s) => s.name));
          return sendJson(res, 200, {
            starters: starters.filter((s) => isAdmin || s.visibility !== 'admin').map((s) => ({ ...s, inTeam: inTeam.has(s.name) }))
          });
        }
        const starterMatch = pathname.match(/^\/api\/skills\/starters\/([^/]+)$/);
        if (starterMatch && method === 'GET') {
          const starter = await store.getStarterSkill(decodeURIComponent(starterMatch[1]));
          if (!isAdmin && starter.visibility === 'admin') throw httpError(404, `Starter skill not found: ${starter.name}`);
          return sendJson(res, 200, starter);
        }

        // Catch me up: when this person last caught up. Never set by a page load, only by dismissing the
        // catch-up, reading a brief, or several minutes of activity (the page posts reason "active").
        if (pathname === '/api/me/seen' && method === 'GET') {
          const lastSeenAt = await store.getLastSeen(session.email);
          const events = lastSeenAt ? await eventsFor(session, lastSeenAt) : [];
          return sendJson(res, 200, { lastSeenAt, newEvents: events.length });
        }
        if (pathname === '/api/me/seen' && method === 'POST') {
          const body = await readJsonBody(req);
          const reason = String(body?.reason || '');
          if (!['dismiss', 'brief', 'active'].includes(reason)) throw httpError(400, 'reason must be dismiss, brief or active.');
          return sendJson(res, 200, { lastSeenAt: await store.markSeen(session.email), reason });
        }

        const skillEnableMatch = pathname.match(/^\/api\/skills\/([^/]+)\/enabled$/);
        if (skillEnableMatch && method === 'PUT') {
          auth.requireAdmin(session);
          const body = await readJsonBody(req);
          const name = sanitizeSkillName(decodeURIComponent(skillEnableMatch[1]));
          const enabled = Boolean(body.enabled);
          const edit = await managedEdit({
            session,
            what: `${enabled ? 'turn on' : 'turn off'} the ${name} skill`,
            buildNext: async (model) => {
              if (!model.skills[name]) throw httpError(404, `Skill not found: ${name}`);
              model.skills[name].enabled = enabled;
              return model;
            },
            applyLocally: () => store.setSkillEnabled(name, enabled),
            unchanged: async () => ({ name, enabled: (await store.getSkill(name)).enabled })
          });
          return sendJson(res, 200, withRepo(edit.result, edit));
        }

        const skillMatch = pathname.match(/^\/api\/skills\/([^/]+)$/);
        if (skillMatch && method === 'GET') {
          return sendJson(res, 200, await store.getSkill(decodeURIComponent(skillMatch[1])));
        }
        if (skillMatch && method === 'PUT') {
          auth.requireAdmin(session);
          const body = await readJsonBody(req);
          return sendJson(res, 200, await saveSkill(decodeURIComponent(skillMatch[1]), body.content, session));
        }
        if (skillMatch && method === 'DELETE') {
          requireFreshAdmin(session);
          const name = sanitizeSkillName(decodeURIComponent(skillMatch[1]));
          const edit = await managedEdit({
            session,
            what: `delete the ${name} skill`,
            buildNext: async (model) => {
              delete model.skills[name];
              return model;
            },
            applyLocally: () => store.deleteSkill(name),
            unchanged: async () => ({ ok: true, name })
          });
          return sendJson(res, 200, withRepo(edit.result, edit));
        }

        // Ask attachments, checked before sending: masked/trimmed summary and a token estimate. Nothing is stored.
        if (pathname === '/api/chat/attachments' && method === 'POST') {
          const body = await readJsonBody(req, MAX_ASK_BODY_BYTES);
          const consoleConfig = await store.getConfig();
          const prepared = prepareAttachments(checkAttachmentsAllowed(consoleConfig, body.attachments));
          if (!prepared) throw httpError(400, 'attachments are required.');
          if (!aiEstimatesCache || Date.now() - aiEstimatesCache.at > 5 * 60 * 1000) {
            const ctx = await gatherAgentContext({ admin: true });
            aiEstimatesCache = { at: Date.now(), value: await computeAiEstimates(config, ctx) };
          }
          const estimate = aiEstimatesCache.value.ask.tokens + prepared.tokens;
          const allowance = await watsonxService.getAllowance(session.email, consoleConfig);
          const personLeft = allowance.person.cap > 0 ? allowance.person.cap - allowance.person.used : null;
          const teamLeft = allowance.team.limit - allowance.team.used;
          const left = Math.max(0, personLeft === null ? teamLeft : Math.min(personLeft, teamLeft));
          return sendJson(res, 200, { ...attachmentsView(prepared), estimate, left, fits: estimate <= left });
        }

        if (pathname === '/api/chat' && method === 'POST') {
          const body = await readJsonBody(req, MAX_ASK_BODY_BYTES);
          const consoleConfig = await store.getConfig();
          const askOff = consoleConfig.aiEnabled === false || config.watsonxEnabled === false;
          const wantsSkill = typeof body.skill === 'string' && body.skill.trim();
          // Attachments need the model: refused when Ask or attachments are off. Read in memory only, never stored.
          const attachments = prepareAttachments(checkAttachmentsAllowed(consoleConfig, body.attachments));
          // "@" mentions: looked up in what this person can see; people by name and role only.
          const mentionList = cleanMentions(body.mentions);
          if (askOff && !wantsSkill) {
            return sendJson(res, 403, { error: 'AI features are disabled by your Workplane admin.' });
          }
          const ctx = await gatherAgentContext({ prefs: await personalPrefs(session), admin: isAdmin, reader: isAdmin ? null : { role: 'person', email: session.email } });
          // "/skill-name" runs one of the team's enabled skills; turned-off, unknown or Admin-only (for members) skills are refused.
          let skill = null;
          if (wantsSkill) {
            const name = body.skill.trim().toLowerCase();
            skill = (ctx.skills || []).find((s) => s.name === name && (isAdmin || s.visibility !== 'admin')) || null;
            if (!skill) throw httpError(404, `There's no team skill called "${name}" turned on in this Workplane.`);
          }
          // A step-by-step skill (`steps:` in SKILL.md) runs one step per request; the page keeps the flow's state.
          const steps = Array.isArray(skill?.steps) ? skill.steps : [];
          let step = null;
          if (steps.length) {
            const index = body.step === undefined ? 0 : body.step;
            if (!Number.isInteger(index) || index < 0 || index >= steps.length) throw httpError(400, `step must be 0 to ${steps.length - 1}.`);
            step = { ...steps[index], index, total: steps.length };
          }
          const stepMeta = step ? { index: step.index, total: step.total, title: step.title, ...(step.link ? { link: step.link, linkLabel: step.linkLabel } : {}), ...(step.open ? { open: step.open } : {}) } : null;
          const listMode = skill && ['event_list', 'raw_cleanup', 'card_form'].includes(skill.fallbackMode) ? skill.fallbackMode : '';
          // Every step has its own $0 fallback (its instructions); the event list belongs to the step marked for it.
          const fallbackMode = step ? (listMode === 'event_list' && step.fallback === 'event_list' ? 'event_list' : 'steps') : listMode || (skill?.cards?.length ? 'cards' : '');
          if (askOff && !fallbackMode) {
            return sendJson(res, 403, { error: 'AI features are disabled by your Workplane admin.' });
          }

          const cardsFor = await cards.forQuestion({ session, cfg: consoleConfig, skill: step ? null : skill, plain: body.detail === true || Boolean(step), attached: Boolean(attachments), mentioned: mentionList.length > 0, prompt: String(body.prompt || ''), last: body.card && typeof body.card === 'object' ? body.card : null, history: body.history, ctx });
          const skillMeta = skill
            ? {
                name: skill.name,
                label: skill.buttonLabel || '',
                summary: skill.summary || '',
                content: String(skill.content || '')
              }
            : null;
          const attachSkill = (payload) => {
            if (!skillMeta) return payload;
            const out = { ...payload, skill: skillMeta };
            if (stepMeta) {
              out.step = stepMeta;
              const open = { 'work-with-ai': { type: 'open-connect-ai', label: 'Open Work with AI', tab: 'connect' }, 'mcp-tokens': { type: 'open-connect-ai', label: 'Open MCP tokens', tab: 'tokens' }, 'new-project': { type: 'open-new-project', label: 'Start a project' }, notes: { type: 'open-notes', label: 'Open team notes' } }[step.open];
              const extra = [...(open ? [open] : []), ...(step.link ? [{ type: 'external', label: step.linkLabel, url: step.link }] : [])];
              // Next / Back / Copy come from the page; the step's own Workplane and IBM Cloud links come first.
              out.actions = [...extra, ...(out.actions || []).filter((a) => a.type !== 'more-detail' && !(a.type === 'external' && extra.some((e) => e.url === a.url)))];
            }
            return out;
          };

          let since = null;
          let events = [];
          if (listMode === 'event_list') {
            since = await store.getLastSeen(session.email);
            events = await eventsFor(session, since || new Date(Date.now() - 7 * 86400000).toISOString(), consoleConfig);
          }
          /** The $0 reply: no model call, no tokens. */
          const fallback = async (reason) => {
            const actions = [];
            let reply;
            if (fallbackMode === 'event_list') {
              reply = eventListReply({ events, since, broadcast: ctx.broadcast ? { severityLabel: ctx.broadcast.label, text: ctx.broadcast.text } : null, urgent: ctx.statusPulse?.blocks || [] });
              await store.markSeen(session.email);
            } else if (fallbackMode === 'steps') {
              reply = stepFallbackReply(step);
            } else if (fallbackMode === 'card_form') {
              reply = "Ask can't draft it right now. Build the card in the form: it has the same choices and uses no tokens.";
              actions.push({ type: 'open-card-form', label: 'Open the form' });
            } else if (fallbackMode === 'cards') {
              reply = cardsFor.above.length ? "Ask can't run right now, so here are this skill's cards, from your team's data." : "Ask can't run right now. Try again later.";
            } else {
              reply = rawCleanup(body.prompt);
              if (reply) actions.push({ type: 'save-team-note', label: 'Save to team notes', text: reply });
              else reply = `Paste your rough notes after /${skill.name} and I'll tidy them into a team notes entry.`;
            }
            if (attachments) reply = `${reply}\n\n_Your attachments weren't read: they need the AI assistant._`;
            return attachSkill({ reply, actions, ...(cardsFor.above.length ? { cards: cardsFor.above } : {}), modelUsed: 'none', fallback: { mode: fallbackMode, reason }, usage: null });
          };
          if (askOff) return sendJson(res, 200, await fallback('ask-off'));
          // Nothing new since the last catch-up: the $0 reply ("Nothing new since <date>") says so without spending tokens.
          if (fallbackMode === 'event_list' && since && !events.length) return sendJson(res, 200, await fallback('nothing-new'));

          if (listMode === 'event_list') {
            const list = events.length ? eventLines(events).join('\n') : '- Nothing in the Activity log since then.';
            skill = { ...skill, content: `${skill.content}\n\n## Events since your last visit (${since || 'the last 7 days'})\n${list}` };
          }
          if (step) skill = { ...skill, step };
          const mentioned = mentionList.length
            ? resolveMentions(mentionList, { ctx, admin: isAdmin, members: mentionList.some((m) => m.type === 'person') ? (await iamService.listTeam().catch(() => null))?.members || [] : [] })
            : null;
          let result;
          try {
            result = await cardsFor.finish((cardContext) => watsonxService.chat({
              prompt: body.prompt,
              history: body.history,
              email: session.email,
              detail: body.detail === true,
              skill,
              contextData: { ...ctx, ...cardContext },
              attachments,
              mentionBlock: mentioned?.block || ''
            }));
          } catch (err) {
            if (fallbackMode && isAskUnavailable(err)) return sendJson(res, 200, { ...(await fallback(err.code || 'unavailable')), allowance: err.allowance });
            throw err;
          }
          if (listMode === 'event_list') await store.markSeen(session.email);
          if (fallbackMode === 'raw_cleanup' && String(body.prompt || '').trim() && result.reply) {
            result.actions = [{ type: 'save-team-note', label: 'Save to team notes', text: result.reply }, ...(result.actions || [])];
          }
          if (mentioned?.resolved.length) result.mentions = mentioned.resolved;
          if (attachments) {
            result.attachments = attachmentsView(attachments);
            if (result.reply) result.actions = [{ type: 'save-team-note', label: 'Save to team notes', text: result.reply }, ...(result.actions || []).filter((x) => x.type !== 'save-team-note')];
          }
          return sendJson(res, 200, attachSkill(result));
        }

        // The models Ask may use (Customize → AI). Read-only when the Platform Team locked assistant.model.
        if (pathname === '/api/ai/models' && method === 'GET') {
          auth.requireAdmin(session);
          const cfg = await store.getConfig();
          return sendJson(res, 200, {
            models: watsonxService.allowedModels(cfg),
            current: watsonxService.modelFor(cfg),
            deploymentDefault: config.watsonxModelId,
            lockedBy: cfg.fleetPolicy?.lockedFields?.includes('aiModelId') ? LOCKED_BY : '',
            // Read-only: the provider is a deploy input (ai_provider), changed in the Projects configuration.
            provider: await aiProvider.info()
          });
        }

        // The watsonx.ai project behind Ask: how it is, adding the Admin who asks, and deleting it before an undeploy.
        // Only a real sign-in can be offered a place in the project, never a launch link.
        const aiProjectPerson = () => (['appid-oidc', 'saml-sso', 'passkey'].includes(session?.method) ? { email: session.email, iamId: iamService.iamIdFor?.(session.email) || '' } : null);
        if (pathname === '/api/ai/project' && method === 'GET') {
          auth.requireAdmin(session);
          return sendJson(res, 200, { project: await watsonxProject.status(aiProjectPerson()) });
        }
        if (pathname === '/api/ai/project' && method === 'POST') {
          await requireFreshAdmin(session);
          const person = aiProjectPerson();
          if (!person) throw httpError(403, 'Sign in to Workplane with your own account first.');
          const result = await watsonxProject.addMe(person);
          await recordEdit(session, 'became an Admin of the AI project behind Ask', { action: 'ai-project' });
          return sendJson(res, 200, result);
        }
        if (pathname === '/api/ai/project' && method === 'DELETE') {
          await requireFreshAdmin(session);
          const result = await watsonxProject.remove();
          await recordEdit(session, 'deleted the AI project behind Ask', { action: 'ai-project' });
          return sendJson(res, 200, result);
        }

        // What a question or skill run costs, from the prompt Ask really sends; Admins plan the allowance with it.
        if (pathname === '/api/ai/estimates' && method === 'GET') {
          auth.requireAdmin(session);
          if (!aiEstimatesCache || Date.now() - aiEstimatesCache.at > 5 * 60 * 1000) {
            const ctx = await gatherAgentContext({ admin: true });
            aiEstimatesCache = { at: Date.now(), value: await computeAiEstimates(config, ctx) };
          }
          const usage = await store.getTokenUsage();
          return sendJson(res, 200, blendWithUsage(aiEstimatesCache.value, usage, { mock: config.watsonxMock === true }));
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
        if (!session && pathname === '/' && !config.demoMode && (passkeyMode || auth.isAppIdConfigured)) {
          return sendRedirect(res, '/auth/login');
        }
        if (pathname === '/favicon.ico') return serveFavicon(res);
        const iconMatch = pathname.match(/^\/app-icons\/([a-f0-9]{32})$/);
        if (iconMatch) {
          if (!session && !config.demoMode) return sendText(res, 401, 'Sign in required.');
          const icon = await store.getAppIcon(iconMatch[1]);
          if (!icon) return sendText(res, 404, 'Not found');
          res.writeHead(200, { 'Content-Type': icon.type, 'Cache-Control': 'private, max-age=31536000, immutable', 'Content-Security-Policy': "default-src 'none'; sandbox" });
          return res.end(icon.data);
        }
        return serveStatic(res, pathname, url.search);
      }

      return sendText(res, 405, 'Method Not Allowed');
    } catch (err) {
      const info = publicErrorInfo(err);
      if (info.status >= 500 && err?.code !== 'busy') logError(`${method} ${pathname} failed`, err);
      if (err?.retryAfterSec && !res.headersSent) res.setHeader('Retry-After', String(err.retryAfterSec));
      const extra = {};
      if (isExposable(err) && typeof err.code === 'string') extra.code = err.code;
      if (isExposable(err) && err.allowance) extra.allowance = err.allowance;
      if (isExposable(err) && err.code === 'key_cap') extra.replace = err.replace || null;
      // IBM Cloud is down (IAM, Projects, catalog, COS, App ID): everyone gets the plain message and the status link;
      // Admins also get the upstream status and IDs.
      // A known IBM Cloud limit is an answer, not an outage: its plain message wins (platformLimits.js).
      const outage = err?.friendly ? null : asOutage(err, 'Workplane');
      if (outage) {
        const who = await auth.authenticateRequest(req).catch(() => null);
        const admin = who?.role === 'admin' && !String(who?.scope || '').startsWith('mcp');
        return sendJson(res, 503, { error: outage.message, code: OUTAGE_CODE, outage: true, statusUrl: IBM_STATUS_URL, ...(admin ? { upstream: { ...outage.upstream } } : {}) });
      }
      // Upstream (IBM Cloud) failures: Admins see the upstream status and IBM transaction/request IDs; members a quiet message.
      if (err?.upstream || err?.friendly) {
        const who = await auth.authenticateRequest(req).catch(() => null);
        const payload = errorPayload(err, { admin: who?.role === 'admin' && !String(who?.scope || '').startsWith('mcp') });
        return sendJson(res, payload.status, { ...payload.body, ...extra });
      }
      return sendJson(res, info.status, { error: info.message, ...extra });
    }
  }

  const server = http.createServer(SERVER_OPTIONS, (req, res) => {
    handleRequest(req, res).catch((err) => {
      logError('Unhandled request error', err);
      if (!res.headersSent) sendJson(res, 500, { error: 'Internal server error' });
    });
  });
  // Let Code Engine's proxy, not the app, end idle keep-alive connections. With Node's 5-second default the app could
  // close a connection just as the proxy reused it for the next request (an MCP client's follow-up POST), which the
  // proxy reports as a 502/503.
  server.keepAliveTimeout = 620_000;
  server.headersTimeout = 625_000;
  // The whole request, body included: a little more than settleBody() waits (request.js).
  server.requestTimeout = BODY_TIMEOUT_MS + 10_000;
  // Closing waits for open requests: the app's own must not be one of them. Node ends the connections that are idle when
  // it's called; one that becomes idle later would stay for keepAliveTimeout, so look again until all are gone.
  const closeServer = server.close.bind(server);
  server.close = (done) => {
    stayAwake.stop();
    const idle = setInterval(() => server.closeIdleConnections(), 250);
    idle.unref();
    return closeServer((err) => {
      clearInterval(idle);
      done?.(err);
    });
  };
  // A deploy that was running when the last instance stopped: carry on, without waiting for someone to visit.
  server.on('listening', () => {
    deployPipeline.resumeDue?.().then(() => stayAwake.whileActive()).catch((err) => logError('One click deploy resume', err));
  });
  server.on('close', () => {
    repoSync.cancelBackgroundSync?.();
    catalogImporter.stop();
    clearInterval(notificationScanTimer);
    deployPipeline.stop?.();
  });

  /**
   * A new deploy's sign-in page has no logo, so App ID shows its own "Your logo here". Give it the Workplane mark
   * until an Admin chooses a logo in Customize. Only for a sign-in page nobody has styled yet (no logo and the default
   * header color); once an Admin saves Customize, the logo is theirs.
   */
  async function seedDefaultSignInLogo() {
    if (config.demoMode || passkeyMode || !appIdUiService.getManagementBase?.()) return;
    const cfg = await store.getConfig();
    const ui = cfg.loginUi || {};
    if (ui.logoDataUrl || (ui.headerColor && ui.headerColor.toLowerCase() !== '#0f62fe')) return;
    const png = await fs.readFile(new URL('../public/brand/workplane-logo.png', import.meta.url));
    const result = await syncLoginUiToConsole(cfg, { logoPng: `data:image/png;base64,${png.toString('base64')}` });
    if (result.loginUiSync && result.loginUiSync.synced === false) logError('Default sign-in logo', new Error(result.loginUiSync.message));
  }
  // Settings from the deployment's inputs, applied before the sign-in logo seed so a logo set there wins.
  const daConfigReady = applyDaConfig({ raw: config.daConfigRaw, config, store, catalogService }).catch((err) => {
    logError('Deployment config', err);
    return { applied: false, reason: 'error' };
  });
  // The fleet policy's defaults go after the deployment's settings, so the Platform Team's values win.
  // Import jobs resume after a restart (their state is on each team catalog entry), then run on a timer.
  if (!overrides.skipCatalogImporter) daConfigReady.then(() => catalogImporter.start()).catch((err) => logError('Team catalog import jobs', err));
  const fleetPolicyReady = daConfigReady
    .then(() => (store.fleetPolicy ? applyFleetPolicy({ policy: store.fleetPolicy, config, store }) : { applied: false, reason: 'none' }))
    .catch((err) => {
      logError('Fleet policy', err);
      return { applied: false, reason: 'error' };
    });
  const signInLogoReady = overrides.skipSignInLogoSeed ? Promise.resolve() : daConfigReady.then(() => seedDefaultSignInLogo()).catch((err) => logError('Default sign-in logo', err));

  // The deploy-time watsonx Orchestrate key (auto_register_orchestrate): hash stored as a normal revocable MCP key.
  const deployKeyReady = config.orchestrateMcpKey
    ? Promise.resolve()
        .then(() => auth.ensureDeployMcpKey?.(config.orchestrateMcpKey))
        .then((r) => r?.changed && console.log(JSON.stringify({ level: 'info', msg: 'watsonx Orchestrate deploy key stored (hash only)' })))
        .catch((err) => logError('watsonx Orchestrate deploy key', err))
    : Promise.resolve();

  return { server, config, store, auth, mcp, repoSync, catalogImporter, signInLogoReady, daConfigReady, fleetPolicyReady, deployKeyReady };
}
