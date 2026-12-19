import { APP_ICONS, ASSISTANT_ICONS, BRAND_ICONS as BASE_BRAND_ICONS, CARBON_UI_ICONS, createAppIconElement, DEFAULT_CUSTOM_ICON, setIconPack, UI_ICONS } from './icons.js';
import { DEFAULT_ICON_PACK, normalizeIconPack } from './iconPacks.js';
import { createIconPackPicker } from './iconPackPicker.js';
import { createIconPicker } from './iconPicker.js';
import { COMMON_CONSOLE_PAGES, consoleShortcutFromUrl } from './consoleLinks.js';
import { AGENT_ACTION_LABELS, agentActionsSettings, agentBadge, initAgentUi, keyAccessField, openAgentRequestsDrawer } from './agentActions.js';
import { designTokensCss, hexContrast, isDarkSurface, readableInk } from './brandTokens.js';
import { previewKey, previewTarget, templatePreview } from './templatePreview.js';
import { DEFAULT_ASK_SUBTITLE, DEFAULT_FONTS, DEFAULT_THEME, FONT_ROLES, FONTS, fontCss, fontsForRole, normalizeFonts, TEXT_PAIRS, THEME_IDS, THEMES, themeShared, themeTokens } from './themes.js';
import * as ui from './components.js';
import { band as uiBand } from './components.js';
import { agentClientById, agentClientFor } from './agentClients.js';
import { AUTO_KEY_TTL_DAYS, autoKeyRequest, clientAction, clientConnection, CONNECT_CLIENTS, connectionBaseline, connectSteps, findNewConnection, POLL_INTERVAL_MS, shouldKeepPolling } from './connectAgent.js';
import { emptyCopy } from './emptyStates.js';
import { architecturePreview, initArchitectureUi, noteReturn, openArchitecture } from './architecture.js';
import { deployActive, deployCopy, deploySteps, DRAFT_NEXT_STEP, firstVisitNote, noticesFor, tilePill, usefulOutputs } from './projectTile.js';
import { pulseOnlyNotices } from './projectNotices.js';
import { deployTiming, estimateText, mergeProjects, pulseWork, settleProject, validatedText, workState } from './deployProgress.js';
import { canChangeOwner, isEmail, OWNER_EMAIL_KEY, ownerEmailInput } from './ownerEmail.js';
import { ACTIVITY_TYPE_IDS, ACTIVITY_TYPES } from './activityTypes.js';
import { createChoiceQueue } from './choiceQueue.js';
import { cardMenuItems, chatCards, fetchCard, initCards, loadCardList, loadHomeCards, renderHomeCards } from './cards.js';
import { chatDraft, initCardsPanel, openCardsPanel } from './cardsPanel.js';
import { ACCESS_GUIDE, docsUrl } from './docsLinks.js';
import { activityHeadline, activityMeta, mergeActivity, readsHeadline } from './activityText.js';
import { STARTER_NOTES } from './starterNotes.js';
import { ATTACHMENT_EXTENSIONS, attachmentProblem, formatBytes, isLargePaste, MAX_ATTACHMENTS, PASTED_NAME, utf8Bytes } from './attachments.js';
import { actionRow, el, disclosure, notice as noticeBox, scrollFade, skeletonLines } from './components.js';
import { renderNotificationsTab } from './notificationsPanel.js';
import { memberCapabilities } from './memberCapabilities.js';
import { formerAdminNotice, inviterPanel, passkeySection, signInControls, signInNotice, signInAccessPanel } from './passkeyPanel.js';

/* Logo choices: the five brand marks plus generic Carbon glyphs the app already ships (keys c-<name>).
   Their exported <style> blocks reuse class names (.cls-1…) with different meanings, and on one page they override
   each other, so drop the styles and the invisible spacer rectangles they styled; the glyphs fill with currentColor. */
const cleanGlyph = (svg) => String(svg)
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/<\?xml[^>]*>/g, '')
  .replace(/<style[\s\S]*?<\/style>/g, '')
  .replace(/<rect[^>]*(?:Transparent|transparent)[^>]*\/>/g, '')
  .replace(/\sclass="[^"]*"/g, '');
// Generic Carbon glyphs only: none of the ones that stand for an IBM product (watsonx, OpenShift, Code Engine…).
const GENERIC_LOGO_GLYPHS = {
  infrastructure: APP_ICONS.infrastructure,
  observability: APP_ICONS.observability,
  security: APP_ICONS.security,
  storage: APP_ICONS.storage,
  partner: APP_ICONS.partner,
  automation: APP_ICONS.automation,
  finance: APP_ICONS.finance,
  sustainability: APP_ICONS.sustainability,
  events: APP_ICONS.events,
  internet: APP_ICONS.internet,
  bot: ASSISTANT_ICONS.bot,
  brain: ASSISTANT_ICONS.brain,
  orbit: ASSISTANT_ICONS.orbit,
  connect: CARBON_UI_ICONS.connect,
  settings: CARBON_UI_ICONS.settings
};
const BRAND_ICONS = Object.fromEntries([
  ...Object.entries(BASE_BRAND_ICONS),
  ...Object.entries(GENERIC_LOGO_GLYPHS).filter(([, svg]) => svg).map(([k, svg]) => [`c-${k}`, svg])
].map(([k, svg]) => [k, k === 'team' ? svg : cleanGlyph(svg)]));

// If the page can't load the team's look, never leave the server-rendered logo slot hidden.
setTimeout(() => document.documentElement.classList.remove('tc-brand-pending'), 6000);

const state = {
  me: null,
  config: null,
  notes: null,
  status: null,
  projects: [],
  projectsError: '',
  catalog: null,
  publicCatalogDAs: [],
  team: null,
  teamError: '',
  aiUsage: null,
  statusShowAll: false,
  skills: [],
  demoScenario: 'alerts',
  userOptionalApps: [],
  userAppOrder: [],
  userProjectOrder: [],
  notesEditing: false,
  activeDrawer: null,
  chatHistory: [],
  repo: null,
  repoInsights: null
};

const $ = (id) => document.getElementById(id);

/** Use-case tags for apps and catalog entries, in chip order (matches APP_CATEGORIES on the server). */
const APP_CATEGORY_LABELS = {
  developer: 'Developer',
  'ai-data': 'AI & data',
  'infra-ops': 'Infrastructure & ops',
  security: 'Security & compliance',
  finops: 'FinOps & billing',
  admin: 'Admin & account',
  partner: 'Partner & seller'
};

/** Use-case filter chips over `items`: "All" first, then only the categories at least one item has (ui.filterChips). */
function createFilterChips({ items = [], value = 'all', onChange, label = 'Filter by use case', leading = [], trailing = [] }) {
  const present = new Set(items.flatMap((i) => (Array.isArray(i.categories) ? i.categories : [])));
  const options = [...leading, ['all', 'All'], ...trailing, ...Object.entries(APP_CATEGORY_LABELS).filter(([id]) => present.has(id))];
  return ui.filterChips({ options, value, onChange, label });
}

/** True when an item matches a chip value ('all' matches everything). */
function matchesCategory(item, value) {
  return value === 'all' || (Array.isArray(item.categories) && item.categories.includes(value));
}

/** Static Carbon glyph span (for button/menu icons from icons.js). */
function iconSpan(svgMarkup, className = 'tc-btn-icon') {
  const s = el('span', { class: className, 'aria-hidden': 'true' });
  s.innerHTML = svgMarkup;
  return s;
}

/** An agent product (clientInfo.name, OAuth client_name or key label) as Carbon icon + name; never a vendor mark. */
function agentClientIconSvg(client) {
  return UI_ICONS[client?.icon] || ASSISTANT_ICONS[client?.icon] || APP_ICONS[client?.icon] || UI_ICONS.connect;
}
function agentClientTag(client, { title = '', name = client.name, className = '' } = {}) {
  return ui.agentClientTag({ name, icon: iconSpan(agentClientIconSvg(client), 'tc-agent-client-icon'), tone: client.tone, title, className });
}

/** "Expires in 5 days" for a key or sign-in, with a warning tone inside `warnDays`. */
function expiryInfo(expiresAt, { oauth = false, warnDays = 7 } = {}) {
  const ms = expiresAt ? Date.parse(expiresAt) - Date.now() : NaN;
  if (!Number.isFinite(ms)) return null;
  const days = Math.max(0, Math.ceil(ms / 86400000));
  const verb = oauth ? 'Sign-in ends' : 'Expires';
  return { text: days <= 1 ? `${verb} within a day` : `${verb} in ${days} days`, warn: days <= warnDays };
}

/** Determine whether an output value should render as a safe external HTTPS link. */
function outputExternalUrl(value, key = '') {
  const raw = String(value || '').trim();
  if (!raw || /\s/.test(raw)) return null;
  if (/^https:\/\//i.test(raw)) {
    try {
      const u = new URL(raw);
      return u.protocol === 'https:' && u.hostname.includes('.') ? u.toString() : null;
    } catch {
      return null;
    }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return null;
  if (/^\d{1,3}(?:\.\d{1,3}){3}(?:[/:]|$)/.test(raw)) return null;
  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+(?::\d{2,5})?(?:\/[^\s]*)?$/i.test(raw)) {
    return null;
  }
  try {
    const u = new URL(`https://${raw}`);
    const host = u.hostname.toLowerCase();
    if (host.endsWith('.internal') || host.endsWith('.local') || host.endsWith('.localhost')) return null;
    const tld = host.split('.').pop() || '';
    if (!/^[a-z]{2,}$/.test(tld)) return null;
    const urlLikeKey = /(?:url|endpoint|host|domain|site|link|app|console|route|ingress|dashboard|hub)/i.test(String(key || ''));
    const commonTld = /\.(?:app|com|io|dev|net|org|cloud|ai|co|gov|edu)$/i.test(host);
    if (!urlLikeKey && !commonTld) return null;
    return u.toString();
  } catch {
    return null;
  }
}

/** Render a project output value, linking external URLs in quiet grey (underlined on hover). */
function renderOutputValue(out, className) {
  const href = outputExternalUrl(out?.value, out?.key);
  if (href) {
    const link = createExternalLink(href, out.value, { className: `${className} tc-output-link`, title: `Open ${href}` });
    link.setAttribute('draggable', 'false');
    return link;
  }
  return el('span', { class: className, text: out?.value || '' });
}

/** Consistent deep-link button into Customize (Admin settings), opening directly to the relevant tab. */
function createSettingsLink({ label = 'Customize', tab = 'look', onBeforeOpen = null } = {}) {
  return el('button', {
    type: 'button',
    class: 'tc-btn-subtle tc-btn-xs tc-settings-link',
    onClick: () => {
      if (onBeforeOpen) onBeforeOpen();
      openSettingsDrawer(tab);
    }
  }, [iconSpan(UI_ICONS.settings), el('span', { text: label })]);
}

/** A raw variation id as a label: "quickstart" → "Quickstart", "sso-cbr" → "Sso cbr" unless the catalog gave one. */
function variationLabel(id) {
  const s = String(id || '').replace(/[-_]+/g, ' ').trim();
  return s ? s[0].toUpperCase() + s.slice(1) : '';
}

/** A flavor label without pricing ("Quickstart ($0)" → "Quickstart"): catalog display names never carry prices. */
function cleanFlavorLabel(label) {
  return String(label || '').replace(/\s*\((?:\$[\d.,]+|free|paid|no cost)\)\s*/gi, ' ').replace(/\s+/g, ' ').trim();
}

function safeExternalUrl(raw) {
  try {
    const u = new URL(String(raw || '').trim());
    if (u.protocol === 'https:') return u.toString();
  } catch {
    // ignore
  }
  return 'https://cloud.ibm.com';
}

/**
 * Shared <ExternalLink> helper enforcing target="_blank" and rel="noopener noreferrer"
 * across Apps, Shortcuts, Console deep-links, team notes links, status pulse, and ChatDrawer.
 */
function createExternalLink(url, content, { className = '', title = '' } = {}) {
  const a = document.createElement('a');
  a.href = safeExternalUrl(url);
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  if (className) a.className = className;
  if (title) a.title = title;
  if (typeof content === 'string') a.textContent = content;
  else if (content) a.appendChild(content);
  // Screen readers hear that it opens a new tab (no surprise context change, WCAG 3.2.5).
  a.appendChild(el('span', { class: 'tc-sr-only', text: ' (opens in a new tab)' }));
  return a;
}

/** "How access works": the guide to who can do what during a deploy, from this release's docs. */
function accessGuideLink() {
  return createExternalLink(docsUrl(ACCESS_GUIDE, state.version), 'How access works', { title: 'Who does what when a project is deployed and removed, what each can reach, and how to narrow it' });
}

/* Profile → Accessibility → Keep notifications until dismissed (WCAG 2.2.1), remembered on this device. */
const KEEP_TOASTS_KEY = 'tc-keep-notifications';
function keepToasts() {
  try { return localStorage.getItem(KEEP_TOASTS_KEY) === '1'; } catch { return false; }
}

/** A short message at the bottom of the page; `action` adds one button (for example Retry). See ui.toast. */
function showToast(msg, { action = null, error = false, details = [] } = {}) {
  ui.toast($('tc-toast'), msg, { action, error, details, persistent: keepToasts() });
}

/**
 * A failure (a save, deploy or import that didn't work, IBM Cloud or the network unreachable): role="alert". Takes the
 * caught error (its transaction ID goes behind "Details") or just the words.
 */
function showError(err, { action = null, details = err?.details || [] } = {}) {
  const msg = typeof err === 'string' ? err : isNetworkError(err) ? NETWORK_ERROR_TEXT : err?.message;
  if (err?.signIn) action = { label: 'Sign in', onClick: signInAgain };
  showToast(msg || 'That didn’t work. Try again in a minute.', { action, details, error: true });
}

async function copyText(text, label = 'Copied to clipboard', triggerEl = null) {
  try {
    // The shared copy (ui.copyToClipboard) also announces "Copied" to screen readers.
    if (!(await ui.copyToClipboard(text))) throw new Error('copy failed');
    if (triggerEl && typeof triggerEl.classList !== 'undefined') {
      if (triggerEl._copyTimer) clearTimeout(triggerEl._copyTimer);
      if (!triggerEl.dataset.origHtml) triggerEl.dataset.origHtml = triggerEl.innerHTML;
      const isMini = triggerEl.classList.contains('tc-mini-btn') || triggerEl.classList.contains('tc-icon-btn');
      triggerEl.classList.add('is-copied');
      triggerEl.innerHTML = isMini ? UI_ICONS.check : `${UI_ICONS.check}<span>Copied</span>`;
      triggerEl._copyTimer = setTimeout(() => {
        if (triggerEl.dataset.origHtml !== undefined) triggerEl.innerHTML = triggerEl.dataset.origHtml;
        triggerEl.classList.remove('is-copied');
        delete triggerEl._copyTimer;
      }, 1400);
      return;
    }
    showToast(label);
  } catch {
    showError('Copy failed — select text manually');
  }
}

/** What sits behind "Details" on a failure: the transaction ID, and for Admins what IBM Cloud answered. */
function detailLines(data) {
  const u = data?.upstream || {};
  const txn = u.transactionId || data?.transactionId;
  return [
    txn ? `Transaction ID ${txn}` : '',
    u.requestId ? `Request ID ${u.requestId}` : '',
    u.status ? `${u.service || 'IBM Cloud'} answered ${u.status}` : '',
    u.said ? `IBM Cloud said: ${u.said}` : ''
  ].filter(Boolean);
}

const IBM_STATUS_URL = 'https://cloud.ibm.com/status';

async function api(url, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (opts.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
  const res = await fetch(url, { ...opts, headers });
  const data = await res.json().catch(() => ({}));
  // IAM is down and the server is using this person's last verified role: say so in the IBM Cloud notice.
  const iamGrace = res.headers?.get?.('X-Workplane-Iam-Grace');
  if (iamGrace) {
    let text = iamGrace;
    try {
      text = decodeURIComponent(iamGrace);
    } catch {
      /* keep raw */
    }
    if (state.liveOutage?.text !== text) {
      state.liveOutage = { text, at: Date.now() };
      renderBroadcast();
    } else state.liveOutage.at = Date.now();
  }
  if (!res.ok) {
    // One plain sentence; the transaction ID (and an Admin's upstream status) stay behind "Details".
    const err = new Error(data?.error || 'Workplane didn’t answer as expected. Try again in a minute.');
    err.details = detailLines(data);
    err.status = res.status;
    err.upstream = data?.upstream || null;
    err.code = data?.code || '';
    err.data = data;
    if (res.status === 401 && data?.loginUrl) {
      err.message = SIGN_IN_AGAIN_TEXT;
      err.signIn = true;
      err.actions = () => [el('button', { type: 'button', class: 'tc-pill-cta tc-btn-xs', text: 'Sign in', onClick: signInAgain })];
    }
    // IBM Cloud lets an Admin create the project Workplane can't: one click to where that's done.
    if (data?.limit === 'project_create_access' && isAdmin()) err.actions = () => [createExternalLink('https://cloud.ibm.com/projects', 'Open IBM Cloud Projects ↗', { className: 'tc-btn-subtle tc-btn-xs' })];
    // IBM Cloud itself is down: the plain message, plus the shared IBM Cloud notice with the status link.
    if (data?.outage) {
      err.outage = true;
      state.liveOutage = { text: data.error, at: Date.now() };
      renderBroadcast();
    }
    throw err;
  }
  return data;
}

/* Signed out while the page was open: signing in happens in a second tab, so this page (an open panel, a confirm, a
   half-filled form) stays exactly as it is. */
const SIGN_IN_AGAIN_TEXT = 'You’ve been signed out. Sign in, then carry on here: nothing on this page is lost.';
let signInPending = false;
function signInAgain() {
  signInPending = true;
  const href = `/auth/login?return=${encodeURIComponent('/auth/signed-in')}`;
  if (!window.open(href, 'workplane-sign-in')) window.location.href = '/auth/login';
}
/** Back on this page: signed in again? Then the notes about it go. As someone else, the page starts over. */
async function checkSignedIn() {
  if (!signInPending || document.hidden) return;
  const me = await api('/api/me').catch(() => null);
  if (!me || !signInPending) return;
  signInPending = false;
  if (me.user?.email !== state.me?.user?.email || me.user?.role !== state.me?.user?.role) {
    window.location.reload();
    return;
  }
  for (const [key, err] of [...deployErrors]) {
    if (!err?.signIn) continue;
    deployErrors.delete(key);
    refreshDeployNote(key);
  }
  showToast('You’re signed in again. Carry on where you were.');
}
window.addEventListener('focus', checkSignedIn);
document.addEventListener('visibilitychange', checkSignedIn);

/* Optimistic saves: the page changes at once, the request runs behind it, and a failure puts it back. */
const inFlight = new Set();
let savingCount = 0;
let saveStateTimer = null;

/** True while a save with this key is on its way (renders use it to keep that one control disabled). */
function isInFlight(key) {
  return Boolean(key) && inFlight.has(key);
}

/** The small "Saving…" / "Saved" note in the corner. No spinner, no overlay. */
function setSaveState(mode, text) {
  const node = $('tc-save-state');
  if (!node) return;
  clearTimeout(saveStateTimer);
  node.dataset.state = mode;
  node.textContent = text;
  node.hidden = !text;
  if (mode !== 'saving') {
    saveStateTimer = setTimeout(() => {
      if (!savingCount) node.hidden = true;
    }, 2400);
  }
}

function setControlBusy(control, busy) {
  const node = typeof control === 'function' ? control() : control;
  if (!node || !('disabled' in node)) return;
  if (busy) {
    node.dataset.wasDisabled = node.disabled ? '1' : '';
    node.disabled = true;
    node.setAttribute('aria-busy', 'true');
  } else {
    node.disabled = node.dataset.wasDisabled === '1';
    node.removeAttribute('aria-busy');
  }
}

/**
 * Run one optimistic save:
 * - `apply()` changes local state and re-renders at once; it may return an undo function;
 * - `request()` sends the change (an `api()` call);
 * - `reconcile(data)` takes the server's answer on success;
 * - on failure the undo (or `rollback()`) runs and a toast shows the server's message with Retry.
 * Only `control` (and any control whose render checks `isInFlight(key)`) is disabled meanwhile.
 * Resolves to `{ ok, data }` or `{ ok: false, error }`; it never throws.
 */
/** Saves still on their way to the server. A reload (view switch, refresh) waits for them, so it never reads the old state. */
const pendingSaves = new Set();
async function settleSaves() {
  while (pendingSaves.size) await Promise.allSettled([...pendingSaves]);
}

async function optimistic({ key = '', apply, request, reconcile, rollback, control = null, saved = 'Saved', onFailure = null, failToast = '' }) {
  if (key && inFlight.has(key)) return { ok: false, busy: true };
  const run = () => optimistic({ key, apply, request, reconcile, rollback, control, saved, onFailure, failToast });
  let undo = null;
  try {
    undo = apply ? apply() : null;
  } catch (err) {
    showError(err);
    return { ok: false, error: err };
  }
  if (key) inFlight.add(key);
  savingCount += 1;
  setControlBusy(control, true);
  setSaveState('saving', 'Saving…');
  let settle = null;
  const pending = new Promise((resolve) => { settle = resolve; });
  pendingSaves.add(pending);
  try {
    const data = await request();
    if (key) inFlight.delete(key);
    // A save from the dirty panel means its edits are kept.
    if (dirty.root && control && dirty.root.contains(control)) clearDirty();
    else if (dirty.root && dirty.root.contains(document.activeElement)) clearDirty();
    // The same for a panel kept under a viewer.
    if (keptPanel?.dirty.root && control && keptPanel.dirty.root.contains(control)) keptPanel.dirty = { section: '', root: null };
    if (reconcile) await reconcile(data);
    if (data?.pendingReview) {
      await afterRepoEdit(data);
      setSaveState('synced', `Pending review: PR #${data.pendingReview.number}`);
    } else if (data?.repoSyncing) {
      setSaveState('saved', 'Saved · syncing to repo');
    } else {
      setSaveState('saved', typeof saved === 'function' ? saved(data) : saved);
    }
    return { ok: true, data };
  } catch (err) {
    if (key) inFlight.delete(key);
    try {
      if (typeof undo === 'function') undo();
      else if (rollback) rollback();
    } catch {
      // the toast below still tells the person what happened
    }
    if (onFailure) onFailure(err);
    setSaveState('error', 'Not saved');
    // `failToast`: the reason already shows next to the control (onFailure), so the toast stays short and covers nothing.
    if (failToast) showError(failToast);
    else showError(err, { action: { label: 'Retry', onClick: run } });
    return { ok: false, error: err };
  } finally {
    pendingSaves.delete(pending);
    settle();
    if (key) inFlight.delete(key);
    savingCount = Math.max(0, savingCount - 1);
    setControlBusy(control, false);
  }
}

/** "Saved", or "Saved · syncing to repo" for everyday edits when a writable repo is linked. */
function savedWithRepoSync() {
  return repoManaged() && !repoReadOnly() ? 'Saved · syncing to repo' : 'Saved';
}

/** The view switcher's icon (shield for Admin view, person for User view), copied from the header button. */
function roleIcon(kind) {
  const src = document.querySelector(kind === 'admin' ? '#tc-role-chip .tc-role-icon-admin' : '#tc-role-chip .tc-role-icon-user');
  const node = src ? src.cloneNode(true) : document.createElement('span');
  node.classList?.remove('tc-role-icon-user', 'tc-role-icon-admin');
  return node;
}

/** The signed-in person's real role, before any "User view" choice. */
function isRealAdmin() {
  return state.me?.user?.role === 'admin';
}

const VIEW_KEY = 'tc-view-as';
function viewAs() {
  try { return localStorage.getItem(VIEW_KEY) === 'regular' ? 'regular' : 'admin'; } catch { return 'admin'; }
}

/** Admin controls show only for admins in Admin view; User view shows what the team sees. */
function isAdmin() {
  return isRealAdmin() && viewAs() !== 'regular';
}

/* Configuration as code (GitHub): badges and helpers */
function repoManaged() {
  return Boolean(state.repo?.connected && !state.repo.emptyFolder);
}

function repoReadOnly() {
  return repoManaged() && state.repo.effectiveMode === 'read-only';
}

function pendingPrFor(section) {
  return (state.repo?.pendingPrs || []).find((p) => (p.sections || []).includes(section)) || null;
}

/** "Pending review: PR #N" when a PR touches the section, else "Managed in repo" (nothing when no repo). */
function repoBadge(section) {
  if (!repoManaged()) return null;
  const pr = pendingPrFor(section);
  if (pr) {
    return createExternalLink(pr.url, `Pending review: PR #${pr.number}`, { className: 'tc-state-pill tone-yellow tc-repo-badge', title: pr.title });
  }
  return createExternalLink(state.repo.folderUrl, 'Managed in repo', {
    className: 'tc-state-pill tone-neutral tc-repo-badge',
    title: `${state.repo.repo} · ${state.repo.path}/ on ${state.repo.branch}`
  });
}

/** True when the Platform Team's fleet_policy locks this console setting (e.g. 'aiEnabled', 'statusPulse.ciAlerts'). */
function policyLocked(field) {
  return Boolean(state.config?.fleetPolicy?.lockedFields?.includes(field));
}

/** "Locked by Platform Team" tag beside a locked control, or nothing. */
function policyLockBadge(...fields) {
  return ui.lockBadge(fields.some(policyLocked));
}

/** Disable a control (or every control inside it) that fleet_policy locks, with the "Locked by Platform Team" tag before it. */
function lockControls(node, ...fields) {
  if (!fields.some(policyLocked)) return;
  const controls = node.matches?.('input, select, textarea, button') ? [node] : [...node.querySelectorAll('input, select, textarea, button')];
  for (const c of controls) c.disabled = true;
  node.before(policyLockBadge(...fields));
}

/**
 * A config patch without the settings fleet_policy locks, so Save and Reset change what they may and leave locked
 * values alone (fonts keep their locked roles).
 */
function withoutLocked(patch) {
  const out = {};
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'fonts') out.fonts = Object.fromEntries(Object.entries(v).map(([r, id]) => [r, policyLocked(`fonts.${r}`) ? state.config?.fonts?.[r] : id]));
    else if (k === 'tokens' && policyLocked('theme')) continue;
    else if (!policyLocked(k)) out[k] = v;
  }
  return out;
}

/** An empty widget: copy from emptyStates.js for this viewer's role, plus its one action when `onAction` is given. */
function emptyView(key, ctx = {}, onAction = null, { compact = true } = {}) {
  const copy = emptyCopy(key, { admin: isAdmin(), ...ctx });
  return ui.emptyState({
    title: copy.title || '',
    text: copy.text,
    compact,
    action: copy.actionLabel && onAction ? { label: copy.actionLabel, onClick: onAction } : null
  });
}

function repoReadOnlyNotice() {
  if (!repoReadOnly()) return null;
  return ui.notice({
    title: 'Managed in repo',
    text: state.repo.tokenConfigured
      ? `This Workplane is in read-only sync mode. Change ${state.repo.path}/ in ${state.repo.repo} on GitHub; Workplane applies it after the push.`
      : `No GitHub token is configured, so Workplane can only read ${state.repo.repo}. Change ${state.repo.path}/ on GitHub.`,
    children: [createExternalLink(state.repo.folderUrl, `Open ${state.repo.path}/ on GitHub ↗`, { className: 'tc-btn-subtle tc-btn-xs' })]
  });
}

async function refreshRepo() {
  try {
    state.repo = await api('/api/repo');
  } catch {
    state.repo = null;
  }
}

/** After a save: in pull-request mode the change waits for review, so say so instead of "Saved". */
async function afterRepoEdit(data, savedMsg) {
  if (data?.pendingReview) {
    await refreshRepo();
    renderAll();
    showToast(`Opened PR #${data.pendingReview.number} for review. It applies after merge.`);
    return true;
  }
  if (savedMsg) showToast(savedMsg);
  return false;
}

function formatRelativeTime(iso) {
  const ts = Date.parse(iso || '');
  if (!Number.isFinite(ts)) return 'just now';
  const diffMin = Math.max(0, Math.round((Date.now() - ts) / 60000));
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const hrs = Math.round(diffMin / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return new Date(ts).toLocaleDateString();
}

function applyDesignTokens(cfg) {
  const tokens = cfg?.tokens;
  if (!tokens) return;
  document.documentElement.dataset.themeMode = isDarkSurface(tokens) ? 'dark' : 'light';
  $('tc-dynamic-tokens').textContent = designTokensCss(tokens);
  const fontStyle = $('tc-dynamic-fonts');
  if (fontStyle && cfg.fonts) fontStyle.textContent = fontCss(cfg.fonts);
  setIconPack(cfg.iconPack);
}

function updateFavicon(cfg) {
  const link = $('tc-favicon');
  if (!link) return;
  if (cfg?.brandIcon === 'custom' && cfg?.customBrandIconUrl) {
    link.type = '';
    link.href = cfg.customBrandIconUrl;
    return;
  }
  const key = BRAND_ICONS[cfg?.brandIcon] ? cfg.brandIcon : 'team';
  const accent = cfg?.tokens?.light?.['--tc-accent-blue'] || '#0f62fe';
  const faviconSvg = brandFaviconSvg(BRAND_ICONS[key], accent, key === 'team');
  link.type = 'image/svg+xml';
  link.href = `data:image/svg+xml,${encodeURIComponent(faviconSvg)}`;
}

/**
 * A favicon from a logo glyph: a rounded accent square with the glyph in white. Parsed as SVG (not string-sliced),
 * so exported glyphs with comments, XML headers or leading whitespace still come out as valid markup. A mark that
 * brings its own background (the default team mark) is used as it is.
 */
function brandFaviconSvg(rawSvg, accent, ownBackground = false) {
  const NS = 'http://www.w3.org/2000/svg';
  const doc = new DOMParser().parseFromString(String(rawSvg).replace(/<!--[\s\S]*?-->/g, '').trim(), 'image/svg+xml');
  const glyph = doc.documentElement;
  if (!glyph || glyph.nodeName !== 'svg' || doc.querySelector('parsererror')) {
    return `<svg xmlns="${NS}" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="${accent}"/></svg>`;
  }
  glyph.querySelectorAll('style, title').forEach((n) => n.remove());
  glyph.querySelectorAll('[id*="Transparent" i], [data-name*="Transparent" i]').forEach((n) => n.remove());
  glyph.querySelectorAll('[class]').forEach((n) => n.removeAttribute('class'));
  const viewBox = glyph.getAttribute('viewBox') || '0 0 32 32';
  const inner = [...glyph.childNodes].map((n) => new XMLSerializer().serializeToString(n)).join('');
  if (ownBackground) return `<svg xmlns="${NS}" viewBox="${viewBox}">${inner}</svg>`;
  return `<svg xmlns="${NS}" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="${accent}"/>` +
    `<svg x="6" y="6" width="20" height="20" viewBox="${viewBox}" fill="#ffffff" color="#ffffff">${inner}</svg></svg>`;
}

// Governed agent actions (public/agentActions.js) use app.js helpers; all are hoisted function declarations.
initAgentUi({ el, ui, agentClientFor, agentClientTag, emptyView, api, showToast, openDrawer, formatRelativeTime, isAdmin, saveConfigPatch, policyLocked, policyLockBadge, repoReadOnly, openConnectAiDrawer });
// Live architecture viewer (public/architecture.js): opened from a project tile's ⋯ menu, its details panel, Status pulse or #architecture=<id>.
initArchitectureUi({ el, ui, api, showToast, openDrawer, isAdmin, createExternalLink, skeletonLines, diagramIcon: () => UI_ICONS.diagram, drawerEl: () => drawerController().element, getProject: (id) => (state.projects || []).find((p) => p.id === id) });


/** Admins: what changed Workplane's setup and who did it (deployment inputs, repo applies, exports, rollbacks). */
/* ---------- broadcast banners ---------- */

const BROADCAST_SEVERITIES = [
  { id: 'info', label: 'Info', hint: 'Each person can dismiss it.' },
  { id: 'warning', label: 'Warning', hint: 'People can shrink it to a slim strip.' },
  { id: 'red_alert', label: 'Red Alert', hint: 'Stays until it expires or is cleared.' }
];
const BROADCAST_EXPIRY = [
  { id: '1h', label: '1 hour' },
  { id: '4h', label: '4 hours' },
  { id: 'eod', label: 'End of day' },
  { id: '24h', label: '24 hours' },
  { id: 'custom', label: 'Custom…' },
  { id: 'none', label: 'Until cleared' }
];
let broadcastTimer = null;

async function loadBroadcast() {
  state.broadcastInfo = await api('/api/broadcast').catch(() => state.broadcastInfo || null);
  renderBroadcast();
  // Every minute: the broadcast, and the Catch me up count (a resting pill wakes once something changes).
  if (!broadcastTimer) broadcastTimer = setInterval(() => { if (!document.hidden) { loadBroadcast(); if (state.seen) loadSeen(); refreshSharedState(); } }, 60_000);
}

function formatWhen(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function broadcastCollapsedKey(b) {
  return `tc-broadcast-collapsed:${b.version}`;
}

/**
 * IBM Cloud trouble, separate from team broadcasts: an active incident in the IBM Cloud status feed, or an IBM Cloud
 * outage a request just hit. It can't be dismissed while it lasts, only shrunk to a slim strip.
 */
function ibmNoticeBanner() {
  const live = state.liveOutage && Date.now() - state.liveOutage.at < 5 * 60 * 1000 ? state.liveOutage : null;
  const incident = state.broadcastInfo?.ibmIncident || null;
  const text = incident?.text || live?.text;
  if (!text) return null;
  const key = `tc-ibm-notice-collapsed:${incident ? incident.title || incident.label : 'live'}`;
  const collapsed = localStorage.getItem(key) === '1';
  return el('section', { class: `tc-broadcast is-warning tc-ibm-notice${collapsed ? ' is-collapsed' : ''}`, role: 'status', 'aria-label': 'IBM Cloud notice' }, [
    el('span', { class: 'tc-broadcast-tag', text: 'IBM Cloud' }),
    el('div', { class: 'tc-broadcast-body' }, [
      el('p', { class: 'tc-broadcast-text', text }),
      collapsed || !incident?.title ? null : el('span', { class: 'tc-broadcast-meta', text: incident.title })
    ]),
    el('div', { class: 'tc-broadcast-actions' }, [
      collapsed ? null : createExternalLink(incident?.url || IBM_STATUS_URL, 'IBM Cloud status ↗', { className: 'tc-broadcast-link' }),
      ui.toggleButton({
        labels: ['Show', 'Shrink'],
        expanded: !collapsed,
        className: 'tc-broadcast-btn',
        onToggle: (open) => {
          if (open) localStorage.removeItem(key);
          else localStorage.setItem(key, '1');
          renderBroadcast();
        }
      })
    ])
  ]);
}

/** With passkeys: an Admin reset this person's sign-in, or a passkey was added through an Admin's invite link. */
async function loadSignInNotices() {
  if (!byPasskey()) return;
  const { notices = [], former = [] } = (await api('/api/me/sign-in-notices').catch(() => null)) || {};
  state.signInNotices = notices;
  state.formerAdmins = former;
  renderBroadcast();
}
let formerToCheck = ''; // from that banner: Manage team asks about the people they let in as soon as its list is there
function signInBanner() {
  const notices = state.signInNotices || [];
  return signInNotice({
    notices,
    review: () => openProfileDrawer({ open: 'passkeys' }),
    seen: () => {
      state.signInNotices = [];
      renderBroadcast();
      api('/api/me/sign-in-notices/seen', { method: 'POST', body: JSON.stringify({ ids: notices.map((n) => n.id) }) }).catch((err) => {
        state.signInNotices = notices;
        renderBroadcast();
        showError(`Couldn’t save that you’ve seen it: ${err.message}`);
      });
    }
  });
}

/** The banner at the very top of Home: Info can be dismissed, Warning collapses to a strip, Red Alert stays. */
function renderBroadcast() {
  const host = $('tc-broadcast');
  if (!host) return;
  host.textContent = '';
  const mine = signInBanner();
  if (mine) host.appendChild(mine);
  const former = isAdmin() ? formerAdminNotice({ former: state.formerAdmins, check: (email) => { formerToCheck = email; openTeamDrawer(); } }) : null;
  if (former) host.appendChild(former);
  const ibm = ibmNoticeBanner();
  if (ibm) host.appendChild(ibm);
  const info = state.broadcastInfo;
  const b = info?.broadcast;
  const nudge = isAdmin() && b?.stale;
  if (!b || (b.dismissed && !nudge)) {
    host.hidden = !host.childElementCount;
    return;
  }
  const collapsed = b.severity === 'warning' && localStorage.getItem(broadcastCollapsedKey(b)) === '1';
  const banner = el('section', {
    class: `tc-broadcast is-${b.severity.replace('_', '-')}${collapsed ? ' is-collapsed' : ''}`,
    role: b.severity === 'red_alert' ? 'alert' : 'status',
    'aria-label': `${b.label} broadcast`
  });
  const meta = `${b.poster ? `${b.poster} · ` : ''}${formatWhen(b.updatedAt)}${b.expiresAt ? ` · until ${formatWhen(b.expiresAt)}` : ''}`;
  const actions = el('div', { class: 'tc-broadcast-actions' }, [
    b.runbookUrl && !collapsed ? createExternalLink(b.runbookUrl, 'Runbook ↗', { className: 'tc-broadcast-link' }) : null,
    isAdmin() && !collapsed && !b.sample ? el('button', { type: 'button', class: 'tc-broadcast-btn', text: 'Edit', onClick: () => openBroadcastDrawer() }) : null,
    b.severity === 'warning'
      ? ui.toggleButton({
          labels: ['Show', 'Shrink'],
          expanded: !collapsed,
          className: 'tc-broadcast-btn',
          onToggle: (open) => {
            if (open) localStorage.removeItem(broadcastCollapsedKey(b));
            else localStorage.setItem(broadcastCollapsedKey(b), '1');
            renderBroadcast();
          }
        })
      : null,
    b.dismissible && !b.dismissed
      ? el('button', {
          type: 'button',
          class: 'tc-broadcast-close',
          'aria-label': 'Dismiss',
          title: 'Dismiss',
          text: '×',
          onClick: () => {
            const before = state.broadcastInfo;
            state.broadcastInfo = { ...before, broadcast: { ...b, dismissed: true } };
            renderBroadcast();
            api('/api/broadcast/dismiss', { method: 'POST', body: '{}' }).catch((err) => {
              state.broadcastInfo = before;
              renderBroadcast();
              showError(`Couldn’t dismiss: ${err.message}`);
            });
          }
        })
      : null
  ]);
  banner.append(
    el('span', { class: 'tc-broadcast-tag', text: b.sample ? `${b.label} · Sample` : b.label }),
    el('div', { class: 'tc-broadcast-body' }, [
      el('p', { class: 'tc-broadcast-text', text: b.text }),
      collapsed ? null : el('span', { class: 'tc-broadcast-meta', text: meta })
    ]),
    actions
  );
  if (!b.dismissed) host.appendChild(banner);
  if (nudge) {
    host.appendChild(
      el('div', { class: 'tc-broadcast-nudge', role: 'status' }, [
        el('span', { text: 'Admins only: this broadcast has run for over 3 days with no end time. Still needed?' }),
        el('button', { type: 'button', class: 'tc-broadcast-btn', text: 'Keep it', onClick: () => api('/api/broadcast/keep', { method: 'POST', body: '{}' }).then(loadBroadcast).catch((err) => showError(err)) }),
        el('button', { type: 'button', class: 'tc-broadcast-btn', text: 'Clear it', onClick: () => clearBroadcast() })
      ])
    );
  }
  host.hidden = !host.childElementCount;
}

function clearBroadcast() {
  const before = state.broadcastInfo;
  state.broadcastInfo = { ...before, broadcast: null };
  renderBroadcast();
  return api('/api/broadcast', { method: 'DELETE' })
    .then(() => { showToast('Broadcast cleared'); loadBroadcast(); })
    .catch((err) => {
      state.broadcastInfo = before;
      renderBroadcast();
      showError(`Couldn’t clear: ${err.message}`);
    });
}

/** Local midnight at the end of today, as the "End of day" expiry. */
function endOfDayIso() {
  const d = new Date();
  d.setHours(23, 59, 0, 0);
  return d.toISOString();
}

/** Admins: post, edit or clear the broadcast banner, and switch broadcasts on or off. */
function renderBroadcastPanel(body, onRefresh = () => {}, section = (title, subtitle, children) => ui.collapsibleSection({ title, subtitle, children })) {
  const info = state.broadcastInfo || {};
  const cur = info.broadcast;
  const locked = policyLocked('broadcastsEnabled');
  body.appendChild(
    el('div', { class: 'tc-settings-section' }, [
      ui.switchField({
        label: 'Allow broadcast banners',
        help: 'A banner at the top of everyone’s Home. Saved at once, not through the repo.',
        checked: info.enabled !== false,
        disabled: locked || repoReadOnly(),
        badge: policyLockBadge('broadcastsEnabled'),
        onChange: (on) =>
          saveConfigPatch({ broadcastsEnabled: on }, { key: 'broadcasts', saved: on ? 'Broadcasts on' : 'Broadcasts off' })
            .then(() => loadBroadcast().then(() => onRefresh()))
      })
    ])
  );
  if (info.enabled === false) {
    body.appendChild(el('p', { class: 'tc-muted-sm', text: locked ? 'The Platform Team turned broadcasts off for this Workplane.' : 'Broadcasts are off.' }));
    return;
  }

  let severity = cur?.severity || 'info';
  const shareChk = el('input', { type: 'checkbox', checked: cur ? cur.shareWithAi : true });
  const sevGroup = el('div', { class: 'tc-broadcast-sev', role: 'radiogroup', 'aria-label': 'Broadcast severity' });
  const drawSev = () => {
    sevGroup.textContent = '';
    for (const s of BROADCAST_SEVERITIES) {
      const radio = el('input', { type: 'radio', name: 'tc-broadcast-sev', value: s.id, checked: s.id === severity });
      radio.addEventListener('change', () => {
        severity = s.id;
      });
      sevGroup.appendChild(el('label', { class: `tc-broadcast-sev-opt is-${s.id.replace('_', '-')}` }, [radio, el('span', { class: 'tc-broadcast-sev-name', text: s.label }), el('span', { class: 'tc-muted-sm', text: s.hint })]));
    }
  };
  drawSev();
  const textIn = el('textarea', { class: 'tc-input', rows: '3', maxlength: '280', id: 'tc-broadcast-text', placeholder: 'What does the team need to know?' });
  textIn.value = cur?.text || '';
  const count = el('span', { class: 'tc-muted-sm', text: `${textIn.value.length}/280` });
  textIn.addEventListener('input', () => { count.textContent = `${textIn.value.length}/280`; });
  const runbookIn = el('input', { type: 'url', class: 'tc-input', id: 'tc-broadcast-runbook', placeholder: 'https://… (optional)', value: cur?.runbookUrl || '' });
  const expirySel = el('select', { class: 'tc-input', id: 'tc-broadcast-expiry' }, BROADCAST_EXPIRY.map((o) => el('option', { value: o.id, text: o.label })));
  expirySel.value = cur ? 'none' : '4h';
  if (cur?.expiresAt) {
    expirySel.value = 'custom';
  }
  const customIn = el('input', { type: 'datetime-local', class: 'tc-input', 'aria-label': 'Expires at', hidden: expirySel.value !== 'custom' });
  if (cur?.expiresAt) {
    const d = new Date(cur.expiresAt);
    customIn.value = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  }
  expirySel.addEventListener('change', () => { customIn.hidden = expirySel.value !== 'custom'; });

  const postBtn = el('button', {
    type: 'button',
    class: 'tc-pill-cta tc-btn-sm',
    text: cur ? 'Update broadcast' : 'Post broadcast',
    onClick: async (ev) => {
      const expiry = expirySel.value;
      const payload = { severity, text: textIn.value, runbookUrl: runbookIn.value.trim(), expiry, shareWithAi: shareChk.checked };
      if (expiry === 'eod') payload.expiresAt = endOfDayIso();
      if (expiry === 'custom') payload.expiresAt = customIn.value ? new Date(customIn.value).toISOString() : '';
      ev.currentTarget.disabled = true;
      try {
        const r = await api('/api/broadcast', { method: 'PUT', body: JSON.stringify(payload) });
        state.broadcastInfo = { ...state.broadcastInfo, ...r };
        renderBroadcast();
        showToast(cur ? 'Broadcast updated' : 'Broadcast posted');
        onRefresh();
      } catch (err) {
        showError(err);
        ev.currentTarget.disabled = false;
      }
    }
  });
  body.appendChild(
    section(cur ? 'Current broadcast' : 'New broadcast', cur ? 'Edit or clear the banner on Home' : 'Severity, message, runbook link and how long it shows', [
      sevGroup,
      el('div', { class: 'tc-field' }, [el('label', { class: 'tc-label', for: 'tc-broadcast-text', text: 'Message' }), textIn, count]),
      el('div', { class: 'tc-field' }, [el('label', { class: 'tc-label', for: 'tc-broadcast-runbook', text: 'Runbook link' }), runbookIn]),
      el('div', { class: 'tc-field' }, [el('label', { class: 'tc-label', for: 'tc-broadcast-expiry', text: 'Show for' }), expirySel, customIn]),
      el('label', { class: 'tc-layout-show' }, [shareChk, el('span', { text: 'Share with AI & MCP (Ask and get_urgent_status see it)' })]),
      el('div', { class: 'tc-btn-group' }, [
        postBtn,
        cur ? el('button', { type: 'button', class: 'tc-btn-subtle', text: 'Clear broadcast', onClick: () => clearBroadcast().then(() => onRefresh()) }) : null
      ])
    ])
  );
  const history = info.history || [];
  body.appendChild(
    section('Recent broadcasts', history.length ? `${history.length} recent` : 'None yet', history.length
      ? history.map((h) =>
          el('div', { class: 'tc-broadcast-history' }, [
            el('strong', { text: `${h.action.replace('broadcast-', '')} · ${h.actor}` }),
            el('span', { class: 'tc-muted-sm', text: `${formatWhen(h.at)} · ${h.detail}` })
          ])
        )
      : [emptyView('broadcastHistory')])
  );
}

function openBroadcastDrawer() {
  openSettingsDrawer('broadcast');
}

const WEBHOOK_OUTCOME_TONE = { imported: 'tone-green', unchanged: 'tone-green', pong: 'tone-green', accepted: 'tone-neutral', ignored: 'tone-neutral' };

/** One-line text for a webhook delivery outcome (Customize → Repo → Webhook). */
function webhookDeliveryText(d) {
  const label = { accepted: 'importing', imported: 'imported', unchanged: 'already up to date', pong: 'ping answered', ignored: 'ignored', failed: 'failed', rejected: 'rejected' }[d.outcome] || d.outcome;
  return `${d.event || 'event'}${d.commit ? ` ${d.commit}` : ''} · ${label} · ${new Date(d.at).toLocaleString()}`;
}

/** Customize → Repo → Webhook: setup checklist with copy buttons, secret and rotation help, status and Test delivery. */
function renderWebhookSection(webhook) {
  const step = (n, title, children) =>
    el('li', { class: 'tc-webhook-step', 'data-webhook-step': n, style: 'display:flex;flex-direction:column;gap:4px;' }, [el('span', { style: 'font-size:0.84rem;font-weight:600;', text: title }), ...children]);
  const muted = (text) => el('span', { class: 'tc-muted-sm', text });
  const secretHelp = webhook.secretConfigured
    ? `In IBM Cloud, open this deployment's Code Engine project → Secrets and configmaps → the secret ending in -secrets, and choose Show next to REPO_WEBHOOK_SECRET (IBM Cloud Projects hides the ${webhook.secretOutput || 'repo_webhook_secret'} output and can't show it). Paste it into Secret.`
    : webhook.demoSecret
      ? `Demo mode accepts the test secret "${webhook.demoSecret}".`
      : 'No webhook secret is configured, so pushes are picked up on start and with Sync now only. Redeploy Workplane to create one.';
  const last = webhook.lastDelivery;
  const results = el('div', { 'data-webhook-test-results': '', style: 'display:flex;flex-direction:column;gap:4px;' });
  const testBtn = el('button', {
    type: 'button',
    class: 'tc-btn tc-btn-secondary tc-btn-sm',
    text: 'Test delivery',
    'data-webhook-test': '',
    onClick: async () => {
      testBtn.disabled = true;
      results.replaceChildren(muted('Testing…'));
      try {
        const r = await api('/api/repo/webhook/test', { method: 'POST', body: '{}' });
        const rows = [];
        if (r.selfTest) rows.push(el('span', { class: `tc-state-pill ${r.selfTest.ok ? 'tone-green' : 'tone-yellow'}`, text: `This test, signed ping to the payload URL: ${r.selfTest.ok ? 'OK' : r.selfTest.noRepo ? 'no repo linked' : 'failed'}`, title: r.selfTest.detail || '' }), muted(r.selfTest.detail || ''));
        if (r.github) {
          if (r.github.hook) {
            rows.push(muted(r.github.ok ? 'GitHub webhook found: active, application/json, push and pull request events, secret set.' : `GitHub webhook found, but ${r.github.problems.join('; ')}.`));
            for (const d of r.github.deliveries || []) {
              rows.push(el('span', { class: `tc-state-pill ${d.statusCode >= 200 && d.statusCode < 300 ? 'tone-green' : 'tone-yellow'}`, text: `${d.event}${d.action ? ` (${d.action})` : ''} · ${d.statusCode || d.status} · ${new Date(d.at).toLocaleString()}${d.redelivery ? ' · redelivery' : ''}` }));
            }
            if (!(r.github.deliveries || []).length) rows.push(muted('GitHub has no deliveries for this webhook yet.'));
          } else rows.push(muted(r.github.detail || ''));
        }
        results.replaceChildren(...rows);
      } catch (err) {
        results.replaceChildren(muted(err.message || 'The test failed.'));
      } finally {
        testBtn.disabled = false;
      }
    }
  });
  return [
    el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: 'In the repo on GitHub: Settings → Webhooks → Add webhook, then:' }),
    el('ol', { class: 'tc-webhook-checklist', 'data-webhook-checklist': '', style: 'margin:0;padding-left:1.2em;display:flex;flex-direction:column;gap:10px;' }, [
      step('url', 'Payload URL', [ui.copyField(webhook.url || '', { ariaLabel: 'Copy webhook URL' })]),
      step('content-type', 'Content type', [ui.copyField(webhook.contentType || 'application/json', { ariaLabel: 'Copy content type' })]),
      step('events', 'Events', [muted('Choose "Let me select individual events", then tick Pushes and Pull requests (pushes apply changes; pull requests clear the pending list when one closes).')]),
      step('secret', 'Secret', [
        muted(secretHelp),
        ...(webhook.secretConfigured ? [ui.copyField(webhook.secretOutput || 'repo_webhook_secret', { ariaLabel: 'Copy the output name' })] : [])
      ]),
      step('status', 'Status', [
        el('div', { class: 'tc-repo-head', 'data-webhook-delivery': '' }, [
          el('span', { style: 'font-size:0.84rem;font-weight:600;', text: 'Last delivery' }),
          last
            ? el('span', { class: `tc-state-pill ${WEBHOOK_OUTCOME_TONE[last.outcome] || (last.outcome === 'failed' || last.outcome === 'rejected' ? 'tone-red' : 'tone-yellow')}`, text: webhookDeliveryText(last), title: last.detail || '' })
            : el('span', { class: 'tc-muted-sm', text: 'None received yet' })
        ]),
        ...(last?.detail ? [muted(last.detail)] : []),
        ...(last?.previousSecret ? [muted('This delivery was signed with the previous secret. Update the secret in the GitHub webhook before the overlap ends.')] : []),
        el('div', { style: 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;' }, [testBtn, muted('Runs a check now: sends a signed ping to the payload URL and, if the GitHub token can read webhooks, lists the last 5 deliveries. Last delivery above is the last real one GitHub sent.')]),
        results
      ])
    ]),
    el('p', {
      class: 'tc-muted-sm',
      'data-webhook-rotation': '',
      style: 'margin:0;',
      text: webhook.secretConfigured
        ? `Rotate the secret: increase ${webhook.rotationInput || 'rotate_repo_webhook_secret'} by 1 in the project configuration, then Validate and Deploy. The new ${webhook.secretOutput || 'repo_webhook_secret'} output works at once and the previous secret keeps working for 7 days, so paste the new value into the GitHub webhook within that window.${webhook.previousSecretUntil ? ` The previous secret is accepted until ${new Date(webhook.previousSecretUntil).toLocaleString()}.` : ''}`
        : ''
    })
  ];
}

function openActivityDrawer() {
  openDrawer('activity', 'Activity', isAdmin() ? 'Changes to this Workplane’s setup, with snapshot rollback' : 'What the team and its agents changed recently', 460, async (body) => {
    const list = el('div', { class: 'tc-activity-list', 'aria-busy': 'true' }, [skeletonLines([85, 70, 80, 60, 75])]);
    // Activity settings live in Customize → Content & layout → Activity; Admins get a pointer there.
    if (isAdmin()) {
      const everyone = state.config?.activityAdminsOnly !== true;
      const nHidden = state.config?.activityHiddenTypes?.length || 0;
      body.append(el('p', { class: 'tc-muted-sm tc-activity-visibility' }, [
        `${!everyone ? 'Visible to Admins only' : nHidden ? `Visible to everyone, with ${nHidden} ${nHidden === 1 ? 'type' : 'types'} hidden from members` : 'Visible to everyone'} · `,
        el('a', { href: '#', text: 'Change in Customize', onClick: (e) => { e.preventDefault(); openSettingsDrawer('layout', { section: 'activity' }); } })
      ]));
    }
    body.append(list);

    async function loadAndRender() {
      try {
        const res = await fetch('/api/activity', { credentials: 'same-origin' });
        if (!res.ok) throw new Error(String(res.status));
        const { entries = [], mcpCalls = [], repoConnected = false, rollbackGoverned = false, typesHidden = false } = await res.json();
        list.textContent = '';
        list.removeAttribute('aria-busy');
        if (typesHidden) list.append(el('p', { class: 'tc-muted-sm tc-activity-hidden-note', text: 'Your Admins hide some types of activity here. Your own actions always show.' }));
        if (!entries.length && !mcpCalls.length) {
          list.append(emptyView('activity'));
          return;
        }
        const people = new Map();
        const addPerson = (p) => {
          if (!p) return;
          const em = String(p.email || '').trim().toLowerCase();
          const nm = String(p.name || '').trim().toLowerCase();
          if (em && !people.has(em)) people.set(em, p);
          if (nm && !people.has(nm)) people.set(nm, p);
        };
        if (state.me?.user) addPerson(state.me.user);
        for (const m of state.team?.members || []) addPerson(m);

        // The meta line; for Admins the person's name in it opens Manage team on them. Members get plain text.
        const actorMeta = (text, name, email) => {
          const i = name ? text.indexOf(name) : -1;
          if (!isAdmin() || i < 0 || name === 'Workplane' || name === 'its owner') return el('span', { class: 'tc-muted-sm', text });
          return el('span', { class: 'tc-muted-sm' }, [
            text.slice(0, i),
            el('a', { href: '#team', class: 'tc-link-inline tc-activity-actor', title: `Show ${name} in Manage team`, text: name, onClick: (e) => { e.preventDefault(); openTeamMember(email, name); } }),
            text.slice(i + name.length)
          ]);
        };

        const entryRow = (a) => {
          const canRollbackSnapshot = Boolean(a.snapshotId);
          const canRollbackRepo = !canRollbackSnapshot && repoConnected && Boolean(a.commitSha);
          const canRollback = canRollbackSnapshot || canRollbackRepo;
          const confirmWrap = el('div', { class: 'tc-activity-rollback-box', hidden: true });
          const rowActions = el('div', { class: 'tc-activity-row-actions' });
          const actorKeyEmail = String(a.actorEmail || '').trim().toLowerCase();
          const actorKeyName = String(a.actor || '').trim().toLowerCase();
          const matched = people.get(actorKeyEmail) || people.get(actorKeyName) || null;
          const actorDisplay = matched?.name || a.actor || 'Workplane';
          // Secondary line: who, where it came from (Workplane, repo, deployment, agent), then PR / commit.
          // An agent's action reads "via <agent> for <owner>", in the same row layout as people's changes.
          const who = a.agent ? `via ${a.agent.label || a.agent.clientName || 'an agent'} for ${actorDisplay}` : actorDisplay;
          const metaText = [activityMeta(a, { actor: who }), a.pr ? `PR #${a.pr}` : '', a.commitSha ? a.commitSha.slice(0, 7) : ''].filter(Boolean).join(' · ');
          const headline = activityHeadline(a);
          const actorAvatar = createAvatarElement({
            name: actorDisplay,
            email: matched?.email || a.actorEmail || '',
            initials: matched?.initials,
            avatarUrl: matched?.avatarUrl || '',
            size: 'xs'
          });

          if (canRollback) {
            const openBtn = ui.toggleButton({
              labels: ['Rollback', 'Rollback'],
              className: 'tc-btn-subtle tc-btn-xs',
              onToggle: (open) => { confirmWrap.hidden = !open; }
            });
            const cancelBtn = el('button', {
              type: 'button',
              class: 'tc-btn-subtle tc-btn-xs',
              text: 'Cancel',
              onClick: () => {
                confirmWrap.hidden = true;
                openBtn.setExpanded(false);
              }
            });
            const execBtn = el('button', {
              type: 'button',
              class: 'tc-btn-subtle tc-btn-xs tc-btn-danger',
              text: canRollbackRepo && rollbackGoverned ? 'Open rollback PR' : 'Confirm rollback'
            });
            execBtn.addEventListener('click', async () => {
              execBtn.disabled = true;
              execBtn.textContent = 'Rolling back…';
              try {
                if (canRollbackSnapshot) {
                  await api('/api/activity/rollback', { method: 'POST', body: JSON.stringify({ snapshotId: a.snapshotId }) });
                  await loadWorkspace();
                  showToast('Rolled back workspace settings & team notes');
                } else {
                  const r = await api('/api/repo/rollback', { method: 'POST', body: JSON.stringify({ sha: a.commitSha }) });
                  if (r.pendingReview) {
                    showToast(`Opened rollback PR #${r.pendingReview.number}`);
                  } else {
                    await loadWorkspace();
                    showToast(`Rolled back repo to ${a.commitSha.slice(0, 7)}`);
                  }
                }
                await loadAndRender();
              } catch (err) {
                execBtn.disabled = false;
                execBtn.textContent = canRollbackRepo && rollbackGoverned ? 'Open rollback PR' : 'Confirm rollback';
                showError(err);
              }
            });

            const impactPoints = [
              canRollbackSnapshot
                ? 'Restores workspace settings (Style, layout, Apps, Shortcuts, AI limits) and team notes to the snapshot saved right before this change.'
                : `Reverts the linked GitHub repo folder to commit ${a.commitSha.slice(0, 7)}${rollbackGoverned ? ' via a pull request awaiting review' : ' and applies immediately'}.`,
              'Does NOT delete IBM Cloud Projects, IAM Access Groups, active MCP tokens, or member avatars.',
              repoConnected && canRollbackSnapshot
                ? 'Syncs the restored state to your connected configuration repo.'
                : 'Applies live immediately for everyone in this Workplane.'
            ];
            confirmWrap.append(
              el('strong', { style: 'font-size:0.8rem;', text: 'Expected rollback impact' }),
              el('ul', { class: 'tc-limits-list' }, impactPoints.map((pt) => el('li', { text: pt }))),
              el('div', { class: 'tc-btn-group', style: 'margin-top:0.4rem;' }, [execBtn, cancelBtn])
            );
            rowActions.append(openBtn);
          }

          return (
            el('div', { class: 'tc-activity-row' }, [
              el('div', { class: 'tc-activity-top' }, [
                el('strong', { class: 'tc-activity-headline', text: headline }),
                el('div', { style: 'display:flex;align-items:center;gap:0.45rem;' }, [
                  el('span', { class: 'tc-muted-sm', title: new Date(a.at).toLocaleString(), text: formatRelativeTime(a.at) }),
                  canRollback ? rowActions : null
                ])
              ]),
              // The full detail only when the heading had to shorten it.
              a.detail && a.detail.replace(/\s+/g, ' ').trim().replace(/[.\s]+$/, '') !== headline ? el('p', { class: 'tc-activity-detail', text: a.detail }) : null,
              el('div', { class: 'tc-activity-meta' }, [
                actorAvatar,
                actorMeta(metaText, actorDisplay, matched?.email || a.actorEmail || ''),
                agentBadge(a.agent)
              ]),
              canRollback ? confirmWrap : null
            ])
          );
        };

        // An agent's read-only MCP calls, one row per agent per hour, in the same list and row layout.
        const readsRow = (g) => {
          const owner = people.get(String(g.owner || '').toLowerCase());
          const ownerName = owner?.name || g.owner || 'its owner';
          const failed = g.calls.filter((c) => c.ok === false).length;
          const detail = el('ul', { class: 'tc-activity-calls', hidden: true }, g.calls.slice(0, 50).map((c) =>
            el('li', { class: 'tc-muted-sm', title: c.traceparent ? `traceparent ${c.traceparent}` : '', text: `${c.tool}${c.ok === false ? ' (failed)' : ''} · ${formatRelativeTime(c.at)}` })
          ));
          const toggle = ui.toggleButton({ labels: ['Show calls', 'Hide calls'], className: 'tc-btn-subtle tc-btn-xs', onToggle: (open) => { detail.hidden = !open; } });
          return el('div', { class: 'tc-activity-row tc-activity-row-agent' }, [
            el('div', { class: 'tc-activity-top' }, [
              el('strong', { class: 'tc-activity-headline', text: readsHeadline(g) }),
              el('div', { style: 'display:flex;align-items:center;gap:0.45rem;' }, [
                el('span', { class: 'tc-muted-sm', title: new Date(g.at).toLocaleString(), text: formatRelativeTime(g.at) }),
                toggle
              ])
            ]),
            failed ? el('p', { class: 'tc-activity-detail', text: `${failed} call${failed === 1 ? '' : 's'} failed.` }) : null,
            el('div', { class: 'tc-activity-meta' }, [
              agentClientTag(agentClientFor(g.calls[0]?.clientName, g.calls[0]?.tokenLabel), { title: g.calls[0]?.clientName || '' }),
              actorMeta(`via ${g.agent} for ${ownerName} · Agent`, ownerName, owner?.email || (String(g.owner || '').includes('@') ? g.owner : '')),
              agentBadge({ label: g.agent })
            ]),
            detail
          ]);
        };

        const draw = (who) => {
          rows.textContent = '';
          const items = mergeActivity(entries, mcpCalls, { writeTools: Object.keys(AGENT_ACTION_LABELS), who });
          if (!items.length) rows.append(ui.emptyState({ compact: true, text: who === 'agents' ? 'No agent activity yet.' : 'No changes by people yet.' }));
          for (const item of items) rows.append(item.kind === 'reads' ? readsRow(item) : entryRow(item.entry));
        };
        const rows = el('div', { class: 'tc-activity-rows' });
        list.append(
          ui.filterChips({
            label: 'Show activity by',
            options: [['all', 'All'], ['people', 'People'], ['agents', 'Agents']],
            value: 'all',
            onChange: (v) => draw(v)
          }).element,
          rows
        );
        draw('all');
      } catch {
        list.textContent = '';
        list.removeAttribute('aria-busy');
        list.append(ui.errorState({ compact: true, title: 'Can’t load the activity right now', text: 'Recent changes show here once it loads.', onRetry: loadAndRender }));
      }
    }

    await loadAndRender();
  });
}

/**
 * What someone can do once the AI allowance runs out. No sales push: Admins get the setting (and, at the team limit,
 * where a bigger watsonx.ai plan lives, billed by IBM Cloud); everyone else can ask an Admin, unless Admins turned that off.
 */
function outOfTokensActions(allowance) {
  if (isAdmin()) {
    const acts = [{ type: 'open-ai-settings', label: 'Customize AI' }];
    if (allowance?.blocked === 'team') {
      acts.push({ type: 'external', label: 'watsonx.ai plans (billed by IBM Cloud)', url: 'https://cloud.ibm.com/catalog/services/watsonx-ai-runtime' });
    }
    return acts;
  }
  if (state.config?.aiAllowanceRequests === false) return [];
  return [{ type: 'request-allowance', label: 'Ask an Admin for more' }];
}

function closeViewMenu({ focusChip = false } = {}) {
  const menu = $('tc-view-menu');
  if (!menu || menu.hidden) return;
  menu.classList.remove('is-open');
  menu.hidden = true;
  $('tc-role-chip').setAttribute('aria-expanded', 'false');
  if (focusChip) $('tc-role-chip').focus();
}

async function switchView(target) {
  const demo = Boolean(state.me?.demoMode);
  // Demo mode switches the signed-in demo person too, so the server applies that role's permissions.
  if (demo) {
    await api('/api/demo/role', { method: 'POST', body: JSON.stringify({ role: target === 'admin' ? 'admin' : 'user' }) });
  }
  try { localStorage.setItem(VIEW_KEY, target); } catch { /* private mode: view resets on reload */ }
  await loadWorkspace();
  showToast(target === 'admin' ? 'Admin view: you can manage apps, team, catalog and settings' : 'User view: Workplane as your team sees it');
}

/**
 * Header menus open to the right of their button (left edges aligned) and flip to right-aligned only when that would
 * overflow the viewport (narrow screens).
 */
function anchorMenu(menu) {
  menu.classList.remove('is-flip');
  const r = menu.getBoundingClientRect();
  if (r.right > (window.innerWidth || document.documentElement.clientWidth) - 8) menu.classList.add('is-flip');
}

function openViewMenu() {
  const menu = $('tc-view-menu');
  const chip = $('tc-role-chip');
  if (!menu || chip.disabled) return;
  let current = isAdmin() ? 'admin' : 'regular';
  const isDemo = Boolean(state.me?.demoMode);
  let demoFoot = null;
  menu.textContent = '';

  const segWrap = el('div', { class: 'tc-view-seg', role: 'radiogroup', 'aria-label': 'View mode' });
  const btnAdmin = el('button', { type: 'button', class: `tc-view-seg-btn${current === 'admin' ? ' is-active' : ''}`, role: 'radio', 'aria-checked': String(current === 'admin'), 'aria-describedby': 'tc-view-desc' }, [roleIcon('admin'), 'Admin view']);
  const btnReg = el('button', { type: 'button', class: `tc-view-seg-btn${current === 'regular' ? ' is-active' : ''}`, role: 'radio', 'aria-checked': String(current === 'regular'), 'aria-describedby': 'tc-view-desc' }, [roleIcon('user'), 'User view']);
  segWrap.append(btnAdmin, btnReg);

  // The selected view's description, read with either option (aria-describedby). User view's says what members see:
  // the only place that message lives (Home stays clean).
  const viewDesc = el('p', { class: 'tc-view-mode-desc', id: 'tc-view-desc' });
  const adminToolsPanel = el('div', { class: 'tc-view-admin-panel' });
  const adminToolsInner = el('div', { class: 'tc-view-admin-panel-inner' });

  const customizeBtn = el('button', { type: 'button', class: 'tc-view-option tc-view-action' }, [
    iconSpan(UI_ICONS.settings, 'tc-view-option-icon'),
    el('span', { class: 'tc-view-option-text' }, [
      el('span', { class: 'tc-view-option-title', text: 'Customize' }),
      el('span', { class: 'tc-view-option-desc', text: 'Style, layout, AI limits & repo' })
    ])
  ]);
  // The only way into Customize from the header (no gear button): Admin view → Customize. Links elsewhere use createSettingsLink.
  customizeBtn.addEventListener('click', () => { closeViewMenu(); openSettingsDrawer(); });

  const broadcastBtn = el('button', { type: 'button', class: 'tc-view-option tc-view-action' }, [
    iconSpan(BRAND_ICONS['c-events'] || UI_ICONS.activity, 'tc-view-option-icon'),
    el('span', { class: 'tc-view-option-text' }, [
      el('span', { class: 'tc-view-option-title', text: 'Broadcast banner' }),
      el('span', { class: 'tc-view-option-desc', text: 'Post an alert or announcement' })
    ])
  ]);
  broadcastBtn.addEventListener('click', () => { closeViewMenu(); openBroadcastDrawer(); });

  adminToolsInner.append(
    el('div', { class: 'tc-view-menu-head', text: 'Admin workspace tools' }),
    customizeBtn,
    broadcastBtn
  );
  adminToolsPanel.appendChild(adminToolsInner);

  const syncMenuVisual = (target) => {
    current = target;
    const adminOn = target === 'admin';
    btnAdmin.classList.toggle('is-active', adminOn);
    btnAdmin.setAttribute('aria-checked', String(adminOn));
    btnReg.classList.toggle('is-active', !adminOn);
    btnReg.setAttribute('aria-checked', String(!adminOn));
    adminToolsPanel.classList.toggle('is-open', adminOn);
    adminToolsPanel.setAttribute('aria-hidden', String(!adminOn));
    customizeBtn.tabIndex = adminOn ? 0 : -1;
    broadcastBtn.tabIndex = adminOn ? 0 : -1;
    if (!isDemo && demoFoot) demoFoot.hidden = !adminOn;
    viewDesc.textContent = adminOn
      ? 'Full Admin access to manage apps, team members, catalog & settings.'
      : 'You’re seeing what members see. The view switcher is the only Admin-only part here.';
  };

  btnAdmin.addEventListener('click', () => {
    if (current === 'admin') return;
    syncMenuVisual('admin');
    switchView('admin');
  });
  btnReg.addEventListener('click', () => {
    if (current === 'regular') return;
    syncMenuVisual('regular');
    switchView('regular');
  });

  menu.append(
    el('div', { class: 'tc-view-menu-head', text: 'Workspace view' }),
    segWrap,
    viewDesc,
    adminToolsPanel
  );

  if (isDemo) {
    menu.append(
      el('div', { class: 'tc-view-menu-foot', text: 'Local demo — switching views updates your demo role.' })
    );
  } else if (isRealAdmin()) {
    const sampleOn = state.config?.sampleData === true;
    const demoChk = el('input', {
      type: 'checkbox',
      checked: sampleOn,
      disabled: policyLocked('sampleData') || repoReadOnly(),
      role: 'switch',
      'aria-label': 'Demo mode'
    });
    demoChk.addEventListener('change', () => saveDemoMode(demoChk.checked, { control: demoChk }));
    demoFoot = el('div', { class: 'tc-view-menu-foot' }, [
      el('label', { class: 'tc-view-demo-row' }, [
        el('span', {}, [
          el('strong', { style: 'font-size:0.76rem;display:block;', text: 'Demo mode' }),
          el('span', { class: 'tc-muted-sm', text: 'Sample content on Home for demos; nothing real changes' })
        ]),
        demoChk
      ])
    ]);
    menu.append(demoFoot);
  }

  syncMenuVisual(current);
  menu.hidden = false;
  anchorMenu(menu);
  requestAnimationFrame(() => menu.classList.add('is-open'));
  chip.setAttribute('aria-expanded', 'true');
  const focusable = () => [...menu.querySelectorAll('.tc-view-seg-btn, .tc-view-action:not([tabindex="-1"])')];
  (current === 'admin' ? btnAdmin : btnReg).focus();
  menu.onkeydown = (e) => {
    const list = focusable();
    const idx = list.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { e.preventDefault(); list[(idx + 1) % list.length]?.focus(); }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { e.preventDefault(); list[(idx - 1 + list.length) % list.length]?.focus(); }
    else if (e.key === 'Escape') { e.preventDefault(); closeViewMenu({ focusChip: true }); }
    else if (e.key === 'Tab') { closeViewMenu(); }
  };
}

function renderBrandAndHeader() {
  const cfg = state.config;
  const user = state.me?.user;
  const title = cfg?.title || 'Workplane';
  const aiEnabled = cfg?.aiEnabled !== false;
  const assistantName = cfg?.assistantName || 'Workplane';

  $('tc-brand-title').textContent = title;
  fitBrandTitle();
  document.title = title;
  updateFavicon(cfg);

  const iconEl = $('tc-brand-icon');
  iconEl.textContent = '';
  if (cfg?.brandIcon === 'custom' && cfg?.customBrandIconUrl) {
    const img = el('img', { src: cfg.customBrandIconUrl, alt: '' });
    iconEl.appendChild(img);
  } else {
    iconEl.innerHTML = BRAND_ICONS[cfg?.brandIcon] || BRAND_ICONS.team;
  }
  document.documentElement.classList.remove('tc-brand-pending');

  // With Ask off, the card stays for skills that run without AI ($0 fallbacks), minus the question box.
  const fallbackOnly = !aiEnabled && pillSkills().length > 0;
  setupHeroAttachments();
  $('tc-hero-card').hidden = !aiEnabled && !fallbackOnly;
  $('tc-hero-card').classList.toggle('is-ask-off', fallbackOnly);
  $('tc-hero-form').hidden = fallbackOnly;
  reserveHeaderSlot($('tc-btn-connect-ai'), aiEnabled || isAdmin());
  $('tc-hero-heading').textContent = `Ask ${assistantName}`;
  $('tc-hero-sub').textContent = cfg?.assistantSubtitle || DEFAULT_ASK_SUBTITLE;

  const sparkEl = $('tc-icon-spark');
  sparkEl.textContent = '';
  if (cfg?.assistantIcon === 'custom' && cfg?.customAssistantIconUrl) {
    sparkEl.appendChild(el('img', { src: cfg.customAssistantIconUrl, alt: '' }));
  } else {
    sparkEl.innerHTML = ASSISTANT_ICONS[cfg?.assistantIcon] || ASSISTANT_ICONS.spark;
  }

  const canSwitch = isRealAdmin() || Boolean(state.me?.demoMode);
  $('tc-role-label').textContent = canSwitch ? (isAdmin() ? 'Admin view' : 'User view') : 'Member';
  const roleChip = $('tc-role-chip');
  roleChip.classList.toggle('is-static', !canSwitch);
  roleChip.classList.toggle('is-regular', canSwitch && !isAdmin());
  roleChip.disabled = !canSwitch;
  roleChip.title = canSwitch ? 'Switch between Admin view and User view' : 'You are a member of this Workplane';
  roleChip.querySelector('.tc-role-caret')?.toggleAttribute('hidden', !canSwitch);

  showTeamCount();
  renderAvatarContent($('tc-user-avatar'), {
    name: user?.name,
    email: user?.email,
    initials: user?.initials || 'TC',
    avatarUrl: user?.avatarUrl || ''
  });
  $('tc-user-avatar').title = `${user?.name || 'User'} (${user?.email || ''}) — Account, CLI & sign out`;
  // The name starts with what the button shows (initials, or nothing for a photo): WCAG 2.5.3.
  const avatarText = $('tc-user-avatar').textContent.trim();
  $('tc-user-avatar').setAttribute('aria-label', `${avatarText ? `${avatarText}: ` : ''}account, CLI and sign out`);

  const admin = isAdmin();
  // Activity is for everyone (members get a member-safe view) unless restricted to Admins (activity.adminsOnly).
  reserveHeaderSlot($('tc-btn-activity'), admin || state.config?.activityAdminsOnly !== true);
  $('tc-btn-edit-shortcuts').hidden = !admin;
  const pickerBtn = $('tc-btn-apps-picker');
  if (pickerBtn) {
    pickerBtn.textContent = admin ? 'Manage apps' : 'Customize apps';
  }
}

/**
 * Show or hide a header button. Someone who can switch between Admin view and User view keeps the slot (invisible
 * and out of the tab order) so the header never jumps when they switch; everyone else simply doesn't get the button.
 */
function reserveHeaderSlot(btn, show) {
  if (!btn) return;
  const reserve = !show && (isRealAdmin() || Boolean(state.me?.demoMode));
  btn.hidden = !show && !reserve;
  btn.classList.toggle('is-reserved', reserve);
  btn.inert = !show;
}

/* Safe rich-text Markdown renderer (no raw innerHTML injection) */
function appendInlineFormatted(container, text) {
  const tokenRe = /(\*\*[^*\n]+\*\*|(?<![A-Za-z0-9_])__(?!\s)[^_\n]+?(?<!\s)__(?![A-Za-z0-9_])|\*(?!\s)[^*\n]+?(?<!\s)\*|(?<![A-Za-z0-9_])_(?!\s)[^_\n]+?(?<!\s)_(?![A-Za-z0-9_])|`[^`\n]+`|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g;
  let last = 0;
  let m;
  while ((m = tokenRe.exec(text)) !== null) {
    if (m.index > last) container.appendChild(document.createTextNode(text.slice(last, m.index)));
    const tok = m[0];
    if ((tok.startsWith('**') && tok.endsWith('**')) || (tok.startsWith('__') && tok.endsWith('__'))) {
      container.appendChild(el('strong', { text: tok.slice(2, -2) }));
    } else if ((tok.startsWith('*') && tok.endsWith('*')) || (tok.startsWith('_') && tok.endsWith('_'))) {
      container.appendChild(el('em', { text: tok.slice(1, -1) }));
    } else if (tok.startsWith('`') && tok.endsWith('`')) {
      container.appendChild(ui.copyableCode(tok.slice(1, -1)));
    } else if (tok.startsWith('[')) {
      const lm = tok.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
      if (lm) {
        // Markdown links: plain underlined text (no ↗), a new tab announced to screen readers only.
        const a = createExternalLink(lm[2], lm[1], { className: 'tc-md-link' });
                container.appendChild(a);
      } else {
        container.appendChild(document.createTextNode(tok));
      }
    }
    last = tokenRe.lastIndex;
  }
  if (last < text.length) container.appendChild(document.createTextNode(text.slice(last)));
}

/** A Markdown table row's cells: `| a | b |` → ['a', 'b']. */
function splitTableRow(line) {
  return line.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
}

/**
 * Markdown to DOM with text nodes only (never innerHTML): headings, bullet and numbered lists, tables (in a scrolling
 * wrapper), fenced code blocks, and the inline bold, italic, code and http(s) links of appendInlineFormatted.
 */
function renderMarkdownInto(container, markdown) {
  container.textContent = '';
  const lines = String(markdown || '').split('\n');
  let listEl = null;
  let listType = null;

  const flushList = () => {
    if (listEl) {
      container.appendChild(listEl);
      listEl = null;
      listType = null;
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) {
      flushList();
      continue;
    }
    if (line.startsWith('```')) {
      flushList();
      const code = [];
      while (++i < lines.length && !lines[i].trim().startsWith('```')) code.push(lines[i]);
      container.appendChild(ui.codeBlock(code.join('\n')));
      continue;
    }
    // A table: a header row, then a |---|---| separator row, then body rows.
    if (line.startsWith('|') && /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?$/.test((lines[i + 1] || '').trim())) {
      flushList();
      const head = splitTableRow(line);
      const table = el('table', { class: 'tc-md-table' });
      const hr = el('tr');
      for (const cell of head) {
        const th = el('th', { scope: 'col' });
        appendInlineFormatted(th, cell);
        hr.appendChild(th);
      }
      table.appendChild(el('thead', {}, [hr]));
      const tbody = el('tbody');
      i += 1;
      while (i + 1 < lines.length && lines[i + 1].trim().startsWith('|')) {
        i += 1;
        const tr = el('tr');
        const cells = splitTableRow(lines[i].trim());
        head.forEach((_, c) => {
          const td = el('td');
          appendInlineFormatted(td, cells[c] || '');
          tr.appendChild(td);
        });
        tbody.appendChild(tr);
      }
      table.appendChild(tbody);
      container.appendChild(el('div', { class: 'tc-md-table-wrap' }, [table]));
      continue;
    }
    if (line.startsWith('### ') || line.startsWith('## ') || line.startsWith('# ')) {
      flushList();
      const text = line.replace(/^#{1,3}\s+/, '');
      const h = el('h3');
      appendInlineFormatted(h, text);
      container.appendChild(h);
    } else if (/^[-*]\s+/.test(line)) {
      if (listType !== 'ul') {
        flushList();
        listEl = document.createElement('ul');
        listType = 'ul';
      }
      const li = document.createElement('li');
      appendInlineFormatted(li, line.replace(/^[-*]\s+/, ''));
      listEl.appendChild(li);
    } else if (/^\d+\.\s+/.test(line)) {
      if (listType !== 'ol') {
        flushList();
        listEl = document.createElement('ol');
        listType = 'ol';
      }
      const li = document.createElement('li');
      appendInlineFormatted(li, line.replace(/^\d+\.\s+/, ''));
      listEl.appendChild(li);
    } else {
      flushList();
      const p = document.createElement('p');
      appendInlineFormatted(p, line);
      container.appendChild(p);
    }
  }
  flushList();
}

/* Shown while a team has no notes yet: what team notes are for, as examples to edit (public/starterNotes.js). */

/** Why team notes are read-only for this person, or '' when they can edit them (the server enforces the same rule). */
function notesReadOnlyReason() {
  if (isAdmin() || state.config?.notesMode !== 'admins') return '';
  return 'Read only: your Admins edit team notes.';
}

function renderNotes() {
  const notes = state.notes;
  const readOnly = notesReadOnlyReason();
  const headingEl = $('tc-notes-heading');
  if (headingEl) headingEl.textContent = notes?.heading || 'Team notes';
  const view = $('tc-notes-view');
  view.textContent = '';
  // A scroller only when the notes overflow; never traps page scrolling (ui.scrollArea).
  requestAnimationFrame(() => ui.scrollArea(view));
  const badgeSlot = $('tc-notes-repo-badge');
  if (badgeSlot) {
    badgeSlot.textContent = '';
    const badge = repoBadge('notes');
    if (badge) badgeSlot.appendChild(badge);
  }
  const editBtnEl = $('tc-notes-edit-btn');
  if (editBtnEl && !state.notesEditing) editBtnEl.hidden = Boolean(readOnly);
  const hasNotes = Boolean(String(notes?.markdown || '').trim());
  // A title that only repeats the card's own heading ("Team notes", "Notes") adds nothing, so it isn't shown.
  const cardTitle = String(view.closest('section, article')?.querySelector('h2')?.textContent || 'Team notes').trim().toLowerCase();
  const noteTitle = String(notes?.title || '').trim();
  if (noteTitle && hasNotes && !['team notes', 'notes', cardTitle].includes(noteTitle.toLowerCase())) {
    view.appendChild(el('h3', { text: noteTitle }));
  }
  const footer = $('tc-notes-footer');
  if (!hasNotes) {
    // Nothing saved yet: show what team notes are for, as example notes the team edits into its own. They live only
    // in the page, so the AI assistant and agents never read them as real team facts.
    const sample = el('div', { class: 'tc-notes-starter' });
    renderMarkdownInto(sample, STARTER_NOTES.markdown);
    view.appendChild(sample);
    footer.hidden = false;
    footer.textContent = '';
    const copy = emptyCopy('notes', { admin: isAdmin(), readOnly: Boolean(readOnly), mode: state.config?.notesMode });
    footer.append(copy.text);
    if (copy.actionLabel) footer.append(' ', el('button', { type: 'button', class: 'tc-link-btn', text: copy.actionLabel, onClick: () => $('tc-notes-edit-btn').click() }));
    return;
  }
  const body = el('div');
  renderMarkdownInto(body, notes?.markdown || '');
  view.appendChild(body);
  footer.hidden = false;
  if (notes?.sample) {
    // Demo mode: sample notes only while the team has none. Editing starts the team's own notes.
    footer.textContent = '';
    footer.append(el('span', { class: 'tc-sample-tag', text: 'Sample' }), ' Demo mode notes. Your own notes replace them. ', el('button', { type: 'button', class: 'tc-link-btn', text: 'Write your notes', onClick: () => $('tc-notes-edit-btn').click() }));
    return;
  }
  footer.textContent = [notes?.updatedBy ? `Last edited by ${notes.updatedBy} · ${formatRelativeTime(notes?.updatedAt)}` : '', readOnly]
    .filter(Boolean)
    .join(' · ');
}

/**
 * A mic button that dictates into `input` with the browser's own speech recognition (as in the Vibes studio).
 * Returns null where the browser has none, so the button simply isn't shown.
 */
const VOICE_NOTICE_KEY = 'tc-voice-notice-seen';
/* "@" in Ask: everything Workplane already has loaded (no lookups while typing): projects, their non-sensitive
   outputs, apps, people, shortcuts and team catalog items (skills live under "/"). Picking one (Enter or click) adds a mention: an
   "@label" token in the question plus a chip, whose safe details go to the AI with that question (the server
   re-checks what you can see). Each row's secondary action button (Tab to it, or click) acts without adding a
   mention: Details, Copy, Open or View. In the box, a chip opens a small menu (its action, Remove); in a sent
   question it runs the action directly. Long-press does the same on touch. */
const MENTION_RECENT_KEY = 'tc-mention-recent';
const MENTION_GROUP_CAP = 5;
const MENTION_KIND = { project: 'Project', output: 'Output', app: 'App', person: 'Person', shortcut: 'Shortcut', catalog: 'Team catalog' };
/** What a chip's action is called in its popover. */
const MENTION_CHIP_ACTION = { project: 'Open details', output: 'Copy value', app: 'Open app', person: 'View', shortcut: 'Open', catalog: 'Open' };

function mentionRecent() {
  try { return JSON.parse(localStorage.getItem(MENTION_RECENT_KEY) || '{}') || {}; } catch { return {}; }
}
function noteMentionUse(key) {
  const rec = mentionRecent();
  rec[key] = { n: (rec[key]?.n || 0) + 1, at: Date.now() };
  const keep = Object.entries(rec).sort((a, b) => b[1].at - a[1].at).slice(0, 60);
  try { localStorage.setItem(MENTION_RECENT_KEY, JSON.stringify(Object.fromEntries(keep))); } catch { /* private mode */ }
}

async function copyOutputValue(item, { status = null } = {}) {
  const ok = await ui.copyToClipboard(item.value, { announceText: `Copied ${item.text}` });
  const text = ok ? `Copied ${item.text}` : 'Copy failed. Open the project to copy it.';
  showToast(text);
  // Next to the Ask box too, so it's clear why no mention was added.
  if (status) {
    status.textContent = text;
    status.classList.toggle('is-warning', !ok);
    status.hidden = false;
    clearTimeout(status._t);
    status._t = setTimeout(() => { status.hidden = true; }, 4000);
  }
  return ok;
}

/** Every "@" item from current state (nothing fetched), each with its secondary action. */
function mentionItems() {
  const projects = (state.projects || []).filter((p) => !p.pending && p.name);
  const host = (url) => { try { return new URL(url).host; } catch { return ''; } };
  const openUrl = (url, name) => () => { ui.announce(`Opening ${name} in a new tab.`); window.open(safeExternalUrl(url), '_blank', 'noopener'); };
  const cat = state.catalog ? [...(state.catalog.privateOfferings || []), ...(state.catalog.curatedOfferings || [])] : [];
  return [
    ...projects.map((p) => ({ group: 'Projects', type: 'project', id: p.id, text: p.name, secondary: [p.region, p.statusLabel].filter(Boolean).join(' · '), action: { label: 'Details', run: () => { ui.announce(`Opening ${p.name}.`); openProjectOutputsDrawer(p.id); } } })),
    ...projects.flatMap((p) => (p.outputs || []).filter((o) => o && !o.sensitive && o.key && o.value !== undefined && o.value !== null).map((o) => ({ group: 'Outputs', type: 'output', id: `${p.id}:${o.key}`, text: o.key, tag: p.name, project: p.name, secondary: String(o.value).slice(0, 80), value: String(o.value), action: { label: 'Copy', run: copyOutputValue } }))),
    ...(state.config?.apps || []).filter((a) => a.url && normalizeVisibility(a.visibility) !== 'excluded').map((a) => ({ group: 'Apps', type: 'app', id: a.id, text: a.name, secondary: a.description || host(a.url), action: { label: 'Open', run: openUrl(a.url, a.name) } })),
    ...(state.team?.members || []).filter((m) => m.name).map((m) => ({ group: 'People', type: 'person', id: String(m.email || '').toLowerCase(), text: m.name, secondary: m.role === 'admin' ? 'Admin' : 'Member', action: { label: 'View', run: () => openTeamMember(m.email, m.name) } })),
    ...(state.config?.shortcuts || []).filter((sc) => sc.url).map((sc) => ({ group: 'Shortcuts', type: 'shortcut', id: sc.id || sc.url, text: sc.label || host(sc.url), secondary: host(sc.url), action: { label: 'Open', run: openUrl(sc.url, sc.label || host(sc.url)) } })),
    ...cat.map((o) => ({ group: 'Team catalog', type: 'catalog', id: o.id || o.name, text: o.label || o.name, secondary: o.shortDescription || o.description || 'Team catalog', action: { label: 'Open', run: () => openNewProjectDrawer('team') } }))
  ];
}

const MENTION_GROUPS = ['Projects', 'Outputs', 'Apps', 'People', 'Shortcuts', 'Team catalog'];
/** The "@" groups for query `q`; recent and most-used first, then names that start with it; 5 a group. */
function mentionGroups(q) {
  const query = String(q || '').toLowerCase();
  const rec = mentionRecent();
  const hit = (it) => !query || [it.text, it.tag, it.id].some((v) => String(v || '').toLowerCase().includes(query));
  const rank = (it) => {
    const r = rec[`${it.type}:${it.id}`];
    return (r ? 1e12 + r.n * 1e10 + r.at / 1e3 : 0) + (String(it.text).toLowerCase().startsWith(query) ? 1e9 : 0);
  };
  const all = mentionItems().filter(hit);
  return MENTION_GROUPS.map((label) => ({ label, items: all.filter((it) => it.group === label).sort((a, b) => rank(b) - rank(a) || String(a.text).localeCompare(String(b.text))).slice(0, MENTION_GROUP_CAP) }));
}

/**
 * A mention's chip. In a sent question (`inBox` false) clicking it runs the object's action. In the Ask box it opens a
 * small menu anchored to the chip: the action (Open details, Copy value, Open app, View, Open) and Remove; Enter runs
 * the focused item, Escape closes it. Long-press opens the same menu on touch.
 */
function mentionChip(m, { inBox = false, onRemove = null, onSelect = null, status = null } = {}) {
  const item = mentionItems().find((it) => it.type === m.type && it.id === m.id);
  const what = (MENTION_KIND[m.type] || 'item').toLowerCase();
  const actionLabel = MENTION_CHIP_ACTION[m.type] || 'Open';
  const run = () => (item?.type === 'output' ? copyOutputValue(item, { status }) : item?.action.run(item));
  let chip;
  const openMenu = () => {
    chip.querySelector('.tc-chip-menu')?.remove();
    onSelect?.();
    const close = (focusChip = true) => {
      if (menu.isConnected) menu.remove();
      if (focusChip) chip.querySelector('.tc-file-chip-btn')?.focus();
    };
    const items = [
      item ? el('button', { type: 'button', role: 'menuitem', class: 'tc-chip-menu-item', text: actionLabel, onClick: () => { close(false); run(); } }) : null,
      onRemove ? el('button', { type: 'button', role: 'menuitem', class: 'tc-chip-menu-item', text: 'Remove', onClick: () => { close(false); onRemove(); } }) : null
    ].filter(Boolean);
    const menu = el('div', { class: 'tc-chip-menu tc-popover-surface', role: 'menu', 'aria-label': `@${m.label}` }, items);
    menu.addEventListener('keydown', (e) => {
      const i = items.indexOf(document.activeElement);
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus(); }
      else if (e.key === 'Tab') close(false);
    });
    menu.addEventListener('focusout', (e) => { if (!menu.contains(e.relatedTarget)) setTimeout(() => { if (menu.isConnected && !menu.contains(document.activeElement)) menu.remove(); }, 0); });
    chip.appendChild(menu);
    items[0]?.focus();
  };
  const activate = inBox ? openMenu : run;
  chip = ui.fileChip({
    name: `@${m.label}`,
    meta: inBox ? MENTION_KIND[m.type] : '',
    onRemove,
    ...(item || inBox ? { onActivate: activate, activateLabel: inBox ? `@${m.label}, ${what}: options` : `@${m.label}, ${what}: ${actionLabel.toLowerCase()}` } : {})
  });
  const btn = chip.querySelector('.tc-file-chip-btn');
  if (btn && inBox) btn.setAttribute('aria-haspopup', 'menu');
  // Long-press (touch) opens the menu.
  btn?.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return;
    btn._lp = setTimeout(() => { btn._lpFired = true; openMenu(); }, 500);
  });
  const cancel = () => clearTimeout(btn?._lp);
  btn?.addEventListener('pointerup', cancel);
  btn?.addEventListener('pointerleave', cancel);
  btn?.addEventListener('click', (e) => { if (btn._lpFired) { btn._lpFired = false; e.stopImmediatePropagation(); } }, true);
  return chip;
}

/**
 * "@" type-ahead and mention tokens for an Ask box. A mention is one unit in the text: Backspace after it (or Delete
 * before it) selects the whole "@label" first and removes it on the second press; arrows jump over it; deleting or
 * typing over a selection that touches it removes all of it. Returns { wrap, items(text), clear(), add(list), destroy() }
 * or null when Ask is off.
 */
function createMentionTray({ input, host }) {
  if (state.config?.aiEnabled === false) return null;
  let mentions = [];
  let selected = null;
  const listeners = new AbortController();
  const { signal } = listeners;
  const list = el('ul', { class: 'tc-attach-list tc-mention-list', 'aria-label': 'Mentioned in your question', hidden: true });
  const status = el('p', { class: 'tc-muted-sm tc-mention-status', role: 'status', hidden: true });
  const wrap = el('div', { class: 'tc-attach-tray tc-mention-tray' }, [list, status]);
  /** The "@query" being typed before the caret; never a mention that's already in the text. */
  const token = () => {
    const caret = input.selectionStart ?? input.value.length;
    const upto = input.value.slice(0, caret);
    const m = upto.match(/(^|\s)@([\w.\-]*)$/);
    if (!m) return null;
    const t = { q: m[2], start: upto.length - m[2].length - 1, end: upto.length };
    return spans().some((sp) => sp.start === t.start) ? null : t;
  };
  /** Where each mention's "@label" sits in the text now. */
  const spans = () => mentions.map((m) => {
    const start = input.value.indexOf(`@${m.label}`);
    return start < 0 ? null : { m, start, end: start + m.label.length + 1 };
  }).filter(Boolean);
  const setValue = (value, caret) => {
    input.value = value;
    input.setSelectionRange?.(caret, caret);
    input.dispatchEvent(new Event('input'));
  };
  const replaceToken = (t, text) => setValue(`${input.value.slice(0, t.start)}${text}${input.value.slice(t.end)}`, t.start + text.length);
  function draw() {
    list.replaceChildren(...mentions.map((m) => {
      const chip = mentionChip(m, { inBox: true, status, onRemove: () => remove(m), onSelect: () => { selected = m; const sp = spans().find((x) => x.m === m); if (sp) input.setSelectionRange(sp.start, sp.end); list.querySelectorAll('.tc-file-chip').forEach((c, i) => c.classList.toggle('is-selected', mentions[i] === m)); } });
      chip.classList.toggle('is-selected', selected === m);
      return chip;
    }));
    list.hidden = !mentions.length;
  }
  function remove(m) {
    const sp = spans().find((x) => x.m === m);
    mentions = mentions.filter((x) => x !== m);
    selected = null;
    if (sp) setValue(`${input.value.slice(0, sp.start)}${input.value.slice(sp.end).replace(/^ /, '')}`, sp.start);
    draw();
    ui.announce(`Removed mention ${m.label}.`);
    input.focus();
  }
  function select(sp) {
    selected = sp.m;
    input.setSelectionRange(sp.start, sp.end);
    draw();
    ui.announce(`@${sp.m.label} selected. Press again to remove it.`);
  }
  /** Delete the current selection, widened to whole mentions, and put `text` in its place. */
  function replaceSelection(text = '') {
    let a = input.selectionStart;
    let b = input.selectionEnd;
    const hitSpans = spans().filter((sp) => sp.start < b && sp.end > a || (a === b && sp.start < a && sp.end > a));
    for (const sp of hitSpans) { a = Math.min(a, sp.start); b = Math.max(b, sp.end); }
    mentions = mentions.filter((m) => !hitSpans.some((sp) => sp.m === m));
    selected = null;
    setValue(`${input.value.slice(0, a)}${text}${input.value.slice(b)}`, a + text.length);
    draw();
    if (hitSpans.length) ui.announce(`Removed mention ${hitSpans.map((sp) => sp.m.label).join(', ')}.`);
  }
  const ta = ui.typeahead({
    input,
    host,
    withActions: true,
    label: 'Mention a project, output, app, skill, person, shortcut or catalog item',
    // A secondary action keeps the question as typed, minus "@query".
    onAction: (item) => {
      noteMentionUse(`${item.type}:${item.id}`);
      const t = token();
      if (t) replaceToken(t, '');
      if (item.type === 'output') item.action = { ...item.action, run: (it) => copyOutputValue(it, { status }) };
    },
    onPick: (item) => {
      noteMentionUse(`${item.type}:${item.id}`);
      const label = String(item.text).replace(/^\//, '').replace(/\s+/g, '-');
      const t = token();
      if (!mentions.some((m) => m.type === item.type && m.id === item.id)) mentions.push({ type: item.type, id: item.id, label, kind: MENTION_KIND[item.type] });
      if (t) replaceToken(t, `@${label} `);
      draw();
      ui.announce(`Mentioned ${item.text}. Its details go to the assistant with this question.`);
    }
  });
  scrollFade(ta.element, { axis: 'y' });
  input.addEventListener('input', () => {
    const t = token();
    if (!t) ta.close();
    else {
      ta.resetActive();
      ta.update(mentionGroups(t.q), { empty: `Nothing called "@${t.q}" in this Workplane.` });
    }
    const before = mentions.length;
    mentions = mentions.filter((m) => input.value.includes(`@${m.label}`));
    if (mentions.length !== before) draw();
  }, { signal });
  input.addEventListener('keydown', (e) => {
    if (ta.isOpen() || e.altKey || e.metaKey || e.ctrlKey) return;
    const a = input.selectionStart;
    const b = input.selectionEnd;
    const all = spans();
    const exact = all.find((sp) => sp.start === a && sp.end === b);
    if (e.key === 'Backspace' || e.key === 'Delete') {
      if (exact) { e.preventDefault(); replaceSelection(''); return; }
      if (a !== b) {
        if (all.some((sp) => sp.start < b && sp.end > a)) { e.preventDefault(); replaceSelection(''); }
        return;
      }
      const sp = e.key === 'Backspace' ? all.find((x) => x.end === a) : all.find((x) => x.start === a);
      if (sp) { e.preventDefault(); select(sp); }
      return;
    }
    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.shiftKey && a === b) {
      const sp = e.key === 'ArrowLeft' ? all.find((x) => x.end === a) : all.find((x) => x.start === a);
      if (sp) { e.preventDefault(); const to = e.key === 'ArrowLeft' ? sp.start : sp.end; input.setSelectionRange(to, to); }
    }
    if (selected) { selected = null; draw(); }
  }, { signal });
  // Typing, pasting or cutting over (or inside) a mention replaces the whole mention, never part of it.
  input.addEventListener('beforeinput', (e) => {
    const a = input.selectionStart;
    const b = input.selectionEnd;
    const touches = spans().some((sp) => (sp.start < b && sp.end > a) || (a === b && sp.start < a && sp.end > a));
    if (!touches) return;
    e.preventDefault();
    const text = e.inputType === 'insertFromPaste' ? e.dataTransfer?.getData('text/plain') || '' : e.inputType.startsWith('insert') ? e.data || '' : '';
    replaceSelection(text);
  }, { signal });
  // A click inside "@label" puts the caret after it.
  input.addEventListener('click', () => {
    const a = input.selectionStart;
    if (a !== input.selectionEnd) return;
    const sp = spans().find((x) => x.start < a && x.end > a);
    if (sp) input.setSelectionRange(sp.end, sp.end);
  }, { signal });
  return {
    wrap,
    /** Mentions still named in `text` (the question being sent; by default what's in the box). */
    items: (text = input.value) => mentions.filter((m) => String(text).includes(`@${m.label}`)).map(({ type, id, label }) => ({ type, id, label })),
    clear() {
      mentions = [];
      selected = null;
      draw();
    },
    add(list) {
      for (const m of list || []) if (MENTION_KIND[m.type]) mentions.push({ ...m, kind: MENTION_KIND[m.type] });
      draw();
    },
    destroy() {
      listeners.abort();
      ta.close();
      ta.element.remove();
      wrap.remove();
    }
  };
}

/** Ask attachments are on: Ask is on and the Admin (or Platform Team) hasn't turned attachments off. */
function attachmentsOn() {
  return state.config?.aiEnabled !== false && state.config?.aiAttachments !== false;
}

const ATTACH_DEFAULT_PROMPT = 'Explain the attached file and flag anything that needs attention.';

/**
 * Text attachments for an Ask box: a paperclip button, paste (large text becomes "Pasted text.txt") and drag-and-drop
 * onto `dropTarget`. Files are read in the browser and sent with one question; the server masks secrets, trims long
 * files and never stores them. Returns { button, list, items(), clear(), add(list) } or null when attachments are off.
 */
function createAttachmentTray({ input, dropTarget, onChange = () => {} }) {
  if (!attachmentsOn()) return null;
  let items = [];
  let preview = null;
  let previewSeq = 0;
  const listeners = new AbortController();
  const { signal } = listeners;
  const fileInput = el('input', { type: 'file', multiple: true, accept: ATTACHMENT_EXTENSIONS.join(','), class: 'tc-sr-only', tabindex: '-1', 'aria-hidden': 'true' });
  const button = el('button', {
    type: 'button',
    class: 'tc-chat-icon-btn tc-attach-btn',
    'aria-label': `Attach text files (up to ${MAX_ATTACHMENTS}, ${formatBytes(200 * 1024)} each)`,
    title: `Attach a log, plan or config (${ATTACHMENT_EXTENSIONS.join(' ')}). Secrets are masked; nothing is stored.`,
    onClick: () => fileInput.click()
  });
  button.innerHTML = '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" focusable="false"><path d="M14.5 9.5l-5.6 5.6a3.5 3.5 0 0 1-5-5l6.4-6.4a2.3 2.3 0 0 1 3.3 3.3l-6.3 6.3a1.1 1.1 0 0 1-1.6-1.6l5.6-5.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const list = el('ul', { class: 'tc-attach-list', 'aria-label': 'Attached files', hidden: true });
  const summary = el('p', { class: 'tc-muted-sm tc-attach-summary', hidden: true });
  const wrap = el('div', { class: 'tc-attach-tray' }, [list, summary, fileInput]);

  function uniqueName(name) {
    if (!items.some((i) => i.name === name)) return name;
    const dot = name.lastIndexOf('.');
    for (let n = 2; ; n += 1) {
      const next = `${name.slice(0, dot)} ${n}${name.slice(dot)}`;
      if (!items.some((i) => i.name === next)) return next;
    }
  }

  function draw() {
    list.replaceChildren(
      ...items.map((it) => {
        const p = preview?.items?.find((x) => x.name === it.name);
        const bits = [];
        if (p?.masked) bits.push(`${p.masked} masked`);
        if (p?.trimmed) bits.push(`trimmed to ${p.keptLines} lines`);
        if (p?.tokens) bits.push(`~${p.tokens.toLocaleString('en-US')} tokens`);
        return ui.fileChip({ name: it.name, meta: formatBytes(it.size), detail: bits.join(' · '), onRemove: () => remove(it.name) });
      })
    );
    list.hidden = !items.length;
    let text = '';
    let warn = false;
    if (items.length && preview) {
      text = [...(preview.notes || []), `About ${preview.estimate.toLocaleString('en-US')} tokens for this question; ${preview.left.toLocaleString('en-US')} left this month.`].join('. ');
      warn = !preview.fits;
      if (warn) text += ' That’s more than you have left: remove a file or paste only the part that matters.';
    } else if (items.length) text = 'Checking attachments…';
    summary.textContent = text;
    summary.hidden = !text;
    summary.classList.toggle('is-warning', warn);
    onChange(items.length);
  }

  async function refreshPreview() {
    const seq = ++previewSeq;
    preview = null;
    draw();
    if (!items.length) return;
    try {
      const res = await api('/api/chat/attachments', { method: 'POST', body: JSON.stringify({ attachments: items.map(({ name, text }) => ({ name, text })) }) });
      if (seq !== previewSeq) return;
      preview = res;
      draw();
      if (res.masked) ui.announce(`Masked ${res.masked} secret${res.masked === 1 ? '' : 's'} in your attachments.`);
    } catch (err) {
      if (seq !== previewSeq) return;
      summary.textContent = err.message;
      summary.hidden = false;
      summary.classList.add('is-warning');
    }
  }

  function addText(name, text) {
    const problem = attachmentProblem(name, utf8Bytes(text), items.length);
    if (problem) {
      showToast(problem);
      ui.announce(problem);
      return false;
    }
    if (text.includes('\u0000')) {
      showToast(`${name} looks like a binary file; attach text files only.`);
      return false;
    }
    const finalName = uniqueName(name);
    items.push({ name: finalName, text, size: utf8Bytes(text) });
    ui.announce(`Attached ${finalName}. ${items.length} of ${MAX_ATTACHMENTS} files.`);
    return true;
  }

  async function addFiles(files) {
    let added = false;
    for (const f of Array.from(files || [])) {
      const problem = attachmentProblem(f.name, f.size, items.length);
      if (problem) {
        showToast(problem);
        ui.announce(problem);
        continue;
      }
      added = addText(f.name, await f.text()) || added;
    }
    if (added) refreshPreview();
  }

  function remove(name) {
    items = items.filter((i) => i.name !== name);
    ui.announce(`Removed ${name}.`);
    refreshPreview();
    input.focus();
  }

  fileInput.addEventListener('change', () => {
    addFiles(fileInput.files);
    fileInput.value = '';
  });
  input.addEventListener('paste', (e) => {
    const dt = e.clipboardData;
    if (dt?.files?.length) {
      e.preventDefault();
      addFiles(dt.files);
      return;
    }
    const text = dt?.getData('text/plain') || '';
    if (!isLargePaste(text)) return;
    e.preventDefault();
    if (addText(PASTED_NAME, text)) {
      showToast('Long paste added as an attachment. Type your question about it.');
      refreshPreview();
    }
  }, { signal });
  const hasFiles = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');
  dropTarget.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dropTarget.classList.add('is-dragover');
  }, { signal });
  dropTarget.addEventListener('dragleave', (e) => {
    if (!dropTarget.contains(e.relatedTarget)) dropTarget.classList.remove('is-dragover');
  }, { signal });
  dropTarget.addEventListener('drop', (e) => {
    dropTarget.classList.remove('is-dragover');
    if (!hasFiles(e)) return;
    e.preventDefault();
    addFiles(e.dataTransfer.files);
  }, { signal });

  return {
    button,
    wrap,
    items: () => items.map(({ name, text, size }) => ({ name, text, size })),
    fits: () => !preview || preview.fits !== false,
    destroy() {
      listeners.abort();
      button.remove();
      wrap.remove();
    },
    clear() {
      items = [];
      preview = null;
      previewSeq += 1;
      draw();
    },
    add(list, { check = true } = {}) {
      for (const it of list || []) addText(it.name, it.text);
      if (check) refreshPreview();
      else draw();
    }
  };
}

function createDictationButton(input, { className = 'tc-chat-icon-btn' } = {}) {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) return null;
  const btn = el('button', { type: 'button', class: className, 'aria-pressed': 'false', 'aria-label': 'Dictate your question', title: 'Dictate your question' });
  btn.innerHTML = '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" focusable="false"><rect x="7" y="2.5" width="6" height="10" rx="3" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M4.5 9.5a5.5 5.5 0 0 0 11 0M10 15v2.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
  let recognizer = null;
  btn.addEventListener('click', () => {
    if (recognizer) {
      recognizer.stop();
      return;
    }
    let seen = false;
    try { seen = localStorage.getItem(VOICE_NOTICE_KEY) === '1'; } catch { /* private mode */ }
    if (!seen) {
      showToast("Voice input uses your browser's speech recognition; Chrome and some others send the audio to their own speech service. Press the mic again to start.");
      try { localStorage.setItem(VOICE_NOTICE_KEY, '1'); } catch { /* private mode */ }
      return;
    }
    const base = input.value.trim();
    recognizer = new Recognition();
    recognizer.lang = document.documentElement.lang || navigator.language || 'en-US';
    recognizer.interimResults = true;
    recognizer.continuous = true;
    recognizer.onresult = (ev) => {
      let text = '';
      for (let i = 0; i < ev.results.length; i += 1) text += ev.results[i][0].transcript;
      input.value = [base, text.trim()].filter(Boolean).join(' ');
      input.dispatchEvent(new Event('input'));
    };
    recognizer.onerror = (ev) => {
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') showError('Microphone access was blocked. Allow it for this site in your browser to dictate.');
      else if (ev.error !== 'aborted' && ev.error !== 'no-speech') showError(`Dictation stopped (${ev.error}).`);
    };
    recognizer.onend = () => {
      recognizer = null;
      btn.setAttribute('aria-pressed', 'false');
      btn.classList.remove('is-recording');
      btn.setAttribute('aria-label', 'Dictate your question');
      input.focus();
    };
    btn.setAttribute('aria-pressed', 'true');
    btn.classList.add('is-recording');
    btn.setAttribute('aria-label', 'Stop dictation');
    recognizer.start();
  });
  return btn;
}

/* Team skills in Ask: "/name" runs a skill, and the picker lists the enabled ones. */
function enabledSkills() {
  return (Array.isArray(state.skills) ? state.skills : []).filter((s) => s.enabled);
}

/** Unseen change count shown on the Catch me up skill pill until the user runs the skill. */
function catchUpCount() {
  if (state.caughtUp) return 0;
  return Math.max(0, Number(state.seen?.newEvents || 0));
}

function catchUpCountLabel(n) {
  return `${n} change${n === 1 ? '' : 's'}`;
}

/**
 * True when the Catch me up pill should rest: the person's last catch-up is known and nothing changed since. Typing
 * /catch-me-up still runs it (the server answers "Nothing new since <date>" at $0).
 */
function catchUpIdle() {
  return catchUpCount() === 0 && Boolean(state.caughtUp || state.seen?.lastSeenAt);
}

function catchUpIdleText() {
  const at = state.seen?.lastSeenAt ? new Date(state.seen.lastSeenAt) : null;
  const when = at && !Number.isNaN(at.getTime()) ? at.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'your last catch-up';
  return `You're all caught up — nothing new since ${when}`;
}

/** Rest or wake a Catch me up pill: aria-disabled (still focusable, not clickable), muted, with an all-caught-up label. */
function paintCatchUpPill(pill, label, countText) {
  const idle = catchUpIdle();
  pill.classList.toggle('is-inactive', idle);
  // The accessible name is the visible text plus a screen-reader-only tail (WCAG 2.5.3: the label is in the name).
  const tail = pill.querySelector('.tc-sr-only') || pill.appendChild(el('span', { class: 'tc-sr-only' }));
  if (idle) {
    pill.setAttribute('aria-disabled', 'true');
    tail.textContent = `: ${catchUpIdleText()}`;
    pill.title = catchUpIdleText();
  } else {
    pill.removeAttribute('aria-disabled');
    tail.textContent = '';
    pill.title = pill.dataset.summary || 'Run the catch-me-up skill';
  }
}

/** A skill pill: its button text on top and the /command under it (just the command when there's no label). */
function skillPill(sk, attrs = {}) {
  const label = skillLabel(sk.name);
  const isCatchUp = sk.name === 'catch-me-up';
  const count = isCatchUp ? catchUpCount() : 0;
  const countText = isCatchUp ? catchUpCountLabel(count) : '';
  const topRow = isCatchUp
    ? el('span', { class: 'tc-skill-chip-head' }, [
        el('span', { class: 'tc-skill-chip-label', text: label || 'Catch me up' }),
        el('span', {
          class: `tc-skill-chip-badge${count > 0 ? ' is-unread' : ''}`,
          'data-catchup-badge': '1',
          text: countText
        })
      ])
    : label
      ? el('span', { class: 'tc-skill-chip-label', text: label })
      : null;
  // No aria-label: the name is the visible label and /command, so speech users can say what they see (WCAG 2.5.3).
  const pill = el('button', {
    type: 'button',
    class: `tc-suggest-chip tc-skill-chip${label || isCatchUp ? ' has-label' : ''}`,
    title: sk.summary || `Run the ${sk.name} skill`,
    ...attrs
  }, [
    topRow,
    el('span', { class: 'tc-skill-chip-cmd', text: `/${sk.name}` })
  ]);
  if (isCatchUp) {
    pill.dataset.summary = sk.summary || '';
    paintCatchUpPill(pill, label || 'Catch me up', countText);
    // A resting pill ignores clicks (capture phase, before any row or pill handler).
    pill.addEventListener('click', (e) => {
      if (pill.getAttribute('aria-disabled') === 'true') {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    }, true);
  }
  return pill;
}

/** The button text for a skill (Admin-set in Customize, else the SKILL.md button_label), or '' to show its slash name. */
function skillLabel(name) {
  const custom = String(state.config?.skillLabels?.[name] || '').trim();
  if (custom) return custom;
  return String((state.skills || []).find((s) => s.name === name)?.buttonLabel || '').trim();
}

/** True when the AI model can't answer right now (turned off, or this month's allowance is used up). */
function askUnavailable() {
  return state.config?.aiEnabled === false || state.aiUsage?.aiEnabled === false || Boolean(state.aiUsage?.blocked);
}

/** Skills with a $0 fallback (fallback_mode event_list or raw_cleanup, or steps) still run while Ask is unavailable. */
function hasFallback(sk) {
  return sk?.fallbackMode === 'event_list' || sk?.fallbackMode === 'raw_cleanup' || sk?.fallbackMode === 'card_form' || Boolean(sk?.cards?.length) || (Array.isArray(sk?.steps) && sk.steps.length > 1);
}

/** The team's skill order set by an Admin, or [] for the default. */
function teamSkillOrder() {
  return Array.isArray(state.config?.skillOrder) ? state.config.skillOrder : [];
}

/** Run a skill from its button: raw_cleanup skills need the person's text first, so they prefill the box instead. */
const NETWORK_ERROR_TEXT = 'Couldn’t reach Workplane. Check your connection and try again.';

/** True when a request never got a response (offline, DNS, connection reset): fetch throws without a status. */
function isNetworkError(err) {
  return Boolean(err) && !err.status && (err.name === 'TypeError' || /failed to fetch|networkerror|load failed|network request failed/i.test(String(err.message || '')));
}

/** Ask's POST /api/chat, retried once, quietly, when the request never reached Workplane. */
async function askApi(body, { wait = 800 } = {}) {
  const send = () => api('/api/chat', { method: 'POST', body: JSON.stringify(body) });
  try {
    return await send();
  } catch (err) {
    if (!isNetworkError(err)) throw err;
    await new Promise((r) => setTimeout(r, wait));
    return send();
  }
}

/**
 * What a skill must ask for before it can run, as the assistant's question, or '' when it runs straight away:
 * rough-notes skills (fallback_mode raw_cleanup) and skills with required `inputs:`.
 */
function skillInputQuestion(sk) {
  if (!sk) return '';
  if (sk.fallbackMode === 'raw_cleanup') return 'Paste your rough notes (or attach a file) and I’ll format them.';
  const first = (sk.inputs || []).find((it) => it.required);
  return first ? `${first.description.replace(/[.\s]+$/, '')}? Type it below (or attach a file) and I’ll run ${skillLabel(sk.name) || `/${sk.name}`}.` : '';
}

/**
 * A skill button: opens Ask and runs the skill at once. A skill that needs input first shows its question as an
 * assistant message and focuses the box; the next message runs the skill with it.
 */
function runSkillFromButton(name, { send = null, ask = null } = {}) {
  const sk = enabledSkills().find((s) => s.name === name);
  const question = skillInputQuestion(sk);
  if (question) {
    if (ask) ask(name, question);
    else openChatDrawer('', { askSkill: { name, question } });
    return;
  }
  if (send) send(`/${name}`);
  else openChatDrawer(`/${name}`);
}

/** { skill, args } when text is "/skill-name [args]" for an enabled skill, otherwise null. */
function parseSkillCommand(text) {
  const m = String(text || '').trim().match(/^\/([a-z0-9][a-z0-9-]*)(?:\s+([\s\S]*))?$/i);
  if (!m) return null;
  const skill = enabledSkills().find((s) => s.name === m[1].toLowerCase());
  return skill ? { skill: skill.name, args: (m[2] || '').trim() } : null;
}

async function loadSkills() {
  try {
    state.skills = (await api('/api/skills')).skills || [];
  } catch {
    state.skills = [];
  }
}

/**
 * Show a keyboard-navigable skill list under `input` while its value is "/" plus a partial name (the shared
 * ui.typeahead). Choosing a skill (Enter, Tab or click) calls onRun(name) at once. Admins also get "+ Add a team skill".
 */
function attachSkillPicker(input, onRun, onCard = null) {
  const host = input.closest('.tc-skill-picker-host') || input.parentElement;
  const ta = ui.typeahead({ input, host, label: 'Team skills', onPick: (item) => item.run() });
  scrollFade(ta.element, { axis: 'y' });
  const clearInput = () => {
    input.value = '';
    input.dispatchEvent(new Event('input'));
  };
  const update = () => {
    const m = input.value.match(/^\/([a-z0-9-]*)$/i);
    if (!m) return ta.close();
    const q = m[1].toLowerCase();
    const skills = enabledSkills();
    const items = skills
      .filter((sk) => sk.name.includes(q) || skillLabel(sk.name).toLowerCase().includes(q))
      .sort((a, b) => Number(!a.name.startsWith(q)) - Number(!b.name.startsWith(q)))
      .map((sk) => {
        const label = skillLabel(sk.name);
        return { text: label || `/${sk.name}`, tag: label ? `/${sk.name}` : '', secondary: sk.summary || '', run: () => { clearInput(); onRun(sk.name); } };
      });
    // Cards, from Workplane's own data: no tokens, so they work while AI answers are paused too.
    const cardItems = cardMenuItems(q, (name) => { clearInput(); (onCard || ((n) => openChatDrawer('', { card: n })))(name); }, () => { clearInput(); openCardsPanel(); });
    // Whoever can add team skills (Admins) gets "Add a team skill" (/add-skill) in the slash menu.
    if (isAdmin() && (items.length || !q || 'add-skill'.startsWith(q))) {
      const typedSlug = q && !'add-skill'.startsWith(q) ? q : '';
      items.push({ text: '+ Add a team skill', tag: '/add-skill', secondary: 'Write a playbook your team and its agents can run', className: 'tc-skill-option-add', run: () => { clearInput(); openConnectAiDrawer('skills', { openAddSkill: true, initialName: typedSlug }); } });
    }
    ta.update([{ items }, ...(cardItems.length ? [{ label: 'Cards', items: cardItems }] : [])], { empty: skills.length ? `No skill matches "/${q}"` : 'No team skills are turned on yet. Admins add them in Work with AI → Skills.' });
  };
  input.addEventListener('input', () => { ta.resetActive(); update(); });
}

/**
 * The skills shown as pills in Ask, in order. Starter skills appear only when they fit the account
 * (an empty workspace gets "Deploy our first project", not "What needs attention?"); any other enabled skill always shows.
 */
const PILL_FIT_RULES = { 'what-needs-attention': 1, 'deploy-first-project': 1, 'summarize-projects': 1, 'set-up-workspace': 1 };
const PILL_ORDER = ['catch-me-up', 'what-needs-attention', 'deploy-first-project', 'summarize-projects', 'set-up-workspace', 'connect-coding-agent'];
function pillSkills() {
  const projects = Array.isArray(state.projects) ? state.projects : [];
  const hasAlerts = (state.status?.blocks || []).some((b) => b.tone === 'red' || b.tone === 'yellow');
  const hasNotes = !state.notes?.sample && Boolean(String(state.notes?.markdown || '').trim());
  const hasApps = (state.config?.apps || []).some((a) => normalizeVisibility(a.visibility) === 'included');
  const fits = {
    'what-needs-attention': hasAlerts,
    'deploy-first-project': projects.length === 0,
    'summarize-projects': projects.length > 0,
    'set-up-workspace': isAdmin() && (!hasNotes || !hasApps)
  };
  const rank = (name) => (PILL_ORDER.includes(name) ? PILL_ORDER.indexOf(name) : PILL_ORDER.length);
  const unavailable = askUnavailable();
  const list = enabledSkills()
    .filter((sk) => sk.showInChatBox !== false && fits[sk.name] !== false)
    .filter((sk) => !unavailable || hasFallback(sk));
  // An Admin's order (Work with AI → Skills) is the team default; the server already lists skills in it.
  if (teamSkillOrder().length) return list;
  return list.sort((a, b) => rank(a.name) - rank(b.name) || (skillLabel(a.name) || a.name).localeCompare(skillLabel(b.name) || b.name));
}

/** True on narrow screens (under 744px), where the Ask placeholders use their short form so they don't truncate. */
function narrowPlaceholder() {
  return typeof matchMedia === 'function' && matchMedia('(max-width: 743px)').matches;
}

/** The hero Ask box: its long placeholder on wider screens, the short one (data-placeholder-short) on narrow ones. */
function syncAskPlaceholder() {
  const hero = $('tc-hero-input');
  if (!hero) return;
  if (!hero.dataset.placeholderLong) hero.dataset.placeholderLong = hero.placeholder;
  if (askUnavailable()) {
    // AI answers are paused, but @ search, skills with a $0 fallback and (allowance used up) answers without AI still work: say so before Send.
    hero.placeholder = narrowPlaceholder() ? ASK_OUT_PLACEHOLDER_SHORT : state.config?.aiEnabled === false || state.aiUsage?.aiEnabled === false ? ASK_OFF_PLACEHOLDER : state.config?.cards?.enabled === false ? ASK_OUT_NO_CARDS : ASK_OUT_PLACEHOLDER;
    return;
  }
  hero.placeholder = narrowPlaceholder() ? hero.dataset.placeholderShort || hero.dataset.placeholderLong : hero.dataset.placeholderLong;
}
const ASK_OUT_PLACEHOLDER = 'Ask which projects failed, use @ or / skills. AI is back next month';
const ASK_OUT_NO_CARDS = 'Search with @ or run / skills. AI is back next month';
const ASK_OFF_PLACEHOLDER = 'Search with @ or run / skills. AI answers are turned off';
const ASK_OUT_PLACEHOLDER_SHORT = 'Search with @ or run / skills';
if (typeof matchMedia === 'function') {
  matchMedia('(max-width: 743px)').addEventListener?.('change', syncAskPlaceholder);
  queueMicrotask(syncAskPlaceholder);
}

/** Edge fades on a sideways scroller (ui.scrollFade, axis x). */
const updateScrollFade = (row) => scrollFade(row, { axis: 'x' });

/** Who can manage team skills (the same rule as "Add a team skill" in the slash menu): Admins. */
const canManageSkills = () => isAdmin();

/** The last chip in a skill row for people who can manage skills: a ghost chip that opens Work with AI → Team skills. */
function manageSkillsChip(onBefore = null) {
  return el('button', {
    type: 'button',
    class: 'tc-suggest-chip tc-skill-chip tc-skill-chip-manage',
    'data-manage-skills': '1',
    title: 'Manage team skills in Work with AI',
    'aria-label': 'Manage skills: open Work with AI, team skills',
    onClick: (e) => {
      e.stopPropagation();
      onBefore?.();
      openConnectAiDrawer('team');
    }
  }, [iconSpan(UI_ICONS.settings, 'tc-skill-chip-icon'), el('span', { class: 'tc-skill-chip-label', text: 'Manage skills' })]);
}

function renderHeroChips() {
  const row = $('tc-hero-chips');
  if (!row) return;
  row.textContent = '';
  for (const s of pillSkills()) {
    row.appendChild(skillPill(s, { 'data-skill': s.name }));
  }
  // Last in the row, so the scroll fades count it like any other chip.
  if (canManageSkills()) row.appendChild(manageSkillsChip());
  updateScrollFade(row);
  renderCatchUpNudge();
}

function renderStatusPulse() {
  const stack = $('tc-status-stack');
  stack.textContent = '';
  if (!stack.classList.contains('tc-drawer-status')) requestAnimationFrame(() => ui.scrollArea(stack));
  renderStatusScope();
  renderHeroChips();

  const blocks = state.status?.blocks || [];
  for (const b of blocks) {
    const toneClass = `tone-${b.tone || 'green'}`;
    const body = el('span', { class: 'tc-status-body' }, [
      el('span', { class: 'tc-status-badge', text: b.badge || '', ...(b.ariaLabel ? { 'aria-label': b.ariaLabel } : {}) }),
      b.text ? el('span', { class: 'tc-status-text', text: b.detail ? `${b.text} · ${b.detail}` : b.text }) : null
    ]);
    if (b.actionType === 'extend' && b.projectId) {
      // "Self-destructs in 1h 40m" + Extend: the block opens the project; the button extends the timer.
      const row = el('div', { class: `tc-status-block ${toneClass} tc-status-split` }, [
        el('button', { type: 'button', class: 'tc-status-open', onClick: () => openProjectOutputsDrawer(b.projectId) }, [el('span', { class: 'tc-status-dot', 'aria-hidden': 'true' }), body]),
        extendButton(b)
      ]);
      stack.appendChild(row);
      continue;
    }
    if (b.id === 'no-projects') {
      stack.appendChild(el('div', { class: 'tc-status-block tone-neutral tc-status-split', 'data-no-projects': '1' }, [
        el('span', { class: 'tc-status-dot', 'aria-hidden': 'true' }),
        body,
        ...(canStartProject() ? [el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs', text: 'Start a project', onClick: () => openNewProjectDrawer('team') })] : [])
      ]));
      continue;
    }
    if (b.actionType === 'agent-requests' || b.actionType === 'notifications') {
      stack.appendChild(el('button', { type: 'button', class: `tc-status-block ${toneClass}`, onClick: () => (b.actionType === 'notifications' ? openSettingsDrawer('notifications') : openAgentRequestsDrawer()) }, [
        el('span', { class: 'tc-status-dot', 'aria-hidden': 'true' }),
        body,
        el('span', { class: 'tc-status-arrow', 'aria-hidden': 'true', text: '›' })
      ]));
      continue;
    }
    if (b.actionType === 'outputs' && b.projectId) {
      // The block opens the project's details, where the Architecture section holds the live diagram.
      stack.appendChild(el('div', { class: `tc-status-block ${toneClass}` }, [
        el('button', { type: 'button', class: 'tc-status-open', onClick: () => openProjectOutputsDrawer(b.projectId) }, [el('span', { class: 'tc-status-dot', 'aria-hidden': 'true' }), body])
      ]));
    } else {
      const link = createExternalLink(b.url || 'https://cloud.ibm.com/status', null, {
        className: `tc-status-block ${toneClass}`
      });
      link.append(
        el('span', { class: 'tc-status-dot', 'aria-hidden': 'true' }),
        body,
        el('span', { class: 'tc-status-arrow', 'aria-hidden': 'true', text: '↗' })
      );
      stack.appendChild(link);
    }
  }
  stack.appendChild(el('div', { id: 'tc-pulse-work', class: 'tc-pulse-work' }));
  renderPulseWork();
  // All clear (or nothing to report): say what status pulse watches and when it checks again.
  if (blocks.length && blocks.every((b) => b.id === 'all-healthy')) stack.appendChild(emptyView('status'));
  scrollFade(stack, { axis: 'y' });
}

/**
 * What's in progress, as one quiet row below everything that needs attention (several fold into one), then what this
 * person's deploys just finished. Built from the same projects as the tiles, and never part of the pulse's counts, Ask,
 * agents' get_urgent_status or notifications.
 */
/** Admins can always add a template first; a member needs one in the team catalog to start from. */
const canStartProject = () => isAdmin() || !state.catalog || (state.catalog.privateOfferings || []).some((o) => o.deployable !== false);
let pulseWorkTimer = null;
let pulseWorkOpen = false;
function renderPulseWork() {
  const host = $('tc-pulse-work');
  if (!host) return;
  const imports = (state.catalog?.privateOfferings || []).filter((d) => d.importState === 'importing').map((d) => ({ id: d.id, label: d.label }));
  const { running, done, summary } = pulseWork(state.projects, { imports: workStale() ? [] : imports, admin: isAdmin(), sinceOf, offline: workStale() });
  // The first project is on its way: the page knows before the pulse does.
  const none = host.parentElement?.querySelector('[data-no-projects]');
  if (none) none.hidden = Boolean(state.projects?.length);
  clearTimeout(pulseWorkTimer);
  if (done.length) pulseWorkTimer = setTimeout(renderPulseWork, Math.max(1000, Math.min(...done.map((d) => d.leavesInMs))));
  const sig = JSON.stringify([running, done.map((d) => d.id), summary]);
  if (host.dataset.sig === sig) return;
  const active = host.contains(document.activeElement) ? document.activeElement : null;
  const focused = active && (active.dataset.workId || 'toggle');
  host.dataset.sig = sig;
  const openWork = (w) => (w.kind === 'import' ? openNewProjectDrawer('team') : w.pending ? openNewProjectDrawer('team') : openProjectOutputsDrawer(w.id));
  const row = (w, { mark = true, badge = '' } = {}) => el('button', { type: 'button', class: 'tc-status-open', 'data-work-id': w.id, onClick: () => openWork(w) }, [
    mark ? ui.workMark({ className: 'tc-status-dot' }) : el('span', { class: 'tc-status-dot', 'aria-hidden': 'true' }),
    el('span', { class: 'tc-status-body' }, [badge ? el('span', { class: 'tc-status-badge', text: badge }) : null, el('span', { class: 'tc-status-text', text: w.text })])
  ]);
  const nodes = [];
  if (running.length === 1) nodes.push(el('div', { class: 'tc-status-block tone-neutral' }, [row(running[0], { badge: 'In progress' })]));
  else if (running.length) {
    nodes.push(disclosure({
      className: 'tc-status-block tone-neutral tc-work-group',
      open: pulseWorkOpen,
      onToggle: (o) => { pulseWorkOpen = o; },
      head: [ui.workMark({ className: 'tc-status-dot' }), el('span', { class: 'tc-status-body' }, [el('span', { class: 'tc-status-badge', text: 'In progress' }), el('span', { class: 'tc-status-text', text: summary })])],
      body: running.map((w) => row(w))
    }));
  }
  for (const d of done) nodes.push(el('div', { class: 'tc-status-block tone-green' }, [row(d, { mark: false, badge: 'Deployed' })]));
  host.replaceChildren(...nodes);
  if (focused) ([...host.querySelectorAll('[data-work-id]')].find((n) => n.dataset.workId === focused) || host.querySelector('button'))?.focus({ preventScroll: true });
}

/**
 * Extend +24h, capped up front by the team's longest timer: "Extend +6h" when less than a day is left under the cap,
 * disabled with the reason once the timer is already at the maximum. The server still enforces it.
 */
function extendButton(b) {
  const hours = Number.isFinite(b.extendHours) ? b.extendHours : 24;
  const capped = hours < 24;
  const atMax = hours <= 0;
  const max = Number(b.maxTtlHours) ? formatHours(b.maxTtlHours) : '';
  const maxNote = max ? ' (' + max + ')' : '';
  return el('button', {
    type: 'button',
    class: 'tc-pill-cta tc-btn-xs',
    text: 'Extend',
    title: atMax ? `Already at your team's longest timer${maxNote}` : `Adds ${hours} hours${capped ? ", capped at your team's longest timer" + maxNote : ''}`,
    // The name starts with the visible text (WCAG 2.5.3), then spells it out.
    'aria-label': atMax ? `Extend: already at your team's longest timer${max ? ` of ${max}` : ''}` : `Extend: add ${hours} hours to the timer${capped ? ', capped by your team' : ''}`,
    disabled: atMax || isInFlight(`extend:${b.projectId}`),
    onClick: (ev) => extendSelfDestruct(b.projectId, ev.currentTarget, hours)
  });
}

/** Deploy a draft (or retry a failed deploy) through Workplane: members are Viewers in IBM Cloud Projects. */
async function deployFromWorkplane(projectId, control, ownerEmail) {
  return optimistic({
    key: `deploy:${projectId}`,
    control,
    apply: () => {
      deployErrors.delete(projectId);
      refreshDeployNote(projectId);
      return () => {};
    },
    request: () => api(`/api/projects/${encodeURIComponent(projectId)}/deploy`, { method: 'POST', body: JSON.stringify(ownerEmail === undefined ? {} : { ownerEmail }) }),
    reconcile: (resp) => {
      closeProjectStatusPopover();
      state.projects = (state.projects || []).map((p) => (p.id === projectId ? { ...p, ...resp.project, owner: p.owner, receivedAt: performance.now() } : p));
      projectsChanged += 1;
      renderProjects();
      watchDeploys({ started: true });
      if (resp.warning) showError(resp.warning);
    },
    onFailure: (err) => {
      deployErrors.set(projectId, err);
      refreshDeployNote(projectId);
    },
    failToast: 'Deploy didn’t start. The reason is next to the Deploy button.',
    saved: 'Deploy started. The project tile shows progress.'
  });
}

/**
 * Deploy on a project: when the template asks for an owner nobody set, the person deploying sees whose it will be
 * (the project's owner, also when an Admin deploys it for them) and can change it first. When its self-destruct timer
 * ran out, they see when the new one ends. Otherwise it deploys at once.
 */
async function askOwnerThenDeploy(proj, control) {
  const group = control.closest('.tc-btn-group, .tc-error-note-actions') || control;
  const shown = group.nextElementSibling;
  if (shown?.classList.contains('tc-owner-confirm')) return shown.querySelector('input, button')?.focus();
  deployErrors.delete(proj.id);
  control.disabled = true;
  let owner;
  try {
    owner = await api(`/api/projects/${encodeURIComponent(proj.id)}/deploy-owner`);
  } catch (err) {
    deployErrors.set(proj.id, err);
    refreshDeployNote(proj.id);
    return;
  } finally {
    control.disabled = false;
  }
  if (!owner?.needed && !owner?.timer) return deployFromWorkplane(proj.id, control);
  const input = el('input', { type: 'email', id: 'tc-draft-owner', class: 'tc-input', value: owner.email || '', readonly: owner.canChange ? undefined : true, autocomplete: 'off', 'aria-describedby': 'tc-draft-owner-help' });
  const close = () => {
    box.remove();
    group.hidden = false;
    control.focus();
  };
  const box = el('form', {
    class: 'tc-deploy-confirm tc-owner-confirm',
    'aria-label': `Deploy ${proj.name}`,
    onSubmit: (ev) => {
      ev.preventDefault();
      deployFromWorkplane(proj.id, ev.submitter || control, owner.needed && owner.canChange ? input.value.trim() : undefined);
    },
    onKeydown: (ev) => {
      if (ev.key !== 'Escape') return;
      ev.stopPropagation();
      close();
    }
  }, [
    ...(owner.needed ? [
      el('label', { class: 'tc-label', for: 'tc-draft-owner', text: 'Owner email' }),
      input,
      el('p', { id: 'tc-draft-owner-help', class: 'tc-muted-sm', text: owner.canChange ? 'Who signs in first as the owner of what this deploys. People with access to the project in IBM Cloud Projects can see it.' : 'Who owns what this deploys. Set by your team catalog.' })
    ] : []),
    owner.timer ? el('p', { class: 'tc-deploy-summary', text: `Its self-destruct timer ran out, so a new one starts. It self-destructs ${new Date(owner.timer.expiresAt).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.` }) : null,
    el('div', { class: 'tc-btn-group' }, [
      el('button', { type: 'submit', class: 'tc-pill-cta tc-btn-xs', text: 'Deploy' }),
      el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs', text: 'Cancel', onClick: close })
    ])
  ]);
  group.after(box);
  group.hidden = true; // one Deploy at a time
  if (activeStatusPopover?.node.contains(box)) activeStatusPopover.place();
  else box.scrollIntoView?.({ block: 'nearest' });
  (owner.needed ? input : box.querySelector('button')).focus({ preventScroll: true });
}

/** The last refused Deploy per project or template, shown next to its Deploy button until the next try. */
const deployErrors = new Map();
/** The note under a Deploy button: why it failed, with Details; an empty live slot otherwise. */
function deployNoteSlot(key) {
  const err = deployErrors.get(key);
  return el('div', { class: 'tc-deploy-note', 'data-deploy-note': key }, err ? [ui.errorNote({ text: isNetworkError(err) ? NETWORK_ERROR_TEXT : err.message, details: err.details, actions: err.actions?.() || [] })] : []);
}
function refreshDeployNote(key) {
  for (const slot of document.querySelectorAll('[data-deploy-note]')) {
    if (slot.dataset.deployNote !== key) continue;
    const next = deployNoteSlot(key);
    slot.replaceWith(next);
    // Clear of the toast at the bottom edge.
    if (next.firstChild) next.scrollIntoView?.({ block: 'center' });
  }
}

function deployButton(proj, { primary = true, retry = false } = {}) {
  // Only the project's owner or an Admin may deploy it (the server checks too): nobody else sees the button.
  if (!isAdmin() && proj?.canDeploy !== true) return null;
  return el('button', {
    type: 'button',
    class: primary ? 'tc-pill-cta tc-btn-xs' : 'tc-btn-subtle tc-btn-xs',
    text: retry ? 'Deploy again' : 'Deploy',
    title: "Workplane validates, approves and deploys it under your team's rules (the project's owner or an Admin)",
    disabled: isInFlight(`deploy:${proj.id}`),
    onClick: (ev) => askOwnerThenDeploy(proj, ev.currentTarget)
  });
}

async function extendSelfDestruct(projectId, control, hours = 24) {
  return optimistic({
    key: `extend:${projectId}`,
    control,
    apply: () => () => {},
    request: () => api(`/api/projects/${encodeURIComponent(projectId)}/extend`, { method: 'POST', body: '{}' }),
    reconcile: (resp) => {
      state.projects = (state.projects || []).map((p) => (p.id === projectId && p.selfDestruct ? { ...p, expiresAt: resp.expiresAt, selfDestruct: { ...p.selfDestruct, expiresAt: resp.expiresAt } } : p));
      state.status = { ...state.status, blocks: (state.status?.blocks || []).filter((b) => b.projectId !== projectId || !String(b.id).startsWith('self-destruct')) };
      renderProjects();
      renderStatusPulse();
    },
    saved: `Timer extended by ${hours} hour${hours === 1 ? '' : 's'}`
  });
}

function renderStatusScope() {
  const btn = $('tc-status-scope-btn');
  const filter = state.status?.noticeFilter;
  if (!btn) return;
  if (!filter) {
    btn.hidden = true;
    return;
  }
  btn.hidden = false;
  const hidden = Number(filter.hidden) || 0;
  const showAll = filter.otherLabel || (hidden ? `${hidden} other IBM Cloud notice${hidden === 1 ? '' : 's'}` : 'Show all IBM Cloud notices');
  // The label says what a press does (so no aria-pressed); the button keeps its longer label's width.
  btn.textContent = state.statusShowAll ? 'Show team notices only' : showAll;
  ui.stableWidth(btn, ['Show team notices only', showAll]);
}

function statusUrl() {
  const params = new URLSearchParams();
  if (state.statusShowAll) params.set('all', '1');
  const qs = params.toString();
  return `/api/status${qs ? `?${qs}` : ''}`;
}

let statusAsked = 0;
async function refreshStatus() {
  const asked = (statusAsked += 1);
  const status = await api(statusUrl());
  // Two at once (one deploy starting as another ends): an older answer never replaces a newer one.
  if (asked !== statusAsked) return;
  state.status = status;
  renderStatusPulse();
  syncPanelNotices?.();
  renderApps();
  // Tile pills read the same per-project notices the pulse was built from.
  renderProjects();
}

function formatTokens(n) {
  return Number(n || 0).toLocaleString('en-US');
}

function aiTrafficTone(used, limit, blocked) {
  if (blocked) return 'red';
  if (!limit || limit <= 0) return 'green';
  const ratio = used / limit;
  if (ratio >= 0.95) return 'red';
  if (ratio >= 0.7) return 'yellow';
  return 'green';
}

function aiToneLabel(tone) {
  if (tone === 'red') return 'At limit';
  if (tone === 'yellow') return 'Getting close';
  return 'Healthy';
}

function closeAiPopover() {
  const pop = $('tc-ai-popover');
  const btn = $('tc-ai-meter-btn');
  if (pop) pop.hidden = true;
  if (btn) btn.setAttribute('aria-expanded', 'false');
}

function renderAiMeter() {
  syncAskPlaceholder();
  const wrap = $('tc-ai-usage-wrap');
  const btn = $('tc-ai-meter-btn');
  const pop = $('tc-ai-popover');
  const meter = $('tc-ai-meter');
  const usage = state.aiUsage;
  const aiOff = !usage || state.config?.aiEnabled === false || usage.aiEnabled === false;

  if (aiOff) {
    if (wrap) wrap.hidden = true;
    if (pop) pop.hidden = true;
    if (meter) meter.hidden = true;
    return;
  }

  const admin = isAdmin();
  const resets = usage.resetsOn
    ? new Date(`${usage.resetsOn}T00:00:00Z`).toLocaleDateString(undefined, { month: 'long', day: 'numeric', timeZone: 'UTC' })
    : 'next month';

  const myUsed = Number(usage.person?.used || 0);
  const myCap = Number(usage.person?.cap || 0);
  const teamUsed = Number(usage.team?.used || 0);
  const teamLimit = Number(usage.team?.limit || 0);

  const myTone = aiTrafficTone(myUsed, myCap, usage.blocked === 'person');
  const teamTone = aiTrafficTone(teamUsed, teamLimit, usage.blocked === 'team');

  if (wrap && btn) {
    wrap.hidden = false;
    btn.textContent = '';
    // Say plainly that this is a token allowance and how much is left; the color light alone was easy to miss.
    const pctText = (used, cap) => (cap > 0 ? `${Math.max(0, Math.round(100 - (used / cap) * 100))}%` : 'no cap');
    const item = (tone, who, used, cap, extraClass = '') =>
      el('span', { class: `tc-ai-pill-item${extraClass ? ` ${extraClass}` : ''}` }, [
        el('span', { class: `tc-ai-light is-${tone}`, 'aria-hidden': 'true' }),
        who ? el('span', { class: 'tc-ai-pill-who', text: who }) : null,
        el('span', { class: 'tc-ai-pill-val', text: pctText(used, cap) }),
        cap > 0 ? el('span', { class: 'tc-ai-pill-unit', text: 'left' }) : null
      ]);
    btn.title = `Monthly AI token allowance, resets ${resets}. Click for details.`;
    btn.removeAttribute('aria-label');
    btn.append(el('span', { class: 'tc-ai-pill-label', text: 'AI tokens' }));
    // The name is the visible text, then the reset date for screen readers (WCAG 2.5.3).
    const resetTail = () => el('span', { class: 'tc-sr-only', text: `, resets ${resets}` });
    if (admin) {
      btn.append(
        item(myTone, 'You', myUsed, myCap),
        el('span', { class: 'tc-ai-pill-sep', 'aria-hidden': 'true', text: '·' }),
        item(teamTone, 'Team', teamUsed, teamLimit, 'is-secondary'),
        resetTail()
      );
    } else {
      // Non-admins only have their own allowance, so no "You".
      btn.append(item(myTone, '', myUsed, myCap), resetTail());
    }
  }

  if (pop) {
    pop.textContent = '';
    const buildMetric = (label, used, limit, tone, noCapText) => {
      const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
      const valText = limit > 0
        ? `${formatTokens(used)} / ${formatTokens(limit)}`
        : `${formatTokens(used)} (${noCapText})`;
      return el('div', { class: 'tc-ai-pop-metric' }, [
        el('div', { class: 'tc-ai-pop-row' }, [
          el('span', { style: 'display:inline-flex;align-items:center;gap:0.38rem;' }, [
            el('span', { class: `tc-ai-light is-${tone}`, 'aria-hidden': 'true' }),
            el('strong', { text: label })
          ]),
          el('span', { text: valText })
        ]),
        limit > 0
          ? el('div', { class: 'tc-ai-bar', role: 'progressbar', 'aria-valuenow': String(pct), 'aria-valuemin': '0', 'aria-valuemax': '100' }, [
              el('div', { class: `tc-ai-bar-fill is-${tone}`, style: `width:${pct}%` })
            ])
          : null
      ]);
    };

    pop.appendChild(
      el('div', { class: 'tc-ai-pop-head' }, [
        el('span', { class: 'tc-ai-pop-title', text: admin ? 'AI Monthly Allowance' : 'Your AI Usage' }),
        el('span', { class: 'tc-muted-sm', text: `Resets ${resets}` })
      ])
    );

    pop.appendChild(buildMetric('Personal', myUsed, myCap, myTone, 'no cap'));
    if (admin) {
      pop.appendChild(buildMetric('Team total', teamUsed, teamLimit, teamTone, 'no limit'));
    }

    if (admin) {
      pop.appendChild(
        el('div', { class: 'tc-ai-pop-foot' }, [
          el('span', { text: 'Allowance & model' }),
          createSettingsLink({ label: 'Customize AI', tab: 'ai', onBeforeOpen: closeAiPopover })
        ])
      );
    } else {
      pop.appendChild(
        el('div', { class: 'tc-ai-pop-foot' }, [
          el('span', {
            text: usage.blocked
              ? 'Ask an Admin to adjust the monthly allowance.'
              : 'Shared monthly allowance across Ask Workplane.'
          })
        ])
      );
    }
  }

  if (meter) {
    meter.classList.toggle('is-blocked', Boolean(usage.blocked));
    meter.textContent = '';
    if (usage.blocked === 'team') {
      meter.hidden = false;
      meter.append(
        el('span', { text: `Your team has used this month’s shared AI allowance (${formatTokens(teamLimit)} tokens). Ask will be back on ${resets}.` }),
        admin ? createSettingsLink({ label: 'Customize AI', tab: 'ai' }) : ''
      );
    } else if (usage.blocked === 'person') {
      meter.hidden = false;
      meter.append(
        el('span', {
          text: admin
            ? `You’ve used your AI allowance for this month (${formatTokens(myCap)} tokens). It resets on ${resets}.`
            : `You’ve used your AI allowance for this month (${formatTokens(myCap)} tokens). It resets on ${resets}. An Admin can raise it in Customize → AI.`
        }),
        admin ? createSettingsLink({ label: 'Customize AI', tab: 'ai' }) : ''
      );
    } else {
      meter.hidden = true;
    }
  }
}

async function refreshAiUsage() {
  try {
    state.aiUsage = await api('/api/ai/usage');
  } catch {
    state.aiUsage = null;
  }
  renderAiMeter();
}

function sortByOrder(items, orderIds) {
  if (!Array.isArray(orderIds) || orderIds.length === 0) return [...items];
  const indexMap = new Map(orderIds.map((id, i) => [id, i]));
  return [...items].sort((a, b) => {
    const ai = indexMap.has(a.id) ? indexMap.get(a.id) : Number.MAX_SAFE_INTEGER;
    const bi = indexMap.has(b.id) ? indexMap.get(b.id) : Number.MAX_SAFE_INTEGER;
    return ai - bi;
  });
}

function computeInitialsFrom(name, email) {
  const parts = String(name || email || 'User').trim().split(/[\s@._-]+/).filter(Boolean);
  return parts.length >= 2
    ? `${parts[0][0]}${parts[1][0]}`.toUpperCase()
    : String(parts[0] || 'TC').slice(0, 2).toUpperCase();
}

function renderAvatarContent(targetEl, { name, email, initials, avatarUrl } = {}) {
  const fallback = initials || computeInitialsFrom(name, email);
  targetEl.textContent = '';
  if (avatarUrl) {
    const img = el('img', { src: avatarUrl, alt: name || email || '', class: 'tc-avatar-img', loading: 'lazy' });
    img.addEventListener('error', () => {
      targetEl.textContent = fallback;
    });
    targetEl.appendChild(img);
  } else {
    targetEl.textContent = fallback;
  }
}

function createAvatarElement({ name, email, initials, avatarUrl, size = 'sm', editable = false, onEdit = null } = {}) {
  const sizeClass = size === 'lg' ? 'tc-avatar-lg' : size === 'xs' ? 'tc-avatar-xs' : 'tc-avatar-sm';
  const cls = `tc-avatar ${sizeClass}${editable ? ' tc-avatar-editable' : ''}`;
  const node = editable
    ? el('button', {
        type: 'button',
        class: cls,
        title: 'Change avatar photo',
        onClick: onEdit
      })
    : el('span', { class: cls, title: name || email || '' });
  renderAvatarContent(node, { name, email, initials, avatarUrl });
  // The name starts with the initials the button shows (WCAG 2.5.3), then says what it does.
  if (editable) {
    const shown = node.textContent.trim();
    node.setAttribute('aria-label', `${shown ? `${shown}: ` : ''}change avatar photo${name || email ? ` for ${name || email}` : ''}`);
  }
  if (editable) {
    const overlay = el('span', { class: 'tc-avatar-pencil-overlay', 'aria-hidden': 'true' });
    overlay.innerHTML = UI_ICONS.pencil;
    node.appendChild(overlay);
  }
  return node;
}

function renderInlineAvatarEditor(hostEl, currentAvatarUrl, onSaved, { targetName = '', targetEmail = '', endpoint = '/api/me/avatar' } = {}) {
  hostEl.textContent = '';
  hostEl.hidden = false;
  const isMember = Boolean(targetEmail) && endpoint === '/api/team/avatar';
  const fileIn = el('input', { type: 'file', class: 'tc-input', accept: 'image/png,image/jpeg,image/webp' });
  const resetBtn = currentAvatarUrl
    ? el('button', {
        type: 'button',
        class: 'tc-btn-subtle tc-btn-xs',
        text: 'Use IBM Cloud / initials',
        onClick: async () => {
          try {
            await api(endpoint, { method: 'PUT', body: JSON.stringify(isMember ? { email: targetEmail, avatarDataUrl: '' } : { avatarDataUrl: '' }) });
            hostEl.hidden = true;
            await onSaved();
            showToast('Reset avatar');
          } catch (err) {
            showError(err);
          }
        }
      })
    : null;
  const closeBtn = el('button', {
    type: 'button',
    class: 'tc-btn-subtle tc-btn-xs',
    text: 'Close',
    onClick: () => {
      hostEl.hidden = true;
    }
  });

  fileIn.addEventListener('change', () => {
    const f = fileIn.files?.[0];
    if (!f) return;
    if (f.size > 150 * 1024) {
      showToast('Please choose a PNG, JPEG, or WebP image 150 KB or smaller.');
      fileIn.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const avatarDataUrl = String(reader.result || '');
        await api(endpoint, { method: 'PUT', body: JSON.stringify(isMember ? { email: targetEmail, avatarDataUrl } : { avatarDataUrl }) });
        hostEl.hidden = true;
        await onSaved();
        showToast(isMember ? `Updated avatar for ${targetName || targetEmail}` : 'Saved Workplane avatar');
      } catch (err) {
        showError(err);
      }
    };
    reader.readAsDataURL(f);
  });

  hostEl.append(
    el('div', { style: 'display:flex;justify-content:space-between;align-items:center;' }, [
      el('strong', { style: 'font-size:0.84rem;', text: isMember ? `Avatar for ${targetName || targetEmail}` : 'Your Avatar Photo' }),
      closeBtn
    ]),
    el('p', {
      class: 'tc-muted-sm',
      style: 'margin:0;',
      text: isMember
        ? 'Upload a Workplane avatar for this member (max 150 KB), or reset to IBM Cloud / initials.'
        : 'Upload a photo for Workplane right here (max 150 KB), or update your global IBMid photo in IBM Cloud Profile.'
    }),
    fileIn,
    el('div', { class: 'tc-btn-group', style: 'flex-wrap:wrap;' }, [
      createExternalLink('https://cloud.ibm.com/user/profile', 'Set global IBM Cloud avatar ↗', { className: 'tc-btn-subtle tc-btn-xs' }),
      resetBtn
    ])
  );
}

/** Visible drag handle for explicit reorder lists (left of Move up / Move down); pointer-only, keyboard uses the arrows. */
function dragHandle(label) {
  return el('button', { type: 'button', class: 'tc-reorder-btn tc-drag-handle', 'data-drag-handle': '', tabindex: '-1', 'aria-label': `Drag to reorder ${label}`, title: 'Drag to reorder' }, [iconSpan(UI_ICONS.draggable)]);
}

/** Drag-to-reorder with the whole item as the drag source (ui.sortable); a thin wrapper for the call sites below. */
function attachDragReorder(elNode, mimeType, itemId, _getCurrentOrderedIds, onReordered, opts = {}) {
  return ui.sortable(elNode, { id: itemId, type: mimeType, onReorder: onReordered, ...opts });
}

function normalizeVisibility(raw) {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'available' || v === 'optional') return 'available';
  if (v === 'excluded' || v === 'hidden') return 'excluded';
  return 'included';
}

/* The use cases, matched to the teams IBM clients usually have: the one list behind the Home tiles, their counts, the
   use case filter in Manage team apps and its Add all. Apps are in order of use, and every IBM Cloud app is in at least one. Picking one makes every app in it
   Included for the whole team (a console setting, so it may go to the repo). */
const APP_STARTER_SETS = [
  { id: 'app-dev', category: 'developer', name: 'App development', blurb: 'Build, ship and run apps and APIs.', apps: ['code-engine', 'openshift', 'kubernetes', 'devops-toolchains', 'container-registry', 'watsonx-code-assistant', 'schematics', 'ibm-projects'] },
  { id: 'data-ai', category: 'ai-data', name: 'Data & AI', blurb: 'Models, agents, data and governance.', apps: ['watsonx-ai', 'watsonx-orchestrate', 'watsonx-data', 'watsonx-governance', 'object-storage', 'code-engine', 'ibm-quantum'] },
  { id: 'platform', category: 'infra-ops', name: 'Platform & infrastructure', blurb: 'Networks, compute, automation and uptime.', apps: ['infrastructure', 'ibm-projects', 'schematics', 'observability', 'automation', 'interconnectivity', 'power-vs', 'vmware', 'satellite', 'classic-infrastructure', 'ibm-paver'] },
  { id: 'security', category: 'security', name: 'Security & compliance', blurb: 'Posture, secrets and audit evidence.', apps: ['security-compliance', 'ibm-iam', 'ibm-cbr', 'hashicorp-cloud', 'container-registry', 'watsonx-governance', 'observability', 'ibm-cloud-support'] },
  { id: 'finops', category: 'finops', name: 'FinOps & operations', blurb: 'Spend, accounts, support and health.', apps: ['cloudability', 'ibm-billing', 'ibm-enterprise', 'my-ibm', 'ibm-cloud-support', 'observability', 'ibm-paver'] },
  { id: 'account-admin', category: 'admin', name: 'Account admin & billing', blurb: 'IAM access, billing, catalogs, accounts and governance.', apps: ['ibm-iam', 'ibm-billing', 'ibm-catalog-mgmt', 'ibm-account', 'ibm-enterprise', 'ibm-cbr', 'ibm-resource-list', 'ibm-cloud-support', 'ibm-support', 'cloudability'] },
  { id: 'partner', category: 'partner', name: 'Partner & ISV', blurb: 'List and sell your software on IBM Cloud.', apps: ['partner-center', 'partner-plus', 'ibm-projects', 'schematics', 'code-engine'] }
];

/** The starter sets whose apps this deployment knows, each with its apps in order of use for that work. */
function starterSets(allApps) {
  const known = new Set(allApps.map((a) => a.id));
  return APP_STARTER_SETS.map((set) => ({ ...set, apps: set.apps.filter((id) => known.has(id)) })).filter((set) => set.apps.length);
}

/**
 * Show `ids` to everyone on Home, in that order. Apps already shown to everyone keep their places first, so adding a
 * second use case never reshuffles Home; the added ones follow, then the rest as they were. An app that members could
 * only add for themselves counts as added too: until now it wasn't on Home.
 */
function withAppsAdded(apps, ids) {
  const shown = apps.filter((a) => normalizeVisibility(a.visibility) === 'included');
  const shownIds = new Set(shown.map((a) => a.id));
  const byId = new Map(apps.map((a) => [a.id, a]));
  const added = ids.filter((id) => byId.has(id) && !shownIds.has(id));
  const addedIds = new Set(added);
  return [...shown, ...added.map((id) => ({ ...byId.get(id), visibility: 'included' })), ...apps.filter((a) => !shownIds.has(a.id) && !addedIds.has(a.id))];
}

/** Save a change to the whole app list and confirm it with a toast that offers Undo. The page updates at once. */
function saveAppsWithUndo(nextApps, message, redraw = () => {}) {
  const before = state.config?.apps || [];
  const draw = () => { renderApps(); redraw(); };
  return saveConfigPatch({ apps: nextApps }, { key: 'app-set', saved: '', redraw: draw }).then((r) => {
    draw();
    if (!r?.ok) return;
    showToast(message, {
      action: { label: 'Undo', onClick: () => saveConfigPatch({ apps: before }, { key: 'app-set', saved: 'Apps put back', redraw: draw }).then(draw) }
    });
  });
}

const STARTER_PREVIEW_MAX = 5;
/** The icon button's spoken name. It starts with the text on screen ("+3 more"), so voice control can use it (WCAG 2.5.3). */
function starterSeeLabel(set, byId) {
  const more = set.apps.length - STARTER_PREVIEW_MAX;
  const names = set.apps.map((id) => byId.get(id).name).join(', ');
  return `${more > 0 ? `+${more} more. ` : ''}See the ${set.apps.length} apps in ${set.name}: ${names}`;
}

/** The first few app icons of a set and "+N more": a compact preview on each starter tile. */
function starterSetPreview(set, byId, max = STARTER_PREVIEW_MAX) {
  const shown = set.apps.slice(0, max);
  const more = set.apps.length - shown.length;
  return el('span', { class: 'tc-starter-preview', 'aria-label': `${set.apps.length} apps: ${set.apps.map((id) => byId.get(id).name).join(', ')}` }, [
    ...shown.map((id) => el('span', { class: 'tc-starter-preview-icon', title: byId.get(id).name, 'aria-hidden': 'true' }, [createAppIconElement(byId.get(id))])),
    more > 0 ? el('span', { class: 'tc-starter-preview-more', 'aria-hidden': 'true', text: `+${more} more` }) : null
  ]);
}

/**
 * The Admin's empty Apps area (a fresh install includes no apps): one tile per use case; clicking one fills the Apps
 * area with its apps at once (Included for everyone), with Undo in the toast.
 */
function renderStarterSets(allApps) {
  const byId = new Map(allApps.map((a) => [a.id, a]));
  const sets = starterSets(allApps);
  const pick = (set) => saveAppsWithUndo(withAppsAdded(state.config?.apps || [], set.apps), `Added ${set.apps.length} ${set.name} apps`);
  return el('div', { class: 'tc-app-starter tc-app-starter-home' }, [
    el('p', { class: 'tc-app-starter-lead', text: 'Pick the use case closest to your team — we’ll add its apps. You can change or undo it anytime.' }),
    el('div', { class: 'tc-app-starter-grid' }, sets.map((set) =>
      el('div', { class: 'tc-tile tc-starter-tile' }, [
        el('button', { type: 'button', class: 'tc-starter-pick', disabled: isInFlight('app-set'), onClick: () => pick(set) }, [
          el('span', { class: 'tc-tile-title', text: set.name }),
          el('span', { class: 'tc-tile-text', text: set.blurb })
        ]),
        el('button', { type: 'button', class: 'tc-starter-see', title: `See the ${set.apps.length} apps`, 'aria-label': starterSeeLabel(set, byId), onClick: () => openAppsDrawer('ibm', { category: set.category }) }, [starterSetPreview(set, byId)])
      ])
    ))
  ]);
}

function renderApps() {
  const grid = $('tc-apps-grid');
  grid.textContent = '';
  const allApps = state.config?.apps || [];
  const availableApps = allApps.filter((a) => normalizeVisibility(a.visibility) === 'available');
  const pinnedOptional = new Set(state.userOptionalApps || []);

  const pickerBtn = $('tc-btn-apps-picker');
  if (pickerBtn) {
    pickerBtn.hidden = !isAdmin() && availableApps.length === 0 && allApps.length === 0;
  }

  const visibleApps = sortByOrder(
    allApps.filter((a) => {
      const vis = normalizeVisibility(a.visibility);
      if (vis === 'excluded') return false;
      if (vis === 'available') return pinnedOptional.has(a.id);
      return true;
    }),
    state.userAppOrder
  );

  if (visibleApps.length === 0) {
    if (isAdmin() && allApps.length) {
      grid.classList.remove('is-capped');
      grid.appendChild(renderStarterSets(allApps));
      return;
    }
    grid.appendChild(availableApps.length > 0
      ? emptyView('apps', { mode: 'pin' }, () => openAppsDrawer(), { compact: false })
      : emptyView('apps', {}, isAdmin() ? () => openAppsDrawer() : null, { compact: false }));
    return;
  }

  visibleApps.forEach((appItem) => {
    const iconBox = el('span', { class: 'tc-app-icon-box' }, [createAppIconElement(appItem)]);
    const liveStatus = state.status?.appStatuses?.[appItem.id];

    const badges = el('div', { class: 'tc-app-tile-badges' }, [
      appItem.badge ? el('span', { class: 'tc-badge-new', text: appItem.badge }) : null,
      liveStatus
        ? el('span', {
            class: `tc-app-status-badge tone-${liveStatus.tone === 'red' ? 'red' : 'yellow'}`,
            title: liveStatus.title,
            text: liveStatus.tone === 'red' ? 'Incident' : 'Notice'
          })
        : null
    ]);
    const topRow = el('div', { class: 'tc-app-tile-top' }, [iconBox, badges]);
    const meta = el('div', { class: 'tc-app-meta' }, [
      el('div', { class: 'tc-app-title-row' }, [
        el('span', { class: 'tc-app-name', text: appItem.name })
      ]),
      el('div', { class: 'tc-app-desc', text: appItem.description || appItem.url })
    ]);

    const statusHint = liveStatus ? ` (${liveStatus.title})` : '';
    const link = createExternalLink(appItem.url, null, {
      className: 'tc-app-tile',
      title: `${appItem.name} — Open in IBM Cloud Console${statusHint}`
    });
    link.append(topRow, meta);
    attachDragReorder(
      link,
      'application/x-tc-app',
      appItem.id,
      () => visibleApps.map((a) => a.id),
      (nextIds) => {
        optimistic({
          key: 'app-order',
          apply: () => {
            const before = state.userAppOrder;
            state.userAppOrder = nextIds;
            renderApps();
            return () => {
              state.userAppOrder = before;
              renderApps();
            };
          },
          request: () => api('/api/me/app-prefs', { method: 'PUT', body: JSON.stringify({ appOrder: nextIds }) })
        });
      },
      { label: appItem.name }
    );
    grid.appendChild(link);
  });
  layoutAppsGrid();
}

const APP_TILE_MIN = 176;
const APP_ROWS_CAP = 2;
const APP_PAGE_PEEK = 24;

/**
 * Grid layout for Apps: two tiles a row on phones, at least three from 601px, more as the width allows (tiles
 * stay 176-240px wide). Past two rows (at every width) the tiles go into pages that scroll sideways: each tile is placed on its
 * page so a page reads left to right, top to bottom, and the first tile of each page is a snap point. Re-run on resize.
 */
function layoutAppsGrid() {
  const grid = $('tc-apps-grid');
  if (!grid) return;
  const tiles = [...grid.querySelectorAll('.tc-app-tile')];
  const cs = getComputedStyle(grid);
  const width = grid.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
  const gap = parseFloat(cs.columnGap) || 13.6;
  // Match the CSS breakpoint: two columns up to 600px wide.
  const fit = window.matchMedia('(max-width: 600px)').matches
    ? 2
    : Math.max(3, Math.floor((width + gap) / (APP_TILE_MIN + gap)));
  const perPage = fit * APP_ROWS_CAP;
  const overflows = tiles.length > perPage;
  grid.classList.toggle('is-capped', overflows);
  if (overflows) {
    // The next page peeks in at the right edge, so it's plain there is more to swipe to.
    const colW = (width - (fit - 1) * gap - APP_PAGE_PEEK) / fit;
    const pages = Math.ceil(tiles.length / perPage);
    grid.style.setProperty('--tc-app-cols', String(pages * fit));
    grid.style.setProperty('--tc-app-col-w', `${colW.toFixed(2)}px`);
    tiles.forEach((tile, i) => {
      const within = i % perPage;
      tile.style.gridRow = String(Math.floor(within / fit) + 1);
      tile.style.gridColumn = String(Math.floor(i / perPage) * fit + (within % fit) + 1);
      tile.classList.toggle('is-page-start', within === 0);
    });
  } else {
    grid.style.removeProperty('--tc-app-cols');
    grid.style.removeProperty('--tc-app-col-w');
    for (const tile of tiles) {
      tile.style.removeProperty('grid-row');
      tile.style.removeProperty('grid-column');
      tile.classList.remove('is-page-start');
    }
  }
  updateScrollFade(grid);
  if (!grid.dataset.resizeWired && 'ResizeObserver' in window) {
    grid.dataset.resizeWired = '1';
    let lastW = grid.clientWidth;
    new ResizeObserver(() => {
      if (Math.abs(grid.clientWidth - lastW) < 2) return;
      lastW = grid.clientWidth;
      layoutAppsGrid();
    }).observe(grid);
  }
}

function getOrderedOutputs(project) {
  const pinnedKeys = state.config?.pinnedOutputs?.[project.id] || [];
  const pinSet = new Set(pinnedKeys);
  const all = project.outputs || [];
  const pinned = pinnedKeys
    .map((k) => all.find((o) => o.key === k))
    .filter(Boolean);
  const unpinned = all.filter((o) => !pinSet.has(o.key));
  return { pinned, unpinned, ordered: [...pinned, ...unpinned], pinSet };
}

/** The outputs worth a row on the tile: pinned, then the app's own address; never a hidden one. */
const bestOutputs = (project) => usefulOutputs(project.outputs, { pinned: state.config?.pinnedOutputs?.[project.id] || [], linkOf: (o) => outputExternalUrl(o.value, o.key) || '' });

/** Same rule as the server: pinning puts the key first; unpinning removes it. */
function toggledPins(pins, projectId, outputKey) {
  const next = structuredClone(pins || {});
  const list = Array.isArray(next[projectId]) ? next[projectId] : [];
  next[projectId] = list.includes(outputKey) ? list.filter((k) => k !== outputKey) : [outputKey, ...list].slice(0, 30);
  return next;
}

function redrawPins(projectId) {
  renderProjects();
  if (state.activeDrawer === `outputs:${projectId}`) openProjectOutputsDrawer(projectId);
}

/** Pin or unpin an output: the card changes at once; the save (and the repo sync) runs behind it. */
function togglePinOutput(projectId, outputKey) {
  return optimistic({
    key: `pin:${projectId}:${outputKey}`,
    apply: () => {
      const before = state.config.pinnedOutputs;
      state.config.pinnedOutputs = toggledPins(before, projectId, outputKey);
      redrawPins(projectId);
      return () => {
        state.config.pinnedOutputs = before;
        redrawPins(projectId);
      };
    },
    request: () => api('/api/config/pinned-outputs', { method: 'PUT', body: JSON.stringify({ projectId, outputKey }) }),
    reconcile: (resp) => {
      state.config.pinnedOutputs = resp.pinnedOutputs;
      redrawPins(projectId);
    },
    saved: savedWithRepoSync
  });
}


function makeMiniIconButton(svgHtml, title, active, onClick) {
  const btn = el('button', { type: 'button', class: `tc-mini-btn ${active ? 'is-pinned' : ''}`, title, 'aria-label': title, onClick });
  btn.innerHTML = svgHtml;
  return btn;
}

const PROJECT_CARD_MIN = 300;
const PROJECT_ROWS_CAP = 2;
let activeStatusPopover = null;

function closeProjectStatusPopover() {
  if (!activeStatusPopover) return;
  const { node, anchor, cleanup } = activeStatusPopover;
  activeStatusPopover = null;
  cleanup();
  node.remove();
  if (anchor) anchor.setAttribute('aria-expanded', 'false');
}

function projectStatusDetails(proj) {
  const aiOn = state.config?.aiEnabled !== false;
  const assistantName = state.config?.assistantName || 'Workplane';
  const pulseMatches = (state.status?.blocks || []).filter((b) => b.projectId === proj.id);
  const extraAttention = (proj.needsAttentionState || [])
    .map((n) => String(n.message || n.event_id || '').trim())
    .filter(Boolean);
  const issueText = pulseMatches[0]?.text || extraAttention[0] || '';
  const outputCount = (proj.outputs || []).length;
  const appLink = (proj.outputs || []).map((o) => outputExternalUrl(o.value, o.key)).find(Boolean) || '';
  const tone = proj.statusTone || 'neutral';
  const actions = [];

  if (proj.pending) {
    return {
      title: 'Creating project',
      summary: `Provisioning ${proj.name} in ${proj.region}. It updates automatically once ready.`,
      actions: [
        el('button', {
          type: 'button',
          class: 'tc-btn-subtle tc-btn-xs',
          text: 'Refresh status',
          onClick: () => { closeProjectStatusPopover(); loadProjects().then(renderProjects).catch((e) => showError(e)); }
        })
      ]
    };
  }

  // One click deploy in progress or failed: its stage, reason and the IDs IBM support asks for.
  const words = proj.deployment && proj.deployment.stage !== 'deployed' ? deployCopy(proj) : null;
  if (words) {
    if (words.tone === 'red') actions.push(...[deployButton(proj, { retry: true })].filter(Boolean));
    if (proj.consoleUrl) actions.push(createExternalLink(proj.consoleUrl, 'View in IBM Cloud Projects ↗', { className: 'tc-btn-subtle tc-btn-xs' }));
    if (words.tone === 'red' && aiOn) {
      actions.push(el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs', text: `Ask ${assistantName}`, onClick: () => { closeProjectStatusPopover(); openChatDrawer(`Why did the one click deploy of ${proj.name} fail and how should I fix it? IBM Cloud said: ${proj.deployment.reason || 'no reason given'}`); } }));
    }
    return { title: words.title, summary: [words.summary, timingOf(proj)?.text].filter(Boolean).join(' '), details: words.ids ? words.ids.split(' · ') : [], actions };
  }

  if (tone === 'red') {
    if (aiOn) {
      actions.push(el('button', {
        type: 'button',
        class: 'tc-pill-cta tc-btn-xs',
        text: `Ask ${assistantName}`,
        onClick: () => { closeProjectStatusPopover(); openChatDrawer(`Why did ${proj.name} fail and how should I fix it?`); }
      }));
    }
    actions.push(el('button', {
      type: 'button',
      class: 'tc-btn-subtle tc-btn-xs',
      text: 'View status & outputs',
      onClick: () => { closeProjectStatusPopover(); openProjectOutputsDrawer(proj.id); }
    }));
    // After an undeploy that failed, IBM Cloud can't deploy it again until that has finished.
    if (proj.configCount === 1 && !/undeploy/i.test(proj.status)) actions.push(...[deployButton(proj, { primary: false, retry: true })].filter(Boolean));
    if (proj.consoleUrl) actions.push(createExternalLink(proj.consoleUrl, 'Open in IBM Cloud ↗', { className: 'tc-btn-subtle tc-btn-xs' }));
    return {
      title: proj.statusLabel || 'Failed',
      summary: issueText || `Deployment failed in ${proj.region}. Check the logs in IBM Cloud, then Deploy again here; an Admin changes the configuration if it needs fixing.`,
      actions
    };
  }

  if (tone === 'yellow') {
    actions.push(el('button', {
      type: 'button',
      class: 'tc-pill-cta tc-btn-xs',
      text: 'Review details',
      onClick: () => { closeProjectStatusPopover(); openProjectOutputsDrawer(proj.id); }
    }));
    if (aiOn) {
      actions.push(el('button', {
        type: 'button',
        class: 'tc-btn-subtle tc-btn-xs',
        text: `Ask ${assistantName}`,
        onClick: () => { closeProjectStatusPopover(); openChatDrawer(`What needs attention on ${proj.name}?`); }
      }));
    }
    if (proj.consoleUrl) actions.push(createExternalLink(proj.consoleUrl, 'Open in IBM Cloud ↗', { className: 'tc-btn-subtle tc-btn-xs' }));
    return {
      title: proj.statusLabel || 'Needs attention',
      summary: issueText || `${proj.configCount} ${proj.configCount === 1 ? 'config' : 'configs'} in ${proj.region} need attention (pending changes or drift reported by IBM Cloud Projects).`,
      actions
    };
  }

  if (tone === 'green') {
    if (appLink) actions.push(createExternalLink(appLink, 'Open app ↗', { className: 'tc-pill-cta tc-btn-xs' }));
    actions.push(el('button', {
      type: 'button',
      class: appLink ? 'tc-btn-subtle tc-btn-xs' : 'tc-pill-cta tc-btn-xs',
      text: `Outputs (${outputCount})`,
      onClick: () => { closeProjectStatusPopover(); openProjectOutputsDrawer(proj.id); }
    }));
    if (proj.consoleUrl) actions.push(createExternalLink(proj.consoleUrl, 'IBM Cloud ↗', { className: 'tc-btn-subtle tc-btn-xs' }));
    return {
      title: proj.statusLabel || 'Deployed',
      summary: `Healthy in ${proj.region} · ${proj.configCount} ${proj.configCount === 1 ? 'config' : 'configs'} · ${outputCount} ${outputCount === 1 ? 'output' : 'outputs'}.`,
      actions
    };
  }

  if (proj.configCount === 1) actions.push(...[deployButton(proj)].filter(Boolean));
  if (proj.consoleUrl) actions.push(createExternalLink(proj.consoleUrl, 'View in IBM Cloud ↗', { className: proj.configCount === 1 ? 'tc-btn-subtle tc-btn-xs' : 'tc-pill-cta tc-btn-xs' }));
  actions.push(el('button', {
    type: 'button',
    class: 'tc-btn-subtle tc-btn-xs',
    text: `Outputs (${outputCount})`,
    onClick: () => { closeProjectStatusPopover(); openProjectOutputsDrawer(proj.id); }
  }));
  return {
    title: proj.statusLabel || 'Draft',
    summary: proj.status === 'draft' || !proj.status
      ? `${DRAFT_NEXT_STEP} (${proj.region} · ${proj.configCount} ${proj.configCount === 1 ? 'config' : 'configs'})`
      : proj.status === 'undeployed'
        ? `Undeployed: nothing of it is running (${proj.region}). Deploy brings it back through Workplane.`
        : `Not yet deployed (${proj.region} · ${proj.configCount} ${proj.configCount === 1 ? 'config' : 'configs'}). Deploy runs it through Workplane; IBM Cloud Projects shows each step.`,
    actions
  };
}

function openProjectStatusPopover(proj, anchorBtn) {
  if (activeStatusPopover?.anchor === anchorBtn) {
    closeProjectStatusPopover();
    return;
  }
  closeProjectStatusPopover();
  const info = projectStatusDetails(proj);
  const pop = el('div', { class: 'tc-project-status-pop', role: 'dialog', 'aria-label': `${proj.name} status: ${info.title}` }, [
    el('div', { class: 'tc-project-status-pop-head' }, [
      (() => {
        const pill = tilePill(proj, state.status);
        return el('span', { class: `tc-state-pill tone-${pill?.tone || proj.statusTone || 'neutral'}${pill?.working ? ' is-working' : ''}`, text: pill?.label || info.title });
      })(),
      el('button', { type: 'button', class: 'tc-mini-btn', 'aria-label': 'Close status details', text: '✕', onClick: closeProjectStatusPopover })
    ]),
    el('p', { class: 'tc-project-status-pop-text', text: info.summary }),
    ui.errorDetails(info.details || []),
    (() => {
      const list = noticesFor(proj, state.status).filter((n) => n.kind !== 'self-destruct');
      return list.length > 1 ? el('ul', { class: 'tc-project-status-pop-list' }, list.map((n) => el('li', { 'data-notice-id': n.id, text: `${n.title}: ${n.text}` }))) : null;
    })(),
    info.actions.length ? el('div', { class: 'tc-btn-group', style: 'flex-wrap:wrap;' }, info.actions) : null,
    deployNoteSlot(proj.id)
  ]);
  document.body.appendChild(pop);
  anchorBtn.setAttribute('aria-expanded', 'true');

  const place = () => {
    if (!anchorBtn.isConnected) return;
    const rect = anchorBtn.getBoundingClientRect();
    const pw = pop.offsetWidth || 280;
    const ph = pop.offsetHeight || 120;
    const left = Math.max(12, Math.min(rect.right - pw, window.innerWidth - pw - 12));
    const below = rect.bottom + 8 + ph <= window.innerHeight - 12;
    const top = below ? rect.bottom + 8 : Math.max(12, Math.min(rect.top - ph - 8, window.innerHeight - ph - 12));
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
  };
  place();

  const onDocClick = (e) => {
    if (!pop.contains(e.target) && !anchorBtn.contains(e.target)) closeProjectStatusPopover();
  };
  // Typing an owner's email: a phone's keyboard scrolls and resizes the page, which mustn't close it.
  const onDismiss = () => (pop.querySelector('.tc-owner-confirm') ? place() : closeProjectStatusPopover());
  setTimeout(() => {
    document.addEventListener('click', onDocClick);
    window.addEventListener('scroll', onDismiss, { capture: true, passive: true });
    window.addEventListener('resize', onDismiss);
  }, 0);
  activeStatusPopover = {
    node: pop,
    anchor: anchorBtn,
    place,
    cleanup: () => {
      document.removeEventListener('click', onDocClick);
      window.removeEventListener('scroll', onDismiss, true);
      window.removeEventListener('resize', onDismiss);
    }
  };
}

/**
 * Grid layout for Projects: flows cleanly across up to two full rows, then scrolls horizontally once more projects overflow two rows.
 */
function layoutProjectsGrid() {
  const grid = $('tc-projects-grid');
  if (!grid) return;
  const cards = grid.querySelectorAll('.tc-project-card').length;
  // The section's width, not the grid's own: a capped grid bleeds to the window's edges, so measuring itself would fit
  // another column, uncap, narrow, and start over.
  const section = grid.parentElement || grid;
  const width = section.clientWidth;
  const gap = parseFloat(getComputedStyle(grid).columnGap) || 15.2;
  const fit = window.matchMedia('(max-width: 600px)').matches
    ? 1
    : window.matchMedia('(max-width: 980px)').matches
      ? 2
      : Math.max(1, Math.floor((width + gap) / (PROJECT_CARD_MIN + gap)));
  const overflows = cards > fit * PROJECT_ROWS_CAP;
  grid.classList.toggle('is-capped', overflows);
  if (overflows) {
    const colW = fit === 1 ? Math.min(300, Math.max(240, window.innerWidth * 0.86)) : (width - (fit - 1) * gap) / fit;
    grid.style.setProperty('--tc-project-cols', String(Math.ceil(cards / PROJECT_ROWS_CAP)));
    grid.style.setProperty('--tc-project-col-w', `${colW.toFixed(2)}px`);
  } else {
    grid.style.removeProperty('--tc-project-cols');
    grid.style.removeProperty('--tc-project-col-w');
  }
  updateScrollFade(grid);
  if (!grid.dataset.resizeWired && 'ResizeObserver' in window) {
    grid.dataset.resizeWired = '1';
    let lastW = width;
    new ResizeObserver(() => {
      if (Math.abs(section.clientWidth - lastW) < 2) return;
      lastW = section.clientWidth;
      layoutProjectsGrid();
    }).observe(section);
  }
}

/* ---------- self-destruct timer: live countdowns on project tiles ---------- */

const SD_AMBER_MS = 2 * 60 * 60 * 1000;
const SD_RED_MS = 15 * 60 * 1000;
const SD_HOUR_MS = 60 * 60 * 1000;
let sdTimer = null;

/** "1d 4h 12m"; seconds only in the final hour ("42m 05s"). */
function formatCountdown(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  if (ms < SD_HOUR_MS) return `${Math.floor(total / 60)}m ${String(total % 60).padStart(2, '0')}s`;
  const mins = Math.floor(total / 60);
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  return d ? `${d}d ${h}h ${m}m` : `${h}h ${m}m`;
}

/** What a tile shows: the text, a tone (color is never the only cue: the text and icon change too) and urgency. */
function countdownView(expiresAt, tornDownAt, now = Date.now()) {
  if (tornDownAt) return { tone: 'gone', label: 'Torn down', text: 'Torn down by its self-destruct timer' };
  const left = new Date(expiresAt).getTime() - now;
  if (!Number.isFinite(left)) return null;
  if (left <= 0) return { tone: 'red', label: 'Timer ran out', text: 'Self-destruct timer ran out: tearing down' };
  // Just the countdown: urgency is the color and icon (amber, red), with no threshold words.
  const text = `Self-destructs in ${formatCountdown(left)}`;
  if (left < SD_RED_MS) return { tone: 'red', label: '', text, left };
  if (left < SD_AMBER_MS) return { tone: 'amber', label: '', text, left };
  return { tone: 'neutral', label: '', text, left };
}

function selfDestructLine(proj) {
  const sd = proj.selfDestruct;
  if (!sd?.expiresAt) return null;
  const line = el('div', {
    class: 'tc-self-destruct',
    'data-expires-at': sd.expiresAt,
    'data-torn-down': sd.tornDownAt ? '1' : '',
    'data-project-name': proj.name,
    title: `Self-destruct timer: ${new Date(sd.expiresAt).toLocaleString()}`
  });
  // Extend only for people who may extend it (the server sends the Extend block only to the owner and Admins).
  const block = (state.status?.blocks || []).find((b) => b.actionType === 'extend' && b.projectId === proj.id);
  if (block) line._extend = extendButton(block);
  paintCountdown(line);
  return line;
}

function paintCountdown(node, now = Date.now()) {
  const view = countdownView(node.dataset.expiresAt, node.dataset.tornDown === '1', now);
  if (!view) return;
  node.className = `tc-self-destruct tone-${view.tone}`;
  const icon = el('span', { class: 'tc-self-destruct-icon', 'aria-hidden': 'true' });
  icon.innerHTML = UI_ICONS.activity;
  // The ticking text is aria-live off; the 2-hour threshold is announced once through the polite status region.
  // replaceChildren turns null into the text "null", so add the cue only when there is one.
  // The aria-label carries the full sentence; the ticking text itself is quiet (aria-live off).
  node.setAttribute('aria-label', `${node.dataset.projectName}: ${view.text.charAt(0).toLowerCase()}${view.text.slice(1)}`);
  node.setAttribute('role', 'timer');
  node.replaceChildren(icon, el('span', { class: 'tc-self-destruct-text', 'aria-live': 'off', text: view.text }), ...(node._extend ? [node._extend] : []));
  if (view.left !== undefined && view.left < SD_AMBER_MS && !node.dataset.announced) {
    node.dataset.announced = '1';
    if (node.dataset.wasAbove === '1') announce(`${node.dataset.projectName} self-destructs in ${formatCountdown(view.left)}.`);
  }
  if (view.left !== undefined && view.left >= SD_AMBER_MS) node.dataset.wasAbove = '1';
}

function announce(text) {
  let region = $('tc-sd-announcer');
  if (!region) {
    region = el('div', { id: 'tc-sd-announcer', class: 'tc-sr-only', role: 'status', 'aria-live': 'polite' });
    document.body.appendChild(region);
  }
  region.textContent = text;
  setTimeout(() => { if (region.textContent === text) region.textContent = ''; }, 8000);
}

/** One shared timer for every tile: each minute, each second in a final hour, and paused while the tab is hidden. */
function scheduleCountdowns() {
  clearTimeout(sdTimer);
  sdTimer = null;
  if (document.visibilityState === 'hidden') return;
  const nodes = [...document.querySelectorAll('.tc-self-destruct[data-expires-at]')];
  if (!nodes.length) return;
  const now = Date.now();
  for (const n of nodes) paintCountdown(n, now);
  const finalHour = nodes.some((n) => {
    const left = new Date(n.dataset.expiresAt).getTime() - now;
    return n.dataset.tornDown !== '1' && left > 0 && left < SD_HOUR_MS;
  });
  sdTimer = setTimeout(scheduleCountdowns, finalHour ? 1000 : 60_000 - (now % 60_000));
}
document.addEventListener('visibilitychange', scheduleCountdowns);

function renderProjects() {
  closeProjectStatusPopover();
  const grid = $('tc-projects-grid');
  grid.textContent = '';
  // Projects still being created come first, so the "Creating…" card is in view.
  const all = state.projects || [];
  const projects = [...all.filter((p) => p.pending), ...sortByOrder(all.filter((p) => !p.pending), state.userProjectOrder)];

  if (state.projectsError) {
    grid.classList.remove('is-capped');
    grid.appendChild(ui.errorState({
      title: 'Can’t reach IBM Cloud Projects right now',
      text: 'Your projects show here once Workplane can reach IBM Cloud Projects again.',
      retryText: 'Retry',
      onRetry: async () => {
        await loadProjects();
        renderProjects();
      }
    }));
    return;
  }

  if (projects.length === 0) {
    grid.classList.remove('is-capped');
    grid.appendChild(emptyView('projects', {}, () => openNewProjectDrawer('team'), { compact: false }));
    return;
  }

  for (const proj of projects) {
    const previewOutputs = bestOutputs(proj).slice(0, 2);

    const previewBox = el('div', { class: 'tc-outputs-preview' });
    if (previewOutputs.length === 0) {
      const clock = timingOf(proj);
      previewBox.appendChild(el('span', { class: 'tc-muted-sm', text: clock ? clock.text : workState(proj) ? 'Outputs show here when it finishes.' : proj.outputs?.length ? 'Its outputs are hidden. Reveal them in IBM Cloud Projects.' : emptyCopy('outputs').text }));
    } else {
      for (const out of previewOutputs) {
        // One anatomy for every row: label line + one-line value. A link value makes the whole label-and-value block
        // the link (a 44px target in every theme), so link rows are exactly as tall as plain ones.
        const href = outputExternalUrl(out.value, out.key);
        const kvChildren = [el('span', { class: 'tc-output-key', text: out.key }), el('span', { class: 'tc-output-value', text: out.value || '' })];
        let kv;
        if (href) {
          kv = createExternalLink(href, null, { className: 'tc-output-kv tc-output-link', title: `${out.key}: ${out.value} (open)` });
          kv.prepend(...kvChildren);
          kv.setAttribute('draggable', 'false');
        } else {
          kv = el('div', { class: 'tc-output-kv', title: `${out.key}: ${out.value}` }, kvChildren);
        }
        const row = el('div', { class: 'tc-output-preview-row' }, [
          kv,
          el('div', { class: 'tc-output-actions' }, [
            makeMiniIconButton(UI_ICONS.copy, `Copy ${out.key}`, false, (e) => copyText(out.value, `Copied ${out.key}`, e.currentTarget))
          ])
        ]);
        previewBox.appendChild(row);
      }
    }

    // Healthy projects show no pill (status only when it needs attention); screen readers still hear it. The pill comes
    // from the project's notices (public/projectNotices.js): the same ids, wording and severity as the Status pulse,
    // the details panel and the diagram.
    const pill = tilePill(proj, state.status);
    const statusBtn = !pill ? el('span', { class: 'tc-sr-only tc-project-healthy', text: `${proj.statusLabel || 'Deployed'}, healthy` }) : el('button', {
      type: 'button',
      class: `tc-state-pill tc-state-pill-btn tone-${pill.tone}${pill.working ? ' is-working' : ''}`,
      text: pill.label,
      title: `${pill.title} — click for details`,
      'data-notice-ids': pill.ids.join(' '),
      'aria-haspopup': 'dialog',
      'aria-expanded': 'false',
      draggable: 'false',
      onClick: (e) => {
        e.stopPropagation();
        openProjectStatusPopover(proj, statusBtn);
      }
    });

    // No overflow menu: the tile's actions are visible and quiet (the Details link; the diagram lives in project details).
    const card = el('article', { class: 'tc-project-card' }, [
      el('div', { class: 'tc-project-head' }, [
        el('div', {}, [
          el('h3', { class: 'tc-project-name', title: proj.name }, [proj.name, proj.sample ? el('span', { class: 'tc-sample-tag', title: 'Sample data, not a real project', text: 'Sample' }) : null]),
          el('div', { class: 'tc-project-sub' }, [
            el('span', { text: `${proj.region} · ${proj.configCount} ${proj.configCount === 1 ? 'config' : 'configs'}` })
          ]),
          projectRepoLine(proj.id),
          projectTrustLine(proj)
        ]),
        el('div', { class: 'tc-project-head-end' }, [statusBtn])
      ]),
      previewBox,
      // Who started it on the left, Details on the right.
      el('div', { class: 'tc-project-actions' }, [
        el('button', {
          type: 'button',
          class: 'tc-view-outputs-link',
          text: proj.pending ? 'Creating in IBM Cloud Projects…' : 'Details',
          'aria-label': proj.pending ? undefined : `Details for ${proj.name}: architecture, outputs and status`,
          disabled: proj.pending ? true : undefined,
          onClick: () => openProjectOutputsDrawer(proj.id)
        })
      ]),
      // The timer is the tile's footer bar (countdown left, Extend right), pinned to the bottom so it never reflows
      // the content above, and tiles in a row keep equal heights.
      selfDestructLine(proj)
    ]);
    if (proj.pending) {
      card.classList.add('is-pending');
      card.setAttribute('aria-busy', 'true');
      grid.appendChild(card);
      continue;
    }
    attachDragReorder(
      card,
      'application/x-tc-project',
      proj.id,
      () => projects.filter((p) => !p.pending).map((p) => p.id),
      (nextIds) => {
        optimistic({
          key: 'project-order',
          apply: () => {
            const before = state.userProjectOrder;
            state.userProjectOrder = nextIds;
            renderProjects();
            return () => {
              state.userProjectOrder = before;
              renderProjects();
            };
          },
          request: () => api('/api/me/app-prefs', { method: 'PUT', body: JSON.stringify({ projectOrder: nextIds }) })
        });
      },
      { label: proj.name }
    );
    grid.appendChild(card);
  }
  layoutProjectsGrid();
  scheduleCountdowns();
}

/** "v1.4.0 · CI passing" for a project with a repo (latest release and default-branch CI). */
const OWNER_SOURCE_TEXT = { started: 'Started it from Workplane', created: 'Created it in IBM Cloud', assigned: 'Set by an Admin' };

/**
 * The details panel's Owner row: who owns the project (they can extend its timer). Admins can change it with a people
 * picker of team members; the change is audited in Activity. Members see nothing when no owner is known.
 */
function projectOwnerRow(proj) {
  const owner = proj.owner;
  if (!owner && !isAdmin()) return null;
  const row = el('div', { class: 'tc-proj-owner-row', role: 'group', 'aria-label': 'Owner' });
  const draw = () => {
    const who = owner
      ? el('span', { class: 'tc-proj-owner-who' }, [
          (() => {
            const av = createAvatarElement({ name: owner.name, initials: owner.initials, avatarUrl: owner.avatarUrl, size: 'xs' });
            av.setAttribute('aria-hidden', 'true');
            return av;
          })(),
          el('strong', { text: owner.name }),
          el('span', { class: 'tc-muted-sm', text: OWNER_SOURCE_TEXT[owner.source] || '' })
        ])
      : el('span', { class: 'tc-muted-sm', text: 'No owner yet' });
    row.replaceChildren(
      el('span', { class: 'tc-label', text: 'Owner' }),
      who,
      isAdmin() ? el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-sm', text: owner ? 'Change owner' : 'Set owner', 'aria-label': `${owner ? 'Change owner' : 'Set owner'} of ${proj.name}`, onClick: pick }) : ''
    );
  };
  const pick = async () => {
    if (!state.team) await loadTeam().catch(() => null);
    const members = (state.team?.members || []).slice().sort((a, b) => String(a.name || a.email).localeCompare(String(b.name || b.email)));
    const select = el('select', { class: 'tc-input', 'aria-label': `New owner of ${proj.name}` }, [
      el('option', { value: '', text: 'Pick a team member' }),
      ...members.map((m) => el('option', { value: m.iamId || m.email, text: m.name || m.email, ...(owner && m.name === owner.name ? { selected: true } : {}) }))
    ]);
    const save = el('button', {
      type: 'button',
      class: 'tc-btn tc-btn-sm',
      text: 'Save owner',
      onClick: async () => {
        if (!select.value) return select.focus();
        save.disabled = true;
        try {
          const resp = await api(`/api/projects/${encodeURIComponent(proj.id)}/owner`, { method: 'POST', body: JSON.stringify({ member: select.value }) });
          state.projects = (state.projects || []).map((p) => (p.id === proj.id ? { ...p, owner: resp.owner } : p));
          renderProjects();
          showToast(`${resp.owner.name} now owns ${proj.name}`);
          openProjectOutputsDrawer(proj.id);
        } catch (err) {
          save.disabled = false;
          showError(err?.message || "Couldn't change the owner. Try again.");
        }
      }
    });
    row.replaceChildren(el('span', { class: 'tc-label', text: 'Owner' }), select, save, el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-sm', text: 'Cancel', onClick: draw }));
    select.focus();
  };
  draw();
  return row;
}

/**
 * Workplane couldn't add the project to its deploy profile's trust (IAM refused or couldn't be reached): say so on the
 * tile, so it isn't only in the logs. Deploy tries again; an Admin can add the project in IBM Cloud IAM.
 */
function projectTrustLine(proj) {
  if (!proj?.deployTrust || proj.deployTrust.ok !== false) return null;
  const ids = proj.deployTrust.transactionId ? ` (transaction ID ${proj.deployTrust.transactionId})` : '';
  return el('p', { class: 'tc-project-trust tc-field-note is-blocking', role: 'note', text: `Workplane couldn't add this project to its deploy profile's trust: ${proj.deployTrust.reason || 'IAM refused it'}${ids}. Deploy tries again; an Admin can add it in IBM Cloud IAM.` });
}

function projectRepoLine(projectId) {
  const info = state.repoInsights?.projects?.[projectId];
  if (!info) return null;
  const line = el('div', { class: 'tc-project-repo' });
  if (info.error) {
    line.appendChild(createExternalLink(info.url, `${info.repo} ↗`, { className: 'tc-repo-link' }));
    return line;
  }
  line.appendChild(createExternalLink(info.release?.url || info.url, info.release ? info.release.tag : info.repo, { className: 'tc-repo-link', title: info.repo }));
  if (info.ci) {
    const c = info.ci;
    const failing = ['failure', 'timed_out', 'startup_failure'].includes(c.conclusion);
    const label = c.status !== 'completed' ? 'CI running' : failing ? 'CI failing' : c.conclusion === 'success' ? 'CI passing' : `CI ${c.conclusion || c.status}`;
    line.appendChild(
      createExternalLink(c.url, label, { className: `tc-state-pill ${failing ? 'tone-yellow' : c.conclusion === 'success' ? 'tone-green' : 'tone-neutral'} tc-repo-badge`, title: `${c.name} on ${c.branch}` })
    );
  }
  return line;
}

async function loadRepoInsights() {
  if (!Object.keys(state.config?.projectRepos || {}).length) {
    state.repoInsights = null;
    return;
  }
  try {
    state.repoInsights = await api('/api/repo/insights');
  } catch {
    state.repoInsights = null;
  }
}

function renderShortcuts() {
  const row = $('tc-shortcuts-row');
  row.textContent = '';
  const admin = isAdmin();
  // User view shows what members see: Admin-only shortcuts stay out (the server already drops them for members).
  const shortcuts = (state.config?.shortcuts || []).filter((s) => admin || !s.adminOnly);
  row.classList.toggle('is-reorderable', admin && shortcuts.length > 1);
  if (!shortcuts.length) row.appendChild(emptyView('shortcuts'));
  shortcuts.forEach((s, i) => {
    const label = el('span', {}, [
      /^[a-f0-9]{32}$/.test(String(s.iconId || '')) ? el('img', { class: 'tc-shortcut-icon', src: `/app-icons/${s.iconId}`, alt: '', width: '16', height: '16', loading: 'lazy', onError: (e) => e.target.remove() }) : null,
      document.createTextNode(`${s.label} ↗`)
    ]);
    const pill = createExternalLink(s.url, label, { className: 'tc-shortcut-pill' });
    // Admins drag a shortcut into place; the new order saves for everyone.
    if (admin && shortcuts.length > 1) {
      pill.title = `${s.label}: open, or drag to reorder for the whole team`;
      attachDragReorder(pill, 'application/x-tc-shortcut', s.id || `s${i}`, null, (ids) => {
        const byId = new Map(shortcuts.map((x, j) => [x.id || `s${j}`, x]));
        const next = ids.map((id) => byId.get(id)).filter(Boolean);
        saveConfigPatch({ shortcuts: next }, { key: 'shortcuts-order', saved: 'Shortcut order saved for everyone' });
      }, { label: s.label });
    }
    row.appendChild(pill);
  });
}

const cardHelpers = {
  el, ui, api, state, isAdmin, openDrawer, saveConfigPatch, policyLocked, policyLockBadge, repoReadOnly, repoReadOnlyNotice, afterRepoEdit, showToast, showError,
  openActivity: openActivityDrawer,
  canSeeActivity: () => isAdmin() || state.config?.activityAdminsOnly !== true,
  openProject: (id) => {
    if (!(state.projects || []).some((p) => p.id === id)) return false;
    openProjectOutputsDrawer(id);
    return true;
  }
};
initCards(cardHelpers);
initCardsPanel(cardHelpers);

const HOME_SECTIONS = [
  { id: 'ask', label: 'Ask Workplane' },
  { id: 'cards', label: 'Cards' },
  { id: 'glance', label: 'Team notes & status pulse' },
  { id: 'apps', label: 'Apps' },
  { id: 'projects', label: 'Projects' },
  { id: 'shortcuts', label: 'Shortcuts' }
];
const HOME_SECTION_IDS = HOME_SECTIONS.map((s) => s.id);

/** The saved home layout with every known section placed (defaults fill any gaps). */
function homeLayout(cfg = state.config) {
  const raw = cfg?.homeLayout || {};
  const order = (Array.isArray(raw.order) ? raw.order : []).filter((id) => HOME_SECTION_IDS.includes(id));
  if (order.includes('ask') && !order.includes('cards')) order.splice(order.indexOf('ask') + 1, 0, 'cards');
  for (const id of HOME_SECTION_IDS) if (!order.includes(id)) order.push(id);
  const hidden = (Array.isArray(raw.hidden) ? raw.hidden : []).filter((id) => HOME_SECTION_IDS.includes(id));
  return { order: [...new Set(order)], hidden: [...new Set(hidden)] };
}

/** Put the home sections in the admin's order and hide the ones they turned off. */
function applyHomeLayout() {
  const main = $('top');
  if (!main) return;
  const { order, hidden } = homeLayout();
  for (const id of order) {
    const section = main.querySelector(`[data-home-section="${id}"]`);
    if (!section) continue;
    main.appendChild(section);
    section.classList.toggle('is-layout-hidden', hidden.includes(id));
  }
}

function renderAll() {
  applyDesignTokens(state.config);
  applyHomeLayout();
  renderBrandAndHeader();
  renderBroadcast();
  renderAiMeter();
  renderNotes();
  renderStatusPulse();
  renderHomeCards();
  renderApps();
  renderProjects();
  renderShortcuts();
  requestAnimationFrame(() => {
    updateScrollFade($('tc-projects-grid'));
    updateScrollFade(document.querySelector('.tc-shortcuts-row'));
  });
}

/**
 * Save console settings optimistically: the page shows the patch at once and takes the server's config
 * when it answers. In pull-request mode the server keeps the current config until the PR merges, so the
 * answer puts the old values back and the section shows "Pending review: PR #N".
 * `redraw` re-renders an open drawer or panel after each step; `control` is the one button to disable.
 */
/* Curated IBM Design Language colors for Customize: each with a lighter partner that reads on dark backgrounds. */
const COLOR_PALETTE = [
  { id: 'blue', name: 'Blue', light: '#0F62FE', dark: '#78A9FF' },
  { id: 'navy', name: 'Navy', light: '#002D9C', dark: '#A6C8FF' },
  { id: 'cyan', name: 'Cyan', light: '#0072C3', dark: '#33B1FF' },
  { id: 'teal', name: 'Teal', light: '#007D79', dark: '#08BDBA' },
  { id: 'green', name: 'Green', light: '#198038', dark: '#42BE65' },
  { id: 'purple', name: 'Purple', light: '#8A3FFC', dark: '#A56EFF' },
  { id: 'magenta', name: 'Magenta', light: '#D02670', dark: '#FF7EB6' },
  { id: 'red', name: 'Red', light: '#DA1E28', dark: '#FF8389' },
  { id: 'charcoal', name: 'Charcoal', light: '#262626', dark: '#F4F4F4' },
  { id: 'slate', name: 'Slate', light: '#343A3F', dark: '#C1C7CD' }
];

/** White or near-black text, whichever reads better on a hex background (WCAG relative luminance). */

const ACCENT_TOKEN = '--tc-accent-blue';

/** The console logo as a PNG data URL for the sign-in page ('' if the browser can't draw it). */
async function logoToPng(key, customUrl, size = 256) {
  let src;
  if (key === 'custom' && customUrl) {
    src = customUrl;
  } else {
    const svg = (BRAND_ICONS[key] || BRAND_ICONS.team)
      .replace(/<!--[\s\S]*?-->/g, '')
      .trim()
      .replace(/currentColor/g, '#ffffff')
      .replace(/\swidth="\d+"/, ` width="${size}"`)
      .replace(/\sheight="\d+"/, ` height="${size}"`);
    src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  }
  try {
    const img = new Image();
    if (/^https:/i.test(src)) img.crossOrigin = 'anonymous';
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
      img.src = src;
    });
    const w = img.naturalWidth || size;
    const h = img.naturalHeight || size;
    const scale = Math.min(1, size / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } catch {
    return '';
  }
}

function saveConfigPatch(patch, { redraw = null, control = null, key = 'config', saved = 'Saved', extra = null, failToast = '' } = {}) {
  const draw = () => {
    renderAll();
    if (redraw) redraw();
  };
  return optimistic({
    key,
    control,
    apply: () => {
      const before = state.config;
      state.config = { ...before, ...structuredClone(patch) };
      draw();
      return () => {
        state.config = before;
        draw();
      };
    },
    request: () => api('/api/config', { method: 'PUT', body: JSON.stringify(extra ? { ...patch, ...extra } : patch) }),
    reconcile: (updated) => {
      const { pendingReview, repoCommit, repoSyncing, loginUiSync, ...cfg } = updated || {};
      if (loginUiSync && !loginUiSync.synced && loginUiSync.mode !== 'demo') showToast(loginUiSync.message);
      // /api/config PUT returns the stored config; keep the per-person fields that only GET adds.
      state.config = { ...state.config, ...cfg };
      draw();
    },
    saved,
    failToast
  });
}

/* Unified right-hand drawer (strictly one active at a time): the shell is ui.createDrawer. */
let drawerShell = null;
function drawerController() {
  if (!drawerShell) {
    drawerShell = ui.createDrawer({
      drawer: $('tc-drawer'),
      backdrop: $('tc-backdrop'),
      body: $('tc-drawer-body'),
      title: $('tc-drawer-title'),
      subtitle: $('tc-drawer-sub'),
      closeBtn: $('tc-drawer-close')
    });
  }
  return drawerShell;
}

/* ---------- Unsaved changes ----------
   Panels with an explicit Save mark their editable area with data-dirty-section="<name>" (Customize, the skill editor,
   template inputs). Typing there makes the drawer dirty until a save succeeds, the panel re-renders (Reset, Cancel) or
   the person discards. Closing the drawer, switching Customize tabs or opening another drawer while dirty asks first,
   in the page (ui.unsavedPrompt), and the browser warns before leaving the page. */
const dirty = { section: '', root: null };
function markDirty(section, root) {
  dirty.section = section;
  dirty.root = root;
}
function clearDirty() {
  dirty.section = '';
  dirty.root = null;
}
function isDirty() {
  return Boolean(dirty.section && dirty.root && dirty.root.isConnected && !dirty.root.closest('[hidden]'));
}
document.addEventListener('input', trackDirtyEvent, true);
document.addEventListener('change', trackDirtyEvent, true);
function trackDirtyEvent(e) {
  const t = e.target;
  if (!(t instanceof Element) || t.matches('input[type="search"]') || t.closest('[data-no-dirty]')) return;
  const root = t.closest('[data-dirty-section]');
  if (root) markDirty(root.dataset.dirtySection, root);
}
window.addEventListener('beforeunload', (e) => {
  if (!isDirty() && !keptPanel?.dirty.section && !state.notesEditing) return;
  e.preventDefault();
  e.returnValue = '';
});

/** Run `proceed` now, or after the person answers the unsaved-changes prompt (Save runs the panel's Save first). */
function guardUnsaved(proceed) {
  if (!isDirty()) {
    clearDirty();
    proceed();
    return;
  }
  const root = dirty.root;
  const saveBtn = [...root.querySelectorAll('button')].find((b) => !b.disabled && b.offsetParent !== null && /^save\b/i.test(b.textContent.trim()));
  ui.unsavedPrompt({
    section: dirty.section,
    onSave: saveBtn
      ? async () => {
          saveBtn.click();
          await new Promise((r) => setTimeout(r, 0));
          await settleSaves();
          clearDirty();
          proceed();
        }
      : null,
    onDiscard: () => {
      clearDirty();
      proceed();
    },
    onKeep: () => root.querySelector('input, textarea, select')?.focus()
  });
}

// A drawer opened over another (the architecture viewer from project details) keeps a way back: closing it (×,
// Escape, backdrop or the browser's Back) reopens the panel underneath as it was, instead of closing everything.
let drawerReturn = null;
function returnToPrevious() {
  const ret = drawerReturn;
  drawerReturn = null;
  drawerController().element.classList.remove('tc-drawer-full');
  ret();
}
window.addEventListener('popstate', () => {
  if (drawerReturn) returnToPrevious();
});

function closeOverlays() {
  if (drawerReturn) {
    if (history.state?.tcStacked) history.back(); // popstate restores the panel
    else returnToPrevious();
    return;
  }
  guardUnsaved(() => {
    state.activeDrawer = null;
    drawerController().close();
    drawerController().element.classList.remove('tc-drawer-full');
    if (state.config) applyDesignTokens(state.config);
  });
}

/**
 * The panel a viewer covers (stackDrawer), kept whole until the viewer closes. Work that finishes in the meantime (a
 * project being created) still changes it, so it's right when it comes back.
 */
let keptPanel = null;
/** The start form's create request while it runs (a promise), in whichever panel it was sent from. */
let creatingProject = null;
/** True while this panel is on screen or kept under a viewer. */
const panelOpen = (key) => state.activeDrawer === key || keptPanel?.key === key;

/**
 * Open a viewer over the current panel and, when it closes, put the same panel back: its own elements (so typed values,
 * loaded lists and open tiles are untouched), its scroll and its focus. `open(returnTo)` opens the viewer.
 */
function stackDrawer(open, onReturn = () => {}) {
  const body = $('tc-drawer-body');
  const shell = drawerController();
  const was = {
    key: state.activeDrawer,
    title: $('tc-drawer-title').textContent,
    subtitle: $('tc-drawer-sub').textContent,
    width: Number.parseInt(shell.element.style.getPropertyValue('--drawer-width'), 10) || 460,
    holder: el('div'),
    top: body.scrollTop,
    focus: document.activeElement,
    dirty: { ...dirty }
  };
  // Its elements move together, so code that redraws part of the panel works the same while it's covered.
  was.holder.append(...body.childNodes);
  // Nothing is lost, so unsaved edits underneath don't ask now; leaving the page still warns (beforeunload).
  clearDirty();
  keptPanel = was;
  open(() => {
    keptPanel = null;
    shell.element.querySelector('.tc-drawer-head-actions')?.remove();
    state.activeDrawer = was.key;
    shell.open(was.key, was.title, was.subtitle, was.width, (b) => b.append(...was.holder.childNodes));
    if (was.dirty.root?.isConnected) Object.assign(dirty, was.dirty);
    const settle = () => {
      body.scrollTop = was.top;
      // Redrawn meanwhile: the same control, by its name.
      const name = was.focus?.dataset?.returnFocus;
      const focus = was.focus?.isConnected ? was.focus : name && [...body.querySelectorAll('[data-return-focus]')].find((n) => n.dataset.returnFocus === name);
      focus?.focus?.({ preventScroll: true });
    };
    settle();
    // The shell scrolls every panel to its top on the next frame: run after that.
    requestAnimationFrame(() => requestAnimationFrame(settle));
    // Deploys moved on while this panel was covered: bring its progress up to date.
    refreshWork();
    onReturn();
  });
}

function openDrawer(key, title, subtitle, widthPx, renderFn, { returnTo = null } = {}) {
  // Opening another drawer (or a deep link) while this one has unsaved edits asks first.
  if (state.activeDrawer && isDirty()) {
    guardUnsaved(() => openDrawer(key, title, subtitle, widthPx, renderFn, { returnTo }));
    return;
  }
  // The same for edits in the panel under a viewer: opening something else drops that panel too.
  if (!returnTo && keptPanel?.dirty.section) {
    const kept = keptPanel;
    ui.unsavedPrompt({
      section: kept.dirty.section,
      onDiscard: () => {
        kept.dirty = { section: '', root: null };
        openDrawer(key, title, subtitle, widthPx, renderFn);
      },
      // Back to what was typed, not to the viewer over it.
      onKeep: () => { if (keptPanel === kept) closeOverlays(); }
    });
    return;
  }
  if (returnTo) {
    if (!drawerReturn) history.pushState({ ...(history.state || {}), tcStacked: true }, '');
    drawerReturn = returnTo;
  } else if (drawerReturn) {
    drawerReturn = null;
    keptPanel = null;
    if (history.state?.tcStacked) history.replaceState({ ...history.state, tcStacked: false }, '');
  }
  clearDirty();
  closeProjectStatusPopover();
  drawerController().element.classList.remove('tc-drawer-full');
  // Only the Profile drawer adds an avatar to the shared header: take it away for every other panel.
  drawerController().element.querySelector('.tc-profile-head-avatar')?.remove();
  // Header actions belong to the panel that added them (the architecture viewer).
  drawerController().element.querySelector('.tc-drawer-head-actions')?.remove();
  state.activeDrawer = key;
  drawerController().open(key, title, subtitle, widthPx, renderFn);
}

/** A value as compared with its default: trimmed, true/false and numbers normalized, JSON re-serialized. */
function normalizeInputValue(value) {
  const t = String(value ?? '').trim();
  if (/^(true|false)$/i.test(t)) return t.toLowerCase();
  if (t !== '' && Number.isFinite(Number(t))) return String(Number(t));
  if (/^[[{]/.test(t)) {
    try {
      return JSON.stringify(JSON.parse(t));
    } catch {
      // not JSON: compare as text
    }
  }
  return t;
}
const fieldValue = (input) => (input.type === 'checkbox' ? String(input.checked) : input.value);

/**
 * Wrap a field with a "Restore default" control that shows only while the value differs from its default
 * (compared normalized) and puts the default back. Read-only and locked fields get no control.
 */
function withRestoreDefault(input, defaultValue, label) {
  const wrap = el('div', { class: 'tc-restore-wrap' }, [input]);
  if (input.readOnly || input.disabled || defaultValue === undefined || defaultValue === null) return wrap;
  const shown = String(defaultValue) === '' ? 'empty' : String(defaultValue).slice(0, 60);
  const btn = el('button', {
    type: 'button',
    class: 'tc-restore-btn',
    'aria-label': `Restore default for ${label}`,
    title: `Restore default (${shown})`,
    text: '↺ Default',
    hidden: true
  });
  const sync = () => { btn.hidden = normalizeInputValue(fieldValue(input)) === normalizeInputValue(defaultValue); };
  btn.addEventListener('click', () => {
    if (input.type === 'checkbox') input.checked = normalizeInputValue(defaultValue) === 'true';
    else input.value = String(defaultValue);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    sync();
    input.focus();
  });
  input.addEventListener('input', sync);
  input.addEventListener('change', sync);
  wrap.append(btn);
  sync();
  return wrap;
}

/** A catalog input's default as form text: JSON for arrays and objects, '' for none. */
function catalogDefaultText(v) {
  if (v.sensitive || v.defaultTooLarge || v.default === undefined || v.default === null) return '';
  return typeof v.default === 'object' ? JSON.stringify(v.default, null, 2) : String(v.default);
}

/** True when a required input has no default, so the person must fill it in. */
function catalogInputNeedsValue(v) {
  const has = typeof v.hasDefault === 'boolean' ? v.hasDefault : String(v.default ?? '').trim() !== '';
  return Boolean(v.required) && !has && !v.readOnly;
}

/** The input's kind (from the server's normalized model; older saved templates fall back to the default's shape). */
function catalogInputKind(v) {
  if (v.kind) return v.kind;
  if (v.sensitive) return 'secret';
  if (Array.isArray(v.options) && v.options.length) return 'select';
  const t = catalogDefaultText(v).trim();
  if (/^(true|false)$/i.test(t)) return 'boolean';
  if (/^[[{]/.test(t)) return 'json';
  if (t !== '' && Number.isFinite(Number(t))) return 'number';
  return 'string';
}

/**
 * The control for a catalog input, by kind: password (masked, never prefilled), switch, number, select, JSON editor
 * (with a parse check) or text. Read-only inputs come locked.
 */
/** One-line reasons for a template's resource group label (the tag's toggletip). */
const DEPLOY_TARGET_WHY = {
  'your-group': 'Workplane fills its resource group input with a group your Admins allow, so it deploys there under your team’s rules.',
  'own-group': 'This template sets up account-level things (resource groups, network rules or IAM), so an Admin deploys it with their own access.',
  checking: 'Workplane is reading this template’s inputs from IBM Cloud while it imports; the tile then says where it deploys.'
};

/**
 * The resource group label a tile shows, or null for none. Display only (the server still checks the group when a
 * project starts): "Checking resource group…" while the import runs; nothing when the import failed or the inputs
 * are otherwise unknown (the tile already shows the import error); the real label once the inputs are known.
 */
function deployTargetTag(item) {
  if (item?.deployTarget === 'your-group') return { text: 'Deploys to your group', why: `${DEPLOY_TARGET_WHY['your-group']} (${(item.allowedResourceGroups || []).join(' or ') || 'your team’s resource group'})` };
  if (item?.deployTarget === 'own-group') return { text: 'No team resource group input · Admins only', why: DEPLOY_TARGET_WHY['own-group'] };
  if (item?.deployTarget === 'checking' && (item.importState === 'importing' || (item.updating && !item.updating.error))) return { text: 'Checking resource group…', why: DEPLOY_TARGET_WHY.checking };
  return null;
}

let whySeq = 0;
/**
 * A quiet tag with a toggletip: the label, then a small info icon button (ui.toggleButton, Carbon "information")
 * that shows one line. It opens on click, tap or keyboard, never on hover, and floats above the tags, so nothing under
 * it moves. Escape, a click elsewhere or tabbing away closes it. Keyboard and screen reader friendly, unlike a title tooltip.
 */
function whyTag(text, why) {
  const id = `tc-why-${++whySeq}`;
  const tip = el('span', { class: 'tc-toggletip', id, role: 'note', hidden: true, text: why });
  const outside = (e) => { if (!tag.contains(e.target)) show(false); };
  const show = (open) => {
    tip.hidden = !open;
    btn.setExpanded(open);
    document[open ? 'addEventListener' : 'removeEventListener']('click', outside, true);
  };
  const btn = ui.toggleButton({ labels: [`Why: ${text}`, `Why: ${text}`], icon: iconSpan(CARBON_UI_ICONS.information, 'tc-toggletip-icon'), controls: id, className: 'tc-toggletip-btn', onToggle: show });
  btn.addEventListener('click', (e) => e.stopPropagation());
  btn.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !tip.hidden) {
      e.preventDefault(); // closes the note, not the panel under it
      e.stopPropagation();
      show(false);
    }
  });
  // Selecting the note's text moves focus to the card around it: that isn't leaving.
  btn.addEventListener('focusout', (e) => { if (e.relatedTarget && !e.relatedTarget.contains(tag)) show(false); });
  const tag = el('span', { class: 'tc-tag tc-tag-quiet tc-tag-why' }, [el('span', { text }), btn, tip]);
  return tag;
}

/**
 * A small "Why?" link next to a locked or disabled deploy control: opens Manage team → "What members can and can't
 * do", scrolled to the line that explains it (`topic`: groups, owner).
 */
function whyLink(topic, label = 'Why?') {
  return el('button', {
    type: 'button',
    class: 'tc-link-btn tc-why-link',
    text: label,
    'aria-label': `${label} Open what members can and can’t do`,
    onClick: (e) => {
      e.stopPropagation();
      openTeamDrawer({ capability: topic });
    }
  });
}

/**
 * The resource group field on Configure & launch: Workplane fills it with an allowed group and locks it ("Deploys go
 * to <group>, set by your Admins"), or offers a picker when Admins allow several. A template that creates its own
 * group gets a warning instead (only Admins reach it). Null when there's nothing to show.
 */
function resourceGroupField(item) {
  if (item?.deployTarget === 'own-group') {
    return {
      node: ui.notice({ tone: 'warning', title: 'No team resource group input · Admins only', text: 'This template has no resource group input Workplane can fill: it makes its own resource group or uses the account’s Default group, and may set up account-level things. Workplane creates it as a draft without its deploy profile; finish in IBM Cloud Projects and deploy it with your own access.' }),
      value: () => ''
    };
  }
  const groups = Array.isArray(item?.allowedResourceGroups) ? item.allowedResourceGroups : [];
  if (!groups.length) return null;
  const id = 'tc-cat-resource-group';
  const checking = item?.deployTarget === 'checking';
  const noteText = (g) => (checking ? `Workplane reads this template’s resource group input when you start it and fills it with ${g}, set by your Admins.` : `Deploys go to ${g}, set by your Admins.`);
  const note = el('p', { id: `${id}-help`, class: 'tc-muted-sm tc-cat-help' }, [noteText(groups[0]), ' ', whyLink('groups')]);
  let input;
  if (groups.length === 1) {
    // One allowed group: a read-only line, not a lone control.
    const line = el('p', { class: 'tc-rg-readonly', id }, [el('strong', { text: groups[0] })]);
    const node = el('div', { class: 'tc-cat-field' }, [
      el('span', { class: 'tc-label', id: `${id}-label` }, ['Resource group', el('span', { class: 'tc-tag tc-tag-gray', text: 'Set by your Admins' })]),
      line,
      note
    ]);
    line.setAttribute('aria-labelledby', `${id}-label`);
    line.setAttribute('aria-describedby', note.id);
    return { node, value: () => groups[0] };
  } else {
    input = el('select', { class: 'tc-select', id, 'aria-describedby': note.id }, groups.map((g) => el('option', { value: g, text: g })));
    input.addEventListener('change', () => { note.replaceChildren(noteText(input.value), ' ', whyLink('groups')); });
  }
  const node = el('div', { class: 'tc-cat-field' }, [
    el('label', { class: 'tc-label', for: id }, ['Resource group', el('span', { class: 'tc-tag tc-tag-gray', text: 'Set by your Admins' })]),
    input,
    note
  ]);
  return { node, value: () => input.value };
}

function catalogInputControl(v) {
  const kind = catalogInputKind(v);
  const def = catalogDefaultText(v);
  const locked = Boolean(v.locked || v.readonly || v.readOnly || v.defaultTooLarge);
  const aria = v.label || v.key;
  let input;
  if (kind === 'secret') {
    input = el('input', { type: 'password', class: 'tc-input', autocomplete: 'new-password', spellcheck: 'false', 'aria-label': aria, placeholder: v.hasDefault ? 'Leave empty to keep the catalog’s value' : 'Enter a value' });
  } else if (kind === 'boolean') {
    input = el('input', { type: 'checkbox', role: 'switch', class: 'tc-toggle-input', 'aria-label': aria });
    input.checked = def.trim().toLowerCase() === 'true';
  } else if (kind === 'select') {
    input = el('select', { class: 'tc-select', 'aria-label': aria }, [
      ...(def === '' ? [el('option', { value: '', text: 'Choose…' })] : []),
      ...v.options.map((o) => el('option', { value: String(o.value ?? o), text: String(o.label ?? o.value ?? o) }))
    ]);
    input.value = def;
  } else if (kind === 'json') {
    input = el('textarea', { class: 'tc-input tc-code-input', rows: String(Math.min(8, Math.max(3, def.split('\n').length))), spellcheck: 'false', 'aria-label': aria });
    input.value = def;
    input.dataset.json = '1';
    const check = () => {
      let ok = true;
      if (input.value.trim()) {
        try { JSON.parse(input.value); } catch { ok = false; }
      }
      input.setAttribute('aria-invalid', String(!ok));
      input.setCustomValidity(ok ? '' : 'Enter valid JSON');
    };
    input.addEventListener('input', check);
  } else if (kind === 'number') {
    input = el('input', { type: 'number', class: 'tc-input', step: 'any', value: def, 'aria-label': aria });
  } else {
    input = el('input', { type: 'text', class: 'tc-input', value: def, 'aria-label': aria });
  }
  if (catalogInputNeedsValue(v) && kind !== 'boolean') input.required = true;
  if (locked) {
    if (input.tagName === 'SELECT' || input.type === 'checkbox') input.disabled = true;
    else input.readOnly = true;
  }
  return input;
}

/** Who set a template input nobody can change here. */
function lockedByText(v) {
  return v.deployProfileLocked ? 'Set by Workplane' : v.teamLocked ? 'Set by your team' : 'Set by your catalog';
}

/** How a catalog input reads in the summary: masked secrets, On/Off, compact JSON, or the value. */
function catalogInputSummary(v) {
  const kind = catalogInputKind(v);
  if (kind === 'secret') return v.hasDefault ? '•••••••• (set in the catalog)' : 'Not set';
  if (v.defaultTooLarge) return 'Catalog default (too large to show here)';
  const def = catalogDefaultText(v);
  if (kind === 'boolean') return def.trim().toLowerCase() === 'true' ? 'On' : 'Off';
  if (kind === 'select') return String(v.options.find((o) => String(o.value) === def)?.label ?? (def || '—'));
  if (kind === 'json') {
    const compact = (() => { try { return JSON.stringify(JSON.parse(def)); } catch { return def; } })();
    return compact.length > 80 ? `${compact.slice(0, 77)}…` : compact || '—';
  }
  return def === '' ? '—' : def.length > 80 ? `${def.slice(0, 77)}…` : def;
}

/** "3 days" or "12 hours". */
function formatHours(h) {
  const n = Number(h) || 0;
  if (n >= 24 && n % 24 === 0) return `${n / 24} day${n === 24 ? '' : 's'}`;
  return `${n} hour${n === 1 ? '' : 's'}`;
}

/* 1. ProjectOutputsDrawer (460px) */
function openProjectOutputsDrawer(projectId) {
  const proj = state.projects.find((p) => p.id === projectId);
  if (!proj) return;
  openDrawer(`outputs:${proj.id}`, proj.name, `${proj.region} · ${(proj.outputs || []).length} outputs · ${proj.statusLabel}`, 460, (body) => {
    const topBar = el('div', { class: 'tc-drawer-actions' }, [
      createExternalLink(proj.consoleUrl, 'Open in IBM Cloud console ↗', { className: 'tc-btn-subtle tc-btn-sm' }),
      el('button', {
        type: 'button',
        class: 'tc-btn-subtle tc-btn-sm',
        text: 'Export JSON',
        onClick: () => {
          const blob = new Blob([JSON.stringify(proj.outputs || [], null, 2)], { type: 'application/json' });
          const u = URL.createObjectURL(blob);
          const a = el('a', { href: u, download: `${proj.name}-outputs.json` });
          a.click();
          URL.revokeObjectURL(u);
        }
      })
    ]);
    const searchInput = el('input', { type: 'search', class: 'tc-input', placeholder: 'Filter outputs by key or value...', 'aria-label': 'Filter outputs' });
    const listWrap = el('div', { style: 'display:flex;flex-direction:column;gap:0.7rem;' });

    // Notices first: the project's one notices model (public/projectNotices.js), served with its architecture so the
    // panel and the diagram's badges always show the same ones. Hidden when there are none.
    const noticesBox = el('div', { class: 'tc-status-stack tc-drawer-status tc-proj-notices', role: 'list', 'aria-label': `Notices for ${proj.name}`, hidden: true });
    let served = [];
    let wasRunning = false;
    let noticesSig = '';
    const isRunning = () => Boolean(workState((state.projects || []).find((p) => p.id === proj.id) || proj));
    const readNotices = () => api(`/api/projects/${encodeURIComponent(proj.id)}/architecture`).then((d) => { served = Array.isArray(d?.notices) ? d.notices : []; renderNotices(); }).catch(() => {});
    const renderNotices = () => {
      // A new run is under way: the last one's failure is history here too, as on the tile and in Status pulse.
      const running = isRunning();
      const list = [...served, ...pulseOnlyNotices(proj.id, state.status?.blocks, served)].filter((n) => !running || n.kind !== 'failed');
      const extend = (state.status?.blocks || []).find((b) => b.actionType === 'extend' && b.projectId === proj.id);
      // Drawn again only when something changed, so focus stays on its buttons.
      const sig = JSON.stringify([list, extend]);
      if (sig === noticesSig) return;
      noticesSig = sig;
      noticesBox.replaceChildren(...list.map((n) => {
        const actions = [];
        if (n.kind === 'incident' && n.url) actions.push(createExternalLink(n.url, 'Details ↗', { className: 'tc-btn-subtle tc-btn-xs' }));
        if (n.kind === 'self-destruct' && extend) actions.push(extendButton(extend));
        return el('div', { class: `tc-status-block tone-${n.severity === 'red' ? 'red' : n.severity === 'yellow' ? 'yellow' : 'blue'} tc-status-split tc-proj-notice`, role: 'listitem', 'data-notice-id': n.id }, [
          el('span', { class: 'tc-status-dot', 'aria-hidden': 'true' }),
          el('span', { class: 'tc-status-body' }, [
            el('span', { class: 'tc-status-badge', text: n.title }),
            n.text ? el('span', { class: 'tc-status-text', text: n.text }) : null
          ]),
          ...(actions.length ? [el('span', { class: 'tc-proj-notice-actions' }, actions)] : [])
        ]);
      }));
      noticesBox.hidden = !list.length;
    };
    const deployBox = deployProgressBox(proj);
    renderNotices();
    syncPanelNotices = () => {
      if (!noticesBox.isConnected) return;
      const ended = wasRunning && !isRunning();
      wasRunning = isRunning();
      // How it ended is in the progress above; the last run's failure never comes back.
      if (ended) served = served.filter((n) => n.kind !== 'failed');
      renderNotices();
      if (ended) readNotices();
    };
    if (!proj.pending) readNotices();

    function drawOutputs(filter = '') {
      listWrap.textContent = '';
      const q = filter.trim().toLowerCase();
      const { pinned, unpinned, pinSet } = getOrderedOutputs(proj);
      const matches = (o) => !q || o.key.toLowerCase().includes(q) || String(o.value).toLowerCase().includes(q);
      const pinnedList = pinned.filter(matches);
      const otherList = unpinned.filter(matches);

      const renderGroup = (heading, items) => {
        if (!items.length) return;
        if (heading) listWrap.appendChild(el('div', { class: 'tc-label', text: heading }));
        for (const o of items) {
          const isPinned = pinSet.has(o.key);
          listWrap.appendChild(
            el('div', { class: 'tc-output-full-row' }, [
              el('div', { class: 'tc-output-full-top' }, [
                el('strong', { style: 'font-size:0.84rem;', text: o.key }),
                el('div', { class: 'tc-output-actions' }, [
                  makeMiniIconButton(UI_ICONS.copy, `Copy ${o.key}`, false, (e) => copyText(o.value, `Copied ${o.key}`, e.currentTarget)),
                  (() => {
                    const pinBtn = makeMiniIconButton(isPinned ? UI_ICONS.pinFilled : UI_ICONS.pin, isPinned ? 'Unpin' : 'Pin to project card', isPinned, () =>
                      togglePinOutput(proj.id, o.key)
                    );
                    pinBtn.disabled = isInFlight(`pin:${proj.id}:${o.key}`);
                    return pinBtn;
                  })()
                ])
              ]),
              el('div', {}, [renderOutputValue(o, 'tc-mono-val')])
            ])
          );
        }
      };

      // One list, pinned outputs first; the pin button shows which are pinned.
      renderGroup('', [...pinnedList, ...otherList]);
      if (!pinnedList.length && !otherList.length) {
        listWrap.appendChild(emptyView('outputs', { query: 'search' }));
      }
    }

    searchInput.addEventListener('input', () => drawOutputs(searchInput.value));
    drawOutputs();
    // The viewer opened from here comes back to this panel, scrolled where it was, focus on "Open full viewer".
    // architecture.js restores the scroll, zooms the preview back and moves focus once that's done.
    const reopenHere = () => {
      const top = $('tc-drawer-body').scrollTop;
      return () => {
        noteReturn(top);
        openProjectOutputsDrawer(proj.id);
      };
    };
    // Accordions (ui.collapsibleSection): Architecture, Outputs. Open state is remembered per session.
    const section = (key, title, children, openByDefault = true) => {
      const k = `tc-proj-section:${key}`;
      const saved = sessionStorage.getItem(k);
      return ui.collapsibleSection({ title, children, open: saved == null ? openByDefault : saved === '1', onToggle: (o) => sessionStorage.setItem(k, o ? '1' : '0') });
    };
    // A one click deploy's progress leads; then notices (if any), the actions row, the owner, then the accordions.
    if (deployBox) body.append(deployBox);
    if (proj.timerElsewhere) body.append(ui.notice({ title: 'Its self-destruct timer doesn’t run here', text: 'This project is outside Workplane’s resource group. Workplane doesn’t undeploy anything there, so it shows no countdown.' }));
    if (firstVisitNote(proj)) body.append(ui.notice({ title: 'Signing in the first time', text: firstVisitNote(proj), className: 'tc-first-visit' }));
    body.append(
      noticesBox,
      topBar,
      ...(proj.pending ? [] : [projectOwnerRow(proj)].filter(Boolean)),
      ...(proj.pending ? [] : [section('architecture', 'Architecture', [architecturePreview(proj.id, proj.name, { returnTo: reopenHere })])]),
      section('outputs', `Outputs (${(proj.outputs || []).length})`, [searchInput, listWrap])
    );
  });
}

function createAssistantAvatar() {
  const cfg = state.config || {};
  const av = el('span', { class: 'tc-assistant-avatar', 'aria-hidden': 'true' });
  if (cfg.assistantIcon === 'custom' && cfg.customAssistantIconUrl) {
    av.appendChild(el('img', { src: cfg.customAssistantIconUrl, alt: '' }));
  } else {
    av.innerHTML = ASSISTANT_ICONS[cfg.assistantIcon] || ASSISTANT_ICONS.spark;
  }
  return av;
}

/* 2. ChatDrawer (480px — Vibes-style composer, thinking state, copy & quick prompts) */
function openChatDrawer(initialPrompt = '', { prefill = '', attachments = [], askSkill = null, mentions = [], card = '' } = {}) {
  const askOff = state.config?.aiEnabled === false;
  const cmd0 = parseSkillCommand(initialPrompt || prefill || (askSkill ? `/${askSkill.name}` : ''));
  const fallbackRun = askOff && cmd0 && hasFallback(enabledSkills().find((s) => s.name === cmd0.skill));
  if (askOff && !fallbackRun && !card) {
    showToast('AI features are currently turned off by your Admin.');
    return;
  }
  const assistantName = state.config?.assistantName || 'Workplane';
  openDrawer('chat', `Ask ${assistantName}`, 'Answers from your team’s projects, status pulse, team notes and skills (refreshed every 2 minutes).', 480, (body) => {
    let sending = false;
    let activeSkill = null;
    // A skill waiting for the person's input (its question is the last assistant message); the next send runs it.
    let pendingSkill = null;
    const shell = el('div', { class: 'tc-chat-shell' });
    const messagesEl = scrollFade(el('div', { class: 'tc-chat-messages', role: 'log', 'aria-live': 'polite' }), { axis: 'y' });

    const form = el('form', { class: 'tc-chat-composer tc-skill-picker-host is-above' });
    const input = el('textarea', {
      class: 'tc-chat-composer-input',
      rows: '2',
      // Not when something is sent at once: a phone's keyboard would cover the answer.
      'data-autofocus': initialPrompt || attachments.length ? null : '',
      placeholder: narrowPlaceholder() ? 'Ask, or type / for skills, @ to search' : 'Ask anything, or type / for a skill, @ for a project, app or person',
      'aria-label': `Ask ${assistantName}`
    });
    const clearBtn = el('button', {
      type: 'button',
      class: 'tc-btn-subtle tc-btn-xs',
      text: 'New chat',
      hidden: true,
      onClick: () => {
        state.chatHistory = [];
        drawMessages();
        input.focus();
      }
    });
    const sendBtn = el('button', {
      type: 'submit',
      class: 'tc-chat-send-btn',
      'aria-label': 'Send message',
      title: 'Send (Enter)'
    });
    sendBtn.innerHTML = '<svg viewBox="0 0 20 20" width="17" height="17" aria-hidden="true"><path d="M10 16V4M5 9l5-5 5 5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    // Text attachments: paperclip, paste or drop onto the composer. Sent with the next question only, never stored.
    const tray = createAttachmentTray({ input, dropTarget: form, onChange: () => syncSendState() });
    // "@" mentions (projects, outputs, apps, people, shortcuts, catalog items): chips add context to the question.
    const mentionTray = createMentionTray({ input, host: form });

    const composerBar = el('div', { class: 'tc-chat-composer-bar' }, [
      el('div', { class: 'tc-chat-composer-left' }, [
        clearBtn,
        el('span', { text: enabledSkills().length ? 'Enter to send · / for skills' : 'Enter to send · Shift+Enter for new line' })
      ]),
      el('span', { class: 'tc-chat-composer-actions' }, [tray?.button, createDictationButton(input), sendBtn])
    ]);
    form.append(input, ...(mentionTray ? [mentionTray.wrap] : []), ...(tray ? [tray.wrap] : []), composerBar);

    function syncSendState() {
      sendBtn.disabled = sending || (!input.value.trim() && !tray?.items().length);
      clearBtn.hidden = sending || state.chatHistory.length === 0;
    }

    function autoGrow() {
      input.style.height = 'auto';
      input.style.height = `${Math.min(140, Math.max(44, input.scrollHeight))}px`;
    }

    input.addEventListener('input', () => {
      autoGrow();
      syncSendState();
    });
    // Before the Enter-to-send handler, so Enter in the open picker runs the skill instead.
    function askForInput(name, question) {
      pendingSkill = name;
      state.chatHistory.push({ role: 'assistant', content: question, actions: [], skill: { name, label: skillLabel(name) || '', summary: '', content: '' }, asks: true });
      drawMessages();
      input.value = '';
      autoGrow();
      syncSendState();
      input.focus();
    }
    /** A card someone picked from the / menu: straight from Workplane's data, with no AI. */
    async function showCard(name) {
      sending = true;
      drawMessages();
      try {
        const result = await fetchCard(name);
        state.chatHistory.push({ role: 'assistant', content: '', actions: [], cards: [result] });
      } catch (err) {
        showError(err);
      }
      sending = false;
      drawMessages();
      input.focus();
    }
    attachSkillPicker(input, (name) => runSkillFromButton(name, { send: sendPrompt, ask: askForInput }), showCard);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        if (!sendBtn.disabled) form.requestSubmit();
      }
    });

    function drawMessages() {
      messagesEl.textContent = '';
      if (!state.chatHistory.length && !sending) {
        const welcome = el('div', { class: 'tc-chat-msg assistant' }, [
          el('div', { class: 'tc-chat-msg-head' }, [
            el('div', { class: 'tc-chat-msg-ident' }, [createAssistantAvatar(), el('strong', { text: assistantName })])
          ]),
          el('p', { text: 'Ask what needs attention, how a project is doing, what’s in the team catalog or team notes, or how to connect a coding agent.' }),
          el('div', { class: 'tc-chat-empty-chips' }, [
            ...pillSkills().map((sk) =>
              skillPill(sk, { onClick: () => runSkillFromButton(sk.name, { send: sendPrompt, ask: askForInput }) })
            )
          ])
        ]);
        messagesEl.appendChild(welcome);
      }

      for (const msg of state.chatHistory) {
        const box = el('div', { class: `tc-chat-msg ${msg.role}` });
        if (msg.role === 'user') {
          if (msg.skill) {
            const rest = msg.content.replace(new RegExp(`^/${msg.skill}\\s*`), '');
            box.append(el('span', { class: 'tc-chat-skill-tag', title: `/${msg.skill}`, text: skillLabel(msg.skill) || `/${msg.skill}` }), rest ? ` ${rest}` : '');
          } else {
            box.textContent = msg.content;
          }
          if (msg.mentions?.length) {
            box.append(el('ul', { class: 'tc-attach-list is-sent', 'aria-label': 'Mentioned' }, msg.mentions.map((m) => mentionChip(m))));
          }
          if (msg.files?.length) {
            box.append(el('ul', { class: 'tc-attach-list is-sent', 'aria-label': 'Attached files' }, msg.files.map((f) => ui.fileChip({ name: f.name, meta: formatBytes(f.size) }))));
          }
        } else {
          const head = el('div', { class: 'tc-chat-msg-head' }, [
            el('div', { class: 'tc-chat-msg-ident' }, [createAssistantAvatar(), el('strong', { text: assistantName })]),
            msg.flow || msg.asks ? null : el('button', {
              type: 'button',
              class: 'tc-chat-copy-btn',
              text: msg.skill?.name ? 'Copy as Markdown' : 'Copy',
              title: 'Copy this reply as Markdown',
              onClick: (e) => copyText(msg.content, 'Copied as Markdown', e.currentTarget)
            })
          ]);
          box.appendChild(head);
          if (msg.skill?.name) {
            const skName = msg.skill.name;
            const skTitle = msg.skill.label || skillLabel(skName) || `/${skName}`;
            const toggleText = el('span', { class: 'tc-chat-skill-toggle', text: 'View skill' });
            let loaded = false;
            let bodyWrap = null;
            const details = disclosure({
              className: 'tc-chat-skill-details',
              headClass: 'tc-chat-skill-summary',
              bodyClass: 'tc-chat-skill-body',
              caret: false,
              head: [
                el('span', { class: 'tc-chat-skill-run-meta' }, [
                  el('span', { class: 'tc-muted-sm', text: msg.flow || msg.asks ? 'Running' : 'Ran' }),
                  el('span', { class: 'tc-chat-skill-pill', text: skTitle }),
                  skTitle !== `/${skName}` ? el('span', { class: 'tc-chat-skill-cmd', text: `/${skName}` }) : null
                ]),
                toggleText
              ],
              onToggle: (open, bodyEl) => showSkillBody(open, bodyEl)
            });
            async function showSkillBody(open, bodyEl) {
              bodyWrap = bodyEl;
              toggleText.textContent = open ? 'Hide skill' : 'View skill';
              if (!open || loaded) return;
              loaded = true;
              if (msg.skill.content) {
                bodyWrap.replaceChildren(skillViewer(msg.skill.content));
                return;
              }
              bodyWrap.replaceChildren(el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: 'Loading SKILL.md…' }));
              try {
                const res = await api(`/api/skills/${encodeURIComponent(skName)}`);
                msg.skill.content = res.content || '';
                bodyWrap.replaceChildren(skillViewer(msg.skill.content));
              } catch (err) {
                bodyWrap.replaceChildren(el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: err.message }));
              }
            }
            box.appendChild(details);
          }
          if (msg.flow) box.appendChild(flowHead(msg.flow));
          // A skill's cards come first. A card that answers a question goes under its sentence.
          const answers = msg.cards?.some((c) => c.card);
          const cardsBox = msg.cards?.length ? chatCards(msg.cards, { onEdit: (card, name) => openCardsPanel({ draft: card, name }) }) : null;
          if (cardsBox && !answers) box.appendChild(cardsBox);
          const contentWrap = el('div');
          renderMarkdownInto(contentWrap, msg.content);
          box.appendChild(contentWrap);
          if (cardsBox && answers) box.appendChild(cardsBox);
          if (msg.draft) box.appendChild(chatDraft(msg.draft));
          if (msg.error) {
            box.classList.add('is-error');
            const row = el('div', { class: 'tc-btn-group tc-chat-error-actions' }, [
              el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-sm', text: 'Retry', disabled: sending, onClick: () => msg.error.retry() })
            ]);
            box.appendChild(row);
            if (isAdmin() && msg.error.detail && msg.error.detail !== msg.content) {
              box.appendChild(disclosure({ className: 'tc-chat-error-details', head: [el('span', { class: 'tc-muted-sm', text: 'Details' })], body: [el('code', { text: msg.error.detail })] }));
            }
          }
          if (msg.notes?.length) box.appendChild(el('p', { class: 'tc-muted-sm tc-chat-attach-note', text: `Attachments: ${msg.notes.join(' · ')}. Not stored.` }));
          if (msg.fallback) {
            const note = { event_list: 'Ask is unavailable, so this is the plain list of changes (no AI, no tokens).', steps: 'Ask is unavailable, so these are the step’s plain instructions (no AI, no tokens).' }[msg.fallback.mode] || 'Ask is unavailable, so this is a plain tidy-up (no AI, no tokens).';
            box.appendChild(el('p', { class: 'tc-muted-sm tc-chat-fallback-note', text: note }));
          }
          if (Array.isArray(msg.actions) && msg.actions.length) {
            const actRow = el('div', { class: 'tc-btn-group', style: 'margin-top:0.65rem;flex-wrap:wrap;' });
            for (const act of msg.actions) {
              if (act.type === 'external') {
                actRow.appendChild(createExternalLink(act.url, `${act.label} ↗`, { className: 'tc-btn-subtle tc-btn-xs' }));
              } else if (act.type === 'copy') {
                actRow.appendChild(el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs', text: act.label, onClick: (e) => copyText(act.value, 'Copied URL', e.currentTarget) }));
              } else if (act.type === 'copy-mcp') {
                actRow.appendChild(el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs', text: act.label, onClick: (e) => copyText(buildMcpSnippet('bob'), 'Copied MCP JSON', e.currentTarget) }));
              } else if (act.type === 'save-team-note' && act.text) {
                actRow.appendChild(el('button', { type: 'button', class: 'tc-pill-cta tc-btn-xs', text: act.label, onClick: (e) => saveToTeamNotes(act.text, e.currentTarget) }));
              } else if (act.type === 'open-connect-ai') {
                actRow.appendChild(el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs', text: act.label, onClick: () => openConnectAiDrawer(act.tab) }));
              } else if (act.type === 'more-detail' && msg.prompt) {
                actRow.appendChild(el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs', text: act.label, onClick: () => sendPrompt(msg.prompt, { detail: true }) }));
              } else if (act.type === 'open-card-form') {
                actRow.appendChild(el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs', text: act.label, onClick: () => openCardsPanel({ add: true, draft: act.draft || null }) }));
              } else if (act.type === 'open-ai-settings') {
                actRow.appendChild(createSettingsLink({ label: act.label || 'Customize AI', tab: 'ai' }));
              } else if (act.type === 'request-allowance') {
                const reqBtn = el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs', text: act.label });
                reqBtn.addEventListener('click', async () => {
                  reqBtn.disabled = true;
                  try {
                    const r = await api('/api/ai/allowance-request', { method: 'POST', body: '{}' });
                    reqBtn.textContent = r.already ? 'Already asked today' : 'Asked. Admins will see it in Activity';
                  } catch (e) {
                    reqBtn.disabled = false;
                    showError(e);
                  }
                });
                actRow.appendChild(reqBtn);
              } else if (act.type === 'open-new-project') {
                actRow.appendChild(el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs', text: act.label, onClick: openNewProjectDrawer }));
              } else if (act.type === 'open-notes') {
                actRow.appendChild(el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs', text: act.label, onClick: () => { closeOverlays(); document.getElementById('tc-notes-heading')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }));
              }
            }
            box.appendChild(actRow);
          }
          if (msg.flow) box.appendChild(flowNav(msg));
        }
        messagesEl.appendChild(box);
      }

      if (sending) {
        messagesEl.appendChild(
          el('div', { class: 'tc-chat-msg assistant' }, [
            el('div', { class: 'tc-chat-thinking' }, [
              createAssistantAvatar(),
              el('span', { class: 'tc-chat-dots', 'aria-hidden': 'true' }, [el('span'), el('span'), el('span')]),
              activeSkill
                ? el('span', { class: 'tc-chat-running' }, [
                    `Running ${activeSkill.label}…`,
                    activeSkill.label !== `/${activeSkill.name}`
                      ? el('span', { class: 'tc-chat-running-cmd', text: `/${activeSkill.name}` })
                      : null
                  ])
                : el('span', { text: `${assistantName} is thinking…` })
            ])
          ])
        );
      }

      syncSendState();
      messagesEl.scrollTop = messagesEl.scrollHeight;
      if (focusFlow && !sending) {
        const target = [...messagesEl.querySelectorAll(`[data-flow-nav="${focusFlow}"]`)].pop();
        focusFlow = '';
        target?.focus();
      }
    }

    /* Step-by-step skills: one card per run that shows a step at a time. Steps already fetched are kept in the card,
       so Back and Next don't spend tokens twice; the flow lives in this chat and ends with New chat. */
    let focusFlow = '';
    function flowHead(flow) {
      const title = flow.steps[flow.index]?.title || flow.titles[flow.index] || '';
      return el('div', { class: 'tc-flow-head' }, [
        el('span', { class: 'tc-flow-count', text: `Step ${flow.index + 1} of ${flow.total}` }),
        title ? el('strong', { class: 'tc-flow-title', text: title }) : null,
        el('span', { class: 'tc-flow-dots', 'aria-hidden': 'true' }, Array.from({ length: flow.total }, (_, i) => el('span', { class: `tc-flow-dot${i === flow.index ? ' is-current' : i < flow.index ? ' is-done' : ''}` })))
      ]);
    }
    function flowNav(msg) {
      const flow = msg.flow;
      const last = flow.index >= flow.total - 1;
      return el('div', { class: 'tc-flow-nav', role: 'group', 'aria-label': `Step ${flow.index + 1} of ${flow.total}` }, [
        el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-sm', 'data-flow-nav': 'back', text: '← Back', disabled: sending || flow.index === 0, onClick: () => showFlowStep(msg, flow.index - 1, 'back') }),
        ui.copyButton({ text: msg.content, label: 'Copy', ariaLabel: 'Copy answer as Markdown', className: 'tc-btn-subtle tc-btn-sm' }),
        last
          ? el('span', { class: 'tc-flow-done tc-muted-sm', text: 'Last step' })
          : el('button', { type: 'button', class: 'tc-pill-cta tc-btn-sm tc-flow-next', 'data-flow-nav': 'next', text: `Next: ${flow.titles[flow.index + 1] || 'next step'} →`, disabled: sending, onClick: () => showFlowStep(msg, flow.index + 1, 'next') })
      ]);
    }
    async function showFlowStep(msg, index, focusOn = 'next') {
      const flow = msg.flow;
      if (index < 0 || index >= flow.total || sending) return;
      const show = (st) => {
        flow.index = index;
        msg.content = st.content;
        msg.actions = st.actions;
        msg.fallback = st.fallback;
      };
      focusFlow = index >= flow.total - 1 && focusOn === 'next' ? 'back' : focusOn;
      if (flow.steps[index]) {
        show(flow.steps[index]);
        drawMessages();
        return;
      }
      sending = true;
      activeSkill = { name: flow.skill, label: `${skillLabel(flow.skill) || `/${flow.skill}`} · step ${index + 1} of ${flow.total}` };
      drawMessages();
      try {
        const history = flow.steps.slice(0, index).filter(Boolean).map((st) => ({ role: 'assistant', content: st.content })).slice(-4);
        const resp = await askApi({ prompt: flow.args, skill: flow.skill, step: index, history });
        if (resp.skill) msg.skill = resp.skill;
        if (resp.step?.total) flow.total = resp.step.total;
        flow.steps[index] = { content: resp.reply, actions: resp.actions || [], fallback: resp.fallback || null, title: resp.step?.title || flow.titles[index] || '' };
        show(flow.steps[index]);
        if (enabledSkills().find((s) => s.name === flow.skill)?.fallbackMode === 'event_list') markCaughtUp('brief');
        if (resp.allowance) {
          state.aiUsage = { ...resp.allowance, aiEnabled: true };
          renderAiMeter();
        }
      } catch (err) {
        if (err.status === 429 && err.data?.allowance) {
          state.aiUsage = { ...err.data.allowance, aiEnabled: true };
          renderAiMeter();
        }
        const net = isNetworkError(err);
        showError(net ? NETWORK_ERROR_TEXT : err.message);
        if (!flow.steps.some(Boolean)) {
          flow.index = index;
          msg.content = net ? NETWORK_ERROR_TEXT : err.message;
          msg.actions = [];
          msg.error = { detail: err.message, retry: () => showFlowStep(msg, index, focusOn) };
        }
      } finally {
        sending = false;
        activeSkill = null;
        drawMessages();
      }
    }

    async function sendPrompt(text, { detail = false } = {}) {
      const files = detail ? [] : tray?.items() || [];
      const mentioned = detail ? [] : mentionTray?.items(text) || [];
      let q = String(text || '').trim();
      // The answer to a skill's question runs that skill (unless the person typed another command).
      if (pendingSkill && !detail && (q || files.length) && !q.startsWith('/')) q = `/${pendingSkill} ${q}`.trim();
      if (!detail) pendingSkill = null;
      q = q || (files.length ? ATTACH_DEFAULT_PROMPT : '');
      if (!q || sending) return;
      if (isAdmin() && q.toLowerCase() === '/add-skill') {
        openConnectAiDrawer('skills', { openAddSkill: true });
        return;
      }
      const cmd = parseSkillCommand(q);
      const localSkill = cmd ? enabledSkills().find((s) => s.name === cmd.skill) : null;
      if (localSkill && !detail && !files.length && Array.isArray(localSkill.steps) && localSkill.steps.length > 1) {
        state.chatHistory.push({ role: 'user', content: q, skill: cmd.skill });
        const flowMsg = {
          role: 'assistant',
          content: '',
          actions: [],
          prompt: q,
          skill: { name: cmd.skill, label: skillLabel(cmd.skill) || '', summary: localSkill.summary || '', content: '' },
          flow: { skill: cmd.skill, args: cmd.args, total: localSkill.steps.length, titles: localSkill.steps.map((st) => st.title), index: 0, steps: [] }
        };
        state.chatHistory.push(flowMsg);
        await showFlowStep(flowMsg, 0);
        input.focus();
        return;
      }
      activeSkill = cmd ? { name: cmd.skill, label: skillLabel(cmd.skill) || `/${cmd.skill}` } : null;
      state.chatHistory.push({ role: 'user', content: detail ? `More detail: ${q}` : q, skill: cmd?.skill || '', ...(files.length ? { files: files.map(({ name, size }) => ({ name, size })) } : {}), ...(mentioned.length ? { mentions: mentioned } : {}) });
      // The card the last answer showed, so “only us-south” can change it.
      const shownCard = state.chatHistory.slice(0, -1).findLast((m) => m.role === 'assistant')?.cards?.at(-1);
      const lastCard = shownCard?.name ? { name: shownCard.name, filters: shownCard.asked || {} } : shownCard?.draft ? { card: shownCard.draft } : null;
      sending = true;
      drawMessages();
      try {
        const resp = await askApi({
          prompt: cmd ? cmd.args : q,
          ...(cmd ? { skill: cmd.skill } : {}),
          detail,
          // File text goes with this request only; history carries just the questions and replies.
          ...(files.length ? { attachments: files.map(({ name, text }) => ({ name, text })) } : {}),
          ...(mentioned.length ? { mentions: mentioned } : {}),
          ...(lastCard && !cmd && !detail ? { card: lastCard } : {}),
          history: state.chatHistory.filter((m) => !m.error && !m.asks).slice(-7, -1).map(({ role, content }) => ({ role, content }))
        });
        if (files.length) tray.clear();
        if (mentioned.length) mentionTray.clear();
        const skillMeta = resp.skill || (cmd ? { name: cmd.skill, label: skillLabel(cmd.skill) || '', summary: localSkill?.summary || '', content: '' } : null);
        state.chatHistory.push({ role: 'assistant', content: resp.reply, actions: resp.actions || [], prompt: q, fallback: resp.fallback || null, skill: skillMeta, notes: resp.attachments?.notes || [], cards: resp.cards || [], draft: resp.draft || null });
        if (cmd && (cmd.skill === 'catch-me-up' || enabledSkills().find((s) => s.name === cmd.skill)?.fallbackMode === 'event_list')) markCaughtUp('brief');
        if (resp.allowance) {
          state.aiUsage = { ...resp.allowance, aiEnabled: true };
          renderAiMeter();
        }
      } catch (err) {
        if (err.status === 429 && err.data?.allowance) {
          state.aiUsage = { ...err.data.allowance, aiEnabled: true };
          renderAiMeter();
          state.chatHistory.push({ role: 'assistant', content: err.message, actions: outOfTokensActions(err.data.allowance) });
        } else {
          // Network: a friendly message with Retry (same request). Server errors keep their own text (IBM outage
          // notices included); Admins can open the details.
          const net = isNetworkError(err);
          const errMsg = { role: 'assistant', content: net ? NETWORK_ERROR_TEXT : err.message, actions: [] };
          errMsg.error = {
            detail: err.message,
            retry: () => {
              const at = state.chatHistory.indexOf(errMsg);
              if (at > 0) state.chatHistory.splice(at - 1, 2);
              sendPrompt(q, { detail });
            }
          };
          state.chatHistory.push(errMsg);
        }
      } finally {
        sending = false;
        activeSkill = null;
        drawMessages();
        input.focus();
      }
    }

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const val = input.value;
      input.value = '';
      autoGrow();
      sendPrompt(val);
    });

    shell.append(messagesEl, form);
    body.append(shell);
    if (attachments.length && tray) tray.add(attachments, { check: false });
    if (mentions.length && mentionTray) mentionTray.add(mentions);
    if (card) {
      showCard(card);
      return;
    }
    if (askSkill) {
      askForInput(askSkill.name, askSkill.question);
      return;
    }
    if (initialPrompt || (attachments.length && tray)) sendPrompt(initialPrompt);
    else {
      drawMessages();
      if (prefill) {
        input.value = prefill;
        autoGrow();
      }
      input.focus();
    }
  });
}

/** Append a formatted note to team notes. The server decides whether that saves now or opens a pull request (notes governance). */
async function saveToTeamNotes(text, btn) {
  if (btn) btn.disabled = true;
  try {
    const fetched = await api('/api/notes');
    // Demo mode's sample notes are never saved as the team's own.
    const current = fetched.sample ? { title: 'Team notes', markdown: '' } : fetched;
    const markdown = `${String(current.markdown || '').trimEnd()}\n\n${text}\n`.trimStart();
    const saved = await api('/api/notes', { method: 'PUT', body: JSON.stringify({ title: current.title, markdown }) });
    const governed = await afterRepoEdit(saved, 'Saved to team notes');
    if (!governed) state.notes = saved;
    if (btn) btn.textContent = governed ? 'Pull request opened' : 'Saved to team notes';
  } catch (err) {
    if (btn) btn.disabled = false;
    showError(err);
  }
}

/* Catch me up. The server keeps when each person last caught up; a page load never moves it. It resets to 0
   only when the user actually runs the catch-me-up skill. */
async function markCaughtUp(reason = 'brief') {
  try {
    const r = await api('/api/me/seen', { method: 'POST', body: JSON.stringify({ reason }) });
    state.caughtUp = true;
    state.seen = { ...(state.seen || {}), newEvents: 0, ...(r?.lastSeenAt ? { lastSeenAt: r.lastSeenAt } : {}) };
    renderCatchUpNudge();
  } catch {
    // not worth a toast
  }
}

async function loadSeen() {
  try {
    state.seen = await api('/api/me/seen');
    state.caughtUp = false;
  } catch {
    state.seen = null;
  }
  renderCatchUpNudge();
}

/** Sync the change counter badge inside every Catch me up skill pill (no separate banner). */
function renderCatchUpNudge() {
  document.getElementById('tc-catchup-nudge')?.remove();
  const n = catchUpCount();
  const text = catchUpCountLabel(n);
  const label = skillLabel('catch-me-up') || 'Catch me up';
  document.querySelectorAll('[data-catchup-badge]').forEach((badge) => {
    badge.textContent = text;
    badge.classList.toggle('is-unread', n > 0);
    const pill = badge.closest('button');
    if (pill) paintCatchUpPill(pill, label, text);
  });
}

/* 3. NewProjectDrawer (460px) */
/* Import a project the person can reach in IBM Cloud but the team can't: Workplane lists the exact access to grant
   (the person grants it with their own IBM Cloud rights), then checks; once Workplane can see it, it is on everyone's list. */
function renderImportProjectPanel(body) {
  const refIn = el('input', { type: 'text', id: 'tc-import-ref', class: 'tc-input', autocomplete: 'off', placeholder: 'https://cloud.ibm.com/projects/…' });
  const result = el('div', { style: 'display:flex;flex-direction:column;gap:0.75rem;' });
  const findBtn = el('button', { type: 'submit', class: 'tc-pill-cta tc-btn-sm', text: 'Continue' });
  const form = el('form', { class: 'tc-settings-section' }, [
    el('div', { class: 'tc-field' }, [
      el('label', { class: 'tc-label', for: 'tc-import-ref', text: 'Project link or ID' }),
      refIn,
      el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: 'Open the project in cloud.ibm.com/projects and copy the address, its ID or its CRN.' })
    ]),
    el('div', { class: 'tc-btn-group' }, [findBtn])
  ]);
  const limits = ui.notice({ title: 'Good to know', children: [
    el('ul', { class: 'tc-limits-list' }, [
      el('li', { text: 'One project at a time, from this IBM Cloud account.' }),
      el('li', { text: 'You grant the access with your own IBM Cloud rights (Administrator on the project). Workplane can’t grant itself anything.' }),
      el('li', { text: 'Once imported, everyone on the team sees the project and its outputs. Keep secrets out of outputs.' }),
      el('li', { text: 'To undo, remove the three access policies in IBM Cloud.' })
    ])
  ] });

  async function check(project) {
    const r = await api('/api/projects/import', { method: 'POST', body: JSON.stringify({ project }) });
    if (r.visible) {
      result.replaceChildren(ui.notice({ title: `${r.name || r.projectId} is in Workplane`, text: 'Everyone on the team can now see it in Projects, with its outputs.' }));
      await loadProjects();
      renderProjects();
      showToast(`Imported ${r.name || 'project'}`);
      return;
    }
    if (r.needsAdmin) {
      result.replaceChildren(ui.notice({ title: 'An Admin adds this one', text: 'This project is outside your team’s resource group, so only an Admin can put it on the team’s list. Send them its link: they paste it here.' }));
      return;
    }
    const checkBtn = el('button', { type: 'button', class: 'tc-pill-cta tc-btn-sm', text: 'Check access' });
    checkBtn.addEventListener('click', async () => {
      checkBtn.disabled = true;
      try {
        await check(project);
      } catch (err) {
        showError(err);
      } finally {
        checkBtn.disabled = false;
      }
    });
    result.replaceChildren(
      el('div', { class: 'tc-settings-section' }, [
        el('h3', { class: 'tc-settings-section-title', text: 'Give the team access' }),
        el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: 'Workplane can only see projects in its own resource group, so someone with Administrator access to this project grants these three. That is probably you.' }),
        el('ul', { class: 'tc-muted-sm', style: 'margin:0;padding-left:1.1rem;' }, r.grants.map((g) => el('li', { text: `${g.who}: ${g.roles.join(', ')}` }))),
        el('label', { class: 'tc-label', text: 'Run in the IBM Cloud CLI' }),
        collapsiblePrompt(r.commands),
        el('div', { class: 'tc-btn-group', style: 'flex-wrap:wrap;' }, [
          el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-sm', text: 'Copy commands', onClick: (e) => copyText(r.commands, 'Copied commands', e.currentTarget) })
        ]),
        el('p', { class: 'tc-muted-sm', style: 'margin:0;' }, [
          'Or in the console, add access to this project (service: Projects) for each of: ',
          ...r.consoleLinks.flatMap((l, i) => [i ? ', ' : '', createExternalLink(l.url, l.label, { className: 'tc-link-btn' })]),
          '.'
        ])
      ]),
      el('div', { class: 'tc-btn-group' }, [checkBtn])
    );
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    findBtn.disabled = true;
    try {
      await check(refIn.value);
    } catch (err) {
      showError(err);
    } finally {
      findBtn.disabled = false;
    }
  });
  // Admins: projects Workplane can see but the team hasn't added (needs the opt-in project discovery).
  const suggestBox = el('div', { class: 'tc-settings-section', hidden: !isAdmin() }, [skeletonLines([70, 55])]);
  if (isAdmin()) {
    api('/api/projects/suggestions')
      .then((r) => {
        suggestBox.textContent = '';
        suggestBox.append(el('h3', { class: 'tc-settings-section-title', text: 'Projects you could add' }));
        if (!r.enabled) {
          suggestBox.append(
            el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: 'Off. To see every project in the account here, redeploy with Suggest Projects to Admins (enable_project_discovery) on. It gives Workplane read-only Viewer on Projects; teammates still see only the team’s projects.' })
          );
          return;
        }
        if (!r.suggestions.length) {
          suggestBox.append(el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: r.error ? 'Can’t list projects right now.' : 'Every project Workplane can see is already on the team’s list.' }));
          return;
        }
        for (const p of r.suggestions) {
          const addBtn = el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs', text: 'Add to team' });
          addBtn.addEventListener('click', () => {
            addBtn.disabled = true;
            check(p.id).catch((e) => { addBtn.disabled = false; showError(e); }).then(() => addBtn.closest('.tc-suggest-row')?.remove());
          });
          suggestBox.append(
            el('div', { class: 'tc-suggest-row' }, [
              el('div', { style: 'min-width:0;' }, [
                el('strong', { style: 'font-size:0.86rem;', text: p.name }),
                el('div', { class: 'tc-muted-sm', text: `${p.region} · ${p.configCount} ${p.configCount === 1 ? 'config' : 'configs'}` })
              ]),
              addBtn
            ])
          );
        }
      })
      .catch(() => { suggestBox.hidden = true; });
  }
  body.append(suggestBox, form, limits, result);
}

function openImportProjectDrawer() {
  openNewProjectDrawer('import');
}

/** What an import is doing, from the steps the server records as they start (src/catalogImport.js). */
const IMPORT_STEP_TEXT = {
  finding: 'Finding the version to copy…',
  copying: 'Copying it into your team catalog…',
  reading: 'Reading its inputs…'
};

function openNewProjectDrawer(initialTab = 'team') {
  openDrawer('new-project', 'Start a project', 'Create from a template or import an existing IBM Cloud project', 460, (body) => {
    const cat = state.catalog || { privateOfferings: [], curatedOfferings: [], teamCatalogUrl: 'https://cloud.ibm.com/content-mgmt/catalogs' };
    let publicDAs = Array.isArray(state.publicCatalogDAs) && state.publicCatalogDAs.length
      ? state.publicCatalogDAs
      : (cat.curatedOfferings || []);
    let recommended = Array.isArray(state.recommendedDAs) ? state.recommendedDAs : [];
    let pubTotal = publicDAs.length;
    // Set when the server fell back to its curated list (IBM Cloud catalog unreachable or empty).
    let pubNotice = '';
    let nextOffset = null;
    let loadingPublic = false;
    let searchSeq = 0;
    let searchTimer = null;
    // One click deploy is the default filter on both catalog tabs, or All when nothing deploys in one click.
    // Decided once the list has loaded (null until then), so a later change by the person sticks.
    let recCategory = null;
    let teamFilter = null;
    let teamChipsShown = false;
    let pubChipsShown = false;
    let commChipsShown = false;
    const previewOpen = new Set();
    // "Add to team catalog" for a template with several variations: tile id → the variation picked in the picker.
    const variationPick = new Map();
    // One click deploy tiles whose small Deploy confirm is open.
    const deployConfirm = new Set();
    // Deploys started here: template id → its project, so the progress takes the confirm's place on that tile.
    const startedRuns = new Map();
    const runBoxes = new Map();
    const MAX_PANEL_RUNS = 3;
    /** The progress for a deploy started from this tile: one element, kept while the list around it is redrawn. */
    function startedRunBox(item) {
      const proj = (state.projects || []).find((p) => p.id === startedRuns.get(item.id));
      if (!proj) return null;
      let box = runBoxes.get(item.id);
      if (!box) runBoxes.set(item.id, (box = deployProgressBox(proj, { inPanel: true })));
      if (!box) return null;
      box.dataset.projectId = proj.id;
      paintProgress(box, proj);
      return box;
    }
    const previews = new Map();
    // What each template's preview shows (variation, view, diagram), kept while the drawer is open.
    const previewViews = new Map();
    // The IBM Cloud community registry (Community tab), loaded on first open and searched on the server.
    let communityDAs = [];
    let commTotal = null;
    let commNextOffset = null;
    let loadingCommunity = false;
    let communityError = '';
    let commSeq = 0;
    let commFilter = null;
    // Import an existing project lives inside the Team catalog tab; the old 'import' deep link opens it there.
    let importOpen = initialTab === 'import';
    let activeTab = (isAdmin() ? ['team', 'ibm', 'community'] : ['team']).includes(initialTab) ? initialTab : 'team';
    let selectedOffering = null;
    // Admin views over one team catalog template: its team settings, or a newer upstream version to review.
    let settingsOffering = null;
    let reviewOffering = null;
    let importPoll = null;
    let syncStatusEl = null;
    // Templates that finished importing while this drawer was open ("Ready ✓").
    const justReady = new Set();
    let searchQuery = '';

    const tabs = ui.tabs({
      label: 'Start a project from',
      value: activeTab,
      // Members see only the team catalog (no tab row); the IBM Cloud catalog and Community tabs are Admin-only (the server agrees).
      items: [
        { key: 'team', label: 'Team catalog' },
        isAdmin() ? { key: 'ibm', label: 'IBM Cloud catalog' } : null,
        isAdmin() ? { key: 'community', label: 'Community' } : null
      ].filter(Boolean),
      onChange: (key) => {
        activeTab = key;
        selectedOffering = null;
        importOpen = false;
        // The search box filters whichever tab is open: re-run the live search for this query.
        if (key === 'ibm') loadPublic();
        else if (key === 'community') loadCommunity();
        else renderTab();
      }
    });

    const searchIn = el('input', { type: 'search', class: 'tc-input', placeholder: 'Filter templates...', 'aria-label': 'Filter templates' });
    const content = el('div', { style: 'display:flex;flex-direction:column;gap:0.85rem;' });

    // An import that failed keeps its mark on the tab until someone looks at the Team catalog tab.
    let importDoneTimer = null;
    let importWarn = false;
    function updateTabMark() {
      const importing = (cat.privateOfferings || []).filter((d) => d.importState === 'importing').length;
      if (activeTab === 'team') importWarn = false;
      if (importing) tabs.setMark('team', 'busy', importing === 1 ? 'Adding a template' : `Adding ${importing} templates`);
      else if (importWarn) tabs.setMark('team', 'warn', 'An import needs a look');
      else if (importDoneTimer) tabs.setMark('team', 'done', 'Template added');
      else tabs.setMark('team', '');
    }
    /** Open the Team catalog tab at a template's tile. */
    function showInTeam(id) {
      activeTab = 'team';
      teamFilter = 'all';
      searchQuery = '';
      searchIn.value = '';
      renderTab();
      const card = [...content.querySelectorAll('[data-da-id]')].find((n) => n.dataset.daId === id);
      card?.scrollIntoView({ block: 'center' });
      card?.focus({ preventScroll: true });
    }
    function updateTabCounts() {
      updateTabMark();
      tabs.setLabel('team', `Team catalog (${(cat.privateOfferings || []).length})`);
      tabs.setLabel('ibm', `IBM Cloud catalog (${pubTotal})`);
      tabs.setLabel('community', commTotal === null ? 'Community' : `Community (${commTotal})`);
    }

    /** One page of the community registry search (debounced by the search box; "Load more" appends). */
    async function loadCommunity({ append = false } = {}) {
      if (!isAdmin()) return;
      const seq = ++commSeq;
      const q = searchQuery.trim();
      const offset = append ? commNextOffset || 0 : 0;
      loadingCommunity = true;
      if (!append && activeTab === 'community') renderTab();
      try {
        const page = await api(`/api/catalog/community-das?q=${encodeURIComponent(q)}&offset=${offset}&limit=20`);
        if (seq !== commSeq) return;
        communityDAs = append ? [...communityDAs, ...(page.architectures || [])] : page.architectures || [];
        commTotal = Number.isFinite(page.total) ? page.total : communityDAs.length;
        commNextOffset = Number.isFinite(page.nextOffset) ? page.nextOffset : null;
        communityError = '';
      } catch (err) {
        if (seq === commSeq) communityError = err.message || 'Can’t reach the community registry right now.';
      } finally {
        if (seq === commSeq) {
          loadingCommunity = false;
          updateTabCounts();
          redrawList();
        }
      }
    }
    updateTabCounts();

    /** One page of the live public search (debounced by the search box; "Load more" appends). */
    async function loadPublic({ append = false } = {}) {
      if (!isAdmin()) return;
      const seq = ++searchSeq;
      const q = searchQuery.trim();
      const offset = append ? nextOffset || 0 : 0;
      loadingPublic = true;
      if (!append && activeTab === 'ibm') renderTab();
      try {
        const page = await api(`/api/catalog/public-das?q=${encodeURIComponent(q)}&offset=${offset}&limit=20`);
        if (seq !== searchSeq) return;
        publicDAs = append ? [...publicDAs, ...(page.architectures || [])] : page.architectures || [];
        if (page.recommended) recommended = state.recommendedDAs = page.recommended;
        pubNotice = typeof page.notice === 'string' ? page.notice : '';
        pubTotal = Number.isFinite(page.total) ? page.total : publicDAs.length;
        nextOffset = Number.isFinite(page.nextOffset) ? page.nextOffset : null;
        if (!q) state.publicCatalogDAs = publicDAs;
      } catch (err) {
        if (seq === searchSeq) showError(err);
      } finally {
        if (seq === searchSeq) {
          loadingPublic = false;
          updateTabCounts();
          redrawList();
        }
      }
    }

    /** True while a template is importing, updating or syncing its team settings (the tiles poll until it's done). */
    const catalogBusy = (d) => d.importState === 'importing' || Boolean(d.updating && !d.updating.error) || d.sync?.state === 'pending';

    /** Note templates that just finished importing, and say so (once) to screen readers. */
    function noteFinishedImports(prev, next) {
      const wasBusy = new Set((prev || []).filter((d) => d.importState === 'importing' || (d.updating && !d.updating.error)).map((d) => d.id));
      for (const d of next || []) {
        if (!wasBusy.has(d.id)) continue;
        if (d.importState === 'ready' && !d.updating) {
          justReady.add(d.id);
          announce(`${d.label} is ready in the team catalog.`);
          clearTimeout(importDoneTimer);
          importDoneTimer = setTimeout(() => { importDoneTimer = null; updateTabMark(); }, 4000);
        } else if (d.importState === 'failed' || d.updating?.error) {
          announce(`${d.label} couldn't be imported.`);
          if (d.importState === 'failed') importWarn = true;
        }
      }
    }

    // The open start form's own way to show a newer version of its template, or null when no form is open.
    let showTemplateUpdate = null;
    /** Draw the lists again after they load. An open start form is left alone, with what's typed in it. */
    const redrawList = () => { if (!(selectedOffering && showTemplateUpdate)) renderTab(); };
    /** A start form left open while its template was updated: show the version that would deploy now, and say so. */
    function followTemplate() {
      const fresh = selectedOffering && (cat.privateOfferings || []).find((d) => d.id === selectedOffering.id);
      if (!fresh || previewKey(fresh) === previewKey(selectedOffering)) return;
      const inputs = (d) => JSON.stringify((d.variables || []).map((v) => [v.key, Boolean(v.required), v.default ?? null]).sort());
      const inputsChanged = inputs(fresh) !== inputs(selectedOffering);
      // The same object, so a create already running still knows its form.
      Object.assign(selectedOffering, { version: fresh.version, privateVersions: fresh.privateVersions, deployFacts: fresh.deployFacts });
      showTemplateUpdate?.({ inputsChanged });
    }

    /** Poll the team catalog every few seconds while something is importing; tiles update in place, forms are left alone. */
    const importKey = () => JSON.stringify((cat.privateOfferings || []).map((d) => [d.id, d.importState]));
    let lastImportKey = importKey();
    function scheduleImportPoll() {
      clearTimeout(importPoll);
      if (!(cat.privateOfferings || []).some(catalogBusy)) return;
      importPoll = setTimeout(async () => {
        if (state.activeDrawer !== 'new-project') return;
        try {
          const nextCat = await api('/api/catalog');
          noteFinishedImports(cat.privateOfferings, nextCat.privateOfferings);
          state.catalog = nextCat;
          cat.privateOfferings = nextCat.privateOfferings || [];
          if (settingsOffering) {
            const fresh = cat.privateOfferings.find((d) => d.id === settingsOffering.id);
            if (fresh && syncStatusEl) syncStatusEl.replaceChildren(...syncStatusParts(fresh));
          }
          const importsNow = importKey();
          const changed = importsNow !== lastImportKey;
          lastImportKey = importsNow;
          updateTabCounts();
          setWorkStale(false);
          renderPulseWork();
          followTemplate();
          if (!selectedOffering && !settingsOffering && !reviewOffering && !importOpen && (activeTab === 'team' || changed)) renderTab();
          else scheduleImportPoll();
        } catch {
          scheduleImportPoll();
        }
      }, 3000);
    }

    async function refreshCatalogData() {
      const nextCat = await api('/api/catalog');
      noteFinishedImports(cat.privateOfferings, nextCat.privateOfferings);
      state.catalog = nextCat;
      cat.privateOfferings = nextCat.privateOfferings || [];
      cat.curatedOfferings = nextCat.curatedOfferings || [];
      cat.teamCatalogUrl = nextCat.teamCatalogUrl || cat.teamCatalogUrl;
      cat.selfDestruct = nextCat.selfDestruct || null;
      updateTabCounts();
      followTemplate();
      redrawList();
      if (isAdmin()) await loadPublic();
      if (isAdmin() && commTotal !== null) await loadCommunity();
    }

    /**
     * One tag group, same place and order on every tile: one click deploy, the flavor (Quickstart and the like),
     * cost, IBM-verified, then self-destruct timer. Carbon-style tags; nothing renders when there are none.
     */
    function daTags(item) {
      // Quiet read-only tags, one neutral style (nothing that looks like a button): community, one click deploy, the
      // flavor (without pricing), cost, IBM-verified, self-destruct timer.
      const out = [];
      const tag = (text, title = '') => el('span', { class: 'tc-tag tc-tag-quiet', ...(title ? { title } : {}), text });
      const community = item.source === 'community';
      if (community) out.push(tag('Community', 'From the IBM Cloud community registry.'));
      if (item.deployable === false && item.productTypeLabel && !['importing', 'failed'].includes(item.importState)) out.push(tag(item.productTypeLabel));
      if (item.oneClick) {
        const flavors = (item.oneClickFlavors || []).map(cleanFlavorLabel).join(', ');
        out.push(tag('One click deploy', `Every required input has a default, so it deploys without filling anything in${flavors ? ` (${flavors})` : ''}.`));
      }
      // The resource group label (none while the inputs are unknown), with a toggletip saying why in one line.
      const rg = deployTargetTag(item);
      if (rg) out.push(whyTag(rg.text, rg.why));
      const flavors = (community && item.variations?.length ? item.variations.slice(0, 3).map((v) => (item.variationInfo || []).find((i) => i.name === v)?.label || variationLabel(v)) : [String(item.flavor || '').trim()]).map(cleanFlavorLabel).filter(Boolean);
      for (const f of flavors) out.push(tag(f));
      if (item.cost?.label) out.push(tag(item.cost.label));
      if (item.verified) out.push(tag('IBM-verified'));
      if (item.ephemeralReady) out.push(tag('Self-destruct timer', 'Projects started from this template can run on a self-destruct timer.'));
      return out.length ? el('div', { class: 'tc-tag-group', role: 'list', 'aria-label': 'Tags' }, out.map((t) => (t.setAttribute('role', 'listitem'), t))) : null;
    }

    /** Which variation the form starts, when the template has more than one (they deploy different things). */
    function variationLine(item) {
      const { label, others } = previewTarget(item, { form: true });
      if (!others.length) return '';
      return el('p', { class: 'tc-cat-variation' }, ['Starts the ', el('strong', { text: cleanFlavorLabel(label) }), ` variation. This template also has ${others.map(cleanFlavorLabel).join(', ')}.`]);
    }

    /** The same preview on the start form, loaded when it's opened. */
    function templatePreviewSection(item, { open = false, onToggle = () => {} } = {}) {
      const holder = el('div');
      const fill = () => { if (!holder.childElementCount) holder.appendChild(previewBox(item, { form: true })); };
      if (open) fill();
      return ui.collapsibleSection({ title: 'Diagram and cost', subtitle: 'What this template sets up, before you start', open, children: [holder], onToggle: (on) => { if (on) fill(); onToggle(on); } });
    }

    /** A template's preview: the publisher's diagram and what it costs, for one variation (templatePreview.js). */
    function previewBox(item, { form = false } = {}) {
      const fromPublic = !form && activeTab !== 'team';
      const target = previewTarget(item, { form, fromPublic, start: fromPublic ? defaultVariation(item)?.name : '' });
      if (!previewViews.has(target.key)) previewViews.set(target.key, { flavor: target.flavor, tab: '', index: 0 });
      return templatePreview({ el, ui, api, createExternalLink }, { item, variations: target.variations, starts: target.starts, view: previewViews.get(target.key), cache: previews, fromPublic, stack: (open, { onReturn } = {}) => stackDrawer(open, () => { scheduleImportPoll(); onReturn?.(); }) });
    }

    /** The small sync indicator in team settings: saved in Workplane, then synced into the private catalog. */
    function syncStatusParts(item) {
      const st = item.sync?.state;
      if (st === 'synced') return [el('span', { class: 'tc-sync-dot is-ok', 'aria-hidden': 'true' }), 'Synced to IBM Cloud'];
      if (st === 'pending') return [ui.workMark(), item.importState === 'ready' ? 'Saved · syncing to IBM Cloud…' : 'Saved · syncs when the import finishes'];
      if (st === 'failed') return [el('span', { class: 'tc-sync-dot is-warn', 'aria-hidden': 'true' }), 'Saved in Workplane · IBM Cloud sync will retry'];
      if (st === 'local') return [el('span', { class: 'tc-sync-dot', 'aria-hidden': 'true' }), 'Saved in Workplane'];
      return [];
    }

    /** "From IBM Cloud catalog: <offering> v<version>" (or Community registry). */
    const sourceText = (info) => `From ${info.kind === 'community' ? 'Community registry' : 'IBM Cloud catalog'}: ${info.offering}${info.version ? ` v${info.version}` : ''}`;

    /** Team settings for one template (Admins): input defaults, hide or lock inputs for members, note, One click, timer. */
    function renderTeamSettings(item) {
      const vars = (item.variables || []).filter((v) => v && v.key);
      const rows = [];
      const original = (v) => (v.teamDefault ? { ...v, default: v.catalogDefault, hasDefault: v.catalogDefault !== '' && v.catalogDefault !== undefined } : v);
      const hiddenSet = new Set(item.team?.hidden || []);
      const lockedSet = new Set(item.team?.locked || []);
      const fields = vars.map((v) => {
        const id = `tc-ts-${v.key}`;
        const control = v.sensitive ? null : catalogInputControl({ ...v, readOnly: false, required: false });
        if (control) control.id = id;
        const hide = el('input', { type: 'checkbox', id: `${id}-hide`, checked: hiddenSet.has(v.key) || undefined });
        const lock = el('input', { type: 'checkbox', id: `${id}-lock`, checked: lockedSet.has(v.key) || undefined });
        rows.push({ v, control, hide, lock });
        return el('div', { class: 'tc-ts-row' }, [
          control ? el('label', { class: 'tc-label', for: id, text: v.label || v.key }) : el('span', { class: 'tc-label', text: `${v.label || v.key} (secret)` }),
          control ? withRestoreDefault(control, catalogDefaultText(original(v)), v.label || v.key) : el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: 'Secret values are never stored in Workplane.' }),
          el('div', { class: 'tc-ts-flags' }, [
            el('label', { class: 'tc-check', for: hide.id }, [hide, 'Hide from members']),
            el('label', { class: 'tc-check', for: lock.id }, [lock, 'Lock'])
          ])
        ]);
      });
      const note = el('textarea', { id: 'tc-ts-note', class: 'tc-input', rows: '3', maxlength: '500', placeholder: 'Shown to everyone on this template, like when to use it' });
      note.value = item.team?.note || '';
      const oneClick = el('select', { id: 'tc-ts-oneclick', class: 'tc-select' }, [
        el('option', { value: 'auto', text: 'Automatic (when every required input has a value)' }),
        el('option', { value: 'on', text: 'On' }),
        el('option', { value: 'off', text: 'Off' })
      ]);
      oneClick.value = item.team?.oneClick === true ? 'on' : item.team?.oneClick === false ? 'off' : 'auto';
      const timer = cat.selfDestruct ? el('input', { type: 'checkbox', id: 'tc-ts-timer', checked: item.ephemeral ? true : undefined }) : null;
      syncStatusEl = el('p', { class: 'tc-sync-status', role: 'status', 'aria-live': 'polite' }, syncStatusParts(item));
      const save = el('button', { type: 'submit', class: 'tc-pill-cta tc-btn-sm', text: 'Save team settings' });
      const form = el('form', { class: 'tc-team-settings', 'data-dirty-section': 'the team settings' }, [
        el('button', { type: 'button', class: 'tc-btn-subtle tc-back-btn', text: 'Back to team catalog', onClick: () => { settingsOffering = null; syncStatusEl = null; renderTab(); } }),
        el('div', { class: 'tc-list-box' }, [
          el('strong', { text: `Team settings: ${item.label}` }),
          item.sourceInfo ? el('span', { class: 'tc-muted-sm', text: sourceText(item.sourceInfo) }) : null,
          syncStatusEl
        ]),
        el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: 'Defaults apply to every project started from this template. Hidden inputs keep their value out of sight; locked ones can’t be changed by anyone launching it.' }),
        fields.length ? el('fieldset', { class: 'tc-ts-inputs' }, [el('legend', { class: 'tc-label', text: 'Inputs' }), ...fields]) : el('p', { class: 'tc-muted-sm', text: 'This template has no inputs to set.' }),
        el('div', {}, [el('label', { class: 'tc-label', for: note.id, text: 'Team note' }), note]),
        el('div', {}, [el('label', { class: 'tc-label', for: oneClick.id, text: 'One click deploy' }), oneClick]),
        timer ? el('label', { class: 'tc-check', for: timer.id }, [timer, 'Allow the self-destruct timer']) : null,
        save
      ]);
      const typed = (v, raw) => {
        const kind = catalogInputKind(v);
        if (kind === 'boolean') return raw === 'true';
        if (kind === 'number') return raw.trim() === '' ? null : Number(raw);
        if (kind === 'json') { try { return JSON.parse(raw); } catch { return undefined; } }
        return raw;
      };
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const defaults = {};
        for (const { v, control } of rows) {
          if (!control) continue;
          const raw = fieldValue(control);
          if (normalizeInputValue(raw) === normalizeInputValue(catalogDefaultText(original(v)))) continue;
          const value = typed(v, raw);
          if (value !== undefined && value !== null) defaults[v.key] = value;
        }
        const team = {
          defaults,
          hidden: rows.filter((r) => r.hide.checked).map((r) => r.v.key),
          locked: rows.filter((r) => r.lock.checked).map((r) => r.v.key),
          note: note.value.trim(),
          ...(oneClick.value === 'auto' ? {} : { oneClick: oneClick.value === 'on' })
        };
        const timerChanged = timer && timer.checked !== Boolean(item.ephemeral);
        optimistic({
          key: `team-da-settings:${item.id}`,
          control: save,
          apply: () => {
            const before = item.team;
            item.team = team;
            item.teamNote = team.note;
            item.sync = { ...(item.sync || {}), state: 'pending' };
            syncStatusEl.replaceChildren(...syncStatusParts(item));
            return () => { item.team = before; };
          },
          request: async () => {
            const resp = await api(`/api/catalog/team-das/${encodeURIComponent(item.id)}/settings`, { method: 'PUT', body: JSON.stringify({ team }) });
            if (timerChanged) await api(`/api/catalog/team-das/${encodeURIComponent(item.id)}`, { method: 'PATCH', body: JSON.stringify({ ephemeral: timer.checked }) });
            return resp;
          },
          reconcile: (resp) => {
            const fresh = { ...item, ...resp.item, inTeamCatalog: true, ...(timerChanged ? { ephemeral: timer.checked, ephemeralReady: timer.checked } : {}) };
            cat.privateOfferings = (cat.privateOfferings || []).map((d) => (d.id === item.id ? fresh : d));
            settingsOffering = fresh;
            syncStatusEl.replaceChildren(...syncStatusParts(fresh));
            scheduleImportPoll();
          },
          saved: 'Team settings saved'
        });
      });
      content.appendChild(form);
    }

    /** Review a newer upstream version (changelog, inputs diff) and pull it in, keeping the team settings, or stay pinned. */
    function renderUpdateReview(item) {
      const latest = item.updateAvailable?.version || '';
      const body = el('div', { class: 'tc-update-review', 'aria-busy': 'true' }, [skeletonLines([80, 65, 90, 50])]);
      const pull = el('button', { type: 'button', class: 'tc-pill-cta tc-btn-sm', text: `Pull in v${latest}`, disabled: true });
      const stay = el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-sm', text: `Stay on v${item.version || 'current'}` });
      const back = () => { reviewOffering = null; renderTab(); };
      content.append(
        el('button', { type: 'button', class: 'tc-btn-subtle tc-back-btn', text: 'Back to team catalog', onClick: back }),
        el('div', { class: 'tc-list-box' }, [
          el('strong', { text: `Update available: ${item.label}` }),
          el('span', { class: 'tc-muted-sm', text: `v${item.version || '?'} → v${latest}. Nothing changes until you pull it in.` })
        ]),
        body,
        ui.actionRow({ start: [pull, stay] })
      );
      const list = (title, items, fmt) => (items.length ? el('div', {}, [el('strong', { class: 'tc-label', text: title }), el('ul', { class: 'tc-update-list' }, items.map((x) => el('li', { text: fmt(x) })))]) : null);
      api(`/api/catalog/team-das/${encodeURIComponent(item.id)}/update`)
        .then((r) => {
          const show = (x) => (typeof x === 'object' ? JSON.stringify(x) : String(x === '' ? '—' : x));
          body.removeAttribute('aria-busy');
          body.replaceChildren(...[
            list('What’s new', r.notes || [], (n) => `${n.kind === 'breaking' ? 'Breaking: ' : ''}${n.title}${n.description ? ` — ${n.description}` : ''}`),
            r.description ? el('p', { class: 'tc-muted-sm', text: r.description }) : null,
            list('New inputs', r.inputs?.added || [], (i) => `${i.label}${i.required ? ' (needs a value)' : ''}`),
            list('Removed inputs', r.inputs?.removed || [], (i) => i.label),
            list('Changed defaults', r.inputs?.changed || [], (i) => `${i.label}: ${show(i.from)} → ${show(i.to)}`),
            !(r.notes || []).length && !r.description && !(r.inputs?.added || []).length && !(r.inputs?.removed || []).length && !(r.inputs?.changed || []).length
              ? el('p', { class: 'tc-muted-sm', text: 'IBM Cloud lists no changes to notes or inputs for this version.' })
              : null,
            (r.settingsKept || []).length ? el('p', { class: 'tc-muted-sm', text: `Your team settings for ${r.settingsKept.length} ${r.settingsKept.length === 1 ? 'input are' : 'inputs are'} kept.` }) : null,
            (r.settingsDropped || []).length ? ui.notice({ tone: 'warning', text: `These inputs are gone in v${latest}, so their team settings stop applying: ${r.settingsDropped.join(', ')}.` }) : null
          ].filter(Boolean));
          pull.disabled = false;
        })
        .catch((err) => {
          body.removeAttribute('aria-busy');
          body.replaceChildren(ui.notice({ tone: 'warning', text: `Couldn’t load the changes: ${err.message} You can still pull it in.` }));
          pull.disabled = false;
        });
      pull.addEventListener('click', () => optimistic({
        key: `team-da-update:${item.id}`,
        control: pull,
        apply: () => {
          const before = { updating: item.updating, updateAvailable: item.updateAvailable };
          item.updating = { version: latest };
          delete item.updateAvailable;
          reviewOffering = null;
          renderTab();
          return () => { Object.assign(item, before); renderTab(); };
        },
        request: () => api(`/api/catalog/team-das/${encodeURIComponent(item.id)}/update`, { method: 'POST', body: JSON.stringify({ version: latest }) }),
        reconcile: () => scheduleImportPoll(),
        saved: `Updating ${item.label} to v${latest}`
      }));
      stay.addEventListener('click', () => optimistic({
        key: `team-da-update:${item.id}`,
        control: stay,
        apply: () => {
          const before = item.updateAvailable;
          delete item.updateAvailable;
          reviewOffering = null;
          renderTab();
          return () => { item.updateAvailable = before; renderTab(); };
        },
        request: () => api(`/api/catalog/team-das/${encodeURIComponent(item.id)}/keep-version`, { method: 'POST', body: '{}' }),
        saved: `${item.label} stays on v${item.version}`
      }));
    }

    refreshCatalogData().catch(() => {});

    function renderTab() {
      showTemplateUpdate = null;
      tabs.select(activeTab, { silent: true });
      updateTabMark();
      // Once a template is picked, the tabs and filters step aside; Back brings them back.
      const adminView = Boolean(settingsOffering || reviewOffering);
      tabs.element.hidden = Boolean(selectedOffering) || importOpen || !isAdmin();
      if (adminView) tabs.element.hidden = true;
      // Search only when the list is long enough to need it (6 or more).
      searchIn.hidden = importOpen || adminView || Boolean(selectedOffering) || (activeTab === 'team' && (cat.privateOfferings || []).length < 6);
      // The team catalog puts the filter in its toolbar row; every other view keeps it above the content.
      if (searchIn.parentElement !== content.parentElement) content.before(searchIn);
      content.textContent = '';

      scheduleImportPoll();
      if (settingsOffering) {
        renderTeamSettings(settingsOffering);
        return;
      }
      if (reviewOffering) {
        renderUpdateReview(reviewOffering);
        return;
      }

      if (importOpen && !selectedOffering) {
        content.appendChild(el('button', { type: 'button', class: 'tc-btn-subtle tc-back-btn', text: 'Back to team catalog', onClick: () => { importOpen = false; activeTab = 'team'; renderTab(); } }));
        const panel = el('div', { style: 'display:flex;flex-direction:column;gap:0.85rem;' });
        content.appendChild(panel);
        renderImportProjectPanel(panel);
        return;
      }

      if (selectedOffering) {
        const form = el('form', { style: 'display:flex;flex-direction:column;gap:0.75rem;', 'data-dirty-section': 'the template inputs' });
        const nameIn = el('input', { type: 'text', class: 'tc-input', required: true, value: `${selectedOffering.name}-dev` });
        const regIn = el('input', { type: 'text', class: 'tc-input', value: selectedOffering.region || state.me?.region || 'us-south' });
        // What depends on the template's version: drawn again if it's updated while this form is open. The rest stays,
        // with what's typed in it.
        const offeringShown = selectedOffering;
        const facts = el('div', { class: 'tc-cat-facts' });
        const about = el('div', { class: 'tc-cat-about' });
        let previewShown = false;
        const drawAbout = (note = null) => {
          facts.replaceChildren(...[factsLine(offeringShown)].filter(Boolean));
          about.replaceChildren(...[note, variationLine(offeringShown), templatePreviewSection(offeringShown, { open: previewShown, onToggle: (open) => { previewShown = open; } })].filter(Boolean));
        };
        drawAbout();
        showTemplateUpdate = ({ inputsChanged }) => {
          const text = `It’s now version ${offeringShown.version || 'unknown'}, and Start project uses that version. What you typed is kept.${inputsChanged ? ' Its settings changed too: go back and open it again to see them.' : ''}`;
          const hadFocus = about.contains(document.activeElement);
          drawAbout(ui.notice({ title: 'This template was updated while you were here', text }));
          if (hadFocus) about.querySelector('button')?.focus({ preventScroll: true });
          ui.announce(`${offeringShown.label} was updated. ${text}`);
        };
        form.append(
          el('button', { type: 'button', class: 'tc-btn-subtle tc-back-btn', text: 'Back', onClick: () => { selectedOffering = null; renderTab(); } }),
          el('div', { class: 'tc-list-box' }, [
            el('strong', { text: selectedOffering.label }),
            el('span', { class: 'tc-muted-sm', text: selectedOffering.description }),
            facts
          ]),
          selectedOffering.teamNote ? ui.notice({ title: 'Team note', text: selectedOffering.teamNote }) : '',
          about,
          el('div', {}, [el('label', { class: 'tc-label', text: 'Project Name' }), nameIn]),
          el('div', {}, [el('label', { class: 'tc-label', text: 'Target Region' }), withRestoreDefault(regIn, selectedOffering.region || state.me?.region || 'us-south', 'Target Region')])
        );
        // Resource group: filled and locked to an allowed group (a picker when Admins allow several).
        const rgField = resourceGroupField(selectedOffering);
        if (rgField) form.appendChild(rgField.node);
        // The owner's email (admin_email): the person starting it unless they choose someone else.
        let ownerIn = null;
        if (ownerEmailInput(selectedOffering)) {
          const own = isEmail(state.me?.user?.email) ? state.me.user.email : '';
          const locked = !canChangeOwner(selectedOffering);
          if (!locked || own) {
            ownerIn = el('input', { type: 'email', id: 'tc-owner-email', class: 'tc-input', value: own, readonly: locked ? true : undefined, autocomplete: 'email', 'aria-describedby': 'tc-owner-email-help' });
            form.appendChild(el('div', {}, [
              el('label', { class: 'tc-label', for: 'tc-owner-email', text: 'Owner email' }),
              ownerIn,
              el('p', { id: 'tc-owner-email-help', class: 'tc-muted-sm tc-cat-help', text: locked ? 'You own what this deploys. Set by your team catalog.' : 'Who signs in first as the owner of what this deploys. It’s you unless you change it; people with access to the project in IBM Cloud Projects can see it.' })
            ]));
          }
        }
        // Template inputs: the catalog's values as a read-only summary, so most people change nothing and just Start.
        // Required inputs with no default are the only ones editable up front. Edit settings opens the rest (Restore
        // default per field); hidden inputs sit under Advanced, for Admins only.
        const varInputs = {};
        // Resource group inputs Workplane fills (resourceGroupLocked) get their own field below, never the lists.
        const allVars = (selectedOffering.variables || []).filter((v) => v && v.key && !v.resourceGroupLocked && !(v.key === OWNER_EMAIL_KEY && ownerEmailInput(selectedOffering)));
        const mustFill = allVars.filter((v) => !v.hidden && catalogInputNeedsValue(v));
        const shownVars = allVars.filter((v) => !v.hidden && !catalogInputNeedsValue(v));
        const advancedVars = isAdmin() ? allVars.filter((v) => v.hidden) : [];
        const fieldFor = (v) => {
          const inp = catalogInputControl(v);
          varInputs[v.key] = { input: inp, v };
          const label = v.label || v.key;
          const id = `tc-cat-in-${v.key}`;
          inp.id = id;
          const helpId = v.description ? `${id}-help` : '';
          if (helpId) inp.setAttribute('aria-describedby', helpId);
          const locked = v.readOnly || v.defaultTooLarge;
          return el('div', { class: 'tc-cat-field' }, [
            el('label', { class: 'tc-label', for: id }, [
              label,
              catalogInputNeedsValue(v) ? el('span', { class: 'tc-tag tc-tag-red tc-cat-required', text: 'Required' }) : null,
              locked ? el('span', { class: 'tc-tag tc-tag-gray', text: lockedByText(v) }) : null
            ]),
            withRestoreDefault(inp, v.sensitive ? undefined : catalogDefaultText(v), label),
            v.description ? el('p', { id: helpId, class: 'tc-muted-sm tc-cat-help', text: v.description }) : null
          ]);
        };
        const summaryRow = (v) => [
          el('dt', {}, [v.label || v.key, v.readOnly ? el('span', { class: 'tc-tag tc-tag-gray', text: lockedByText(v) }) : null]),
          el('dd', {}, [el('span', { text: catalogInputSummary(v) }), v.description ? el('span', { class: 'tc-muted-sm tc-cat-help', text: v.description }) : null])
        ];
        if (mustFill.length) {
          form.appendChild(el('div', { class: 'tc-cat-must' }, [
            el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: mustFill.length === 1 ? 'This template needs one value from you:' : `This template needs ${mustFill.length} values from you:` }),
            ...mustFill.map(fieldFor)
          ]));
        }
        if (shownVars.length || advancedVars.length) {
          const summary = el('dl', { class: 'tc-cat-summary', 'aria-label': 'Template settings' }, shownVars.flatMap(summaryRow));
          const editor = el('div', { class: 'tc-cat-editor', hidden: true });
          const toggle = ui.toggleButton({ labels: ['Edit settings', 'Show summary'], onToggle: (editing) => {
            if (editing && !editor.childElementCount) {
              editor.append(...shownVars.map(fieldFor));
              if (advancedVars.length) {
                editor.append(disclosure({
                  className: 'tc-settings-details tc-cat-advanced',
                  bodyClass: 'tc-settings-details-body',
                  head: [el('span', { text: `Advanced (${advancedVars.length} hidden ${advancedVars.length === 1 ? 'input' : 'inputs'}, Admins only)` })],
                  body: advancedVars.map(fieldFor)
                }));
              }
            }
            editor.hidden = !editing;
            summary.hidden = editing;
          } });
          form.appendChild(el('div', { class: 'tc-cat-settings' }, [
            el('div', { class: 'tc-cat-settings-head' }, [
              el('span', { class: 'tc-label', style: 'margin:0;', text: 'Template settings' }),
              toggle
            ]),
            el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: 'Set by your team catalog. Most projects need no changes.' }),
            summary,
            editor
          ]));
        }
        // Self-destruct timer: only on templates that allow it, with the team's policy (default, max, Never).
        const sd = selectedOffering.ephemeralReady ? cat.selfDestruct : null;
        let ttlSel = null;
        let customIn = null;
        let syncTimerLimits = () => {};
        const submitBtn = el('button', { type: 'submit', class: 'tc-pill-cta', text: 'Start project' });
        // One project at a time: Start stays off while one is being created, whatever else changes on the form.
        let atTimerLimit = false;
        const syncStart = () => { submitBtn.disabled = atTimerLimit || Boolean(creatingProject); };
        creatingProject?.then(syncStart);
        if (sd) {
          const pol = sd.policy;
          const lockedBy = (k) => (sd.locked?.[k] ? 'Locked by Platform Team' : 'Set by your Admin');
          const def = (sd.choices.find((c) => c.hours === pol.defaultTtlHours) || {}).id || 'custom';
          // Never stays in the list when the team doesn't allow it, disabled with the reason, so nobody asks for it blind.
          const options = sd.choices.map((c) => el('option', { value: c.id, text: c.label, selected: c.id === def ? true : undefined }));
          if (!pol.allowNever) options.push(el('option', { value: 'never', text: `Never (not allowed: ${lockedBy('allowNever').toLowerCase()})`, disabled: true }));
          ttlSel = el('select', { class: 'tc-input', 'aria-describedby': 'tc-ttl-policy tc-ttl-help' }, options);
          customIn = el('input', { type: 'number', class: 'tc-input', min: '1', max: String(pol.maxTtlHours), step: '1', value: String(pol.defaultTtlHours), 'aria-label': 'Custom timer in hours', hidden: def !== 'custom' });
          const ttlNote = el('p', { class: 'tc-field-note', role: 'status', hidden: true });
          const usage = sd.usage;
          const atLimit = Boolean(usage && usage.limit > 0 && usage.mine >= usage.limit);
          const policyRows = [
            ['Team default', formatHours(pol.defaultTtlHours), lockedBy('defaultTtlHours')],
            ['Longest allowed', formatHours(pol.maxTtlHours), lockedBy('maxTtlHours')],
            ['Never', pol.allowNever ? 'Allowed' : 'Not allowed', lockedBy('allowNever')],
            pol.maxActivePerUser > 0
              ? ['Your sandboxes', usage ? `${usage.mine} of ${usage.limit} sandboxes in use` : `Up to ${pol.maxActivePerUser} at a time`, lockedBy('maxActivePerUser')]
              : null
          ].filter(Boolean);
          const policyBox = el('dl', { id: 'tc-ttl-policy', class: 'tc-ttl-policy' }, policyRows.flatMap(([k, v, src]) => [
            el('dt', { text: k }),
            el('dd', {}, [el('span', { text: v }), el('span', { class: 'tc-ttl-policy-src', text: src })])
          ]));
          syncTimerLimits = () => {
            const never = ttlSel.value === 'never';
            customIn.hidden = ttlSel.value !== 'custom';
            let note = '';
            if (!customIn.hidden && Number(customIn.value) > pol.maxTtlHours) {
              customIn.value = String(pol.maxTtlHours);
              note = `Your team allows up to ${formatHours(pol.maxTtlHours)}, so the timer is set to that.`;
            }
            if (atLimit && !never) {
              note = `You have ${usage.mine} of ${usage.limit} sandboxes running, the most your team allows. Extend or tear one down first${pol.allowNever ? ', or choose Never' : ''}.`;
            }
            ttlNote.textContent = note;
            ttlNote.hidden = !note;
            ttlNote.classList.toggle('is-blocking', atLimit && !never);
            atTimerLimit = atLimit && !never;
            syncStart();
          };
          ttlSel.addEventListener('change', syncTimerLimits);
          customIn.addEventListener('change', syncTimerLimits);
          form.appendChild(
            el('div', { class: 'tc-ttl-field' }, [
              el('label', { class: 'tc-label', text: 'Self-destruct timer' }),
              policyBox,
              withRestoreDefault(ttlSel, def, 'Self-destruct timer'),
              customIn,
              ttlNote,
              el('p', {
                id: 'tc-ttl-help',
                class: 'tc-muted-sm',
                style: 'margin:0.3rem 0 0;',
                text: `When it runs out, Workplane undeploys the project's configurations (the project itself stays).${sd.mode === 'warn-only' ? ' Teardown is in warn-only mode here: you get the warning, nothing is removed.' : ''}`
              })
            ])
          );
        }
        form.appendChild(submitBtn);
        form.appendChild(deployNoteSlot(`template:${selectedOffering.id}`));
        syncTimerLimits();
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          if (creatingProject) return;
          const offering = selectedOffering;
          // Only values changed from the catalog's defaults are sent (secrets only when typed), so its defaults stay in charge.
          const inputs = {};
          for (const [k, { input: inp, v }] of Object.entries(varInputs)) {
            if (v.readOnly || v.defaultTooLarge) continue;
            const value = fieldValue(inp);
            if (v.sensitive) {
              if (value !== '') inputs[k] = value;
            } else if (normalizeInputValue(value) !== normalizeInputValue(catalogDefaultText(v))) {
              inputs[k] = value;
            }
          }
          if (ownerIn && !ownerIn.readOnly) inputs[OWNER_EMAIL_KEY] = ownerIn.value.trim();
          const payload = {
            name: nameIn.value,
            region: regIn.value,
            offeringName: offering.label,
            catalogId: offering.catalogId,
            offeringId: offering.id,
            flavorName: offering.flavor,
            inputs,
            ...(rgField?.value() ? { resourceGroup: rgField.value() } : {}),
            ...(ttlSel ? { selfDestruct: { choice: ttlSel.value, customHours: Number(customIn.value) || undefined } } : {})
          };
          // A "Creating…" card shows on Home at once; it becomes the real project when IBM Cloud answers.
          const pendingId = `pending-${Date.now()}`;
          const run = optimistic({
            key: `create-project:${payload.name}`,
            control: submitBtn,
            apply: () => {
              state.projects = [
                { id: pendingId, name: payload.name, region: payload.region, configCount: 1, statusLabel: 'Creating…', statusTone: 'neutral', outputs: [], pending: true },
                ...(state.projects || [])
              ];
              renderProjects();
              deployErrors.delete(`template:${offering.id}`);
              refreshDeployNote(`template:${offering.id}`);
              return () => {
                state.projects = (state.projects || []).filter((p) => p.id !== pendingId);
                renderProjects();
              };
            },
            onFailure: (err) => {
              deployErrors.set(`template:${offering.id}`, err);
              refreshDeployNote(`template:${offering.id}`);
            },
            failToast: `${payload.name} wasn’t created. The reason is under the form.`,
            request: () => api('/api/projects', { method: 'POST', body: JSON.stringify(payload) }),
            reconcile: (resp) => {
              state.projects = settleProject(state.projects, pendingId, resp.project, performance.now());
              projectsChanged += 1;
              renderProjects();
              if (resp.warning || resp.notice) showToast(resp.warning || resp.notice);
              if (!panelOpen('new-project') || selectedOffering !== offering) return;
              selectedOffering = null;
              searchIn.hidden = true;
              content.textContent = '';
              content.appendChild(
                el('div', { class: 'tc-list-box' }, [
                  el('strong', { text: `Created draft "${resp.project.name}"` }),
                  el('span', { class: 'tc-muted-sm', text: `Region: ${resp.project.region} · ${DRAFT_NEXT_STEP}` }),
                  // Admins-only templates are drafts without Workplane's deploy profile: the Admin finishes them there.
                  resp.project.finishInProjects
                    ? createExternalLink(resp.project.finishInProjects.url || resp.project.consoleUrl, `${resp.project.finishInProjects.text} ↗`, { className: 'tc-pill-cta' })
                    : el('div', { class: 'tc-progress-slot', 'data-progress-slot': resp.project.id }, [deployButton({ ...resp.project, canDeploy: true }), deployNoteSlot(resp.project.id)]),
                  createExternalLink(resp.project.consoleUrl, 'View in IBM Cloud Projects ↗', { className: 'tc-btn-subtle' })
                ])
              );
            },
            saved: 'Draft project created'
          });
          creatingProject = run.finally(() => { creatingProject = null; });
          creatingProject.then(syncStart);
        });
        content.appendChild(form);
        return;
      }

      // Admins adding templates: what the deploy profile can do with them, before they add one.
      const addNote = () => (state.me?.oneClickDeployProfile === false ? null : el('div', { class: 'tc-muted-sm tc-add-iam-note', role: 'note' }, [
        el('p', { style: 'margin:0 0 0.5rem;', text: 'Deploys run with access to Workplane’s own data and to account access settings. Only add templates you trust.' }),
        el('p', { style: 'margin:0;', text: 'They use Workplane’s deploy profile, which holds an account-wide IAM Identity role (it can manage the account’s service IDs, API keys and trusted profiles) and creates resources only in your allowed resource groups.' })
      ]));
      if (activeTab === 'ibm') {
        content.appendChild(addNote() || document.createTextNode(''));
        // The public catalog is searched live on the server; Recommended leads when there's no query.
        const q = searchQuery.trim();
        const recNames = new Set();
        if (pubNotice) content.appendChild(ui.notice({ tone: 'warning', text: pubNotice }));
        // Free is the first tab and the default: $0 templates only, across recommended and all templates.
        // Filters only when they'd help: 6 or more results that a filter actually splits; otherwise just the list.
        const pubPool = q ? publicDAs : [...recommended, ...publicDAs];
        const showPubChips = ui.filtersUseful(pubPool, { predicates: [(d) => Boolean(d.oneClick), (d) => Boolean(d.cost?.free)], total: q ? pubTotal : null });
        if (!showPubChips) recCategory = 'all';
        else if (recCategory === null || (recCategory === 'all' && !pubChipsShown)) recCategory = pubPool.some((d) => d.oneClick) ? 'one-click' : 'all';
        pubChipsShown = showPubChips;
        const freeOnly = recCategory === 'free';
        const oneClickOnly = recCategory === 'one-click';
        const priceOk = (d) => (!freeOnly || Boolean(d.cost?.free)) && (!oneClickOnly || Boolean(d.oneClick));
        const recList = el('div', { style: 'display:flex;flex-direction:column;gap:0.85rem;' });
        const drawRec = () => recList.replaceChildren(...recommended.filter((r) => (freeOnly || oneClickOnly ? priceOk(r) : matchesCategory(r, recCategory))).map(daCard));
        const chips = createFilterChips({
          items: recommended,
          value: recCategory || 'all',
          label: 'Filter templates: one click deploy, free, or recommended by role',
          leading: [['one-click', 'One click deploy'], ['free', 'Free']],
          onChange: (v) => {
            recCategory = v;
            renderTab();
          }
        });
        if (recCategory !== null) recCategory = chips.value;
        if (showPubChips) content.append(chips.element);
        if (!q && recommended.length) {
          for (const r of recommended) recNames.add(r.name);
          drawRec();
          content.append(recList, el('h3', { class: 'tc-settings-section-title', text: 'All templates' }));
        }
        const rest = publicDAs.filter((d) => !recNames.has(d.name) && priceOk(d));
        if (loadingPublic && !publicDAs.length) content.appendChild(skeletonLines([85, 70, 80, 55]));
        else if (!rest.length) content.appendChild(emptyView('catalogNoMatch', { mode: freeOnly ? 'free' : oneClickOnly ? 'one-click' : '', query: q }));
        for (const item of rest) content.appendChild(daCard(item));
        if (nextOffset !== null) {
          content.appendChild(
            el('button', { type: 'button', class: 'tc-btn-subtle', style: 'align-self:center;', text: loadingPublic ? 'Loading…' : 'Load more', disabled: loadingPublic, onClick: () => loadPublic({ append: true }) })
          );
        }
        return;
      }

      if (activeTab === 'community') {
        content.appendChild(addNote() || document.createTextNode(''));
        // The community registry is searched on the server; same filters, tiles and empty state as the IBM Cloud catalog.
        const q = searchQuery.trim();
        const showCommChips = ui.filtersUseful(communityDAs, { predicates: [(d) => Boolean(d.oneClick), (d) => Boolean(d.cost?.free)], total: commTotal });
        if (!showCommChips) commFilter = 'all';
        else if (commFilter === null || (commFilter === 'all' && !commChipsShown)) commFilter = communityDAs.some((d) => d.oneClick) ? 'one-click' : 'all';
        commChipsShown = showCommChips;
        const chips = createFilterChips({
          value: commFilter || 'all',
          label: 'Filter community templates: one click deploy or free',
          leading: [['one-click', 'One click deploy'], ['free', 'Free']],
          onChange: (v) => {
            commFilter = v;
            renderTab();
          }
        });
        if (commFilter !== null) commFilter = chips.value;
        content.append(
          el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: 'Deployable architectures from the IBM Cloud community registry. Add one to the team catalog to start projects from it.' })
        );
        if (showCommChips) content.append(chips.element);
        const list = communityDAs.filter((d) => (commFilter !== 'free' || Boolean(d.cost?.free)) && (commFilter !== 'one-click' || Boolean(d.oneClick)));
        if (communityError && !communityDAs.length) {
          content.appendChild(ui.errorState({ compact: true, title: 'Can’t reach the community registry right now', text: communityError, retryText: 'Retry', onRetry: () => loadCommunity() }));
          return;
        }
        if (loadingCommunity && !communityDAs.length) content.appendChild(skeletonLines([85, 70, 80, 55]));
        else if (!list.length) content.appendChild(emptyView('catalogNoMatch', { mode: commFilter === 'free' ? 'free' : commFilter === 'one-click' ? 'one-click' : '', query: q }));
        for (const item of list) content.appendChild(daCard(item));
        if (commNextOffset !== null) {
          content.appendChild(
            el('button', { type: 'button', class: 'tc-btn-subtle', style: 'align-self:center;', text: loadingCommunity ? 'Loading…' : 'Load more', disabled: loadingCommunity, onClick: () => loadCommunity({ append: true }) })
          );
        }
        return;
      }

      const rawList = cat.privateOfferings || [];
      const q = searchQuery.trim().toLowerCase();
      // Filters only when they'd help (6 or more templates that One click deploy actually splits); else just the list.
      const showTeamChips = ui.filtersUseful(rawList, { predicates: [(d) => Boolean(d.oneClick)] });
      if (!showTeamChips) teamFilter = 'all';
      else if (teamFilter === null || (teamFilter === 'all' && !teamChipsShown)) teamFilter = rawList.some((d) => d.oneClick) ? 'one-click' : 'all';
      teamChipsShown = showTeamChips;
      if (showTeamChips) {
        const teamChips = createFilterChips({
          value: teamFilter || 'all',
          label: 'Filter team catalog templates',
          leading: [['one-click', 'One click deploy']],
          onChange: (v) => {
            teamFilter = v;
            renderTab();
          }
        });
        teamFilter = teamChips.value;
        content.append(teamChips.element);
      }
      const list = rawList.filter((item) => {
        if (teamFilter === 'one-click' && !item.oneClick) return false;
        if (!q) return true;
        return `${item.label} ${item.name} ${item.description} ${item.category || ''}`.toLowerCase().includes(q);
      });

      // Below the templates, two accordions say what each is for and hold its action: import (everyone) and Catalog
      // Management (Admins).
      const openImport = () => { importOpen = true; selectedOffering = null; renderTab(); };
      const manageUrl = cat.teamCatalogManageUrl || cat.teamCatalogUrl;
      const explain = (text) => el('p', { class: 'tc-muted-sm', style: 'margin:0;', text });
      const moreWays = () => el('div', { class: 'tc-catalog-more' }, [
        ui.collapsibleSection({
          title: 'Import an existing project',
          subtitle: 'Show a project you already have in IBM Cloud',
          children: [
            explain('Adds it to this page, so the whole team can see its status, outputs and architecture diagram. Nothing is copied, moved or redeployed, and it stays where it is in IBM Cloud.'),
            explain('You need its link or ID. If Workplane can’t see it yet, you get the exact access to grant, which takes Administrator on that project.'),
            el('div', { class: 'tc-btn-group' }, [el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-sm', id: 'tc-np-import', text: 'Import a project', onClick: openImport })])
          ]
        }),
        isAdmin() && manageUrl
          ? ui.collapsibleSection({
              title: 'Manage templates in IBM Cloud',
              subtitle: 'Add your own, set defaults and versions',
              children: [
                explain('Your team catalog is a private catalog in your IBM Cloud account. Open it in Catalog Management to add templates your team wrote, validate new versions, set default values or retire old ones.'),
                explain('Changes there show up here. To use IBM’s or the community’s templates, the tabs above are quicker.'),
                el('div', { class: 'tc-btn-group' }, [createExternalLink(manageUrl, 'Open Catalog Management ↗', { className: 'tc-btn-subtle tc-btn-sm' })])
              ]
            })
          : null
      ].filter(Boolean));
      if (rawList.length === 0) {
        searchIn.hidden = true;
        const empty = emptyView('teamCatalog', {}, null, { compact: false });
        empty.append(isAdmin()
          ? el('div', { class: 'tc-btn-group' }, [el('button', { type: 'button', class: 'tc-pill-cta tc-btn-sm', text: 'Add from IBM Cloud catalog', onClick: () => tabs.select('ibm') })])
          : el('span', { class: 'tc-muted-sm', text: 'Ask an Admin to add templates.' }));
        content.append(empty, moreWays());
        return;
      }

      if (list.length === 0) {
        content.appendChild(emptyView('catalogNoMatch', { mode: teamFilter === 'one-click' ? 'one-click' : '', query: q }));
        return;
      }

      for (const item of list) content.appendChild(daCard(item));
      content.appendChild(moreWays());
    }

    /** What's known about the exact version a template deploys: whether it was validated, and how long it takes. */
    function factsLine(item) {
      const text = [validatedText(item.deployFacts?.validated), estimateText(item.deployFacts?.estimate)].filter(Boolean).join('. ').replace(/([^.])$/, '$1.');
      return text ? el('p', { class: 'tc-muted-sm tc-da-facts', style: 'margin:0;', text }) : null;
    }

    /** One click deploy: name, flavor, region and timer from the defaults, after a small confirm. */
    function oneClickPayload(item) {
      const sd = item.ephemeralReady ? cat.selfDestruct : null;
      const pol = sd?.policy;
      const choice = pol ? (sd.choices || []).find((c) => c.hours === pol.defaultTtlHours)?.id || 'custom' : '';
      return {
        name: `${item.name}-dev`,
        region: item.region || state.me?.region || 'us-south',
        offeringName: item.label,
        catalogId: item.catalogId,
        offeringId: item.id,
        flavorName: item.flavor,
        inputs: {},
        // The server validates, approves and deploys it (src/services/deployPipeline.js); the tile shows each stage.
        deploy: true,
        ...(pol ? { selfDestruct: { choice, ...(choice === 'custom' ? { customHours: pol.defaultTtlHours } : {}) } } : {})
      };
    }
    function deployNow(item, control) {
      const payload = oneClickPayload(item);
      const pendingId = `pending-${Date.now()}`;
      const ownGroup = item.deployTarget === 'own-group';
      return optimistic({
        key: `create-project:${payload.name}`,
        control,
        apply: () => {
          state.projects = [{ id: pendingId, name: payload.name, region: payload.region, configCount: 1, statusLabel: 'Creating…', statusTone: 'neutral', outputs: [], pending: true }, ...(state.projects || [])];
          renderProjects();
          deployErrors.delete(`template:${item.id}`);
          // The progress takes the confirm's place at once; a refusal brings the confirm back with the reason.
          if (!ownGroup) {
            startedRuns.set(item.id, pendingId);
            runBoxes.delete(item.id);
            renderTab();
            runBoxes.get(item.id)?.focus({ preventScroll: true });
            renderPulseWork();
          } else refreshDeployNote(`template:${item.id}`);
          return () => {
            state.projects = (state.projects || []).filter((p) => p.id !== pendingId);
            startedRuns.delete(item.id);
            runBoxes.delete(item.id);
            renderProjects();
            renderPulseWork();
          };
        },
        onFailure: (err) => {
          deployErrors.set(`template:${item.id}`, err);
          renderTab();
          refreshDeployNote(`template:${item.id}`);
        },
        failToast: `${payload.name} wasn’t created. The reason is next to the Deploy button.`,
        request: () => api('/api/projects', { method: 'POST', body: JSON.stringify(payload) }),
        reconcile: (resp) => {
          state.projects = settleProject(state.projects, pendingId, resp.project, performance.now());
          projectsChanged += 1;
          const project = state.projects.find((p) => p.id === resp.project.id);
          renderProjects();
          deployConfirm.delete(item.id);
          const words = deployCopy(project);
          if (words) startedRuns.set(item.id, project.id);
          else startedRuns.delete(item.id);
          renderTab();
          // Said once here; the progress on this tile, the project's tile and Status pulse follow each stage.
          const extra = [resp.warning, resp.notice].filter(Boolean).join(' ');
          const open = { label: 'Open project', onClick: () => openProjectOutputsDrawer(project.id) };
          if (!words) showToast([`Created ${project.name}.`, extra].filter(Boolean).join(' '), { action: open });
          else {
            announce(project.deployment.stage === 'failed' ? words.short : words.toast);
            if (resp.warning) showError(resp.warning, { action: open });
            else if (resp.notice) showToast(resp.notice, { action: open });
          }
          watchDeploys();
        },
        saved: ''
      });
    }
    function deployConfirmBox(item) {
      const p = oneClickPayload(item);
      const timer = p.selfDestruct ? formatHours(cat.selfDestruct.policy.defaultTtlHours) : 'None';
      const ownGroup = item.deployTarget === 'own-group';
      const group = item.allowedResourceGroups?.[0] || state.me?.resourceGroupName || 'your team’s resource group';
      const rows = [['Name', p.name], ['Flavor', cleanFlavorLabel(item.flavor) || 'Default'], ['Region', p.region], ['Resource group', ownGroup ? 'None it fills (Admins only)' : `${group}, set by your Admins`], ['Self-destruct timer', timer]];
      // Who owns what it deploys: the person starting it (the server fills it in), changeable under Change settings.
      if (ownerEmailInput(item) && isEmail(state.me?.user?.email)) rows.push(['Owner', state.me.user.email]);
      const facts = item.deployFacts || {};
      if (validatedText(facts.validated)) rows.push(['This version', validatedText(facts.validated)]);
      if (estimateText(facts.estimate)) rows.push(['Expected time', estimateText(facts.estimate)]);
      if (item.deployProfileNote) rows.push(['Network rule (CBR)', 'Off, set by Workplane']);
      // One line that says what happens: where it goes, under whose rules, and when it self-destructs.
      const summary = ownGroup
        ? 'Workplane creates this as a draft without its deploy profile. Finish in IBM Cloud Projects: deploy with your own access.'
        : `Workplane deploys this to ${group} under your team’s rules${p.selfDestruct ? `, and it self-destructs after ${timer}` : ''}.`;
      const go = el('button', { type: 'button', class: 'tc-pill-cta tc-btn-sm', text: ownGroup ? 'Create draft' : 'Deploy', onClick: (e) => deployNow(item, e.currentTarget) });
      return el('div', { class: 'tc-deploy-confirm', role: 'group', 'aria-label': `Deploy ${item.label}` }, [
        el('p', { class: ownGroup ? 'tc-deploy-summary tc-field-note is-blocking' : 'tc-deploy-summary' }, [summary]),
        el('dl', { class: 'tc-deploy-facts' }, rows.flatMap(([k, v]) => [el('dt', { text: k }), el('dd', { text: v })])),
        item.deployProfileNote ? el('p', { class: 'tc-muted-sm', text: item.deployProfileNote }) : null,
        ui.actionRow({
          start: [go, el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-sm', text: 'Cancel', onClick: () => { deployConfirm.delete(item.id); renderTab(); } })],
          end: [el('button', { type: 'button', class: 'tc-link-btn', text: 'Change settings', onClick: () => { deployConfirm.delete(item.id); selectedOffering = item; renderTab(); } })]
        }),
        deployNoteSlot(`template:${item.id}`)
      ]);
    }

    /**
     * A catalog tile: title, description, quiet tags, ONE primary action and a ⋯ menu for the rest.
     * Team catalog: Deploy (one click deploy, after a small confirm) or Configure & launch. IBM Cloud / Community:
     * Admins Add to team catalog (adds at once), then "In team catalog ✓". The ⋯ menu holds Open in IBM Cloud catalog,
     * Preview diagram and cost, and for Admins Allow self-destruct timer and Remove from team catalog.
     */
    function daCard(item) {
      // Projects start only from the team catalog (the server refuses anything else).
      // A template with several variations launches from its variation tiles on the team tab.
      const launchable = activeTab === 'team' || (item.inTeamCatalog && (item.variationInfo || []).length <= 1);
      const admin = isAdmin();
      const onTeamTab = activeTab === 'team';
      // Import state (team catalog tab): Importing… until the private copy is ready; a failure keeps the entry with Retry.
      const importing = onTeamTab && item.importState === 'importing';
      const failed = onTeamTab && item.importState === 'failed';
      const notReady = (importing || failed) && !(item.privateVersions || []).length;
      // A private offering of another type, or with no ready version: a link instead of Deploy (the server refuses it too).
      const blocked = onTeamTab && !notReady && item.deployable === false;
      const retryImport = (control) =>
        optimistic({
          key: `team-da-import:${item.id}`,
          control,
          apply: () => {
            const before = { importState: item.importState, importError: item.importError, updating: item.updating };
            if (item.updating?.error) item.updating = { version: item.updating.version };
            else Object.assign(item, { importState: 'importing', importError: '' });
            renderTab();
            return () => { Object.assign(item, before); renderTab(); };
          },
          request: () => api(`/api/catalog/team-das/${encodeURIComponent(item.id)}/import`, { method: 'POST', body: '{}' }),
          reconcile: () => scheduleImportPoll(),
          saved: ''
        });
      let primary = null;
      if (onTeamTab && notReady) {
        primary = importing
          ? el('button', { type: 'button', class: 'tc-pill-cta tc-btn-sm', text: 'Adding…', disabled: true, 'aria-disabled': 'true' })
          : admin
            ? el('button', { type: 'button', class: 'tc-pill-cta tc-btn-sm', text: 'Retry import', disabled: isInFlight(`team-da-import:${item.id}`), onClick: (e) => retryImport(e.currentTarget) })
            : el('button', { type: 'button', class: 'tc-pill-cta tc-btn-sm', text: 'Not ready yet', disabled: true, 'aria-disabled': 'true' });
      } else if (!onTeamTab && admin && item.inTeamCatalog && variationsLeft(item).length) {
        // Some variations of this template are in the team catalog; another one can still be added (its own tile).
        primary = el('button', { type: 'button', class: 'tc-pill-cta tc-btn-sm', text: 'Add another variation', disabled: isInFlight(`team-da:${item.id}`), onClick: (e) => { e.stopPropagation(); addToTeam(); } });
      } else if (blocked) {
        primary = el('a', { class: 'tc-btn-subtle tc-btn-sm', href: safeExternalUrl(item.consoleUrl || cat.teamCatalogUrl), target: '_blank', rel: 'noopener noreferrer', 'aria-label': `Open in IBM Cloud catalog: ${item.label} (opens in a new tab)`, text: 'Open in IBM Cloud catalog ↗' });
      } else if (launchable && item.deployTarget === 'own-group' && !admin) {
        // No team resource group input: only Admins can start it (the server refuses members too).
        primary = el('span', { class: 'tc-why-wrap' }, [
          el('button', { type: 'button', class: 'tc-pill-cta tc-btn-sm', text: 'Admins only', disabled: true, 'aria-disabled': 'true', title: DEPLOY_TARGET_WHY['own-group'] }),
          whyLink('groups')
        ]);
      } else if (launchable && item.oneClick) {
        primary = el('button', { type: 'button', class: 'tc-pill-cta tc-btn-sm', text: 'Deploy', onClick: () => {
          // A deploy already started from here moves to the top of the panel, and this tile offers a new one.
          if (startedRuns.has(item.id)) {
            startedRuns.delete(item.id);
            runBoxes.delete(item.id);
            deployConfirm.add(item.id);
          } else if (deployConfirm.has(item.id)) deployConfirm.delete(item.id);
          else deployConfirm.add(item.id);
          renderTab();
          syncStartPanelRuns?.();
        } });
      } else if (launchable) {
        primary = el('button', { type: 'button', class: 'tc-pill-cta tc-btn-sm', text: 'Configure & launch', onClick: () => { selectedOffering = item; renderTab(); } });
      } else if (admin) {
        primary = el('button', { type: 'button', class: 'tc-pill-cta tc-btn-sm', text: 'Add to team catalog', disabled: isInFlight(`team-da:${item.id}`), onClick: (e) => { e.stopPropagation(); addToTeam(); } });
      }
      // On the browsing tabs: Adding… while its copy is made, then where to find it.
      const mineInTeam = onTeamTab ? [] : (cat.privateOfferings || []).filter((d) => d.id === item.id || String(d.id).startsWith(`${item.id}--`) || d.name === item.name);
      const addingHere = mineInTeam.some((d) => d.importState === 'importing');
      if (addingHere) primary = el('button', { type: 'button', class: 'tc-pill-cta tc-btn-sm', disabled: true, 'aria-disabled': 'true' }, [ui.workMark(), 'Adding…']);
      const inTeam = onTeamTab || addingHere || !item.inTeamCatalog
        ? null
        : mineInTeam.length
          ? el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-sm', text: mineInTeam.some((d) => d.importState === 'failed') ? 'Import didn’t finish' : 'In team catalog ✓', 'aria-label': `${mineInTeam.some((d) => d.importState === 'failed') ? 'Import didn’t finish' : 'In team catalog'}: show ${item.label} there`, onClick: () => showInTeam(mineInTeam[mineInTeam.length - 1].id) })
          : el('span', { class: 'tc-tag tc-tag-quiet', text: 'In team catalog ✓' });
      const hint = !primary && !inTeam ? el('span', { class: 'tc-muted-sm', text: 'Ask an Admin to add it to the team catalog.' }) : null;
      // Status line under the tile's actions (fixed place, so nothing jumps as it changes).
      let status = null;
      const statusLine = (parts, cls = '') => el('p', { class: `tc-import-status${cls}`, role: 'status' }, parts);
      if (importing) status = statusLine([ui.workMark(), IMPORT_STEP_TEXT[item.importStep] || 'Adding it to your team catalog…']);
      else if (failed) status = statusLine([item.importError || 'The import didn’t finish.'], ' is-blocking');
      else if (blocked && item.deployReason) status = statusLine([item.deployReason]);
      else if (onTeamTab && item.updating?.error) status = statusLine([item.updating.error], ' is-blocking');
      else if (onTeamTab && item.updating) status = statusLine([ui.workMark(), `Updating to v${item.updating.version}… (v${item.version || '?'} still deploys)`]);
      const extra = [];
      // Entries added before one-variation tiles keep every flavor they imported (kept as they were, nothing lost).
      if (onTeamTab && !item.liveOffering && !item.variation && (item.privateVersions || []).length > 1) extra.push(el('span', { class: 'tc-muted-sm', title: 'Added before each variation got its own tile. It keeps working as it is; remove it and add variations one at a time if you prefer.', text: `Includes ${item.privateVersions.length} variations: ${item.privateVersions.map((v) => v.label || v.flavor).join(', ')}` }));
      if (onTeamTab && justReady.has(item.id) && item.importState === 'ready' && !item.updating) extra.push(el('span', { class: 'tc-tag tc-tag-quiet', text: 'Ready ✓' }));
      if (onTeamTab && admin && item.updating?.error) extra.push(el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-sm', text: 'Retry update', onClick: (e) => retryImport(e.currentTarget) }));
      if (onTeamTab && admin && item.importState === 'shell') {
        extra.push(el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-sm', text: 'Finish import', title: 'Copy this template into your team catalog in IBM Cloud, so deploys use your private copy', disabled: isInFlight(`team-da-import:${item.id}`), onClick: (e) => retryImport(e.currentTarget) }));
      }
      if (onTeamTab && item.updateAvailable && !item.updating) {
        extra.push(admin
          ? el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-sm', text: `Update available: v${item.updateAvailable.version}`, onClick: () => { reviewOffering = item; renderTab(); } })
          : el('span', { class: 'tc-tag tc-tag-quiet', text: `v${item.updateAvailable.version} available` }));
      }

      const removeFromTeam = () =>
        optimistic({
          key: `team-da:${item.id}`,
          apply: () => {
            const before = { team: cat.privateOfferings, pub: publicDAs, comm: communityDAs };
            const same = (d) => d.id === item.id || (item.name && d.name === item.name);
            cat.privateOfferings = (cat.privateOfferings || []).filter((d) => !same(d));
            publicDAs = publicDAs.map((d) => (same(d) ? { ...d, inTeamCatalog: false } : d));
            communityDAs = communityDAs.map((d) => (same(d) ? { ...d, inTeamCatalog: false } : d));
            updateTabCounts();
            renderTab();
            return () => {
              cat.privateOfferings = before.team;
              publicDAs = before.pub;
              communityDAs = before.comm;
              updateTabCounts();
              renderTab();
            };
          },
          request: () => api(`/api/catalog/team-das/${encodeURIComponent(item.id)}`, { method: 'DELETE' }),
          reconcile: () => refreshCatalogData().catch(() => {}),
          saved: `Removed ${item.label} from team catalog`
        });
      const toggleTimer = (on) =>
        optimistic({
          key: `team-da-sd:${item.id}`,
          apply: () => {
            const before = { ephemeral: item.ephemeral, ready: item.ephemeralReady };
            item.ephemeral = on;
            item.ephemeralReady = on || (item.tags || []).includes('workplane:ephemeral_ready');
            renderTab();
            return () => { item.ephemeral = before.ephemeral; item.ephemeralReady = before.ready; renderTab(); };
          },
          request: () => api(`/api/catalog/team-das/${encodeURIComponent(item.id)}`, { method: 'PATCH', body: JSON.stringify({ ephemeral: on }) }),
          saved: on ? 'Self-destruct timer allowed' : 'Self-destruct timer turned off for this template'
        });

      const addToTeam = (variation = null) => {
        const several = (item.variationInfo || []).length > 1;
        // Several variations: pick ONE first (small single-choice picker), then import only that one.
        if (several && !variation) {
          if (variationPick.has(item.id)) variationPick.delete(item.id);
          else variationPick.set(item.id, defaultVariation(item));
          renderTab();
          return null;
        }
        const one = variation || (item.variationInfo || [])[0] || null;
        const { cost, verified, recommended: _rec, categories, inTeamCatalog, keywords: _kw, versionLocator: _vl, variationInfo: _vi, teamVariations: _tv, ...payload } = item;
        if (one) Object.assign(payload, { variation: { name: one.name, label: one.label }, templateLabel: item.label });
        const tileId = one && several ? `${item.id}--${variationSlugOf(one.name)}` : item.id;
        const tileLabel = one && several ? `${item.label} — ${one.label}` : item.label;
        variationPick.delete(item.id);
        return optimistic({
          key: `team-da:${item.id}`,
          apply: () => {
            const before = { team: cat.privateOfferings, pub: publicDAs, rec: recommended, comm: communityDAs };
            const added = one ? [one.name, one.label].map((x) => String(x).toLowerCase()) : [];
            const mark = (d) => (d.id === item.id ? { ...d, inTeamCatalog: true, teamVariations: [...new Set([...(d.teamVariations || []), ...added])] } : d);
            // The tile shows up at once as "Importing…"; the private copy is made in the background.
            cat.privateOfferings = [...(cat.privateOfferings || []), { ...item, id: tileId, label: tileLabel, ...(one ? { flavor: one.label, variation: { name: one.name, label: one.label } } : {}), inTeamCatalog: true, importState: 'importing', addedBy: state.me?.user?.email || '' }];
            publicDAs = publicDAs.map(mark);
            recommended = recommended.map(mark);
            communityDAs = communityDAs.map(mark);
            previewOpen.delete(item.id);
            updateTabCounts();
            renderTab();
            return () => {
              cat.privateOfferings = before.team;
              publicDAs = before.pub;
              recommended = before.rec;
              communityDAs = before.comm;
              updateTabCounts();
              renderTab();
            };
          },
          request: () => api('/api/catalog/team-das', { method: 'POST', body: JSON.stringify(payload) }),
          reconcile: () => refreshCatalogData().catch(() => {}),
          saved: `Added ${tileLabel} to team catalog · importing`
        });
      };

      const browsing = activeTab === 'ibm' || activeTab === 'community';
      const source = onTeamTab && item.sourceInfo?.url ? { text: `${sourceText(item.sourceInfo)} ↗`, href: item.sourceInfo.url } : null;
      const menu = ui.overflowMenu({
        label: `More actions for ${item.label}`,
        items: [
          source || (item.consoleUrl ? { text: 'Open in IBM Cloud catalog ↗', href: item.consoleUrl } : null),
          admin && onTeamTab && 'addedBy' in item && !repoReadOnly() ? { text: 'Team settings', onSelect: () => { settingsOffering = item; renderTab(); } } : null,
          (browsing || !notReady) && !blocked ? { text: previewOpen.has(item.id) ? 'Hide preview' : 'Preview diagram and cost', onSelect: () => { if (previewOpen.has(item.id)) previewOpen.delete(item.id); else previewOpen.add(item.id); renderTab(); } } : null,
          admin && activeTab === 'team' && cat.selfDestruct && 'addedBy' in item && !repoReadOnly()
            ? { text: 'Allow self-destruct timer', checked: Boolean(item.ephemeral), disabled: isInFlight(`team-da-sd:${item.id}`), onSelect: () => toggleTimer(!item.ephemeral) }
            : null,
          admin && activeTab === 'team' ? { text: 'Remove from team catalog', danger: true, confirmText: 'Click again to remove', disabled: isInFlight(`team-da:${item.id}`), onSelect: removeFromTeam } : null
        ]
      });

      const showPreview = previewOpen.has(item.id);
      return el('div', { 'data-da-id': item.id, tabindex: '-1', class: `tc-list-box tc-da-card${importing || (onTeamTab && item.updating && !item.updating.error) ? ' is-importing' : ''}`, 'aria-busy': importing ? 'true' : undefined }, [
        el('div', { class: 'tc-da-head' }, [el('strong', { class: 'tc-da-title', text: item.label }), menu]),
        item.description ? el('p', { class: 'tc-da-desc', title: item.description, text: item.description }) : null,
        onTeamTab && item.teamNote ? el('p', { class: 'tc-da-note', text: item.teamNote }) : null,
        daTags(item),
        onTeamTab && !notReady && !blocked && !deployConfirm.has(item.id) ? factsLine(item) : null,
        showPreview ? previewBox(item) : null,
        el('div', { class: 'tc-btn-group tc-da-actions' }, [primary, inTeam, hint, ...extra].filter(Boolean)),
        status,
        onTeamTab && startedRunBox(item) ? startedRunBox(item) : !blocked && deployConfirm.has(item.id) ? deployConfirmBox(item) : deployErrors.has(`template:${item.id}`) ? deployNoteSlot(`template:${item.id}`) : null,
        !onTeamTab && variationPick.has(item.id) ? variationPicker(item, addToTeam) : null
      ]);
    }

    const variationSlugOf = (name) => String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
    const inTeam = (item, v) => (item.teamVariations || []).some((t) => [v.name, v.label].some((x) => String(x).toLowerCase() === t));
    const isOneClick = (item, v) => (item.oneClickFlavors || []).some((f) => [v.name, v.label].some((x) => String(x).toLowerCase() === String(f).toLowerCase()));
    /** Variations of a template not yet in the team catalog. */
    function variationsLeft(item) {
      const list = item.variationInfo || [];
      return list.length > 1 ? list.filter((v) => !inTeam(item, v)) : [];
    }
    /** The variation to preselect: the one being viewed, else the one click one, else the first not yet added. */
    function defaultVariation(item) {
      const left = variationsLeft(item).length ? variationsLeft(item) : item.variationInfo || [];
      const viewed = left.find((v) => [v.name, v.label].includes(item.viewingVariation || item.flavor));
      return viewed || left.find((v) => isOneClick(item, v)) || left[0] || null;
    }

    /**
     * The single-choice variation picker: name, a muted "Best for …" line and tags (One click deploy, Free) per
     * option; variations already added show "In team catalog ✓" and can't be picked again.
     */
    function variationPicker(item, add) {
      const group = `tc-var-${variationSlugOf(item.id)}`;
      const picked = variationPick.get(item.id);
      const free = Boolean(item.cost?.free);
      const options = (item.variationInfo || []).map((v) => {
        const done = inTeam(item, v);
        const input = el('input', { type: 'radio', name: group, value: v.name, disabled: done, ...(picked && picked.name === v.name && !done ? { checked: true } : {}), onChange: () => variationPick.set(item.id, v) });
        const tags = [
          isOneClick(item, v) ? el('span', { class: 'tc-tag tc-tag-quiet', text: 'One click deploy' }) : null,
          free ? el('span', { class: 'tc-tag tc-tag-quiet', text: 'Free' }) : null,
          done ? el('span', { class: 'tc-tag tc-tag-quiet', text: 'In team catalog ✓' }) : null
        ].filter(Boolean);
        // One row per variation: radio on the first line, name and tags beside it, "Best for …" below.
        return el('label', { class: `tc-var-option${done ? ' is-done' : ''}` }, [
          input,
          el('span', { class: 'tc-var-text' }, [
            el('span', { class: 'tc-var-row' }, [el('span', { class: 'tc-var-name', text: v.label && v.label !== v.name ? v.label : variationLabel(v.name) }), ...tags]),
            v.bestFor ? el('span', { class: 'tc-muted-sm', text: v.bestFor }) : null
          ])
        ]);
      });
      const confirm = el('button', {
        type: 'button',
        class: 'tc-pill-cta tc-btn-sm',
        text: 'Add variation',
        disabled: !variationsLeft(item).length || isInFlight(`team-da:${item.id}`),
        onClick: () => {
          const v = variationPick.get(item.id);
          if (v && !inTeam(item, v)) add(v);
        }
      });
      const cancel = el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-sm', text: 'Cancel', onClick: () => { variationPick.delete(item.id); renderTab(); } });
      // Same panel as the deploy confirm: a borderless fieldset (legend as a label heading), the list, then the
      // footer with the primary action first.
      return el('div', { class: 'tc-var-picker' }, [
        el('fieldset', { class: 'tc-var-fieldset' }, [
          el('legend', { class: 'tc-label', text: `Which variation of ${item.label}?` }),
          el('div', { class: 'tc-var-list' }, options)
        ]),
        ui.actionRow({ start: [confirm, cancel] })
      ]);
    }

    searchIn.addEventListener('input', () => {
      searchQuery = searchIn.value;
      if (activeTab !== 'ibm' && activeTab !== 'community') {
        renderTab();
        return;
      }
      clearTimeout(searchTimer);
      if (activeTab === 'community') searchTimer = setTimeout(() => loadCommunity(), 300);
      else searchTimer = setTimeout(() => loadPublic(), 300);
    });
    // Deploys already running (or that finish while this is open) show at the top, for everyone who sees the project;
    // one started from a template here shows on that template instead.
    const runs = el('div', { class: 'tc-panel-runs', hidden: true });
    const shownRuns = new Set();
    syncStartPanelRuns = () => {
      if (!runs.isConnected) return;
      const here = new Set(startedRuns.values());
      for (const p of state.projects || []) if (deployActive(p) && !here.has(p.id)) shownRuns.add(p.id);
      const list = (state.projects || []).filter((p) => shownRuns.has(p.id) && !here.has(p.id) && p.deployment);
      const shown = list.slice(0, MAX_PANEL_RUNS);
      for (const b of runs.querySelectorAll('.tc-deploy-progress')) if (!shown.some((p) => p.id === b.dataset.projectId)) b.remove();
      for (const p of shown) if (![...runs.querySelectorAll('.tc-deploy-progress')].some((b) => b.dataset.projectId === p.id)) runs.insertBefore(deployProgressBox(p, { inPanel: true, listed: true }), runs.querySelector('.tc-panel-runs-more'));
      runs.querySelector('.tc-panel-runs-more')?.remove();
      const foot = [list.length > shown.length ? `${list.length - shown.length} more on Home.` : '', shown.some(deployActive) ? KEEPS_GOING : ''].filter(Boolean).join(' ');
      if (foot) runs.append(el('p', { class: 'tc-muted-sm tc-panel-runs-more', style: 'margin:0;', text: foot }));
      runs.hidden = !shown.length;
    };
    body.append(runs, tabs.element, searchIn, content);
    syncStartPanelRuns();
    renderTab();
  });
}

/* 4. TeamDrawer (460px) */
/** This Workplane's address to share: a Copy link button in the Team panel's reference links (no long URL on screen). */
function workplaneLinkRow() {
  const url = `${window.location.origin}/`;
  // Short label; the full address is in the tooltip only.
  return ui.copyButton({ text: url, label: 'Copy Workplane link', ariaLabel: 'Copy Workplane link', title: url, className: 'tc-btn-subtle tc-btn-xs tc-copy-link', onCopied: () => showToast('Copied Workplane link') });
}

/**
 * Bring one member's card in Manage team into view (centred), move focus to it and highlight it for ~2s.
 * Returns false when no card matches.
 */
function spotlightMember(root, email) {
  const card = [...root.querySelectorAll('[data-member-email]')].find((c) => c.dataset.memberEmail === email);
  if (!card) return false;
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  card.setAttribute('tabindex', '-1');
  card.scrollIntoView?.({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
  card.focus({ preventScroll: true });
  card.classList.add('is-spotlight');
  setTimeout(() => card.classList.remove('is-spotlight'), 2000);
  return true;
}

/** The number on the header's Team button, which phones show without its text. */
function showTeamCount() {
  const count = String(state.team?.members?.length || 0);
  $('tc-team-count').textContent = count;
  $('tc-btn-team').setAttribute('aria-label', `Team (${count})`);
}

/** Activity → actor name (Admins): open Manage team on that person, or say they've left. */
function openTeamMember(email, name) {
  const em = String(email || '').trim().toLowerCase();
  const onTeam = em && (state.team?.members || []).some((m) => String(m.email || '').toLowerCase() === em);
  if (state.team && !onTeam) {
    showToast(`${name || 'This person'} isn’t on the team anymore`);
    return;
  }
  openTeamDrawer({ focusEmail: em });
}

/**
 * Manage team: "What members can and can't do", collapsed by default. Built from the current settings (allowed resource
 * groups, key limits, sandbox limit, Ask allowance) by memberCapabilities.js, so it never drifts from what's enforced.
 */
function capabilitiesSummary({ open = false } = {}) {
  const sum = memberCapabilities({ me: state.me || {}, config: state.config || {} });
  const list = (heading, items) => {
    const id = `tc-caps-${heading.toLowerCase().replace(/[^a-z]+/g, '-')}`;
    return el('div', { class: 'tc-caps-group' }, [
      el('h3', { class: 'tc-caps-heading', id, text: heading }),
      el('ul', { class: 'tc-caps-list', 'aria-labelledby': id }, items.map((t) => el('li', { text: t, ...(capabilityTopic(t) ? { 'data-cap': capabilityTopic(t), tabindex: '-1' } : {}) })))
    ]);
  };
  return ui.collapsibleSection({
    title: 'What members can and can’t do',
    subtitle: 'From your team’s current settings',
    id: 'tc-team-capabilities',
    open,
    children: [
      list('Members can', sum.members.can),
      list('Members can’t', sum.members.cant),
      list('Admins can also', sum.admins)
    ]
  });
}

/** Which "What members can and can't do" line a "Why?" link opens to: groups (where deploys go), owner (who deploys). */
function capabilityTopic(text) {
  if (/^Deploy outside /.test(text)) return 'groups';
  if (/someone else started/.test(text)) return 'owner';
  return '';
}

/**
 * Manage team: People (N) and, for Admins, Invite. `tab` picks one; `focusEmail` spotlights a member in People;
 * `capability` opens "What members can and can't do" at that line (from a "Why?" link).
 */
function openTeamDrawer({ tab = 'people', focusEmail = '', capability = '' } = {}) {
  let pendingFocus = String(focusEmail || '').trim().toLowerCase();
  const teamTitle = isAdmin() ? 'Manage team' : 'Your team';
  const teamSubtitle = isAdmin() ? 'Backed by IAM access groups (Users & Admins)' : 'Everyone in this Workplane and how to reach them';
  openDrawer('team', teamTitle, teamSubtitle, 460, (body) => {
    const admin = isAdmin();
    // Admin view: "Users" and "Admins" link to those exact access groups in the IBM Cloud console (plain text when
    // the deployment didn't set an ID, as in demo or local runs).
    const sub = $('tc-drawer-sub');
    if (admin && sub) {
      const groupLink = (id, label) => (id ? createExternalLink(`https://cloud.ibm.com/iam/groups/${encodeURIComponent(id)}`, `${label} ↗`, { className: 'tc-link-inline', title: `Open the ${label} access group in the IBM Cloud console` }) : label);
      sub.replaceChildren('Backed by IAM access groups (', groupLink(state.me?.usersAccessGroupId, 'Users'), ' & ', groupLink(state.me?.adminsAccessGroupId, 'Admins'), ')');
    }
    let teamQuery = '';
    const searchIn = el('input', { type: 'search', class: 'tc-input', placeholder: 'Filter by name, email or role', 'aria-label': 'Filter team members by name, email or role' });
    // Admins get "Add or invite" to the right of the filter (it stacks under it on the narrowest phones).
    const searchRow = el('div', { class: 'tc-team-search-row' }, [searchIn]);
    // Two tabs: People (the list) and Invite (Admins only). Members see People alone, so no tab row.
    const peoplePanel = el('div', { class: 'tc-team-panel' });
    const invitePanel = el('div', { class: 'tc-team-panel', hidden: true });
    // Sign-in (Admins, with passkeys): who can get in and how far each person is, with invite links for all at once.
    const withAccess = admin && byPasskey();
    const accessPanel = el('div', { class: 'tc-team-panel', hidden: true });
    const peopleLabel = () => `People (${(state.team?.members || []).length})`;
    const startTab = admin && ['invite', 'signin'].includes(tab) && (tab !== 'signin' || withAccess) ? tab : 'people';
    const teamTabs = ui.tabs({
      label: 'Manage team',
      value: startTab,
      items: admin ? [{ key: 'people', label: peopleLabel() }, ...(withAccess ? [{ key: 'signin', label: 'Sign-in' }] : []), { key: 'invite', label: 'Invite' }] : [{ key: 'people', label: peopleLabel() }],
      onChange: (key) => showTeamTab(key)
    });
    function showTeamTab(key, { focus = false } = {}) {
      peoplePanel.hidden = key !== 'people';
      invitePanel.hidden = key !== 'invite';
      accessPanel.hidden = key !== 'signin';
      teamTabs.select?.(key, { silent: true, focus });
      if (key === 'invite') invitePanel.querySelector('input')?.focus();
      if (key === 'signin') drawAccess();
    }
    body.append(teamTabs.element, peoplePanel, ...(withAccess ? [accessPanel] : []), invitePanel);
    peoplePanel.append(searchRow, capabilitiesSummary({ open: Boolean(capability) }));
    if (capability) {
      requestAnimationFrame(() => {
        const line = peoplePanel.querySelector(`[data-cap="${capability}"]`);
        if (!line) return;
        line.classList.add('is-spotlit');
        line.scrollIntoView({ block: 'center', behavior: 'smooth' });
        line.focus({ preventScroll: true });
      });
    }
    const selfEmail = String(state.me?.user?.email || '').toLowerCase();
    // Members added in this browser session (email → when), for the "New" tag and the highlight.
    if (!state.recentlyAddedMembers) state.recentlyAddedMembers = new Map();
    const recentlyAdded = state.recentlyAddedMembers;
    const avatarEditorBox = el('div', { class: 'tc-list-box', hidden: true });
    let avatarTargetEmail = '';
    const listWrap = el('div', { style: 'display:flex;flex-direction:column;gap:0.65rem;' });

    // Passkey sign-in, for Admins: who has a passkey or a waiting link, also people who aren't in the team.
    const signInLinks = new Map(); // email → the link just made, shown until the drawer closes
    const signInStatus = (email) => (state.team?.signIn || []).find((p) => p.email === email) || null;
    let signInNews = null; // { email, text }: said once the list is redrawn
    // `where`: 'people' or 'signin', the tab the row is in, so what happened is said where it was done.
    function signInRow(email, name, { where = 'people' } = {}) {
      const controls = signInControls({
        api, email, name, status: signInStatus(email), links: signInLinks,
        changed: async (text) => {
          signInNews = { email, text, where };
          await loadTeam();
          drawMembers();
          drawAccess();
        }
      });
      if (signInNews?.email === email && signInNews.where === where) {
        const { text } = signInNews;
        signInNews = null;
        requestAnimationFrame(() => {
          controls.say(text);
          controls.buttons[0]?.focus();
        });
      }
      return controls;
    }
    // Manage team → Sign-in. Its own filter; the links made at once stay in view until the drawer closes.
    let accessQuery = '';
    let accessMade = null; // { made, failed }
    const accessFilter = el('input', { type: 'search', class: 'tc-input', placeholder: 'Filter by name, email, role or status', 'aria-label': 'Filter who can sign in by name, email, role or status' });
    const accessBody = el('div', { class: 'tc-access-body' });
    accessFilter.addEventListener('input', () => { accessQuery = accessFilter.value; drawAccess(); });
    accessPanel.append(el('div', { class: 'tc-team-search-row' }, [accessFilter]), accessBody);
    function drawAccess() {
      if (!withAccess) return;
      if (state.teamError) {
        accessBody.replaceChildren(ui.errorState({ compact: true, title: 'Can’t reach IBM Cloud access groups right now', text: 'Who can sign in shows here once Workplane can reach your Users and Admins access groups in IBM Cloud IAM.', retryText: 'Retry', onRetry: async () => { await loadTeam(); drawMembers(); drawAccess(); } }));
        return;
      }
      if (!state.team) {
        accessBody.replaceChildren(ui.skeletonList({ rows: 4 }));
        return;
      }
      if (!state.team.signIn) {
        accessBody.replaceChildren(ui.notice({ tone: 'warning', title: 'Sign-in status isn’t available right now', text: 'Workplane can’t read its sign-in records. Open this panel again in a few minutes.' }));
        return;
      }
      const panel = signInAccessPanel({
        api,
        team: state.team,
        selfEmail,
        links: signInLinks,
        filter: accessQuery,
        rowFor: (email, name) => signInRow(email, name, { where: 'signin' }),
        refresh: async (made) => {
          accessMade = made;
          await loadTeam();
          drawMembers();
          drawAccess();
          accessBody.querySelector('.tc-copy-btn')?.focus();
        }
      });
      accessBody.replaceChildren(panel.element);
      if (accessMade) panel.showAll(accessMade.made, accessMade.failed);
    }

    /** People with a passkey or a link who aren't in the access groups: they can't get in until someone adds them. */
    function drawOutsiders(members) {
      const inTeam = new Set(members.map((m) => String(m.email || '').toLowerCase()));
      const others = (state.team?.signIn || []).filter((p) => (p.passkeys || p.inviteExpiresAt) && !inTeam.has(p.email) && p.email !== selfEmail);
      if (!others.length) return;
      listWrap.appendChild(el('h3', { class: 'tc-signin-others', text: 'Not in the team' }));
      listWrap.appendChild(el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: 'They have a passkey or an invite link, but neither works until someone adds them to the team.' }));
      for (const p of others) {
        const row = signInRow(p.email, p.email);
        listWrap.appendChild(el('div', { class: 'tc-list-box', 'data-signin-email': p.email }, [el('strong', { class: 'tc-member-name', title: p.email, text: p.email }), row.line, el('div', { class: 'tc-btn-group tc-member-actions' }, row.buttons), row.box]));
      }
    }

    /** Who got in through this person's invite links, by name: asked about before they're demoted or removed. */
    function invitedBy(member) {
      const nameOf = (email) => (state.team?.members || []).find((x) => String(x.email || '').toLowerCase() === email)?.name || email;
      const email = String(member.email || '').toLowerCase();
      return (signInStatus(email)?.invited || []).filter((p) => p.email !== selfEmail).map((p) => ({ email: p.email, name: nameOf(p.email), by: p.by === email ? '' : nameOf(p.by), vouched: p.vouched }));
    }
    /** The question takes the place of what's in `box`; `before` comes back with Cancel. */
    function askInviter(member, action, box, opener, before = []) {
      const url = `/api/team/members/${encodeURIComponent(member.iamId)}`;
      const name = member.name || member.email;
      const { panel, focus } = inviterPanel({
        name,
        action,
        people: invitedBy(member),
        send: (body) => ({
          remove: () => api(url, { method: 'DELETE', body: JSON.stringify(body) }),
          demote: () => api(url, { method: 'PATCH', body: JSON.stringify({ ...body, role: 'user' }) }),
          check: () => api('/api/team/reset-invited', { method: 'POST', body: JSON.stringify({ ...body, email: member.email }) })
        })[action](),
        done: async ({ reset = [] }) => {
          await Promise.all([loadTeam(), loadSignInNotices()]);
          drawMembers();
          const count = reset.length === 1 ? '1 person' : `${reset.length} people`;
          showToast(action === 'check'
            ? (reset.length ? `Reset sign-in for ${count}` : 'Nobody’s sign-in was reset')
            : `${action === 'remove' ? `Removed ${member.name}` : `${member.name} is now a User`}${reset.length ? `. Reset sign-in for ${count}` : ''}`);
          searchIn.focus();
        },
        cancel: () => {
          box.replaceChildren(...before);
          opener.focus();
        }
      });
      box.replaceChildren(panel);
      focus();
    }

    /** Admins who lost the role in IBM Cloud itself, also when they aren't in the team any more: who they let in, above the list. */
    function drawFormerAdmins(members) {
      for (const { email } of (state.team?.signIn || []).filter((p) => p.former)) {
        const member = members.find((m) => String(m.email || '').toLowerCase() === email) || { email, name: email };
        const people = invitedBy(member);
        if (!people.length) continue;
        const name = member.name || email;
        const box = el('div', { 'data-former-admin': email });
        const open = el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-sm', text: 'Check them', 'aria-label': `Check them: who got in through ${name}’s invite links`, onClick: () => askInviter(member, 'check', box, open, [summary]) });
        const summary = ui.notice({
          tone: 'warning',
          title: `${name} isn’t an Admin any more`,
          text: `${people.length === 1 ? '1 person' : `${people.length} people`} got in through their invite links and can still sign in.`,
          children: [el('div', { class: 'tc-btn-group' }, [open])]
        });
        box.append(summary);
        listWrap.appendChild(box);
      }
    }

    /** Change the member list at once, call IAM behind it, then reload the list (or put it back). */
    function optimisticTeamEdit({ key, change, request, saved, control = null }) {
      return optimistic({
        key,
        control,
        apply: () => {
          const before = state.team;
          state.team = { ...(before || {}), members: change([...(before?.members || [])]) };
          drawMembers();
          return () => {
            state.team = before;
            drawMembers();
          };
        },
        request,
        reconcile: async () => {
          await loadTeam();
          drawMembers();
        },
        saved
      });
    }

    function drawMembers() {
      listWrap.textContent = '';
      teamTabs.setLabel('people', peopleLabel());
      if (state.teamError) {
        listWrap.appendChild(ui.errorState({
          compact: true,
          title: 'Can’t reach IBM Cloud access groups right now',
          text: 'Team members show here once Workplane can reach your Users and Admins access groups in IBM Cloud IAM.',
          retryText: 'Retry',
          onRetry: async () => {
            await loadTeam();
            drawMembers();
          }
        }));
        return;
      }
      if (!state.team) {
        // Still loading: member rows in their real shape.
        listWrap.appendChild(ui.skeletonList({ rows: 4 }));
        loadTeam().then(() => { if (state.team) drawMembers(); }).catch(() => {});
        return;
      }
      const allMembers = state.team?.members || [];
      showTeamCount();
      const q = teamQuery.trim().toLowerCase();
      const members = q
        ? allMembers.filter((m) => `${m.name || ''} ${m.email || ''} ${m.role || ''}`.toLowerCase().includes(q))
        : allMembers;
      if (!members.length) {
        listWrap.appendChild(emptyView('teamSearch', { query: teamQuery }));
        return;
      }
      if (admin && byPasskey() && !q) drawFormerAdmins(allMembers);
      for (const m of members) {
        const memberEmail = String(m.email || '').toLowerCase();
        const isSelf = Boolean(selfEmail && memberEmail === selfEmail);
        const canEditAvatar = isSelf || (admin && Boolean(memberEmail));
        const avatarEl = createAvatarElement({
          name: m.name,
          email: m.email,
          initials: m.initials,
          avatarUrl: m.avatarUrl || (isSelf ? state.me?.user?.avatarUrl : ''),
          size: 'sm',
          editable: canEditAvatar,
          onEdit: canEditAvatar
            ? () => {
                if (!avatarEditorBox.hidden && avatarTargetEmail === memberEmail) {
                  avatarEditorBox.hidden = true;
                  avatarTargetEmail = '';
                  return;
                }
                avatarTargetEmail = memberEmail;
                renderInlineAvatarEditor(
                  avatarEditorBox,
                  (isSelf ? state.me?.user?.avatarUrl : '') || m.avatarUrl || '',
                  async () => {
                    await loadWorkspace();
                    drawMembers();
                  },
                  isSelf
                    ? { endpoint: '/api/me/avatar' }
                    : { targetName: m.name, targetEmail: memberEmail, endpoint: '/api/team/avatar' }
                );
              }
            : null
        });

        const copyEmailBtn = m.email
          ? makeMiniIconButton(UI_ICONS.copy, `Copy ${m.email}`, false, (e) => copyText(m.email, `Copied ${m.email}`, e.currentTarget))
          : null;

        const actions = el('div', { class: 'tc-btn-group tc-member-actions' });
        const signIn = admin && byPasskey() && state.team?.signIn && !m.pending && !isSelf && ui.isEmail(memberEmail) ? signInRow(memberEmail, m.name || memberEmail) : null;
        let roleChange = null;
        const inviterBox = el('div');
        const asksFirst = admin && !m.pending && invitedBy(m).length > 0;
        if (admin && !m.pending) {
          const nextRole = m.role === 'admin' ? 'user' : 'admin';
          const busy = isInFlight(`member:${m.iamId}`);
          // Admins from the deployment's admin_emails input can't be demoted here (the server answers 409).
          const fixed = m.fixedAdmin === true;
          // The last Admin can't be demoted or removed (the server's guard answers 409 too).
          const lastAdmin = m.role === 'admin' && allMembers.filter((x) => x.role === 'admin' && !x.pending).length <= 1;
          const lastAdminReason = "The last Admin can't be demoted or removed";
          roleChange = (
            el('button', {
              type: 'button',
              class: 'tc-btn-subtle tc-btn-xs',
              text: m.role === 'admin' ? 'Make user' : 'Make admin',
              disabled: busy || fixed || lastAdmin,
              ...(fixed ? { title: "Set by the deployment's admin_emails input", 'aria-label': `Make user: ${m.name}, set by the deployment's admin_emails input` } : lastAdmin ? { title: lastAdminReason, 'aria-label': `Make user: ${m.name}. ${lastAdminReason}` } : { 'aria-label': `${m.role === 'admin' ? 'Make user' : 'Make admin'}: ${m.name}` }),
              onClick: () =>
                m.role === 'admin' && asksFirst ? askInviter(m, 'demote', inviterBox, roleChange) : optimisticTeamEdit({
                  key: `member:${m.iamId}`,
                  change: (members) => members.map((x) => (x.iamId === m.iamId ? { ...x, role: nextRole } : x)),
                  request: () => api(`/api/team/members/${encodeURIComponent(m.iamId)}`, { method: 'PATCH', body: JSON.stringify({ role: nextRole }) }),
                  saved: `${m.name} is now ${nextRole === 'admin' ? 'an Admin' : 'a User'}`
                })
            })
          );
          // Make user / Make admin on the left of Remove, both in the card's bottom action row.
          actions.appendChild(roleChange);
          if (signIn) actions.append(...signIn.buttons);
          const asking = asksFirst && !isSelf
            ? el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs tc-btn-danger', text: 'Remove', 'aria-label': `Remove ${m.name}${lastAdmin ? `: ${lastAdminReason}` : ''}`, disabled: busy || lastAdmin, onClick: () => askInviter(m, 'remove', inviterBox, asking) })
            : null;
          actions.appendChild(
            asking || ui.confirmButton({
              text: 'Remove',
              confirmText: 'Click again to remove',
              ariaLabel: lastAdmin ? `Remove ${m.name}: ${lastAdminReason}` : `Remove ${m.name}`,
              disabled: busy || lastAdmin,
              onConfirm: () =>
                optimisticTeamEdit({
                  key: `member:${m.iamId}`,
                  change: (members) => members.filter((x) => x.iamId !== m.iamId),
                  request: () => api(`/api/team/members/${encodeURIComponent(m.iamId)}`, { method: 'DELETE' }),
                  saved: `Removed ${m.name}`
                })
            })
          );
        }
        // Added in this session: a "New" tag for the session, and a short highlight right after the add.
        const isNew = recentlyAdded.has(memberEmail);
        const flash = isNew && Date.now() - recentlyAdded.get(memberEmail) < 3000;
        listWrap.appendChild(
          el('div', { class: `tc-list-box${flash ? ' is-new-flash' : ''}`, 'data-member-email': memberEmail, ...(isNew ? { 'data-new-member': '1' } : {}) }, [
            el('div', { class: 'tc-member-head' }, [
              el('div', { style: 'display:flex;align-items:center;gap:0.65rem;min-width:0;flex:1;' }, [
                avatarEl,
                el('div', { style: 'min-width:0;flex:1;' }, [
                  // Name and the read-only role tag share one line; the email gets its own full-width line below.
                  el('div', { class: 'tc-member-name-row' }, [
                    el('strong', { class: 'tc-member-name', title: m.name, text: m.name }),
                    el('span', { class: 'tc-tag tc-tag-quiet tc-member-role-tag', text: m.role === 'admin' ? 'Admin' : 'User' })
                  ]),
                  el('div', { class: 'tc-member-email-row' }, [
                    el('span', { class: 'tc-muted-sm tc-member-email-text', title: m.email, text: m.email }),
                    copyEmailBtn
                  ]),
                  signIn?.line
                ])
              ])
            ]),
            // New and pending on the left; Remove keeps its own spot at the bottom right.
            (isNew || m.status === 'PENDING' || actions.childNodes.length) ? el('div', { class: 'tc-member-foot' }, [
              admin && actions.childNodes.length ? actions : null,
              el('div', { class: 'tc-member-pills' }, [
                isNew ? el('span', { class: 'tc-tag tc-tag-blue', text: 'New' }) : null,
                m.status === 'PENDING' ? el('span', { class: 'tc-state-pill tone-yellow', text: 'Pending invite' }) : null
              ])
            ]) : null,
            signIn?.box,
            inviterBox
          ])
        );
      }
      if (admin && byPasskey() && !q) {
        if (state.team?.signIn) drawOutsiders(allMembers);
        else listWrap.appendChild(ui.notice({ tone: 'warning', title: 'Invite links aren’t available right now', text: 'Workplane can’t read its sign-in records. Open this panel again in a few minutes.' }));
      }
      if (pendingFocus) {
        const target = pendingFocus;
        pendingFocus = '';
        spotlightMember(listWrap, target);
      }
    }

    if (admin) {
      // INVITES_ENABLED=false: only people already in the IBM Cloud account can be added; no invite by email.
      const invitesOn = state.me?.invitesEnabled !== false;
      const addSection = el('div', { style: 'display:flex;flex-direction:column;gap:0.55rem;' });
      // Invite: two fields by default, Email (typeahead over account users, or "New user: <email>") and Group.
      // "Browse account users" opens a sub-view in the same box; Back (or Escape) returns with the typed values kept.
      const addBox = el('div', { class: 'tc-list-box', hidden: true });
      const form = el('form', { class: 'tc-invite-form', novalidate: true });
      const browse = el('div', { class: 'tc-invite-browse', hidden: true });
      const addError = el('div', { class: 'tc-add-error', role: 'alert' });
      const emailId = 'tc-invite-email';
      const emailHelpId = 'tc-invite-email-help';
      const emailIn = el('input', { type: 'email', id: emailId, class: 'tc-input', placeholder: 'Name or colleague@company.com', 'aria-describedby': emailHelpId, spellcheck: 'false' });
      const roleSel = el('select', { class: 'tc-select', id: 'tc-invite-group' }, [
        el('option', { value: 'user', text: 'Users (standard access)' }),
        el('option', { value: 'admin', text: 'Admins (full governance)' })
      ]);
      const emailHelp = el('p', { class: 'tc-muted-sm', id: emailHelpId, style: 'margin:0;', text: invitesOn ? 'Pick someone in your IBM Cloud account, or type a new person’s email to invite them.' : 'Pick someone who already has access to this IBM Cloud account.' });
      const submitBtn = el('button', { type: 'submit', class: 'tc-pill-cta tc-btn-sm', text: invitesOn ? 'Add or invite' : 'Add to team' });
      const invitesOffNote = invitesOn
        ? null
        : ui.notice({
            title: 'Invites are off in this deployment',
            text: 'You can add people who already have access to this IBM Cloud account. To bring in someone new, ask an account administrator to invite them to the account first.'
          });
      const closeInvite = () => {
        emailIn.value = '';
        addError.replaceChildren();
        showTeamTab('people', { focus: true });
      };
      const cancelAddBtn = el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-sm', text: 'Cancel', onClick: closeInvite });
      let accountUsers = null;
      const memberRole = (email) => (state.team?.members || []).find((m) => String(m.email || '').toLowerCase() === String(email || '').toLowerCase())?.role || '';
      const loadAccountUsers = () => accountUsers
        ? Promise.resolve(accountUsers)
        : api('/api/team/account-users').then((res) => { accountUsers = res.users || []; return accountUsers; }).catch(() => { accountUsers = []; return accountUsers; });
      const avatarOf = (u) => createAvatarElement({ name: u.name, email: u.email, initials: computeInitialsFrom(u.name, u.email), avatarUrl: u.avatarUrl || '', size: 'sm' });
      const combo = ui.combobox({
        input: emailIn,
        label: 'Account users',
        getOptions: (q) => {
          const hits = ui.matchPeople(accountUsers || [], q).map((u) => {
            const role = memberRole(u.email);
            return { id: u.email, value: u.email, label: u.name || u.email, sub: u.email, lead: avatarOf(u), disabled: Boolean(role), note: role ? `In team · ${role === 'admin' ? 'Admin' : 'User'}` : '' };
          });
          if (!hits.length && invitesOn && ui.isEmail(q) && !memberRole(q)) return [{ id: 'new', value: q.trim(), label: `New user: ${q.trim()}`, sub: 'Invites them to the IBM Cloud account and this group' }];
          return hits;
        }
      });

      function submitMember(submittedEmail, selectedRole, control = submitBtn) {
        const group = selectedRole === 'admin' ? 'Admin' : 'User';
        addError.replaceChildren();
        return optimisticTeamEdit({
          key: `invite:${submittedEmail.toLowerCase()}`,
          control,
          change: (members) => [
            ...members,
            {
              iamId: `pending-${submittedEmail}`,
              name: submittedEmail,
              email: submittedEmail,
              initials: computeInitialsFrom('', submittedEmail),
              role: selectedRole,
              status: 'PENDING',
              pending: true
            }
          ],
          request: () => api('/api/team/members', { method: 'POST', body: JSON.stringify({ email: submittedEmail, role: selectedRole }) }),
          saved: (resp) => (resp?.member?.invited ? `Invited ${submittedEmail} (${group} Access Group)` : `Added ${submittedEmail} to the ${group} Access Group`)
        }).then((r) => {
          if (r.busy) return;
          if (r.ok) {
            // Back to the plain team list: search cleared, scrolled to the top, the new row highlighted and tagged New.
            const who = r.data?.member?.name || submittedEmail;
            recentlyAdded.set(submittedEmail.toLowerCase(), Date.now());
            teamQuery = '';
            searchIn.value = '';
            emailIn.value = '';
            drawMembers();
            showTeamTab('people');
            addBox.hidden = false;
            $('tc-drawer-body')?.scrollTo?.({ top: 0 });
            showToast(`Added ${who} as ${selectedRole === 'admin' ? 'Admin' : 'User'}`);
            setTimeout(() => listWrap.querySelector('.is-new-flash')?.classList.remove('is-new-flash'), 3000);
            return;
          }
          // Stay in the invite view with the error inline, the form as it was, so the Admin can fix the address.
          emailIn.value = submittedEmail;
          roleSel.value = selectedRole;
          showForm();
          addError.replaceChildren(ui.notice({ tone: 'warning', title: 'Not added', text: r.error?.message || 'IBM Cloud didn’t accept that. Check the address and try again.' }));
          addBox.hidden = false;
        });
      }

      // Browse account users: search + the account's people as member-style rows, each addable as User or Admin.
      const browseSearch = el('input', { type: 'search', class: 'tc-input', placeholder: 'Search account users', 'aria-label': 'Search account users' });
      const browseList = el('div', { class: 'tc-agents-list', role: 'list', 'aria-label': 'Account users' });
      function drawBrowse() {
        const all = accountUsers || [];
        const q = browseSearch.value.trim();
        const shown = q ? ui.matchPeople(all, q, { limit: 200 }) : all.slice(0, 200);
        if (accountUsers === null) { browseList.replaceChildren(ui.skeletonList({ rows: 3 })); return; }
        if (!shown.length) { browseList.replaceChildren(ui.emptyState({ compact: true, text: q ? `No account users match “${q}”.` : 'No account users to show.' })); return; }
        browseList.replaceChildren(...shown.map((u) => {
          const role = memberRole(u.email);
          const addAs = (r) => el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs', text: `Add as ${r === 'admin' ? 'Admin' : 'User'}`, 'aria-label': `Add as ${r === 'admin' ? 'Admin' : 'User'}: ${u.name || u.email}`, onClick: (e) => submitMember(u.email, r, e.currentTarget) });
          return el('div', { class: 'tc-list-box tc-account-row', role: 'listitem' }, [
            avatarOf(u),
            el('div', { class: 'tc-account-who' }, [el('strong', { style: 'font-size:0.88rem;display:block;', text: u.name || u.email }), el('span', { class: 'tc-muted-sm', text: u.email })]),
            role
              ? el('span', { class: `tc-state-pill ${role === 'admin' ? 'tone-green' : 'tone-neutral'}`, text: `In team · ${role === 'admin' ? 'Admin' : 'User'}` })
              : el('span', { class: 'tc-btn-group' }, [addAs('user'), addAs('admin')])
          ]);
        }));
      }
      browseSearch.addEventListener('input', drawBrowse);
      function showForm() {
        browse.hidden = true;
        form.hidden = false;
        browseLink.focus();
      }
      function showBrowse() {
        form.hidden = true;
        browse.hidden = false;
        drawBrowse();
        loadAccountUsers().then(drawBrowse);
        browseSearch.focus();
      }
      browse.append(ui.backHeader({ title: 'Account users', onBack: showForm, scope: browse }), browseSearch, browseList);
      const browseLink = el('button', { type: 'button', class: 'tc-link-btn', text: 'Browse account users', onClick: showBrowse });

      form.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); closeInvite(); } });

      form.append(
        el('strong', { style: 'font-size:0.88rem;', text: invitesOn ? 'Add or invite a team member' : 'Add a team member' }),
        ...(invitesOffNote ? [invitesOffNote] : []),
        addError,
        el('div', { class: 'tc-field' }, [el('label', { class: 'tc-label', for: emailId, text: 'Email' }), combo.element, emailHelp]),
        el('div', { class: 'tc-field' }, [el('label', { class: 'tc-label', for: 'tc-invite-group', text: 'Group' }), roleSel]),
        ui.actionRow({ start: [submitBtn, cancelAddBtn] }),
        ...(byPasskey() ? [el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: 'Then create an invite link for them in People and send it to them: they use it once to create their passkey.' })] : []),
        browseLink
      );
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const typed = emailIn.value.trim();
        // A name typed without picking: use the one match if there is exactly one.
        const matches = ui.matchPeople(accountUsers || [], typed);
        const submittedEmail = ui.isEmail(typed) ? typed : matches.length === 1 ? matches[0].email : '';
        if (!submittedEmail) {
          emailIn.setAttribute('aria-invalid', 'true');
          addError.replaceChildren(ui.notice({ tone: 'warning', title: 'Check the email', text: matches.length > 1 ? `“${typed}” matches ${matches.length} people: pick one from the list.` : 'Enter a full email address, like name@company.com, or pick someone from the list.' }));
          emailIn.focus();
          return;
        }
        emailIn.removeAttribute('aria-invalid');
        if (memberRole(submittedEmail)) {
          addError.replaceChildren(ui.notice({ tone: 'info', title: 'Already in the team', text: `${submittedEmail} is already a ${memberRole(submittedEmail) === 'admin' ? 'Admin' : 'User'}. Change their role in the list.` }));
          return;
        }
        if (!invitesOn && accountUsers?.length && !accountUsers.some((u) => String(u.email).toLowerCase() === submittedEmail.toLowerCase())) {
          addError.replaceChildren(ui.notice({ tone: 'warning', title: 'Not in this IBM Cloud account', text: 'Invites are off here, so an account administrator needs to invite them to the account first.' }));
          return;
        }
        submitMember(submittedEmail, roleSel.value);
      });
      addBox.append(form, browse);

      addSection.append(addBox);
      addBox.hidden = false;
      invitePanel.append(addSection);
      if (tab === 'invite') loadAccountUsers();
      teamTabs.element.addEventListener('click', (e) => { if (e.target.closest?.('[data-key="invite"]')) loadAccountUsers(); });
    }

    // Agents live in Work with AI → Access; here, one line and the way there.
    const agentsBox = el('p', { class: 'tc-muted-sm tc-team-agents-line', style: 'margin:0;' });
    function drawAgents() {
      const n = Array.isArray(state.team?.connectedAgents) ? state.team.connectedAgents.length : 0;
      agentsBox.replaceChildren(`${n} ${n === 1 ? 'agent' : 'agents'} connected · `, el('button', { type: 'button', class: 'tc-link-btn', text: 'Manage in Work with AI → Access', onClick: () => openConnectAiDrawer('access') }));
    }

    const accessGuide = el('p', { class: 'tc-muted-sm', style: 'margin:0;' }, [accessGuideLink(), ': who does what during a deploy.']);
    peoplePanel.append(avatarEditorBox, listWrap, agentsBox, accessGuide);
    // Reference links: IAM Users (Admins) and this Workplane's own link to share.
    body.appendChild(
      ui.actionRow({
        className: 'tc-team-foot',
        start: [
          admin ? createExternalLink('https://cloud.ibm.com/iam/users', 'IAM users ↗', { className: 'tc-btn-subtle tc-btn-xs', title: 'Open IAM users in the IBM Cloud console' }) : null,
          workplaneLinkRow()
        ]
      })
    );
    searchIn.addEventListener('input', () => {
      teamQuery = searchIn.value;
      drawMembers();
    });
    drawMembers();
    drawAgents();
    showTeamTab(startTab);
    loadTeam().then(() => {
      const asked = formerToCheck;
      formerToCheck = '';
      if (state.activeDrawer !== 'team') return;
      drawAgents();
      drawMembers();
      drawAccess();
      if (asked) listWrap.querySelector(`[data-former-admin="${CSS.escape(asked)}"] button`)?.click();
    });
  });
}

/** Customize → Content & layout: who can edit team notes (fleet_policy can lock it). */
function renderNotesModeSection(redraw) {
  const sel = el('select', { class: 'tc-select', 'aria-label': 'Who can edit team notes', disabled: repoReadOnly() || policyLocked('notesMode') }, [
    el('option', { value: 'everyone', text: 'Everyone can edit' }),
    el('option', { value: 'admins', text: 'Admins edit, members read' })
  ]);
  sel.value = state.config?.notesMode === 'admins' ? 'admins' : 'everyone';
  sel.addEventListener('change', () => {
    saveConfigPatch({ notesMode: sel.value }, { key: 'notes-mode', redraw, saved: sel.value === 'admins' ? 'Only Admins can edit team notes now' : 'Everyone can edit team notes' }).then(() => renderNotes());
  });
  return el('div', {}, [
    el('div', { class: 'tc-layout-show' }, [sel, policyLockBadge('notesMode')]),
    el('p', { class: 'tc-muted-sm', text: 'With Admins only, members see team notes read only.' })
  ]);
}

/** The types hidden from members, counting choices made here that are still waiting to be saved. */
function hiddenActivityTypes(choices = activityTypeChoices) {
  const stored = state.config?.activityHiddenTypes || [];
  return ACTIVITY_TYPE_IDS.filter((id) => (choices.get(id) === undefined ? stored.includes(id) : !choices.get(id)));
}
/** Bring the ticks up to date in place: rebuilding the panel between quick clicks would lose one. */
function syncActivityTypes() {
  const hidden = hiddenActivityTypes();
  for (const id of ACTIVITY_TYPE_IDS) {
    const input = $(`tc-activity-type-${id}`);
    if (input) input.checked = !hidden.includes(id);
  }
}
const activityTypeChoices = createChoiceQueue((choices) => {
  const one = choices.size === 1 ? [...choices][0] : null;
  const label = one && ACTIVITY_TYPES.find((t) => t.id === one[0]).label;
  // No Retry: it would send this list again over choices made since. The ticks go back, so people tick again.
  return saveConfigPatch({ activityHiddenTypes: hiddenActivityTypes(choices) }, {
    key: 'activity-types',
    redraw: syncActivityTypes,
    saved: one ? `${one[1] ? 'Members see' : 'Hidden from members:'} ${label}` : 'Saved what members see',
    failToast: 'Couldn’t save what members see, so it’s back as it was. Try again in a minute.'
  });
});

/** Customize → Content & layout → Activity: who can open Activity (fleet_policy can lock it; read-only repo locks it). */
function renderActivitySettingsSection(redraw) {
  const everyone = state.config?.activityAdminsOnly !== true;
  const visibility = ui.switchField({
    label: 'Show Activity to everyone',
    help: 'Members see the team’s changes and agent actions, without other people’s key prefixes, sign-in events, Admin internals or Undo.',
    checked: everyone,
    disabled: policyLocked('activityAdminsOnly') || repoReadOnly(),
    badge: policyLockBadge('activityAdminsOnly'),
    onChange: (on) => saveConfigPatch({ activityAdminsOnly: !on }, { key: 'activity-visibility', redraw, saved: on ? 'Activity: everyone' : 'Activity: Admins only' })
  });
  if (!everyone) return el('div', { class: 'tc-activity-settings' }, [visibility]);
  // What members see: every type by default. Unticking only hides; Admin-only entries never show, whatever is ticked.
  const hidden = hiddenActivityTypes();
  const off = policyLocked('activityHiddenTypes') || repoReadOnly();
  const typeRow = (t) => {
    const helpId = `tc-activity-type-${t.id}-help`;
    const input = el('input', { type: 'checkbox', id: `tc-activity-type-${t.id}`, checked: !hidden.includes(t.id), disabled: off, 'aria-describedby': helpId });
    input.addEventListener('change', () => { activityTypeChoices.set(t.id, input.checked); });
    return el('label', { class: 'tc-activity-type' }, [input, el('span', {}, [el('span', { text: t.label }), el('span', { class: 'tc-muted-sm', id: helpId, text: t.help })])]);
  };
  return el('div', { class: 'tc-activity-settings' }, [
    visibility,
    el('fieldset', { class: 'tc-activity-types' }, [
      el('legend', {}, ['What members see ', policyLockBadge('activityHiddenTypes')]),
      ...ACTIVITY_TYPES.map(typeRow),
      el('p', { class: 'tc-muted-sm', text: 'Also applies to Catch me up, Ask and members’ own agents. A change that fits two types needs both, such as a project an agent started. Once you hide a type, changes Workplane can’t place are hidden too. People always see their own actions.' })
    ])
  ]);
}

/** Customize → Style: reorder the home page sections and hide any the team doesn't need. Saves at once. */
/** Turn demo mode on or off for everyone, then reload Home so the sample content appears or goes. */
function saveDemoMode(on, { redraw = null, control = null } = {}) {
  return saveConfigPatch({ sampleData: on }, {
    key: 'sample-data',
    redraw,
    control,
    saved: on ? 'Demo mode on: Home shows sample content for everyone' : 'Demo mode off: sample content removed'
  }).then((r) => {
    if (r?.ok !== false) loadWorkspace().catch(() => {});
    return r;
  });
}

/**
 * Customize → Content & layout: demo mode. Fills Home with sample projects, notes, a broadcast, status and activity
 * for demos; never touches real IBM Cloud resources or real settings, and turning it off removes every sample.
 */
function renderSampleDataSection(redraw) {
  const on = state.config?.sampleData === true;
  const localDemo = Boolean(state.me?.demoMode);
  const locked = policyLocked('sampleData');
  const toggle = el('input', { type: 'checkbox', role: 'switch', checked: localDemo || on, disabled: localDemo || repoReadOnly() || locked, 'aria-describedby': 'tc-demo-mode-help' });
  toggle.addEventListener('change', () => saveDemoMode(toggle.checked, { redraw, control: toggle }));
  return el('div', { class: 'tc-settings-section' }, [
    el('h3', { class: 'tc-settings-section-title', text: 'Demo mode' }),
    el('label', { class: 'tc-layout-show tc-demo-switch' }, [toggle, el('strong', { text: 'Demo mode' }), policyLockBadge('sampleData')]),
    el('div', { id: 'tc-demo-mode-help', class: 'tc-muted-sm tc-demo-help' }, localDemo
      ? [el('p', { text: 'Always on in this local preview.' })]
      : [
          el('p', { text: 'Fills Home with sample projects, team notes, a broadcast banner, status pulse alerts and Activity, so you can show Workplane to someone. Everyone sees it, and every sample is marked.' }),
          el('p', { text: 'It never touches real IBM Cloud resources or real settings: nothing is created, deployed or saved to the team repo. Your own notes and broadcasts always win over the samples. Turning it off removes all sample content at once.' })
        ])
  ]);
}

function renderHomeLayoutSection(redraw) {
  const { order, hidden } = homeLayout();
  const layoutLocked = policyLocked('homeLayout.order') || policyLocked('homeLayout.hidden');
  const readOnly = repoReadOnly() || layoutLocked;
  const list = el('ol', { class: 'tc-layout-list', 'aria-label': 'Home page sections, top to bottom' });
  const save = (nextOrder, nextHidden, msg) =>
    saveConfigPatch({ homeLayout: { order: nextOrder, hidden: nextHidden } }, { key: 'home-layout', redraw, saved: msg || savedWithRepoSync() });
  order.forEach((id, idx) => {
    const meta = HOME_SECTIONS.find((sct) => sct.id === id);
    const isHidden = hidden.includes(id);
    const move = (delta) => {
      const next = [...order];
      const [item] = next.splice(idx, 1);
      next.splice(idx + delta, 0, item);
      save(next, hidden).then(() => {
        document.querySelector(`.tc-layout-row[data-id="${id}"] [data-dir="${delta < 0 ? 'up' : 'down'}"]`)?.focus();
      });
    };
    const upBtn = el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs', 'data-dir': 'up', 'aria-label': `Move ${meta.label} up`, title: 'Move up', text: '↑', disabled: readOnly || idx === 0 });
    const downBtn = el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs', 'data-dir': 'down', 'aria-label': `Move ${meta.label} down`, title: 'Move down', text: '↓', disabled: readOnly || idx === order.length - 1 });
    upBtn.addEventListener('click', () => move(-1));
    downBtn.addEventListener('click', () => move(1));
    const toggle = el('input', { type: 'checkbox', checked: !isHidden, disabled: readOnly, 'aria-label': `Show ${meta.label}` });
    toggle.addEventListener('change', () => {
      const nextHidden = toggle.checked ? hidden.filter((h) => h !== id) : [...hidden, id];
      save(order, nextHidden, toggle.checked ? `${meta.label} shown` : `${meta.label} hidden from the home page`);
    });
    const li = el('li', { class: `tc-layout-row tc-reorder-row${isHidden ? ' is-hidden' : ''}`, 'data-id': id }, [
      el('label', { class: 'tc-layout-show' }, [toggle, el('span', { text: meta.label })]),
      el('span', { class: 'tc-layout-state', text: isHidden ? 'Hidden' : '' }),
      el('span', { class: 'tc-layout-move' }, [readOnly ? null : dragHandle(meta.label), upBtn, downBtn].filter(Boolean))
    ]);
    if (!readOnly) attachDragReorder(li, 'application/x-tc-layout', id, null, (ids) => save(ids, hidden, 'Layout saved for everyone'), { label: meta.label });
    list.appendChild(li);
  });
  const isDefault = order.join() === HOME_SECTION_IDS.join() && hidden.length === 0;
  const resetBtn = el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs', text: 'Restore default layout', disabled: readOnly || isDefault });
  resetBtn.addEventListener('click', () => save([...HOME_SECTION_IDS], [], 'Default layout restored'));
  return el('div', { class: 'tc-settings-section' }, [
    el('h3', { class: 'tc-settings-section-title', text: 'Page layout' }),
    el('p', { class: 'tc-muted-sm' }, ['The order of sections on everyone\'s home page. Untick a section to hide it for the whole team. Changes save at once. ', policyLockBadge('homeLayout.order', 'homeLayout.hidden')]),
    list,
    el('div', { class: 'tc-layout-foot' }, [resetBtn])
  ]);
}

/* 5. SettingsDrawer (Admin-only, 460px — NO light/dark toggle anywhere) */
function openSettingsDrawer(initialTab = 'look', { section = '' } = {}) {
  if (!isAdmin()) return;
  openDrawer('settings', 'Customize', 'Style, content and layout, broadcast banner, AI assistant, notifications, repo and webhook', 460, (body) => {
    // The old Webhook tab is now the Webhook section of the Repo tab; old deep links land there.
    if (initialTab === 'webhook') { initialTab = 'repo'; section = 'webhook'; }
    let tab = ['look', 'layout', 'broadcast', 'ai', 'projects', 'notifications', 'repo'].includes(initialTab) ? initialTab : 'look';
    let focusSection = section || '';
    const panel = el('div', { class: 'tc-settings-panel', 'data-dirty-section': 'Customize' });
    const tabs = ui.tabs({
      label: 'Customize sections',
      value: tab,
      panel,
      items: [
        { key: 'look', label: 'Style' },
        { key: 'layout', label: 'Content & layout' },
        { key: 'ai', label: 'AI' },
        { key: 'projects', label: 'Projects & deploys' },
        { key: 'notifications', label: 'Notifications' },
        { key: 'repo', label: 'Repo' },
        { key: 'broadcast', label: 'Broadcast' }
      ],
      // Switching tabs with unsaved edits asks first (Keep editing stays on the current tab).
      onChange: (key) => {
        if (!isDirty()) return selectTab(key);
        const current = tab;
        tabs.select(current, { silent: true });
        guardUnsaved(() => { tabs.select(key, { silent: true }); selectTab(key); });
      }
    });


    function settingsAccordion(title, subtitle, children, { open = false, id = '' } = {}) {
      // Every section starts collapsed when a tab opens; a redraw after a save keeps the ones the Admin opened.
      // A deep link (openSettingsDrawer(tab, { section })) opens just the section it names.
      if (open && focusSection) openSections.add(title);
      return ui.collapsibleSection({
        title,
        subtitle,
        children,
        id,
        open: openSections.has(title),
        onToggle: (isOpen) => (isOpen ? openSections.add(title) : openSections.delete(title))
      });
    }

    // Every Customize section is a settingsAccordion (ui.collapsibleSection). Picking a tab with no unsaved edits
    // opens it with every section collapsed; a redraw after a save keeps the sections the Admin had open.
    const openSections = new Set();
    let unsaved = false;
    panel.addEventListener('input', () => { unsaved = true; });
    panel.addEventListener('change', () => { unsaved = true; });
    function selectTab(key) {
      if (!unsaved) openSections.clear();
      unsaved = false;
      tab = key;
      renderPanel();
    }

    function createColorTokenControl(initialValue) {
      const hexValid = (v) => /^#[0-9a-fA-F]{6}$/.test(String(v || '').trim());
      const normHex = hexValid(initialValue) ? initialValue.trim().toLowerCase() : '#0f62fe';
      const swatch = el('input', { type: 'color', class: 'tc-color-swatch', value: normHex, 'aria-label': 'Pick color swatch' });
      const textIn = el('input', { type: 'text', class: 'tc-input', value: initialValue || '', maxlength: 32 });
      swatch.addEventListener('input', () => {
        textIn.value = swatch.value.toUpperCase();
        textIn.dispatchEvent(new Event('input'));
      });
      textIn.addEventListener('input', () => {
        if (hexValid(textIn.value)) {
          swatch.value = textIn.value.trim();
        }
      });
      return {
        node: el('div', { class: 'tc-token-input-wrap' }, [swatch, textIn]),
        getValue: () => textIn.value,
        setValue: (val) => {
          textIn.value = val;
          if (hexValid(val)) swatch.value = val.trim();
        }
      };
    }

    /** One color choice: IBM palette swatches plus Custom (hex). Writes light and dark tokens with readable text. */
    function createSwatchPicker(labelText, role, currentLight, themeSet = null) {
      const defaults = themeSet || state.me?.defaultTokens || { light: {}, dark: {} };
      const tokenFor = { header: ['--tc-header-bg', '--tc-header-ink'], button: ['--tc-cta-bg', '--tc-cta-ink'], accent: [ACCENT_TOKEN, null] }[role];
      const norm = (v) => String(v || '').trim().toLowerCase();
      const def = { id: 'default', name: themeSet ? 'Theme color' : 'Default', light: defaults.light[tokenFor[0]], dark: defaults.dark[tokenFor[0]] };
      const options = [def, ...COLOR_PALETTE.filter((o) => norm(o.light) !== norm(def.light))];
      let chosen = options.find((o) => norm(o.light) === norm(currentLight))?.id || (currentLight ? 'custom' : 'default');
      let customHex = chosen === 'custom' ? String(currentLight).trim() : '';
      const listeners = [];
      const row = el('div', { class: 'tc-swatch-row', role: 'radiogroup', 'aria-label': labelText });
      const hexIn = el('input', { type: 'text', class: 'tc-input tc-swatch-hex', value: customHex, maxlength: 7, placeholder: '#0F62FE', 'aria-label': `${labelText}: custom hex color` });
      const hexWrap = el('div', { class: 'tc-field', hidden: chosen !== 'custom' }, [hexIn]);
      const valid = (v) => /^#[0-9a-fA-F]{6}$/.test(String(v || '').trim());
      const buttons = [...options, { id: 'custom', name: 'Custom' }].map((o) => {
        const b = el('button', {
          type: 'button',
          class: `tc-swatch${o.id === 'custom' ? ' is-custom' : ''}`,
          role: 'radio',
          title: o.name,
          'aria-label': o.name,
          onClick: () => {
            chosen = o.id;
            paint();
            if (o.id === 'custom') hexIn.focus();
            listeners.forEach((fn) => fn());
          }
        });
        if (o.light) b.style.setProperty('--swatch', o.light);
        b.dataset.id = o.id;
        if (o.id === 'custom') b.textContent = '#';
        return b;
      });
      row.append(...buttons);
      function paint() {
        for (const b of buttons) {
          const on = b.dataset.id === chosen;
          b.classList.toggle('is-active', on);
          b.setAttribute('aria-checked', String(on));
        }
        hexWrap.hidden = chosen !== 'custom';
      }
      hexIn.addEventListener('input', () => listeners.forEach((fn) => fn()));
      paint();
      const pick = () => (chosen === 'custom' ? null : options.find((o) => o.id === chosen));
      return {
        node: el('div', { class: 'tc-field' }, [el('label', { class: 'tc-label', text: labelText }), row, hexWrap]),
        onChange: (fn) => listeners.push(fn),
        getLight: () => (pick()?.light || (valid(hexIn.value) ? hexIn.value.trim() : currentLight || '')),
        setValue(hex) {
          const match = options.find((o) => norm(o.light) === norm(hex));
          if (match) {
            chosen = match.id;
            hexIn.value = '';
          } else if (valid(hex)) {
            chosen = 'custom';
            hexIn.value = String(hex).trim().toUpperCase();
          } else {
            chosen = 'default';
            hexIn.value = '';
          }
          paint();
        },
        writeTokens(tokens) {
          const [bgKey, inkKey] = tokenFor;
          const o = pick();
          let light;
          let dark;
          if (o) {
            light = o.light;
            dark = role === 'header' && o.id !== 'default' ? o.light : o.dark;
          } else {
            if (!valid(hexIn.value)) return;
            light = hexIn.value.trim().toUpperCase();
            dark = light;
          }
          if (o?.id === 'default') {
            tokens.light[bgKey] = defaults.light[bgKey];
            tokens.dark[bgKey] = defaults.dark[bgKey];
            if (inkKey) {
              tokens.light[inkKey] = defaults.light[inkKey];
              tokens.dark[inkKey] = defaults.dark[inkKey];
            }
            return;
          }
          tokens.light[bgKey] = light;
          tokens.dark[bgKey] = dark;
          if (inkKey) {
            tokens.light[inkKey] = readableInk(light);
            tokens.dark[inkKey] = readableInk(dark);
          }
        }
      };
    }

    function createLogoPicker({ presetsMap, initialKey, initialCustomUrl, fallbackKey, labelText, onChange = null }) {
      let currentKey = initialKey || fallbackKey;
      let currentCustomUrl = initialCustomUrl || '';

      const previewBox = el('div', { class: 'tc-logo-current', title: 'Current active logo' });
      const presetRow = el('div', { class: 'tc-icon-preset-row' });
      const fileIn = el('input', { type: 'file', hidden: true, accept: 'image/png,image/jpeg,image/webp,image/svg+xml' });
      const urlIn = el('input', { type: 'url', class: 'tc-input', placeholder: 'https://... image URL (optional)', value: currentCustomUrl });

      const replaceBtn = el('button', {
        type: 'button',
        class: 'tc-btn-subtle tc-btn-xs',
        text: currentCustomUrl ? 'Replace custom' : 'Upload image',
        onClick: () => fileIn.click()
      });

      const clearBtn = el('button', {
        type: 'button',
        class: 'tc-btn-subtle tc-btn-xs',
        text: 'Clear',
        hidden: !currentCustomUrl,
        onClick: () => {
          currentCustomUrl = '';
          urlIn.value = '';
          currentKey = fallbackKey;
          syncUI();
        }
      });

      const urlWrap = el('div', { class: 'tc-field', hidden: currentKey !== 'custom' && !currentCustomUrl }, [urlIn]);

      function syncUI() {
        previewBox.textContent = '';
        if (currentKey === 'custom' && currentCustomUrl) {
          previewBox.appendChild(el('img', { src: currentCustomUrl, alt: `${labelText} preview` }));
        } else {
          previewBox.innerHTML = presetsMap[currentKey] || presetsMap[fallbackKey];
        }
        presetRow.querySelectorAll('.tc-icon-preset-btn').forEach((btn) => {
          btn.classList.toggle('is-active', btn.dataset.preset === currentKey);
        });
        const isCustom = currentKey === 'custom' && Boolean(currentCustomUrl);
        replaceBtn.textContent = isCustom ? 'Replace image' : 'Upload image';
        clearBtn.hidden = !currentCustomUrl && currentKey !== 'custom';
        urlWrap.hidden = currentKey !== 'custom' && !currentCustomUrl;
        if (onChange) onChange();
      }

      for (const [k, svgMarkup] of Object.entries(presetsMap)) {
        const b = el('button', {
          type: 'button',
          class: 'tc-icon-preset-btn',
          'data-preset': k,
          title: k.replace(/^c-/, '').replace(/-/g, ' '),
          'aria-label': `Use ${k.replace(/^c-/, '').replace(/-/g, ' ')} Carbon icon`,
          onClick: () => {
            currentKey = k;
            syncUI();
          }
        });
        b.innerHTML = svgMarkup;
        presetRow.appendChild(b);
      }

      fileIn.addEventListener('change', () => {
        const f = fileIn.files?.[0];
        if (!f) return;
        const reader = new FileReader();
        reader.onload = () => {
          currentCustomUrl = String(reader.result || '');
          urlIn.value = currentCustomUrl.startsWith('https://') ? currentCustomUrl : '';
          currentKey = 'custom';
          syncUI();
        };
        reader.readAsDataURL(f);
      });

      urlIn.addEventListener('input', () => {
        const v = urlIn.value.trim();
        currentCustomUrl = v;
        if (v) currentKey = 'custom';
        syncUI();
      });

      syncUI();
      return {
        node: el('div', { class: 'tc-field' }, [
          el('label', { class: 'tc-label', text: labelText }),
          el('div', { class: 'tc-logo-picker' }, [
            previewBox,
            presetRow,
            el('div', { style: 'display:flex;gap:0.35rem;' }, [replaceBtn, clearBtn]),
            fileIn
          ]),
          urlWrap
        ]),
        getKey: () => currentKey,
        getCustomUrl: () => currentCustomUrl
      };
    }

    function renderLookTab() {
      const cfg = state.config;
      const ui = cfg.loginUi || {};
      let previewReady = false;
      const titleIn = el('input', { type: 'text', class: 'tc-input', value: cfg.title || 'Workplane', maxlength: 60 });
      const brandPicker = createLogoPicker({
        presetsMap: BRAND_ICONS,
        initialKey: cfg.brandIcon || 'team',
        initialCustomUrl: cfg.customBrandIconUrl || '',
        fallbackKey: 'team',
        labelText: 'Logo (console header and sign-in page)',
        onChange: () => {
          if (previewReady) updatePreview();
        }
      });

      const identityAcc = settingsAccordion('Name and logo', 'Console title, top-left mark & favicon', [
        el('div', { class: 'tc-field' }, [
          el('label', { class: 'tc-label', text: 'Console title (header and browser tab)' }),
          titleIn
        ]),
        brandPicker.node
      ], { open: !focusSection || focusSection === 'identity' });

      // Themes (Customize → Style): a preset fills every color in light and dark; swatches tweak on top of it.
      const colorsLocked = policyLocked('theme') || policyLocked('tokens');
      let draftTheme = THEMES[cfg.theme] ? cfg.theme : DEFAULT_THEME;
      let draftTokens = structuredClone(cfg.tokens);
      let draftFonts = normalizeFonts(cfg.fonts);
      let draftIconPack = normalizeIconPack(cfg.iconPack);
      const touched = new Set();
      const themeSet = () => ({ ...themeTokens(draftTheme), shared: { ...(cfg.tokens.shared || {}), ...themeShared(draftTheme) } });
      const colorRows = {};
      const swatchBox = el('div', { class: 'tc-swatch-box' });
      function buildSwatches() {
        const set = themeSet();
        colorRows.header = createSwatchPicker('Header', 'header', draftTokens.light['--tc-header-bg'], set);
        colorRows.button = createSwatchPicker('Buttons', 'button', draftTokens.light['--tc-cta-bg'], set);
        colorRows.accent = createSwatchPicker('Accent (links and the sign-in header)', 'accent', draftTokens.light[ACCENT_TOKEN], set);
        for (const [role, row] of Object.entries(colorRows)) row.onChange(() => { touched.add(role); previewLive(); });
        swatchBox.replaceChildren(...Object.values(colorRows).map((r) => r.node));
        if (colorsLocked) swatchBox.querySelectorAll('button, input').forEach((n) => { n.disabled = true; });
      }
      /** The colors as they'd be saved: the draft plus only the swatches the Admin changed. */
      function currentTokens() {
        const t = structuredClone(draftTokens);
        for (const role of touched) colorRows[role].writeTokens(t);
        return t;
      }

      const themeButtons = [];
      const themeGrid = el('div', { class: 'tc-theme-grid', role: 'group', 'aria-label': 'Themes' });
      for (const id of THEME_IDS) {
        const t = THEMES[id];
        const card = el(
          'button',
          {
            type: 'button',
            class: 'tc-theme-card',
            disabled: colorsLocked,
            onClick: () => {
              draftTheme = id;
              draftTokens = themeSet();
              touched.clear();
              buildSwatches();
              previewLive();
            }
          },
          [
            el('div', { class: 'tc-theme-preview', 'aria-hidden': 'true' }, [
              el('div', { class: 'tc-theme-preview-head', style: `background:${t.light['--tc-header-bg']}` }),
              el('div', { class: 'tc-theme-preview-body', style: `background:${t.light['--tc-canvas']}` }, [
                el('span', { class: 'tc-theme-preview-card', style: `background:${t.light['--tc-surface']}` }),
                el('span', { class: 'tc-theme-preview-accent', style: `background:${t.light[ACCENT_TOKEN]}` })
              ])
            ]),
            el('span', { class: 'tc-theme-name', text: t.name })
          ]
        );
        themeButtons.push({ id, btn: card });
        themeGrid.appendChild(card);
      }
      const contrastNote = el('p', { class: 'tc-muted-sm', role: 'status', style: 'margin:0;' });

      /** Live preview of colors and fonts, a contrast check of the tweaks, and the theme selection. */
      function previewLive() {
        const tokens = currentTokens();
        applyDesignTokens({ ...cfg, tokens, fonts: draftFonts, iconPack: draftIconPack });
        for (const { id, btn } of themeButtons) {
          btn.classList.toggle('is-active', id === draftTheme);
          btn.setAttribute('aria-pressed', String(id === draftTheme));
        }
        const low = [];
        for (const m of ['light', 'dark']) {
          for (const [fg, bg] of TEXT_PAIRS) if (hexContrast(tokens[m]?.[fg], tokens[m]?.[bg]) < 4.5) low.push(`${fg.replace('--tc-', '')} on ${bg.replace('--tc-', '')} (${m})`);
        }
        contrastNote.textContent = low.length ? `Low contrast: ${low.slice(0, 3).join(', ')}${low.length > 3 ? ` and ${low.length - 3} more` : ''}. Text needs 4.5:1 to pass WCAG AA.` : '';
        contrastNote.hidden = !low.length;
        if (previewReady) updatePreview();
      }
      const resetThemeBtn = el('button', {
        type: 'button',
        class: 'tc-btn-subtle tc-btn-xs',
        text: 'Reset to theme',
        disabled: colorsLocked,
        onClick: () => {
          draftTokens = themeSet();
          touched.clear();
          buildSwatches();
          previewLive();
        }
      });

      const colorAcc = settingsAccordion('Theme', 'Pick a theme, then fine-tune header, buttons and accent colors', [
        el('div', { class: 'tc-field' }, [el('label', { class: 'tc-label' }, ['Theme ', policyLockBadge('theme', 'tokens')]), themeGrid]),
        swatchBox,
        contrastNote,
        el('div', {}, [resetThemeBtn]),
        el('span', { class: 'tc-muted-sm', text: 'Each theme has a light and a dark set that follows the device. Colors preview immediately; click Save below to apply for your team.' })
      ], { open: focusSection === 'colors' });

      // Fonts: three roles from the self-hosted set; only the chosen families are loaded.
      const fontSelects = {};
      const fontLabels = { text: 'Text', headings: 'Headings', code: 'Code' };
      for (const role of FONT_ROLES) {
        const locked = policyLocked(`fonts.${role}`);
        const sel = el('select', { class: 'tc-input', id: `tc-font-${role}`, disabled: locked }, fontsForRole(role).map((id) => el('option', { value: id, text: FONTS[id].name })));
        sel.value = draftFonts[role];
        sel.addEventListener('change', () => {
          draftFonts = normalizeFonts({ ...draftFonts, [role]: sel.value });
          previewLive();
        });
        fontSelects[role] = el('div', { class: 'tc-field' }, [el('label', { class: 'tc-label', for: `tc-font-${role}` }, [`${fontLabels[role]} `, policyLockBadge(`fonts.${role}`)]), sel]);
        fontSelects[role].select = sel;
      }
      const fontPreview = uiBand([
        el('h3', { class: 'tc-font-preview-heading', text: 'Team status at a glance' }),
        el('p', { class: 'tc-font-preview-text', text: 'Projects, apps and notes in one place. Small labels read like this: 3 configs, updated 5m ago.' }),
        el('code', { class: 'tc-font-preview-code', text: 'ibmcloud project list --output json' })
      ], { className: 'tc-font-preview', label: 'Font preview' });
      const resetFontsBtn = el('button', {
        type: 'button',
        class: 'tc-btn-subtle tc-btn-xs',
        text: 'Reset to IBM Plex',
        onClick: () => {
          draftFonts = normalizeFonts(Object.fromEntries(FONT_ROLES.map((r) => [r, policyLocked(`fonts.${r}`) ? draftFonts[r] : DEFAULT_FONTS[r]])));
          for (const r of FONT_ROLES) fontSelects[r].select.value = draftFonts[r];
          previewLive();
        }
      });
      const fontAcc = settingsAccordion('Fonts', 'Text, headings and code, served from Workplane itself', [
        fontSelects.text,
        fontSelects.headings,
        fontSelects.code,
        fontPreview,
        el('div', {}, [resetFontsBtn]),
        el('span', { class: 'tc-muted-sm', text: `Fonts preview immediately, already sized for easy reading: Workplane evens out each font’s size and weight. The ${byPasskey() ? '' : 'App ID '}sign-in page uses its own font; it takes your logo and accent color.` })
      ], { open: focusSection === 'fonts' });
      buildSwatches();

      // AI Assistant identity (name & icon) lives in Style alongside console branding.
      const assistantNameIn = el('input', { type: 'text', class: 'tc-input', value: cfg.assistantName || 'Workplane', maxlength: 60, placeholder: 'Workplane' });
      // The line under Ask's title on Home: plain text, up to 80 characters.
      const assistantSubIn = el('input', { type: 'text', class: 'tc-input', id: 'tc-ask-subtitle', value: cfg.assistantSubtitle || DEFAULT_ASK_SUBTITLE, maxlength: 80, placeholder: DEFAULT_ASK_SUBTITLE });
      const assistantPicker = createLogoPicker({
        presetsMap: ASSISTANT_ICONS,
        initialKey: cfg.assistantIcon || 'spark',
        initialCustomUrl: cfg.customAssistantIconUrl || '',
        fallbackKey: 'spark',
        labelText: 'AI Assistant Icon'
      });
      // Icons: one pack for the team's generic icons; switching re-skins the page at once (Save applies it for everyone).
      const iconPackPicker = createIconPackPicker({
        value: draftIconPack,
        locked: policyLocked('iconPack'),
        legend: ['Icon pack ', policyLockBadge('iconPack')],
        onChange: (id) => { draftIconPack = id; previewLive(); }
      });
      const iconAcc = settingsAccordion('Icons', 'One icon pack for custom apps, actions and navigation', [
        iconPackPicker,
        el('span', { class: 'tc-muted-sm', text: 'Icons preview immediately; click Save below to apply for your team. IBM Cloud product tiles and logos keep their Carbon icons, and Carbon draws any icon a pack has no match for.' })
      ], { open: focusSection === 'icons' });

      const assistantAcc = settingsAccordion('AI assistant', 'Assistant display name and icon shown in Ask & Chat', [
        el('div', { class: 'tc-field' }, [
          el('label', { class: 'tc-label', text: 'Assistant Name' }),
          assistantNameIn
        ]),
        el('div', { class: 'tc-field' }, [
          el('label', { class: 'tc-label', for: 'tc-ask-subtitle', text: 'Ask subtitle' }),
          withRestoreDefault(assistantSubIn, DEFAULT_ASK_SUBTITLE, 'Ask subtitle')
        ]),
        assistantPicker.node
      ], { open: focusSection === 'assistant', id: 'tc-settings-acc-assistant' });

      // The sign-in page uses the logo and accent above; only its wording is set here.
      const tabTitleIn = el('input', { type: 'text', class: 'tc-input', value: ui.tabTitle || cfg.title || 'Workplane', maxlength: 80 });
      const footnoteIn = el('textarea', { class: 'tc-textarea', rows: 2, maxlength: 240 });
      footnoteIn.value = ui.footnote || '';
      const previewHead = el('div', { class: 'tc-login-preview-head' });
      const previewFootnote = el('p', { class: 'tc-muted-sm', style: 'margin:0.25rem 0 0;' });
      const previewBox = el('div', { class: 'tc-login-preview' }, [
        previewHead,
        el('div', { class: 'tc-login-preview-body', 'aria-hidden': 'true' }, [
          // App ID asks for an email and a password; with passkeys there is only the button.
          ...(byPasskey() ? [] : ['tc-skel-label', 'tc-skel-field', 'tc-skel-label', 'tc-skel-field'].map((c) => el('span', { class: `tc-skel ${c}` }))),
          el('span', { class: 'tc-skel tc-skel-button' }),
          previewFootnote
        ])
      ]);
      function updatePreview() {
        const raw = colorRows.accent.getLight();
        previewHead.style.background = /^#[0-9a-fA-F]{6}$/.test(raw) ? raw : '#0f62fe';
        previewHead.textContent = '';
        const logo = el('span', { class: 'tc-login-preview-logo' });
        if (brandPicker.getKey() === 'custom' && brandPicker.getCustomUrl()) logo.appendChild(el('img', { src: brandPicker.getCustomUrl(), alt: 'Logo preview' }));
        else if (brandPicker.getKey() === 'custom') Object.assign(logo, { className: 'tc-login-preview-logo is-placeholder', textContent: 'Your logo' });
        else logo.innerHTML = BRAND_ICONS[brandPicker.getKey()] || BRAND_ICONS.team;
        previewHead.append(logo, el('span', { text: tabTitleIn.value.trim() || 'Workplane' }));
        previewFootnote.textContent = footnoteIn.value.trim() || (byPasskey() ? '' : 'Sign in with your team credentials.');
      }
      tabTitleIn.addEventListener('input', updatePreview);
      footnoteIn.addEventListener('input', updatePreview);

      const loginAcc = settingsAccordion('Sign-in page', byPasskey() ? 'Title and footnote for the page where people use their passkey' : 'Title and footnote for your IBM Cloud App ID screen', [
        el('span', { class: 'tc-muted-sm', text: 'Uses the logo and accent color above.' }),
        previewBox,
        el('div', { class: 'tc-field' }, [el('label', { class: 'tc-label', text: 'Sign-in page title' }), tabTitleIn]),
        el('div', { class: 'tc-field' }, [el('label', { class: 'tc-label', text: 'Footnote' }), footnoteIn])
      ], { open: focusSection === 'login' });

      async function saveLook(patch, ev, saved) {
        const control = ev.currentTarget;
        const loginLogoDataUrl = await logoToPng(patch.brandIcon, patch.customBrandIconUrl);
        const extra = { loginUi: { tabTitle: tabTitleIn.value.trim(), footnote: footnoteIn.value.trim() } };
        if (loginLogoDataUrl) extra.loginLogoDataUrl = loginLogoDataUrl;
        return saveConfigPatch(patch, { control, saved, extra, redraw: renderPanel });
      }

      const saveBtn = el('button', {
        type: 'button',
        class: 'tc-pill-cta tc-btn-sm',
        text: 'Save',
        onClick: (ev) => {
          saveLook(withoutLocked({
            title: titleIn.value,
            brandIcon: brandPicker.getKey(),
            customBrandIconUrl: brandPicker.getCustomUrl(),
            assistantName: assistantNameIn.value,
            assistantSubtitle: assistantSubIn.value,
            assistantIcon: assistantPicker.getKey(),
            customAssistantIconUrl: assistantPicker.getCustomUrl(),
            theme: draftTheme,
            tokens: currentTokens(),
            fonts: draftFonts,
            iconPack: draftIconPack
          }), ev, 'Saved');
        }
      });

      const resetBtn = el('button', {
        type: 'button',
        class: 'tc-btn-subtle tc-btn-sm',
        text: 'Reset defaults',
        onClick: (ev) =>
          saveLook(withoutLocked({
            title: 'Workplane',
            brandIcon: 'team',
            customBrandIconUrl: '',
            assistantName: 'Workplane',
            assistantSubtitle: DEFAULT_ASK_SUBTITLE,
            assistantIcon: 'spark',
            customAssistantIconUrl: '',
            theme: DEFAULT_THEME,
            tokens: { light: state.me.defaultTokens.light, dark: state.me.defaultTokens.dark, shared: state.me.defaultTokens.shared },
            fonts: { ...DEFAULT_FONTS },
            iconPack: DEFAULT_ICON_PACK
          }), ev, 'Defaults restored')
      });

      saveBtn.disabled = repoReadOnly();
      resetBtn.disabled = repoReadOnly();
      lockControls(titleIn, 'title');
      lockControls(brandPicker.node, 'brandIcon', 'customBrandIconUrl');
      lockControls(assistantNameIn, 'assistantName');
      lockControls(assistantSubIn, 'assistantSubtitle');
      lockControls(assistantPicker.node, 'assistantIcon', 'customAssistantIconUrl');
      previewReady = true;
      updatePreview();
      // Save (primary) and Cancel on the left, Reset right-aligned (the shared actionRow; `ui` is shadowed here by
      // the sign-in page settings). Reset stacks under on narrow panels.
      const cancelBtn = el('button', {
        type: 'button',
        class: 'tc-btn-subtle tc-btn-sm',
        text: 'Cancel',
        title: 'Discard unsaved changes',
        onClick: () => {
          clearDirty();
          renderPanel();
        }
      });
      const stickyFooter = el('div', { class: 'tc-drawer-sticky-footer' }, [actionRow({ className: 'tc-customize-actions', start: [saveBtn, cancelBtn], end: [resetBtn] })]);
      panel.append(...repoSectionHead('config'), identityAcc, colorAcc, fontAcc, iconAcc, assistantAcc, loginAcc, stickyFooter);
      focusSection = '';
    }

    /** Workspace: the AI assistant switch and allowance, then MCP server controls. */
    /** Customize → Projects & deploys: where team catalog templates deploy, and the self-destruct timer limits. */
    function renderProjectsTab() {
      const cfg = state.config;
      // Self-destruct timer policy (fleet_policy can lock each value).
      const pol = { defaultTtlHours: 72, maxTtlHours: 168, allowNever: true, maxActivePerUser: 3, ...(cfg.ephemeral || {}) };
      const numIn = (field, value, min, max) => el('input', { type: 'number', class: 'tc-input', min: String(min), max: String(max), step: '1', value: String(value), disabled: policyLocked(`ephemeral.${field}`) || repoReadOnly() });
      const defIn = numIn('defaultTtlHours', pol.defaultTtlHours, 1, 2160);
      const maxIn = numIn('maxTtlHours', pol.maxTtlHours, 1, 2160);
      const perIn = numIn('maxActivePerUser', pol.maxActivePerUser, 0, 100);
      const neverChk = el('input', { type: 'checkbox', checked: Boolean(pol.allowNever), disabled: policyLocked('ephemeral.allowNever') || repoReadOnly() });
      const field = (label, input, key) => el('div', {}, [el('label', { class: 'tc-label' }, [el('span', { text: label }), policyLockBadge(`ephemeral.${key}`)]), input]);
      const sdSection = settingsAccordion('Self-destruct timer', 'Default, longest and per-person limits for project timers', [
        el('p', {
          class: 'tc-muted-sm',
          style: 'margin:0;',
          text: state.catalog?.selfDestruct
            ? 'Templates you allow in the team catalog offer a timer when someone starts a project. When it runs out, Workplane undeploys the project’s configurations. These limits win over what people pick.'
            : 'Teardown is off for this deployment (ephemeral_teardown_mode), so no template offers a timer. The limits below apply once the Platform Team turns it on.'
        }),
        state.catalog?.selfDestruct && !(state.projects || []).some((p) => p.selfDestruct) ? emptyView('sandboxes') : null,
        field('Default timer (hours)', defIn, 'defaultTtlHours'),
        field('Longest timer allowed (hours)', maxIn, 'maxTtlHours'),
        field('Projects on a timer per person (0 = no limit)', perIn, 'maxActivePerUser'),
        el('label', { class: 'tc-layout-show' }, [neverChk, el('span', { text: 'Allow “Never” (no timer)' }), policyLockBadge('ephemeral.allowNever')]),
        el('div', { class: 'tc-btn-group' }, [
          el('button', {
            type: 'button',
            class: 'tc-pill-cta tc-btn-sm',
            text: 'Save timer limits',
            disabled: repoReadOnly(),
            onClick: (ev) =>
              saveConfigPatch(
                { ephemeral: { defaultTtlHours: Number(defIn.value), maxTtlHours: Number(maxIn.value), allowNever: neverChk.checked, maxActivePerUser: Number(perIn.value) } },
                { control: ev.currentTarget, saved: 'Self-destruct timer limits saved' }
              )
          })
        ])
      ]);
      // Where team catalog deploys go: Workplane's own group, or a short list from the groups its deploy profile can reach.
      const rgInfo = state.me?.deployResourceGroups || { allowed: [], available: [] };
      const rgLocked = policyLocked('deploy.allowedResourceGroups') || repoReadOnly();
      const rgPicked = new Set((cfg.deploy?.allowedResourceGroups?.length ? cfg.deploy.allowedResourceGroups : rgInfo.allowed).map((n) => n.toLowerCase()));
      const rgChks = rgInfo.available.map((name, i) => ({ name, input: el('input', { type: 'checkbox', checked: rgPicked.has(name.toLowerCase()) || undefined, disabled: rgLocked, 'aria-label': `Allow deploys to ${name}` }), own: i === 0 }));
      const rgNote = el('p', { class: 'tc-field-note', role: 'status', hidden: true });
      const rgSection = settingsAccordion('Deploys: resource groups', 'Where team catalog templates deploy', [
        el('p', {
          class: 'tc-muted-sm',
          style: 'margin:0;',
          text: 'Workplane fills and locks every template’s resource group input with one of these groups (the first ticked one by default) and refuses any other. Templates with no team resource group input are Admins only: Workplane creates them as drafts without its deploy profile, and an Admin deploys them in IBM Cloud Projects with their own access. To offer another group, the Platform Team adds it to deploy_allowed_resource_groups in the Workplane deployment, which also gives deploys access to it.'
        }),
        // Honest about the deploy profile's reach: group-scoped, so account-level changes need more.
        ui.notice({ tone: 'warning', title: 'What Workplane’s deploy profile can do', text: 'It creates and manages resources, and service-to-service authorizations between them, only in these groups. Templates that create resource groups, account-level IAM policies or access groups, or context-based restriction rules will likely fail unless the Platform Team widens the Deploys access group. Even “Deploys to your group” templates can need account-level rights.' }),
        rgChks.length > 1
          ? el('div', { class: 'tc-rg-choices', role: 'group', 'aria-label': 'Allowed resource groups' }, rgChks.map((c) => el('label', { class: 'tc-layout-show' }, [c.input, el('span', { text: c.own ? `${c.name} (Workplane’s group)` : c.name }), policyLockBadge('deploy.allowedResourceGroups')])))
          : rgChks.length === 1
            // One group to choose from: a read-only line, not a lone checkbox.
            ? el('p', { class: 'tc-rg-readonly', style: 'margin:0;' }, ['Deploys go to ', el('strong', { text: rgChks[0].name }), ' (Workplane’s group). ', el('span', { class: 'tc-muted-sm', text: 'Ask the Platform Team to add groups with deploy_allowed_resource_groups.' })])
            : ui.notice({ tone: 'warning', title: 'No resource group known', text: 'Workplane doesn’t know its resource group’s name (RESOURCE_GROUP_NAME isn’t set), so members can’t start or deploy templates and Admins see a warning. Update the deployment to the latest release.' }),
        rgNote,
        rgChks.length > 1
          ? el('div', { class: 'tc-btn-group' }, [
              el('button', {
                type: 'button',
                class: 'tc-pill-cta tc-btn-sm',
                text: 'Save resource groups',
                disabled: rgLocked,
                onClick: (ev) => {
                  const picked = rgChks.filter((c) => c.input.checked).map((c) => c.name);
                  rgNote.hidden = picked.length > 0;
                  rgNote.textContent = picked.length ? '' : 'Tick at least one group.';
                  if (!picked.length) return;
                  // Workplane's own group alone is the default: saved as an empty list.
                  const list = picked.length === 1 && picked[0] === rgInfo.available[0] ? [] : picked;
                  if (state.me?.deployResourceGroups) state.me.deployResourceGroups.allowed = picked;
                  return saveConfigPatch({ deploy: { allowedResourceGroups: list } }, { control: ev.currentTarget, saved: 'Allowed resource groups saved' });
                }
              })
            ])
          : null
      ]);
      panel.append(...repoSectionHead('config'), rgSection, sdSection);
    }

    async function renderWorkspaceTab() {
      const cfg = state.config;
      const aiEnabledChk = el('input', { type: 'checkbox' });
      aiEnabledChk.checked = cfg.aiEnabled !== false;
      aiEnabledChk.disabled = policyLocked('aiEnabled');

      const capValue = Number.isInteger(cfg.aiMonthlyTokensPerPerson) ? cfg.aiMonthlyTokensPerPerson : 30000;
      const capLocked = policyLocked('aiMonthlyTokensPerPerson') || repoReadOnly();
      const teamLimit = Math.max(1000, Number(state.aiUsage?.team?.limit || state.me?.aiTeamMonthlyTokenLimit || 300000));
      const memberCount = Math.max(1, (state.team?.members || []).length);
      const evenSplit = Math.max(1000, Math.floor(teamLimit / memberCount / 1000) * 1000);
      const sliderMax = Math.max(100000, teamLimit);

      const capReadout = el('strong', { class: 'tc-cap-readout' });
      const capSlider = el('input', {
        type: 'range',
        class: 'tc-cap-slider',
        min: '0',
        max: String(sliderMax),
        step: '1000',
        value: String(Math.min(sliderMax, capValue)),
        'aria-label': 'AI tokens per person each month slider',
        disabled: capLocked
      });
      const capIn = el('input', {
        type: 'number',
        class: 'tc-input tc-cap-exact',
        min: '0',
        step: '1000',
        value: String(capValue),
        id: 'tc-ai-cap-input',
        'aria-describedby': 'tc-ai-cap-help',
        disabled: capLocked
      });

      const presetDefs = [
        { val: evenSplit, label: `Even split (${Math.round(evenSplit / 1000)}k)` },
        ...[15000, 30000, 50000].filter((v) => v !== evenSplit).map((v) => ({ val: v, label: `${Math.round(v / 1000)}k` })),
        { val: 0, label: 'No cap (0)' }
      ];
      const presetBtns = [];
      const presetsRow = el('div', { class: 'tc-cap-presets', role: 'group', 'aria-label': 'Allowance presets' });
      const barFill = el('div', { class: 'tc-cap-bar-fill' });
      const mathUsage = el('div', { class: 'tc-cap-math-line' });
      const mathPool = el('div', { class: 'tc-muted-sm', id: 'tc-ai-cap-help' });
      // Real per-request costs (GET /api/ai/estimates): the prompt Ask sends today, blended with this month's use.
      let estimates = null;
      const mathBasis = el('div', { class: 'tc-muted-sm', hidden: true });
      const breakdownBody = el('ul', { class: 'tc-cap-breakdown' });
      const breakdown = disclosure({ className: 'tc-cap-breakdown-wrap', head: [el('span', { text: 'How this is worked out' })], body: [breakdownBody] });
      breakdown.hidden = true;
      const runsFor = (tokens) => {
        const q = Math.max(0, Math.floor(tokens / estimates.perQuestion));
        const runs = estimates.skillRun > 0 ? Math.max(0, Math.floor(tokens / estimates.skillRun)) : 0;
        const qText = `${formatTokens(q)} ${q === 1 ? 'question' : 'questions'}`;
        return runs ? `${qText} or ${formatTokens(runs)} skill ${runs === 1 ? 'run' : 'runs'}` : qText;
      };

      function syncCapPlanner(rawVal) {
        const val = Math.max(0, Math.floor(Number(rawVal) || 0));
        capIn.value = String(val);
        capSlider.value = String(Math.min(sliderMax, val));
        capReadout.textContent = val > 0 ? `${formatTokens(val)} / person` : 'No personal cap';
        for (const { def, btn } of presetBtns) {
          btn.classList.toggle('is-active', val === def.val);
          btn.setAttribute('aria-pressed', String(val === def.val));
        }

        if (val === 0) {
          const teamMinQ = Math.max(1, Math.round(teamLimit / 1000));
          const teamMaxQ = Math.max(1, Math.round(teamLimit / 500));
          barFill.style.width = '100%';
          barFill.className = 'tc-cap-bar-fill is-neutral';
          mathUsage.textContent = estimates
            ? `Uncapped per person: ≈ ${runsFor(teamLimit)} across the team each month.`
            : `Uncapped per person — shares ~${formatTokens(teamMinQ)}–${formatTokens(teamMaxQ)} Ask questions total (~500–1,000 tokens each).`;
          mathPool.textContent = `Any member can draw from the shared ${formatTokens(teamLimit)}-token monthly pool until the team stops.`;
          return;
        }

        const qMin = Math.max(1, Math.floor(val / 1000));
        const qMax = Math.max(1, Math.round(val / 500));
        const worstTotal = val * memberCount;
        const pct = Math.round((worstTotal / teamLimit) * 100);
        barFill.style.width = `${Math.min(100, pct)}%`;
        barFill.className = `tc-cap-bar-fill ${pct > 100 ? 'is-yellow' : 'is-green'}`;
        mathUsage.textContent = estimates
          ? `≈ ${runsFor(val)} per person per month.`
          : `~${formatTokens(qMin)}–${formatTokens(qMax)} Ask questions per person/month (~500–1,000 tokens each).`;
        if (worstTotal <= teamLimit) {
          const headroom = teamLimit - worstTotal;
          mathPool.textContent = `${memberCount} ${memberCount === 1 ? 'member' : 'members'} × ${formatTokens(val)} = ${formatTokens(worstTotal)} (${pct}% of ${formatTokens(teamLimit)} pool · ${formatTokens(headroom)} headroom). Everyone can hit their cap.`;
        } else {
          const maxFull = Math.max(1, Math.floor(teamLimit / val));
          mathPool.textContent = `${memberCount} ${memberCount === 1 ? 'member' : 'members'} × ${formatTokens(val)} = ${formatTokens(worstTotal)} (${pct}% of ${formatTokens(teamLimit)} pool) — about ${maxFull} ${maxFull === 1 ? 'person' : 'people'} could max out before the team stops. Even split is ${formatTokens(evenSplit)}.`;
        }
      }

      for (const def of presetDefs) {
        const b = el('button', {
          type: 'button',
          class: 'tc-cap-preset',
          text: def.label,
          disabled: capLocked,
          onClick: () => syncCapPlanner(def.val)
        });
        presetBtns.push({ def, btn: b });
        presetsRow.appendChild(b);
      }
      capSlider.addEventListener('input', () => syncCapPlanner(capSlider.value));
      capIn.addEventListener('input', () => syncCapPlanner(capIn.value));
      syncCapPlanner(capValue);
      api('/api/ai/estimates')
        .then((est) => {
          if (!est?.perQuestion) return;
          estimates = est;
          mathBasis.textContent = est.observed
            ? `Based on your team's last ${formatTokens(est.observed.requests)} ${est.observed.requests === 1 ? 'question' : 'questions'} this month (≈ ${formatTokens(est.observed.avgTokens)} tokens each)${est.basis === 'blended' ? ', blended with what Ask sends today' : ''}.`
            : `Estimated from what Ask sends today: your workspace context, team notes and skills (≈ ${formatTokens(est.perQuestion)} tokens a question).`;
          mathBasis.hidden = false;
          const [lo, hi] = est.ask.range || [est.ask.tokens, est.ask.tokens];
          const items = [
            `Plain question ≈ ${formatTokens(est.ask.tokens)} tokens (${formatTokens(lo)}–${formatTokens(hi)} depending on the question; “more detail” ≈ ${formatTokens(est.ask.detailTokens)}).`,
            ...(est.skills || []).slice(0, 5).map((sk) => `/${sk.name} ≈ ${formatTokens(sk.tokens)} tokens a run${sk.steps ? ` (${sk.steps} steps)` : ''}${sk.adminOnly ? ', admins only' : ''}.`),
            'Agents over MCP (IBM Bob, Claude Code, watsonx Orchestrate) use their own model, so they don’t spend these watsonx.ai tokens.',
            'Counts are approximate and follow your workspace as it grows; they refresh every 5 minutes.'
          ];
          breakdownBody.replaceChildren(...items.map((text) => el('li', { text })));
          breakdown.hidden = false;
          syncCapPlanner(capIn.value);
        })
        .catch(() => {});

      const capPlanner = el('div', { class: 'tc-cap-planner' }, [
        el('div', { class: 'tc-cap-head' }, [
          el('label', { class: 'tc-label', for: 'tc-ai-cap-input', style: 'margin:0;' }, ['AI tokens per person each month ', policyLockBadge('aiMonthlyTokensPerPerson')]),
          capReadout
        ]),
        presetsRow,
        el('div', { class: 'tc-cap-control-row' }, [capSlider, capIn]),
        uiBand([
          el('div', { class: 'tc-cap-bar', 'aria-hidden': 'true' }, [barFill]),
          mathUsage,
          mathBasis,
          mathPool,
          breakdown
        ], { className: 'tc-cap-math' })
      ]);
      const usageBox = uiBand([skeletonLines([60, 90, 90, 75])]);
      api('/api/ai/usage')
        .then((usage) => {
          usageBox.textContent = '';
          usageBox.appendChild(
            el('strong', {
              style: 'font-size:0.84rem;',
              text: `Team this month: ${formatTokens(usage.team?.used)} of ${formatTokens(usage.team?.limit)} tokens`
            })
          );
          const people = Array.isArray(usage.people) ? usage.people : [];
          if (!people.length) {
            usageBox.appendChild(el('span', { class: 'tc-muted-sm', text: 'Nobody has asked the assistant anything this month.' }));
            return;
          }
          for (const p of people) {
            const capText = usage.person?.cap > 0 ? ` of ${formatTokens(usage.person.cap)}` : '';
            usageBox.appendChild(
              el('div', { style: 'display:flex;justify-content:space-between;gap:0.75rem;font-size:0.8rem;' }, [
                el('span', { class: 'tc-member-email-text', text: p.email }),
                el('span', { class: 'tc-muted-sm', style: 'flex-shrink:0;', text: `${formatTokens(p.used)}${capText} · ${p.requests} ${p.requests === 1 ? 'question' : 'questions'}` })
              ])
            );
          }
        })
        .catch((err) => {
          usageBox.textContent = '';
          usageBox.appendChild(el('span', { class: 'tc-muted-sm', text: `Couldn’t load AI use: ${err.message}` }));
        });

      const requestsChk = el('input', { type: 'checkbox', checked: state.config?.aiAllowanceRequests !== false, disabled: policyLocked('aiAllowanceRequests') });
      const attachChk = el('input', { type: 'checkbox', checked: cfg.aiAttachments !== false, disabled: policyLocked('aiAttachments') || repoReadOnly() });
      const modelSel = el('select', { class: 'tc-select', id: 'tc-ai-model', disabled: true }, [el('option', { value: '', text: 'Loading models…' })]);
      let modelLoaded = false;
      // Active provider (ai_provider deploy input): read-only here, changed in the Projects configuration.
      const providerBox = uiBand([skeletonLines([70, 50])]);
      providerBox.id = 'tc-ai-provider';
      const showProvider = (p) => {
        providerBox.textContent = '';
        const lines = [];
        if (!p || !p.external) {
          lines.push(el('strong', { style: 'font-size:0.84rem;', text: 'Provider: watsonx.ai (default)' }));
        } else {
          lines.push(el('strong', { style: 'font-size:0.84rem;', text: `Provider: OpenAI-compatible endpoint${p.host ? ` (${p.host})` : ''}` }));
          lines.push(el('span', { class: 'tc-muted-sm', text: `Model: ${p.model || 'not set'}` }));
          if (!p.configured) lines.push(el('span', { class: 'tc-muted-sm', text: 'Not fully set up: llm_base_url, llm_model or the key is missing, so Ask uses watsonx.ai.' }));
          lines.push(el('span', { class: 'tc-muted-sm', text: `${p.keySource === 'secrets-manager' ? 'Key read from Secrets Manager (llm_api_key_secret_crn; wins over llm_api_key)' : p.keySource === 'code-engine-secret' ? 'Key stored as a Code Engine secret (llm_api_key)' : 'Key: none'}${p.keySetAt ? ` · set ${new Date(p.keySetAt).toLocaleString()}` : ''}` }));
          lines.push(el('span', { class: 'tc-muted-sm', text: p.fallbackToWatsonx ? 'If the provider fails, Ask falls back to watsonx.ai.' : 'No fallback: if the provider fails, Ask shows its no-AI answers.' }));
        }
        lines.push(el('span', { class: 'tc-muted-sm', text: 'Change the provider, model or key in your Projects configuration (ai_provider, llm_base_url, llm_model), then Validate and Deploy.' }));
        for (const l of lines) providerBox.appendChild(l);
      };
      api('/api/ai/models')
        .then((m) => {
          showProvider(m.provider);
          modelSel.textContent = '';
          for (const opt of m.models || []) modelSel.appendChild(el('option', { value: opt.id, text: opt.label || opt.id }));
          modelSel.value = m.current;
          modelSel.disabled = Boolean(m.lockedBy) || repoReadOnly();
          modelLoaded = true;
        })
        .catch(() => {
          modelSel.textContent = '';
          modelSel.appendChild(el('option', { value: '', text: 'Couldn’t load the model list' }));
          showProvider(null);
        });

      // The watsonx.ai project behind Ask. An undeploy tries to delete it, but watsonx may refuse, so Admins can do it from here.
      const aiProjectBox = el('div', { class: 'tc-field', style: 'overflow-wrap:anywhere;', hidden: true });
      const showAiProject = async (said = '') => {
        const { project: p } = await api('/api/ai/project').catch(() => ({ project: null }));
        aiProjectBox.hidden = !p;
        if (!p) return;
        const addBtn = p.canAddYou && el('button', {
          type: 'button',
          class: 'tc-btn-subtle tc-btn-sm',
          text: 'Add me as an Admin',
          onClick: async (ev) => {
            ev.currentTarget.disabled = true;
            await showAiProject(await api('/api/ai/project', { method: 'POST', body: '{}' }).then(() => "You're an Admin of the AI project. watsonx may ask you to accept an invitation first.", (err) => err.message));
          }
        });
        const delBtn = p.canDelete && ui.confirmButton({
          text: 'Delete AI project',
          confirmText: 'Click again to delete',
          className: 'tc-btn-subtle tc-btn-sm tc-btn-danger',
          onConfirm: async () => {
            const done = await api('/api/ai/project', { method: 'DELETE' }).then(() => 'The AI project is deleted.', (err) => err.message);
            await showAiProject(done);
          }
        });
        aiProjectBox.replaceChildren(...[
          el('span', { class: 'tc-label', text: 'AI project' }),
          el('span', { class: 'tc-muted-sm', text: [p.name ? `${p.name}.` : '', p.message, p.deleteNote, p.canDelete && 'Deleting it here also deletes work of your own in it, and turns Ask off until someone changes the hidden input renew_ai_project and deploys Workplane.', p.offer].filter(Boolean).join(' ') }),
          p.joinSteps && el('span', { class: 'tc-muted-sm', text: p.joinSteps }),
          p.peopleNote && el('span', { class: 'tc-muted-sm', text: p.peopleNote }),
          el('span', { class: 'tc-muted-sm', role: 'status', text: said }),
          el('div', { class: 'tc-btn-group' }, [p.url && el('a', { class: 'tc-btn-subtle tc-btn-sm', href: p.url, target: '_blank', rel: 'noopener noreferrer', text: 'Open in watsonx' }), addBtn, delBtn].filter(Boolean))
        ].filter(Boolean));
      };
      showAiProject();

      const aiSubFields = el('div', { style: 'display:flex;flex-direction:column;gap:0.75rem;', hidden: !aiEnabledChk.checked }, [
        capPlanner,
        el('label', { class: 'tc-layout-show' }, [requestsChk, el('span', { text: 'Let people ask an Admin for more when they run out' }), policyLockBadge('aiAllowanceRequests')]),
        el('label', { class: 'tc-layout-show' }, [attachChk, el('span', { text: 'Let people attach text files to a question (logs, plans, configs; secrets masked, never stored)' }), policyLockBadge('aiAttachments')]),
        el('div', { class: 'tc-field' }, [
          el('span', { class: 'tc-label', text: 'AI provider' }),
          providerBox
        ]),
        el('div', { class: 'tc-field' }, [
          el('label', { class: 'tc-label', for: 'tc-ai-model' }, ['Model for Ask ', policyLockBadge('aiModelId')]),
          modelSel,
          el('span', { class: 'tc-muted-sm', text: 'watsonx.ai models this deployment allows (also the fallback when an external provider is set). Every model counts against the same token allowance.' })
        ]),
        el('div', { class: 'tc-field' }, [
          el('label', { class: 'tc-label', text: 'AI use this month, by person' }),
          usageBox
        ]),
        aiProjectBox
      ]);

      aiEnabledChk.addEventListener('change', () => {
        aiSubFields.hidden = !aiEnabledChk.checked;
      });

      const aiSaveBtn = el('button', {
        type: 'button',
        class: 'tc-pill-cta tc-btn-sm',
        text: 'Save AI settings',
        disabled: repoReadOnly(),
        onClick: (ev) =>
          saveConfigPatch(
            {
              aiEnabled: aiEnabledChk.checked,
              aiMonthlyTokensPerPerson: Math.max(0, Math.floor(Number(capIn.value) || 0)),
              aiAllowanceRequests: requestsChk.checked,
              aiAttachments: attachChk.checked,
              ...(modelLoaded && modelSel.value ? { aiModelId: modelSel.value } : {})
            },
            { control: ev.currentTarget, saved: 'AI settings saved' }
          ).then(async (r) => {
            if (!r.ok) return;
            state.me = await api('/api/me').catch(() => state.me);
            await refreshAiUsage();
          })
      });
      const aiAcc = settingsAccordion('Team AI assistant', 'Enable Ask, token allowances & model choice', [
        el('label', { style: 'display:flex;align-items:center;gap:0.5rem;font-size:0.84rem;cursor:pointer;' }, [
          aiEnabledChk,
          el('span', { text: 'Enable Home Ask Box, Chat drawer, and Work with AI' }),
          policyLockBadge('aiEnabled')
        ]),
        aiSubFields,
        el('div', { class: 'tc-btn-group' }, [aiSaveBtn])
      ], { open: true });

      const mcpChk = el('input', { type: 'checkbox', checked: cfg.mcpEnabled !== false, disabled: policyLocked('mcpEnabled') || repoReadOnly() });
      const mcpUserTokensChk = el('input', { type: 'checkbox', checked: cfg.mcpUserTokensEnabled !== false, disabled: policyLocked('mcpUserTokensEnabled') || repoReadOnly() });
      const oauthChk = el('input', { type: 'checkbox', checked: cfg.mcpOauthEnabled !== false, disabled: policyLocked('mcpOauthEnabled') || repoReadOnly() });
      const oauthDaysIn = el('input', { type: 'number', class: 'tc-input', min: '1', max: '90', step: '1', value: String(cfg.mcpOauthMaxSessionDays || 30), disabled: policyLocked('mcpOauthMaxSessionDays') || repoReadOnly() });
      const scopeLabels = { projects: 'Projects and outputs', notes: 'Team notes', skills: 'Team skills', diagrams: 'Architecture diagrams' };
      const scopeChks = Object.fromEntries(
        Object.keys(scopeLabels).map((k) => [k, el('input', { type: 'checkbox', checked: cfg.mcpScope?.[k] !== false, disabled: policyLocked(`mcpScope.${k}`) || repoReadOnly() })])
      );
      const scopeBox = el('div', { style: 'display:flex;flex-direction:column;gap:0.4rem;', hidden: !mcpChk.checked }, [
        el('label', { class: 'tc-layout-show' }, [
          mcpUserTokensChk,
          el('span', { text: 'Let team members create their own read-only MCP keys' }),
          policyLockBadge('mcpUserTokensEnabled')
        ]),
        el('span', { class: 'tc-muted-sm', style: 'margin:-0.15rem 0 0.25rem 1.45rem;', text: 'Up to 2 personal keys per member (7 or 30 days). Revoked automatically if someone leaves the team.' }),
        el('label', { class: 'tc-layout-show' }, [oauthChk, el('span', { text: 'Let coding agents sign in with OAuth (Paste this URL)' }), policyLockBadge('mcpOauthEnabled')]),
        el('div', { class: 'tc-field', style: 'margin-left:1.45rem;max-width:14rem;' }, [
          el('label', { class: 'tc-label' }, [el('span', { text: 'Sign-in lasts (days)' }), policyLockBadge('mcpOauthMaxSessionDays')]),
          oauthDaysIn
        ]),
        el('span', { class: 'tc-muted-sm', text: 'Connected agents may read:' }),
        ...Object.entries(scopeLabels).map(([k, label]) => el('label', { class: 'tc-layout-show' }, [scopeChks[k], el('span', { text: label }), policyLockBadge(`mcpScope.${k}`)]))
      ]);
      mcpChk.addEventListener('change', () => { scopeBox.hidden = !mcpChk.checked; });
      const mcpAcc = settingsAccordion('Agents (MCP)', 'Server access and what external coding agents can read', [
        el('label', { class: 'tc-layout-show' }, [mcpChk, el('span', { text: 'Turn on the Workplane MCP server' }), policyLockBadge('mcpEnabled')]),
        el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: 'Off, agents get a clear “turned off” answer and nothing else. Apps, shortcuts, status and the catalog stay readable while the server is on.' }),
        scopeBox,
        el('div', { class: 'tc-btn-group' }, [
          el('button', {
            type: 'button',
            class: 'tc-pill-cta tc-btn-sm',
            text: 'Save MCP settings',
            disabled: repoReadOnly(),
            onClick: (ev) =>
              saveConfigPatch(
                {
                  mcpEnabled: mcpChk.checked,
                  mcpUserTokensEnabled: mcpUserTokensChk.checked,
                  mcpOauthEnabled: oauthChk.checked,
                  mcpOauthMaxSessionDays: Math.min(90, Math.max(1, Math.round(Number(oauthDaysIn.value) || 30))),
                  mcpScope: Object.fromEntries(Object.entries(scopeChks).map(([k, c]) => [k, c.checked]))
                },
                { control: ev.currentTarget, saved: mcpChk.checked ? 'MCP settings saved' : 'MCP server turned off' }
              )
          })
        ])
      ], { open: false });

      const connectAiRow = el('div', { class: 'tc-btn-group' }, [
        el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs', text: 'Manage Skills and MCP tokens in Work with AI', onClick: () => openConnectAiDrawer('skills') })
      ]);
      // The tab's one pointer to Style: what the assistant looks like is set there, with the rest of the look.
      const styleNote = el('p', { class: 'tc-muted-sm tc-ai-style-note' }, [
        'The assistant’s name, icon and the line under its title on Home are set in Style. ',
        el('a', {
          href: '#',
          text: 'Open Style',
          onClick: (e) => {
            e.preventDefault();
            tab = 'look';
            focusSection = 'assistant';
            renderPanel();
            $('tc-settings-acc-assistant')?.scrollIntoView?.({ block: 'start' });
            $('tc-settings-acc-assistant')?.querySelector('button')?.focus({ preventScroll: true });
          }
        })
      ]);
      panel.append(...repoSectionHead('config'), aiAcc, mcpAcc, agentActionsSettings(cfg, { settingsAccordion }), connectAiRow, styleNote);
    }

    function renderPanel() {
      tabs.select(tab, { silent: true });
      panel.textContent = '';
      if (tab === 'look') renderLookTab();
      else if (tab === 'layout') {
        const homeLayoutBlock = renderHomeLayoutSection(renderPanel);
        const sampleBlock = renderSampleDataSection(renderPanel);
        const notesBlock = renderNotesModeSection(renderPanel);
        panel.append(
          ...repoSectionHead('config'),
          settingsAccordion('Page layout', 'Order and visibility of sections on Home', [...homeLayoutBlock.childNodes].slice(1), { open: focusSection !== 'activity' }),
          settingsAccordion('Team notes editing', 'Who can edit team notes', [...notesBlock.childNodes], { open: false }),
          settingsAccordion('Activity', 'Who can see Activity, and what members see', [renderActivitySettingsSection(renderPanel)], { open: focusSection === 'activity', id: 'tc-settings-acc-activity' }),
          settingsAccordion('Demo mode', 'Fill Home with sample content for demos', [...sampleBlock.childNodes].slice(1), { open: false })
        );
      }
      else if (tab === 'broadcast') renderBroadcastPanel(panel, renderPanel, settingsAccordion);
      else if (tab === 'ai') renderWorkspaceTab().catch((e) => showError(e));
      else if (tab === 'projects') renderProjectsTab();
      else if (tab === 'notifications') {
        renderNotificationsTab(panel, { api, el, ui, settingsAccordion, policyLocked, policyLockBadge, repoReadOnly, saveConfigPatch, showToast, showError, redraw: () => { if (state.activeDrawer === 'settings' && tab === 'notifications') renderPanel(); } }).catch((e) => showError(e));
      }
      else renderRepoTab(tab).catch((e) => showError(e));
    }

    async function renderRepoTab(section = 'repo') {
      const skel = ui.skeletonForm({ fields: 3 });
      panel.append(skel);
      const repo = await api('/api/repo').finally(() => skel.remove());
      state.repo = repo;
      const readOnly = repo.connected && repo.effectiveMode === 'read-only';

      const explainBox = ui.notice({
        title: 'Configuration as code',
        text: 'Link a GitHub repo and Workplane keeps its settings, apps, team notes, team skills and team catalog in a folder there. Every change is a commit you can review, audit and roll back, and a new deployment pointed at the same repo starts with the same setup.'
      });

      // Connection
      const defaults = repo.deployDefaults || {};
      const repoIn = el('input', { type: 'text', class: 'tc-input', placeholder: 'owner/name', value: repo.repo || defaults.repo || '' });
      const branchIn = el('input', { type: 'text', class: 'tc-input', value: repo.branch || defaults.branch || 'main' });
      const pathIn = el('input', { type: 'text', class: 'tc-input', value: repo.path || defaults.path || 'workplane' });
      const modeSel = el('select', { class: 'tc-select' }, [
        el('option', { value: 'pull-request', text: 'Pull requests for governed changes (default)' }),
        el('option', { value: 'direct', text: 'Direct commits for everything' }),
        el('option', { value: 'read-only', text: 'Read-only (edit on GitHub only)' })
      ]);
      modeSel.value = repo.mode || defaults.mode || 'pull-request';

      const cap = repo.capability;
      let tokenText;
      if (!repo.tokenConfigured) {
        tokenText = 'No GitHub token: Workplane can only read a public repo. Set the github_token deploy input to save changes.';
      } else if (!repo.connected) {
        tokenText = 'A GitHub token is configured.';
      } else if (cap?.canWrite) {
        tokenText = `GitHub token: can read and write ${repo.repo}.`;
      } else if (cap?.canRead) {
        tokenText = `GitHub token: can read ${repo.repo} but not write to it.`;
      } else {
        tokenText = `GitHub token can't reach ${repo.repo}${cap?.error ? `: ${cap.error}` : '.'}`;
      }

      const connectBtn = el('button', {
        type: 'button',
        class: 'tc-pill-cta tc-btn-sm',
        text: repo.connected ? 'Save and sync' : 'Link repo',
        onClick: async (ev) => {
          ev.currentTarget.disabled = true;
          try {
            await api('/api/repo', {
              method: 'PUT',
              body: JSON.stringify({ repo: repoIn.value, branch: branchIn.value, path: pathIn.value, mode: modeSel.value })
            });
            await loadWorkspace();
            showToast('Repo linked');
          } catch (err) {
            showError(err);
          }
          renderPanel();
        }
      });
      const unlinkBtn = repo.connected
        ? ui.confirmButton({
            text: 'Unlink',
            confirmText: 'Click again to unlink',
            className: 'tc-btn-subtle tc-btn-sm tc-btn-danger',
            onConfirm: async () => {
              await api('/api/repo', { method: 'PUT', body: JSON.stringify({ disconnect: true }) }).catch((err) => showError(err));
              await loadWorkspace();
              renderPanel();
            }
          })
        : null;

      const connectSection = settingsAccordion(
        'Repo',
        repo.connected ? `${repo.repo} · ${repo.path}/` : 'Connect a GitHub repository',
        [
          el('div', { class: 'tc-field' }, [el('label', { class: 'tc-label', text: 'GitHub repo' }), repoIn]),
          el('div', { style: 'display:grid;grid-template-columns:1fr 1fr;gap:0.5rem;' }, [
            el('div', { class: 'tc-field' }, [el('label', { class: 'tc-label', text: 'Branch' }), branchIn]),
            el('div', { class: 'tc-field' }, [el('label', { class: 'tc-label', text: 'Folder' }), pathIn])
          ]),
          el('div', { class: 'tc-field' }, [el('label', { class: 'tc-label', text: 'Sync mode' }), modeSel]),
          el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: tokenText }),
          el('p', {
            class: 'tc-muted-sm',
            style: 'margin:0;',
            text: 'The token comes only from the github_token deploy input (Contents and Pull requests, read and write, on this one repo). It is never entered or shown here.'
          }),
          el('div', { class: 'tc-btn-group', style: 'flex-wrap:wrap;' }, [connectBtn, unlinkBtn])
        ],
        { open: !repo.connected }
      );

      const parts = [explainBox, connectSection];

      if (repo.connected) {
        const syncBtn = el('button', {
          type: 'button',
          class: 'tc-btn-subtle tc-btn-sm',
          text: isInFlight('repo-sync') ? 'Syncing…' : 'Sync now',
          disabled: isInFlight('repo-sync'),
          onClick: () =>
            optimistic({
              key: 'repo-sync',
              control: syncBtn,
              apply: () => {
                syncBtn.textContent = 'Syncing…';
                return () => {
                  syncBtn.textContent = 'Sync now';
                };
              },
              request: () => api('/api/repo/sync', { method: 'POST', body: '{}' }),
              // Only the repo-managed parts can change: reload config and notes, not every IBM Cloud call.
              reconcile: async (r) => {
                state.repo = r.repo || state.repo;
                const [config, notes] = await Promise.all([api('/api/config'), api('/api/notes')]);
                state.config = config;
                state.notes = notes;
                renderAll();
                if (state.activeDrawer === 'settings' && tab === 'repo') renderPanel();
              },
              saved: (r) => (r.result?.ok === false ? 'The repo has problems; nothing was applied.' : r.result?.empty ? 'The repo folder is empty.' : 'Synced from GitHub')
            })
        });
        const exportBtn = el('button', {
          type: 'button',
          class: repo.emptyFolder ? 'tc-pill-cta tc-btn-sm' : 'tc-btn-subtle tc-btn-sm',
          text: 'Export current console to repo',
          disabled: readOnly,
          onClick: async (ev) => {
            ev.currentTarget.disabled = true;
            try {
              const r = await api('/api/repo/export', { method: 'POST', body: '{}' });
              if (r.noChange) showToast('The repo already matches this console.');
              else await afterRepoEdit(r);
            } catch (err) {
              showError(err);
            }
            renderPanel();
          }
        });

        const statusRows = [
          el('div', { class: 'tc-repo-head' }, [
            createExternalLink(repo.folderUrl, `${repo.repo} · ${repo.path}/ on ${repo.branch} ↗`, { className: 'tc-repo-link' }),
            el('span', {
              class: `tc-state-pill ${readOnly ? 'tone-neutral' : 'tone-green'}`,
              text: readOnly ? 'Read-only' : repo.governance?.prRequiredFor?.length ? 'Governed changes by PR' : 'Direct commits'
            })
          ])
        ];
        if (!readOnly && repo.governance) {
          const list = repo.governance.prRequiredFor || [];
          statusRows.push(
            el('span', {
              class: 'tc-muted-sm',
              text: `${list.length ? `Pull requests required for: ${list.join(', ')}.` : 'No pull requests required: every change commits directly.'} Everyday edits save at once and commit in the background. ${
                repo.governance.source === 'console.json' ? 'Set by' : 'Change it with'
              } governance.prRequiredFor in ${repo.path}/console.json.`
            })
          );
        }
        if (repo.demo) statusRows.push(el('span', { class: 'tc-muted-sm', text: 'Demo: a built-in practice repo stands in for GitHub.' }));
        if (repo.lastApplied) {
          statusRows.push(
            el('span', { class: 'tc-muted-sm' }, [
              'Applied ',
              createExternalLink(repo.lastApplied.url, repo.lastApplied.shortSha, { className: 'tc-repo-link' }),
              ` · ${repo.lastApplied.message} · ${repo.lastApplied.author} · ${formatRelativeTime(repo.lastApplied.appliedAt)}`
            ])
          );
        }
        if (repo.emptyFolder) {
          statusRows.push(
            ui.notice({ title: `${repo.path}/ is empty`, text: 'Export this Workplane to open a pull request with every file. Until then, edits stay in Workplane.' })
          );
        }
        if (repo.lastError) {
          const errs = (repo.lastError.errors || []).slice(0, 6);
          statusRows.push(
            ui.notice({
              tone: 'warning',
              className: 'tc-repo-error',
              title: 'Not applied',
              text: repo.lastError.message,
              children: errs.map((e) => el('code', { class: 'tc-repo-error-line', text: `${e.file}${e.path === '/' ? '' : e.path}: ${e.message}` }))
            })
          );
        }
        for (const pr of repo.pendingPrs || []) {
          statusRows.push(
            el('div', { class: 'tc-repo-head' }, [
              createExternalLink(pr.url, `Pending review: PR #${pr.number}`, { className: 'tc-state-pill tone-yellow tc-repo-badge', title: pr.title }),
              el('span', { class: 'tc-muted-sm tc-repo-ellipsis', text: pr.title }),
              repo.demo
                ? el('button', {
                    type: 'button',
                    class: 'tc-btn-subtle tc-btn-xs',
                    text: 'Merge (demo)',
                    onClick: async () => {
                      await api('/api/demo/repo/merge', { method: 'POST', body: JSON.stringify({ number: pr.number }) }).catch((err) => showError(err));
                      await loadWorkspace();
                      showToast(`Merged PR #${pr.number} and applied it`);
                      renderPanel();
                    }
                  })
                : null
            ])
          );
        }
        parts.push(
          settingsAccordion('Sync', repo.demo ? 'Demo repo sync & PRs' : 'Status, Sync now and Export', [
            ...statusRows,
            el('div', { class: 'tc-btn-group', style: 'flex-wrap:wrap;' }, [syncBtn, exportBtn])
          ], { open: true })
        );

        // History and rollback
        const historyList = el('div', { class: 'tc-repo-list' }, [skeletonLines([80, 65, 72])]);
        parts.push(settingsAccordion('History', 'Recent repo commits & restore', [historyList]));
        api('/api/repo/history')
          .then(({ commits }) => {
            historyList.textContent = '';
            if (!commits.length) {
              historyList.appendChild(emptyView('repoHistory', { query: repo.path }));
              return;
            }
            commits.forEach((c, idx) => {
              const rollbackBtn =
                idx === 0
                  ? null
                  : ui.confirmButton({
                      text: 'Roll back to this version',
                      confirmText: repo.governance?.prRequiredFor?.includes('rollback') ? 'Click again to open a PR' : 'Click again to restore now',
                      className: 'tc-btn-subtle tc-btn-xs',
                      disabled: readOnly,
                      onConfirm: async () => {
                        try {
                          const r = await api('/api/repo/rollback', { method: 'POST', body: JSON.stringify({ sha: c.sha }) });
                          if (r.noChange) showToast('The folder already matches that version.');
                          else if (r.pendingReview) await afterRepoEdit(r);
                          else {
                            await loadWorkspace();
                            showToast(`Restored ${c.shortSha}`);
                          }
                        } catch (err) {
                          showError(err);
                        }
                        renderPanel();
                      }
                    });
              historyList.appendChild(
                el('div', { class: 'tc-repo-commit' }, [
                  el('div', { class: 'tc-repo-commit-main' }, [
                    createExternalLink(c.url, c.message || c.shortSha, { className: 'tc-repo-link tc-repo-ellipsis', title: c.message }),
                    el('span', { class: 'tc-muted-sm', text: `${c.shortSha} · ${c.author} · ${formatRelativeTime(c.date)}` })
                  ]),
                  c.applied ? el('span', { class: 'tc-state-pill tone-green', text: 'Applied' }) : rollbackBtn
                ])
              );
            });
          })
          .catch((err) => {
            historyList.textContent = '';
            historyList.appendChild(el('span', { class: 'tc-muted-sm', text: err.message }));
          });

        // Team catalog from catalog.json
        const offerings = repo.catalog?.offerings || [];
        const syncResults = new Map((repo.catalog?.lastSync?.results || []).map((r) => [r.name, r]));
        const catalogRows = offerings.length
          ? offerings.map((o) => {
              const r = syncResults.get(o.name);
              const insight = state.repoInsights?.offerings?.[o.name];
              return el('div', { class: 'tc-repo-commit' }, [
                el('div', { class: 'tc-repo-commit-main' }, [
                  el('strong', { style: 'font-size:0.84rem;', text: `${o.label} ${o.version}` }),
                  el('span', { class: 'tc-muted-sm tc-repo-ellipsis', text: insight?.release ? `${o.name} · latest release ${insight.release.tag}` : o.name })
                ]),
                el('span', {
                  class: `tc-state-pill ${r?.action === 'failed' ? 'tone-yellow' : r && r.action !== 'skipped' ? 'tone-green' : 'tone-neutral'}`,
                  text: r ? r.action : 'listed'
                })
              ]);
            })
          : [el('span', { class: 'tc-muted-sm', text: 'catalog.json lists no offerings yet.' })];
        parts.push(
          settingsAccordion('Team catalog from catalog.json', `${offerings.length} ${offerings.length === 1 ? 'offering' : 'offerings'}`, [
            el('span', { class: 'tc-muted-sm', text: repo.catalog?.prune ? 'prune: true. Offerings missing from the file are removed.' : 'Additive: offerings are only added or updated. Set "prune": true to remove the rest.' }),
            ...catalogRows
          ])
        );
      }

      // Webhook section (deep link: openSettingsDrawer('repo', { section: 'webhook' })).
      const webhook = repo.webhook || {};
      parts.push(
        settingsAccordion('Webhook', 'Apply repo pushes and merged PRs within seconds', [
          el('p', {
            class: 'tc-muted-sm',
            style: 'margin:0;',
            text: 'Tells Workplane the moment the configuration repo changes, so it never waits for the next sync. With it, a push (for example a teammate or an agent editing notes.md or a skill) shows up in Workplane within seconds, and a merged pull request (a catalog, skill or project change someone approved) is applied as soon as it merges. Without it, changes arrive on restart or when an Admin clicks Sync now.'
          }),
          ...renderWebhookSection(webhook)
        ], { open: focusSection === 'webhook', id: 'tc-settings-webhook' })
      );
      // Repo applies, exports and rollbacks are in Activity (with rollback), so there's no second log here.
      parts.push(el('p', { class: 'tc-muted-sm', style: 'margin:0;' }, [
        'Every repo apply, export and rollback is in ',
        el('button', { type: 'button', class: 'tc-link-btn', text: 'Activity', onClick: () => openActivityDrawer() }),
        '.'
      ]));

      panel.append(...parts);
    }

    body.append(tabs.element, panel);
    renderPanel();
  });
}

const SECTION_CATEGORIES = { config: ['look', 'ai', 'apps', 'shortcuts'], skills: ['skills-content', 'skills-toggle'], catalog: ['catalog'], notes: ['notes'] };

/** True when any change category shown in this section needs a pull request. */
function sectionGoverned(section) {
  const list = state.repo?.governance?.prRequiredFor || [];
  return (SECTION_CATEGORIES[section] || [section]).some((c) => list.includes(c));
}

/** Badge row for a repo-managed tab, plus the read-only notice when edits are locked. */
function repoSectionHead(section) {
  const badge = repoBadge(section);
  const out = [];
  if (badge) {
    out.push(
      el('div', { class: 'tc-repo-head' }, [
        el('span', {
          class: 'tc-muted-sm',
          text: `Saved to ${state.repo.repo} (${
            state.repo.effectiveMode === 'read-only' ? 'read-only' : sectionGoverned(section) ? 'governed changes by pull request' : 'syncs in the background'
          })`
        }),
        badge
      ])
    );
  }
  const notice = repoReadOnlyNotice();
  if (notice) out.push(notice);
  return out;
}

/* Team skills panel (Work with AI drawer, Admin only). Mirrors the team catalog vs IBM Cloud catalog split:
   "Team skills" are the team's own (from the repo or Workplane); "Starter skills" are the templates Workplane ships. */

/** The GitHub page for a skill in the team repo: edit an existing SKILL.md, or create one. */
function githubSkillUrl(name, { create = false } = {}) {
  const r = state.repo;
  if (!repoManaged() || !r?.repo) return '';
  const folder = [r.path, 'skills'].filter(Boolean).join('/');
  const branch = encodeURIComponent(r.branch || 'main');
  return create
    ? `https://github.com/${r.repo}/new/${branch}/${folder}?filename=${encodeURIComponent(`${name}/SKILL.md`)}`
    : `https://github.com/${r.repo}/edit/${branch}/${folder}/${name}/SKILL.md`;
}

/** Read-only view of a SKILL.md: its frontmatter as a table, then the instructions. */
function skillViewer(content) {
  const text = String(content || '');
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  const rows = m
    ? m[1].split(/\r?\n/).map((l) => l.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/)).filter(Boolean).map((kv) => el('tr', {}, [el('th', { scope: 'row', text: kv[1] }), el('td', { text: kv[2] })]))
    : [];
  return el('div', { class: 'tc-skill-viewer' }, [
    rows.length ? el('table', { class: 'tc-skill-frontmatter' }, [el('caption', { class: 'tc-muted-sm', text: 'Frontmatter' }), el('tbody', {}, rows)]) : null,
    el('pre', { class: 'tc-code-pre tc-skill-body', tabindex: '0', text: (m ? text.slice(m[0].length) : text).trim() })
  ]);
}

/** Quiet inline metadata for what a skill's frontmatter enables in Workplane. */
function skillMetaLine(s) {
  const parts = [];
  if (s.showInChatBox !== false && (s.buttonLabel || s.name)) parts.push(PILL_FIT_RULES[s.name] ? 'Button in Ask (when relevant)' : 'Button in Ask');
  const steps = Array.isArray(s.steps) ? s.steps.length : 0;
  if (steps > 1) parts.push(`${steps} steps`);
  if (s.fallbackMode === 'event_list') parts.push('$0 fallback: change list');
  else if (s.fallbackMode === 'raw_cleanup') parts.push('$0 fallback: plain tidy-up');
  else if (steps > 1) parts.push('$0 fallback: step instructions');
  if (s.visibility === 'admin') parts.push('Admins only');
  return parts.length ? el('div', { class: 'tc-skill-meta', text: parts.join(' · ') }) : null;
}

/**
 * Work with AI → Skills for members: read-only "skills you can use" in team order (the server already hides admin-only
 * skills). Per skill: Try in Ask, Copy as prompt, View. "Suggest a skill" asks an Admin through propose_skill.
 */
function memberSkillsView(panel) {
  const list = el('div', { class: 'tc-member-skills' });
  const skills = enabledSkills();
  if (!skills.length) list.append(ui.emptyState({ text: 'Your team has no skills turned on yet.', compact: true }));
  for (const s of skills) {
    const name = skillLabel(s.name) || s.name;
    const viewer = el('div', { hidden: true });
    const steps = Array.isArray(s.steps) && s.steps.length > 1 ? el('ol', { class: 'tc-muted-sm tc-member-skill-steps' }, s.steps.map((st) => el('li', { text: st.title || '' }))) : null;
    const viewBtn = ui.toggleButton({
      labels: ['View', 'Hide'],
      className: 'tc-btn-subtle tc-btn-xs',
      onToggle: async (open) => {
        viewer.hidden = !open;
        if (open && !viewer.childElementCount) {
          try {
            const text = (await api(`/api/skills/${encodeURIComponent(s.name)}`)).content || '';
            viewer.append(el('pre', { class: 'tc-code-pre tc-skill-body', tabindex: '0', text }));
          } catch (err) { showError(err); }
        }
      }
    });
    list.append(ui.band([
      el('strong', { text: name }),
      s.description ? el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: s.description }) : null,
      steps,
      el('div', { class: 'tc-token-actions' }, [
        el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs', text: 'Try in Ask', onClick: () => runSkillFromButton(s.name) }),
        viewBtn
      ]),
      ui.copyField(`/${s.name}`, { ariaLabel: `Copy ${name} as prompt` }),
      viewer
    ], { className: 'tc-member-skill', label: name }));
  }
  const nameIn = el('input', { class: 'tc-input', id: 'tc-suggest-name', maxlength: '60', required: true });
  const whatIn = el('textarea', { class: 'tc-input', id: 'tc-suggest-what', rows: '3', maxlength: '400', required: true });
  const form = el('form', { class: 'tc-settings-section', hidden: true }, [
    el('label', { class: 'tc-label', for: 'tc-suggest-name', text: 'Skill name' }), nameIn,
    el('label', { class: 'tc-label', for: 'tc-suggest-what', text: 'What it should do' }), whatIn,
    el('div', { class: 'tc-token-actions' }, [el('button', { type: 'submit', class: 'tc-pill-cta tc-btn-sm', text: 'Send to Admins' })])
  ]);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/skills/suggest', { method: 'POST', body: JSON.stringify({ name: nameIn.value, description: whatIn.value }) });
      form.reset();
      form.hidden = true;
      showToast('Suggestion sent. An Admin will review it.');
    } catch (err) { showError(err); }
  });
  const suggestBtn = el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-sm', text: 'Suggest a skill', onClick: () => { form.hidden = !form.hidden; if (!form.hidden) nameIn.focus(); } });
  panel.append(
    el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: 'Skills your team can use. Run one in Ask, or copy it for your coding agent.' }),
    list,
    el('div', { class: 'tc-token-actions' }, [suggestBtn]),
    form
  );
}

async function renderSkillsTab(panel, renderPanel, isCurrent, { openAdd = false, initialName = '', view = '', outer = null } = {}) {
  // Skeleton: the tab row and skill cards, until the skills load.
  const skel = el('div', { class: 'tc-skel-host' }, [ui.skeletonChips({ count: 2 }), ui.skeletonList({ rows: 4 })]);
  panel.append(skel);
  const [skillsData, startersData] = await Promise.all([api('/api/skills'), api('/api/skills/starters').catch(() => ({ starters: [] }))]);
  state.skills = skillsData.skills || [];
  const starters = startersData.starters || [];
  if (!canManageSkills()) {
    skel.remove();
    memberSkillsView(panel);
    return;
  }
  const viewing = new Map();
  let activeTab = openAdd ? 'team' : view || (state.skillsTab === 'starter' ? 'starter' : 'team');
  let editorMode = null; // null | 'add' | '<skill-name>'
  let editingOriginalLabel = '';

  const tabs = ui.tabs({
    variant: 'subtabs',
    label: 'Skill sets',
    value: activeTab,
    items: [{ key: 'team', label: 'Team skills' }, { key: 'starter', label: 'Starter skills' }],
    onChange: (key) => { activeTab = state.skillsTab = key; drawTabs(); renderTab(); }
  });
  // Team skills, starter skills and Add skill share one row; Add skill wraps under the tabs on phones.
  const addBtn = el('button', {
    type: 'button',
    class: 'tc-pill-cta tc-btn-sm tc-skills-add',
    text: '+ Add skill',
    disabled: repoReadOnly(),
    onClick: () => openAddEditor()
  });
  const content = el('div', { class: 'tc-skills-list' });

  const nameIn = el('input', { type: 'text', class: 'tc-input', placeholder: 'new-skill-name (lowercase-hyphens)' });
  const buttonLabelIn = el('input', { type: 'text', class: 'tc-input', maxlength: 40, placeholder: 'Optional button label shown in Ask' });
  const contentArea = el('textarea', {
    class: 'tc-textarea',
    rows: 8,
    placeholder: '---\nname: my-skill\ndescription: When to apply this skill\n---\n\n# Guidelines'
  });
  const editorTitleEl = el('strong', { style: 'font-size:0.9rem;', text: 'Add skill' });
  // Two clicks, like Unlink: the first arms it, the second deletes (ui.confirmButton).
  const delSkillBtn = ui.confirmButton({
    text: 'Delete skill',
    confirmText: 'Click again to delete',
    className: 'tc-btn-subtle tc-btn-sm tc-btn-danger',
    hidden: true,
    onConfirm: async () => {
      if (!editorMode || editorMode === 'add') return;
      try {
        const deleted = await api(`/api/skills/${encodeURIComponent(editorMode)}`, { method: 'DELETE' });
        state.me = await api('/api/me');
        await afterRepoEdit(deleted, `Deleted skill ${editorMode}`);
        renderPanel();
      } catch (err) {
        showError(err);
      }
    }
  });
  const saveSkillBtn = el('button', {
    type: 'button',
    class: 'tc-pill-cta tc-btn-sm',
    text: 'Save skill',
    onClick: async () => {
      const targetName = String(nameIn.value || '').trim();
      if (!targetName) {
        showToast('Enter a folder name (lowercase letters, numbers, hyphens).');
        nameIn.focus();
        return;
      }
      saveSkillBtn.disabled = true;
      try {
        const savedSkill = await api(`/api/skills/${encodeURIComponent(targetName)}`, {
          method: 'PUT',
          body: JSON.stringify({ content: contentArea.value })
        });
        const nextLabel = buttonLabelIn.value.trim();
        if (nextLabel !== editingOriginalLabel) {
          const labels = { ...(state.config?.skillLabels || {}) };
          if (nextLabel) labels[targetName] = nextLabel;
          else delete labels[targetName];
          saveConfigPatch({ skillLabels: labels }, { key: `skill-label:${targetName}`, saved: '' });
        }
        state.me = await api('/api/me');
        await afterRepoEdit(savedSkill, `Saved skill ${targetName}`);
        editorMode = null;
        await loadSkills();
        renderHeroChips();
        renderPanel();
      } catch (err) {
        saveSkillBtn.disabled = false;
        showError(err);
      }
    }
  });
  const SKILL_TEMPLATE = `---
name: weekly-standup
description: Summarize open project risks, team notes, and recent changes into a 5-bullet standup.
button_label: Standup summary
show_in_chat_box: true
visibility: all
fallback_mode: raw_cleanup
---

Read the current Workplane context carefully (team notes, Projects, status pulse, and recent Activity).

Output a concise update with:
1. **Needs attention** — Failed or Needs attention projects and active incidents
2. **In progress** — Key decisions or deadlines from team notes
3. **Next actions** — Clear owner-ready follow-ups`;

  const closeEditor = () => {
    editorMode = null;
    renderTab();
  };
  const insertTemplateBtn = el('button', {
    type: 'button',
    class: 'tc-btn-subtle tc-btn-xs',
    text: 'Insert template',
    onClick: () => {
      if (!nameIn.value.trim()) nameIn.value = 'weekly-standup';
      if (!buttonLabelIn.value.trim()) buttonLabelIn.value = 'Standup summary';
      contentArea.value = SKILL_TEMPLATE;
      contentArea.focus();
    }
  });
  const resetDelete = () => {
    delSkillBtn.disarm();
    delSkillBtn.disabled = repoReadOnly();
  };
  // Save (primary) and Cancel at the left under the editor; Delete at the far right, on its own line on phones.
  const editorCard = el('div', { class: 'tc-list-box tc-skill-editor-card', hidden: true, 'data-dirty-section': 'the skill editor' }, [
    el('div', { class: 'tc-skill-editor-head' }, [editorTitleEl, insertTemplateBtn]),
    el('div', { class: 'tc-field' }, [el('label', { class: 'tc-label', text: 'Folder name' }), nameIn]),
    el('div', { class: 'tc-field' }, [el('label', { class: 'tc-label', text: 'Button text in Ask' }), buttonLabelIn]),
    el('div', { class: 'tc-field' }, [el('label', { class: 'tc-label', text: 'SKILL.md Markdown' }), contentArea]),
    ui.actionRow({
      className: 'tc-skill-editor-actions',
      start: [saveSkillBtn, el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-sm', text: 'Cancel', onClick: closeEditor })],
      end: [delSkillBtn]
    })
  ]);
  saveSkillBtn.disabled = repoReadOnly();
  delSkillBtn.disabled = repoReadOnly();
  // Button labels are a fleet setting: a locked set keeps its labels, while the skill itself stays editable.
  lockControls(buttonLabelIn, 'skillLabels');

  function openAddEditor(presetName = '') {
    editorMode = 'add';
    editorTitleEl.textContent = 'Add skill';
    nameIn.value = typeof presetName === 'string' && /^[a-z0-9][a-z0-9-]*$/.test(presetName) ? presetName : '';
    nameIn.disabled = false;
    editingOriginalLabel = '';
    buttonLabelIn.value = '';
    buttonLabelIn.placeholder = 'Optional short label shown in Ask';
    contentArea.value = '';
    insertTemplateBtn.hidden = false;
    delSkillBtn.hidden = true;
    resetDelete();
    activeTab = state.skillsTab = 'team';
    drawTabs();
    renderTab();
    nameIn.focus();
  }

  async function openEditEditor(s) {
    try {
      const sk = await api(`/api/skills/${encodeURIComponent(s.name)}`);
      editorMode = s.name;
      editorTitleEl.textContent = `Edit ${s.name}`;
      nameIn.value = sk.name;
      nameIn.disabled = true;
      editingOriginalLabel = String(state.config?.skillLabels?.[s.name] || '').trim();
      buttonLabelIn.value = editingOriginalLabel;
      buttonLabelIn.placeholder = s.buttonLabel || `/${s.name}`;
      contentArea.value = sk.content || '';
      insertTemplateBtn.hidden = true;
      delSkillBtn.hidden = false;
      resetDelete();
      renderTab();
      panel.closest('.tc-drawer-body')?.scrollTo({ top: 0, behavior: 'smooth' });
      contentArea.focus();
    } catch (err) {
      showError(err);
    }
  }

  function drawTabs() {
    addBtn.hidden = Boolean(editorMode);
    tabs.setLabel('team', `Team skills (${state.skills.length})`);
    tabs.setLabel('starter', `Starter skills (${starters.length})`);
    tabs.select(activeTab, { silent: true });
    // In Work with AI the drawer's content switcher shows Team / Starter; keep it in step.
    outer?.onView(activeTab, { team: state.skills.length, starter: starters.length });
  }

  async function toggleViewer(key, load, btn) {
    if (viewing.has(key)) viewing.delete(key);
    else {
      btn.disabled = true;
      try {
        viewing.set(key, await load());
      } catch (err) {
        showError(err);
      }
    }
    renderTab();
  }

  function teamCard(s, idx = 0) {
    const chk = el('input', { type: 'checkbox', 'aria-label': `Turn ${s.name} on` });
    chk.checked = Boolean(s.enabled);
    const title = skillLabel(s.name) || s.name;
    const card = el('div', { class: `tc-skill-card${s.enabled ? '' : ' is-off'}` });
    chk.disabled = repoReadOnly();
    chk.addEventListener('change', () => {
      const enabled = chk.checked;
      optimistic({
        key: `skill:${s.name}`,
        control: chk,
        apply: () => {
          card.classList.toggle('is-off', !enabled);
          return () => {
            chk.checked = !enabled;
            card.classList.toggle('is-off', enabled);
          };
        },
        request: () => api(`/api/skills/${encodeURIComponent(s.name)}/enabled`, { method: 'PUT', body: JSON.stringify({ enabled }) }),
        reconcile: async () => {
          state.me = await api('/api/me').catch(() => state.me);
          await loadSkills();
          renderHeroChips();
          if (isCurrent()) renderPanel();
        },
        saved: `${s.name} ${enabled ? 'turned on' : 'turned off'}`
      });
    });

    const viewBtn = ui.toggleButton({
      labels: ['View SKILL.md', 'Hide SKILL.md'],
      expanded: viewing.has(`team:${s.name}`),
      className: 'tc-btn-subtle tc-btn-xs',
      onToggle: () => toggleViewer(`team:${s.name}`, async () => (await api(`/api/skills/${encodeURIComponent(s.name)}`)).content, viewBtn)
    });
    const editBtn = el('button', {
      type: 'button',
      class: 'tc-btn-subtle tc-btn-xs',
      text: 'Edit',
      disabled: repoReadOnly(),
      onClick: () => openEditEditor(s)
    });
    const gh = githubSkillUrl(s.name);
    const actions = el('div', { class: 'tc-skill-card-actions' }, [
      editBtn,
      viewBtn,
      gh ? createExternalLink(gh, 'Edit in GitHub ↗', { className: 'tc-btn-subtle tc-btn-xs' }) : null
    ]);

    const total = state.skills.length;
    const move = (delta, dir) => {
      const names = state.skills.map((x) => x.name);
      names.splice(idx + delta, 0, names.splice(idx, 1)[0]);
      moveFocus = dir;
      saveOrder(names, s.name);
    };
    const locked = orderLocked();
    // Toggle and name on the left; Move up / Move down at the right end of the row (the whole card drags).
    const orderControls = total > 1
      ? ui.reorderControls({ label: title, index: idx, total, disabled: locked, onMove: move, before: locked ? null : dragHandle(title), extra: [policyLockBadge('skillOrder')] })
      : null;
    card.setAttribute('role', 'listitem');
    if (total > 1 && !locked) {
      // The whole card drags; its text and buttons keep working (ui.sortable skips interactive children).
      attachDragReorder(card, 'application/x-tc-skill-order', s.name, null, (names) => saveOrder(names), { label: title });
    } else {
      card.dataset.dragId = s.name;
    }
    card.append(
      el('div', { class: 'tc-skill-card-head' }, [
        el('label', { class: 'tc-skill-card-toggle' }, [
          chk,
          el('span', { class: 'tc-skill-card-title-wrap' }, [
            el('strong', { class: 'tc-skill-card-title', text: title }),
            title !== s.name ? el('span', { class: 'tc-skill-card-slug', text: `/${s.name}` }) : null
          ])
        ]),
        orderControls
      ]),
      el('div', { class: 'tc-skill-card-body' }, [
        s.summary ? el('p', { class: 'tc-skill-card-summary', text: s.summary }) : null,
        skillMetaLine(s),
        viewing.has(`team:${s.name}`) ? skillViewer(viewing.get(`team:${s.name}`)) : null,
        actions
      ])
    );
    return card;
  }

  function starterCard(s) {
    const key = `starter:${s.name}`;
    const viewBtn = ui.toggleButton({
      labels: ['View SKILL.md', 'Hide SKILL.md'],
      expanded: viewing.has(key),
      className: 'tc-btn-subtle tc-btn-xs',
      onToggle: () => toggleViewer(key, async () => s.content || (await api(`/api/skills/starters/${encodeURIComponent(s.name)}`)).content, viewBtn)
    });
    const headerAction = s.inTeam
      ? el('span', { class: 'tc-skill-state is-added', text: 'In team skills' })
      : el('button', {
          type: 'button',
          class: 'tc-pill-cta tc-btn-xs',
          text: '+ Add to team',
          disabled: repoReadOnly() || isInFlight(`starter:${s.name}`),
          onClick: async (e) => {
            e.currentTarget.disabled = true;
            try {
              const saved = await api(`/api/skills/${encodeURIComponent(s.name)}`, { method: 'PUT', body: JSON.stringify({ content: s.content }) });
              await afterRepoEdit(saved, `Added ${s.name} to team skills`);
              await loadSkills();
              renderHeroChips();
              if (isCurrent()) renderPanel();
            } catch (err) {
              e.currentTarget.disabled = false;
              showError(err);
            }
          }
        });
    const ghNew = !s.inTeam ? githubSkillUrl(s.name, { create: true }) : '';
    const actions = el('div', { class: 'tc-skill-card-actions' }, [
      viewBtn,
      el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs', text: 'Copy SKILL.md', onClick: (e) => copyText(s.content, `Copied ${s.name}/SKILL.md`, e.currentTarget) }),
      ghNew ? createExternalLink(ghNew, 'Add in GitHub ↗', { className: 'tc-btn-subtle tc-btn-xs' }) : null
    ]);
    return el('div', { class: 'tc-skill-card tc-skill-card-starter' }, [
      el('div', { class: 'tc-skill-card-head' }, [
        el('span', { class: 'tc-skill-card-title-wrap' }, [
          el('strong', { class: 'tc-skill-card-title', text: s.buttonLabel || s.name }),
          s.buttonLabel ? el('span', { class: 'tc-skill-card-slug', text: `/${s.name}` }) : null
        ]),
        headerAction
      ]),
      el('div', { class: 'tc-skill-card-body tc-is-flush' }, [
        s.summary ? el('p', { class: 'tc-skill-card-summary', text: s.summary }) : null,
        skillMetaLine(s),
        viewing.has(key) ? skillViewer(viewing.get(key)) : null,
        actions
      ])
    ]);
  }

  function renderTab() {
    content.textContent = '';
    if (activeTab === 'starter') {
      editorCard.hidden = true;
      content.appendChild(el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: 'Templates included with Workplane. Add one to your team skills to enable or customize it.' }));
      if (!starters.length) content.appendChild(emptyView('starterSkills'));
      for (const s of starters) content.appendChild(starterCard(s));
      return;
    }
    drawTabs();
    const skillGuide = disclosure({
      className: 'tc-skill-guide',
      headClass: 'tc-skill-guide-head',
      bodyClass: 'tc-skill-guide-body',
      head: [el('span', { text: 'How skills & team notes work with AI' })],
      body: [
        el('div', { class: 'tc-skill-guide-block' }, [
          el('strong', { text: 'SKILL.md syntax' }),
          el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: 'Optional YAML frontmatter at the top configures behavior; the Markdown below is sent as the system playbook whenever the skill runs:' }),
          el('ul', { class: 'tc-skill-guide-list' }, [
            el('li', {}, [el('code', { text: 'name' }), ', ', el('code', { text: 'description' }), ': Shown in the ', el('code', { text: '/' }), ' menu and passed to connected MCP agents.']),
            el('li', {}, [el('code', { text: 'button_label' }), ', ', el('code', { text: 'show_in_chat_box' }), ': Adds a 1-click pill under Ask (', el('code', { text: 'true' }), ' / ', el('code', { text: 'false' }), ').']),
            el('li', {}, [el('code', { text: 'visibility' }), ': ', el('code', { text: 'all' }), ' (default, shared via MCP) or ', el('code', { text: 'admin' }), ' (Admin-only, hidden from MCP).']),
            el('li', {}, [el('code', { text: 'fallback_mode' }), ': Zero-token fallback when Ask is off or capped (', el('code', { text: 'event_list' }), ', ', el('code', { text: 'raw_cleanup' }), ', or ', el('code', { text: 'hide' }), ').']),
            el('li', {}, [el('code', { text: 'steps' }), ': A step-by-step flow (2 to 8 steps, each with ', el('code', { text: 'title' }), ' and ', el('code', { text: 'prompt' }), ', optional ', el('code', { text: 'link' }), ' or ', el('code', { text: 'open' }), '). Ask shows one step at a time with Next and Back; without AI each step shows its instructions.'])
          ])
        ]),
        el('div', { class: 'tc-skill-guide-block' }, [
          el('strong', { text: 'Team notes format & /format-team-note' }),
          el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: 'Team notes uses standard Markdown (`###` headings, bullets, links, inline code). Paste messy notes into Ask after `/format-team-note`: the assistant formats them cleanly with a dated heading and offers a 1-click Save to team notes button.' })
        ]),
        el('div', { class: 'tc-skill-guide-block' }, [
          el('strong', { text: 'What the model sees automatically' }),
          el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: 'Every Ask turn and enabled skill automatically receives the current Workspace posture, team notes (with its custom heading), status pulse, active Broadcast, Apps, Projects & outputs (never member emails, secrets, or MCP personal pins).' })
        ])
      ]
    });
    content.appendChild(el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: 'Markdown playbooks (SKILL.md) for Ask and connected agents. Drag or use Move up and Move down to set the team’s order for Ask, the / menu and MCP.' }));
    content.appendChild(skillGuide);
    editorCard.hidden = !editorMode;
    content.appendChild(editorCard);
    if (!state.skills.length) {
      content.appendChild(emptyView('teamSkills', {}, () => { activeTab = state.skillsTab = 'starter'; drawTabs(); renderTab(); }));
      return;
    }
    const orderList = el('div', { class: 'tc-skill-order-list', role: 'list', 'aria-label': 'Team skills, in team order' });
    state.skills.forEach((s, idx) => orderList.appendChild(teamCard(s, idx)));
    content.appendChild(orderList);
  }

  /** Save the team's skill order (an everyday edit: saves now, syncs to the repo in the background). */
  function saveOrder(names, movedName = '') {
    const byName = new Map(state.skills.map((x) => [x.name, x]));
    state.skills = names.map((n) => byName.get(n)).filter(Boolean);
    saveConfigPatch({ skillOrder: names }, { key: 'skill-order', saved: savedWithRepoSync() });
    renderHeroChips();
    renderTab();
    if (movedName) panel.querySelector(`[data-drag-id="${CSS.escape(movedName)}"] [data-move="${moveFocus}"]`)?.focus();
  }
  let moveFocus = '';
  const orderLocked = () => repoReadOnly() || policyLocked('skillOrder');

  drawTabs();
  renderTab();
  skel.remove();
  if (outer) {
    outer.slot.replaceChildren(addBtn);
    panel.append(...repoSectionHead('skills'), content);
  } else {
    panel.append(...repoSectionHead('skills'), el('div', { class: 'tc-skills-tabrow' }, [tabs.element, addBtn]), content);
  }
  if (openAdd && !repoReadOnly()) {
    openAddEditor(initialName);
    requestAnimationFrame(() => nameIn.focus());
  }
}

/** A long prompt shown as its first few lines, with a toggle to read the rest. */
function collapsiblePrompt(text) {
  const pre = el('pre', { class: 'tc-code-pre tc-prompt-collapsed', tabindex: '0', text, id: `tc-prompt-${Math.random().toString(36).slice(2, 8)}` });
  const toggle = ui.toggleButton({
    labels: ['Show full prompt', 'Show less'],
    controls: pre.id,
    className: 'tc-btn-subtle tc-btn-xs tc-prompt-toggle',
    onToggle: (open) => pre.classList.toggle('tc-prompt-collapsed', !open)
  });
  return el('div', { class: 'tc-prompt-box' }, [
    el('div', { class: 'tc-code-block is-multiline' }, [pre, ui.copyButton({ text, ariaLabel: 'Copy prompt', className: 'tc-copy-btn tc-code-copy' })]),
    toggle
  ]);
}

/** A new key, shown once and copied on its own (never inside a prompt), with where to keep it per client. */
function keyRevealBlock(token, { title = 'Your key (shown once)' } = {}) {
  const envName = state.me?.mcpTokenEnv || 'WORKPLANE_MCP_TOKEN';
  const notes = state.me?.mcpTokenClientNotes || [];
  return el('div', { class: 'tc-settings-section' }, [
    el('label', { class: 'tc-label', text: title }),
    el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: `Shown once — copy it now and store it as ${envName}.` }),
    ui.copyField(token, { ariaLabel: 'Copy key' }),
    notes.length
      ? el('ul', { class: 'tc-muted-sm', style: 'margin:0;padding-left:1.2rem;' }, notes.map(([client, note]) => el('li', {}, [el('strong', { text: `${client}: ` }), note])))
      : null,
    el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: 'Workplane keeps only a hash of the key. Never paste it into a prompt, a file you commit or a chat.' })
  ]);
}

/*
 * Work with AI → Connect: "How do you want to connect?" One picker with every way in, in two groups. Sign in
 * (recommended): Claude Code, Cursor, VS Code, IBM Bob, other MCP client. Use a key: watsonx Orchestrate, CI and
 * scripts, a client that can't sign in. Write access shows inline only where the Admin's policy allows it. The Agent
 * Kit is a small secondary download. A live status confirms the connection and points to Access.
 */
const KEY_WAYS = [
  { id: 'orchestrate', name: 'watsonx Orchestrate' },
  { id: 'ci', name: 'CI / scripts' },
  { id: 'other-key', name: 'Other client without sign-in' }
];
async function renderConnectTab(panel, { canMint, setupPrompt, kitUrl, onKeysChanged, onSeeAccess = null, initialClient = '' }) {
  const me = state.me || {};
  const mcpUrl = me.mcpUrl || `${location.origin}/mcp`;
  // Demo mode previews the sign-in path (its own sign-in is simulated).
  const oauth = Boolean(me.mcpOauthEnabled || me.demoMode);
  const writeAllowed = Boolean(state.config?.agents?.writeEnabled && !state.config?.agents?.readOnly);
  const kitLink = () => el('a', { class: 'tc-link-inline', href: kitUrl, download: 'workplane-agent-kit.zip', text: 'Agent Kit (skills and docs as files)' });

  if (!canMint && !oauth) {
    panel.append(
      ui.notice({ title: 'Agent connections are off', text: 'Your Admin turned off personal agent keys. Ask an Admin for a key, then store it as WORKPLANE_MCP_TOKEN.' }),
      el('div', { class: 'tc-btn-group', style: 'flex-wrap:wrap;' }, [
        el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-sm', text: 'Copy setup prompt', onClick: (e) => copyText(setupPrompt, 'Copied prompt', e.currentTarget) }),
        kitLink()
      ])
    );
    return { stop: () => {} };
  }

  /** Make a key now with the defaults; at a cap, offer to replace the person's oldest unused key. Resolves the key or null. */
  async function mintKey(clientName, into, { write = false } = {}) {
    const go = async (replaceOldestUnused) => {
      const minted = await api('/api/mcp-tokens', { method: 'POST', body: JSON.stringify(autoKeyRequest(clientName, { write, writeAllowed, replaceOldestUnused })) });
      onKeysChanged?.();
      loadTeam().catch(() => {});
      return minted;
    };
    try {
      return await go(false);
    } catch (err) {
      const swap = err.code === 'key_cap' ? err.data?.replace : null;
      if (!swap) {
        into.replaceChildren(ui.notice({ tone: 'warning', title: 'No key made', text: `${err.message} Your keys are listed under Access.` }));
        return null;
      }
      return new Promise((resolve) => {
        const btn = el('button', { type: 'button', class: 'tc-pill-cta tc-btn-sm', text: `Replace “${swap.label}”` });
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          try {
            resolve(await go(true));
          } catch (e2) {
            showError(e2.message);
            btn.disabled = false;
          }
        });
        into.replaceChildren(
          ui.notice({ tone: 'warning', title: 'You’re at your key limit', text: `Replace your oldest unused key, “${swap.label}”, with a new one?` }),
          el('div', { class: 'tc-btn-group' }, [btn])
        );
      });
    }
  }

  /** A new key shown once: Copy, never on screen, plus its expiry. */
  const keyBlock = (minted, { env = false } = {}) => el('div', { class: 'tc-connect-key' }, [
    el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: `Shown once — copy it now. ${minted.record.access === 'write' ? 'Read and write' : 'Read-only'}, expires in ${AUTO_KEY_TTL_DAYS} days.` }),
    ui.copyField(minted.token, { ariaLabel: 'Copy key (shown once)' }),
    env ? el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: `Store it as ${me.mcpTokenEnv || 'WORKPLANE_MCP_TOKEN'} and send it as Authorization: Bearer <key>. Never paste it into a prompt, a chat or a file you commit.` }) : null
  ]);

  // Keys made in this panel, per client, so picking a chip again shows the same key instead of making another.
  const minted = new Map();
  async function keyFor(id, name, into, opts = {}) {
    const k = `${id}:${opts.write ? 'w' : 'r'}`;
    if (!minted.has(k)) {
      into.replaceChildren(ui.skeletonLines([70, 50]));
      const m = await mintKey(name, into, opts);
      if (!m) return null;
      minted.set(k, m);
    }
    return minted.get(k);
  }

  const step = (text) => el('li', { text });
  async function orchestrateBody(box) {
    const name = agentClientById('orchestrate').name;
    const keyBox = el('div', { class: 'tc-connect-action' });
    box.replaceChildren(keyBox);
    const draw = async (write) => {
      const m = await keyFor('orchestrate', name, keyBox, { write });
      if (!m) return;
      const result = el('p', { class: 'tc-muted-sm', role: 'status', style: 'margin:0;' });
      const testBtn = el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-sm', text: 'Test connection' });
      testBtn.addEventListener('click', async () => {
        testBtn.disabled = true;
        result.textContent = 'Testing…';
        try {
          const r = await api('/api/mcp/test-connection', { method: 'POST', body: JSON.stringify({ token: m.token }) });
          result.textContent = r.ok
            ? `Workplane is reachable — now finish in ${name} (answered in ${(r.ms / 1000).toFixed(1)} s with ${r.tools.length} tools; this checks Workplane, not ${name}).${r.slow ? ' Slow: Orchestrate allows 30 s, so open Workplane just before importing.' : ''}`
            : `Failed (${r.status || 'no answer'}): ${r.error || 'unknown error'} after ${(r.ms / 1000).toFixed(1)} s.`;
        } catch (err) {
          result.textContent = err.message;
        } finally {
          testBtn.disabled = false;
        }
      });
      keyBox.replaceChildren(
        keyBlock(m),
        ui.copyField(mcpUrl, { ariaLabel: 'Copy MCP server URL' }),
        ui.copyField('workplane', { ariaLabel: 'Copy connection name' }),
        el('ol', { class: 'tc-connect-steps' }, [
          step('In watsonx Orchestrate, open Manage → Connections → Add new connection: name it workplane, choose Bearer Token and Team credentials, and paste the key for Draft and Live.'),
          step('In your agent, open Toolset → Add tool → MCP server → Remote MCP server. Paste the URL, pick Streamable HTTP and the workplane connection.'),
          step('Import all tools. Orchestrate waits 30 seconds, so run Test connection first to wake Workplane.')
        ]),
        el('div', { class: 'tc-btn-group', style: 'flex-wrap:wrap;' }, [
          testBtn,
          me.orchestrateInstanceUrl ? createExternalLink(me.orchestrateInstanceUrl, 'Open Orchestrate ↗', { className: 'tc-btn-subtle tc-btn-sm' }) : null,
          writeAllowed && !write ? el('button', { type: 'button', class: 'tc-link-btn', text: 'Use a write key instead', onClick: () => draw(true) }) : null
        ].filter(Boolean)),
        result
      );
    };
    await draw(false);
  }

  /** A key for CI, a script or a client that can't sign in: URL, the key once, the env-var note; write inline if allowed. */
  async function envKeyBody(box, id, name) {
    const keyBox = el('div', { class: 'tc-connect-action' });
    const access = writeAllowed ? keyAccessField() : null;
    box.replaceChildren(...(access ? [access.field] : []), keyBox);
    const draw = async () => {
      const m = await keyFor(id, name, keyBox, { write: access?.sel.value === 'write' });
      if (!m) return;
      keyBox.replaceChildren(
        ui.copyField(mcpUrl, { ariaLabel: 'Copy MCP server URL' }),
        keyBlock(m, { env: true }),
        el('button', { type: 'button', class: 'tc-link-btn', text: 'Copy a setup prompt that reads the key from the variable', onClick: (e) => copyText(setupPrompt, 'Copied prompt', e.currentTarget) })
      );
    };
    access?.sel.addEventListener('change', () => draw().catch((e) => showError(e)));
    await draw();
  }

  const actionBox = el('div', { class: 'tc-connect-action', 'aria-live': 'polite' });
  // The 3-step progress per client (connectSteps), kept while the panel is open.
  const stepOf = new Map();
  let current = '';
  let lastTokens = null;
  const clientNameOf = (id) => (id === 'ci' ? 'your CI' : id === 'other-key' || id === 'other' ? 'your MCP client' : agentClientById(id).name);
  const stepper = el('ol', { class: 'tc-stepper', 'aria-label': 'Connection progress' });
  function drawStepper(usedAgo = '') {
    if (!current) { stepper.hidden = true; return; }
    stepper.hidden = false;
    const n = stepOf.get(current) || 1;
    stepper.replaceChildren(...connectSteps(clientNameOf(current), n, { usedAgo }).map((st, i) => el('li', { class: `tc-step is-${st.state}`, ...(st.state === 'current' ? { 'aria-current': 'step' } : {}) }, [
      el('span', { class: 'tc-step-mark', 'aria-hidden': 'true' }, [st.state === 'done' ? iconSpan(UI_ICONS.check) : String(i + 1)]),
      el('span', { text: st.label }),
      el('span', { class: 'tc-sr-only', text: st.state === 'done' ? ' (done)' : st.state === 'current' ? ' (current step)' : '' })
    ])));
    if (n === 3 && onSeeAccess) stepper.append(el('li', { class: 'tc-step-extra' }, [el('button', { type: 'button', class: 'tc-link-btn', text: 'See it in Access', onClick: onSeeAccess })]));
  }
  function connectionFor(id, tokens) {
    const ids = [...minted.entries()].filter(([k]) => k.startsWith(`${id}:`)).map(([, m]) => m.record?.id).filter(Boolean);
    return clientConnection(tokens, me.user?.email, { tokenIds: ids, matches: (t) => agentClientFor(t.lastClientName, t.clientName, t.label).id === id });
  }
  function setStep(id, n, usedAgo = '') {
    if ((stepOf.get(id) || 0) === 3 && n < 3) return;
    stepOf.set(id, n);
    if (id === current) drawStepper(usedAgo);
  }
  function showWay(id) {
    current = id;
    const hit = lastTokens && connectionFor(id, lastTokens);
    if (hit) setStep(id, 3, formatRelativeTime(hit.lastUsedAt));
    else drawStepper();
    const p = showWayBody(id);
    Promise.resolve(p).then(() => setStep(id, 2));
    return p;
  }
  function showWayBody(id) {
    if (id === 'orchestrate') return orchestrateBody(actionBox).catch((e) => showError(e));
    if (id === 'ci') return envKeyBody(actionBox, 'ci', 'CI').catch((e) => showError(e));
    if (id === 'other-key') return envKeyBody(actionBox, 'other-key', 'MCP client').catch((e) => showError(e));
    const a = clientAction(id, { mcpUrl, oauth });
    if (a.kind === 'key') return envKeyBody(actionBox, id, id === 'other' ? 'MCP client' : agentClientById(id).name).catch((e) => showError(e));
    if (a.kind === 'command') {
      actionBox.replaceChildren(ui.copyField(a.text, { ariaLabel: 'Copy command' }), el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: 'Run it in a terminal, then start Claude Code and sign in when it asks.' }));
    } else if (a.kind === 'json') {
      actionBox.replaceChildren(
        ui.codeBlock(a.text),
        el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: `Save it as ${a.file} in your project, then sign in when IBM Bob asks. No key needed.` })
      );
    } else if (a.kind === 'link') {
      actionBox.replaceChildren(
        el('div', { class: 'tc-btn-group' }, [el('a', { class: 'tc-pill-cta tc-btn-sm', href: a.href, text: a.label })]),
        el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: (id === 'cursor' ? 'Opens Cursor' : 'Opens VS Code') + ' with Workplane filled in: confirm Install, then sign in.' })
      );
    } else {
      actionBox.replaceChildren(
        ui.copyField(a.text, { ariaLabel: 'Copy MCP server URL' }),
        el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: 'Add it as a remote MCP server (Streamable HTTP), then sign in when your client asks.' })
      );
    }
    return null;
  }

  // One picker in two labelled groups; picking in one clears the other, so exactly one way is chosen.
  const signInWays = CONNECT_CLIENTS.filter((c) => c.id !== 'orchestrate').map((c) => agentClientById(c.id));
  const chip = (c, label) => [c.id, label, iconSpan(agentClientIconSvg(c), 'tc-agent-client-icon')];
  const first = oauth ? 'claude-code' : '';
  const groups = [];
  const pick = (id, from) => {
    for (const g of groups) if (g !== from) g.element.querySelectorAll('.tc-filter-chip').forEach((n) => { n.classList.remove('is-active'); n.setAttribute('aria-checked', 'false'); n.tabIndex = -1; });
    showWay(id);
    placePane(from);
  };
  const signInGroup = oauth ? ui.filterChips({ label: 'Sign in (recommended)', value: first, options: signInWays.map((c) => chip(c, c.id === 'other' ? 'Other MCP client' : c.name)), onChange: (id) => pick(id, signInGroup) }) : null;
  const keyGroup = canMint ? ui.filterChips({
    label: 'Use a key',
    value: '',
    options: KEY_WAYS.map((w) => chip(agentClientById(w.id === 'orchestrate' ? 'orchestrate' : 'other'), w.name)),
    onChange: (id) => pick(id, keyGroup)
  }) : null;
  if (signInGroup) groups.push(signInGroup);
  if (keyGroup) {
    groups.push(keyGroup);
    keyGroup.element.querySelectorAll('.tc-filter-chip').forEach((n) => { n.classList.remove('is-active'); n.setAttribute('aria-checked', 'false'); });
  }
  if (first) showWay(first);
  else actionBox.hidden = true;
  if (!first && !keyGroup) actionBox.append(el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: 'Pick how you connect. A key way makes its key at once.' }));

  // Live status: is a new sign-in or key use by this person showing up?
  const status = el('div', { class: 'tc-connect-status', role: 'status' }, [el('span', { class: 'tc-agent-dot is-idle', 'aria-hidden': 'true' }), el('span', { text: 'Waiting for your agent…' })]);
  let timer = null;
  let stopped = false;
  const stop = () => { stopped = true; clearTimeout(timer); };
  async function poll(baseline, startedAt) {
    if (stopped) return;
    const open = panel.isConnected && state.activeDrawer === 'connect-ai';
    if (!shouldKeepPolling({ startedAt, open })) {
      if (open) status.replaceChildren(el('span', { class: 'tc-muted-sm', text: 'Stopped checking after 10 minutes. Reopen this panel to check again.' }));
      return;
    }
    try {
      const res = await api('/api/mcp-tokens');
      const tokens = res.tokens || [];
      const firstLook = !lastTokens;
      lastTokens = tokens;
      if (!baseline) baseline = connectionBaseline(tokens, me.user?.email);
      const hit = current ? connectionFor(current, tokens) : null;
      // On first look a past call counts (returning later shows step 3); after that only a new call does.
      if (hit && (firstLook || findNewConnection(baseline, tokens, me.user?.email)?.id === hit.id || !(hit.id in baseline))) {
        setStep(current, 3, formatRelativeTime(hit.lastUsedAt));
        status.textContent = `Connected: ${clientNameOf(current)} used Workplane. Try: ask your agent what needs attention in Workplane.`;
      }
    } catch {
      /* keep waiting */
    }
    timer = setTimeout(() => poll(baseline, startedAt), POLL_INTERVAL_MS);
  }

  // Three stacked accordion sections (ui.collapsibleSection): Sign in open, the others collapsed, each independent.
  // The chosen way's panel (stepper + action) moves into whichever section's chips were picked, and opens it.
  const groupBlock = (title, hint, g, open) => (g ? ui.collapsibleSection({ title, subtitle: hint, open, children: [g.element] }) : null);
  const signInBlock = groupBlock('Sign in (recommended)', 'Your agent signs in through your browser. No key to copy or rotate.', signInGroup, true);
  const keyGroupBlock = groupBlock('Use a key', 'A key in an environment variable or connection, for watsonx Orchestrate, CI and other tools.', keyGroup, !signInGroup);
  const filesBlock = ui.collapsibleSection({
    title: 'Prefer files?',
    subtitle: 'AGENTS.md, MCP config and team skills to add to your repo.',
    children: [el('p', { class: 'tc-muted-sm', style: 'margin:0;' }, ['Download the ', kitLink(), ': AGENTS.md, MCP config and team skills to add to your repo.'])]
  });
  const signInNote = oauth ? el('p', { class: 'tc-muted-sm tc-connect-signin', text: 'Sign in when your agent asks: Workplane opens in your browser, you approve, and there’s no key to copy.' }) : null;
  const pane = el('div', { class: 'tc-connect-pane' }, [stepper, actionBox, signInNote, status]);
  function placePane(g) {
    const block = g === keyGroup ? keyGroupBlock : signInBlock;
    if (!block) return;
    actionBox.hidden = false;
    if (signInNote) signInNote.hidden = g === keyGroup;
    block.setOpen?.(true);
    const body = block.querySelector('.tc-settings-accordion-body') || block;
    if (pane.parentNode !== body) { body.append(pane); pane.classList.remove('is-revealed'); void pane.offsetWidth; pane.classList.add('is-revealed'); }
  }
  placePane(first ? signInGroup : null);
  if (!first && keyGroupBlock && !signInBlock) placePane(keyGroup);
  panel.append(
    el('div', { class: 'tc-settings-section tc-connect-ways' }, [
      el('h3', { class: 'tc-settings-section-title', text: 'How do you want to connect?' }),
      signInBlock,
      keyGroupBlock,
      signInBlock || keyGroupBlock ? null : pane,
      filesBlock
    ])
  );
  // Deep link: preselect a client, which opens its section.
  if (initialClient) {
    const g = KEY_WAYS.some((w) => w.id === initialClient) ? keyGroup : signInGroup;
    const chipEl = g?.element.querySelector(`.tc-filter-chip[data-value="${CSS.escape(initialClient)}"]`);
    if (chipEl) { if (chipEl.getAttribute('aria-checked') === 'true') placePane(g); else chipEl.click(); }
  }
  poll(null, Date.now());
  return { stop };
}


/*
 * Work with AI → Access (N): everything that can reach Workplane over MCP, in one list: signed-in agents (OAuth) and
 * keys. Each row: client, Signed in or Key, owner, access, last active, expiry; Revoke, and Regenerate for keys.
 * Filters: Mine / Everyone (Admins) and All / Agents / Keys. Admins see the policy summary first, linking to
 * Customize → AI.
 */
const REGENERATE_CONFIRM = 'This replaces the key. Any agent using the old key stops working until you give it the new key.';
const REGENERATED_NOTE = 'New key created — put it in WORKPLANE_MCP_TOKEN and restart your agent (the old key no longer works).';

async function renderAccessTab(panel, { admin, onKeysChanged }) {
  const me = state.me || {};
  const meEmail = String(me.user?.email || '').toLowerCase();
  const listEl = el('div', { class: 'tc-access-list', style: 'display:flex;flex-direction:column;gap:0.5rem;' }, [ui.skeletonList({ rows: 2 })]);
  let tokens = [];
  let whose = admin ? 'everyone' : 'mine';
  let kind = 'all';
  const reveal = el('div', { class: 'tc-settings-section', hidden: true });
  function showRegenerated(minted) {
    reveal.replaceChildren(
      ui.notice({ tone: 'warning', title: REGENERATED_NOTE }),
      keyRevealBlock(minted.token, { title: `New key for ${minted.record.label} (shown once)` }),
      el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: 'The prompt hasn’t changed: it reads the key from WORKPLANE_MCP_TOKEN. watsonx Orchestrate: paste the new key into its workplane connection.' })
    );
    reveal.hidden = false;
    reveal.scrollIntoView?.({ block: 'nearest' });
  }
  if (admin) {
    const cfg = state.config || {};
    const writes = Boolean(cfg.agents?.writeEnabled && !cfg.agents?.readOnly);
    const rows = [
      ['Agents can sign in with Workplane', me.mcpOauthEnabled || me.demoMode ? 'On' : 'Off'],
      ['Members can create their own keys', cfg.mcpUserTokensEnabled === false ? 'No' : 'Yes'],
      ['Agents can make changes', writes ? 'On' : 'Off (read-only)']
    ];
    panel.append(el('div', { class: 'tc-access-policy' }, [
      el('dl', { class: 'tc-access-policy-list' }, rows.flatMap(([k, v]) => [el('dt', { text: k }), el('dd', { text: v })])),
      el('button', { type: 'button', class: 'tc-link-btn', onClick: () => openSettingsDrawer('ai'), text: 'Change these settings' })
    ]));
  } else {
    panel.append(el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: 'Your Admins decide what agents can do.' }));
  }
  panel.append(el('p', { class: 'tc-muted-sm tc-access-guide', style: 'margin:0;' }, [accessGuideLink(), ': who does what during a deploy, what each can reach and how to narrow it.']));
  function draw() {
    const active = tokens.filter((t) => t.active);
    onKeysChanged?.(active.length);
    const shown = active.filter((t) => (whose === 'everyone' || String(t.ownerEmail || '').toLowerCase() === meEmail)
      && (kind === 'all' || (kind === 'agents' ? t.source === 'oauth' : t.source !== 'oauth')));
    listEl.textContent = '';
    if (!shown.length) {
      listEl.appendChild(active.length ? ui.emptyState({ text: 'Nothing matches these filters.', compact: true }) : emptyView('mcpKeys', { admin }));
      return;
    }
    const nowMs = Date.now();
    for (const t of shown) {
      const oauthRow = t.source === 'oauth';
      const usedMs = t.lastUsedAt ? Date.parse(t.lastUsedAt) : 0;
      const recent = Boolean(usedMs && nowMs - usedMs < 24 * 60 * 60 * 1000);
      const x = expiryInfo(t.expiresAt, { oauth: oauthRow, warnDays: t.source === 'deploy' ? 30 : 7 });
      const metaText = [
        t.ownerName || t.ownerEmail || (t.source === 'deploy' ? 'Deployment' : ''),
        t.access === 'write' ? 'Read and write' : 'Read-only'
      ].filter(Boolean).join(' · ');
      const canAct = admin || String(t.ownerEmail || '').toLowerCase() === meEmail;
      const confirmNote = el('p', { class: 'tc-muted-sm', role: 'status', hidden: true, style: 'margin:0 0 0.25rem;', text: REGENERATE_CONFIRM });
      const c = agentClientFor(t.lastClientName, t.clientName, t.label);
      // The client's own name only when it isn't one Workplane knows (those show as the tag next to the label).
      const statusText = t.lastUsedAt ? `${c.id === 'other' && t.lastClientName ? `${t.lastClientName} · ` : ''}Last used ${formatRelativeTime(t.lastUsedAt)}` : 'Not used yet';
      const row = listEl.appendChild(ui.keyRow({
        label: t.label,
        client: c.id === 'other' || c.name === t.label ? null : agentClientTag(c),
        tags: [
          el('span', { class: 'tc-tag tc-tag-quiet', title: oauthRow ? 'Signed in with OAuth: short-lived tokens that refresh until the sign-in ends' : 'A static key (tc_mcp_…) in an environment variable or connection', text: oauthRow ? 'Signed in' : 'Key' }),
          t.access === 'write' ? el('span', { class: 'tc-tag tc-tag-blue', title: 'Can take agent actions for its owner', text: 'Write' }) : null
        ],
        prefix: oauthRow ? '' : t.prefix,
        meta: metaText,
        status: { text: statusText, tone: t.lastUsedAt ? (recent ? 'recent' : 'used') : 'idle' },
        expiry: x,
        actions: canAct ? [
          oauthRow || t.source === 'deploy' ? null : ui.confirmButton({
            text: 'Regenerate',
            confirmText: 'Click again to replace the key',
            className: 'tc-btn-subtle tc-btn-xs',
            ariaLabel: `Regenerate ${t.label}. ${REGENERATE_CONFIRM}`,
            onArmChange: (armed) => { confirmNote.hidden = !armed; },
            onConfirm: async () => {
              try {
                const minted = await api(`/api/mcp-tokens/${encodeURIComponent(t.id)}/regenerate`, { method: 'POST', body: '{}' });
                showRegenerated(minted);
                await refresh();
                loadTeam().catch(() => {});
              } catch (err) {
                showError(err);
              }
            }
          }),
          ui.confirmButton({
            text: 'Revoke',
            confirmText: 'Click again to revoke',
            ariaLabel: `Revoke ${t.label}`,
            onConfirm: async () => {
              try {
                // The same route and rules everywhere (Admins any key or sign-in, members their own; audited).
                await api(`/api/mcp-tokens/${encodeURIComponent(t.id)}`, { method: 'DELETE' });
                await refresh();
                loadTeam().catch(() => {});
                showToast(`Revoked ${t.label}`);
              } catch (err) {
                showError(err);
              }
            }
          })
        ] : []
      }));
      row.dataset.key = t.id;
      listEl.appendChild(confirmNote);
    }
  }
  async function refresh() {
    if (!listEl.childElementCount) listEl.append(ui.skeletonList({ rows: 2 }));
    const res = await api('/api/mcp-tokens');
    tokens = res.tokens || [];
    ui.keepView(listEl, draw);
  }
  const filters = el('div', { class: 'tc-access-filters' }, [
    admin ? ui.filterChips({ label: 'Whose', value: whose, options: [['everyone', 'Everyone'], ['mine', 'Mine']], onChange: (v) => { whose = v; draw(); } }).element : null,
    ui.filterChips({ label: 'Type', value: kind, options: [['all', 'All'], ['agents', 'Signed-in agents'], ['keys', 'Keys']], onChange: (v) => { kind = v; draw(); } }).element
  ]);
  panel.append(reveal, filters, listEl);
  await refresh();
  return { refresh };
}

/* 6. Work with AI drawer (460px right panel): three tabs, Skills (Team | Starter inside) | Connect | Access (N).
   Deep links: 'skills', 'team', 'starter' → Skills; 'connect' → Connect ('connect:<client id>', or { client }, opens that
   client's section with it preselected); 'access', 'connected', 'keys', 'tokens' → Access. */
const WAI_DEEP_LINKS = { skills: 'skills', team: 'skills', starter: 'skills', connect: 'connect', access: 'access', connected: 'access', keys: 'access', tokens: 'access' };
function openConnectAiDrawer(initialTab, { openAddSkill = false, initialName = '', client = '' } = {}) {
  let initialClient = String(client || '');
  if (typeof initialTab === 'string' && initialTab.startsWith('connect:')) { initialClient = initialTab.slice(8); initialTab = 'connect'; }
  if (initialClient && !initialTab) initialTab = 'connect';
  const aiOn = state.config?.aiEnabled !== false;
  const admin = isAdmin();
  const canMint = admin || state.config?.mcpUserTokensEnabled !== false;
  if (!aiOn && !admin) {
    showToast('AI features are currently turned off by your Admin.');
    return;
  }
  const setupPrompt = state.me?.agentSetupPrompt || '';
  const kitUrl = state.me?.agentKitUrl || '/api/agent-kit.zip';
  let autoOpenAddSkill = Boolean(openAddSkill);
  let autoSkillName = String(initialName || '');
  if (initialTab === 'team' || initialTab === 'starter') state.skillsTab = initialTab;
  openDrawer('connect-ai', 'Work with AI', 'Team skills, connecting your agent, and who has access', 460, (body) => {
    const views = [admin ? 'skills' : null, 'connect', 'access'];
    const live = views.filter(Boolean);
    const wanted = autoOpenAddSkill ? 'skills' : WAI_DEEP_LINKS[initialTab] || initialTab;
    let view = live.includes(wanted) ? wanted : live[0];
    let accessCount = null;
    const labels = { skills: 'Skills', connect: 'Connect', access: 'Access' };
    const panel = el('div', { class: 'tc-settings-panel' });
    const labelFor = (key) => (key === 'access' && accessCount !== null ? `Access (${accessCount})` : labels[key]);
    const switcher = ui.tabs({ variant: 'tabs', label: 'Work with AI', value: view, panel, items: live.map((key) => ({ key, label: labelFor(key) })), onChange: (key) => go(key) });
    const setCount = (n) => { accessCount = n; switcher.setLabel('access', labelFor('access')); };
    let connectCtl = null;
    function go(key) {
      if (key === view) return;
      view = key;
      renderPanel();
      panel.closest('.tc-drawer-body')?.scrollTo({ top: 0 });
    }
    function renderPanel() {
      connectCtl?.stop?.();
      connectCtl = null;
      switcher.select(view, { silent: true });
      panel.textContent = '';
      if (view === 'skills') {
        const openAdd = autoOpenAddSkill;
        const presetName = autoSkillName;
        autoOpenAddSkill = false;
        autoSkillName = '';
        renderSkillsTab(panel, renderPanel, () => state.activeDrawer === 'connect-ai' && view === 'skills', { openAdd, initialName: presetName }).catch((e) => showError(e));
        return;
      }
      if (view === 'connect') {
        const presetClient = initialClient;
        initialClient = '';
        renderConnectTab(panel, { canMint, setupPrompt, kitUrl, initialClient: presetClient, onKeysChanged: () => api('/api/mcp-tokens').then((r) => setCount((r.tokens || []).filter((t) => t.active).length)).catch(() => {}), onSeeAccess: () => switcher.select('access', { focus: true }) })
          .then((ctl) => { connectCtl = ctl; })
          .catch((e) => showError(e));
        return;
      }
      renderAccessTab(panel, { admin, onKeysChanged: setCount }).catch((e) => showError(e));
    }
    body.append(switcher.element, panel);
    renderPanel();
    api('/api/mcp-tokens').then((res) => setCount((res.tokens || []).filter((t) => t.active).length)).catch(() => {});
  });
}

/* 6b. Unified Apps Drawer (460px right panel — checkmarks/pins + Admin Included/Available/Excluded + custom add) */
function openAppsDrawer(initialTab = 'ibm', { category: initialCategory = 'all' } = {}) {
  const admin = isAdmin();
  openDrawer(
    'apps',
    admin ? 'Manage team apps' : 'Customize your apps',
    admin
      ? 'Turn apps on for the team and choose who sees them'
      : 'Choose which available IBM Cloud apps show on your Home',
    460,
    (body) => {
      let query = '';
      // The app icons on a starter tile open this with that use case's chip picked.
      let category = initialCategory;
      // Two tabs, like the catalog and Skills panels: IBM Cloud apps (the bundled set) and the team's Custom apps.
      let tab = initialTab === 'custom' ? 'custom' : 'ibm';
      let editingId = null;
      const wanted = new Map(); // visibility picked in this panel and not sent yet, by app id
      const cardSync = new Map(); // updates one admin card in place, by app id
      let sendingVisibility = false;
      const appsLocked = admin && policyLocked('apps');
      const readOnly = repoReadOnly() || appsLocked;
      const isCustomApp = (a) => String(a.id || '').startsWith('custom-');
      const tabs = ui.tabs({
        label: 'App sets',
        value: tab,
        items: [{ key: 'ibm', label: 'IBM Cloud apps' }, { key: 'custom', label: 'Custom apps' }],
        onChange: (key) => {
          tab = key;
          query = '';
          searchIn.value = '';
          showTab();
        }
      });
      function drawTabs() {
        const customCount = (state.config?.apps || []).filter((a) => isCustomApp(a) && (admin || normalizeVisibility(a.visibility) !== 'excluded')).length;
        tabs.setLabel('custom', `Custom apps (${customCount})`);
        tabs.select(tab, { silent: true });
      }
      const searchIn = el('input', { type: 'search', class: 'tc-input', placeholder: 'Search IBM Cloud & SaaS apps...' });
      const chipSlot = el('div');
      const bulkSlot = el('div', { class: 'tc-apps-bulk' });
      const isOn = (a) => normalizeVisibility(a.visibility) !== 'excluded';
      /** The picked use case's apps in order of use: the same list its Home tile shows and counts. */
      const useCaseOrder = () => starterSets(state.config?.apps || []).find((set) => set.category === category)?.apps || null;
      const inUseCase = (a) => (useCaseOrder() ? useCaseOrder().includes(a.id) : matchesCategory(a, category));
      /** Use case order first, then A to Z. */
      function sortForUseCase(list) {
        const order = new Map((useCaseOrder() || []).map((id, i) => [id, i]));
        const rank = (a) => order.get(a.id) ?? Infinity;
        return [...list].sort((x, y) => (rank(x) === rank(y) ? x.name.localeCompare(y.name, undefined, { sensitivity: 'base', numeric: true }) : rank(x) - rank(y)));
      }
      /** Admins: Add all (one use case at a time) and Clear all (every app, back to an empty Home), each with Undo. */
      function drawBulk() {
        bulkSlot.replaceChildren();
        bulkSlot.hidden = !admin || readOnly || tab === 'custom';
        if (bulkSlot.hidden) return;
        const all = state.config?.apps || [];
        const busy = isInFlight('app-set');
        const redraw = () => { drawTabs(); syncCards(); };
        const scope = category === 'all' ? [] : sortForUseCase(all.filter((a) => !isCustomApp(a) && inUseCase(a)));
        const off = scope.filter((a) => normalizeVisibility(a.visibility) !== 'included');
        const on = all.filter(isOn);
        const label = APP_CATEGORY_LABELS[category] || '';
        if (scope.length) {
          bulkSlot.append(el('button', {
            type: 'button', class: 'tc-btn-subtle tc-btn-sm',
            text: off.length ? 'Add all' : 'All added', disabled: busy || !off.length,
            title: `Show every ${label} app to the whole team`,
            onClick: () => saveAppsWithUndo(withAppsAdded(all, scope.map((a) => a.id)), `Added ${off.length} ${label} ${off.length === 1 ? 'app' : 'apps'}`, redraw)
          }));
        }
        bulkSlot.append(el('button', {
          type: 'button', class: 'tc-apps-clear', text: 'Clear all', disabled: busy || !on.length,
          title: 'Turn every app off for the team, custom apps included',
          onClick: () => saveAppsWithUndo(all.map((a) => ({ ...a, visibility: 'excluded' })), `Cleared ${on.length} ${on.length === 1 ? 'app' : 'apps'}`, redraw)
        }));
      }
      function drawChips() {
        const visible = (state.config?.apps || []).filter((a) => admin || normalizeVisibility(a.visibility) !== 'excluded');
        const chips = createFilterChips({
          items: visible,
          value: category,
          label: 'Filter apps by use case or role',
          onChange: (v) => {
            category = v;
            drawList();
          }
        });
        category = chips.value;
        chipSlot.replaceChildren(chips.element);
      }
      const infoBanner = el('div', {
        class: 'tc-muted-sm',
        text: admin
          ? 'Turn an app on to make it part of the team’s apps, then choose Show to everyone or Members can add it. Off apps stay hidden.'
          : 'Turn on Show on my Home for the apps you use. Every app opens directly in IBM Cloud.'
      });
      const listWrap = el('div', { style: 'display:flex;flex-direction:column;gap:0.65rem;' });

      function isPinnedOnHome(appItem, pinnedSet) {
        const vis = normalizeVisibility(appItem.visibility);
        if (vis === 'included') return true;
        if (vis === 'available') return pinnedSet.has(appItem.id);
        return false;
      }

      /** Add an Available app to (or remove it from) your own Home: the tile shows at once; the save runs behind it. */
      function setPersonalPin(appItem, pinned) {
        const nextSet = new Set(state.userOptionalApps || []);
        if (pinned) nextSet.add(appItem.id);
        else nextSet.delete(appItem.id);
        const draw = () => {
          renderApps();
          drawList();
        };
        return optimistic({
          key: `app-pin:${appItem.id}`,
          apply: () => {
            const before = state.userOptionalApps;
            state.userOptionalApps = Array.from(nextSet);
            draw();
            return () => {
              state.userOptionalApps = before;
              draw();
            };
          },
          request: () => api('/api/me/app-prefs', { method: 'PUT', body: JSON.stringify({ optionalAppIds: Array.from(nextSet) }) }),
          reconcile: (resp) => {
            state.userOptionalApps = resp.optionalAppIds || [];
            draw();
          }
        });
      }

      /** What an app is set to, counting a choice made here that is still being saved. */
      const visibilityOf = (a) => wanted.get(a.id) || normalizeVisibility(a.visibility);

      /** Bring every card up to date without rebuilding the list, so switches and options animate and the scroll stays. */
      function syncCards() {
        drawBulk();
        for (const sync of cardSync.values()) sync();
      }

      /**
       * Included / Available / Excluded for the whole team (a console setting, so it may go to the repo). The card
       * changes at once. Saves go one at a time, each with every choice made since the last one, so quick clicks never
       * overwrite each other.
       */
      function setTeamVisibility(appItem, nextVis) {
        wanted.set(appItem.id, nextVis);
        syncCards();
        if (!sendingVisibility) sendVisibility();
      }
      function sendVisibility() {
        sendingVisibility = wanted.size > 0;
        if (!sendingVisibility) return;
        if (isInFlight('app-set')) {
          Promise.all([...pendingSaves]).then(sendVisibility);
          return;
        }
        const batch = new Map(wanted);
        wanted.clear();
        const apps = (state.config?.apps || []).map((a) => (batch.has(a.id) ? { ...a, visibility: batch.get(a.id) } : a));
        saveConfigPatch({ apps }, { redraw: syncCards, key: 'app-set' }).then(() => {
          syncCards();
          sendVisibility();
        });
      }

      // Redraws keep the panel where it was (scroll and focus): an app toggled mid-list stays put.
      function drawList(animateFlip = false) {
        ui.keepView(listWrap, () => drawListNow(animateFlip));
      }
      function drawListNow(animateFlip) {
        const prevRects = new Map();
        if (animateFlip && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          for (const node of listWrap.querySelectorAll('.tc-app-picker-card[data-app-id]')) {
            prevRects.set(node.getAttribute('data-app-id'), node.getBoundingClientRect().top);
          }
        }
        drawBulk();
        cardSync.clear();
        listWrap.textContent = '';
        const q = query.trim().toLowerCase();
        const pinnedSet = new Set(state.userOptionalApps || []);
        const found = (state.config?.apps || [])
          .filter((a) => {
            if (!admin && normalizeVisibility(a.visibility) === 'excluded') return false;
            if ((tab === 'custom') !== isCustomApp(a)) return false;
            if (tab === 'ibm' && !inUseCase(a)) return false;
            if (!q) return true;
            return `${a.name} ${a.description} ${a.url}`.toLowerCase().includes(q);
          });
        // In order of use for a picked use case, otherwise A to Z. An app never moves when it's switched on or off.
        // Custom apps keep the team's order.
        const apps = tab === 'custom' ? found : sortForUseCase(found);

        if (customHeadBtn) customHeadBtn.hidden = readOnly || (tab === 'custom' && !q && !apps.length);
        if (!apps.length) {
          listWrap.appendChild(tab === 'custom'
            ? emptyView('customApps', { query: q }, admin && !readOnly && !q ? () => openCustomForm() : null)
            : emptyView('appsNoMatch', { query: q }));
          return;
        }
        const customIds = (state.config?.apps || []).filter(isCustomApp).map((a) => a.id);

        for (const appItem of apps) {
          const vis = visibilityOf(appItem);
          const onHome = isPinnedOnHome(appItem, pinnedSet);
          const iconBox = el('span', { class: 'tc-app-icon-box' }, [createAppIconElement(appItem)]);

          const actionsWrap = el('div', { class: 'tc-app-picker-actions' });
          if (!admin && vis === 'available') {
            // Members add Available apps to their own Home with one obvious toggle (never "pin"): + to add, ✓ when on.
            const pinBtn = el('button', {
              type: 'button',
              class: `tc-pin-check tc-home-toggle ${onHome ? 'is-checked' : ''}`,
              'aria-pressed': String(onHome),
              'aria-label': onHome ? `Remove ${appItem.name} from my apps` : `Add ${appItem.name} to my apps`,
              title: onHome ? `Remove ${appItem.name} from my apps` : `Add ${appItem.name} to my apps`,
              disabled: isInFlight(`app-pin:${appItem.id}`),
              onClick: () => setPersonalPin(appItem, !onHome)
            });
            const mark = el('span', { class: 'tc-home-toggle-mark', 'aria-hidden': 'true' });
            if (onHome) mark.innerHTML = UI_ICONS.check;
            else mark.textContent = '+';
            pinBtn.append(mark, el('span', { text: onHome ? 'On my Home' : 'Show on my Home' }));
            actionsWrap.appendChild(pinBtn);
          }
          actionsWrap.appendChild(
            createExternalLink(appItem.url, 'Open ↗', {
              className: 'tc-btn-subtle tc-btn-xs',
              title: `Open ${appItem.name}`
            })
          );

          const card = el('div', {
            class: `tc-app-picker-card is-${vis} ${onHome ? 'is-on-home' : ''}`,
            'data-app-id': appItem.id
          }, [
            el('div', { class: 'tc-app-picker-top' }, [
              el('div', { class: 'tc-app-picker-ident' }, [
                iconBox,
                el('div', { style: 'min-width:0;flex:1;' }, [
                  el('div', { class: 'tc-app-title-row' }, [
                    el('strong', { style: 'font-size:0.86rem;', text: appItem.name }),
                    appItem.badge ? el('span', { class: 'tc-badge-new', text: appItem.badge }) : null
                  ]),
                  el('div', { class: 'tc-app-desc', text: appItem.description || appItem.url })
                ])
              ]),
              actionsWrap
            ])
          ]);

          if (admin) {
            // One on/off toggle per app (off = Excluded). When on, two options: Show to everyone (Included, the default)
            // or Members can add it (Available). Maps 1:1 to the stored visibility values.
            const on = vis !== 'excluded';
            const sw = ui.switchField({
              label: 'Include in team’s apps',
              checked: on,
              disabled: readOnly,
              badge: appsLocked ? policyLockBadge('apps') : null,
              onChange: (checked) => setTeamVisibility(appItem, checked ? 'included' : 'excluded')
            });
            sw.input.setAttribute('aria-label', `${appItem.name}: include in team’s apps`);
            const radioName = `tc-app-vis-${appItem.id}`;
            const opt = (val, text, help) => el('label', { class: 'tc-app-vis-opt' }, [
              el('input', { type: 'radio', name: radioName, value: val, checked: vis === val, disabled: readOnly, onChange: () => setTeamVisibility(appItem, val) }),
              el('span', { class: 'tc-app-vis-opt-text' }, [el('span', { text }), el('span', { class: 'tc-muted-sm', text: help })])
            ]);
            // Always there, hidden while the app is off, so switching it on and off can slide it open and closed.
            const visOpts = el('div', { class: 'tc-app-vis-reveal', hidden: !on }, [
              el('fieldset', { class: 'tc-app-vis-opts' }, [
                el('legend', { class: 'tc-sr-only', text: `Who sees ${appItem.name}` }),
                opt('included', 'Show to everyone', 'Appears on everyone’s Home'),
                opt('available', 'Members can add it', 'Members can add it to their own Home')
              ])
            ]);
            const seg = el('div', { class: 'tc-app-vis' }, [
              sw,
              visOpts
            ]);
            let shown = vis;
            cardSync.set(appItem.id, () => {
              const now = (state.config?.apps || []).find((a) => a.id === appItem.id);
              if (!now) return;
              const next = visibilityOf(now);
              const nowOn = next !== 'excluded';
              sw.input.checked = nowOn;
              if (nowOn) for (const radio of visOpts.querySelectorAll('input')) radio.checked = radio.value === next;
              if (next === shown) return;
              const wasOn = shown !== 'excluded';
              shown = next;
              card.classList.remove('is-included', 'is-available', 'is-excluded');
              card.classList.add(`is-${next}`);
              card.classList.toggle('is-on-home', isPinnedOnHome({ ...now, visibility: next }, new Set(state.userOptionalApps || [])));
              if (wasOn !== nowOn) ui.reveal(visOpts, nowOn, { duration: 240 });
            });
            const isCustom = appItem.id.startsWith('custom-');
            const pos = customIds.indexOf(appItem.id);
            const removeApp = () => {
              const nextApps = (state.config?.apps || []).filter((a) => a.id !== appItem.id);
              saveConfigPatch({ apps: nextApps }, { redraw: () => (drawTabs(), drawList()), key: `app-vis:${appItem.id}`, saved: `Removed ${appItem.name}` });
            };
            // Custom apps: Edit, then ⋯ (open the status feed, remove), then Move up / Move down at the right end.
            const customTools = isCustom && !readOnly
              ? [
                  el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs', text: 'Edit', 'aria-label': `Edit ${appItem.name}`, onClick: () => openCustomForm(appItem) }),
                  ui.overflowMenu({
                    label: `More actions for ${appItem.name}`,
                    items: [
                      { text: 'Remove app', danger: true, confirmText: 'Click again to remove', disabled: isInFlight(`app-vis:${appItem.id}`), onSelect: removeApp }
                    ]
                  })
                ]
              : [];
            const customOrder = isCustom && !readOnly && customIds.length > 1
              ? ui.reorderControls({ before: dragHandle(appItem.name), label: appItem.name, index: pos, total: customIds.length, disabled: isInFlight('app-order-custom'), onMove: (d) => moveCustom(appItem.id, d) })
              : null;
            const footerRow = el('div', { class: 'tc-app-picker-footer' }, [
              el('div', { class: 'tc-app-picker-seg' }, [seg]),
              ...customTools,
              customOrder
            ]);
            card.appendChild(footerRow);
          }

          listWrap.appendChild(card);
        }

        if (prevRects.size > 0) {
          const moved = [];
          for (const node of listWrap.querySelectorAll('.tc-app-picker-card[data-app-id]')) {
            const id = node.getAttribute('data-app-id');
            if (!prevRects.has(id)) continue;
            const deltaY = prevRects.get(id) - node.getBoundingClientRect().top;
            if (Math.abs(deltaY) > 1) {
              node.style.transition = 'none';
              node.style.transform = `translateY(${deltaY}px)`;
              moved.push(node);
            }
          }
          if (moved.length) {
            listWrap.offsetHeight;
            requestAnimationFrame(() => {
              for (const node of moved) {
                node.style.transition = 'transform 280ms cubic-bezier(0.22, 1, 0.36, 1)';
                node.style.transform = '';
                node.addEventListener('transitionend', () => {
                  node.style.transition = '';
                }, { once: true });
              }
            });
          }
        }
      }

      searchIn.addEventListener('input', () => {
        query = searchIn.value;
        drawList();
      });

      let customSection = null;
      let openCustomForm = () => {};
      let closeCustomFormRef = null;
      let customHeadBtn = null;
      const readOnlyNote = admin && readOnly ? repoReadOnlyNotice() : null;
      /** Move a custom app up or down among the custom apps (a team setting, so it may go to the repo). */
      function moveCustom(id, dir) {
        const apps = [...(state.config?.apps || [])];
        const idxs = apps.map((a, i) => (isCustomApp(a) ? i : -1)).filter((i) => i >= 0);
        const at = idxs.findIndex((i) => apps[i].id === id);
        const to = at + dir;
        if (at < 0 || to < 0 || to >= idxs.length) return;
        [apps[idxs[at]], apps[idxs[to]]] = [apps[idxs[to]], apps[idxs[at]]];
        saveConfigPatch({ apps }, { redraw: () => drawList(true), key: 'app-order-custom', saved: 'Custom app order saved for everyone' });
      }

      if (admin) {
        customSection = el('div', { class: 'tc-custom-apps' });
        if (readOnlyNote) customSection.append(readOnlyNote);
        // One clear secondary action in the list header; the empty state offers it as its primary action instead.
        const toggleCustomBtn = ui.headerButton({ text: '+ Add custom app' });
        customHeadBtn = toggleCustomBtn;
        const listHead = ui.sectionHeader({ title: 'Custom apps', actions: [toggleCustomBtn] });
        listHead.classList.add('tc-custom-apps-head');

        const fid = (n) => `tc-custom-app-${n}`;
        const field = (id, label, input, help = '') => {
          input.id = id;
          const helpNode = help ? el('p', { class: 'tc-field-note', id: `${id}-help`, text: help }) : null;
          if (helpNode) input.setAttribute('aria-describedby', helpNode.id);
          return el('div', { class: 'tc-field' }, [el('label', { class: 'tc-label', for: id, text: label }), input, helpNode]);
        };
        const customForm = el('form', { class: 'tc-custom-app-form', hidden: true, novalidate: true });
        const nameIn = el('input', { type: 'text', class: 'tc-input', maxlength: 60, required: true });
        const descIn = el('input', { type: 'text', class: 'tc-input', maxlength: 100 });
        const nameError = el('p', { class: 'tc-field-note is-blocking', id: `${fid('name')}-error`, hidden: true, text: 'Enter a name for the app.' });
        const urlIn = el('input', { type: 'url', class: 'tc-input', placeholder: 'https://tools.example.com', required: true });
        const urlError = el('p', { class: 'tc-field-note is-blocking', id: `${fid('url')}-error`, hidden: true, text: 'Enter a link that starts with https://' });
        const previewSlot = el('div', { class: 'tc-link-preview-slot' });
        const preview = linkPreviewer(previewSlot, {
          fallbackIcon: () => createAppIconElement({ icon: iconIn.value || DEFAULT_CUSTOM_ICON }),
          onResult: (r) => {
            if (r.ok && r.name && !nameIn.value.trim()) nameIn.value = r.name.slice(0, 60);
            else if (!r.ok && !nameIn.value.trim() && r.hostname) nameIn.value = r.hostname.slice(0, 60);
            if (r.description && !descIn.value.trim()) descIn.value = r.description.slice(0, 100);
          }
        });
        urlIn.addEventListener('paste', () => setTimeout(() => preview.run(urlIn.value), 0));
        urlIn.addEventListener('input', () => { urlError.hidden = true; urlIn.removeAttribute('aria-invalid'); });
        const iconIn = createIconPicker({ label: 'Icon' });
        const visIn = el('select', { class: 'tc-select' }, [
          el('option', { value: 'included', text: 'Show to everyone' }),
          el('option', { value: 'available', text: 'Members can add it' }),
          el('option', { value: 'excluded', text: 'Off (hidden)' })
        ]);
        const badgeIn = el('input', { type: 'text', class: 'tc-input', maxlength: 12 });
        const catBoxes = Object.entries(APP_CATEGORY_LABELS).map(([id, text]) =>
          el('label', { class: 'tc-cat-check' }, [el('input', { type: 'checkbox', value: id }), el('span', { text })])
        );
        const catField = el('fieldset', { class: 'tc-cat-fieldset' }, [el('legend', { class: 'tc-label', text: 'Use cases' }), ...catBoxes]);
        const moreOpts = ui.disclosure({
          className: 'tc-settings-details',
          bodyClass: 'tc-settings-details-body',
          head: [el('span', { text: 'More options' })],
          body: [
            field(fid('badge'), 'Badge (optional)', badgeIn, 'A short tag on the tile, like New.'),
            catField
          ]
        });
        const closeCustomForm = (focus = true) => {
          customForm.hidden = true;
          nameError.hidden = true;
          listHead.hidden = false;
          listWrap.hidden = false;
          customForm.reset();
          urlError.hidden = true;
          urlIn.removeAttribute('aria-invalid');
          editingId = null;
          preview.clear();
          drawList();
          if (focus) (toggleCustomBtn.hidden ? listWrap.querySelector('button') : toggleCustomBtn)?.focus();
        };
        closeCustomFormRef = closeCustomForm;
        const cancelCustomBtn = el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-sm', text: 'Cancel', onClick: () => closeCustomForm() });
        const formTitle = el('h3', { class: 'tc-settings-section-title', text: 'Add custom app' });
        const formSubmit = el('button', { type: 'submit', class: 'tc-pill-cta tc-btn-sm', text: 'Add app' });
        const deleteSlot = el('div', { class: 'tc-btn-group' });
        customForm.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); closeCustomForm(); } });

        /** Open the form empty (add) or filled in from an app (edit). It takes the list's place while open. */
        openCustomForm = (appItem = null) => {
          customForm.reset();
          iconIn.value = DEFAULT_CUSTOM_ICON;
          preview.clear();
          editingId = appItem?.id || null;
          formTitle.textContent = appItem ? `Edit ${appItem.name}` : 'Add custom app';
          formSubmit.textContent = appItem ? 'Save' : 'Add app';
          deleteSlot.replaceChildren();
          if (appItem) {
            nameIn.value = appItem.name || '';
            descIn.value = appItem.description || '';
            urlIn.value = appItem.url || '';
            iconIn.value = appItem.icon || DEFAULT_CUSTOM_ICON;
            visIn.value = normalizeVisibility(appItem.visibility);
            badgeIn.value = appItem.badge || '';
            preview.showSaved(appItem);
            for (const b of catBoxes) {
              const input = b.querySelector('input');
              input.checked = (appItem.categories || []).includes(input.value);
            }
            deleteSlot.append(ui.confirmButton({
              text: 'Delete',
              confirmText: 'Click again to delete',
              className: 'tc-btn-subtle tc-btn-sm tc-btn-danger',
              ariaLabel: `Delete ${appItem.name}`,
              onConfirm: () => {
                const nextApps = (state.config?.apps || []).filter((a) => a.id !== appItem.id);
                saveConfigPatch({ apps: nextApps }, { redraw: () => (drawTabs(), drawList()), key: `app-vis:${appItem.id}`, saved: `Removed ${appItem.name}` })
                  .then((r) => { if (r.ok) closeCustomForm(); });
              }
            }));
          }
          customForm.hidden = false;
          listHead.hidden = true;
          listWrap.hidden = true;
          searchIn.hidden = true;
          customForm.scrollIntoView({ block: 'nearest' });
          urlIn.focus();
        };
        toggleCustomBtn.addEventListener('click', () => openCustomForm());

        customForm.append(
          formTitle,
          el('div', { class: 'tc-field' }, [
            el('label', { class: 'tc-label', for: fid('url'), text: 'URL' }),
            Object.assign(urlIn, { id: fid('url') }),
            el('p', { class: 'tc-field-note', id: `${fid('url')}-help`, text: 'https link to the app — we’ll fill in the name and icon.' }),
            urlError
          ]),
          previewSlot,
          field(fid('name'), 'Name', nameIn),
          nameError,
          field(fid('desc'), 'Description (optional)', descIn),
          iconIn,
          field(fid('vis'), 'Who can see it', visIn),
          moreOpts,
          ui.actionRow({ start: [formSubmit, cancelCustomBtn], end: [deleteSlot] })
        );
        urlIn.setAttribute('aria-describedby', `${fid('url')}-help ${fid('url')}-error`);
        customForm.addEventListener('submit', (e) => {
          e.preventDefault();
          const url = urlIn.value.trim();
          if (!/^https:\/\/\S+/i.test(url)) {
            urlError.hidden = false;
            urlIn.setAttribute('aria-invalid', 'true');
            urlIn.focus();
            return;
          }
          if (!nameIn.value.trim()) {
            nameIn.setAttribute('aria-invalid', 'true');
            nameIn.setAttribute('aria-describedby', nameError.id);
            nameError.hidden = false;
            nameIn.focus();
            return;
          }
          nameIn.removeAttribute('aria-invalid');
          nameError.hidden = true;
          const fields = {
            name: nameIn.value.trim(),
            description: descIn.value.trim(),
            url,
            icon: iconIn.value || DEFAULT_CUSTOM_ICON,
            iconId: preview.iconId || undefined,
            badge: badgeIn.value.trim(),
            visibility: visIn.value,
            categories: catBoxes.map((b) => b.querySelector('input')).filter((i) => i.checked).map((i) => i.value)
          };
          const current = state.config?.apps || [];
          const editing = editingId;
          const nextApps = editing
            ? current.map((a) => (a.id === editing ? { ...a, ...fields } : a))
            : [...current, { id: `custom-${Date.now()}`, ...fields }];
          saveConfigPatch(
            { apps: nextApps },
            { redraw: () => (drawTabs(), drawChips(), drawList()), control: formSubmit, key: 'app-add', saved: editing ? `Saved ${fields.name}` : `Added ${fields.name}` }
          ).then((r) => {
            // The form stays filled in if the save failed, so the Admin can fix it and retry.
            if (r.ok) closeCustomForm();
          });
        });
        customSection.append(listHead, customForm);
        toggleCustomBtn.hidden = readOnly;
        if (appsLocked) body.append(policyLockBadge('apps'));
        body.append(tabs.element, infoBanner, customSection, searchIn, chipSlot, bulkSlot, listWrap);
      } else {
        if (appsLocked) body.append(policyLockBadge('apps'));
        body.append(tabs.element, infoBanner, searchIn, chipSlot, bulkSlot, listWrap);
      }

      function showTab() {
        drawTabs();
        const custom = tab === 'custom';
        chipSlot.hidden = custom;
        // Search only when the list is long enough to need it (6 or more); an empty Custom tab shows its empty state.
        const tabCount = (state.config?.apps || []).filter((a) => isCustomApp(a) === custom && (admin || normalizeVisibility(a.visibility) !== 'excluded')).length;
        searchIn.hidden = tabCount < 6;
        if (customSection) customSection.hidden = !custom;
        if (closeCustomFormRef && !custom) closeCustomFormRef(false);
        listWrap.hidden = false;
        if (readOnlyNote) readOnlyNote.hidden = !custom;
        searchIn.placeholder = custom ? 'Search custom apps...' : 'Search IBM Cloud & SaaS apps...';
        infoBanner.textContent = custom
          ? admin
            ? 'Your team’s own tools: any https:// link. Turn one on and choose who sees it.'
            : 'Tools your Admins added. Turn on Show on my Home for the ones you use.'
          : admin
            ? 'Turn an app on to make it part of the team’s apps, then choose Show to everyone or Members can add it. Off apps stay hidden.'
            : 'Turn on Show on my Home for the apps you use. Every app opens directly in IBM Cloud.';
        drawList();
      }

      drawChips();
      showTab();
    }
  );
}

/* 7. Profile, IBM Cloud Account, CLI Reference & Log Out Drawer */
/* About Workplane (Account → About, or the footer): version, the independence statement, third-party licences,
   accessibility, support and security. Kept out of the always-visible page. */
const REPO_BLOB = 'https://github.com/bp-brendan/enterprise-vibes/blob/main';
function openAboutDrawer() {
  openDrawer('about', 'About Workplane', state.version ? `Version ${state.version}` : '', 460, (body) => {
    const link = (path, text) => createExternalLink(`${REPO_BLOB}/${path}`, text, { className: 'tc-link-inline' });
    body.append(
      el('div', { class: 'tc-settings-section' }, [
        el('h3', { class: 'tc-settings-section-title', text: 'Independent product' }),
        el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: 'Workplane is an independent product by Quo Vadimus, not affiliated with or endorsed by IBM. IBM, IBM Cloud, watsonx and Carbon are trademarks of IBM.' })
      ]),
      el('div', { class: 'tc-settings-section' }, [
        el('h3', { class: 'tc-settings-section-title', text: 'Third-party licences' }),
        el('ul', { class: 'tc-about-list' }, [
          el('li', {}, ['Fonts: SIL Open Font License 1.1 (', link('team-console-app/public/fonts/NOTICE.md', 'font notice'), ')']),
          el('li', {}, ['Icons: Carbon icons, Apache-2.0 (', link('team-console-app/public/icons/NOTICE.md', 'icon notice'), ')'])
        ])
      ]),
      el('div', { class: 'tc-settings-section' }, [
        el('h3', { class: 'tc-settings-section-title', text: 'Accessibility, support and security' }),
        el('ul', { class: 'tc-about-list' }, [
          el('li', {}, [link('docs/accessibility.md', 'Accessibility statement'), ': WCAG 2.2 AA, with selected AAA']),
          el('li', {}, [link('docs/support.md', 'Support'), ' and ', link('SECURITY.md', 'security policy')]),
          el('li', {}, ['Email ', el('a', { href: 'mailto:support@brendanfitzpatrick.club', text: 'support@brendanfitzpatrick.club' })])
        ])
      ])
    );
  });
}

/* Profile sections remember which are open for this browser session. */
const PROFILE_OPEN_KEY = 'tc-profile-open';
function profileOpenState() {
  try { return JSON.parse(sessionStorage.getItem(PROFILE_OPEN_KEY) || '{}') || {}; } catch { return {}; }
}

/** Whether this Workplane signs people in with passkeys (SIGNIN_METHOD), not App ID. */
const byPasskey = () => state.me?.signinMethod === 'passkey';

/** `open`: a section to open and go to, such as 'passkeys'. */
function openProfileDrawer({ open: openAt = '' } = {}) {
  const me = state.me || {};
  const user = me.user || {};
  const region = me.region || 'us-south';
  const rgFlag = me.resourceGroupId ? ` -g ${me.resourceGroupId}` : '';

  openDrawer('profile', user.name || 'Your profile', user.email || '', 460, (body) => {
    const methodLabel =
      user.method === 'demo-mode' || me.demoMode
        ? 'local demo mode'
        : user.method === 'saml'
          ? 'company SSO (SAML 2.0)'
          : user.method === 'passkey'
            ? 'a passkey'
            : 'IBM Cloud App ID';

    // Header: avatar (photo or initials) with Change under it, then the name (+ Admin tag) and email on its own line.
    // The avatar editor saves as soon as a file is picked, so nothing in this drawer can hold unsaved edits.
    const profileAvatarEditor = el('div', { class: 'tc-list-box', id: 'tc-profile-avatar-editor', hidden: true });
    const changeBtn = ui.toggleButton({
      labels: ['Change', 'Change'],
      controls: 'tc-profile-avatar-editor',
      className: 'tc-btn-subtle tc-btn-xs tc-profile-change-photo',
      onToggle: (open) => {
        if (!open) { profileAvatarEditor.hidden = true; return; }
        renderInlineAvatarEditor(profileAvatarEditor, user.avatarUrl || '', async () => {
          await loadWorkspace();
          openProfileDrawer();
        });
        profileAvatarEditor.querySelector('input[type="file"]')?.focus();
      }
    });
    // The visible word starts the name (WCAG 2.5.3). The editor's own Close keeps the toggle in step.
    changeBtn.setAttribute('aria-label', 'Change your photo');
    profileAvatarEditor.addEventListener('click', () => setTimeout(() => changeBtn.setExpanded(!profileAvatarEditor.hidden), 0));
    const titleEl = $('tc-drawer-title');
    titleEl.closest('.tc-drawer-head')?.prepend(
      el('div', { class: 'tc-profile-head-avatar' }, [
        createAvatarElement({ name: user.name, email: user.email, initials: user.initials, avatarUrl: user.avatarUrl || '', size: 'lg' }),
        changeBtn
      ])
    );
    if (isAdmin()) titleEl.append(' ', el('span', { class: 'tc-tag tc-tag-green tc-profile-admin-tag', text: 'Admin' }));

    // Every body section is a collapsibleSection; empty ones are left out. Open state lives in sessionStorage.
    const openState = profileOpenState();
    if (openAt) openState[openAt] = true;
    const section = (id, title, children, defaultOpen = false) => {
      const kids = children.filter(Boolean);
      if (!kids.length) return null;
      return ui.collapsibleSection({
        title,
        id: `tc-profile-${id}`,
        open: openState[id] ?? defaultOpen,
        children: kids,
        onToggle: (open) => {
          openState[id] = open;
          try { sessionStorage.setItem(PROFILE_OPEN_KEY, JSON.stringify(openState)); } catch { /* private mode */ }
        }
      });
    };
    const labelled = (label, node) => el('div', {}, [el('div', { class: 'tc-muted-sm', text: label }), node]);

    // Account: how you signed in, the demo role switch, Log out and (Admins) Sign everyone out.
    const logoutBtn = el('button', {
      type: 'button',
      class: 'tc-btn-subtle tc-btn-danger',
      text: 'Log out',
      onClick: async () => {
        try {
          await api(me.logoutUrl || '/auth/logout', { method: 'POST' });
        } catch {
          // ignore if session already cleared
        }
        closeOverlays();
        if (me.demoMode) {
          showToast('Signed out of local demo session');
        } else {
          window.location.href = me.loginUrl || '/auth/login';
        }
      }
    });
    // Admins: end every session (for example after a lost laptop). Ordinary Log out ends only this one.
    const signOutAllBtn = isRealAdmin() && !me.demoMode
      ? ui.confirmButton({
          text: 'Sign everyone out',
          confirmText: 'Click again to sign everyone out, including you',
          className: 'tc-btn-subtle tc-btn-danger',
          onConfirm: async () => {
            try {
              await api('/api/sessions/sign-out-all', { method: 'POST' });
              window.location.href = me.loginUrl || '/auth/login';
            } catch (err) {
              showError(err);
            }
          }
        })
      : null;
    const demoRoleBtn = me.demoMode
      ? el('button', {
          type: 'button',
          class: 'tc-btn-subtle tc-btn-xs',
          text: `Switch demo role to ${isAdmin() ? 'User' : 'Admin'}`,
          onClick: async () => {
            const nextRole = isAdmin() ? 'user' : 'admin';
            await api('/api/demo/role', { method: 'POST', body: JSON.stringify({ role: nextRole }) });
            await loadWorkspace();
            openProfileDrawer();
            showToast(`Switched demo role to ${nextRole === 'admin' ? 'Admin' : 'User'}`);
          }
        })
      : null;
    const accountSection = section('account', 'Account', [
      el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: `Signed in with ${methodLabel}.` }),
      el('div', { class: 'tc-btn-group', style: 'flex-wrap:wrap;' }, [demoRoleBtn, logoutBtn, signOutAllBtn].filter(Boolean))
    ], true);

    const passkeysSection = byPasskey()
      ? section('passkeys', 'Your passkeys', passkeySection({ api, signedOut: () => { window.location.href = me.loginUrl || '/auth/login'; } }), true)
      : null;

    // Your AI allowance and agent keys: only what this person actually has.
    const usage = state.aiUsage;
    const aiOn = state.config?.aiEnabled !== false && usage?.aiEnabled !== false;
    const myCap = Number(usage?.person?.cap || 0);
    const allowanceLine = aiOn && usage
      ? el('p', {
          class: 'tc-muted-sm',
          style: 'margin:0;',
          text: `${formatTokens(usage.person?.used || 0)}${myCap > 0 ? ` of ${formatTokens(myCap)}` : ''} tokens used this month${myCap > 0 ? '' : ' (no personal cap)'}${usage.resetsOn ? `. Resets ${new Date(`${usage.resetsOn}T00:00:00Z`).toLocaleDateString(undefined, { month: 'long', day: 'numeric', timeZone: 'UTC' })}.` : '.'}`
        })
      : null;
    const canMintKeys = aiOn && (isAdmin() || state.config?.mcpUserTokensEnabled !== false);
    const keysBtn = canMintKeys
      ? el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-sm', text: 'Manage your agent keys', onClick: () => openConnectAiDrawer('access') })
      : null;
    const aiTitle = allowanceLine && keysBtn ? 'Your AI allowance and agent keys' : allowanceLine ? 'Your AI allowance' : 'Your agent keys';
    const aiSection = section('ai', aiTitle, [allowanceLine, keysBtn ? el('div', { class: 'tc-btn-group' }, [keysBtn]) : null]);

    const cliCommands = [
      ['Sign in with SSO and target', `ibmcloud login --sso -r ${region}${rgFlag}`],
      ['Target the region', `ibmcloud target -r ${region}${rgFlag}`],
      ['List projects', 'ibmcloud project list'],
      ['List access groups', 'ibmcloud iam access-groups']
    ];
    const cliSection = section('cli', 'IBM Cloud CLI commands', cliCommands.map(([label, cmd]) => labelled(label, ui.copyField(cmd, { ariaLabel: `Copy ${label}` }))));

    const linksSection = section('links', 'IBM Cloud links', [
      el('div', { class: 'tc-btn-group', style: 'flex-wrap:wrap;' }, [
        createExternalLink('https://cloud.ibm.com/user/profile', 'Your IBM Cloud profile ↗', { className: 'tc-btn-subtle tc-btn-xs' }),
        createExternalLink('https://cloud.ibm.com/iam/apikeys', 'API keys ↗', { className: 'tc-btn-subtle tc-btn-xs' }),
        createExternalLink('https://cloud.ibm.com/iam/groups', 'Access groups ↗', { className: 'tc-btn-subtle tc-btn-xs' }),
        createExternalLink('https://cloud.ibm.com/', 'IBM Cloud console ↗', { className: 'tc-btn-subtle tc-btn-xs' })
      ])
    ]);

    // Admins: the deep-link reference (grouped, each with Open and its copyable URL).
    const adminGroups = Array.isArray(me.adminLinks) ? me.adminLinks : [];
    const adminLinksSection = section('admin-links', 'IBM Cloud admin links', adminGroups.flatMap((grp) => [
      el('div', { class: 'tc-shortcuts-ref-group', text: grp.group || 'Links' }),
      ...(grp.items || []).map((item) =>
        el('div', {}, [
          el('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:0.5rem;' }, [
            el('div', { style: 'font-size:0.82rem;font-weight:600;min-width:0;overflow-wrap:anywhere;', text: item.label }),
            createExternalLink(item.url, 'Open ↗', { className: 'tc-btn-subtle tc-btn-xs' })
          ]),
          ui.copyField(item.url, { ariaLabel: `Copy ${item.label} link` })
        ])
      )
    ]));

    const metaRows = [
      ['Region', region],
      me.accountId ? ['Account ID', me.accountId] : null,
      me.resourceGroupId ? ['Resource group ID', me.resourceGroupId] : null,
      me.teamCatalogId ? ['Team catalog ID', me.teamCatalogId] : null,
      me.usersAccessGroupId ? ['Users access group ID', me.usersAccessGroupId] : null,
      me.adminsAccessGroupId ? ['Admins access group ID', me.adminsAccessGroupId] : null,
      ['Workplane API base URL', me.apiBaseUrl || window.location.origin],
      ['MCP endpoint', me.mcpUrl || `${window.location.origin}/mcp`],
      ['Context-based restrictions mode', me.cbrEnforcementMode || 'disabled']
    ].filter(Boolean);
    const referenceSection = section('reference', 'Workspace and API reference', metaRows.map(([k, v]) => labelled(k, ui.copyField(v, { ariaLabel: `Copy ${k}` }))));

    const keepToastsSwitch = ui.switchField({
      label: 'Keep notifications until dismissed',
      help: 'Messages at the bottom of the page stay until you close them, on this device.',
      checked: keepToasts(),
      onChange: (on) => {
        try { localStorage.setItem(KEEP_TOASTS_KEY, on ? '1' : '0'); } catch { /* private mode */ }
      }
    });
    const a11ySection = section('a11y', 'Accessibility', [keepToastsSwitch]);

    const aboutBtn = el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-sm', text: 'About Workplane', onClick: openAboutDrawer });
    body.append(
      profileAvatarEditor,
      el('div', { class: 'tc-profile-sections' }, [accountSection, passkeysSection, aiSection, cliSection, linksSection, adminLinksSection, referenceSection, a11ySection].filter(Boolean)),
      el('div', { class: 'tc-btn-group' }, [aboutBtn])
    );
    if (openAt) {
      const at = $(`tc-profile-${openAt}`);
      at?.scrollIntoView({ block: 'start' });
      at?.querySelector('button')?.focus({ preventScroll: true });
    }
  });
}

function openEditShortcutsDrawer() {
  openDrawer('edit-shortcuts', 'Edit shortcuts', 'Configure shortcut pills and Admin-only visibility', 460, (body) => {
    let draft = structuredClone(state.config.shortcuts || []);
    const listWrap = el('div', { style: 'display:flex;flex-direction:column;gap:0.55rem;' });

    function draw() {
      listWrap.textContent = '';
      draft.forEach((sc, idx) => {
        const lbl = el('input', { type: 'text', class: 'tc-input', value: sc.label, 'aria-label': `Shortcut ${idx + 1} label` });
        const url = el('input', { type: 'url', class: 'tc-input', value: sc.url, 'aria-label': `Shortcut ${idx + 1} link`, autocomplete: 'url' });
        const chk = el('input', { type: 'checkbox' });
        chk.checked = Boolean(sc.adminOnly);
        lbl.addEventListener('input', () => { sc.label = lbl.value; });
        url.addEventListener('input', () => {
          sc.url = url.value;
          // A console link names itself while the label is still the placeholder (or its own earlier guess).
          const parsed = consoleShortcutFromUrl(url.value);
          if (parsed.ok && (!sc.label.trim() || sc.label === 'New link' || sc.label === sc.autoLabel)) {
            sc.label = lbl.value = sc.autoLabel = parsed.label;
          }
        });
        url.addEventListener('change', () => {
          const parsed = consoleShortcutFromUrl(url.value);
          if (parsed.ok) sc.url = url.value = parsed.url;
        });
        chk.addEventListener('change', () => { sc.adminOnly = chk.checked; });

        if (!sc.id) sc.id = `sc-${idx}-${Date.now()}`;
        // Toggle (Admin-only) and fields on the left; Move up / Move down at the right end (the whole row drags).
        const row = el('div', { class: 'tc-list-box tc-reorder-row' }, [
            el('div', { style: 'display:grid;grid-template-columns:1fr 1.4fr;gap:0.4rem;align-items:center;' }, [lbl, url]),
            el('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:0.5rem;' }, [
              el('label', { class: 'tc-muted-sm', style: 'display:inline-flex;align-items:center;gap:0.4rem;' }, [chk, document.createTextNode('Admin-only')]),
              el('span', { class: 'tc-btn-group', style: 'align-items:center;' }, [
                el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs tc-btn-danger', text: 'Remove', onClick: () => { draft.splice(idx, 1); draw(); drawPicks(); } }),
                ui.reorderControls({
                  before: dragHandle(sc.label || 'shortcut'),
                  label: sc.label || 'shortcut',
                  index: idx,
                  total: draft.length,
                  onMove: (d) => { draft.splice(idx + d, 0, draft.splice(idx, 1)[0]); draw(); }
                })
              ])
            ])
          ]);
        // The row drags; its text fields stay editable and selectable (ui.sortable skips them).
        attachDragReorder(row, 'application/x-tc-shortcut-edit', sc.id, null, (ids) => {
          const byId = new Map(draft.map((x) => [x.id, x]));
          draft = ids.map((id) => byId.get(id)).filter(Boolean);
          draw();
        }, { label: sc.label });
        listWrap.appendChild(row);
      });
    }
    // Add an IBM Cloud page: paste any cloud.ibm.com link (labelled from its path, account noise removed) or pick one.
    const pasteIn = el('input', { type: 'url', class: 'tc-input', id: 'tc-sc-paste', placeholder: 'https://cloud.ibm.com/iam/groups', 'aria-describedby': 'tc-sc-paste-hint' });
    const pasteLabel = el('label', { class: 'tc-label', for: 'tc-sc-paste', text: 'Link to add' });
    const pasteHint = el('div', { id: 'tc-sc-paste-hint', class: 'tc-muted-sm', 'aria-live': 'polite', text: 'The label comes from the page, e.g. /iam/groups → Access groups.' });
    // Other https links: on paste, the server reads the page for a name and an icon (linkPreviewer).
    const previewSlot = el('div', { class: 'tc-link-preview-slot' });
    let previewLabel = '';
    const preview = linkPreviewer(previewSlot, {
      onResult: (r) => {
        previewLabel = String(r.name || r.hostname || '').slice(0, 50);
        updatePaste();
      }
    });
    pasteIn.addEventListener('paste', () => setTimeout(() => {
      previewLabel = '';
      if (!consoleShortcutFromUrl(pasteIn.value.trim()).ok) preview.run(pasteIn.value);
    }, 0));
    const otherLink = (v) => /^https:\/\/[^/\s]+\.[^/\s]+/i.test(v) && !consoleShortcutFromUrl(v).ok;
    const pasteAdd = el('button', { type: 'submit', class: 'tc-pill-cta tc-btn-sm tc-sc-paste-add', text: 'Add', disabled: true });
    const pickRow = el('div', { class: 'tc-sc-picks', role: 'group', 'aria-label': 'Common IBM Cloud pages' });
    const sameUrl = (a, b) => String(a || '').replace(/\/+$/, '') === String(b || '').replace(/\/+$/, '');
    function addShortcut(label, url, iconId = null) {
      if (draft.some((x) => sameUrl(x.url, url))) {
        showToast(`${label} is already a shortcut`);
        return;
      }
      draft.push({ id: `sc-${Date.now()}`, label, url, adminOnly: false, ...(iconId ? { iconId } : {}) });
      draw();
      drawPicks();
    }
    function drawPicks() {
      const picks = COMMON_CONSOLE_PAGES.filter((p) => !draft.some((x) => sameUrl(x.url, `https://cloud.ibm.com${p.path}`)));
      pickRow.replaceChildren(...picks.map((p) => el('button', {
        type: 'button',
        class: 'tc-filter-chip tc-sc-pick',
        text: `+ ${p.label}`,
        title: `https://cloud.ibm.com${p.path}`,
        onClick: () => addShortcut(p.label, `https://cloud.ibm.com${p.path}`)
      })));
    }
    function updatePaste() {
      const v = pasteIn.value.trim();
      const parsed = consoleShortcutFromUrl(v);
      const other = otherLink(v);
      if (!other) preview.clear();
      pasteAdd.disabled = !parsed.ok && !other;
      pasteHint.classList.toggle('is-error', Boolean(v) && !parsed.ok && !other);
      pasteHint.textContent = !v
        ? 'The label comes from the page, e.g. /iam/groups → Access groups.'
        : parsed.ok ? `Adds “${parsed.label}” → ${parsed.url}` : other ? `Adds “${previewLabel || new URL(v).hostname}” → ${v}` : parsed.error;
    }
    pasteIn.addEventListener('input', updatePaste);
    const pasteForm = el('form', { class: 'tc-list-box tc-sc-paste' }, [
      el('strong', { style: 'font-size:0.86rem;', text: 'Add a link' }),
      pasteLabel,
      el('div', { class: 'tc-sc-paste-row' }, [pasteIn, pasteAdd]),
      previewSlot,
      pasteHint,
      pickRow
    ]);
    pasteForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = pasteIn.value.trim();
      const parsed = consoleShortcutFromUrl(v);
      if (parsed.ok) addShortcut(parsed.label, parsed.url);
      else if (otherLink(v)) addShortcut(previewLabel || new URL(v).hostname, v, preview.iconId);
      else return;
      pasteIn.value = '';
      previewLabel = '';
      updatePaste();
    });
    draw();
    drawPicks();

    // Save always sits bottom left in the sticky footer; everything else goes to its right.
    const scLock = policyLockBadge('shortcuts');
    if (scLock) body.append(scLock);
    body.append(
      pasteForm,
      listWrap,
      el('div', { class: 'tc-drawer-sticky-footer' }, [
        el('button', {
          type: 'button',
          class: 'tc-pill-cta tc-btn-sm',
          text: 'Save shortcuts',
          onClick: () => {
            // The shortcut row on Home updates at once; a failed save puts it back and offers Retry.
            saveConfigPatch({ shortcuts: structuredClone(draft) }, { key: 'shortcuts', saved: 'Shortcuts saved' });
            closeOverlays();
          }
        }),
        el('button', {
          type: 'button',
          class: 'tc-btn-subtle',
          text: '+ Add shortcut',
          onClick: () => { draft.push({ id: `sc-${Date.now()}`, label: 'New link', url: 'https://cloud.ibm.com', adminOnly: false }); draw(); }
        })
      ])
    );
    if (scLock) body.querySelectorAll('input, button:not(.tc-drawer-close)').forEach((n) => { n.disabled = true; });
  });
}

/**
 * Link previews (Admins, on paste only): POST /api/url-preview reads the page's <head> on the server and stores its
 * icon. `slot` shows the preview tile; `onResult({ name, description, iconId, hostname, ok })` fills the form. A
 * login wall or an unreachable site still gives a tile: the standard icon and the hostname.
 */
function linkPreviewer(slot, { onResult, fallbackIcon = () => createAppIconElement({ icon: 'internet' }) } = {}) {
  let seq = 0;
  let iconId = null;
  const show = (opts) => slot.replaceChildren(ui.linkPreview({ fallback: fallbackIcon(), ...opts }));
  const api_ = {
    get iconId() { return iconId; },
    clear() { seq += 1; iconId = null; slot.replaceChildren(); },
    /** Show a saved icon again when a form opens for editing. */
    showSaved({ iconId: id, name, url }) {
      iconId = id || null;
      let host = '';
      try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { /* not a URL */ }
      if (iconId) show({ name, hostname: host, iconUrl: `/app-icons/${iconId}`, onClearIcon: clearIcon });
      else slot.replaceChildren();
    },
    async run(raw) {
      const url = String(raw || '').trim();
      if (!isAdmin() || !/^https:\/\/[^/\s]+/i.test(url)) return null;
      const mine = ++seq;
      let host = '';
      try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { return null; }
      show({ hostname: host, loading: true });
      let r;
      try {
        r = await api('/api/url-preview', { method: 'POST', body: JSON.stringify({ url }) });
      } catch (err) {
        r = { ok: false, hostname: host, reason: err.message };
      }
      if (mine !== seq) return null;
      iconId = r.iconId || null;
      show({
        name: r.name || r.hostname || host,
        hostname: r.hostname || host,
        iconUrl: iconId ? `/app-icons/${iconId}` : '',
        themeColor: r.themeColor || '',
        note: r.ok ? '' : `${r.reason || 'The page couldn’t be read.'} Using the standard icon.`,
        onClearIcon: clearIcon
      });
      onResult?.({ ...r, iconId });
      return r;
    }
  };
  function clearIcon() {
    iconId = null;
    const img = slot.querySelector('.tc-link-preview-icon');
    img?.replaceChildren(fallbackIcon());
    slot.querySelector('.tc-link-preview .tc-btn-subtle')?.remove();
  }
  return api_;
}

/**
 * Phone header: the title shrinks first (CSS); if it still would be cut ("Teamsp…"), only the logo shows and the
 * title stays in the link's accessible name (visually hidden), so nothing reads as truncated.
 */
function fitBrandTitle() {
  const link = $('tc-brand-link');
  const title = $('tc-brand-title');
  if (!link || !title) return;
  link.classList.remove('is-logo-only');
  if (title.scrollWidth > title.clientWidth + 1) link.classList.add('is-logo-only');
}
let brandFitTimer = 0;
window.addEventListener('resize', () => { clearTimeout(brandFitTimer); brandFitTimer = setTimeout(fitBrandTitle, 100); });
document.fonts?.ready?.then(() => fitBrandTitle());
// Footer version: /healthz is public and cheap; the footer keeps "Workplane" if it can't be read.
fetch('/healthz').then((r) => r.json()).then((h) => { if (h?.version) state.version = h.version; if (h?.version && $('tc-footer-version')) $('tc-footer-version').textContent = `Workplane v${h.version}`; }).catch(() => {});
$('tc-footer-about')?.addEventListener('click', openAboutDrawer);

/* Rich text team notes editor (clean in-place swap) */
function setupNotesEditor() {
  const editBtn = $('tc-notes-edit-btn');
  const cancelBtn = $('tc-notes-cancel-btn');
  const form = $('tc-notes-editor');
  const view = $('tc-notes-view');
  const footer = $('tc-notes-footer');
  const headingIn = $('tc-notes-heading-input');
  const charCount = $('tc-notes-char-count');
  const titleIn = $('tc-notes-title-input');
  const area = $('tc-notes-textarea');

  function updateCharCount() {
    if (!charCount) return;
    const len = area.value.length;
    charCount.textContent = `${len.toLocaleString()} ${len === 1 ? 'char' : 'chars'}`;
  }

  function setEditing(active) {
    state.notesEditing = active;
    if (active) {
      const empty = Boolean(state.notes?.sample) || !String(state.notes?.markdown || '').trim();
      if (headingIn) headingIn.value = state.notes?.heading || 'Team notes';
      titleIn.value = empty ? STARTER_NOTES.title : state.notes?.title || '';
      area.value = empty ? STARTER_NOTES.markdown : state.notes?.markdown || '';
      updateCharCount();
      view.hidden = true;
      footer.hidden = true;
      editBtn.hidden = true;
      form.hidden = false;
      area.focus();
    } else {
      view.hidden = false;
      footer.hidden = false;
      editBtn.hidden = Boolean(notesReadOnlyReason()); // Editable in every repo mode, unless Admins keep notes to themselves.
      form.hidden = true;
    }
  }

  editBtn.addEventListener('click', () => setEditing(true));
  cancelBtn.addEventListener('click', () => setEditing(false));
  area.addEventListener('input', updateCharCount);
  form.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setEditing(false);
    }
  });

  // Team notes save in the console at once (the repo, if any, catches up in the background).
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const draft = { heading: headingIn ? headingIn.value : undefined, title: titleIn.value, markdown: area.value };
    optimistic({
      key: 'notes',
      control: form.querySelector('button[type="submit"]'),
      apply: () => {
        const before = state.notes;
        state.notes = {
          ...before,
          heading: draft.heading?.trim() || before?.heading || 'Team notes',
          title: draft.title.trim() || before?.title || 'Team notes',
          markdown: draft.markdown,
          updatedBy: state.me?.user?.name || 'You',
          updatedAt: new Date().toISOString()
        };
        setEditing(false);
        renderNotes();
        return () => {
          state.notes = before;
          renderNotes();
        };
      },
      request: () => api('/api/notes', { method: 'PUT', body: JSON.stringify(draft) }),
      reconcile: (saved) => {
        state.notes = saved;
        if (!state.notesEditing) renderNotes();
      },
      onFailure: () => {
        // Nothing typed is lost: reopen the editor with the draft.
        setEditing(true);
        if (headingIn && draft.heading !== undefined) headingIn.value = draft.heading;
        titleIn.value = draft.title;
        area.value = draft.markdown;
        updateCharCount();
      },
      saved: savedWithRepoSync
    });
  });

  form.querySelectorAll('.tc-rich-toolbar button').forEach((btn) => {
    btn.addEventListener('click', () => {
      const fmt = btn.getAttribute('data-fmt');
      const start = area.selectionStart || 0;
      const end = area.selectionEnd || 0;
      const sel = area.value.slice(start, end) || 'text';
      const map = {
        heading: `\n### ${sel}\n`,
        bold: `**${sel}**`,
        italic: `*${sel}*`,
        bullet: `\n- ${sel}`,
        number: `\n1. ${sel}`,
        code: `\`${sel}\``,
        link: `[${sel}](https://cloud.ibm.com)`
      };
      const ins = map[fmt] || sel;
      area.setRangeText(ins, start, end, 'end');
      updateCharCount();
      area.focus();
    });
  });
}

/** Counts what this page changed in `state.projects` itself (a deploy started, a project created). */
let projectsChanged = 0;
/** `keep`: a refresh that fails keeps the projects on the page (their marks stop moving) rather than emptying it. */
async function loadProjects({ keep = false } = {}) {
  try {
    // A list asked for before a deploy or a create answered doesn't know about it: ask again rather than go back.
    let resp;
    for (let tries = 0, seen = -1; tries < 3 && seen !== projectsChanged; tries += 1) {
      seen = projectsChanged;
      resp = await api('/api/projects');
    }
    state.projects = mergeProjects(stamped(resp.projects || []), state.projects, performance.now());
    state.projectsError = '';
    setWorkStale(false);
  } catch (err) {
    setWorkStale(true);
    if (!keep || !state.projects?.length) {
      state.projects = (state.projects || []).filter((p) => p.pending);
      state.projectsError = err.message || 'Can’t reach IBM Cloud Projects right now.';
    }
  }
  watchDeploys();
}

/* ---------- Work in progress: one clock, one refresh ---------- */

/** When this page got each project's facts (monotonic, so a wrong computer clock doesn't matter). */
const stamped = (projects) => projects.map((p) => ({ ...p, receivedAt: performance.now() }));
const sinceOf = (p) => (Number.isFinite(p?.receivedAt) ? performance.now() - p.receivedAt : 0);
/** A deploy's clock, and its words for the tile, panels and Status pulse. */
const timingOf = (p) => deployTiming(p?.deployment, sinceOf(p), { offline: workStale() });
const workStale = () => document.documentElement.classList.contains('tc-work-stale');

/** Nothing new for this long means the page no longer knows, so the marks stop turning. */
const WORK_STALE_MS = 90_000;
let workStaleTimer = null;
function setWorkStale(stale) {
  clearTimeout(workStaleTimer);
  const changed = workStale() !== stale;
  document.documentElement.classList.toggle('tc-work-stale', stale);
  // The words change with the marks: "Waiting for updates" instead of a clock that nobody is checking.
  if (changed) refreshWork();
  if (!stale) workStaleTimer = setTimeout(() => setWorkStale(true), WORK_STALE_MS);
}
window.addEventListener('offline', () => setWorkStale(true));

/**
 * While a one click deploy runs, refresh the project list every 15 seconds (demo mode: 2) so the tile, the panels and
 * Status pulse follow each stage together, and say each change once. Stops by itself when none is running or the page
 * is hidden, and picks up again when it's shown.
 */
const DEPLOY_WATCH_MS = 15_000;
let deployWatchTimer = null;
const deployStagesSeen = new Map();
/** `started`: this page just started one (its own toast says so). */
function watchDeploys({ started = false } = {}) {
  const said = [];
  let finished = false;
  for (const p of state.projects || []) {
    const stage = p.deployment?.stage;
    if (!stage) continue;
    const before = deployStagesSeen.get(p.id);
    deployStagesSeen.set(p.id, stage);
    if (!before || before === stage) continue;
    const words = deployCopy(p);
    if (stage !== 'deployed' && stage !== 'failed') {
      if (before === 'deployed' || before === 'failed') started = true;
      said.push(words.toast);
      continue;
    }
    finished = true;
    // The progress on screen already shows the outcome; otherwise a toast says it (and is announced).
    if (progressBoxes(p.id).some((b) => b.getClientRects().length)) {
      said.push(stage === 'failed' ? words.short : words.toast);
      continue;
    }
    const open = { label: 'Open project', onClick: () => openProjectOutputsDrawer(p.id) };
    if (stage === 'failed') showError(words.short, { action: open, details: words.ids ? words.ids.split(' · ') : [] });
    else showToast(firstVisitNote(p) ? `${words.toast} Open the project for how to sign in the first time.` : words.toast, { action: open });
  }
  if (said.length) announce(said.join(' '));
  refreshWork();
  // Once, when something starts or finishes: the last run's red item goes, or a failure becomes one.
  if (started || finished) refreshStatus().catch(() => {});
  if (deployWatchTimer || !(state.projects || []).some(deployActive)) return;
  deployWatchTimer = setTimeout(async () => {
    deployWatchTimer = null;
    if (document.hidden) {
      document.addEventListener('visibilitychange', refreshDeploys, { once: true });
      return;
    }
    await refreshDeploys();
  }, state.me?.demoMode ? 2000 : DEPLOY_WATCH_MS);
}
async function refreshDeploys() {
  await loadProjects({ keep: true });
  renderProjects();
}

/** Start a project's own sync for its list of running deploys, while that panel is open. */
let syncStartPanelRuns = null;
/** The open details panel's notices, brought in step with its project and Status pulse. */
let syncPanelNotices = null;
/** Every place that shows work in progress, brought in step with `state.projects`, in place. */
function refreshWork() {
  for (const p of state.projects || []) {
    for (const box of progressBoxes(p.id)) paintProgress(box, p);
    for (const slot of document.querySelectorAll(`[data-progress-slot="${CSS.escape(p.id)}"]`)) if (p.deployment && !slot.querySelector('.tc-deploy-progress')) slot.replaceChildren(deployProgressBox(p, { inPanel: true }));
  }
  syncStartPanelRuns?.();
  syncPanelNotices?.();
  renderPulseWork();
}

const KEEPS_GOING = 'You can close this. It keeps going, and the tile on Home shows progress.';
const progressBoxes = (projectId) => [...document.querySelectorAll(`.tc-deploy-progress[data-project-id="${CSS.escape(projectId)}"]`)];

/**
 * A deploy's progress: Validate → Approve → Deploy → Done with the current step marked, the time so far and about how
 * long is left, then how it ended. The details panel and Start a project (`inPanel`: with what to do next) use the same
 * one. `paintProgress` updates it in place, so nothing jumps and focus stays put.
 */
function deployProgressBox(proj, { inPanel = false, listed = false } = {}) {
  if (!proj?.pending && !deployCopy(proj)) return null;
  const box = el('div', { class: 'tc-status-block tc-deploy-progress', role: 'group', tabindex: '-1', 'data-project-id': proj.id, ...(inPanel ? { 'data-in-panel': '1' } : {}), ...(listed ? { 'data-listed': '1' } : {}) });
  paintProgress(box, proj);
  return box;
}
function paintProgress(box, proj) {
  const inPanel = box.dataset.inPanel === '1';
  const words = proj.pending ? { title: 'Creating the project…', summary: `IBM Cloud is creating ${proj.name}. Validation starts next.`, tone: 'neutral' } : deployCopy(proj);
  if (!words) return;
  const steps = proj.pending ? deploySteps({ deployment: { stage: 'validating' } }).map((st) => ({ ...st, state: 'todo' })) : deploySteps(proj);
  const timing = timingOf(proj);
  const active = Boolean(proj.pending || deployActive(proj));
  const outputs = inPanel && words.tone === 'green' ? mainOutputs(proj) : [];
  const note = inPanel && words.tone === 'green' ? firstVisitNote(proj) : '';
  const retry = words.tone === 'red' ? deployButton(proj, { retry: true }) : null;
  // Only what changed is drawn again: between stages that's the clock alone.
  const sig = JSON.stringify([proj.name, words.title, words.summary, words.ids, steps.map((st) => st.state), outputs.map((o) => o.key), note, Boolean(retry), Boolean(timing)]);
  if (box.dataset.sig === sig) {
    const clock = box.querySelector('.tc-deploy-clock');
    if (clock && clock.textContent !== timing?.text) clock.textContent = timing?.text || '';
    return;
  }
  const hadFocus = box.contains(document.activeElement) && document.activeElement !== box;
  box.dataset.sig = sig;
  box.className = `tc-status-block tone-${words.tone === 'red' ? 'red' : words.tone === 'green' ? 'green' : 'blue'} tc-deploy-progress`;
  box.setAttribute('aria-label', `${proj.name}: ${words.title}`);
  box.replaceChildren(el('span', { class: 'tc-status-body' }, [
    el('span', { class: 'tc-status-badge' }, [active ? ui.workMark() : null, inPanel ? `${proj.name}: ${words.title}` : words.title]),
    el('ol', { class: 'tc-deploy-steps', 'aria-label': 'Deploy steps' }, steps.map((st) => el('li', { class: `is-${st.state}`, text: `${st.label}${st.state === 'done' ? ' ✓' : st.state === 'failed' ? ' ✕' : ''}`, 'aria-current': st.state === 'current' ? 'step' : undefined }))),
    active ? el('span', { class: 'tc-deploy-clock', text: timing?.text || '' }) : null,
    words.summary && !(inPanel && active) ? el('span', { class: 'tc-status-text', text: words.summary }) : null,
    ui.errorDetails(words.ids ? words.ids.split(' · ') : []),
    outputs.length ? el('dl', { class: 'tc-deploy-facts' }, outputs.flatMap((o) => [el('dt', { text: o.key }), el('dd', {}, [renderOutputValue(o, 'tc-mono-val')])])) : null,
    note ? el('span', { class: 'tc-status-text', text: note }) : null,
    inPanel && active && !box.dataset.listed ? el('span', { class: 'tc-status-text', text: KEEPS_GOING }) : null,
    proj.pending ? null : el('span', { class: 'tc-error-note-actions' }, [
      retry,
      inPanel ? el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs', text: 'Open project', 'aria-label': `Open project ${proj.name}`, onClick: () => openProjectOutputsDrawer(proj.id) }) : null,
      words.tone === 'red' && proj.consoleUrl ? createExternalLink(proj.consoleUrl, 'Open in IBM Cloud Projects ↗', { className: 'tc-btn-subtle tc-btn-xs' }) : null
    ]),
    words.tone === 'red' ? deployNoteSlot(proj.id) : null
  ]));
  if (hadFocus) box.focus({ preventScroll: true });
}
/** Up to three outputs worth showing when a deploy finishes. */
function mainOutputs(proj) {
  return bestOutputs(proj).filter((o) => String(o.value).length <= 200).slice(0, 3);
}

async function loadTeam() {
  try {
    state.team = await api('/api/team');
    state.teamError = '';
  } catch (err) {
    state.team = null;
    state.teamError = err.message || 'Can’t reach IBM Cloud access groups right now.';
  }
}

async function loadWorkspace() {
  // A save still in flight (an Admin's shortcut edit, then a quick switch to User view) lands first, so the reload
  // never reads the old config and overwrites the new one.
  await settleSaves();
  // Me, config and notes are needed to draw the page; everything that depends on IBM Cloud APIs degrades on its own.
  const [me, config, notes] = await Promise.all([api('/api/me'), api('/api/config'), api('/api/notes')]);
  state.me = me;
  const [status, , catalog] = await Promise.all([
    api(statusUrl()).catch(() => null),
    loadProjects(),
    api('/api/catalog').catch(() => null),
    loadTeam(),
    refreshAiUsage(),
    refreshRepo(),
    loadSkills()
  ]);
  state.config = config;
  state.userOptionalApps = Array.isArray(config?.userOptionalApps) ? config.userOptionalApps : [];
  state.userAppOrder = Array.isArray(config?.userAppOrder) ? config.userAppOrder : [];
  state.userProjectOrder = Array.isArray(config?.userProjectOrder) ? config.userProjectOrder : [];
  state.notes = notes;
  state.status = status;
  state.catalog = catalog;
  renderAll();
  loadCardList();
  loadHomeCards();
  loadBroadcast();
  loadSignInNotices();
  loadSeen();
  // Each project's own diagram link inside Workplane: #architecture=<project id>.
  const archLink = /^#architecture=([A-Za-z0-9._-]{1,100})$/.exec(window.location.hash || '');
  if (archLink && (state.projects || []).some((p) => p.id === archLink[1])) openArchitecture(archLink[1]);
  openNotificationLink(window.location.hash || '');
  loadRepoInsights().then(() => {
    if (state.repoInsights) renderProjects();
  });
}

/** Links in notifications: #project=<id> opens the project, #agent-requests the approval queue (Admins), #notifications Customize. */
function openNotificationLink(hash) {
  const proj = /^#project=([A-Za-z0-9._-]{1,100})$/.exec(hash);
  if (proj && (state.projects || []).some((p) => p.id === proj[1])) openProjectOutputsDrawer(proj[1]);
  else if (hash === '#agent-requests' && isAdmin()) openAgentRequestsDrawer();
  else if (hash === '#passkeys' && byPasskey()) {
    // "Add another device" on the sign-in page. Once only: the address loses it, so a reload shows Home.
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    openProfileDrawer({ open: 'passkeys' });
  }
  else if (hash === '#notifications' && isAdmin()) openSettingsDrawer('notifications');
}

/**
 * Another session's edits (shortcuts, apps, notes, catalog) reach this page on the minute poll: re-read config, notes
 * and the catalog and redraw Home when they changed. Skipped while this page has a save in flight or a drawer open,
 * so it never overwrites something being edited here.
 */
async function refreshSharedState() {
  if (pendingSaves.size || state.activeDrawer) return;
  try {
    const [config, notes, catalog] = await Promise.all([api('/api/config'), api('/api/notes'), api('/api/catalog').catch(() => state.catalog)]);
    if (pendingSaves.size || state.activeDrawer) return;
    const same = JSON.stringify(config) === JSON.stringify(state.config) && JSON.stringify(notes) === JSON.stringify(state.notes) && JSON.stringify(catalog) === JSON.stringify(state.catalog);
    if (same) return;
    state.config = config;
    state.userOptionalApps = Array.isArray(config?.userOptionalApps) ? config.userOptionalApps : [];
    state.userAppOrder = Array.isArray(config?.userAppOrder) ? config.userAppOrder : [];
    state.userProjectOrder = Array.isArray(config?.userProjectOrder) ? config.userProjectOrder : [];
    state.notes = notes;
    state.catalog = catalog;
    renderAll();
  } catch {
    // the next minute tries again
  }
}

/** "/" typed anywhere outside a text field starts a team skill: the cursor jumps into the Ask box (or the open chat) with
    "/" typed, so the skill type-ahead opens. Other drawers and dialogs keep "/" to themselves. */
function startSlashCommand(e) {
  const t = e.target;
  if (t instanceof Element && t.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]')) return;
  if (state.config?.aiEnabled === false) return;
  if (document.querySelector('dialog[open]')) return;
  let input = null;
  if (state.activeDrawer === 'chat') input = document.querySelector('.tc-chat-composer textarea');
  else if (state.activeDrawer) return;
  else {
    const hero = $('tc-hero-input');
    if (hero && hero.offsetParent !== null) {
      input = hero;
      // Already on screen: just focus. Otherwise bring it to the middle (instant under reduced motion).
      const r = hero.getBoundingClientRect();
      const inView = r.top >= 0 && r.bottom <= (window.innerHeight || document.documentElement.clientHeight);
      const reduce = ui.motionReduced();
      if (!inView) hero.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
    } else {
      openChatDrawer();
      input = document.querySelector('.tc-chat-composer textarea');
    }
  }
  if (!input) return;
  e.preventDefault();
  input.focus({ preventScroll: true });
  input.value = '/';
  input.setSelectionRange(1, 1);
  input.dispatchEvent(new Event('input'));
}

/** The Home Ask box's attachment tray; rebuilt when the config arrives or attachments are turned on or off. */
let heroTray = null;
let heroMentions = null;
function setupHeroAttachments() {
  const form = $('tc-hero-form');
  if (!form) return;
  const want = attachmentsOn();
  if (Boolean(heroTray) === want && form.dataset.attachReady === '1') return;
  form.dataset.attachReady = '1';
  heroTray?.destroy();
  heroTray = null;
  if (!want) return;
  heroTray = createAttachmentTray({ input: $('tc-hero-input'), dropTarget: form });
  if (!heroTray) return;
  form.insertBefore(heroTray.button, form.querySelector('.tc-hero-mic') || form.querySelector('.tc-hero-submit'));
  form.after(heroTray.wrap);
}

function wireEvents() {
  $('tc-icon-team').innerHTML = UI_ICONS.team;
  $('tc-icon-connect').innerHTML = UI_ICONS.connect;
  $('tc-icon-activity').innerHTML = UI_ICONS.activity;
  $('tc-icon-spark').innerHTML = ASSISTANT_ICONS.spark;

  $('tc-hero-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('tc-hero-input');
    const q = input.value.trim();
    const files = heroTray?.items() || [];
    const mentioned = heroMentions?.items() || [];
    if (!q && !files.length) {
      openChatDrawer(); // nothing typed: just open the chat, with any earlier messages, ready to type
      return;
    }
    if (isAdmin() && q.toLowerCase() === '/add-skill') {
      input.value = '';
      openConnectAiDrawer('skills', { openAddSkill: true });
      return;
    }
    // With the allowance used up it still goes: Workplane answers some questions without AI, and the server refuses the rest.
    input.value = '';
    heroTray?.clear();
    heroMentions?.clear();
    openChatDrawer(q, { attachments: files, mentions: mentioned });
  });
  attachSkillPicker($('tc-hero-input'), (name) => runSkillFromButton(name));
  heroMentions = createMentionTray({ input: $('tc-hero-input'), host: $('tc-hero-form') });
  if (heroMentions) $('tc-hero-form').after(heroMentions.wrap);
  const heroMic = createDictationButton($('tc-hero-input'), { className: 'tc-chat-icon-btn tc-hero-mic' });
  if (heroMic) $('tc-hero-form').insertBefore(heroMic, $('tc-hero-form').querySelector('.tc-hero-submit'));
  setupHeroAttachments();

  $('tc-hero-chips').addEventListener('click', (e) => {
    const btn = e.target.closest('.tc-suggest-chip');
    if (!btn) return;
    const skill = btn.getAttribute('data-skill');
    if (skill) runSkillFromButton(skill);
  });

  $('tc-role-chip').addEventListener('click', (e) => {
    e.stopPropagation();
    const menu = $('tc-view-menu');
    if (menu.hidden) openViewMenu(); else closeViewMenu();
  });
  $('tc-role-chip').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); openViewMenu(); }
  });
  document.addEventListener('click', (e) => {
    if (!$('tc-view-switch')?.contains(e.target)) closeViewMenu();
  });

  $('tc-ai-meter-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const pop = $('tc-ai-popover');
    const btn = $('tc-ai-meter-btn');
    if (!pop || !btn) return;
    const nextOpen = pop.hidden;
    pop.hidden = !nextOpen;
    btn.setAttribute('aria-expanded', String(nextOpen));
  });

  document.addEventListener('click', (e) => {
    const wrap = $('tc-ai-usage-wrap');
    if (wrap && !wrap.contains(e.target)) closeAiPopover();
  });

  $('tc-status-scope-btn').addEventListener('click', async () => {
    state.statusShowAll = !state.statusShowAll;
    await refreshStatus().catch((err) => showError(err));
  });

  $('tc-btn-team').addEventListener('click', openTeamDrawer);
  $('tc-btn-connect-ai').addEventListener('click', () => openConnectAiDrawer());
  $('tc-btn-activity').addEventListener('click', openActivityDrawer);
  $('tc-user-avatar').addEventListener('click', openProfileDrawer);
  $('tc-btn-new-project').addEventListener('click', () => openNewProjectDrawer('team'));
  $('tc-btn-apps-picker').addEventListener('click', openAppsDrawer);
  $('tc-btn-cards').addEventListener('click', () => openCardsPanel());
  $('tc-btn-edit-shortcuts').addEventListener('click', openEditShortcutsDrawer);

  $('tc-drawer-close').addEventListener('click', closeOverlays);
  $('tc-backdrop').addEventListener('click', closeOverlays);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeAiPopover();
      closeProjectStatusPopover();
      closeOverlays();
      return;
    }
    if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.defaultPrevented) startSlashCommand(e);
  });

  setupNotesEditor();
}

// The server names the team's icon pack on <html> and preloads it; wait for it (briefly) so icons draw once.
Promise.race([setIconPack(document.documentElement.dataset.iconPack), new Promise((r) => setTimeout(r, 1500))]).finally(() => {
  wireEvents();
  loadWorkspace().catch((err) => {
    showError(err.message || 'Failed to load workspace');
  });
});

/* Keep --tc-header-h equal to the sticky header's height (it wraps on narrow screens), so in-page links like the
   logo's #top stop just below it instead of under it. */
(() => {
  const header = document.querySelector('.tc-header');
  if (!header || typeof ResizeObserver === 'undefined') return;
  const set = () => document.documentElement.style.setProperty('--tc-header-h', `${header.offsetHeight}px`);
  new ResizeObserver(set).observe(header);
  set();
})();
