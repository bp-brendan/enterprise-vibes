(() => {
  const PREVIEW_FALLBACK_URL = '/site/';
  const PREVIEW_TTL_MS = 2 * 60 * 60 * 1000; // owner preview grants last 2 h
  const PREVIEW_REFRESH_MARGIN_MS = 10 * 60 * 1000; // renew 10 min before expiry
  const AUTH_REDIRECT_KEY = 'evClubhouseAuthRedirectAt';
  const AUTH_REDIRECT_WINDOW_MS = 60 * 1000;
  const DIFF_MAX_CELLS = 4000000; // cap for the LCS table (lines x lines)
  const DIFF_MAX_RENDERED_LINES = 400;

  const state = {
    manifest: null,
    contents: {},
    previewPage: 'index.html', // the page the preview shows, and the AI changes unless a message names another file
    pageKnown: true, // false after a link in the preview went somewhere the studio can't tell
    previewLoading: false, // the studio itself sent the preview to previewPage, and it isn't there yet
    helloId: null, // the question the preview may answer, once
    leftPage: null, // the page it showed before it had to move while a message was being written
    shownSuggestion: null, // the suggestion in the review box
    generating: false,
    applying: false,
    posture: null,
    agentGuide: null,
    previewUrl: null,
    previewExpiresAt: 0,
    previewTimer: null,
    share: null,
    wxDisabled: false,
    design: { system: 'none', enforcement: 'off' },
    carbonTemplates: null,
    people: null,
    data: null,
    docs: null
  };

  const $ = (id) => document.getElementById(id);
  const els = {
    dropOverlay: $('dropOverlay'),
    dropzone: $('dropzone'),
    chooseFileBtn: $('chooseFileBtn'),
    workingWithAiBtn: $('workingWithAiBtn'),
    fileInput: $('fileInput'),
    versionList: $('versionList'),
    versionModal: $('versionModal'),
    versionModalTitle: $('versionModalTitle'),
    versionModalMeta: $('versionModalMeta'),
    versionChangeList: $('versionChangeList'),
    versionDiff: $('versionDiff'),
    versionDiffStats: $('versionDiffStats'),
    versionRestoreFileBtn: $('versionRestoreFileBtn'),
    versionRestoreAllBtn: $('versionRestoreAllBtn'),
    uploadProgress: $('uploadProgress'),
    uploadProgressTitle: $('uploadProgressTitle'),
    uploadProgressList: $('uploadProgressList'),
    statusMsg: $('statusMsg'),
    uploadFlyout: $('uploadFlyout'),
    uploadPanel: $('uploadPanel'),
    uploadItem: $('uploadItem'),
    historyPanel: $('historyPanel'),
    historyItem: $('historyItem'),
    sharePanel: $('sharePanel'),
    shareItem: $('shareItem'),
    exportPanel: $('exportPanel'),
    exportItem: $('exportItem'),
    aiFlyout: $('aiFlyout'),
    peopleFlyout: $('peopleFlyout'),
    exportZipDataNote: $('exportZipDataNote'),
    aiToggle: $('aiToggle'),
    aiPanel: $('aiPanel'),
    viewportTablet: $('viewportTablet'),
    moreMenuBtn: $('moreMenuBtn'),
    moreMenu: $('moreMenu'),
    previewStage: $('previewStage'),
    previewFrame: $('previewFrame'),
    viewportDesktop: $('viewportDesktop'),
    viewportMobile: $('viewportMobile'),
    reloadPreviewBtn: $('reloadPreviewBtn'),
    screenshotBtn: $('screenshotBtn'),
    openSiteBtn: $('openSiteBtn'),
    exportHtmlBtn: $('exportHtmlBtn'),
    exportZipBtn: $('exportZipBtn'),
    resetBtn: $('resetBtn'),
    logoutBtn: $('logoutBtn'),
    envBadge: $('envBadge'),
    postureBtn: $('postureBtn'),
    postureModal: $('postureModal'),
    postureGrid: $('postureGrid'),
    aiProjectBox: $('aiProjectBox'),
    aiProjectText: $('aiProjectText'),
    aiProjectSteps: $('aiProjectSteps'),
    aiProjectMsg: $('aiProjectMsg'),
    aiProjectLink: $('aiProjectLink'),
    aiProjectAddBtn: $('aiProjectAddBtn'),
    aiProjectDeleteBtn: $('aiProjectDeleteBtn'),
    wxProjectNotice: $('wxProjectNotice'),
    agentPanel: $('agentPanel'),
    agentClientPicker: $('agentClientPicker'),
    agentConnectWhere: $('agentConnectWhere'),
    copyAgentGuideBtn: $('copyAgentGuideBtn'),
    downloadAgentGuideBtn: $('downloadAgentGuideBtn'),
    downloadBobSkillBtn: $('downloadBobSkillBtn'),
    downloadBobMcpBtn: $('downloadBobMcpBtn'),
    createTokenForm: $('createTokenForm'),
    tokenLabelInput: $('tokenLabelInput'),
    tokenTtlSelect: $('tokenTtlSelect'),
    createTokenBtn: $('createTokenBtn'),
    tokenRevealBox: $('tokenRevealBox'),
    agentPromptText: $('agentPromptText'),
    copyAgentPromptBtn: $('copyAgentPromptBtn'),
    activeKeyCount: $('activeKeyCount'),
    tokenList: $('tokenList'),
    mcpConfigCode: $('mcpConfigCode'),
    copyMcpConfigBtn: $('copyMcpConfigBtn'),
    shareModeText: $('shareModeText'),
    sharePublicBox: $('sharePublicBox'),
    publicSiteUrl: $('publicSiteUrl'),
    copyPublicUrlBtn: $('copyPublicUrlBtn'),
    sharePrivateBox: $('sharePrivateBox'),
    shareForm: $('shareForm'),
    shareLabelInput: $('shareLabelInput'),
    shareTtlSelect: $('shareTtlSelect'),
    createShareBtn: $('createShareBtn'),
    shareResultBox: $('shareResultBox'),
    shareResultUrl: $('shareResultUrl'),
    copyShareResultBtn: $('copyShareResultBtn'),
    shareLinksSection: $('shareLinksSection'),
    shareLinkList: $('shareLinkList'),
    shareMsg: $('shareMsg'),
    wxModelSelect: $('wxModelSelect'),
    wxModeTag: $('wxModeTag'),
    wxTokens: $('wxTokens'),
    wxTokenPill: $('wxTokenPill'),
    wxTokenPop: $('wxTokenPop'),
    wxTokenLight: $('wxTokenLight'),
    wxTokenLeft: $('wxTokenLeft'),
    wxTokenResets: $('wxTokenResets'),
    wxTokenStatus: $('wxTokenStatus'),
    wxTokenResetText: $('wxTokenResetText'),
    wxTokenNumbers: $('wxTokenNumbers'),
    wxDisabledNotice: $('wxDisabledNotice'),
    wxMessages: $('wxMessages'),
    wxPendingBox: $('wxPendingBox'),
    wxPendingFile: $('wxPendingFile'),
    wxPendingNotice: $('wxPendingNotice'),
    wxChips: $('wxChips'),
    wxPendingMore: $('wxPendingMore'),
    wxPendingSummary: $('wxPendingSummary'),
    wxDiffStats: $('wxDiffStats'),
    wxDiff: $('wxDiff'),
    wxApplyBtn: $('wxApplyBtn'),
    wxAutoApply: $('wxAutoApply'),
    wxRejectBtn: $('wxRejectBtn'),
    wxForm: $('wxForm'),
    wxPrompt: $('wxPrompt'),
    wxSendBtn: $('wxSendBtn'),
    wxComposer: $('wxComposer'),
    wxAttachBtn: $('wxAttachBtn'),
    wxAttachInput: $('wxAttachInput'),
    wxAttachments: $('wxAttachments'),
    wxMicBtn: $('wxMicBtn'),
    editionLabel: $('editionLabel'),
    wxLimitNotice: $('wxLimitNotice'),
    wxLimitAgentBtn: $('wxLimitAgentBtn'),
    designReportBox: $('designReportBox'),
    designReportTitle: $('designReportTitle'),
    designReportCloseBtn: $('designReportCloseBtn'),
    designReportSummary: $('designReportSummary'),
    designReportList: $('designReportList'),
    wxDesignReport: $('wxDesignReport'),
    wxTemplateRow: $('wxTemplateRow'),
    wxTemplateSelect: $('wxTemplateSelect'),
    carbonTemplateBtn: $('carbonTemplateBtn'),
    carbonTemplateModal: $('carbonTemplateModal'),
    carbonTemplateForm: $('carbonTemplateForm'),
    carbonTemplateList: $('carbonTemplateList'),
    carbonTemplateFile: $('carbonTemplateFile'),
    carbonTemplateCreateBtn: $('carbonTemplateCreateBtn'),
    carbonTemplateMsg: $('carbonTemplateMsg'),
    shareModeTag: $('shareModeTag'),
    shareTeamBox: $('shareTeamBox'),
    shareTeamUrl: $('shareTeamUrl'),
    copyShareTeamUrlBtn: $('copyShareTeamUrlBtn'),
    peopleItem: $('peopleItem'),
    peopleItemLabel: $('peopleItemLabel'),
    peopleTab: $('peopleTab'),
    dataTab: $('dataTab'),
    peoplePanel: $('peoplePanel'),
    peopleAppIdNote: $('peopleAppIdNote'),
    peopleTeamBox: $('peopleTeamBox'),
    peopleTeamUrl: $('peopleTeamUrl'),
    copyPeopleTeamUrlBtn: $('copyPeopleTeamUrlBtn'),
    peopleInviteForm: $('peopleInviteForm'),
    peopleEmailInput: $('peopleEmailInput'),
    peopleInviteBtn: $('peopleInviteBtn'),
    peopleMsg: $('peopleMsg'),
    peopleLinkBox: $('peopleLinkBox'),
    peopleLinkTitle: $('peopleLinkTitle'),
    peopleLinkUrl: $('peopleLinkUrl'),
    copyPeopleLinkBtn: $('copyPeopleLinkBtn'),
    peopleListTitle: $('peopleListTitle'),
    peopleRemovalNote: $('peopleRemovalNote'),
    peopleList: $('peopleList'),
    dataPanel: $('dataPanel'),
    dataEndpoint: $('dataEndpoint'),
    dataExportBtn: $('dataExportBtn'),
    dataImportBtn: $('dataImportBtn'),
    dataImportInput: $('dataImportInput'),
    dataCreateForm: $('dataCreateForm'),
    dataNewName: $('dataNewName'),
    dataNewAccess: $('dataNewAccess'),
    dataNewAccessHint: $('dataNewAccessHint'),
    dataNewEditOthersRow: $('dataNewEditOthersRow'),
    dataNewEditOthers: $('dataNewEditOthers'),
    dataCreateBtn: $('dataCreateBtn'),
    dataMsg: $('dataMsg'),
    dataCollectionsTitle: $('dataCollectionsTitle'),
    dataCollectionList: $('dataCollectionList'),
    dataDocsSection: $('dataDocsSection'),
    dataDocsTitle: $('dataDocsTitle'),
    dataDocsCloseBtn: $('dataDocsCloseBtn'),
    dataDocList: $('dataDocList'),
    dataLoadMoreBtn: $('dataLoadMoreBtn')
  };


  // ---------------------------------------------------------------------------
  // Status + errors
  // ---------------------------------------------------------------------------

  // Status floats over the bottom of the preview and clears itself: a few seconds for news, longer for errors.
  let statusTimer = 0;
  function setStatus(msg, isError = false) {
    els.statusMsg.textContent = msg ? `${isError ? '⚠ Error: ' : '✓ '}${msg}` : '';
    els.statusMsg.title = els.statusMsg.textContent;
    els.statusMsg.classList.toggle('status-msg--error', Boolean(isError));
    clearTimeout(statusTimer);
    if (msg) statusTimer = setTimeout(() => setStatus(''), isError ? 15000 : 6000);
  }

  function friendlyStatusMessage(status) {
    if (status === 401) return 'Your session has expired. Please sign in again.';
    if (status === 403) return "You don't have permission to do that.";
    if (status === 404) return "That item couldn't be found. It may have been removed.";
    if (status === 413) return 'That upload is too large (the limit is 20 MB).';
    if (status === 429) return 'Too many requests. Wait a moment and try again.';
    if (status === 502 || status === 503 || status === 504) return 'The studio is waking up after being idle. Try again in a few seconds.';
    if (status >= 500) return 'The studio hit a problem. Wait a moment and try again.';
    return `The request didn't work (code ${status}).`;
  }

  function redirectToLogin() {
    // Redirect at most once per minute so a misconfigured login can never loop.
    let last = 0;
    try {
      last = Number(sessionStorage.getItem(AUTH_REDIRECT_KEY)) || 0;
    } catch {
      /* storage unavailable */
    }
    if (Date.now() - last < AUTH_REDIRECT_WINDOW_MS) return false;
    try {
      sessionStorage.setItem(AUTH_REDIRECT_KEY, String(Date.now()));
    } catch {
      /* storage unavailable */
    }
    window.location.href = '/auth/login';
    return true;
  }

  let outageTimer = null;
  function showOutageNotice(message) {
    const box = document.getElementById('outageNotice');
    const text = document.getElementById('outageNoticeText');
    if (!box || !text) return;
    text.textContent = message;
    box.classList.remove('hidden');
    clearTimeout(outageTimer);
    outageTimer = setTimeout(() => box.classList.add('hidden'), 5 * 60 * 1000);
  }
  document.getElementById('outageNoticeClose')?.addEventListener('click', () => document.getElementById('outageNotice')?.classList.add('hidden'));

  // After idle, Code Engine wakes the app from zero and may answer 500/502/503/504 itself (no JSON
  // error body) for 10-30 seconds. Reads retry with backoff for up to ~60 seconds; writes never retry.
  const WAKE_RETRY_DELAYS_MS = [2000, 5000, 10000, 20000, 20000];

  function isPlatformWakeError(res, data) {
    return [500, 502, 503, 504].includes(res.status) && !(typeof data?.error === 'string' && data.error.trim());
  }

  const readJson = (res) => res.json().catch(() => ({}));

  async function apiJson(url, options = {}, readBody = readJson) {
    const method = String(options.method || 'GET').toUpperCase();
    const canRetry = method === 'GET' || method === 'HEAD';
    let res;
    let data;
    for (let attempt = 0; ; attempt += 1) {
      try {
        res = await fetch(url, {
          credentials: 'same-origin',
          ...options,
          headers: {
            'Content-Type': 'application/json',
            ...(options.headers || {})
          }
        });
        data = await (res.ok ? readBody : readJson)(res);
      } catch {
        throw new Error("Couldn't reach the studio. Check your connection and try again.");
      }
      if (!canRetry || attempt >= WAKE_RETRY_DELAYS_MS.length || !isPlatformWakeError(res, data)) break;
      await new Promise((resolve) => setTimeout(resolve, WAKE_RETRY_DELAYS_MS[attempt]));
    }
    if (res.status === 401) {
      redirectToLogin();
      const err = new Error(friendlyStatusMessage(401));
      err.status = 401;
      throw err;
    }
    if (!res.ok) {
      const serverMsg = typeof data?.error === 'string' && data.error.trim() ? data.error.trim() : '';
      const err = new Error(serverMsg || friendlyStatusMessage(res.status));
      err.status = res.status;
      err.data = data;
      // IBM Cloud itself is down (not the studio waking up): say so, with the IBM Cloud status link.
      if (data?.outage) showOutageNotice(serverMsg);
      throw err;
    }
    try {
      sessionStorage.removeItem(AUTH_REDIRECT_KEY);
    } catch {
      /* storage unavailable */
    }
    return data;
  }

  // For plain navigations (downloads) that would otherwise show a raw JSON 401.
  async function ensureSignedIn() {
    const status = await apiJson('/api/auth/status');
    if (!status.authenticated) {
      redirectToLogin();
      throw new Error(friendlyStatusMessage(401));
    }
  }

  function navigateDownload(url) {
    ensureSignedIn()
      .then(() => {
        window.location.href = url;
      })
      .catch((err) => setStatus(err.message, true));
  }

  // ---------------------------------------------------------------------------
  // Owner preview (short-lived /s/<previewToken>/ URL)
  // ---------------------------------------------------------------------------

  function decodeTokenExpiry(url) {
    try {
      const m = /\/s\/(evs_[^/]+)\//.exec(new URL(url, window.location.href).pathname);
      if (!m) return 0;
      const payloadB64 = m[1].slice(4).split('.')[0].replace(/-/g, '+').replace(/_/g, '/');
      const payload = JSON.parse(atob(payloadB64 + '='.repeat((4 - (payloadB64.length % 4)) % 4)));
      return Number(payload.exp) || 0;
    } catch {
      return 0;
    }
  }

  function schedulePreviewRefresh() {
    clearTimeout(state.previewTimer);
    if (!state.previewExpiresAt) return;
    const delay = Math.max(30 * 1000, state.previewExpiresAt - Date.now() - PREVIEW_REFRESH_MARGIN_MS);
    state.previewTimer = setTimeout(() => {
      refreshPreviewUrl(true)
        .then(() => setPreviewFrame())
        .catch(() => {});
    }, delay);
  }

  async function refreshPreviewUrl(force = false) {
    const fresh = state.previewUrl && state.previewExpiresAt - Date.now() > PREVIEW_REFRESH_MARGIN_MS;
    if (fresh && !force) return state.previewUrl;
    try {
      const data = await apiJson('/api/share/preview');
      if (!data || typeof data.url !== 'string' || !data.url) throw new Error('No preview URL');
      state.previewUrl = data.url;
      state.previewExpiresAt = decodeTokenExpiry(data.url) || Date.now() + PREVIEW_TTL_MS;
    } catch (err) {
      if (err.status === 401) throw err;
      // Older backend / single-origin fallback: same-origin sandboxed /site/.
      state.previewUrl = PREVIEW_FALLBACK_URL;
      state.previewExpiresAt = Date.now() + PREVIEW_TTL_MS;
    }
    els.openSiteBtn.href = state.previewUrl;
    schedulePreviewRefresh();
    return state.previewUrl;
  }

  function cacheBusted(url) {
    const u = new URL(url, window.location.href);
    if (state.previewPage !== 'index.html') {
      u.pathname = `${u.pathname.replace(/\/$/, '')}/${state.previewPage.split('/').map(encodeURIComponent).join('/')}`;
    }
    u.searchParams.set('t', String(Date.now()));
    return u.toString();
  }

  const PREVIEW_SANDBOX = 'allow-scripts allow-forms allow-popups';

  /**
   * Ordinary modern builds need allow-same-origin: module scripts loaded with crossorigin (Vite, Next, Astro),
   * localStorage, and Vibes Data's /_data calls all fail in an opaque origin, which blanks the preview. It is only
   * added when the preview is on a different origin from the studio (always true when deployed, where the site is
   * its own app), so the page can never reach studio cookies or APIs. The single-origin fallback stays opaque.
   */
  function previewSandboxFor(url) {
    if (!url) return PREVIEW_SANDBOX;
    let origin;
    try {
      origin = new URL(url, window.location.href).origin;
    } catch {
      return PREVIEW_SANDBOX;
    }
    return origin && origin !== 'null' && origin !== window.location.origin ? `${PREVIEW_SANDBOX} allow-same-origin` : PREVIEW_SANDBOX;
  }

  function setPreviewFrame() {
    if (!state.previewUrl) return;
    // Set the sandbox before src: flags apply to the next navigation.
    const sandbox = previewSandboxFor(state.previewUrl);
    if (els.previewFrame.getAttribute('sandbox') !== sandbox) els.previewFrame.setAttribute('sandbox', sandbox);
    state.previewLoading = true;
    state.helloId = null;
    setPageKnown(state.pageKnown || !writing()); // the other page may have been the one a message is about
    els.previewFrame.src = cacheBusted(state.previewUrl);
  }

  function reloadPreview() {
    refreshPreviewUrl()
      .then(setPreviewFrame)
      .catch((err) => setStatus(err.message, true));
  }

  els.openSiteBtn.addEventListener('click', (e) => {
    const stale = !state.previewUrl || state.previewExpiresAt - Date.now() < 60 * 1000;
    if (!stale) return; // the href is current; let the link open normally
    e.preventDefault();
    refreshPreviewUrl(true)
      .then((url) => {
        const w = window.open(url, '_blank', 'noopener,noreferrer');
        if (!w) setStatus('Preview link refreshed. Press "Launch" again to open it.');
      })
      .catch((err) => setStatus(err.message, true));
  });

  // ---------------------------------------------------------------------------
  // Modals: focus in, trap Tab, Escape closes, restore focus
  // ---------------------------------------------------------------------------

  const FOCUSABLE =
    'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  const modalReturnFocus = new Map();
  const modalOnClose = new Map();

  function visibleFocusables(modal) {
    return Array.from(modal.querySelectorAll(FOCUSABLE)).filter(
      (el) => el.offsetParent !== null || el === document.activeElement
    );
  }

  function openModal(modal, onClose, trigger) {
    const active = document.activeElement;
    modalReturnFocus.set(modal, active && active !== document.body ? active : trigger);
    if (onClose) modalOnClose.set(modal, onClose);
    modal.classList.remove('hidden');
    const heading = modal.querySelector('h2[tabindex="-1"]');
    (heading || visibleFocusables(modal)[0] || modal).focus();
  }

  function closeModal(modal) {
    if (modal.classList.contains('hidden')) return;
    modal.classList.add('hidden');
    const cb = modalOnClose.get(modal);
    if (cb) cb();
    let back = modalReturnFocus.get(modal);
    modalReturnFocus.delete(modal);
    // A trigger that moved into the ⋮ menu is hidden by now: return focus to the menu button instead.
    if (back && back.offsetParent === null && els.moreMenuBtn.offsetParent !== null) back = els.moreMenuBtn;
    if (back && typeof back.focus === 'function') back.focus();
  }

  document.querySelectorAll('.modal-backdrop').forEach((modal) => {
    modal.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeModal(modal);
        return;
      }
      if (e.key !== 'Tab') return;
      const items = visibleFocusables(modal);
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || !modal.contains(document.activeElement) || document.activeElement.matches('h2'))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    });
    modal.addEventListener('mousedown', (e) => {
      if (e.target === modal) closeModal(modal);
    });
    modal.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(modal));
    });
  });

  // ---------------------------------------------------------------------------
  // Files + versions
  // ---------------------------------------------------------------------------

  const fileMeta = (filePath) => state.manifest?.files.find((f) => f.path === filePath);
  /** The text of a file as it is on the site, with plain line breaks: what the AI is given and compared with. */
  const fileText = (filePath) => String(state.contents[filePath] ?? '').replace(/\r\n?/g, '\n');

  /** The files the AI can change, and how messages name one: with a single file there's nothing to tell apart. */
  const editableFiles = () => (state.manifest?.files || []).filter((f) => f.editable).map((f) => f.path);
  const severalFiles = () => editableFiles().length > 1;
  const onlyFile = (filePath) => { const all = editableFiles(); return all.length === 1 && all[0] === filePath; };
  const nameOf = (filePath) => (onlyFile(filePath) ? 'your page' : filePath);
  const NameOf = (filePath) => (onlyFile(filePath) ? 'Your page' : filePath);

  function renderPromptHint() {
    els.wxPrompt.placeholder = severalFiles() && state.pageKnown ? `Ask for a change to ${state.previewPage}…` : 'Ask for a change…';
  }
  const writing = () => Boolean(els.wxPrompt.value.trim());
  function setPageKnown(known) {
    state.pageKnown = known;
    renderPromptHint();
  }

  /** The page the preview shows next. When it has to move while a message is being written, Send says so first. */
  function showPage(filePath) {
    if (filePath === state.leftPage) state.leftPage = null;
    else if (writing() && state.previewPage !== filePath) state.leftPage ||= state.previewPage;
    state.previewPage = filePath;
    renderPromptHint();
  }
  els.wxPrompt.addEventListener('input', () => {
    if (writing()) return;
    state.leftPage = null;
    if (!state.pageKnown) sayHello();
  });

  // Upload progress: shown only while an upload runs and briefly after, then dismissed.
  let uploadProgressTimer = null;
  function showUploadProgress(phase, title, paths = []) {
    clearTimeout(uploadProgressTimer);
    els.uploadProgress.classList.remove('hidden', 'is-done', 'is-error');
    if (phase !== 'running') els.uploadProgress.classList.add(phase === 'error' ? 'is-error' : 'is-done');
    els.uploadProgressTitle.textContent = title;
    els.uploadProgressList.replaceChildren();
    const shown = paths.slice(0, 12);
    for (const p of shown) {
      const li = document.createElement('li');
      li.textContent = `${phase === 'done' ? '✓ ' : ''}${p}`;
      els.uploadProgressList.appendChild(li);
    }
    if (paths.length > shown.length) {
      const li = document.createElement('li');
      li.textContent = `…and ${paths.length - shown.length} more`;
      els.uploadProgressList.appendChild(li);
    }
    if (phase !== 'running') {
      uploadProgressTimer = setTimeout(() => els.uploadProgress.classList.add('hidden'), phase === 'error' ? 8000 : 4000);
    }
  }

  async function refreshWorkspace() {
    const data = await apiJson('/api/site');
    state.manifest = data.manifest;
    state.contents = data.contents || {};
    if (!fileMeta(state.previewPage)) showPage('index.html');
    renderPromptHint();
    await refreshVersions();
  }

  /** A file as it is on the site right now, with the hash that a save is checked against. */
  async function readLive(filePath) {
    try {
      return await apiJson(`/api/site/file?path=${encodeURIComponent(filePath)}`, {}, async (res) => ({ text: await res.text(), sha: res.headers.get('X-Content-SHA256') }));
    } catch (err) {
      if (err.status === 404) return { text: null, sha: null };
      throw err;
    }
  }

  const editor = window.AiEdits.createEditor({
    readLive,
    put: (body) => apiJson('/api/site/file', { method: 'PUT', body: JSON.stringify(body) }),
    putAll: (body) => apiJson('/api/site/files', { method: 'PUT', body: JSON.stringify(body) })
  });
  let tabStorage = null;
  let allTabs = null;
  try {
    tabStorage = window.sessionStorage;
    allTabs = window.localStorage;
  } catch {
    // blocked: suggestions then last only as long as the page
  }
  const suggestions = window.AiEdits.createSuggestions(tabStorage, allTabs);
  window.addEventListener('storage', (e) => {
    if (suggestions.signedOutElsewhere(e.key)) renderSuggestions();
  });

  async function restoreVersion(ver) {
    const when = ver.updatedAt ? new Date(ver.updatedAt).toLocaleString() : ver.versionId;
    const ok = window.confirm(
      `Restore the snapshot from ${when}?\n\nThis replaces your whole live site with that version. Your current site is kept as a snapshot, so you can switch back.`
    );
    if (!ok) return false;
    try {
      await apiJson(`/api/site/versions/${encodeURIComponent(ver.versionId)}/restore`, { method: 'POST', body: '{}' });
      await refreshWorkspace();
      reloadPreview();
      setStatus(`Restored the version from ${when}`);
      return true;
    } catch (err) {
      setStatus(err.message, true);
      return false;
    }
  }

  async function restoreVersionFile(ver, filePath) {
    const when = ver.updatedAt ? new Date(ver.updatedAt).toLocaleString() : ver.versionId;
    const ok = window.confirm(
      `Restore ${filePath} as it was on ${when}?\n\nOnly this file changes; the rest of your site stays as it is. The current site is kept in History.`
    );
    if (!ok) return false;
    try {
      await apiJson(`/api/site/versions/${encodeURIComponent(ver.versionId)}/restore`, {
        method: 'POST',
        body: JSON.stringify({ path: filePath })
      });
      await refreshWorkspace();
      reloadPreview();
      setStatus(`Restored ${filePath} from ${when}`);
      return true;
    } catch (err) {
      setStatus(err.message, true);
      return false;
    }
  }

  function actorText(actor) {
    if (!actor) return '';
    if (actor.kind === 'owner') return 'You';
    if (actor.kind === 'agent') return `Agent: ${actor.name || 'agent'}`;
    if (actor.kind === 'ai') return `AI: ${(actor.name || 'watsonx.ai').replace(/^[^/]+\//, '')}`;
    return '';
  }

  // ---- Compare a version with the one before it ----
  const versionManifestCache = new Map();
  async function getVersionManifest(versionId) {
    if (!versionManifestCache.has(versionId)) {
      const data = await apiJson(`/api/site/versions/${encodeURIComponent(versionId)}`);
      versionManifestCache.set(versionId, data.version);
    }
    return versionManifestCache.get(versionId);
  }

  async function getVersionText(versionId, filePath) {
    const data = await apiJson(`/api/site/versions/${encodeURIComponent(versionId)}/file?path=${encodeURIComponent(filePath)}`);
    return data.content;
  }

  /** Files that differ between two version manifests: added, removed or changed. */
  async function changedFiles(newer, older, newerId, olderId) {
    const before = new Map((older?.files || []).map((f) => [f.path, f]));
    const after = new Map((newer?.files || []).map((f) => [f.path, f]));
    const out = [];
    for (const [path, f] of after) {
      const prev = before.get(path);
      if (!prev) out.push({ path, change: 'added', editable: f.editable, after: f });
      else if (f.sha && prev.sha) {
        if (f.sha !== prev.sha) out.push({ path, change: 'changed', editable: f.editable, before: prev, after: f });
      } else if (f.size !== prev.size) out.push({ path, change: 'changed', editable: f.editable, before: prev, after: f });
      else if (f.editable && olderId) {
        // Versions saved before content hashes: compare the text itself.
        const [a, b] = await Promise.all([getVersionText(olderId, path), getVersionText(newerId, path)]);
        if (a !== b) out.push({ path, change: 'changed', editable: true, before: prev, after: f });
      }
    }
    for (const [path, f] of before) {
      if (!after.has(path)) out.push({ path, change: 'removed', editable: f.editable, before: f });
    }
    return out.sort((x, y) => x.path.localeCompare(y.path));
  }

  async function showVersionFileDiff(ver, older, item) {
    els.versionRestoreFileBtn.classList.toggle('hidden', item.change === 'removed');
    els.versionRestoreFileBtn.onclick = async () => {
      if (await restoreVersionFile(ver, item.path)) closeModal(els.versionModal);
    };
    if (!item.editable) {
      els.versionDiff.replaceChildren();
      els.versionDiff.classList.add('hidden');
      const size = (f) => (f ? `${f.size.toLocaleString()} bytes` : 'none');
      els.versionDiffStats.textContent = `${item.path} ${item.change} (${size(item.before)} → ${size(item.after)}). It isn't a text file, so there are no lines to compare.`;
      return;
    }
    els.versionDiffStats.textContent = `Loading ${item.path}…`;
    const [oldText, newText] = await Promise.all([
      item.change === 'added' || !older ? '' : getVersionText(older.versionId, item.path),
      item.change === 'removed' ? '' : getVersionText(ver.versionId, item.path)
    ]);
    renderDiff(oldText, newText, { box: els.versionDiff, stats: els.versionDiffStats });
  }

  async function openVersionCompare(ver, older, trigger) {
    versionManifestCache.clear();
    const when = ver.updatedAt ? new Date(ver.updatedAt).toLocaleString() : ver.versionId;
    els.versionModalTitle.textContent = ver.summary || 'Changes in this version';
    els.versionModalMeta.textContent = [when, actorText(ver.actor), older ? 'Compared with the version before it.' : 'The oldest saved version: every file is shown as added.']
      .filter(Boolean)
      .join(' · ');
    els.versionChangeList.replaceChildren();
    els.versionDiff.replaceChildren();
    els.versionDiffStats.textContent = 'Comparing…';
    els.versionRestoreFileBtn.classList.add('hidden');
    els.versionRestoreAllBtn.onclick = async () => {
      if (await restoreVersion(ver)) closeModal(els.versionModal);
    };
    openModal(els.versionModal, null, trigger);
    try {
      const [newer, olderManifest] = await Promise.all([
        getVersionManifest(ver.versionId),
        older ? getVersionManifest(older.versionId) : Promise.resolve(null)
      ]);
      const items = await changedFiles(newer, olderManifest, ver.versionId, older?.versionId);
      if (!items.length) {
        els.versionDiffStats.textContent = 'No file changed in this version (it may be a restore of identical content).';
        return;
      }
      const buttons = items.map((item) => {
        const li = document.createElement('li');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `version-change version-change--${item.change}`;
        btn.textContent = `${item.change === 'added' ? '+' : item.change === 'removed' ? '−' : '~'} ${item.path}`;
        btn.setAttribute('aria-label', `${item.path}, ${item.change}`);
        btn.addEventListener('click', () => {
          buttons.forEach((b) => b.setAttribute('aria-current', 'false'));
          btn.setAttribute('aria-current', 'true');
          showVersionFileDiff(ver, older, item).catch((err) => {
            els.versionDiffStats.textContent = err.message;
          });
        });
        li.appendChild(btn);
        els.versionChangeList.appendChild(li);
        return btn;
      });
      buttons[0].click();
    } catch (err) {
      els.versionDiffStats.textContent = err.message;
    }
  }

  async function togglePin(ver) {
    try {
      await apiJson(`/api/site/versions/${encodeURIComponent(ver.versionId)}/pin`, {
        method: 'POST',
        body: JSON.stringify({ pinned: !ver.pinned })
      });
      await refreshVersions();
      setStatus(ver.pinned ? 'Unpinned. It will drop out after 15 newer versions.' : 'Pinned. This version is kept until you unpin it.');
    } catch (err) {
      setStatus(err.message, true);
    }
  }

  async function refreshVersions() {
    const data = await apiJson('/api/site/versions');
    const versions = data.versions || [];
    // The repo the site was last deployed from, if its last whole-site save was a deploy.
    state.deployedFrom = versions.find((v) => v.source !== 'editor')?.deploy?.repo || null;
    els.versionList.replaceChildren();
    versions.forEach((ver, idx) => {
      const older = versions[idx + 1] || null;
      const when = new Date(ver.updatedAt).toLocaleString();
      const li = document.createElement('li');
      li.className = `version-item${ver.pinned ? ' version-item--pinned' : ''}`;

      const sum = document.createElement('div');
      sum.className = 'version-summary';
      sum.textContent = ver.summary || ver.source;

      if (ver.deploy && ver.deploy.repo) {
        const tag = document.createElement('span');
        tag.className = 'tag tag--purple version-deploy-tag';
        tag.textContent = ver.deploy.via === 'github-webhook' ? 'Webhook' : 'Deploy key';
        sum.prepend(tag, ' ');
        if (ver.deploy.commit) sum.title = `Commit ${ver.deploy.commit}`;
      }

      const time = document.createElement('div');
      time.className = 'version-time';
      time.textContent = [when, `${ver.fileCount} file(s)`, actorText(ver.actor), ver.pinned ? 'Pinned' : '']
        .filter(Boolean)
        .join(' · ');

      const row = document.createElement('div');
      row.className = 'version-actions';

      const changes = document.createElement('button');
      changes.className = 'bx-btn bx-btn--ghost bx-btn--sm';
      changes.type = 'button';
      changes.textContent = 'Changes';
      changes.setAttribute('aria-label', `Changes in the version from ${when}`);
      changes.addEventListener('click', () => openVersionCompare(ver, older, changes));

      const pin = document.createElement('button');
      pin.className = 'bx-btn bx-btn--ghost bx-btn--sm';
      pin.type = 'button';
      pin.textContent = ver.pinned ? 'Unpin' : 'Pin';
      pin.setAttribute('aria-pressed', ver.pinned ? 'true' : 'false');
      pin.setAttribute('aria-label', `${ver.pinned ? 'Unpin' : 'Pin'} the version from ${when}`);
      pin.addEventListener('click', () => togglePin(ver));

      const btn = document.createElement('button');
      btn.className = 'bx-btn bx-btn--secondary bx-btn--sm';
      btn.type = 'button';
      btn.textContent = 'Restore';
      btn.setAttribute('aria-label', `Restore the whole site from ${when}`);
      btn.addEventListener('click', () => restoreVersion(ver));

      row.append(changes, pin, btn);
      li.append(sum, time, row);
      els.versionList.appendChild(li);
    });
  }

  // ---------------------------------------------------------------------------
  // Posture + watsonx availability
  // ---------------------------------------------------------------------------

  // The monthly AI allowance: a small pill that says how much is left; the numbers and the reset date are a click away.
  function updateTokenMeter(wx) {
    const m = window.TokenMeter.describe({
      used: wx?.usage?.totalTokens,
      limit: wx?.monthlyTokenLimit,
      month: wx?.usage?.month,
      blocked: state.wxAccountUsedUp
    });
    const resets = new Date(`${m.resets}T00:00:00Z`).toLocaleDateString(undefined, { month: 'long', day: 'numeric', timeZone: 'UTC' });
    els.wxTokens.classList.toggle('hidden', wx?.enabled === false);
    els.wxTokenLight.className = `wx-token-light is-${m.tone}`;
    els.wxTokenLeft.textContent = m.left;
    els.wxTokenResets.textContent = `, resets ${resets}`;
    els.wxTokenStatus.textContent = m.status;
    els.wxTokenResetText.textContent = `Resets ${resets} (UTC)`;
    els.wxTokenNumbers.textContent = m.numbers;
    showTokenLimit(m.usedUp);
  }

  function setTokenPop(open) {
    els.wxTokenPop.hidden = !open;
    els.wxTokenPill.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  const tokenPopOpen = () => !els.wxTokenPop.hidden;
  els.wxTokenPill.addEventListener('click', () => setTokenPop(!tokenPopOpen()));
  // Capture: Escape closes the details first, and the panel only on the next press.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !tokenPopOpen()) return;
    e.preventDefault();
    e.stopPropagation();
    setTokenPop(false);
    els.wxTokenPill.focus();
  }, true);
  document.addEventListener('pointerdown', (e) => {
    if (tokenPopOpen() && !els.wxTokens.contains(e.target)) setTokenPop(false);
  });
  els.wxTokens.addEventListener('focusout', (e) => {
    if (e.relatedTarget && !els.wxTokens.contains(e.relatedTarget)) setTokenPop(false);
  });
  window.addEventListener('blur', () => setTokenPop(false)); // a click in the preview goes to its own window

  // Out of free tokens: say so, and point to connecting the owner's own coding agent instead.
  function showTokenLimit(show) {
    state.wxLimitReached = Boolean(show);
    els.wxLimitNotice.classList.toggle('hidden', !show);
    els.wxSendBtn.disabled = Boolean(show) || state.wxDisabled || state.generating;
    for (const chip of document.querySelectorAll('.chip-btn')) chip.disabled = Boolean(show) || state.wxDisabled;
  }

  function applyWatsonxAvailability(wx) {
    const disabled = wx && wx.enabled === false;
    state.wxDisabled = Boolean(disabled);
    els.wxDisabledNotice.classList.toggle('hidden', !disabled);
    if (disabled) {
      els.wxDisabledNotice.textContent =
        'ⓘ The AI assistant is turned off for this deployment, so it can\'t suggest changes. You can still upload and share your site, or connect your own agent. To turn it on, set enable_watsonx_ai to true in IBM Cloud Projects, then validate and deploy.';
    }
    for (const el of [els.wxPrompt, els.wxSendBtn, els.wxModelSelect, els.wxAttachBtn, els.wxMicBtn, ...document.querySelectorAll('.chip-btn')]) {
      el.disabled = Boolean(disabled);
    }
    showTokenLimit(state.wxLimitReached);
    els.wxForm.setAttribute('aria-disabled', disabled ? 'true' : 'false');
  }

  /** The watsonx.ai project behind the assistant: what's wrong with it, if anything, and deleting it. */
  async function refreshAiProject() {
    const { project: p } = await apiJson('/api/ai-project');
    els.aiProjectBox.classList.toggle('hidden', !p);
    const off = Boolean(p && ['missing', 'deleted'].includes(p.state));
    els.wxProjectNotice.textContent = off ? `ⓘ ${p.message}` : '';
    els.wxProjectNotice.classList.toggle('hidden', !off);
    if (off) $('postureAssistant')?.querySelector('.posture-v')?.replaceChildren('Off: no AI project');
    if (!p) return;
    els.aiProjectText.textContent = [p.name ? `${p.name}.` : '', p.message, p.deleteNote, p.offer].filter(Boolean).join(' ');
    els.aiProjectSteps.textContent = p.joinSteps || '';
    els.aiProjectSteps.classList.toggle('hidden', !p.joinSteps);
    els.aiProjectLink.classList.toggle('hidden', !p.url);
    if (p.url) els.aiProjectLink.href = p.url;
    els.aiProjectAddBtn.classList.toggle('hidden', !p.canAddYou);
    els.aiProjectDeleteBtn.classList.toggle('hidden', !p.canDelete);
  }

  async function joinAiProject() {
    els.aiProjectAddBtn.disabled = true;
    els.aiProjectMsg.textContent = 'Adding you…';
    els.aiProjectMsg.textContent = await apiJson('/api/ai-project', { method: 'POST', body: '{}' }).then(() => "You're an Admin of the AI project. watsonx may ask you to accept an invitation first.", (err) => err.message);
    els.aiProjectAddBtn.disabled = false;
    await refreshAiProject().catch(() => {});
  }

  async function deleteAiProject() {
    if (!window.confirm('Delete the AI project?\n\nEverything in it goes too, also work of your own. An undeploy tries to delete it as well, but watsonx may refuse then. The AI assistant is then off, until you change the hidden input renew_ai_project and deploy. Your site is not affected.')) return;
    els.aiProjectDeleteBtn.disabled = true;
    els.aiProjectMsg.textContent = 'Deleting… this can take a minute.';
    try {
      await apiJson('/api/ai-project', { method: 'DELETE' });
      els.aiProjectMsg.textContent = 'The AI project is deleted.';
    } catch (err) {
      els.aiProjectMsg.textContent = err.message;
    }
    els.aiProjectDeleteBtn.disabled = false;
    await refreshAiProject().catch(() => {});
  }

  function shareModeLabel(mode) {
    if (mode === 'public') return 'Public (anyone with the address)';
    if (mode === 'private') return 'Private (sharing off)';
    if (mode === 'link') return 'Share links only (expiring)';
    if (mode === 'users') return 'Team sign-in (invited colleagues) + share links';
    return null;
  }

  /** The network rule on the site bucket, said plainly: only "enabled" blocks anything. */
  function cbrText(mode) {
    if (mode === 'off') return 'Off: this deployment has no network rule (enable_cbr = false). Access is still limited by IAM';
    if (mode === 'enabled') return 'Enforced: blocks access from outside the allowed zone';
    if (mode === 'disabled') return 'Rule created but turned off';
    if (mode === 'report') return 'Report-only: logs, blocks nothing';
    return mode;
  }

  const SHARE_BADGES = {
    users: { text: 'Sharing: team sign-in', title: 'Invited colleagues (and you) open the site after signing in. Share links also work.' },
    link: { text: 'Sharing: links', title: 'Only people you send an expiring share link to can see the site.' },
    public: { text: 'Sharing: public', title: 'Anyone with the site address can see it.' },
    private: { text: 'Sharing: private', title: 'Only you can see the site, in the studio preview.' }
  };

  function applyShareBadge(mode) {
    const badge = SHARE_BADGES[mode];
    if (!badge) return;
    els.shareModeTag.textContent = badge.text.replace(/^Sharing: /, '');
  }

  function applyInternalTools(posture) {
    const inviteEnabled = Boolean(posture?.colleagues?.inviteEnabled);
    const dataEnabled = Boolean(posture?.data?.enabled);
    // People and Data share one item in ⋮ and one panel; each sub-view shows only when its feature is on.
    els.peopleItem.classList.toggle('hidden', !inviteEnabled && !dataEnabled);
    els.peopleItemLabel.textContent = inviteEnabled ? 'People' : 'Data';
    els.peopleItem.querySelector('.util-icon-people').classList.toggle('hidden', !inviteEnabled);
    els.peopleItem.querySelector('.util-icon-data').classList.toggle('hidden', inviteEnabled);
    els.peopleTab.classList.toggle('hidden', !inviteEnabled);
    els.dataTab.classList.toggle('hidden', !dataEnabled);
    els.peopleFlyout.querySelector('.subview-tabs').classList.toggle('hidden', !(inviteEnabled && dataEnabled));
    els.peopleFlyout.setAttribute('aria-label', inviteEnabled && dataEnabled ? 'People and data' : inviteEnabled ? 'People' : 'Data');
    els.exportZipDataNote.classList.toggle('hidden', !dataEnabled);
    if (!inviteEnabled && openFlyoutName === 'people') setFlyout(dataEnabled ? 'data' : null, { focus: false });
    if (!dataEnabled && openFlyoutName === 'data') setFlyout(inviteEnabled ? 'people' : null, { focus: false });
    applyEdition(posture);
    layoutHeaderUtils();
  }

  // The edition, shown in the ⋮ menu: Internal Tools, Carbon or Quickstart, read from what's turned on.
  function applyEdition(posture) {
    const edition =
      posture?.colleagues?.inviteEnabled || posture?.data?.enabled
        ? 'Internal Tools'
        : posture?.designSystem === 'carbon'
          ? 'Carbon'
          : 'Quickstart';
    els.editionLabel.textContent = `Edition: ${edition}`;
    els.editionLabel.classList.remove('hidden');
  }

  async function refreshPosture() {
    const posture = await apiJson('/api/posture');
    state.posture = posture;

    const sec = posture.security || {};
    const wx = posture.watsonx || {};
    const mp = posture.managementPlane || { provider: 'IBM Cloud Projects', environment: 'production' };
    if (els.envBadge) els.envBadge.textContent = `${mp.environment} · ${String(posture.storage?.mode || '').toUpperCase()} · CBR:${sec.cbrEnforcementMode}`;
    // Only flag the unusual states; a working assistant needs no label.
    const wxMode = wx.enabled === false ? 'Off' : wx.mockMode ? 'Mock mode' : '';
    els.wxModeTag.textContent = wxMode;
    els.wxModeTag.classList.toggle('hidden', !wxMode);

    if (els.wxModelSelect.options.length === 0) {
      for (const m of wx.supportedModels || []) {
        const opt = document.createElement('option');
        opt.value = m.id;
        // Short name in the composer; the full label stays as the tooltip.
        opt.textContent = String(m.label).replace(/\s*\(.*\)\s*$/, '');
        opt.title = m.label;
        if (m.id === wx.defaultModelId) opt.selected = true;
        els.wxModelSelect.appendChild(opt);
      }
    }
    state.wxAccountUsedUp = false;
    updateTokenMeter(wx);
    applyWatsonxAvailability(wx);
    applyDesignMode(posture);
    applyInternalTools(posture);
    applyPasskeyMode(sec.signinMethod === 'passkey');

    const shareMode = sec.shareMode || posture.share?.mode || state.share?.mode;
    applyShareBadge(shareMode);
    const visibility =
      shareModeLabel(shareMode) || (sec.publicHostedSite ? 'Public' : 'Private (Owner Only)');

    const cards = [
      ['Management Plane', `${mp.provider} (${mp.environment})`],
      ['IBM Cloud Project', mp.projectId ? `${mp.projectId}` : 'Managed via Projects Console'],
      ['Signed-In Owner', `${posture.user?.email} (${posture.user?.authMethod})`],
      sec.signinMethod === 'passkey'
        ? ['Owner Sign-In', `${sec.ownerPasskeys} passkey${sec.ownerPasskeys === 1 ? '' : 's'} for ${sec.passkeyHostname || 'this address'}, with device unlock required`]
        : ['App ID Single-User Lock', sec.appIdOidcEnabled ? 'OIDC Active (Signup Disabled)' : 'Local Dev Mode'],
      ['IAM Trusted Profile', sec.trustedProfileId || 'Not configured (Local)'],
      ['Compute Resource Token', sec.trustedProfileTokenMounted ? 'Mounted & Active' : sec.iamAuthMethod],
      ['Network Rule (CBR)', cbrText(sec.cbrEnforcementMode)],
      ['Storage Backend', posture.storage?.cosBucket ? `Cloud Object Storage (${posture.storage.cosBucket})` : 'Local Dev Store'],
      ['Hosted Site Sharing', visibility],
      ['watsonx.ai Assistant', wx.enabled === false ? 'Turned off' : wx.mockMode ? 'Mock mode' : 'Live'],
      ['Agent API Tokens', sec.agentTokensActiveCount > 0 ? `${sec.agentTokensActiveCount} active (opt-in)` : '0 active (disabled by default)'],
      ['HTTP MCP Endpoint', sec.mcpEndpointEnabled ? 'POST /api/mcp (Bearer required)' : 'Disabled'],
      ['Invited Colleagues', posture.colleagues?.inviteEnabled ? 'On (People panel)' : 'Off (colleague_access = none)'],
      ['Vibes Data', posture.data?.enabled ? `On · ${posture.data.backend === 'cloudant' ? `Cloudant${posture.data.database ? ` (${posture.data.database})` : ''}` : 'Local Dev Store'}` : 'Off (enable_vibes_data = false)'],
      ['Design System', posture.designSystem === 'carbon' ? `IBM Carbon v${posture.carbon?.version || ''} · checks: ${posture.designEnforcement}` : 'None (design_system = none)'],
      ['Container Runtime', `Non-root UID ${sec.nonRootContainerUid} · Zero npm deps`]
    ];

    els.postureGrid.replaceChildren();
    for (const [k, v] of cards) {
      const div = document.createElement('div');
      div.className = 'posture-item';
      if (k === 'watsonx.ai Assistant') div.id = 'postureAssistant';
      const kEl = document.createElement('div');
      kEl.className = 'posture-k';
      kEl.textContent = k;
      const vEl = document.createElement('div');
      vEl.className = 'posture-v';
      vEl.textContent = String(v ?? '—');
      div.append(kEl, vEl);
      els.postureGrid.appendChild(div);
    }
  }

  // ---------------------------------------------------------------------------
  // Save + upload
  // ---------------------------------------------------------------------------

  /** Shows a saved file. `result` is the server's answer, or null when it got lost and the site itself was checked. */
  const afterSave = (filePath, content, result, onReport) => afterSaves([{ path: filePath, after: content }], result, onReport);
  /** The same for several files saved at once. `after` null: the file is gone. */
  async function afterSaves(files, result, onReport, what = files[0].path) {
    // It's live now: a failed refresh after this must not read as a failed save.
    if (result?.manifest) state.manifest = result.manifest;
    for (const f of files) {
      if (f.after === null) delete state.contents[f.path];
      else state.contents[f.path] = f.after;
    }
    const pages = files.filter((f) => window.PickFile.isPage(f.path) && f.after !== null).map((f) => f.path);
    if (pages.length && !pages.includes(state.previewPage)) showPage(pages[0]); // show a page that changed
    await refreshWorkspace().catch(() => {});
    reloadPreview();
    let message = onlyFile(what) ? 'Saved and deployed' : `Saved and deployed ${what}`;
    if (result?.designReport) {
      onReport?.(result.designReport);
      message += ` · ${designCountsText(result.designReport)}`;
    }
    if (result?.notLive) message = result.notLive;
    setStatus(message);
    return message;
  }

  /** What we know about a save that didn't go through, in plain words. `several`: how the files are called together. */
  function saveProblem(filePath, out, several = null) {
    if (several) {
      if (out.status === 'unread') return `The studio couldn't read your pages from your site, so nothing was changed. ${out.error.message}`;
      if (out.status === 'unknown') return `We don't know whether ${several} was saved, and can't check right now. ${out.error.message}`;
      return `Your site is unchanged. ${out.error.message}`;
    }
    if (out.status === 'unread') return `The studio couldn't read ${nameOf(filePath)} from your site, so nothing was changed. ${out.error.message}`;
    if (out.status === 'unknown') return `We don't know whether ${nameOf(filePath)} was saved, and can't check right now. ${out.error.message}`;
    return `${onlyFile(filePath) ? 'Your page' : `${filePath} on your site`} is unchanged. ${out.error.message}`;
  }

  /** "about.html changed on your site…": how many lines, and the latest save. Refreshes the studio's copy first. */
  async function describeChange(filePath, from, live) {
    await refreshWorkspace().catch(() => {});
    reloadPreview();
    const m = state.manifest;
    const who = actorText(m?.actor);
    const latest = m ? ` The latest save on your site: "${m.summary}"${who ? ` (${who})` : ''}, ${new Date(m.updatedAt).toLocaleString()}.` : '';
    if (live.text === null) return `${NameOf(filePath)} was deleted from your site.${latest}`;
    const d = lineDiff(from, live.text);
    return `${NameOf(filePath)} changed on your site: ${d.added} line(s) added, ${d.removed} removed.${latest}`;
  }

  function replacesWholeSite(name) {
    const lower = name.toLowerCase();
    return lower.endsWith('.html') || lower.endsWith('.htm') || lower.endsWith('.zip');
  }

  const TEXT_EXT_RE = /\.(?:html?|css|m?js|json|svg|txt|md|xml)$/i;

  /** True while the site is still the untouched starter page: uploading over it needs no warning. */
  function isStarterSite() {
    const files = state.manifest?.files || [];
    return files.length === 1 && files[0].path === 'index.html' && /data-ev-starter/.test(state.contents['index.html'] || '');
  }

  async function toBase64(file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  /**
   * Uploads one or more files. An .html or .zip replaces the whole site (a file named index.html wins when
   * several are given); the other files are then added next to it under their own names.
   */
  async function uploadFiles(fileList) {
    const files = Array.from(fileList || []).filter(Boolean);
    if (!files.length) return;
    const byName = (f) => f.name.toLowerCase();
    const main =
      files.find((f) => byName(f) === 'index.html') ||
      files.find((f) => byName(f).endsWith('.zip')) ||
      files.find((f) => replacesWholeSite(f.name)) ||
      null;
    const extras = files.filter((f) => f !== main && !byName(f).endsWith('.zip'));
    const skippedZips = files.filter((f) => f !== main && byName(f).endsWith('.zip'));
    const names = files.map((f) => f.name);

    if (main && !isStarterSite()) {
      const isZip = byName(main).endsWith('.zip');
      const what = files.length > 1 ? `${files.length} files` : main.name;
      const ok = window.confirm(
        `Upload ${what}?\n\n` +
          (isZip
            ? `${main.name} replaces your WHOLE site with the files in this ZIP. Every current file is removed.`
            : `${main.name} replaces your WHOLE site: every current file (CSS, scripts, images, other pages) is removed and it becomes index.html.`) +
          (extras.length ? ` The other ${extras.length} file${extras.length === 1 ? ' is' : 's are'} added next to it.` : '') +
          ' Your current site is kept as a snapshot in History, so you can restore it.'
      );
      if (!ok) {
        setStatus('Upload cancelled');
        return;
      }
    }

    const label = files.length === 1 ? files[0].name : `${files.length} files`;
    setStatus(`Uploading ${label}…`);
    showUploadProgress('running', `Uploading ${label}…`, names);
    let mainResult = null;
    const hosted = [];
    try {
      if (main) {
        mainResult = await apiJson('/api/site/upload', {
          method: 'POST',
          body: JSON.stringify({ fileName: main.name, dataBase64: await toBase64(main) })
        });
        hosted.push(...(mainResult?.manifest?.files || []).map((f) => f.path));
      }
      for (const f of extras) {
        // A second .html would replace the site again, so pages and other text files are written in place.
        if (main && TEXT_EXT_RE.test(f.name)) {
          await apiJson('/api/site/file', {
            method: 'PUT',
            body: JSON.stringify({ path: f.name, content: await f.text(), summary: `Added ${f.name}` })
          });
        } else {
          await apiJson('/api/site/upload', {
            method: 'POST',
            body: JSON.stringify({ fileName: f.name, dataBase64: await toBase64(f) })
          });
        }
        if (!hosted.includes(f.name)) hosted.push(f.name);
      }
    } catch (err) {
      showUploadProgress('error', hosted.length ? `Stopped after ${hosted.length} file${hosted.length === 1 ? '' : 's'}` : `Not uploaded: ${label}`, [err.message || 'Upload failed']);
      if (hosted.length) {
        await refreshWorkspace().catch(() => {});
        reloadPreview();
      }
      if (err.status === 422 && err.data?.designReport) {
        renderDesignReport(err.data.designReport, { rejected: true });
        throw new Error('Not uploaded: a file failed the Carbon check. Upload lists what to fix.');
      }
      throw err;
    }

    if (main) showPage('index.html');
    await refreshWorkspace();
    reloadPreview();
    showUploadProgress('done', `Hosted ${hosted.length} file${hosted.length === 1 ? '' : 's'}`, hosted);
    const dataNote = mainResult?.dataBackupFound && typeof mainResult.dataNote === 'string' ? ` · ${mainResult.dataNote}` : '';
    const skipped = (skippedZips.length ? ` · skipped ${skippedZips.map((f) => f.name).join(', ')} (one .zip at a time)` : '') + dataNote;
    renderDesignReport(mainResult?.designReport);
    if (mainResult?.designReport) {
      const more = !els.designReportBox.classList.contains('hidden') && openFlyoutName !== 'upload' ? ' (listed in Upload)' : '';
      setStatus(`Hosted ${label} · ${designCountsText(mainResult.designReport)}${more}${skipped}`);
    } else {
      setStatus(`Hosted ${label}${skipped}`);
    }
  }

  // ---------------------------------------------------------------------------
  // Line diff (LCS with common prefix/suffix trimming, capped)
  // ---------------------------------------------------------------------------

  function splitLines(text) {
    const s = String(text ?? '').replace(/\r\n?/g, '\n');
    return s === '' ? [] : s.split('\n');
  }

  function lineDiff(oldText, newText) {
    const a = splitLines(oldText);
    const b = splitLines(newText);
    let start = 0;
    while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
    let endA = a.length;
    let endB = b.length;
    while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
      endA -= 1;
      endB -= 1;
    }
    const ops = [];
    for (let i = 0; i < start; i += 1) ops.push([' ', a[i]]);
    const midA = a.slice(start, endA);
    const midB = b.slice(start, endB);
    const n = midA.length;
    const m = midB.length;
    if (n * m > DIFF_MAX_CELLS) {
      return { ops: null, added: m, removed: n, tooLarge: true };
    }
    // LCS table (lengths of suffixes), Uint32 rows to keep memory modest.
    const table = new Array(n + 1);
    for (let i = 0; i <= n; i += 1) table[i] = new Uint32Array(m + 1);
    for (let i = n - 1; i >= 0; i -= 1) {
      for (let j = m - 1; j >= 0; j -= 1) {
        table[i][j] = midA[i] === midB[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    let added = 0;
    let removed = 0;
    while (i < n && j < m) {
      if (midA[i] === midB[j]) {
        ops.push([' ', midA[i]]);
        i += 1;
        j += 1;
      } else if (table[i + 1][j] >= table[i][j + 1]) {
        ops.push(['-', midA[i]]);
        removed += 1;
        i += 1;
      } else {
        ops.push(['+', midB[j]]);
        added += 1;
        j += 1;
      }
    }
    while (i < n) {
      ops.push(['-', midA[i]]);
      removed += 1;
      i += 1;
    }
    while (j < m) {
      ops.push(['+', midB[j]]);
      added += 1;
      j += 1;
    }
    for (let k = endA; k < a.length; k += 1) ops.push([' ', a[k]]);
    return { ops, added, removed, tooLarge: false };
  }

  function renderDiff(oldText, newText, { box = els.wxDiff, stats = els.wxDiffStats } = {}) {
    const diff = lineDiff(oldText, newText);
    box.replaceChildren();
    if (diff.tooLarge) {
      stats.textContent = `This edit is too large to compare line by line (${diff.removed} lines changed into ${diff.added}). ${box === els.wxDiff ? 'Check it in the preview after applying; Undo or History brings the old file back.' : ''}`;
      box.classList.add('hidden');
      return;
    }
    box.classList.remove('hidden');
    stats.textContent =
      diff.added === 0 && diff.removed === 0
        ? (box === els.wxDiff ? 'No line changes: the proposed file is identical to the current one.' : 'No line changes.')
        : `${diff.added} line(s) added (+), ${diff.removed} line(s) removed (−)`;

    // Show changes with 3 lines of context; collapse the rest.
    const CONTEXT = 3;
    const keep = new Array(diff.ops.length).fill(false);
    diff.ops.forEach(([op], idx) => {
      if (op === ' ') return;
      for (let k = Math.max(0, idx - CONTEXT); k <= Math.min(diff.ops.length - 1, idx + CONTEXT); k += 1) keep[k] = true;
    });
    const frag = document.createDocumentFragment();
    let rendered = 0;
    let skipped = 0;
    const flushSkip = () => {
      if (skipped > 0) {
        const s = document.createElement('span');
        s.className = 'diff-line diff-skip';
        s.textContent = `  … ${skipped} unchanged line(s) …\n`;
        frag.appendChild(s);
        skipped = 0;
      }
    };
    for (let idx = 0; idx < diff.ops.length; idx += 1) {
      if (!keep[idx]) {
        skipped += 1;
        continue;
      }
      flushSkip();
      if (rendered >= DIFF_MAX_RENDERED_LINES) {
        const s = document.createElement('span');
        s.className = 'diff-line diff-skip';
        s.textContent = `  … diff truncated …\n`;
        frag.appendChild(s);
        skipped = 0;
        break;
      }
      const [op, text] = diff.ops[idx];
      const s = document.createElement('span');
      s.className = `diff-line ${op === '+' ? 'diff-add' : op === '-' ? 'diff-del' : 'diff-ctx'}`;
      s.textContent = `${op === '-' ? '−' : op} ${text}\n`;
      frag.appendChild(s);
      rendered += 1;
    }
    flushSkip();
    box.appendChild(frag);
  }

  // ---------------------------------------------------------------------------
  // watsonx.ai assistant
  // ---------------------------------------------------------------------------

  function appendWxMessage(text, kind = 'assistant') {
    const div = document.createElement('div');
    div.className = `wx-msg wx-msg--${kind}`;
    if (kind === 'error') {
      const label = document.createElement('strong');
      label.textContent = '⚠ ';
      div.appendChild(label);
    }
    div.appendChild(document.createTextNode(text));
    els.wxMessages.appendChild(div);
    els.wxMessages.scrollTop = els.wxMessages.scrollHeight;
    return div;
  }

  // "Apply changes automatically" (on by default, remembered in this browser). Every save keeps a snapshot in
  // History, and each applied change offers Undo.
  const AUTO_APPLY_KEY = 'ev.autoApply';
  try {
    els.wxAutoApply.checked = localStorage.getItem(AUTO_APPLY_KEY) !== '0';
  } catch {
    // keep the default
  }
  els.wxAutoApply.addEventListener('change', () => {
    try {
      localStorage.setItem(AUTO_APPLY_KEY, els.wxAutoApply.checked ? '1' : '0');
    } catch {
      // ignore
    }
  });

  /** The review box: one suggestion at a time, against what's on the site if that changed. Others wait beside it. */
  function renderSuggestions(show) {
    const list = suggestions.list();
    if (show) state.shownSuggestion = show;
    if (!list.includes(state.shownSuggestion)) state.shownSuggestion = list.at(-1) || null;
    const s = state.shownSuggestion;
    els.wxPendingBox.classList.toggle('hidden', !s);
    if (!s) return;
    const gone = s.seen && s.seen.text === null;
    els.wxPendingFile.textContent = s.part || !onlyFile(s.filePath) ? `For ${labelOf(s)}` : '';
    els.wxPendingSummary.textContent = s.summary || '';
    const notice = (s.seen && s.notice) || s.caution || '';
    els.wxPendingNotice.textContent = notice;
    els.wxPendingNotice.classList.toggle('hidden', !notice);
    els.wxApplyBtn.textContent = gone ? 'Put it back' : s.seen ? 'Replace it anyway' : 'Apply & Deploy';
    renderWxDesignReport(s.refused || s.designReport, s.carbon);
    renderDiff(s.seen ? s.seen.text || '' : s.base, s.code);
    const others = list.filter((o) => o !== s);
    els.wxPendingMore.classList.toggle('hidden', !others.length);
    els.wxPendingMore.replaceChildren(
      ...(others.length ? [document.createTextNode('Also waiting: ')] : []),
      ...others.map((o) => {
        const btn = makeButton(labelOf(o), 'link-btn mono', `Show the suggestion for ${labelOf(o)}`);
        btn.addEventListener('click', () => {
          renderSuggestions(o);
          els.wxPendingBox.focus();
        });
        return btn;
      })
    );
  }

  /** What a suggestion changes: a file, or a part on several pages ("the menu on 5 pages"). */
  const labelOf = (s) => (s.part ? `the ${s.part.label} on ${s.part.pages.length} pages` : [s.filePath, ...Object.keys(s.also || {})].join(' and '));

  function keepSuggestion(s) {
    if (!suggestions.put(s)) {
      appendWxMessage("Your browser couldn't store this suggestion, so it's gone if you reload the page or have to sign in again.", 'assistant');
    }
  }

  function setGenerating(busy) {
    state.generating = busy;
    els.wxSendBtn.disabled = busy || state.wxDisabled || state.wxLimitReached;
    els.wxSendBtn.setAttribute('aria-label', busy ? 'Generating…' : 'Generate with watsonx.ai');
    els.wxSendBtn.classList.toggle('is-busy', busy);
    els.wxForm.setAttribute('aria-busy', busy ? 'true' : 'false');
    els.wxMessages.setAttribute('aria-busy', busy ? 'true' : 'false');
  }

  const canAsk = () => !(state.wxDisabled || state.wxLimitReached || state.generating || state.applying);

  /** Everything a request uses is fixed here: nothing that happens while the AI works can move it to another file. */
  const newRequest = (prompt) => ({
    prompt,
    attachments: [...state.attachments],
    modelId: els.wxModelSelect.value,
    template: state.design.system === 'carbon' ? els.wxTemplateSelect.value : '',
    autoApply: els.wxAutoApply.checked
  });

  els.wxForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const prompt = els.wxPrompt.value.trim();
    if (!prompt || !canAsk()) return;
    const request = newRequest(prompt);
    removeFileQuestion();
    const left = state.leftPage;
    state.leftPage = null;
    const files = editableFiles().filter((f) => !request.template || window.PickFile.isPage(f));
    const picked = window.PickFile.pickFile(prompt, { files, contents: state.contents, current: state.previewPage });
    // A change to a shared part that the Carbon check refused goes to every page: only "Fix the errors" goes on with it.
    const refusedPart = picked.by === 'current' && state.shownSuggestion?.refused && state.shownSuggestion.part;
    if (refusedPart && window.PickFile.isFix(prompt) && window.SharedParts.named(prompt, window.SharedParts.find(state.contents), state.contents).every((p) => p.kind === refusedPart.kind)) {
      fixPart(request, state.shownSuggestion);
      return;
    }
    if (!request.template && askAboutParts(request, files, picked)) return;
    if (picked.ask) {
      // Pressing a button sends what's in the message box then: it may have been changed since.
      askWhichFile('The AI changes one file at a time. Which one should it change now?', picked.ask, (filePath) => sendRequest({ ...request, prompt: els.wxPrompt.value.trim() || prompt }, filePath));
      return;
    }
    const refused = picked.by === 'current' && state.shownSuggestion?.refused && files.includes(state.shownSuggestion.filePath) ? state.shownSuggestion.filePath : null;
    const pages = files.filter(window.PickFile.isPage);
    if (picked.by === 'current' && !refused && !state.pageKnown && pages.length > 1) {
      askWhichFile("The studio can't tell which page the preview shows. Which one should the AI change?", pages, (page) => {
        const now = els.wxPrompt.value.trim() || prompt;
        const next = window.PickFile.pickFile(now, { files, contents: state.contents, current: page });
        sendRequest({ ...request, prompt: now }, next.by === 'current' ? next.path : page); // a look goes to that page's stylesheet
      });
      return;
    }
    if (left && picked.by === 'current') {
      const now = severalFiles() ? ` Send again to change ${state.previewPage}, or name another file.` : ' Send again to change the page you see now.';
      appendWxMessage(`${fileMeta(left) ? `The preview moved from ${left} to ${state.previewPage}` : `${left} isn't on your site any more`}, so nothing was sent.${now}`, 'error');
      return;
    }
    sendRequest(request, refused || picked.path);
  });

  /** A question in the chat with a button per file. Only one is open at a time, and nothing is sent before a choice. */
  function removeFileQuestion() {
    els.wxMessages.querySelector('.wx-file-question')?.remove();
  }
  function askWhichFile(question, files, choose, { focus = false, first = [] } = {}) {
    askInChat(question, [...first, ...files.map((f) => ({ text: f, label: `Change ${f}`, mono: true, act: () => choose(f) }))], { focus, name: 'Files' });
  }
  /** `choices`: `{ text, label, act, kind, mono }`. `extra`: elements between the question and the buttons. */
  function askInChat(question, choices, { focus = false, name = 'Choices', extra = [] } = {}) {
    removeFileQuestion();
    const msg = appendWxMessage(question, 'assistant');
    msg.classList.add('wx-file-question');
    const row = document.createElement('div');
    row.className = 'wx-file-choices';
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', name);
    for (const c of choices) {
      const btn = makeButton(c.text, `bx-btn bx-btn--${c.kind || 'secondary'} bx-btn--sm${c.mono ? ' mono' : ''}`, c.label);
      btn.addEventListener('click', () => {
        if (!canAsk()) return;
        removeFileQuestion();
        els.wxPrompt.focus();
        c.act();
      });
      row.appendChild(btn);
    }
    msg.append(...extra, row);
    els.wxMessages.scrollTop = els.wxMessages.scrollHeight;
    if (focus) row.querySelector('button')?.focus();
  }

  // ---- A header, menu or footer that pages share: asked for once, then copied into every page ----

  const pagesOf = (n) => `${n} page${n === 1 ? '' : 's'}`;
  const listOf = (paths) => (paths.length > 6 ? `${paths.slice(0, 5).join(', ')} and ${paths.length - 5} more` : paths.join(', '));
  /** Pages that keep their own version, and why. Empty when there are none. */
  function leftAloneText(label, left) {
    const by = (why) => left.filter((l) => l.why === why).map((l) => l.path);
    const [without, different] = [by('without'), by('different')];
    return [
      without.length ? `${listOf(without)} (no ${label})` : '',
      different.length ? `${listOf(different)} (${different.length === 1 ? 'its' : 'their'} ${label} is different)` : ''
    ].filter(Boolean).join(', ');
  }

  /**
   * A message about a part that several pages share, or about all pages: asks before anything is sent, with the pages that
   * would change. False when it's about one page: that goes straight on.
   */
  function askAboutParts(request, files, picked) {
    const pages = files.filter(window.PickFile.isPage);
    const among = picked.ask || null;
    // One page, one page named, or the look of a page that has its own stylesheet.
    if (pages.length < 2 || (picked.path && (picked.by !== 'current' || !window.PickFile.isPage(picked.path))) || among?.some((f) => !pages.includes(f))) return false;
    const { prompt } = request;
    const parts = window.SharedParts.find(state.contents, { current: state.previewPage, among });
    const hits = window.SharedParts.named(prompt, parts, state.contents);
    // The question is about this message: after a new one, the answer is worked out again.
    const still = (act) => () => {
      const now = els.wxPrompt.value.trim();
      if (now && now !== prompt) els.wxForm.requestSubmit();
      else act();
    };
    const partChoices = (list) => list.map((p) => ({ text: `The ${p.label} on ${pagesOf(p.pages.length)}`, act: still(() => confirmPart(request, p, among, still)) }));
    if (hits.length === 1) {
      confirmPart(request, hits[0], among, still);
      return true;
    }
    if (hits.length > 1) {
      askInChat('The AI changes one part at a time. Which one should it change now?', partChoices(hits));
      return true;
    }
    if (among?.length !== pages.length) return false;
    const eachFile = (first, question) => askWhichFile(question, among, (f) => sendRequest({ ...request, prompt: els.wxPrompt.value.trim() || prompt }, f), { first });
    if (window.PickFile.isLooks(prompt)) {
      if (state.design.system === 'carbon' || !window.SharedParts.moveStyles(state.contents, pages)) return false;
      eachFile([{ text: 'Use one styles.css', kind: 'primary', act: still(() => moveStyles(request, pages)) }],
        `Your ${pagesOf(pages.length)} each have their own copy of the same styles: move them to one styles.css, so that a change of look is one change?`);
      return true;
    }
    const shared = Object.values(parts).filter((p) => p.kind !== 'header' || p.html !== parts.menu?.html);
    if (!shared.length) return false;
    eachFile(partChoices(shared), 'Where should this go? A part that your pages share changes on all of them at once. Otherwise the AI changes one file at a time.');
    return true;
  }

  /** Which pages change, before any tokens are used. */
  function confirmPart(request, part, among, still) {
    const n = part.pages.length;
    const list = document.createElement('ul');
    list.className = 'wx-page-list mono';
    list.setAttribute('aria-label', 'Pages that change');
    if (n > 8) list.tabIndex = 0; // it scrolls
    for (const p of part.pages) {
      const li = document.createElement('li');
      li.textContent = p;
      list.appendChild(li);
    }
    const left = leftAloneText(part.label, [...part.without.map((path) => ({ path, why: 'without' })), ...part.different.map((path) => ({ path, why: 'different' }))]);
    const notes = [
      left ? `Left alone: ${left}.` : '',
      state.deployedFrom ? `This site is deployed from ${state.deployedFrom}: the next deploy overwrites changes made here.` : ''
    ].filter(Boolean).map((text) => {
      const p = document.createElement('p');
      p.className = 'wx-page-note';
      p.textContent = text;
      return p;
    });
    // Just one: the page in the preview, or one of the few that the message can mean ("the footer on the about page").
    const single = part.pages.filter((p) => (p === state.previewPage && state.pageKnown) || (among && among.length <= 4 && part.pages.length < editableFiles().filter(window.PickFile.isPage).length));
    askInChat(`This changes the ${part.label} on ${pagesOf(n)}:`, [
      { text: `Change ${pagesOf(n)}`, kind: 'primary', act: still(() => sendPart(request, { kind: part.kind, label: part.label, pages: part.pages, among })) },
      ...single.map((p) => ({ text: `Only ${p}`, label: `Change only ${p}`, act: still(() => sendRequest(request, p)) })),
      { text: 'Cancel', kind: 'ghost', act: () => {} }
    ], { extra: [list, ...notes] });
  }

  const titleOf = (html) => /<title[^>]*>([^<]*)<\/title>/i.exec(html || '')?.[1].trim() || '';

  /**
   * Asks the AI for a new version of a part and puts it in every page. `plan`: `{ kind, label, pages, among }`, what the
   * person agreed to. `refused`: a suggestion for this part that the Carbon check refused, to go on from.
   */
  async function sendPart(request, plan, refused = null) {
    const { prompt, attachments, modelId, autoApply } = request;
    const what = `the ${plan.label} on ${pagesOf(plan.pages.length)}`;
    setGenerating(true);
    const waiting = appendWxMessage(`Generating a change to ${what}…`, 'pending');
    try {
      const paths = plan.among || editableFiles().filter(window.PickFile.isPage);
      const live = await Promise.all(paths.map(async (p) => [p, window.AiEdits.plain((await readLive(p)).text)]));
      const texts = Object.fromEntries(live.filter(([, text]) => text !== null));
      const part = window.SharedParts.find(texts, { current: refused ? plan.sample : state.previewPage, among: plan.among })[plan.kind];
      if (!part || part.pages.join('\n') !== plan.pages.join('\n')) {
        await refreshWorkspace().catch(() => {});
        reloadPreview();
        appendWxMessage(`Your pages changed on your site since, so nothing was sent. Send again to see which ones would change now.`, 'error');
        return;
      }
      const page = texts[part.sample];
      const resumed = refused && refused.base === part.html && refused.part.sample === part.sample;
      if (refused && !resumed) {
        appendWxMessage(`The ${part.label} changed on your site since this suggestion, so nothing was sent. Reject the suggestion and ask again.`, 'error');
        return;
      }
      const now = resumed ? refused.code : part.html;
      const mine = appendWxMessage(attachments.length ? `${prompt}\n📎 ${attachments.map((a) => a.name).join(', ')}` : prompt, 'user');
      els.wxMessages.insertBefore(mine, waiting);
      if (els.wxPrompt.value.trim() === prompt) els.wxPrompt.value = '';
      const { usage, ...result } = await apiJson('/api/vibe', {
        method: 'POST',
        body: JSON.stringify({
          prompt,
          modelId,
          filePath: part.sample,
          // The whole page, for the checks on the server. Only the part goes to the AI.
          fileContent: page.slice(0, part.from) + now + page.slice(part.to),
          part: {
            kind: part.kind, from: part.from, to: part.from + now.length, pages: part.pages.length,
            sitePages: Object.entries(state.contents).filter(([p]) => window.PickFile.isPage(p)).map(([path, html]) => ({ path, title: titleOf(html) }))
          },
          ...(resumed ? { problems: refused.refused.violations } : {}),
          ...(attachments.length ? { attachments: attachments.map(({ name, content }) => ({ name, content })) } : {})
        })
      });
      state.attachments = state.attachments.filter((a) => !attachments.includes(a));
      renderAttachments();
      showUsage(usage);
      const summary = result.summary || 'Edit generated.';
      if (result.code === now) {
        appendWxMessage(`${summary} No change to apply to ${what}. Try describing the change differently.`, 'assistant');
        return;
      }
      const suggestion = { ...result, summary, filePath: `part:${part.kind}`, base: part.html, part: { kind: part.kind, label: part.label, sample: part.sample, pages: part.pages, among: plan.among }, asked: [refused?.asked, prompt].filter(Boolean).join('\n') };
      // It goes to every page: what nobody asked for isn't saved before the person has seen it.
      const { lost, added } = window.SharedParts.unasked(part.html, result.code, suggestion.asked);
      if (lost.length || added.length) suggestion.caution = `Check this first: it ${[lost.length ? `removes or changes ${listOf(lost)}` : '', added.length ? `adds ${listOf(added)}` : ''].filter(Boolean).join(', and ')}.`;
      keepSuggestion(suggestion);
      if (autoApply && !result.mocked && !suggestion.caution) {
        waiting.textContent = `Saving the change to ${what}…`;
        if (await applySuggestion(suggestion, { auto: true })) {
          waiting.replaceWith(appliedPartMessage(suggestion));
          return;
        }
      }
      waiting.replaceWith(appendWxMessage(`Suggested for ${what}: ${summary}${suggestion.caution ? `\nNot saved yet. ${suggestion.caution} Choose Apply & Deploy or Reject.` : ''}`, 'assistant'));
      renderSuggestions(suggestion);
      els.wxPendingBox.scrollIntoView?.({ block: 'end' });
    } catch (err) {
      showAiError(err);
    } finally {
      waiting.remove();
      setGenerating(false);
    }
  }

  /** Goes on with a refused change to a part, unless the errors are in the pages themselves: the AI can't help there. */
  function fixPart(request, s) {
    if (s.blocked?.length) appendWxMessage(`Nothing was sent: ${blockedText(s)}`, 'error');
    else sendPart(request, s.part, s);
  }
  const blockedText = (s) => {
    const [first, ...more] = s.blocked;
    const where = first.inside ? `in its own ${s.part.label}` : `outside the ${s.part.label}`;
    return `${first.path} has a Carbon error ${where}, on line ${first.line}: ${first.message.replace(/[.\s]+$/, '')}.${more.length ? ` There ${more.length === 1 ? 'is 1 more' : `are ${more.length} more`}, in ${listOf([...new Set(more.map((b) => b.path))])}.` : ''} Fix that page first, then choose Apply & Deploy.`;
  };

  /** "Changed the menu on 4 pages…", with what was left alone and one Undo for all of them. */
  function appliedPartMessage(s) {
    const left = leftAloneText(s.part.label, s.applied.left || []);
    const msg = appendWxMessage(`Changed the ${s.part.label} on ${pagesOf(s.applied.files.length)}: ${s.summary}${left ? `\nLeft alone: ${left}.` : ''}`, 'applied');
    appendUndo(msg, s);
    return msg;
  }

  /** Moves the styles every page has a copy of into styles.css (no AI), then sends the request to that file. */
  async function moveStyles(request, pages) {
    const { SHEET, moveStyles: move } = window.SharedParts;
    const s = { summary: `Moved the styles of ${pagesOf(pages.length)} into ${SHEET}`, filePath: SHEET };
    let moved = false;
    setGenerating(true);
    try {
      const out = await editor.applyAll(s, [...pages, SHEET], (texts) => ({ files: move(texts, pages) || {} }), { summary: s.summary });
      if (out.status === 'saved') {
        s.applied = { files: out.files };
        await afterSaves(out.files, out.result, (report) => appendWxReport(SHEET, report), SHEET);
        appendUndo(appendWxMessage(`${s.summary}. The pages look the same.`, 'applied'), s);
        moved = true;
      } else if (out.error) appendWxMessage(`Not moved. ${saveProblem(SHEET, out, 'this')}`, 'error');
      else appendWxMessage('Not moved: your pages changed on your site since. Send again to see what to do now.', 'error');
    } finally {
      setGenerating(false);
    }
    if (moved) await sendRequest(request, SHEET);
  }

  /** Sends a request for one file. `said` is what the conversation shows for it, if not the request itself. */
  async function sendRequest(request, filePath, said = null) {
    const { prompt, attachments, modelId, template, autoApply } = request;
    const known = fileText(filePath);
    setGenerating(true);
    const waiting = appendWxMessage(severalFiles() ? `Generating a change to ${filePath}…` : 'Generating a change…', 'pending');
    try {
      // The AI gets the file as it is on the site now, not this tab's copy.
      const live = await readLive(filePath);
      if (live.text === null) {
        appendWxMessage(`${filePath} isn't on your site any more, so nothing was sent. Name another file, or send again to change the page in the preview.`, 'error');
        await refreshWorkspace().catch(() => {});
        state.leftPage = null; // said just now
        reloadPreview();
        return;
      }
      if (!window.AiEdits.same(live.text, known)) {
        const what = await describeChange(filePath, known, live);
        if (!window.confirm(`${what}\n\nOK: the AI works from this newest version.\nCancel: nothing is sent. Your message stays, and the preview shows the newest version.`)) return;
      }
      const base = window.AiEdits.plain(live.text);
      if (template && base.trim() && !window.confirm(`Start from the "${template}" Carbon template?\n\nThe suggestion will replace ${nameOf(filePath)} with the template plus your requested change. ${autoApply ? 'It is applied as soon as it is ready (you can undo it).' : 'Nothing changes until you click Apply & Deploy.'}`)) {
        return;
      }
      const { fileContent, problems, resumed } = template ? { fileContent: base } : window.AiEdits.requestContent(live, suggestions.get(filePath));
      const mine = appendWxMessage(said || (attachments.length ? `${prompt}\n📎 ${attachments.map((a) => a.name).join(', ')}` : prompt), 'user');
      els.wxMessages.insertBefore(mine, waiting);
      if (resumed) waiting.textContent = `Sending the last suggestion for ${nameOf(filePath)} and its Carbon errors with your message…`;
      if (els.wxPrompt.value.trim() === prompt) els.wxPrompt.value = '';
      if (window.PickFile.isPage(filePath) && (filePath !== state.previewPage || !state.pageKnown)) {
        // The preview shows the page that's about to change.
        showPage(filePath);
        reloadPreview();
      }
      const { usage, ...result } = await apiJson('/api/vibe', {
        method: 'POST',
        body: JSON.stringify({
          prompt,
          filePath,
          fileContent,
          modelId,
          ...(problems ? { problems: problems.violations } : {}),
          ...(attachments.length ? { attachments: attachments.map(({ name, content }) => ({ name, content })) } : {}),
          ...(template ? { template } : {})
        })
      });
      state.attachments = state.attachments.filter((a) => !attachments.includes(a));
      renderAttachments();
      if (template && els.wxTemplateSelect.value === template) els.wxTemplateSelect.value = '';
      showUsage(usage);
      const summary = result.summary || 'Edit generated.';
      if (result.code === fileContent || result.code === base) {
        waiting.remove();
        const msg = appendWxMessage(`${summary} No change to apply${severalFiles() ? ` to ${filePath}` : ''}. Try describing the change differently.`, 'assistant');
        offerAnotherFile(msg, request, filePath);
        return;
      }
      const suggestion = { ...result, summary, filePath, base: live.text, ...(template ? {} : withStylesheet(filePath, base, result.code)) };
      keepSuggestion(suggestion); // kept before it's applied, so a sign-in in between can't lose it
      if (autoApply && !result.mocked) {
        waiting.textContent = `Saving the change${severalFiles() ? ` to ${filePath}` : ''}…`;
        if (await applySuggestion(suggestion, { auto: true })) {
          const msg = appendWxMessage(severalFiles() ? `Changed ${filePath}: ${summary}` : summary, 'applied');
          waiting.replaceWith(msg); // before anything that saving it added to the conversation
          appendUndo(msg, suggestion);
          offerAnotherFile(msg, request, filePath, suggestion);
          return;
        }
      }
      const msg = appendWxMessage(severalFiles() ? `Suggested for ${filePath}: ${summary}` : summary, 'assistant');
      waiting.replaceWith(msg);
      offerAnotherFile(msg, request, filePath, suggestion);
      renderSuggestions(suggestion);
      els.wxPendingBox.scrollIntoView?.({ block: 'end' });
    } catch (err) {
      showAiError(err);
    } finally {
      waiting.remove();
      setGenerating(false);
    }
  }

  function showUsage(usage) {
    if (!state.posture || !usage) return;
    state.posture.watsonx.usage = usage;
    updateTokenMeter(state.posture.watsonx);
  }
  function showAiError(err) {
    appendWxMessage(err.message, 'error');
    if (/allowance .* is used up/i.test(err.message)) {
      state.wxAccountUsedUp = true;
      updateTokenMeter(state.posture?.watsonx);
    }
  }

  /**
   * A new page (in place of the starter or an empty file) gets its styles in styles.css, so the pages made after it can
   * share them. Not with Carbon, which brings its own, or when the site has a styles.css.
   */
  function withStylesheet(filePath, before, code) {
    const { SHEET, moveStyles: move } = window.SharedParts;
    const isNew = window.PickFile.isPage(filePath) && (!before.trim() || /data-ev-starter/.test(before)) && !/data-ev-starter/.test(code);
    if (!isNew || state.design.system === 'carbon' || fileMeta(SHEET)) return {};
    const files = move({ [filePath]: code });
    return files ? { code: files[filePath], also: { [SHEET]: files[SHEET] } } : {};
  }

  /** On an answer, when the site has several files: take the change back (or drop the suggestion) and ask which file. */
  function offerAnotherFile(msg, request, filePath, suggestion = null) {
    if (!severalFiles()) return;
    const btn = makeButton('Change another file instead', 'link-btn wx-other-file');
    btn.addEventListener('click', async () => {
      if (!canAsk()) {
        setStatus(state.wxLimitReached ? "You've used this month's free AI tokens." : 'Wait until the AI is done.', true);
        return;
      }
      const others = () => editableFiles().filter((f) => f !== filePath && (!request.template || window.PickFile.isPage(f)));
      if (!others().length) {
        setStatus('There is no other file to change.', true);
        return;
      }
      btn.disabled = true;
      if (suggestion?.applied && !suggestion.undone) {
        if (!(await undoChange(suggestion))) {
          btn.disabled = false;
          return;
        }
      } else if (suggestion) {
        suggestions.remove(suggestion);
        renderSuggestions();
      }
      btn.remove();
      askWhichFile('Which file should it change instead?', others(), (next) => sendRequest(request, next, `Change ${next} instead`), { focus: true });
    });
    addMessageLink(msg, btn);
  }

  /**
   * Saves a suggestion and deploys it. Returns true when it's live. Whatever
   * goes wrong, the suggestion stays in the review box.
   */
  async function applySuggestion(s, { auto = false } = {}) {
    if (!s || state.applying) return false;
    if (s.part) return applyPart(s, auto);
    const target = s.filePath;
    state.applying = true;
    els.wxApplyBtn.disabled = true;
    els.wxRejectBtn.disabled = true;
    try {
      const out = await editor.apply(s);
      if (out.status === 'saved') {
        suggestions.remove(s);
        s.applied = { before: out.before, files: out.files };
        const saved = await afterSaves(out.files || [{ path: target, after: s.code }], out.result, (report) => appendWxReport(target, report), target);
        if (!out.result && !auto) appendWxMessage(`${NameOf(target)}: we checked your site, and this change is live.`, 'assistant');
        const tplMeta = s.carbon?.template ? (state.carbonTemplates || []).find((t) => t.name === s.carbon.template) : null;
        const dataNote = await ensureTemplateCollection(tplMeta?.data);
        if (dataNote) setStatus(`${saved}. ${dataNote}`);
        return true;
      }
      if (out.status === 'changed') {
        const what = await describeChange(target, s.base, out.live);
        s.notice = `${what} ${
          out.live.text === null ? 'Put it back adds the file again, with this suggestion.' : 'The lines below show what applying would replace.'
        } Or reject this and ask again: the AI then works from your site as it is now.`;
        setStatus(`Not applied: ${nameOf(target)} ${out.live.text === null ? 'was deleted from' : 'changed on'} your site.`, true);
        appendWxMessage(`Not applied: ${what} Choose what to do below.`, 'assistant');
        return false;
      }
      if (out.status === 'refused') {
        s.refused = out.report;
        setStatus('Not applied: the Carbon check refused it.', true);
        appendWxMessage(
          `Not applied: your site is unchanged. ${NameOf(target)} failed the Carbon check, so it wasn't saved. Send another message, such as "Fix the errors": the suggestion and its errors go with it.`,
          'error'
        );
        return false;
      }
      const problem = saveProblem(target, out);
      setStatus(`Not applied. ${problem}`, true);
      appendWxMessage(
        `${out.status === 'unknown' ? '' : 'Not applied. '}${problem} The suggestion is kept below. Choose ${els.wxApplyBtn.textContent} to try again${out.status === 'unknown' ? ': it looks at your site first' : ''}.`,
        'error'
      );
      return false;
    } finally {
      suggestions.persist();
      state.applying = false;
      els.wxApplyBtn.disabled = false;
      els.wxRejectBtn.disabled = false;
      renderSuggestions();
    }
  }

  /** The same for a part: worked out again for the pages as they are now, and saved to all of them at once. */
  async function applyPart(s, auto) {
    const { kind, label, sample, among } = s.part;
    const what = labelOf(s);
    state.applying = true;
    els.wxApplyBtn.disabled = true;
    els.wxRejectBtn.disabled = true;
    try {
      const paths = among || editableFiles().filter(window.PickFile.isPage);
      const out = await editor.applyAll(s, paths, (texts) => window.SharedParts.apply({ kind, sample, base: s.base, code: s.code }, texts));
      if (out.status === 'saved') {
        suggestions.remove(s);
        s.applied = { files: out.files, left: out.left };
        await afterSaves(out.files, out.result, (report) => appendWxReport(what, report), `the ${label} on ${pagesOf(out.files.length)}`);
        if (!auto) appliedPartMessage(s);
        return true;
      }
      if (out.status === 'refused') {
        s.refused = out.report;
        setStatus('Not applied: the Carbon check refused it.', true);
        s.blocked = window.SharedParts.ownErrors(s.part, out.files, out.report.violations);
        const where = listOf(out.report.files.filter((f) => f.errors > 0).map((f) => f.path));
        const msg = appendWxMessage(
          `Not applied: your site is unchanged. With this change, ${where} failed the Carbon check, so no page was saved. ${s.blocked.length ? blockedText(s) : 'Fix the errors sends the suggestion and its errors to the AI again.'}`,
          'error'
        );
        if (!s.blocked.length) {
          const btn = makeButton('Fix the errors', 'link-btn wx-fix');
          btn.addEventListener('click', () => {
            if (canAsk() && suggestions.list().includes(s)) fixPart(newRequest('Fix the errors'), s);
          });
          addMessageLink(msg, btn);
        }
        return false;
      }
      let text;
      if (out.status === 'nothing' && out.done.length) text = `Your pages have this change to the ${label} already.`;
      else if (out.status === 'nothing') text = `Not applied: the ${label} on your pages isn't the one the AI was given any more. Reject this and ask again: the AI then works from your site as it is now.`;
      else if (out.status === 'changed') text = `Not applied: your pages kept changing on your site. Choose ${els.wxApplyBtn.textContent} to try again.`;
      else text = `${out.status === 'unknown' ? '' : 'Not applied. '}${saveProblem(null, out, what)} The suggestion is kept below. Choose ${els.wxApplyBtn.textContent} to try again${out.status === 'unknown' ? ': it looks at your site first' : ''}.`;
      setStatus(text, true);
      appendWxMessage(text, 'error');
      return false;
    } finally {
      suggestions.persist();
      state.applying = false;
      els.wxApplyBtn.disabled = false;
      els.wxRejectBtn.disabled = false;
      renderSuggestions();
    }
  }

  /** Links under a message, in one row. */
  function addMessageLink(msg, btn) {
    let row = msg.querySelector('.wx-msg-links');
    if (!row) {
      row = document.createElement('div');
      row.className = 'wx-msg-links';
      msg.appendChild(row);
    }
    row.appendChild(btn);
    els.wxMessages.scrollTop = els.wxMessages.scrollHeight;
  }

  /** A link in the chat that opens History, which is in ⋮. */
  function openHistoryButton() {
    const btn = makeButton('Open History', 'link-btn');
    btn.addEventListener('click', () => setFlyout('history'));
    return btn;
  }

  /** Undo on an answer: puts the file back as it was before this change (saved as a new version). */
  function appendUndo(msg, s) {
    if (s.applied.before === null) return; // the file wasn't there before
    s.undoBtn = makeButton('Undo', 'link-btn wx-undo', `Undo the change to ${s.part ? labelOf(s) : nameOf(s.filePath)}`);
    s.undoBtn.addEventListener('click', () => undoChange(s));
    addMessageLink(msg, s.undoBtn);
  }

  /** Undoes an applied change. True when the file is back as it was; when it isn't, the chat says why. */
  async function undoChange(s) {
    const target = s.filePath;
    const { before, files } = s.applied;
    const name = files ? (s.part ? `the ${s.part.label}` : listOf(files.map((f) => f.path))) : nameOf(target);
    if (s.undoing) return false;
    s.undoing = true;
    if (s.undoBtn) s.undoBtn.disabled = true;
    try {
      const out = files ? await editor.undoAll(files, `${s.modelId ? 'Undid watsonx.ai change' : 'Undid'}: ${s.summary}`, async (later) => {
        await refreshWorkspace().catch(() => {});
        reloadPreview();
        return window.confirm(`${listOf(later)} changed on your site after this change.\n\nUndo anyway? ${pagesOf(files.length)} go back to how they were before it. The later changes are then only in History.`);
      }) : await editor.undo({ filePath: target, before, after: s.code, summary: s.summary }, async (live) =>
        window.confirm(`${await describeChange(target, s.code, live)}\n\nUndo anyway? ${NameOf(target)} goes back to how it was before the AI change. Those later changes are then only in History.`)
      );
      if (out.status === 'saved') {
        s.undone = true;
        s.undoBtn?.replaceWith(document.createTextNode('Undone.'));
        if (files) await afterSaves(files.map((f) => ({ path: f.path, after: f.before })), out.result, undefined, name);
        else await afterSave(target, before, out.result);
        return true;
      }
      if (out.status === 'cancelled') return false;
      let text;
      if (out.status === 'refused') {
        // The earlier page can't pass the check, however often it's tried.
        s.undoBtn?.remove();
        setStatus('Not undone: the Carbon check refused the earlier page.', true);
        text = `Not undone: the change to ${name} is still live. The page from before it doesn't pass the Carbon check, which this studio requires for every save. To go back, open History and choose Restore on the version before this change. That restores the whole site as it was then.`;
      } else if (out.status === 'changed') {
        setStatus(`Not undone: ${name} kept changing on your site.`, true);
        text = `Not undone. ${name.charAt(0).toUpperCase() + name.slice(1)} changed on your site each time the studio tried, so it was left as it is. To go back, open History and restore a version from before this change.`;
      } else {
        const problem = saveProblem(target, out, files ? `undoing the change to ${name}` : null);
        setStatus(`Not undone. ${problem}`, true);
        text = `${out.status === 'unknown' ? '' : 'Not undone. '}${problem} Choose Undo to try again, or restore an earlier version from History.`;
      }
      addMessageLink(appendWxMessage(text, 'error'), openHistoryButton());
      return false;
    } finally {
      s.undoing = false;
      if (s.undoBtn) s.undoBtn.disabled = false;
    }
  }


  // ---------------------------------------------------------------------------
  // Composer: reference files (+) and dictation (mic)
  // ---------------------------------------------------------------------------

  state.attachments = [];
  const MAX_ATTACHMENTS = 5;
  const MAX_ATTACHMENT_BYTES = 40 * 1024;
  const ATTACHABLE_RE = /\.(?:html?|css|m?js|json|svg|txt|md|xml|csv)$/i;

  function renderAttachments() {
    els.wxAttachments.replaceChildren();
    els.wxAttachments.classList.toggle('hidden', state.attachments.length === 0);
    state.attachments.forEach((a, idx) => {
      const li = document.createElement('li');
      li.className = 'wx-attachment';
      const name = document.createElement('span');
      name.className = 'mono';
      name.textContent = a.name;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'wx-attachment-remove';
      remove.textContent = '×';
      remove.setAttribute('aria-label', `Remove ${a.name}`);
      remove.addEventListener('click', () => {
        state.attachments.splice(idx, 1);
        renderAttachments();
        els.wxPrompt.focus();
      });
      li.append(name, remove);
      els.wxAttachments.appendChild(li);
    });
  }

  async function addAttachments(fileList) {
    for (const f of Array.from(fileList || [])) {
      if (state.attachments.length >= MAX_ATTACHMENTS) {
        setStatus(`Up to ${MAX_ATTACHMENTS} reference files per request.`, true);
        break;
      }
      if (!ATTACHABLE_RE.test(f.name)) {
        setStatus(`${f.name}: the AI can read text files (HTML, CSS, JS, JSON, SVG, Markdown, text, CSV). To put images on your site, upload them instead.`, true);
        continue;
      }
      if (f.size > MAX_ATTACHMENT_BYTES) {
        setStatus(`${f.name} is too large to send to the AI (max ${MAX_ATTACHMENT_BYTES / 1024} KB).`, true);
        continue;
      }
      state.attachments.push({ name: f.name, content: await f.text() });
    }
    renderAttachments();
  }

  els.wxAttachBtn.addEventListener('click', () => els.wxAttachInput.click());
  els.wxAttachInput.addEventListener('change', () => {
    const files = Array.from(els.wxAttachInput.files || []);
    els.wxAttachInput.value = '';
    addAttachments(files).catch((err) => setStatus(err.message, true));
    els.wxPrompt.focus();
  });
  // Files dropped or pasted on the composer are references for the AI, not site uploads.
  els.wxComposer.addEventListener('dragover', (e) => {
    e.preventDefault();
    e.stopPropagation();
    els.wxComposer.classList.add('is-drag');
  });
  els.wxComposer.addEventListener('dragleave', () => els.wxComposer.classList.remove('is-drag'));
  els.wxComposer.addEventListener('drop', (e) => {
    e.preventDefault();
    e.stopPropagation();
    els.wxComposer.classList.remove('is-drag');
    dragDepth = 0;
    els.dropOverlay.classList.add('hidden');
    document.body.classList.remove('is-dragging');
    addAttachments(e.dataTransfer?.files).catch((err) => setStatus(err.message, true));
  });
  els.wxPrompt.addEventListener('paste', (e) => {
    const files = Array.from(e.clipboardData?.files || []);
    if (!files.length) return; // plain text pastes into the box as usual
    e.preventDefault();
    e.stopPropagation();
    addAttachments(files).catch((err) => setStatus(err.message, true));
  });
  // Enter sends; Shift+Enter starts a new line.
  els.wxPrompt.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      if (!els.wxSendBtn.disabled) els.wxForm.requestSubmit();
    }
  });

  // Dictation through the browser's own speech recognition, shown only where the browser has it.
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const VOICE_NOTICE_KEY = 'ev.voiceNoticeSeen';
  let recognizer = null;
  if (Recognition) {
    els.wxMicBtn.classList.remove('hidden');
    els.wxMicBtn.addEventListener('click', () => {
      if (recognizer) {
        recognizer.stop();
        return;
      }
      let seen = false;
      try {
        seen = localStorage.getItem(VOICE_NOTICE_KEY) === '1';
      } catch {
        // ignore
      }
      if (!seen) {
        appendWxMessage(
          "Voice input uses your browser's speech recognition. Some browsers, Chrome included, send the audio to their own speech service to turn it into text. Press the mic again to start.",
          'assistant'
        );
        try {
          localStorage.setItem(VOICE_NOTICE_KEY, '1');
        } catch {
          // ignore
        }
        return;
      }
      const base = els.wxPrompt.value.trim();
      recognizer = new Recognition();
      recognizer.lang = document.documentElement.lang || navigator.language || 'en-US';
      recognizer.interimResults = true;
      recognizer.continuous = true;
      recognizer.onresult = (ev) => {
        let text = '';
        for (let i = 0; i < ev.results.length; i += 1) text += ev.results[i][0].transcript;
        els.wxPrompt.value = [base, text.trim()].filter(Boolean).join(' ');
      };
      recognizer.onerror = (ev) => {
        if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
          setStatus('Microphone access was blocked. Allow it for this site in your browser to dictate.', true);
        } else if (ev.error !== 'aborted' && ev.error !== 'no-speech') {
          setStatus(`Dictation stopped (${ev.error}).`, true);
        }
      };
      recognizer.onend = () => {
        recognizer = null;
        els.wxMicBtn.setAttribute('aria-pressed', 'false');
        els.wxMicBtn.classList.remove('is-recording');
        els.wxMicBtn.setAttribute('aria-label', 'Dictate your request');
        els.wxPrompt.focus();
      };
      els.wxMicBtn.setAttribute('aria-pressed', 'true');
      els.wxMicBtn.classList.add('is-recording');
      els.wxMicBtn.setAttribute('aria-label', 'Stop dictation');
      recognizer.start();
    });
  }

  els.wxApplyBtn.addEventListener('click', () => {
    applySuggestion(state.shownSuggestion).catch((err) => setStatus(err.message, true));
  });

  els.wxRejectBtn.addEventListener('click', () => {
    suggestions.remove(state.shownSuggestion);
    renderSuggestions();
    els.wxPrompt.focus();
  });

  document.querySelectorAll('.chip-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      els.wxPrompt.value = btn.getAttribute('data-prompt') || '';
      state.leftPage = null;
      els.wxPrompt.focus();
    });
  });

  // The pills sit on one line that scrolls sideways: an edge fades only while more of them hide that way.
  function fadeChips() {
    const { scrollLeft, scrollWidth, clientWidth } = els.wxChips;
    els.wxChips.classList.toggle('has-more-left', scrollLeft > 1);
    els.wxChips.classList.toggle('has-more-right', scrollLeft < scrollWidth - clientWidth - 1);
  }
  els.wxChips.addEventListener('scroll', fadeChips, { passive: true });
  new ResizeObserver(fadeChips).observe(els.wxChips);
  // Browsers leave a pill that's partly in view where it is: bring the one with keyboard focus out from under the edge.
  els.wxChips.addEventListener('focusin', (e) => {
    if (e.target.matches(':focus-visible')) e.target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });

  // ---------------------------------------------------------------------------
  // Share
  // ---------------------------------------------------------------------------

  async function copyText(text, okLabel, inputEl) {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('no clipboard');
      await navigator.clipboard.writeText(text);
      setStatus(okLabel);
      return true;
    } catch {
      if (inputEl) {
        inputEl.focus();
        inputEl.select();
        try {
          if (document.execCommand('copy')) {
            setStatus(okLabel);
            return true;
          }
        } catch {
          /* fall through */
        }
      }
      setStatus("Couldn't copy automatically. The text is selected: press Ctrl+C (⌘C on Mac).", true);
      return false;
    }
  }

  function setShareMsg(msg, isError = false) {
    els.shareMsg.textContent = msg ? `${isError ? '⚠ ' : ''}${msg}` : '';
    els.shareMsg.classList.toggle('share-msg--error', Boolean(isError));
  }

  function linkStatus(link) {
    if (link.revokedAt) return { active: false, text: `Revoked ${new Date(link.revokedAt).toLocaleDateString()}` };
    const exp = new Date(link.expiresAt).getTime();
    if (exp && exp <= Date.now()) return { active: false, text: `Expired ${new Date(exp).toLocaleDateString()}` };
    return { active: true, text: `Expires ${new Date(exp).toLocaleString()}` };
  }

  function renderShareLinks(links) {
    els.shareLinkList.replaceChildren();
    if (!links || links.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'token-meta';
      empty.textContent = 'No share links yet.';
      els.shareLinkList.appendChild(empty);
      return;
    }
    const sorted = [...links].sort((a, b) => {
      const sa = linkStatus(a).active ? 0 : 1;
      const sb = linkStatus(b).active ? 0 : 1;
      return sa - sb || new Date(b.createdAt) - new Date(a.createdAt);
    });
    for (const link of sorted) {
      const st = linkStatus(link);
      const li = document.createElement('li');
      li.className = `token-row share-row${st.active ? '' : ' share-row--inactive'}`;

      const info = document.createElement('div');
      info.className = 'share-row-info';
      const title = document.createElement('div');
      title.className = 'share-row-title';
      const badge = document.createElement('span');
      badge.className = `tag ${link.revibe ? 'tag--purple' : 'tag--blue'}`;
      badge.textContent = link.revibe ? 'Revibe' : 'Site';
      const label = document.createElement('span');
      label.textContent = link.label || 'Untitled link';
      title.append(badge, label);
      const meta = document.createElement('div');
      meta.className = 'token-meta';
      meta.textContent = `${st.active ? '' : '✕ '}${st.text} · created ${new Date(link.createdAt).toLocaleDateString()}`;
      info.append(title, meta);
      li.appendChild(info);

      if (st.active && link.url) {
        const actions = document.createElement('div');
        actions.className = 'agent-btn-row';
        const copyBtn = document.createElement('button');
        copyBtn.className = 'bx-btn bx-btn--secondary bx-btn--sm';
        copyBtn.type = 'button';
        copyBtn.textContent = 'Copy';
        copyBtn.setAttribute('aria-label', `Copy link: ${link.label || 'Untitled link'}`);
        copyBtn.addEventListener('click', async () => {
          if (await copyText(link.url, 'Copied share link')) setShareMsg(`Copied "${link.label || 'Untitled link'}".`);
        });
        const revokeBtn = document.createElement('button');
        revokeBtn.className = 'bx-btn bx-btn--ghost bx-btn--sm';
        revokeBtn.type = 'button';
        revokeBtn.textContent = 'Revoke';
        revokeBtn.setAttribute('aria-label', `Revoke link: ${link.label || 'Untitled link'}`);
        revokeBtn.addEventListener('click', async () => {
          const ok = window.confirm(
            `Revoke "${link.label || 'Untitled link'}"?\n\nAnyone using this link will lose access straight away. This can't be undone, but you can create a new link.`
          );
          if (!ok) return;
          try {
            await apiJson(`/api/share/links/${encodeURIComponent(link.id)}`, { method: 'DELETE' });
            await refreshShare();
            setShareMsg(`Revoked "${link.label || 'Untitled link'}".`);
            els.shareLinksSection.querySelector('h3').focus?.();
          } catch (err) {
            setShareMsg(err.message, true);
          }
        });
        actions.append(copyBtn, revokeBtn);
        li.appendChild(actions);
      }
      els.shareLinkList.appendChild(li);
    }
  }

  async function refreshShare() {
    const data = await apiJson('/api/share');
    state.share = data;
    const mode = data.mode;
    if (mode === 'public') {
      els.shareModeText.textContent =
        'Your site is public: anyone with its address can view it. You can also create expiring links below, for example a Revibe link that shows your source.';
    } else if (mode === 'private') {
      els.shareModeText.textContent = 'Your site is private: only you can see it, in the studio preview.';
    } else if (mode === 'users') {
      els.shareModeText.textContent =
        'Your site is open to your team: colleagues you invite in ⋮ → People (and you) can open it after signing in. Anyone else needs a share link from you.';
    } else {
      els.shareModeText.textContent =
        'Your site is private, except to people you send a share link to. Links expire on their own, and you can revoke them at any time.';
    }
    applyShareBadge(mode);
    const teamUrl = mode === 'users' ? data.teamSiteUrl || state.posture?.security?.teamSiteUrl || '' : '';
    els.shareTeamBox.classList.toggle('hidden', !teamUrl);
    els.shareTeamUrl.value = teamUrl;
    const isPublic = mode === 'public' && Boolean(data.publicSiteUrl);
    els.sharePublicBox.classList.toggle('hidden', !isPublic);
    if (isPublic) els.publicSiteUrl.value = data.publicSiteUrl;
    const isPrivate = mode === 'private';
    els.sharePrivateBox.classList.toggle('hidden', !isPrivate);
    els.shareForm.classList.toggle('hidden', isPrivate);
    if (isPrivate) els.shareResultBox.classList.add('hidden');
    renderShareLinks(data.links || []);
    if (data.previewUrl && typeof data.previewUrl === 'string') {
      state.previewUrl = data.previewUrl;
      state.previewExpiresAt = decodeTokenExpiry(data.previewUrl) || Date.now() + PREVIEW_TTL_MS;
      els.openSiteBtn.href = state.previewUrl;
      schedulePreviewRefresh();
    }
  }

  // Share panel: links are read fresh each time it opens.
  function openSharePanel() {
    setShareMsg('');
    els.shareResultBox.classList.add('hidden');
    refreshShare().catch((err) => setShareMsg(err.status === 404 ? 'Sharing is not available on this server yet.' : err.message, true));
  }

  els.shareForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const revibe = els.shareForm.querySelector('input[name="shareType"]:checked')?.value === 'revibe';
    els.createShareBtn.disabled = true;
    els.createShareBtn.textContent = 'Creating…';
    setShareMsg('');
    try {
      const created = await apiJson('/api/share/links', {
        method: 'POST',
        body: JSON.stringify({
          label: els.shareLabelInput.value.trim().slice(0, 64) || undefined,
          ttlDays: Number(els.shareTtlSelect.value) || 7,
          revibe
        })
      });
      const url = created?.link?.url || '';
      els.shareResultUrl.value = url;
      els.shareResultBox.classList.remove('hidden');
      els.shareLabelInput.value = '';
      await refreshShare();
      els.shareResultUrl.focus();
      els.shareResultUrl.select();
    } catch (err) {
      setShareMsg(err.message, true);
    } finally {
      els.createShareBtn.disabled = false;
      els.createShareBtn.textContent = 'Create link';
    }
  });

  els.copyShareResultBtn.addEventListener('click', () => {
    if (els.shareResultUrl.value) copyText(els.shareResultUrl.value, 'Copied share link', els.shareResultUrl);
  });
  els.copyPublicUrlBtn.addEventListener('click', () => {
    if (els.publicSiteUrl.value) copyText(els.publicSiteUrl.value, 'Copied public site address', els.publicSiteUrl);
  });
  els.copyShareTeamUrlBtn.addEventListener('click', () => {
    if (els.shareTeamUrl.value) copyText(els.shareTeamUrl.value, 'Copied team address', els.shareTeamUrl);
  });

  // ---------------------------------------------------------------------------
  // Event bindings: upload, header
  // ---------------------------------------------------------------------------

  els.resetBtn.addEventListener('click', async () => {
    const ok = window.confirm(
      'Reset to the starter site?\n\nThis replaces your WHOLE site with the starter page. Your current site is kept as a snapshot in History, so you can restore it.'
    );
    if (!ok) return;
    try {
      await apiJson('/api/site/reset', { method: 'POST', body: '{}' });
      showPage('index.html');
      await refreshWorkspace();
      reloadPreview();
      setStatus('Reset to starter site');
    } catch (err) {
      setStatus(err.message, true);
    }
  });

  els.exportHtmlBtn.addEventListener('click', () => navigateDownload('/api/site/export?format=html'));
  els.exportZipBtn.addEventListener('click', () => navigateDownload('/api/site/export?format=zip'));

  // Preview sizes. Desktop fills the stage; tablet and phone keep their real size and are zoomed to fit, so a
  // page lays out as it would on the device. Everything is set in pixels so size and zoom animate together.
  const DEVICE_SIZES = { tablet: [768, 1024], mobile: [390, 844] };
  const DEVICE_PAD = 16;
  let viewportMode = 'desktop';
  function layoutPreview() {
    const stage = els.previewStage;
    const W = stage.clientWidth;
    const H = stage.clientHeight;
    if (!W || !H) return;
    let w = W;
    let h = H;
    let scale = 1;
    let top = 0;
    const size = DEVICE_SIZES[viewportMode];
    if (size) {
      [w, h] = size;
      scale = Math.min(1, (W - DEVICE_PAD * 2) / w, (H - DEVICE_PAD * 2) / h);
      top = DEVICE_PAD;
    }
    if (!size) {
      // Desktop: CSS sizes the frame (100% of the stage), so it tracks every resize with no script in the loop.
      for (const prop of ['--pv-w', '--pv-h', '--pv-scale', '--pv-top']) stage.style.removeProperty(prop);
      return;
    }
    stage.style.setProperty('--pv-w', `${w}px`);
    stage.style.setProperty('--pv-h', `${h}px`);
    stage.style.setProperty('--pv-scale', String(Math.max(0.1, scale)));
    stage.style.setProperty('--pv-top', `${top}px`);
  }
  // Device modes follow the stage while the window or a panel changes its size: ResizeObserver runs after layout and
  // before paint, so the zoom is never a frame late, and size transitions are off while the resize lasts.
  let resizeTimer = null;
  new ResizeObserver(() => {
    els.previewStage.classList.add('is-resizing');
    layoutPreview();
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => els.previewStage.classList.remove('is-resizing'), 120);
  }).observe(els.previewStage);
  layoutPreview();

  let switchTimer = null;
  const viewportButtons = [els.viewportDesktop, els.viewportTablet, els.viewportMobile];
  for (const btn of viewportButtons) {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.viewport;
      viewportMode = DEVICE_SIZES[mode] ? mode : 'desktop';
      els.previewStage.classList.remove('is-resizing');
      els.previewStage.classList.add('is-switching');
      clearTimeout(switchTimer);
      switchTimer = setTimeout(() => els.previewStage.classList.remove('is-switching'), 340);
      els.previewStage.classList.toggle('mobile-mode', mode === 'mobile');
      els.previewStage.classList.toggle('tablet-mode', mode === 'tablet');
      layoutPreview();
      for (const other of viewportButtons) {
        const on = other === btn;
        other.classList.toggle('active-toggle', on);
        other.setAttribute('aria-pressed', on ? 'true' : 'false');
      }
    });
  }

  // The More (⋮) dropdown at the right of the header.
  function wireMenu(btn, menu) {
    const ITEMS = '[role^="menuitem"]:not(.hidden)';
    const set = (open) => {
      menu.classList.toggle('hidden', !open);
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) menu.querySelector(ITEMS)?.focus();
    };
    btn.addEventListener('click', () => set(menu.classList.contains('hidden')));
    menu.addEventListener('click', () => set(false));
    menu.addEventListener('keydown', (e) => {
      const items = [...menu.querySelectorAll(ITEMS)];
      const i = items.indexOf(document.activeElement);
      if (e.key === 'Escape') {
        e.preventDefault();
        set(false);
        btn.focus();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
      }
    });
    document.addEventListener('click', (e) => {
      if (!menu.classList.contains('hidden') && !btn.parentElement.contains(e.target)) set(false);
    });
  }
  wireMenu(els.moreMenuBtn, els.moreMenu);
  els.wxLimitAgentBtn.addEventListener('click', () => setFlyout('agent'));
  els.reloadPreviewBtn.addEventListener('click', reloadPreview);

  // Screenshot: the preview is on the site's own origin, so its pixels can't be read from here. The Screen Capture
  // API grabs one frame of this tab instead (the browser asks first), cropped to the preview frame as it is shown.
  const pad2 = (n) => String(n).padStart(2, '0');
  function screenshotName(date = new Date()) {
    const stamp = `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}-${pad2(date.getHours())}${pad2(date.getMinutes())}${pad2(date.getSeconds())}`;
    return `vibes-preview-${viewportMode}-${stamp}.png`;
  }
  async function grabFrame(track) {
    if (typeof ImageCapture === 'function') {
      try {
        return await new ImageCapture(track).grabFrame();
      } catch {
        // fall back to a <video>
      }
    }
    const video = document.createElement('video');
    video.muted = true;
    video.srcObject = new MediaStream([track]);
    await video.play();
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return video;
  }
  async function screenshotPreview() {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setStatus("This browser can't take screenshots of the preview. Try Chrome, Edge or Firefox.", true);
      return;
    }
    let stream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        // Ask for the tab at full device resolution; browsers otherwise may send a scaled-down frame.
        video: {
          displaySurface: 'browser',
          width: { ideal: Math.round(window.innerWidth * (window.devicePixelRatio || 1)) },
          height: { ideal: Math.round(window.innerHeight * (window.devicePixelRatio || 1)) }
        },
        audio: false,
        preferCurrentTab: true,
        selfBrowserSurface: 'include'
      });
    } catch (err) {
      setStatus(err?.name === 'NotAllowedError' ? 'Screenshot cancelled.' : "Couldn't start the screenshot.", err?.name !== 'NotAllowedError');
      return;
    }
    const [track] = stream.getVideoTracks();
    document.body.classList.add('is-capturing'); // hides the status line and upload toast from the shot
    try {
      // Wait for the sharing prompt to go and the page to repaint without the capture UI.
      await new Promise((resolve) => setTimeout(resolve, 300));
      const rect = els.previewFrame.getBoundingClientRect();
      const frame = await grabFrame(track);
      const srcW = frame.videoWidth || frame.width;
      const srcH = frame.videoHeight || frame.height;
      // The captured frame may be scaled from the viewport (zoom, display scaling): map CSS pixels to frame pixels.
      const sx = srcW / window.innerWidth;
      const sy = srcH / window.innerHeight;
      const stage = els.previewStage.getBoundingClientRect();
      const left = Math.max(rect.left, stage.left);
      const top = Math.max(rect.top, stage.top);
      const right = Math.min(rect.right, stage.right);
      const bottom = Math.min(rect.bottom, stage.bottom);
      const w = Math.max(1, Math.round((right - left) * sx));
      const h = Math.max(1, Math.round((bottom - top) * sy));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      canvas.getContext('2d').drawImage(frame, Math.round(left * sx), Math.round(top * sy), w, h, 0, 0, w, h);
      track.stop();
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('empty');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = screenshotName();
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      setStatus(`Saved ${a.download}`);
    } catch {
      setStatus("Couldn't take the screenshot. Try again.", true);
    } finally {
      for (const t of stream.getTracks()) t.stop();
      document.body.classList.remove('is-capturing');
    }
  }
  els.screenshotBtn.addEventListener('click', () => screenshotPreview());

  els.dropzone.addEventListener('click', () => els.fileInput.click());
  els.chooseFileBtn.addEventListener('click', () => els.fileInput.click());
  // Upload's peer call to action: Work with AI, straight to Agent Connect.
  els.workingWithAiBtn.addEventListener('click', () => setFlyout('agent'));
  els.dropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
      e.preventDefault();
      els.fileInput.click();
    }
  });
  els.fileInput.addEventListener('change', (e) => {
    const files = Array.from(e.target.files || []);
    els.fileInput.value = '';
    uploadFiles(files).catch((err) => setStatus(err.message, true));
  });

  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth += 1;
    els.dropOverlay.classList.remove('hidden');
    document.body.classList.add('is-dragging');
  });
  window.addEventListener('dragleave', (e) => {
    e.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      els.dropOverlay.classList.add('hidden');
      document.body.classList.remove('is-dragging');
    }
  });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    els.dropOverlay.classList.add('hidden');
    document.body.classList.remove('is-dragging');
    const files = Array.from(e.dataTransfer?.files || []);
    if (files.length) uploadFiles(files).catch((err) => setStatus(err.message, true));
  });

  // Paste files, or HTML code, anywhere in the studio that isn't a text field.
  document.addEventListener('paste', (e) => {
    const t = e.target;
    if (t && (t.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]'))) return;
    const files = Array.from(e.clipboardData?.files || []);
    if (files.length) {
      e.preventDefault();
      uploadFiles(files).catch((err) => setStatus(err.message, true));
      return;
    }
    const text = (e.clipboardData?.getData('text/plain') || '').trim();
    if (/^</.test(text) && /<\/?[a-z][\s\S]*>/i.test(text)) {
      e.preventDefault();
      uploadFiles([new File([text], 'index.html', { type: 'text/html' })]).catch((err) => setStatus(err.message, true));
    }
  });

  // The starter page in the preview takes drops, picks and pastes and hands the files here. It is sandboxed
  // (opaque origin), so it is recognised by being the preview frame's own window.
  // Pages in the preview answer the same hello with their path (public/preview-page.js), so the studio knows the page after
  // a link in it was followed. Until there's an answer, it doesn't say which page it is.
  function sayHello() {
    if (state.previewLoading) return; // the page that's on its way out would answer
    state.helloId = Array.from(window.crypto.getRandomValues(new Uint32Array(4))).join('-');
    try {
      els.previewFrame.contentWindow?.postMessage({ type: 'ev-studio-hello', id: state.helloId }, '*');
    } catch {
      // the frame navigated away
    }
  }
  els.previewFrame.addEventListener('load', () => {
    if (state.previewUrl && !state.previewLoading) setPageKnown(false);
    state.previewLoading = false;
    sayHello();
  });
  els.wxPrompt.addEventListener('focus', sayHello); // a slow page may not have finished loading
  /**
   * The answer is the page's own word: it only moves the studio to a page the site has, once per question, and never while
   * a message is being written. If the page changed or became known since, Send asks which one is meant.
   */
  function previewAnswered(e) {
    const d = e.data;
    const origin = els.previewFrame.sandbox.contains('allow-same-origin') ? new URL(state.previewUrl, window.location.href).origin : 'null';
    if (!state.helloId || d.id !== state.helloId || e.origin !== origin) return;
    state.helloId = null;
    if (typeof d.page !== 'string' || !fileMeta(d.page) || !window.PickFile.isPage(d.page)) return;
    if (writing() && (!state.pageKnown || d.page !== state.previewPage)) {
      setPageKnown(false);
      return;
    }
    if (d.page !== state.previewPage) showPage(d.page);
    setPageKnown(true);
  }
  window.addEventListener('message', (e) => {
    if (!e.source || e.source !== els.previewFrame.contentWindow) return;
    const d = e.data;
    if (d?.type === 'ev-preview-page') previewAnswered(e);
    if (!d || d.type !== 'ev-starter-files' || !Array.isArray(d.files)) return;
    const files = d.files
      .slice(0, 100)
      .filter((f) => f && typeof f.name === 'string' && f.data instanceof ArrayBuffer)
      .map((f) => new File([f.data], f.name.split(/[\\/]/).pop(), { type: typeof f.type === 'string' ? f.type : '' }));
    if (files.length) uploadFiles(files).catch((err) => setStatus(err.message, true));
  });

  els.postureBtn.addEventListener('click', () => {
    refreshPosture()
      .then(() => openModal(els.postureModal, null, els.moreMenuBtn))
      .catch((err) => setStatus(err.message, true));
  });

  // ---------------------------------------------------------------------------
  // Agent Connect
  // ---------------------------------------------------------------------------

  function clearNewlyMintedToken() {
    // The key lives only in this textarea until the panel closes: never in localStorage, a URL or the console.
    els.agentPromptText.value = '';
    els.tokenRevealBox.classList.add('hidden');
    document.getElementById('tokenRegenNote')?.classList.add('hidden');
  }

  const REGENERATE_CONFIRM = 'This replaces the key. Any agent using the old key stops working until you paste the new prompt into it.';

  function renderTokenList(tokens) {
    els.tokenList.replaceChildren();
    els.activeKeyCount.textContent = String((tokens || []).filter((t) => t.active).length);
    if (!tokens || tokens.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'token-meta';
      empty.textContent = 'No access keys yet. No agent can reach your site until you create one.';
      els.tokenList.appendChild(empty);
      return;
    }

    for (const tok of tokens) {
      const li = document.createElement('li');
      li.className = 'token-row';

      const info = document.createElement('div');
      const title = document.createElement('div');
      title.textContent = `${tok.label} (${tok.prefix})`;
      const meta = document.createElement('div');
      meta.className = 'token-meta';
      const statusText = tok.active
        ? `Active · expires ${new Date(tok.expiresAt).toLocaleDateString()}`
        : tok.revokedAt
          ? `✕ Revoked ${new Date(tok.revokedAt).toLocaleDateString()}`
          : '✕ Expired';
      const lastUsed = tok.lastUsedAt ? ` · last used ${new Date(tok.lastUsedAt).toLocaleString()}` : '';
      meta.textContent = `${statusText}${lastUsed}`;
      info.append(title, meta);
      li.appendChild(info);

      if (tok.active) {
        // Regenerate prompt: keys are stored hashed, so this replaces the key and shows the new prompt once.
        const regenBtn = document.createElement('button');
        regenBtn.className = 'bx-btn bx-btn--ghost bx-btn--sm';
        regenBtn.type = 'button';
        regenBtn.textContent = 'Regenerate prompt';
        regenBtn.setAttribute('aria-label', `Regenerate prompt for access key ${tok.label}`);
        regenBtn.addEventListener('click', async () => {
          if (!window.confirm(`Regenerate the prompt for "${tok.label}"?\n\n${REGENERATE_CONFIRM}`)) return;
          regenBtn.disabled = true;
          try {
            const created = await apiJson(`/api/agent/tokens/${encodeURIComponent(tok.id)}/regenerate`, { method: 'POST', body: '{}' });
            els.agentPromptText.value = window.AgentPrompt.buildAgentPrompt({
              origin: window.location.origin,
              token: created.token,
              carbon: state.posture?.designSystem === 'carbon'
            });
            document.getElementById('tokenRegenNote')?.classList.remove('hidden');
            els.tokenRevealBox.classList.remove('hidden');
            els.tokenRevealBox.scrollIntoView?.({ block: 'nearest' });
            els.copyAgentPromptBtn.focus?.();
            // The old row says Replaced for a moment, then the list shows the new key.
            meta.textContent = 'Replaced';
            li.querySelectorAll('button').forEach((b) => { b.disabled = true; });
            setTimeout(() => { refreshAgentPanel().catch(() => {}); refreshPosture().catch(() => {}); }, 2500);
            setStatus(`New key created for ${created.record.label}. Paste the new prompt into your agent.`);
          } catch (err) {
            regenBtn.disabled = false;
            setStatus(err.message, true);
          }
        });
        li.appendChild(regenBtn);

        const revokeBtn = document.createElement('button');
        revokeBtn.className = 'bx-btn bx-btn--ghost bx-btn--sm';
        revokeBtn.type = 'button';
        revokeBtn.textContent = 'Revoke';
        revokeBtn.setAttribute('aria-label', `Revoke access key ${tok.label}`);
        revokeBtn.addEventListener('click', async () => {
          if (!window.confirm(`Revoke the access key "${tok.label}"? The agent using it loses access straight away.`)) return;
          try {
            await apiJson(`/api/agent/tokens/${encodeURIComponent(tok.id)}`, { method: 'DELETE' });
            await refreshAgentPanel();
            await refreshPosture();
            setStatus(`Revoked access key ${tok.label}`);
          } catch (err) {
            setStatus(err.message, true);
          }
        });
        li.appendChild(revokeBtn);
      }

      els.tokenList.appendChild(li);
    }
  }

  // Per-agent setup. The panel opens straight away: the connection details are built here from this studio's
  // address, and only the key list is fetched. The full guide is fetched when it is copied.
  const MCP_URL = `${window.location.origin}/api/mcp`;
  const KEY_PLACEHOLDER = '<YOUR_ACCESS_KEY>';
  const mcpJson = (entry) => JSON.stringify({ mcpServers: { 'enterprise-vibes': entry } }, null, 2);
  const AGENT_CLIENTS = [
    {
      id: 'bob',
      name: 'IBM Bob',
      where: 'Save this as <code>.bob/mcp.json</code> in your project, then reload Bob.',
      file: 'mcp.json',
      skill: true,
      config: (key) => mcpJson({ type: 'streamable-http', url: MCP_URL, headers: { Authorization: `Bearer ${key}` } })
    },
    {
      id: 'claude',
      name: 'Claude Code',
      where: 'Run this in your project folder. Claude Code adds the connection for you.',
      config: (key) => `claude mcp add --transport http enterprise-vibes ${MCP_URL} \\\n  --header "Authorization: Bearer ${key}"`
    },
    {
      id: 'cursor',
      name: 'Cursor',
      where: 'Save this as <code>.cursor/mcp.json</code> in your project (or add it under Settings → MCP).',
      file: 'mcp.json',
      config: (key) => mcpJson({ url: MCP_URL, headers: { Authorization: `Bearer ${key}` } })
    },
    {
      id: 'codex',
      name: 'Codex CLI',
      where: 'Add this to <code>~/.codex/config.toml</code>, and set <code>EV_ACCESS_KEY</code> to your key in your shell.',
      config: (key) =>
        `[mcp_servers.enterprise-vibes]\nurl = "${MCP_URL}"\nbearer_token_env_var = "EV_ACCESS_KEY"\n\n# In your shell:\n# export EV_ACCESS_KEY="${key}"`
    },
    {
      id: 'gemini',
      name: 'Gemini CLI',
      where: 'Add this to <code>.gemini/settings.json</code> in your project (or <code>~/.gemini/settings.json</code>).',
      file: 'settings.json',
      config: (key) => mcpJson({ httpUrl: MCP_URL, headers: { Authorization: `Bearer ${key}` } })
    },
    {
      id: 'antigravity',
      name: 'Antigravity',
      where: 'In the agent panel open ⋯ → MCP Servers → Manage MCP Servers → View raw config, and add this.',
      config: (key) => mcpJson({ serverUrl: MCP_URL, headers: { Authorization: `Bearer ${key}` } })
    },
    {
      id: 'other',
      name: 'Other',
      where: 'Any agent that supports MCP over Streamable HTTP: use this address with the key as a Bearer token.',
      file: 'mcp.json',
      config: (key) => mcpJson({ type: 'streamable-http', url: MCP_URL, headers: { Authorization: `Bearer ${key}` } })
    }
  ];
  const AGENT_CLIENT_KEY = 'ev.agentClient';
  let agentClientId = 'bob';
  try {
    const saved = localStorage.getItem(AGENT_CLIENT_KEY);
    if (AGENT_CLIENTS.some((c) => c.id === saved)) agentClientId = saved;
  } catch {
    // ignore
  }
  function currentAgentClient() {
    return AGENT_CLIENTS.find((c) => c.id === agentClientId) || AGENT_CLIENTS[0];
  }

  function renderAgentClient() {
    if (!els.agentClientPicker) return;
    const client = currentAgentClient();
    for (const btn of els.agentClientPicker.querySelectorAll('.agent-client')) {
      const on = btn.dataset.client === client.id;
      btn.setAttribute('aria-checked', on ? 'true' : 'false');
      btn.tabIndex = on ? 0 : -1;
    }
    for (const el of els.agentPanel.querySelectorAll('.agent-client-name')) {
      el.textContent = client.id === 'other' ? 'your agent' : client.name;
    }
    // Fixed text from AGENT_CLIENTS; only <code>…</code> is turned into markup, built as DOM nodes.
    els.agentConnectWhere.replaceChildren(
      ...client.where.split(/(<code>[^<]*<\/code>)/).filter(Boolean).map((part) => {
        const m = /^<code>([^<]*)<\/code>$/.exec(part);
        if (!m) return document.createTextNode(part);
        const code = document.createElement('code');
        code.textContent = m[1];
        return code;
      })
    );
    els.mcpConfigCode.textContent = client.config(KEY_PLACEHOLDER);
    els.downloadBobMcpBtn.classList.toggle('hidden', !client.file);
    els.downloadBobMcpBtn.textContent = client.file ? `Download ${client.file}` : 'Download';
    els.downloadBobSkillBtn.classList.toggle('hidden', !client.skill);
  }

  for (const client of AGENT_CLIENTS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'agent-client';
    btn.dataset.client = client.id;
    btn.setAttribute('role', 'radio');
    btn.textContent = client.name;
    btn.addEventListener('click', () => {
      agentClientId = client.id;
      try {
        localStorage.setItem(AGENT_CLIENT_KEY, client.id);
      } catch {
        // ignore
      }
      renderAgentClient();
    });
    els.agentClientPicker.appendChild(btn);
  }
  els.agentClientPicker.addEventListener('keydown', (e) => {
    if (!['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(e.key)) return;
    e.preventDefault();
    const i = AGENT_CLIENTS.findIndex((c) => c.id === agentClientId);
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : AGENT_CLIENTS.length - 1;
    const next = els.agentClientPicker.querySelector(`[data-client="${AGENT_CLIENTS[(i + step) % AGENT_CLIENTS.length].id}"]`);
    next.click();
    next.focus();
  });
  renderAgentClient();

  async function refreshAgentPanel() {
    renderAgentClient();
    if (!els.tokenLabelInput.value.trim()) els.tokenLabelInput.value = window.AgentPrompt.defaultKeyName();
    const tokensData = await apiJson('/api/agent/tokens');
    renderTokenList(tokensData.tokens || []);
  }

  async function loadAgentGuide() {
    if (!state.agentGuide) state.agentGuide = await apiJson('/api/agent-guide?format=json');
    return state.agentGuide;
  }

  els.copyAgentGuideBtn.addEventListener('click', async () => {
    try {
      const guide = await loadAgentGuide();
      await copyText(guide.markdown, 'Copied AGENTS.md');
    } catch (err) {
      setStatus(err.message, true);
    }
  });

  els.downloadAgentGuideBtn.addEventListener('click', () => navigateDownload('/api/agent-guide?download=1'));
  els.downloadBobSkillBtn.addEventListener('click', () =>
    navigateDownload('/api/agent-guide?format=bob-skill&download=1')
  );

  els.downloadBobMcpBtn.addEventListener('click', () => {
    const content = els.mcpConfigCode.textContent || '{}';
    const fileName = currentAgentClient().file || 'mcp.json';
    const blob = new Blob([`${content}\n`], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setStatus(`Downloaded ${fileName}`);
  });

  els.copyAgentPromptBtn.addEventListener('click', () => {
    if (els.agentPromptText.value) copyText(els.agentPromptText.value, 'Copied the prompt');
  });

  els.copyMcpConfigBtn.addEventListener('click', () => {
    copyText(els.mcpConfigCode.textContent, `Copied the ${currentAgentClient().name} setup`);
  });

  els.createTokenForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    els.createTokenBtn.disabled = true;
    try {
      const created = await apiJson('/api/agent/tokens', {
        method: 'POST',
        body: JSON.stringify({
          label: els.tokenLabelInput.value.trim() || window.AgentPrompt.defaultKeyName(),
          ttlDays: Number(els.tokenTtlSelect.value) || window.AgentPrompt.DEFAULT_TTL_DAYS
        })
      });
      // The key is shown once, inside the prompt only.
      els.agentPromptText.value = window.AgentPrompt.buildAgentPrompt({
        origin: window.location.origin,
        token: created.token,
        carbon: state.posture?.designSystem === 'carbon'
      });
      document.getElementById('tokenRegenNote')?.classList.add('hidden');
      els.tokenRevealBox.classList.remove('hidden');
      els.tokenLabelInput.value = '';
      await Promise.all([refreshAgentPanel(), refreshPosture()]);
      setStatus(`Prompt ready for ${created.record.label}. Copy it now: it's shown once.`);
    } catch (err) {
      setStatus(err.message, true);
    } finally {
      els.createTokenBtn.disabled = false;
    }
  });

  // ---------------------------------------------------------------------------
  // Connect a repo (deploy keys, CI templates, watch a public GitHub repo)
  // ---------------------------------------------------------------------------

  const repoEls = {
    panel: $('repoPanel'),
    dailyLimit: $('repoDailyLimit'),
    usage: $('repoUsage'),
    keyForm: $('repoKeyForm'),
    keyLabel: $('repoKeyLabel'),
    keyTtl: $('repoKeyTtl'),
    keyCreate: $('repoKeyCreateBtn'),
    keyReveal: $('repoKeyReveal'),
    keyValue: $('repoKeyValue'),
    keyCopy: $('repoKeyCopyBtn'),
    keyMsg: $('repoKeyMsg'),
    keyList: $('repoKeyList'),
    workflow: $('repoWorkflowCode'),
    copyWorkflow: $('repoCopyWorkflowBtn'),
    downloadWorkflow: $('repoDownloadWorkflowBtn'),
    curl: $('repoCurlCode'),
    copyCurl: $('repoCopyCurlBtn'),
    watchForm: $('repoWatchForm'),
    watchRepo: $('repoWatchRepo'),
    watchBranch: $('repoWatchBranch'),
    watchSubfolder: $('repoWatchSubfolder'),
    watchNote: $('repoWatchNote'),
    watchSave: $('repoWatchSaveBtn'),
    watchMsg: $('repoWatchMsg'),
    watchBox: $('repoWatchBox'),
    hookUrl: $('repoHookUrl'),
    copyHookUrl: $('repoCopyHookUrlBtn'),
    secretReveal: $('repoSecretReveal'),
    secretValue: $('repoSecretValue'),
    copySecret: $('repoCopySecretBtn'),
    watchStatus: $('repoWatchStatus'),
    regen: $('repoRegenSecretBtn'),
    stop: $('repoStopWatchBtn')
  };
  const repoState = { info: null, newKey: null, secret: null };

  function clearRepoSecrets() {
    repoState.newKey = null;
    repoState.secret = null;
    repoEls.keyValue.textContent = '';
    repoEls.keyReveal.classList.add('hidden');
    repoEls.secretValue.textContent = '';
    repoEls.secretReveal.classList.add('hidden');
  }

  function renderDeployKeys(keys) {
    repoEls.keyList.replaceChildren();
    if (!keys.length) {
      const empty = document.createElement('li');
      empty.className = 'token-meta';
      empty.textContent = 'No deploy keys yet. Repo deploys are off until you create one.';
      repoEls.keyList.appendChild(empty);
      return;
    }
    for (const key of keys) {
      const li = document.createElement('li');
      li.className = 'token-row repo-key-row';
      const info = document.createElement('div');
      info.className = 'share-row-info wrap-anywhere';
      const title = document.createElement('div');
      title.textContent = `${key.label} (${key.prefix})`;
      const meta = document.createElement('div');
      meta.className = 'token-meta';
      const status = key.active
        ? `Active · expires ${formatWhen(key.expiresAt, false)}`
        : key.revokedAt
          ? `✕ Revoked ${formatWhen(key.revokedAt, false)}`
          : '✕ Expired';
      meta.textContent = `${status}${key.lastDeployAt ? ` · last deploy ${formatWhen(key.lastDeployAt)}` : ''}`;
      info.append(title, meta);
      li.appendChild(info);
      if (key.active) {
        const revoke = makeButton('Revoke', 'bx-btn bx-btn--ghost bx-btn--sm', `Revoke deploy key ${key.label}`);
        revoke.addEventListener('click', async () => {
          if (!window.confirm(`Revoke the deploy key "${key.label}"? Deploys using it stop at once.`)) return;
          try {
            await apiJson(`/api/deploy/keys/${encodeURIComponent(key.id)}`, { method: 'DELETE' });
            await refreshRepoPanel();
            setPanelMsg(repoEls.keyMsg, `Revoked ${key.label}.`);
          } catch (err) {
            setPanelMsg(repoEls.keyMsg, err.message, true);
          }
        });
        li.appendChild(revoke);
      }
      repoEls.keyList.appendChild(li);
    }
  }

  function renderWatch(watch, hookUrl) {
    repoEls.watchBox.classList.toggle('hidden', !watch);
    repoEls.hookUrl.value = hookUrl || '';
    if (!watch) {
      repoEls.watchSave.textContent = 'Watch repo';
      return;
    }
    repoEls.watchSave.textContent = 'Update';
    repoEls.watchRepo.value = watch.repo;
    repoEls.watchBranch.value = watch.branch;
    repoEls.watchSubfolder.value = watch.subfolder || '';
    repoEls.watchNote.value = watch.note || '';
    const last = watch.lastDelivery;
    const where = `Watching ${watch.repo} (${watch.branch}${watch.subfolder ? `, folder ${watch.subfolder}` : ''}).`;
    let lastText = ' No pushes received yet.';
    if (last) {
      const sha7 = String(last.commit || '').slice(0, 7);
      if (last.status === 'accepted') lastText = ` Push ${sha7} received ${formatWhen(last.at)}: deploying now. Refresh in a minute.`;
      else if (last.ok) lastText = ` Last deploy ${formatWhen(last.at)}: ${sha7}, ${last.files} files.`;
      else lastText = ` Last push ${sha7} ${formatWhen(last.at)} failed: ${last.error}`;
    }
    repoEls.watchStatus.textContent = watch.reconnect
      ? `${where} Pushes don't deploy any more: the studio can't read this webhook's secret, because its SESSION_SECRET changed. Click Regenerate secret, then paste the new one into the webhook in GitHub.`
      : where + lastText;
  }

  function showSecret(watch) {
    if (watch && watch.secret) {
      repoState.secret = watch.secret;
      repoEls.secretValue.textContent = watch.secret;
      repoEls.secretReveal.classList.remove('hidden');
    }
  }

  async function refreshRepoPanel() {
    const info = await apiJson('/api/deploy');
    repoState.info = info;
    repoEls.dailyLimit.textContent = String(info.usage?.dailyLimit ?? 30);
    repoEls.usage.textContent = info.usage ? `Deploys in the last 24 hours: ${info.usage.last24h}.` : '';
    repoEls.workflow.textContent = info.workflowYaml;
    repoEls.curl.textContent = info.curlSnippet;
    renderDeployKeys(info.keys || []);
    renderWatch(info.watch, info.hookUrl);
  }

  repoEls.keyForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const label = repoEls.keyLabel.value.trim();
    if (!label) {
      setPanelMsg(repoEls.keyMsg, 'Enter the repo name, for example my-org/my-site.', true);
      repoEls.keyLabel.focus();
      return;
    }
    repoEls.keyCreate.disabled = true;
    try {
      const created = await apiJson('/api/deploy/keys', {
        method: 'POST',
        body: JSON.stringify({ label, ttlDays: Number(repoEls.keyTtl.value) || 90 })
      });
      repoState.newKey = created.key;
      repoEls.keyValue.textContent = created.key;
      repoEls.keyReveal.classList.remove('hidden');
      repoEls.keyLabel.value = '';
      await refreshRepoPanel();
      setPanelMsg(repoEls.keyMsg, `Created a deploy key for ${created.record.label}. Add it to your repo's secrets as CLUBHOUSE_DEPLOY_KEY.`);
      repoEls.keyCopy.focus();
    } catch (err) {
      setPanelMsg(repoEls.keyMsg, err.message, true);
    } finally {
      repoEls.keyCreate.disabled = false;
    }
  });

  repoEls.keyCopy.addEventListener('click', () => {
    if (repoState.newKey) copyText(repoState.newKey, 'Copied deploy key');
  });
  repoEls.copyWorkflow.addEventListener('click', () => copyText(repoEls.workflow.textContent, 'Copied workflow'));
  repoEls.copyCurl.addEventListener('click', () => copyText(repoEls.curl.textContent, 'Copied deploy snippet'));
  repoEls.copyHookUrl.addEventListener('click', () => copyText(repoEls.hookUrl.value, 'Copied payload URL', repoEls.hookUrl));
  repoEls.copySecret.addEventListener('click', () => {
    if (repoState.secret) copyText(repoState.secret, 'Copied webhook secret');
  });

  repoEls.downloadWorkflow.addEventListener('click', () => {
    const blob = new Blob([repoEls.workflow.textContent || ''], { type: 'text/yaml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'deploy-to-clubhouse.yml';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setStatus('Downloaded deploy-to-clubhouse.yml');
  });

  repoEls.watchForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    repoEls.watchSave.disabled = true;
    setPanelMsg(repoEls.watchMsg, 'Checking the repo on GitHub…');
    try {
      const out = await apiJson('/api/deploy/watch', {
        method: 'PUT',
        body: JSON.stringify({
          repo: repoEls.watchRepo.value.trim(),
          branch: repoEls.watchBranch.value.trim() || 'main',
          subfolder: repoEls.watchSubfolder.value.trim(),
          note: repoEls.watchNote.value.trim()
        })
      });
      renderWatch(out.watch, out.hookUrl);
      showSecret(out.watch);
      setPanelMsg(repoEls.watchMsg, out.secretShown ? `Watching ${out.watch.repo}. Add the webhook below in GitHub.` : `Updated ${out.watch.repo}.`);
    } catch (err) {
      setPanelMsg(repoEls.watchMsg, err.message, true);
    } finally {
      repoEls.watchSave.disabled = false;
    }
  });

  repoEls.regen.addEventListener('click', async () => {
    if (!window.confirm('Make a new webhook secret? GitHub deliveries fail until you paste the new secret into the webhook.')) return;
    try {
      const out = await apiJson('/api/deploy/watch/secret', { method: 'POST', body: '{}' });
      renderWatch(out.watch, out.hookUrl);
      showSecret(out.watch);
      setPanelMsg(repoEls.watchMsg, 'New secret made. Paste it into the GitHub webhook.');
    } catch (err) {
      setPanelMsg(repoEls.watchMsg, err.message, true);
    }
  });

  repoEls.stop.addEventListener('click', async () => {
    if (!window.confirm('Stop watching this repo? Pushes will no longer deploy. Remove the webhook in GitHub too.')) return;
    try {
      await apiJson('/api/deploy/watch', { method: 'DELETE' });
      clearRepoSecrets();
      renderWatch(null, repoEls.hookUrl.value);
      setPanelMsg(repoEls.watchMsg, 'Stopped watching. Remove the webhook in GitHub too.');
    } catch (err) {
      setPanelMsg(repoEls.watchMsg, err.message, true);
    }
  });

  els.logoutBtn.addEventListener('click', async () => {
    try {
      await apiJson('/auth/logout', { method: 'POST', body: '{}' });
    } catch (err) {
      // Signed out here regardless; during an outage, say that other sessions are still open.
      if (err.status === 503) window.alert(err.message);
    }
    suggestions.signOut();
    window.location.href = '/auth/login';
  });

  // ---------------------------------------------------------------------------
  // First-run owner claim ("Set up sign-in")
  // ---------------------------------------------------------------------------

  const ownerEls = {
    btn: $('ownerSetupBtn'),
    modal: $('ownerModal'),
    form: $('ownerForm'),
    email: $('ownerEmailInput'),
    submit: $('ownerClaimBtn'),
    msg: $('ownerMsg'),
    title: $('ownerModalTitle'),
    intro: $('ownerModalIntro'),
    resultBox: $('ownerResultBox'),
    resultTitle: $('ownerResultTitle'),
    passwordRow: $('ownerPasswordRow'),
    passwordOutput: $('ownerPasswordOutput'),
    copyPassword: $('copyOwnerPasswordBtn')
  };

  function setOwnerMsg(text, isError = false) {
    ownerEls.msg.textContent = text || '';
    ownerEls.msg.classList.toggle('share-msg--error', Boolean(isError));
  }

  function clearOwnerPassword() {
    // The password is shown once; drop it from the page when the dialog closes.
    ownerEls.passwordOutput.value = '';
    ownerEls.passwordRow.classList.add('hidden');
  }

  async function checkOwnerClaim() {
    if (!ownerEls.btn || !ownerEls.modal) return;
    let status;
    try {
      status = await apiJson('/api/owner');
    } catch {
      return;
    }
    if (!status || !status.claimable) {
      ownerEls.btn.classList.add('hidden');
      return;
    }
    ownerEls.btn.classList.remove('hidden');
    if (status.signinMethod === 'passkey') {
      // The passkey is the sign-in; the address is only needed for tools that colleagues use, so nothing opens by itself.
      for (const el of [ownerEls.btn, ownerEls.title]) el.textContent = 'Add your email';
      ownerEls.submit.textContent = 'Save';
      ownerEls.intro.textContent = 'Your email address tells you and the people you invite apart in the tools you host. You still sign in with your passkey, and no email is sent.';
      return;
    }
    openModal(ownerEls.modal, clearOwnerPassword, ownerEls.btn);
  }

  if (ownerEls.btn && ownerEls.form) {
    ownerEls.btn.addEventListener('click', () => {
      ownerEls.resultBox.classList.add('hidden');
      setOwnerMsg('');
      openModal(ownerEls.modal, clearOwnerPassword, ownerEls.btn);
    });

    ownerEls.form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const email = ownerEls.email.value.trim();
      if (!email || !ownerEls.email.checkValidity()) {
        setOwnerMsg('Enter a valid email address.', true);
        ownerEls.email.focus();
        return;
      }
      ownerEls.submit.disabled = true;
      setOwnerMsg(state.passkeys ? 'Saving…' : 'Setting up sign-in…');
      try {
        const result = await apiJson('/api/owner/claim', {
          method: 'POST',
          body: JSON.stringify({ email })
        });
        setOwnerMsg('');
        ownerEls.form.classList.add('hidden');
        ownerEls.btn.classList.add('hidden');
        ownerEls.resultTitle.textContent = result.message || 'Sign-in is set up.';
        if (typeof result.password === 'string' && result.password) {
          ownerEls.passwordOutput.value = result.password;
          ownerEls.passwordRow.classList.remove('hidden');
        } else {
          clearOwnerPassword();
        }
        ownerEls.resultBox.classList.remove('hidden');
        refreshPosture().catch(() => {});
      } catch (err) {
        setOwnerMsg(err.message, true);
        if (err.status === 409) ownerEls.btn.classList.add('hidden');
      } finally {
        ownerEls.submit.disabled = false;
      }
    });

    ownerEls.copyPassword.addEventListener('click', () => {
      if (ownerEls.passwordOutput.value) {
        copyText(ownerEls.passwordOutput.value, 'Copied your App ID password', ownerEls.passwordOutput);
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Your passkeys (passkey sign-in only)
  // ---------------------------------------------------------------------------

  const passkeyEls = { modal: $('passkeyModal'), hint: $('passkeyHint'), add: $('passkeyAddBtn'), msg: $('passkeyMsg'), list: $('passkeyList') };

  function applyPasskeyMode(on) {
    if (!on || state.passkeys) return;
    state.passkeys = true;
    const item = document.createElement('button');
    item.id = 'passkeysItem';
    item.type = 'button';
    item.setAttribute('role', 'menuitem');
    item.setAttribute('aria-haspopup', 'dialog');
    item.textContent = 'Your Passkeys';
    item.addEventListener('click', openPasskeys);
    els.postureBtn.before(item);
    $('shareTeamHow').textContent = 'their passkey';
    $('peopleIntro').textContent = "Invite colleagues to use the tools you host. They create a passkey and sign in with it to open your site; they can't open this studio or change anything in it.";
    els.peopleInviteBtn.textContent = 'Create invite link';
    if (window.location.hash === '#passkeys') {
      window.history.replaceState(null, '', window.location.pathname);
      openPasskeys();
    }
  }

  function openPasskeys() {
    setPanelMsg(passkeyEls.msg, '');
    openModal(passkeyEls.modal, null, els.moreMenuBtn);
    refreshPasskeys().catch((err) => setPanelMsg(passkeyEls.msg, err.message, true));
  }

  async function refreshPasskeys() {
    const data = await apiJson('/api/passkeys');
    passkeyEls.hint.classList.toggle('hidden', data.passkeys.filter((p) => p.worksHere).length > 1);
    passkeyEls.add.disabled = data.passkeys.length >= data.max;
    passkeyEls.list.replaceChildren(...data.passkeys.map(passkeyRow));
  }

  function passkeyRow(passkey) {
    const li = document.createElement('li');
    li.className = 'token-row people-row';
    const info = document.createElement('div');
    info.className = 'share-row-info';
    const title = document.createElement('div');
    title.className = 'share-row-title';
    const name = document.createElement('span');
    name.className = 'wrap-anywhere';
    name.textContent = passkey.name;
    title.append(name);
    if (passkey.current) {
      const badge = document.createElement('span');
      badge.className = 'tag tag--green';
      badge.textContent = 'Used for this sign-in';
      title.append(badge);
    }
    const meta = document.createElement('div');
    meta.className = 'token-meta';
    meta.textContent = [`created ${formatWhen(passkey.createdAt, false)}`, `last used ${formatWhen(passkey.lastUsedAt)}`,
      ...(passkey.worksHere ? [] : ["made at an address this studio no longer has, so it doesn't work any more"])].join(' · ');
    info.append(title, meta);

    const actions = document.createElement('div');
    actions.className = 'agent-btn-row';
    const rename = makeButton('Rename', 'bx-btn bx-btn--secondary bx-btn--sm', `Rename ${passkey.name}`);
    rename.addEventListener('click', () => editPasskeyName(li, passkey));
    const remove = makeButton('Remove', 'bx-btn bx-btn--ghost bx-btn--sm', `Remove ${passkey.name}`);
    remove.addEventListener('click', async () => {
      const ok = window.confirm(`Remove the passkey "${passkey.name}"?\n\nIt stops working at once, and you are signed out in every other browser.${passkey.current ? ' You signed in with this one, so you are signed out here too.' : ''}`);
      if (!ok) return;
      remove.disabled = true;
      let confirming = false;
      try {
        const done = await withRecentSignIn(() => apiJson(`/api/passkeys/${encodeURIComponent(passkey.id)}`, { method: 'DELETE' }), (on) => {
          confirming = on;
          setPanelMsg(passkeyEls.msg, on ? "First confirm it's you with a passkey…" : 'Thanks. Removing it now…');
        });
        if (done.signedOut) {
          window.location.href = '/auth/login';
          return;
        }
        await Promise.all([refreshPasskeys(), refreshPreviewUrl(true)]); // the preview's address was made for the old session
        setPanelMsg(passkeyEls.msg, `Removed "${passkey.name}". Other browsers are signed out within 30 seconds.${done.links ? ` ${done.links === 1 ? 'An invite link' : `${done.links} invite links`} made with it stopped working: send a new one from People.` : ''}`);
        $('passkeyModalTitle').focus();
      } catch (err) {
        remove.disabled = false;
        setPanelMsg(passkeyEls.msg, confirming ? `Nothing was removed. ${window.Passkeys.explain(err)}` : err.message, true);
        remove.focus();
      }
    });
    actions.append(rename, remove);
    li.append(info, actions);
    return li;
  }

  /** Adding or removing a passkey needs a sign-in of the last 10 minutes: uses a passkey again when it's older, then goes on. */
  async function withRecentSignIn(act, confirming) {
    try {
      return await act();
    } catch (err) {
      if ((err.code || err.data?.code) !== 'confirm') throw err;
      confirming(true);
      await window.Passkeys.signIn();
      confirming(false);
      return act();
    }
  }

  function editPasskeyName(li, passkey) {
    const form = document.createElement('form');
    form.className = 'share-form-row passkey-rename';
    const input = document.createElement('input');
    input.className = 'share-text-input';
    input.type = 'text';
    input.maxLength = 60;
    input.value = passkey.name;
    input.setAttribute('aria-label', `New name for ${passkey.name}`);
    const save = makeButton('Save', 'bx-btn bx-btn--primary bx-btn--sm');
    save.type = 'submit';
    const cancel = makeButton('Cancel', 'bx-btn bx-btn--ghost bx-btn--sm');
    const back = () => {
      const row = passkeyRow(passkey);
      li.replaceWith(row);
      row.querySelector('button').focus();
    };
    cancel.addEventListener('click', back);
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation(); // closes the field, not the dialog
      back();
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const done = await apiJson(`/api/passkeys/${encodeURIComponent(passkey.id)}`, { method: 'PATCH', body: JSON.stringify({ name: input.value }) });
        passkey.name = done.name;
        setPanelMsg(passkeyEls.msg, `Renamed to "${done.name}".`);
        back();
      } catch (err) {
        setPanelMsg(passkeyEls.msg, err.message, true);
        input.focus();
      }
    });
    form.append(input, save, cancel);
    li.replaceChildren(form);
    input.focus();
    input.select();
  }

  passkeyEls.add.addEventListener('click', async () => {
    if (!window.Passkeys.supported()) {
      setPanelMsg(passkeyEls.msg, "This browser can't use passkeys. Open the studio in a current version of Chrome, Edge, Firefox or Safari.", true);
      return;
    }
    passkeyEls.add.disabled = true;
    let creating = true;
    try {
      setPanelMsg(passkeyEls.msg, 'Follow the steps your browser shows. For another device, choose a phone or a security key there.');
      await withRecentSignIn(() => window.Passkeys.register(), (on) => {
        creating = !on;
        setPanelMsg(passkeyEls.msg, on ? "First confirm it's you with a passkey you already have…" : 'Thanks. Now create the new passkey…');
      });
      await refreshPasskeys();
      setPanelMsg(passkeyEls.msg, 'Passkey added.');
    } catch (err) {
      setPanelMsg(passkeyEls.msg, window.Passkeys.explain(err, { creating }), true);
    } finally {
      passkeyEls.add.disabled = passkeyEls.list.childElementCount >= 10;
      passkeyEls.add.focus();
    }
  });

  // ---------------------------------------------------------------------------
  // Carbon design-system mode
  // ---------------------------------------------------------------------------

  const TEMPLATE_FILE_NAMES = {
    'shell-dashboard': 'dashboard.html',
    'form-page': 'form.html',
    'data-table': 'table.html',
    landing: 'landing.html',
    'request-form': 'requests.html',
    'team-tracker': 'tracker.html'
  };

  function applyDesignMode(posture) {
    const carbon = posture?.designSystem === 'carbon';
    const enforcement = carbon ? posture.designEnforcement || 'report' : 'off';
    state.design = { system: carbon ? 'carbon' : 'none', enforcement, version: posture?.carbon?.version || '' };
    els.carbonTemplateBtn.classList.toggle('hidden', !carbon);
    els.wxTemplateRow.classList.toggle('hidden', !carbon);
    if (carbon && !state.carbonTemplates) {
      loadCarbonTemplates().catch(() => {});
    }
  }

  async function loadCarbonTemplates() {
    const data = await apiJson('/api/carbon/templates');
    state.carbonTemplates = Array.isArray(data.templates) ? data.templates : [];
    while (els.wxTemplateSelect.options.length > 1) els.wxTemplateSelect.remove(1);
    for (const t of state.carbonTemplates) {
      const opt = document.createElement('option');
      opt.value = t.name;
      opt.textContent = `Start from Carbon template: ${t.title}`;
      els.wxTemplateSelect.appendChild(opt);
    }
  }

  function isResponsiveReport(report) {
    return report?.designSystem === 'none';
  }

  function checkName(report) {
    return isResponsiveReport(report) ? 'Responsive check' : 'Carbon check';
  }

  function designCountsText(report) {
    if (!report) return '';
    const name = checkName(report);
    if (report.errors === 0 && report.warnings === 0) return `${name} passed`;
    if (isResponsiveReport(report) && !report.errors) return `${name}: ${report.warnings} warning(s)`;
    return `${name}: ${report.errors} error(s), ${report.warnings} warning(s)`;
  }

  // ---------------------------------------------------------------------------
  // Panels beside the preview, one at a time, opened from Work with AI or from ⋮ (all the others). Some
  // hold sub-views with tabs at the top: Upload | Connect a repo, AI builder | Agent Connect, and People | Data.
  // ---------------------------------------------------------------------------
  const flyouts = {
    upload: { panel: els.uploadFlyout, view: els.uploadPanel, toggle: els.uploadItem },
    repo: { panel: els.uploadFlyout, view: repoEls.panel, toggle: els.uploadItem },
    ai: { panel: els.aiFlyout, view: els.aiPanel, toggle: els.aiToggle },
    agent: { panel: els.aiFlyout, view: els.agentPanel, toggle: els.aiToggle },
    history: { panel: els.historyPanel, toggle: els.historyItem },
    share: { panel: els.sharePanel, toggle: els.shareItem },
    export: { panel: els.exportPanel, toggle: els.exportItem },
    people: { panel: els.peopleFlyout, view: els.peoplePanel, toggle: els.peopleItem },
    data: { panel: els.peopleFlyout, view: els.dataPanel, toggle: els.peopleItem }
  };
  const flyoutPanels = [...new Set(Object.values(flyouts).map((f) => f.panel))];
  const menuToggles = [els.historyItem, els.peopleItem, els.uploadItem, els.shareItem, els.exportItem]; // always in ⋮
  const flyoutToggles = [...new Set(Object.values(flyouts).map((f) => f.toggle))].filter((t) => !menuToggles.includes(t));
  const lastView = new Map(); // header button → the sub-view it last showed
  let openFlyoutName = null;

  const subviewTab = (key) => flyouts[key].panel.querySelector(`.subview-tab[data-subview="${key}"]`);
  const viewAvailable = (key) => !subviewTab(key)?.classList.contains('hidden');
  /** The sub-view a header button opens: the one used last, else the first that's turned on. */
  function viewForToggle(toggle) {
    const keys = Object.keys(flyouts).filter((k) => flyouts[k].toggle === toggle && viewAvailable(k));
    const last = lastView.get(toggle);
    return keys.includes(last) ? last : keys[0] || null;
  }
  /** Focus a header button, or ⋮ when what opens the panel is in the menu. */
  function focusToggle(toggle) {
    if (toggle && toggle.offsetParent !== null) toggle.focus();
    else els.moreMenuBtn.focus();
  }
  /** ⋮ looks and reads as active while the open panel came from it; its aria-expanded is about the menu only. */
  function markMore() {
    const toggle = openFlyoutName ? flyouts[openFlyoutName].toggle : null;
    const inMenu = Boolean(toggle) && (menuToggles.includes(toggle) || toggle.classList.contains('is-overflow'));
    els.moreMenuBtn.classList.toggle('is-active', inMenu);
    els.moreMenuBtn.setAttribute('aria-label', inMenu ? `More, ${toggle.getAttribute('aria-label') || toggle.textContent.trim()} is open` : 'More');
    for (const item of menuToggles) {
      item.classList.toggle('is-active', item === toggle);
      if (item === toggle) item.setAttribute('aria-current', 'true');
      else item.removeAttribute('aria-current');
    }
  }

  function setFlyout(name, { focus = true } = {}) {
    const next = name && flyouts[name] ? name : null;
    const previous = openFlyoutName;
    const nextPanel = next ? flyouts[next].panel : null;
    // Going from one panel to another swaps the content in place; only opening and closing slide.
    if (previous && next && flyouts[previous].panel !== nextPanel) {
      document.body.classList.add('flyout-switching');
      requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.remove('flyout-switching')));
    }
    if (previous === 'agent' && next !== 'agent') clearNewlyMintedToken();
    if (next === 'agent' && previous !== 'agent') refreshAgentPanel().catch((err) => setStatus(err.message, true));
    if (previous === 'repo' && next !== 'repo') clearRepoSecrets();
    if (previous === 'data' && next !== 'data') closeDocs();
    if (previous === 'people' && next !== 'people') showInviteLink('', '');
    if (next === 'repo' && previous !== 'repo') refreshRepoPanel().catch((err) => setStatus(err.message, true));
    if (next === 'share' && previous !== 'share') openSharePanel();
    if (next === 'people' && previous !== 'people') {
      setPanelMsg(els.peopleMsg, '');
      refreshPeople().catch((err) => setStatus(err.message, true));
    }
    if (next === 'data' && previous !== 'data') {
      setPanelMsg(els.dataMsg, '');
      refreshDataPanel().catch((err) => setStatus(err.message, true));
    }
    openFlyoutName = next;
    setTokenPop(false);
    const activeToggle = next ? flyouts[next].toggle : null;
    if (next) lastView.set(activeToggle, next);
    for (const panel of flyoutPanels) panel.classList.toggle('is-open', panel === nextPanel);
    for (const toggle of flyoutToggles) {
      toggle.setAttribute('aria-expanded', toggle === activeToggle ? 'true' : 'false');
      toggle.classList.toggle('is-active', toggle === activeToggle);
    }
    if (nextPanel) {
      // A closing panel keeps its last view while it slides away.
      for (const [key, f] of Object.entries(flyouts)) if (f.view && f.panel === nextPanel) f.view.hidden = key !== next;
      for (const tab of nextPanel.querySelectorAll('.subview-tab')) {
        const on = tab.dataset.subview === next;
        tab.setAttribute('aria-selected', on ? 'true' : 'false');
        tab.tabIndex = on ? 0 : -1;
      }
    }
    document.body.dataset.flyout = next || '';
    if (next === 'history') refreshVersions().catch(() => {});
    renderOverflowUtils();
    if (next && focus) {
      const f = flyouts[next];
      const title = (f.view || f.panel).querySelector('.flyout-title');
      const target = next === 'ai' ? els.wxPrompt : next === 'upload' ? els.dropzone : title;
      setTimeout(() => (target.disabled ? title : target).focus(), 0);
    }
  }

  // ---------------------------------------------------------------------------
  // Header: one row at every width. Brand and preview controls on the left; the actions (Launch, Work
  // with AI) right-aligned, then ⋮. As it narrows (header-layout.js decides): every action label drops at once to a
  // square icon, the product name goes, the lowest-priority actions move into ⋮, and on phones the preview controls
  // move into ⋮ first. Actions keep the owner's order (Alt-drag to reorder).
  // ---------------------------------------------------------------------------
  const HL = window.HeaderLayout;
  const UTIL_ORDER_KEY = 'ev.utilOrder.v4'; // v4: Launch, then Work with AI; orders saved for the older header are ignored
  const shellHeader = document.querySelector('.shell-header');
  const togglesBox = document.querySelector('.flyout-toggles');
  const moreUtils = $('moreUtils');
  const utilToggles = () => [...togglesBox.querySelectorAll('.flyout-toggle')];
  const utilLabel = (t) => t.dataset.label || t.getAttribute('aria-label') || t.textContent.trim() || t.dataset.util;
  const DEFAULT_UTIL_ORDER = utilToggles().map((t) => t.dataset.util);

  function saveUtilOrder() {
    try {
      localStorage.setItem(UTIL_ORDER_KEY, JSON.stringify(utilToggles().map((t) => t.dataset.util)));
    } catch {
      // ignore
    }
  }
  try {
    const saved = JSON.parse(localStorage.getItem(UTIL_ORDER_KEY) || 'null');
    for (const id of HL.mergeOrder(saved, DEFAULT_UTIL_ORDER)) {
      togglesBox.appendChild(togglesBox.querySelector(`[data-util="${CSS.escape(id)}"]`));
    }
  } catch {
    // ignore
  }

  // Preview controls in ⋮ (phones): short labels for the menu.
  const PREVIEW_MENU = [
    [els.viewportDesktop, 'Desktop preview'],
    [els.viewportTablet, 'Tablet preview'],
    [els.viewportMobile, 'Phone preview'],
    [els.reloadPreviewBtn, 'Reload preview'],
    [$('screenshotBtn'), 'Screenshot']
  ];
  function menuItem(source, label) {
    const item = document.createElement('button');
    item.type = 'button';
    const pressed = source.getAttribute('aria-pressed');
    item.setAttribute('role', pressed === null ? 'menuitem' : 'menuitemradio');
    if (pressed !== null) item.setAttribute('aria-checked', pressed);
    const active = source.classList.contains('is-active') || pressed === 'true';
    item.classList.toggle('is-active', active);
    if (source.classList.contains('is-active')) item.setAttribute('aria-current', 'true');
    const icon = source.querySelector('svg:not(.hidden)')?.cloneNode(true);
    if (icon) item.appendChild(icon);
    item.append(label);
    item.addEventListener('click', () => source.click());
    return item;
  }
  function renderOverflowUtils() {
    const hidden = utilToggles().filter((t) => t.classList.contains('is-overflow') && !t.classList.contains('hidden'));
    const items = hidden.map((t) => menuItem(t, utilLabel(t)));
    if (shellHeader.classList.contains('hdr-no-preview')) items.push(...PREVIEW_MENU.map(([b, label]) => menuItem(b, label)));
    moreUtils.replaceChildren(...items);
    markMore();
  }

  // Measure every shown action with and without labels, then let header-layout.js decide what fits.
  function planHeaderActions() {
    const shown = utilToggles().filter((t) => !t.classList.contains('hidden'));
    for (const t of shown) t.classList.remove('is-overflow');
    const widths = (compact) => {
      shellHeader.classList.toggle('hdr-compact', compact);
      return shown.map((t) => t.getBoundingClientRect().width);
    };
    const full = widths(false);
    const compact = widths(true);
    shellHeader.classList.remove('hdr-compact');
    const items = shown.map((t, i) => ({ id: t.dataset.util, full: full[i], compact: compact[i] }));
    const plan = HL.planActions(items, togglesBox.clientWidth + 0.5);
    shellHeader.classList.toggle('hdr-compact', plan.compact);
    for (const t of shown) t.classList.toggle('is-overflow', plan.overflow.includes(t.dataset.util));
    return plan;
  }
  // The actions box shrinks, so overflow there spills left, out of scrollWidth: compare its fixed parts instead.
  const shellActions = document.querySelector('.shell-actions');
  const headerFits = () => {
    const fixed = [...shellActions.children].filter((c) => c !== togglesBox && c.offsetParent !== null);
    const need = fixed.reduce((w, c) => w + c.getBoundingClientRect().width + parseFloat(getComputedStyle(c).marginRight || 0), 0);
    return shellHeader.scrollWidth <= shellHeader.clientWidth + 0.5 && need <= shellActions.clientWidth + 0.5;
  };
  function layoutHeaderUtils() {
    shellHeader.classList.remove('hdr-no-brand', 'hdr-no-preview');
    let plan = planHeaderActions();
    if (plan.overflow.length) {
      shellHeader.classList.add('hdr-no-brand');
      plan = planHeaderActions();
    }
    // Phones: the preview controls move into ⋮ before the panel actions do. Elsewhere only when nothing else fits.
    if ((plan.overflow.length && window.innerWidth <= 480) || !headerFits()) {
      shellHeader.classList.add('hdr-no-preview');
      planHeaderActions();
    }
    renderOverflowUtils();
  }

  new ResizeObserver(() => layoutHeaderUtils()).observe(shellHeader);
  document.fonts?.ready.then(() => layoutHeaderUtils()).catch(() => {});

  // Alt-drag (Option-drag) an action to reorder it; Alt+←/→ does the same from the keyboard. Actions are only
  // draggable while Alt is held, so a normal click never starts a drag and the grab cursor shows only then.
  // ⋮ stays pinned at the right.
  function setReordering(on) {
    togglesBox.classList.toggle('is-reordering', on);
    for (const t of utilToggles()) t.setAttribute('draggable', on ? 'true' : 'false');
  }
  window.addEventListener('keydown', (e) => { if (e.key === 'Alt') setReordering(true); });
  window.addEventListener('keyup', (e) => { if (e.key === 'Alt') setReordering(false); });
  window.addEventListener('blur', () => setReordering(false));
  togglesBox.addEventListener('pointerdown', (e) => setReordering(e.altKey));
  let draggedUtil = null;
  const clearDropMarks = () => utilToggles().forEach((t) => t.classList.remove('drop-before', 'drop-after'));
  for (const t of utilToggles()) {
    t.addEventListener('dragstart', (e) => {
      draggedUtil = t;
      t.classList.add('is-dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', t.dataset.util);
    });
    t.addEventListener('dragend', () => {
      t.classList.remove('is-dragging');
      draggedUtil = null;
      clearDropMarks();
    });
    t.addEventListener('dragover', (e) => {
      if (!draggedUtil || draggedUtil === t) return;
      e.preventDefault();
      e.stopPropagation();
      const r = t.getBoundingClientRect();
      const before = e.clientX < r.left + r.width / 2;
      clearDropMarks();
      t.classList.add(before ? 'drop-before' : 'drop-after');
    });
    t.addEventListener('drop', (e) => {
      if (!draggedUtil || draggedUtil === t) return;
      e.preventDefault();
      e.stopPropagation();
      const before = t.classList.contains('drop-before');
      clearDropMarks();
      t.parentNode.insertBefore(draggedUtil, before ? t : t.nextSibling);
      saveUtilOrder();
      layoutHeaderUtils();
    });
    t.addEventListener('keydown', (e) => {
      if (!e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
      e.preventDefault();
      if (e.key === 'ArrowLeft' && t.previousElementSibling) t.parentNode.insertBefore(t, t.previousElementSibling);
      if (e.key === 'ArrowRight' && t.nextElementSibling) t.parentNode.insertBefore(t.nextElementSibling, t);
      saveUtilOrder();
      layoutHeaderUtils();
      t.focus();
    });
    t.title = `${utilLabel(t)} (Alt-drag to reorder)`;
  }
  layoutHeaderUtils();

  // Sub-view tabs: select to switch; ←/→ (and Home/End) move between the tabs that are turned on.
  for (const tab of document.querySelectorAll('.subview-tab')) {
    tab.addEventListener('click', () => setFlyout(tab.dataset.subview, { focus: false }));
    tab.addEventListener('keydown', (e) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
      e.preventDefault();
      const tabs = [...tab.parentElement.querySelectorAll('.subview-tab:not(.hidden)')];
      const i = tabs.indexOf(tab);
      const j =
        e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length;
      setFlyout(tabs[j].dataset.subview, { focus: false });
      tabs[j].focus();
    });
  }
  for (const toggle of flyoutToggles) {
    toggle.addEventListener('click', () =>
      setFlyout(openFlyoutName && flyouts[openFlyoutName].toggle === toggle ? null : viewForToggle(toggle))
    );
  }
  els.historyItem.addEventListener('click', () => setFlyout('history'));
  els.peopleItem.addEventListener('click', () => setFlyout(viewForToggle(els.peopleItem)));
  els.uploadItem.addEventListener('click', () => setFlyout('upload'));
  els.shareItem.addEventListener('click', () => setFlyout('share'));
  els.exportItem.addEventListener('click', () => setFlyout('export'));
  for (const panel of flyoutPanels) {
    const toggle = Object.values(flyouts).find((f) => f.panel === panel).toggle;
    panel.querySelector('[data-close-flyout]')?.addEventListener('click', () => {
      setFlyout(null);
      focusToggle(toggle);
    });
    panel.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('.modal-backdrop:not(.hidden)')) {
        e.preventDefault();
        setFlyout(null);
        focusToggle(toggle);
      }
    });
  }
  // The studio opens with the AI builder beside the preview on wider screens; on phones panels start closed.
  setFlyout(window.matchMedia('(min-width: 721px)').matches ? 'ai' : null, { focus: false });

  /** Upload opens instead when an empty site has no Choose file button of its own (the Carbon starter page), or the AI is off. */
  function openUploadIfNeeded() {
    const empty = ['starter', 'starter-reset'].includes(state.manifest?.source);
    if (openFlyoutName !== 'ai' || els.aiFlyout.contains(document.activeElement)) return;
    if (state.wxDisabled || (empty && !isStarterSite())) setFlyout('upload', { focus: false });
  }

  function violationNode(v) {
    const li = document.createElement('li');
    li.className = 'design-violation';
    const sev = document.createElement('span');
    sev.className = `design-violation-sev design-violation-sev--${v.severity === 'error' ? 'error' : 'warn'}`;
    sev.textContent = v.severity === 'error' ? 'Error' : 'Warning';
    li.append(sev, `${v.path ? `${v.path} ` : ''}line ${v.line}: ${v.message}`);
    if (v.fix) {
      const fix = document.createElement('span');
      fix.className = 'design-violation-fix';
      fix.textContent = `Fix: ${v.fix}`;
      li.appendChild(fix);
    }
    return li;
  }

  /** The check's findings for an upload or a new page, in Upload. `rejected`: refused in enforce mode, so nothing changed. */
  function renderDesignReport(report, { rejected = false } = {}) {
    const findings = report?.violations || [];
    els.designReportBox.classList.toggle('hidden', !findings.length);
    if (!findings.length) return; // the status line says it passed
    const responsive = isResponsiveReport(report);
    els.designReportBox.classList.toggle('design-report--error', report.errors > 0);
    els.designReportTitle.textContent = rejected ? `${checkName(report)} failed: not uploaded` : checkName(report);
    if (rejected) {
      els.designReportSummary.textContent = `Fix the ${report.errors} error(s) in your files, then upload again${report.warnings ? `. The ${report.warnings} warning(s) are optional` : ''}.`;
    } else if (responsive && !report.errors) {
      els.designReportSummary.textContent = `Saved with ${report.warnings} warning(s) that may make the page hard to use on phones or tablets.`;
    } else {
      els.designReportSummary.textContent = `Saved with ${report.errors} error(s) and ${report.warnings} warning(s).`;
    }
    els.designReportList.replaceChildren(...findings.map(violationNode));
    if (rejected) {
      setFlyout('upload', { focus: false });
      els.designReportTitle.focus();
    }
  }

  /** The findings for a suggestion that isn't applied yet, inside its review box. */
  function renderWxDesignReport(report, carbon) {
    els.wxDesignReport.replaceChildren();
    els.wxDesignReport.classList.toggle('hidden', !report);
    if (!report) return;
    const head = document.createElement('p');
    const extras = [];
    if (carbon?.template) extras.push(`started from the ${carbon.template} template`);
    if (carbon?.repaired) extras.push('repaired once after the first check');
    head.textContent = `${designCountsText(report)}${extras.length ? ` (${extras.join(', ')})` : ''}.${
      state.design.enforcement === 'enforce' && report.errors > 0 ? ' It can\'t be applied until the errors are fixed.' : ''
    }`;
    const ul = document.createElement('ul');
    ul.className = 'design-list';
    ul.append(...(report.violations || []).map(violationNode));
    els.wxDesignReport.append(head, ul);
  }

  /** The findings for an applied change, folded into the conversation. A clean check is only in the status line. */
  function appendWxReport(filePath, report) {
    const findings = report.violations || [];
    if (!findings.length) return;
    const details = document.createElement('details');
    details.className = 'design-details';
    const summary = document.createElement('summary');
    summary.textContent = `${filePath} · ${designCountsText(report)}`;
    const ul = document.createElement('ul');
    ul.className = 'design-list';
    ul.append(...findings.map(violationNode));
    details.append(summary, ul);
    appendWxMessage('', 'assistant').appendChild(details);
  }

  els.designReportCloseBtn.addEventListener('click', () => {
    els.designReportBox.classList.add('hidden');
    els.dropzone.focus();
  });

  function renderTemplateChoices() {
    els.carbonTemplateList.replaceChildren();
    (state.carbonTemplates || []).forEach((t, i) => {
      const label = document.createElement('label');
      label.className = 'share-radio';
      label.htmlFor = `carbonTpl-${t.name}`;
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = 'carbonTemplate';
      input.id = `carbonTpl-${t.name}`;
      input.value = t.name;
      input.checked = i === 0;
      input.addEventListener('change', () => {
        els.carbonTemplateFile.value = TEMPLATE_FILE_NAMES[t.name] || `${t.name}.html`;
      });
      const text = document.createElement('span');
      const strong = document.createElement('strong');
      strong.textContent = t.title;
      const hint = document.createElement('span');
      hint.className = 'share-radio-hint';
      hint.textContent = t.description;
      text.append(strong, hint);
      label.append(input, text);
      els.carbonTemplateList.appendChild(label);
    });
    const first = state.carbonTemplates?.[0];
    els.carbonTemplateFile.value = first ? TEMPLATE_FILE_NAMES[first.name] || `${first.name}.html` : '';
  }

  els.carbonTemplateBtn.addEventListener('click', async () => {
    try {
      if (!state.carbonTemplates) await loadCarbonTemplates();
      renderTemplateChoices();
      els.carbonTemplateMsg.textContent = '';
      openModal(els.carbonTemplateModal, null, els.carbonTemplateBtn);
    } catch (err) {
      setStatus(err.message, true);
    }
  });

  els.carbonTemplateForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const chosen = els.carbonTemplateForm.querySelector('input[name="carbonTemplate"]:checked');
    const fileName = els.carbonTemplateFile.value.trim().replace(/^\/+/, '');
    if (!chosen) {
      els.carbonTemplateMsg.textContent = 'Choose a template first.';
      return;
    }
    if (!/^[A-Za-z0-9._\/-]+\.html?$/.test(fileName) || fileName.includes('..')) {
      els.carbonTemplateMsg.textContent = 'Enter a file name ending in .html, for example dashboard.html.';
      els.carbonTemplateFile.focus();
      return;
    }
    els.carbonTemplateCreateBtn.disabled = true;
    els.carbonTemplateMsg.textContent = 'Creating…';
    try {
      const tpl = await apiJson(`/api/carbon/templates/${encodeURIComponent(chosen.value)}`);
      const live = await readLive(fileName);
      if (live.text !== null && !window.confirm(`${fileName} already exists. Replace it with the template? The current version stays in History.`)) {
        els.carbonTemplateMsg.textContent = '';
        return;
      }
      const out = await editor.write(fileName, tpl.html, live, { summary: `New page from Carbon template ${chosen.value}` });
      if (out.status !== 'saved') {
        if (out.status === 'changed') throw new Error(`${fileName} was just changed on your site, so nothing was replaced. Choose Create again to see what's there.`);
        if (out.status === 'refused') throw new Error(`${fileName} failed the Carbon check, so it wasn't saved.`);
        throw new Error(saveProblem(fileName, out));
      }
      const saved = await afterSave(fileName, tpl.html, out.result, (report) => renderDesignReport(report));
      const meta = tpl.data ? tpl : (state.carbonTemplates || []).find((t) => t.name === chosen.value);
      const dataNote = await ensureTemplateCollection(meta?.data);
      if (dataNote) setStatus(`${saved}. ${dataNote}`);
      closeModal(els.carbonTemplateModal);
    } catch (err) {
      els.carbonTemplateMsg.textContent = err.message;
    } finally {
      els.carbonTemplateCreateBtn.disabled = false;
    }
  });


  // ---------------------------------------------------------------------------
  // Vibes Data templates: make sure the collection a template saves to exists
  // ---------------------------------------------------------------------------

  /** Returns a status note ('' when the template uses no data). Notes starting with ⚠ are warnings. */
  async function ensureTemplateCollection(dataSpec) {
    if (!dataSpec || typeof dataSpec.collection !== 'string') return '';
    const name = dataSpec.collection;
    if (!state.posture?.data?.enabled) {
      return `⚠ This page saves to Vibes Data, which is off for this studio, so it can't save anything yet. Turn on enable_vibes_data in IBM Cloud Projects, then validate and deploy.`;
    }
    try {
      const info = await apiJson('/api/data');
      if ((info.collections || []).some((c) => c.name === name)) return `It uses your existing "${name}" collection.`;
      await apiJson(`/api/data/rules/${encodeURIComponent(name)}`, {
        method: 'PUT',
        body: JSON.stringify({ access: dataSpec.access || 'private' })
      });
      if (state.data) refreshDataPanel().catch(() => {});
      return `Created the "${name}" collection (${dataSpec.access || 'private'}) so the page can save. Change who can use it in Data.`;
    } catch (err) {
      return `⚠ Couldn't create the "${name}" collection: ${err.message} Create it in Data before using the page.`;
    }
  }

  function formatWhen(iso, withTime = true) {
    const d = iso ? new Date(iso) : null;
    if (!d || Number.isNaN(d.getTime())) return '';
    return withTime ? d.toLocaleString() : d.toLocaleDateString();
  }

  function setPanelMsg(el, msg, isError = false) {
    el.textContent = msg ? `${isError ? '⚠ ' : ''}${msg}` : '';
    el.classList.toggle('share-msg--error', Boolean(isError));
  }

  function makeButton(text, className, ariaLabel) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.textContent = text;
    if (ariaLabel) btn.setAttribute('aria-label', ariaLabel);
    return btn;
  }

  // ---------------------------------------------------------------------------
  // People (invited colleagues)
  // ---------------------------------------------------------------------------

  /** The one-time invite link lives only in this field, until the panel closes or another link replaces it. */
  function showInviteLink(email, url) {
    els.peopleLinkTitle.textContent = email ? `Invite link for ${email}: works once, for 7 days` : 'Invite link';
    els.peopleLinkUrl.value = url;
    els.peopleLinkBox.classList.toggle('hidden', !url);
  }
  els.copyPeopleLinkBtn.addEventListener('click', () => {
    if (els.peopleLinkUrl.value) copyText(els.peopleLinkUrl.value, 'Copied invite link', els.peopleLinkUrl);
  });

  function renderPeople(data) {
    const byPasskey = data?.signinMethod === 'passkey';
    const users = Array.isArray(data?.users) ? data.users : [];
    const max = Number(data?.maxUsers) || 0;
    els.peopleListTitle.textContent = max ? `Invited people (${users.length} of ${max})` : `Invited people (${users.length})`;
    const seconds = Number(data?.cacheSeconds) || Number(state.posture?.colleagues?.removalTakesEffectSeconds) || 0;
    els.peopleRemovalNote.textContent = seconds
      ? `Removing someone stops their sign-in within ${seconds} seconds.`
      : 'Removing someone stops their sign-in within a few minutes.';
    if (byPasskey) els.peopleAppIdNote.textContent = 'You send each person their invite link yourself: the studio sends no email. Whoever opens the link first becomes that person, so send it to them directly. If someone loses a device, remove them and invite them again: a new link alone keeps their old passkeys.';
    else els.peopleAppIdNote.textContent = data?.appIdManaged === false
      ? "This studio doesn't manage your App ID instance, so it can't send invite emails. After you invite someone here, add them as a Cloud Directory user in App ID yourself."
      : "IBM Cloud App ID emails each new person a link to set their password. It comes from IBM's sender, not from you, so ask them to check their spam folder if it doesn't arrive.";

    els.peopleList.replaceChildren();
    if (users.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'token-meta';
      empty.textContent = 'Nobody invited yet.';
      els.peopleList.appendChild(empty);
      return;
    }
    for (const user of users) {
      const li = document.createElement('li');
      li.className = 'token-row people-row';
      const info = document.createElement('div');
      info.className = 'share-row-info';
      const title = document.createElement('div');
      title.className = 'share-row-title';
      const badge = document.createElement('span');
      const active = user.status === 'active';
      badge.className = `tag ${active ? 'tag--green' : 'tag--gray'}`;
      badge.textContent = active ? 'Active' : 'Invited';
      const email = document.createElement('span');
      email.className = 'wrap-anywhere';
      email.textContent = user.email;
      title.append(badge, email);
      const meta = document.createElement('div');
      meta.className = 'token-meta';
      const parts = [];
      if (user.lastSignInAt) parts.push(`last sign-in ${formatWhen(user.lastSignInAt)}`);
      else parts.push('has not signed in yet');
      if (user.invitedAt) parts.push(`invited ${formatWhen(user.invitedAt, false)}`);
      if (user.lastInviteSentAt) parts.push(`email sent ${formatWhen(user.lastInviteSentAt)}`);
      if (user.appIdAccount === 'existing') parts.push('already had an App ID account');
      if (user.appIdAccount === 'none' && data?.appIdManaged) parts.push('no App ID account yet');
      if (byPasskey) {
        parts.push(user.passkeys ? `${user.passkeys} passkey${user.passkeys === 1 ? '' : 's'}` : 'no passkey yet');
        if (user.inviteExpiresAt) parts.push(`open invite link until ${formatWhen(user.inviteExpiresAt, false)}`);
        else if (!user.passkeys) parts.push('needs a new link');
      }
      meta.textContent = parts.join(' · ');
      info.append(title, meta);

      const actions = document.createElement('div');
      actions.className = 'agent-btn-row';
      if (data?.appIdManaged && !active) {
        const resend = makeButton('Resend invite', 'bx-btn bx-btn--secondary bx-btn--sm', `Resend invite to ${user.email}`);
        resend.addEventListener('click', async () => {
          resend.disabled = true;
          try {
            const r = await apiJson('/api/users/resend', { method: 'POST', body: JSON.stringify({ email: user.email }) });
            setPanelMsg(els.peopleMsg, r.message || `Sent a new invite to ${user.email}.`);
            await refreshPeople();
          } catch (err) {
            setPanelMsg(els.peopleMsg, err.message, true);
            resend.disabled = false;
          }
        });
        actions.appendChild(resend);
      }
      if (byPasskey) {
        const link = makeButton('New link', 'bx-btn bx-btn--secondary bx-btn--sm', `New link for ${user.email}`);
        link.addEventListener('click', async () => {
          link.disabled = true;
          try {
            const r = await apiJson('/api/users/resend', { method: 'POST', body: JSON.stringify({ email: user.email }) });
            await refreshPeople();
            showInviteLink(user.email, r.inviteUrl);
            setPanelMsg(els.peopleMsg, r.message);
            els.copyPeopleLinkBtn.focus();
          } catch (err) {
            setPanelMsg(els.peopleMsg, err.message, true);
            link.disabled = false;
          }
        });
        actions.appendChild(link);
      }
      const remove = makeButton('Remove', 'bx-btn bx-btn--ghost bx-btn--sm', `Remove ${user.email}`);
      remove.addEventListener('click', async () => {
        const ok = window.confirm(
          `Remove ${user.email}?\n\nThey won't be able to sign in to your site any more (within ${seconds || 'a few'} seconds). Anything they saved in your tools stays.`
        );
        if (!ok) return;
        try {
          const r = await apiJson(`/api/users?email=${encodeURIComponent(user.email)}`, { method: 'DELETE' });
          showInviteLink('', '');
          await refreshPeople();
          setPanelMsg(els.peopleMsg, r.message || `Removed ${user.email}.`);
          els.peopleListTitle.focus();
        } catch (err) {
          setPanelMsg(els.peopleMsg, err.message, true);
        }
      });
      actions.appendChild(remove);
      li.append(info, actions);
      els.peopleList.appendChild(li);
    }
  }

  async function refreshPeople() {
    const data = await apiJson('/api/users');
    state.people = data;
    const teamUrl = state.posture?.security?.teamSiteUrl || '';
    els.peopleTeamBox.classList.toggle('hidden', !teamUrl);
    els.peopleTeamUrl.value = teamUrl;
    renderPeople(data);
  }

  els.peopleInviteForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = els.peopleEmailInput.value.trim();
    if (!email || !els.peopleEmailInput.checkValidity()) {
      setPanelMsg(els.peopleMsg, 'Enter a valid email address.', true);
      els.peopleEmailInput.focus();
      return;
    }
    els.peopleInviteBtn.disabled = true;
    els.peopleInviteBtn.textContent = 'Inviting…';
    setPanelMsg(els.peopleMsg, '');
    try {
      const r = await apiJson('/api/users', { method: 'POST', body: JSON.stringify({ email }) });
      els.peopleEmailInput.value = '';
      await refreshPeople();
      setPanelMsg(els.peopleMsg, r.message || `Invited ${email}.`, r.emailSent === false && Boolean(state.people?.appIdManaged));
      if (r.inviteUrl) {
        showInviteLink(email, r.inviteUrl);
        els.copyPeopleLinkBtn.focus();
      }
    } catch (err) {
      setPanelMsg(els.peopleMsg, err.message, true);
    } finally {
      els.peopleInviteBtn.disabled = false;
      els.peopleInviteBtn.textContent = state.passkeys ? 'Create invite link' : 'Send invite';
    }
  });

  els.copyPeopleTeamUrlBtn.addEventListener('click', () => {
    if (els.peopleTeamUrl.value) copyText(els.peopleTeamUrl.value, 'Copied team address', els.peopleTeamUrl);
  });

  // ---------------------------------------------------------------------------
  // Data (Vibes Data collections)
  // ---------------------------------------------------------------------------

  const COLLECTION_NAME_RE = /^[a-z][a-z0-9-]{0,39}$/;
  const DOCS_PAGE_SIZE = 20;

  function accessModes() {
    return Array.isArray(state.data?.accessModes) ? state.data.accessModes : [];
  }

  function accessDescription(name) {
    return accessModes().find((m) => m.name === name)?.description || '';
  }

  function fillAccessSelect(select, selected) {
    select.replaceChildren();
    for (const m of accessModes()) {
      const opt = document.createElement('option');
      opt.value = m.name;
      opt.textContent = m.name;
      opt.title = m.description;
      if (m.name === selected) opt.selected = true;
      select.appendChild(opt);
    }
  }

  function confirmPublicRead(name) {
    return window.confirm(
      `Make "${name}" public-read?\n\nAnyone who can open your tools, including people with a share link, will be able to read every item in it.`
    );
  }

  function collectionRow(col) {
    const li = document.createElement('li');
    li.className = 'token-row data-collection-row';
    const safeId = `dataRule-${col.name}`;

    const info = document.createElement('div');
    info.className = 'share-row-info';
    const title = document.createElement('div');
    title.className = 'share-row-title mono';
    title.textContent = col.name;
    const meta = document.createElement('div');
    meta.className = 'token-meta';
    meta.textContent = col.updatedAt ? `Rule changed ${formatWhen(col.updatedAt)}` : '';
    info.append(title, meta);

    const ruleBox = document.createElement('div');
    ruleBox.className = 'data-rule';
    const label = document.createElement('label');
    label.className = 'field-label';
    label.htmlFor = safeId;
    label.textContent = `Who can use ${col.name}`;
    const select = document.createElement('select');
    select.id = safeId;
    select.className = 'bx-select';
    fillAccessSelect(select, col.access);
    const hint = document.createElement('span');
    hint.id = `${safeId}-hint`;
    hint.className = 'share-radio-hint';
    select.setAttribute('aria-describedby', hint.id);
    const checkLabel = document.createElement('label');
    checkLabel.className = 'data-check';
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.id = `${safeId}-edit`;
    check.checked = col.editOthers === true;
    checkLabel.htmlFor = check.id;
    const checkText = document.createElement('span');
    checkText.textContent = "Colleagues can edit each other's items";
    checkLabel.append(check, checkText);

    const save = makeButton('Save rule', 'bx-btn bx-btn--primary bx-btn--sm', `Save rule for ${col.name}`);
    const sync = () => {
      hint.textContent = accessDescription(select.value);
      checkLabel.classList.toggle('hidden', select.value !== 'users-write');
      const changed = select.value !== col.access || (select.value === 'users-write' && check.checked !== (col.editOthers === true));
      save.disabled = !changed;
    };
    select.addEventListener('change', sync);
    check.addEventListener('change', sync);
    sync();
    save.addEventListener('click', async () => {
      const access = select.value;
      if (access === 'public-read' && col.access !== 'public-read' && !confirmPublicRead(col.name)) return;
      save.disabled = true;
      try {
        await apiJson(`/api/data/rules/${encodeURIComponent(col.name)}`, {
          method: 'PUT',
          body: JSON.stringify(access === 'users-write' ? { access, editOthers: check.checked } : { access })
        });
        await refreshDataPanel();
        setPanelMsg(els.dataMsg, `Saved the rule for "${col.name}": ${access}.`);
        document.getElementById(safeId)?.focus();
      } catch (err) {
        setPanelMsg(els.dataMsg, err.message, true);
        sync();
      }
    });
    ruleBox.append(label, select, hint, checkLabel);

    const actions = document.createElement('div');
    actions.className = 'agent-btn-row';
    const browse = makeButton('Browse items', 'bx-btn bx-btn--secondary bx-btn--sm', `Browse items in ${col.name}`);
    browse.addEventListener('click', () => openDocs(col.name));
    const del = makeButton('Delete', 'bx-btn bx-btn--ghost bx-btn--sm data-danger', `Delete collection ${col.name}`);
    del.addEventListener('click', async () => {
      const ok = window.confirm(
        `Delete the "${col.name}" collection?\n\nThis deletes its rule and ALL of its items for everyone. It can't be undone. Use Export data first if you might need them.`
      );
      if (!ok) return;
      try {
        await apiJson(`/api/data/collections/${encodeURIComponent(col.name)}`, { method: 'DELETE' });
        if (state.docs?.collection === col.name) closeDocs();
        await refreshDataPanel();
        setPanelMsg(els.dataMsg, `Deleted the "${col.name}" collection and its items.`);
        els.dataCollectionsTitle.focus();
      } catch (err) {
        setPanelMsg(els.dataMsg, err.message, true);
      }
    });
    actions.append(save, browse, del);

    li.append(info, ruleBox, actions);
    return li;
  }

  function renderCollections() {
    const cols = Array.isArray(state.data?.collections) ? state.data.collections : [];
    const max = Number(state.data?.maxCollections) || 0;
    els.dataCollectionsTitle.textContent = max ? `Collections (${cols.length} of ${max})` : `Collections (${cols.length})`;
    els.dataCollectionList.replaceChildren();
    if (cols.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'token-meta';
      empty.textContent = 'No collections yet. Pages can only save to a collection you have created here.';
      els.dataCollectionList.appendChild(empty);
      return;
    }
    for (const col of cols) els.dataCollectionList.appendChild(collectionRow(col));
  }

  function syncNewAccess() {
    els.dataNewAccessHint.textContent = accessDescription(els.dataNewAccess.value);
    els.dataNewEditOthersRow.classList.toggle('hidden', els.dataNewAccess.value !== 'users-write');
  }

  async function refreshDataPanel() {
    const data = await apiJson('/api/data');
    state.data = data;
    els.dataEndpoint.textContent = data.endpoint || state.posture?.data?.endpoint || '/_data/';
    const current = els.dataNewAccess.value || 'private';
    fillAccessSelect(els.dataNewAccess, accessModes().some((m) => m.name === current) ? current : accessModes()[0]?.name);
    syncNewAccess();
    renderCollections();
  }

  function closeDocs() {
    state.docs = null;
    els.dataDocsSection.classList.add('hidden');
    els.dataDocList.replaceChildren();
    els.dataLoadMoreBtn.classList.add('hidden');
  }

  function docRow(collection, doc) {
    const li = document.createElement('li');
    li.className = 'token-row data-doc-row';
    const info = document.createElement('div');
    info.className = 'share-row-info data-doc-info';
    const title = document.createElement('div');
    title.className = 'share-row-title mono wrap-anywhere';
    title.textContent = doc._id || '(no id)';
    const meta = document.createElement('div');
    meta.className = 'token-meta wrap-anywhere';
    const parts = [];
    if (doc._owner) parts.push(`by ${doc._owner}`);
    if (doc._updated) parts.push(`updated ${formatWhen(doc._updated)}`);
    else if (doc._created) parts.push(`added ${formatWhen(doc._created)}`);
    meta.textContent = parts.join(' · ');
    const pre = document.createElement('pre');
    pre.className = 'data-doc-json mono';
    pre.tabIndex = 0;
    pre.setAttribute('aria-label', `Item ${doc._id || ''} contents`);
    const fields = Object.fromEntries(Object.entries(doc).filter(([k]) => !k.startsWith('_')));
    pre.textContent = JSON.stringify(fields, null, 2);
    info.append(title, meta, pre);

    const del = makeButton('Delete item', 'bx-btn bx-btn--ghost bx-btn--sm data-danger', `Delete item ${doc._id}`);
    del.addEventListener('click', async () => {
      if (!window.confirm(`Delete item ${doc._id} from "${collection}"?\n\nThis can't be undone.`)) return;
      try {
        await apiJson(`/api/data/collections/${encodeURIComponent(collection)}/docs/${encodeURIComponent(doc._id)}`, { method: 'DELETE' });
        const next = li.nextElementSibling || li.previousElementSibling;
        li.remove();
        setPanelMsg(els.dataMsg, `Deleted item ${doc._id}.`);
        (next?.querySelector('button') || els.dataDocsTitle).focus();
        if (!els.dataDocList.children.length) showNoDocs();
      } catch (err) {
        setPanelMsg(els.dataMsg, err.message, true);
      }
    });
    li.append(info, del);
    return li;
  }

  function showNoDocs() {
    const empty = document.createElement('li');
    empty.className = 'token-meta';
    empty.textContent = 'No items in this collection yet.';
    els.dataDocList.appendChild(empty);
  }

  async function loadDocs() {
    const docs = state.docs;
    if (!docs) return;
    const params = new URLSearchParams({ limit: String(DOCS_PAGE_SIZE) });
    if (docs.bookmark) params.set('bookmark', docs.bookmark);
    els.dataLoadMoreBtn.disabled = true;
    try {
      const res = await apiJson(`/api/data/collections/${encodeURIComponent(docs.collection)}/docs?${params}`);
      if (state.docs !== docs) return; // switched collections meanwhile
      const items = Array.isArray(res.items) ? res.items : [];
      if (!docs.bookmark && items.length === 0) showNoDocs();
      for (const doc of items) els.dataDocList.appendChild(docRow(docs.collection, doc));
      docs.count += items.length;
      docs.bookmark = items.length > 0 && res.bookmark ? res.bookmark : null;
      els.dataLoadMoreBtn.classList.toggle('hidden', !docs.bookmark);
      els.dataDocsTitle.textContent = `Items in ${docs.collection} (${docs.count}${docs.bookmark ? '+' : ''})`;
    } finally {
      els.dataLoadMoreBtn.disabled = false;
    }
  }

  function openDocs(collection) {
    state.docs = { collection, bookmark: null, count: 0 };
    els.dataDocList.replaceChildren();
    els.dataDocsTitle.textContent = `Items in ${collection}`;
    els.dataDocsSection.classList.remove('hidden');
    loadDocs()
      .then(() => {
        els.dataDocsTitle.focus();
        els.dataDocsSection.scrollIntoView({ block: 'nearest' });
      })
      .catch((err) => setPanelMsg(els.dataMsg, err.message, true));
  }

  els.dataLoadMoreBtn.addEventListener('click', () => {
    loadDocs().catch((err) => setPanelMsg(els.dataMsg, err.message, true));
  });
  els.dataDocsCloseBtn.addEventListener('click', () => {
    closeDocs();
    els.dataCollectionsTitle.focus();
  });

  els.dataNewAccess.addEventListener('change', syncNewAccess);

  els.dataCreateForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = els.dataNewName.value.trim();
    if (!COLLECTION_NAME_RE.test(name)) {
      setPanelMsg(els.dataMsg, 'Collection names use 1-40 lowercase letters, digits and hyphens, starting with a letter (for example "requests").', true);
      els.dataNewName.focus();
      return;
    }
    if ((state.data?.collections || []).some((c) => c.name === name)) {
      setPanelMsg(els.dataMsg, `"${name}" already exists. Change its rule in the list below.`, true);
      return;
    }
    const access = els.dataNewAccess.value;
    if (access === 'public-read' && !confirmPublicRead(name)) return;
    els.dataCreateBtn.disabled = true;
    try {
      await apiJson(`/api/data/rules/${encodeURIComponent(name)}`, {
        method: 'PUT',
        body: JSON.stringify(access === 'users-write' ? { access, editOthers: els.dataNewEditOthers.checked } : { access })
      });
      els.dataNewName.value = '';
      els.dataNewEditOthers.checked = false;
      await refreshDataPanel();
      setPanelMsg(els.dataMsg, `Created the "${name}" collection (${access}).`);
    } catch (err) {
      setPanelMsg(els.dataMsg, err.message, true);
    } finally {
      els.dataCreateBtn.disabled = false;
    }
  });

  els.dataExportBtn.addEventListener('click', () => navigateDownload('/api/data/export'));
  els.dataImportBtn.addEventListener('click', () => els.dataImportInput.click());
  els.dataImportInput.addEventListener('change', async () => {
    const file = els.dataImportInput.files?.[0];
    els.dataImportInput.value = '';
    if (!file) return;
    const ok = window.confirm(
      `Restore data from ${file.name}?\n\nCollection rules are set from the backup. Items in it are added back, and items with the same id are overwritten. Items added since the backup are kept.`
    );
    if (!ok) return;
    els.dataImportBtn.disabled = true;
    setPanelMsg(els.dataMsg, `Restoring from ${file.name}…`);
    try {
      const r = await apiJson('/api/data/import', {
        method: 'POST',
        body: JSON.stringify({ fileName: file.name, dataBase64: await toBase64(file) })
      });
      closeDocs();
      await refreshDataPanel();
      setPanelMsg(
        els.dataMsg,
        `Restored ${r.documents ?? 0} item(s) in ${r.collections ?? 0} collection(s)${r.failed ? `; ${r.failed} item(s) could not be written, try restoring again` : ''}.`,
        Boolean(r.failed)
      );
    } catch (err) {
      setPanelMsg(els.dataMsg, err.message, true);
    } finally {
      els.dataImportBtn.disabled = false;
    }
  });

  // ---------------------------------------------------------------------------
  // Boot
  // ---------------------------------------------------------------------------

  // The preview waits for the posture: whether Vibes Data is on decides the iframe's sandbox flags.
  const posturePromise = refreshPosture();
  els.aiProjectDeleteBtn.addEventListener('click', deleteAiProject);
  els.aiProjectAddBtn.addEventListener('click', joinAiProject);
  posturePromise.then(refreshAiProject, refreshAiProject).catch(() => {}); // only a note: the studio works without it
  const previewPromise = posturePromise
    .catch(() => {})
    .then(() => refreshPreviewUrl())
    .then(setPreviewFrame);
  if (suggestions.list().length) {
    renderSuggestions();
    appendWxMessage('Your suggestion from before is still here, not applied yet.', 'assistant');
  }
  Promise.all([refreshWorkspace(), posturePromise, previewPromise])
    .then(openUploadIfNeeded)
    .catch((err) => setStatus(err.message, true));
  checkOwnerClaim();
  document.addEventListener('visibilitychange', () => {
    // Timers can be throttled in background tabs; renew the preview link when the user returns.
    if (document.visibilityState === 'visible' && state.previewExpiresAt - Date.now() < PREVIEW_REFRESH_MARGIN_MS) {
      refreshPreviewUrl(true)
        .then(setPreviewFrame)
        .catch(() => {});
    }
  });
})();
