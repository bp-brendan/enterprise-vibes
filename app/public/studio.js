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
    activePath: 'index.html',
    dirty: false,
    pendingVibe: null,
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
    fileList: $('fileList'),
    versionList: $('versionList'),
    versionModal: $('versionModal'),
    versionModalTitle: $('versionModalTitle'),
    versionModalMeta: $('versionModalMeta'),
    versionChangeList: $('versionChangeList'),
    versionDiff: $('versionDiff'),
    versionDiffStats: $('versionDiffStats'),
    versionRestoreFileBtn: $('versionRestoreFileBtn'),
    versionRestoreAllBtn: $('versionRestoreAllBtn'),
    tabFiles: $('tabFiles'),
    tabVersions: $('tabVersions'),
    filesPane: $('filesPane'),
    versionsPane: $('versionsPane'),
    newFileName: $('newFileName'),
    addFileBtn: $('addFileBtn'),
    activeFileLabel: $('activeFileLabel'),
    activeFileSelect: $('activeFileSelect'),
    uploadProgress: $('uploadProgress'),
    uploadProgressTitle: $('uploadProgressTitle'),
    uploadProgressList: $('uploadProgressList'),
    dirtyBadge: $('dirtyBadge'),
    statusMsg: $('statusMsg'),
    codeEditor: $('codeEditor'),
    centerSplit: $('centerSplit'),
    uploadToggle: $('uploadToggle'),
    uploadPanel: $('uploadPanel'),
    codeToggle: $('codeToggle'),
    shareToggle: $('shareToggle'),
    sharePanel: $('sharePanel'),
    codeFlyout: $('codeFlyout'),
    aiFlyout: $('aiFlyout'),
    peopleFlyout: $('peopleFlyout'),
    exportZipDataNote: $('exportZipDataNote'),
    aiToggle: $('aiToggle'),
    historyPanel: $('historyPanel'),
    codePanel: $('codePanel'),
    aiPanel: $('aiPanel'),
    viewportTablet: $('viewportTablet'),
    moreMenuBtn: $('moreMenuBtn'),
    moreMenu: $('moreMenu'),
    saveBtn: $('saveBtn'),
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
    tokenMeterText: $('tokenMeterText'),
    tokenMeterFill: $('tokenMeterFill'),
    wxDisabledNotice: $('wxDisabledNotice'),
    wxMessages: $('wxMessages'),
    wxPendingBox: $('wxPendingBox'),
    wxPendingFile: $('wxPendingFile'),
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
    viewportTablet: $('viewportTablet'),
    moreMenuBtn: $('moreMenuBtn'),
    shareModeTag: $('shareModeTag'),
    shareTeamBox: $('shareTeamBox'),
    shareTeamUrl: $('shareTeamUrl'),
    copyShareTeamUrlBtn: $('copyShareTeamUrlBtn'),
    peopleBtn: $('peopleToggle'),
    peopleToggleLabel: $('peopleToggleLabel'),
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
    state.dirty = false; // don't block the redirect with the unsaved-changes prompt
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

  async function apiJson(url, options = {}) {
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
      } catch {
        throw new Error("Couldn't reach the studio. Check your connection and try again.");
      }
      data = await res.json().catch(() => ({}));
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
  // Dirty state guards
  // ---------------------------------------------------------------------------

  function setDirty(dirty) {
    state.dirty = dirty;
    els.dirtyBadge.classList.toggle('hidden', !dirty);
  }

  function dirtyWarning() {
    return state.dirty ? `\n\nYou also have unsaved changes in ${state.activePath} that will be lost.` : '';
  }

  function confirmDiscard() {
    if (!state.dirty) return true;
    return window.confirm(`You have unsaved changes in ${state.activePath}. Discard them?`);
  }

  window.addEventListener('beforeunload', (e) => {
    if (!state.dirty) return;
    e.preventDefault();
    e.returnValue = '';
  });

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
        if (!w) setStatus('Preview link refreshed. Press "Open" again to open it.');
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

  async function deleteFile(filePath) {
    const ok = window.confirm(
      `Delete ${filePath} from your live site?\n\nThis takes effect right away. You can bring it back by restoring an earlier snapshot from Versions.` +
        (state.activePath === filePath ? dirtyWarning() : '')
    );
    if (!ok) return;
    try {
      await apiJson(`/api/site/file?path=${encodeURIComponent(filePath)}`, { method: 'DELETE' });
      if (state.activePath === filePath) {
        state.activePath = 'index.html';
        setDirty(false);
      }
      await refreshWorkspace();
      reloadPreview();
      setStatus(`Deleted ${filePath}`);
    } catch (err) {
      setStatus(err.message, true);
    }
  }

  function renderFileMenu(files) {
    if (!els.activeFileSelect) return; // no file menu: edits happen in the preview, the AI and the Code panel
    els.activeFileSelect.replaceChildren();
    for (const file of files) {
      const opt = document.createElement('option');
      opt.value = file.path;
      opt.textContent = file.editable ? file.path : `${file.path} (binary)`;
      els.activeFileSelect.appendChild(opt);
    }
    els.activeFileSelect.value = state.activePath;
  }

  function renderFiles() {
    els.fileList.replaceChildren();
    const files = state.manifest?.files || [];
    renderFileMenu(files);
    for (const file of files) {
      const li = document.createElement('li');
      li.className = `file-item ${file.path === state.activePath ? 'active' : ''}`;

      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'file-open';
      if (file.path === state.activePath) openBtn.setAttribute('aria-current', 'true');

      const nameDiv = document.createElement('span');
      nameDiv.className = 'file-name';
      nameDiv.textContent = file.path;

      const metaDiv = document.createElement('span');
      metaDiv.className = 'file-meta';
      metaDiv.textContent = `${file.size} B${file.editable ? '' : ' · binary'}${file.path === state.activePath ? ' · open' : ''}`;

      openBtn.append(nameDiv, metaDiv);
      openBtn.addEventListener('click', () => selectFile(file.path));
      li.appendChild(openBtn);

      if (file.path !== 'index.html') {
        const del = document.createElement('button');
        del.className = 'file-del';
        del.type = 'button';
        del.title = `Delete ${file.path}`;
        del.setAttribute('aria-label', `Delete ${file.path}`);
        del.textContent = '✕';
        del.addEventListener('click', () => deleteFile(file.path));
        li.appendChild(del);
      }

      els.fileList.appendChild(li);
    }
  }

  function showFile(filePath) {
    state.activePath = filePath;
    els.activeFileLabel.textContent = filePath;
    const fileMeta = state.manifest?.files.find((f) => f.path === filePath);
    if (fileMeta && fileMeta.editable) {
      els.codeEditor.disabled = false;
      els.codeEditor.value = state.contents[filePath] ?? '';
    } else {
      els.codeEditor.disabled = true;
      els.codeEditor.value = `/* Binary asset (${filePath}) — can't be edited here; it appears in the preview. */`;
    }
    setDirty(false);
    renderFiles();
  }

  els.activeFileSelect?.addEventListener('change', () => {
    const wanted = els.activeFileSelect.value;
    if (!selectFile(wanted)) els.activeFileSelect.value = state.activePath;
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

  // User-initiated file switch: guard unsaved edits.
  function selectFile(filePath) {
    if (filePath === state.activePath) return true;
    if (!confirmDiscard()) return false;
    showFile(filePath);
    return true;
  }

  async function refreshWorkspace() {
    const data = await apiJson('/api/site');
    state.manifest = data.manifest;
    state.contents = data.contents || {};
    if (!state.manifest.files.some((f) => f.path === state.activePath)) {
      state.activePath = 'index.html';
    }
    showFile(state.activePath);
    await refreshVersions();
  }

  async function restoreVersion(ver) {
    const when = ver.updatedAt ? new Date(ver.updatedAt).toLocaleString() : ver.versionId;
    const ok = window.confirm(
      `Restore the snapshot from ${when}?\n\nThis replaces your whole live site with that version. Your current site is kept as a snapshot, so you can switch back.` +
        dirtyWarning()
    );
    if (!ok) return false;
    try {
      await apiJson(`/api/site/versions/${encodeURIComponent(ver.versionId)}/restore`, { method: 'POST', body: '{}' });
      setDirty(false);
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
      `Restore ${filePath} as it was on ${when}?\n\nOnly this file changes; the rest of your site stays as it is. The current site is kept in Versions.` +
        (state.dirty && state.activePath === filePath ? dirtyWarning() : '')
    );
    if (!ok) return false;
    try {
      await apiJson(`/api/site/versions/${encodeURIComponent(ver.versionId)}/restore`, {
        method: 'POST',
        body: JSON.stringify({ path: filePath })
      });
      if (state.activePath === filePath) setDirty(false);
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

  function updateTokenMeter(watsonxInfo) {
    const limit = watsonxInfo?.monthlyTokenLimit || 300000;
    const used = watsonxInfo?.usage?.totalTokens || 0;
    const pct = Math.min(100, Math.round((used / limit) * 100));
    els.tokenMeterText.textContent = `${used.toLocaleString()} / ${limit.toLocaleString()}`;
    els.tokenMeterFill.style.width = `${pct}%`;
    showTokenLimit(used >= limit);
  }

  // Out of free tokens: say so, and point to connecting the owner's own coding agent instead.
  function showTokenLimit(show) {
    state.wxLimitReached = Boolean(show);
    els.wxLimitNotice.classList.toggle('hidden', !show);
    els.wxSendBtn.disabled = Boolean(show) || state.wxDisabled;
    for (const chip of document.querySelectorAll('.chip-btn')) chip.disabled = Boolean(show) || state.wxDisabled;
  }

  function applyWatsonxAvailability(wx) {
    const disabled = wx && wx.enabled === false;
    state.wxDisabled = Boolean(disabled);
    els.wxDisabledNotice.classList.toggle('hidden', !disabled);
    if (disabled) {
      els.wxDisabledNotice.textContent =
        'ⓘ The AI assistant is turned off for this deployment, so it can\'t suggest changes. You can still edit, save and share your site. To turn it on, set enable_watsonx_ai to true in IBM Cloud Projects, then validate and deploy.';
    }
    for (const el of [els.wxPrompt, els.wxSendBtn, els.wxModelSelect, els.wxAttachBtn, els.wxMicBtn, ...document.querySelectorAll('.chip-btn')]) {
      el.disabled = Boolean(disabled);
    }
    if (state.wxLimitReached) showTokenLimit(true);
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
    // People and Data share one header button and panel; each sub-view shows only when its feature is on.
    els.peopleBtn.classList.toggle('hidden', !inviteEnabled && !dataEnabled);
    els.peopleToggleLabel.textContent = inviteEnabled ? 'People' : 'Data';
    els.peopleBtn.setAttribute('aria-label', els.peopleToggleLabel.textContent);
    els.peopleBtn.querySelector('.util-icon-people').classList.toggle('hidden', !inviteEnabled);
    els.peopleBtn.querySelector('.util-icon-data').classList.toggle('hidden', inviteEnabled);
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
    updateTokenMeter(wx);
    applyWatsonxAvailability(wx);
    applyDesignMode(posture);
    applyInternalTools(posture);

    const shareMode = sec.shareMode || posture.share?.mode || state.share?.mode;
    applyShareBadge(shareMode);
    const visibility =
      shareModeLabel(shareMode) || (sec.publicHostedSite ? 'Public' : 'Private (Owner Only)');

    const cards = [
      ['Management Plane', `${mp.provider} (${mp.environment})`],
      ['IBM Cloud Project', mp.projectId ? `${mp.projectId}` : 'Managed via Projects Console'],
      ['Signed-In Owner', `${posture.user?.email} (${posture.user?.authMethod})`],
      ['App ID Single-User Lock', sec.appIdOidcEnabled ? 'OIDC Active (Signup Disabled)' : 'Local Dev Mode'],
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

  async function saveFile(filePath, content, summary, { via, model } = {}) {
    let result;
    try {
      result = await apiJson('/api/site/file', {
        method: 'PUT',
        body: JSON.stringify({
          path: filePath,
          content,
          summary: summary || `Edited ${filePath}`,
          ...(via ? { via, model } : {})
        })
      });
    } catch (err) {
      if (err.status === 422 && err.data?.designReport) {
        renderDesignReport(err.data.designReport, { rejected: true });
        throw new Error(`Not saved: ${filePath} failed the Carbon check. Fix the errors listed above the editor, then save again.`);
      }
      throw err;
    }
    setDirty(false);
    state.activePath = filePath;
    await refreshWorkspace();
    reloadPreview();
    let message = `Saved and deployed ${filePath}`;
    if (result?.designReport) {
      renderDesignReport(result.designReport);
      message += ` · ${designCountsText(result.designReport)}`;
    } else {
      hideDesignReport();
    }
    setStatus(message);
    return message;
  }

  async function saveActiveFile(summary) {
    if (els.codeEditor.disabled) return;
    await saveFile(state.activePath, els.codeEditor.value, summary);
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
          ' Your current site is kept as a snapshot in Versions, so you can restore it.' +
          dirtyWarning()
      );
      if (!ok) {
        setStatus('Upload cancelled');
        return;
      }
    } else if (!main && state.dirty && files.some((f) => f.name === state.activePath) && !confirmDiscard()) {
      return;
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
        throw new Error(`Not uploaded: a file failed the Carbon check. See the list above the editor.`);
      }
      throw err;
    }

    if (main) {
      state.activePath = 'index.html';
      setDirty(false);
    }
    if (state.dirty) {
      // Keep the user's unsaved editor text while refreshing the file list.
      const keep = els.codeEditor.value;
      await refreshWorkspace();
      els.codeEditor.value = keep;
      setDirty(true);
    } else {
      await refreshWorkspace();
    }
    reloadPreview();
    showUploadProgress('done', `Hosted ${hosted.length} file${hosted.length === 1 ? '' : 's'}`, hosted);
    const dataNote = mainResult?.dataBackupFound && typeof mainResult.dataNote === 'string' ? ` · ${mainResult.dataNote}` : '';
    const skipped = (skippedZips.length ? ` · skipped ${skippedZips.map((f) => f.name).join(', ')} (one .zip at a time)` : '') + dataNote;
    if (mainResult?.designReport) {
      renderDesignReport(mainResult.designReport);
      setStatus(`Hosted ${label} · ${designCountsText(mainResult.designReport)}${skipped}`);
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
      stats.textContent = `This edit is too large to compare line by line (${diff.removed} lines changed into ${diff.added}). ${box === els.wxDiff ? 'Review it in the editor after applying, or restore from Versions if needed.' : ''}`;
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
        s.textContent = `  … diff truncated${box === els.wxDiff ? '; apply to see the full file in the editor' : ''} …\n`;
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
  // Versions, and each applied change offers Undo.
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

  function clearPending() {
    state.pendingVibe = null;
    els.wxPendingBox.classList.add('hidden');
    els.wxDesignReport.classList.add('hidden');
    els.wxDesignReport.replaceChildren();
    els.wxDiff.replaceChildren();
    els.wxDiffStats.textContent = '';
  }

  function setGenerating(busy) {
    els.wxSendBtn.disabled = busy || state.wxDisabled || state.wxLimitReached;
    els.wxSendBtn.setAttribute('aria-label', busy ? 'Generating…' : 'Generate with watsonx.ai');
    els.wxSendBtn.classList.toggle('is-busy', busy);
    els.wxForm.setAttribute('aria-busy', busy ? 'true' : 'false');
    els.wxMessages.setAttribute('aria-busy', busy ? 'true' : 'false');
  }

  els.wxForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (state.wxDisabled) return;
    const prompt = els.wxPrompt.value.trim();
    if (!prompt) return;
    if (els.codeEditor.disabled) {
      appendWxMessage('Open a text file (HTML, CSS, JS…) first: the assistant edits the file that is open in the editor.', 'error');
      return;
    }

    const filePath = state.activePath;
    const baseContent = els.codeEditor.value;
    const template = state.design.system === 'carbon' ? els.wxTemplateSelect.value : '';
    const autoApply = els.wxAutoApply.checked;
    if (template && baseContent.trim() && !window.confirm(`Start from the "${template}" Carbon template?\n\nThe suggestion will replace ${filePath} with the template plus your requested change. ${autoApply ? 'It is applied as soon as it is ready (you can undo it).' : 'Nothing changes until you click Apply & Deploy.'}`)) {
      return;
    }
    appendWxMessage(state.attachments.length ? `${prompt}\n📎 ${state.attachments.map((a) => a.name).join(', ')}` : prompt, 'user');
    els.wxPrompt.value = '';
    setGenerating(true);
    const waiting = appendWxMessage(`Generating a change to ${filePath}…`, 'pending');

    try {
      const result = await apiJson('/api/vibe', {
        method: 'POST',
        body: JSON.stringify({
          prompt,
          filePath,
          fileContent: baseContent,
          modelId: els.wxModelSelect.value,
          ...(state.attachments.length ? { attachments: state.attachments.map(({ name, content }) => ({ name, content })) } : {}),
          ...(template ? { template } : {})
        })
      });
      waiting.remove();
      clearAttachments();
      if (template) els.wxTemplateSelect.value = '';
      state.pendingVibe = { ...result, filePath, baseContent };
      appendWxMessage(result.summary || 'Edit generated.', 'assistant');
      if (state.posture && result.usage) {
        state.posture.watsonx.usage = result.usage;
        updateTokenMeter(state.posture.watsonx);
      }
      if (result.code === baseContent) {
        state.pendingVibe = null;
        appendWxMessage('No change to apply. Try describing the change differently.', 'assistant');
        return;
      }
      if (autoApply && !result.mocked) {
        const pending = state.pendingVibe;
        if (await applyPending(pending, { auto: true })) {
          appendUndo(pending);
          return;
        }
        // Not applied (for example the Carbon check refused it): show it for review instead.
        state.pendingVibe = pending;
      }
      renderWxDesignReport(result.designReport, result.carbon);
      els.wxPendingFile.textContent = `For ${filePath}`;
      els.wxPendingSummary.textContent = result.summary || '';
      renderDiff(baseContent, result.code);
      els.wxPendingBox.classList.remove('hidden');
      els.wxPendingBox.scrollIntoView?.({ block: 'end' });
    } catch (err) {
      waiting.remove();
      appendWxMessage(err.message, 'error');
      if (/allowance .* is used up/i.test(err.message)) showTokenLimit(true);
    } finally {
      setGenerating(false);
    }
  });

  /** Saves a watsonx.ai edit and deploys it. Returns true when it was saved. */
  async function applyPending(pending, { auto = false } = {}) {
    if (!pending) return false;
    const target = pending.filePath;
    const meta = state.manifest?.files.find((f) => f.path === target);
    if (!meta || !meta.editable) {
      appendWxMessage(`Can't apply: ${target} no longer exists in your site. Ask again.`, 'error');
      return false;
    }
    if (state.activePath !== target) {
      if (!selectFile(target)) return false; // user kept their unsaved work elsewhere
      setStatus(`Switched to ${target} to apply the change`);
    }
    const current = els.codeEditor.value;
    if (current !== pending.baseContent) {
      if (auto) {
        appendWxMessage(`${target} changed while watsonx.ai was working, so the change was not applied automatically. Review it below.`, 'assistant');
        return false;
      }
      const ok = window.confirm(
        `${target} has changed since watsonx.ai wrote this suggestion.\n\nApplying it will overwrite those newer changes. Apply anyway?`
      );
      if (!ok) return false;
    }
    const summary = `watsonx.ai (${pending.modelId}): ${pending.summary}`;
    els.wxApplyBtn.disabled = true;
    try {
      els.codeEditor.value = pending.code;
      setDirty(true);
      const saved = await saveFile(target, pending.code, summary, { via: 'ai', model: pending.modelId });
      const tplMeta = pending.carbon?.template ? (state.carbonTemplates || []).find((t) => t.name === pending.carbon.template) : null;
      const dataNote = await ensureTemplateCollection(tplMeta?.data);
      if (dataNote) setStatus(`${saved}. ${dataNote}`);
      clearPending();
      return true;
    } catch (err) {
      // Put the editor back so a refused change doesn't linger as unsaved text.
      els.codeEditor.value = current;
      setDirty(current !== (state.contents[target] ?? current));
      setStatus(err.message, true);
      if (auto) appendWxMessage(err.message, 'error');
      return false;
    } finally {
      els.wxApplyBtn.disabled = false;
    }
  }

  /** "Applied to x · Undo": puts the file back as it was before this change (saved as a new version). */
  function appendUndo(pending) {
    const msg = appendWxMessage(`Applied to ${pending.filePath} and deployed. `, 'applied');
    const undo = document.createElement('button');
    undo.type = 'button';
    undo.className = 'link-btn wx-undo';
    undo.textContent = 'Undo';
    undo.addEventListener('click', async () => {
      undo.disabled = true;
      const target = pending.filePath;
      if (state.activePath !== target && !selectFile(target)) {
        undo.disabled = false;
        return;
      }
      if (els.codeEditor.value !== pending.code &&
          !window.confirm(`${target} has changed since this edit. Undo anyway? Later changes to ${target} would be lost (they stay in Versions).`)) {
        undo.disabled = false;
        return;
      }
      try {
        els.codeEditor.value = pending.baseContent;
        setDirty(true);
        await saveFile(target, pending.baseContent, `Undid watsonx.ai change: ${pending.summary}`);
        undo.replaceWith(document.createTextNode('Undone.'));
      } catch (err) {
        setStatus(err.message, true);
        undo.disabled = false;
      }
    });
    msg.appendChild(undo);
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

  function clearAttachments() {
    state.attachments = [];
    renderAttachments();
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
    applyPending(state.pendingVibe).catch((err) => setStatus(err.message, true));
  });

  els.wxRejectBtn.addEventListener('click', () => {
    clearPending();
    els.wxPrompt.focus();
  });

  document.querySelectorAll('.chip-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      els.wxPrompt.value = btn.getAttribute('data-prompt') || '';
      els.wxPrompt.focus();
    });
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
        'Your site is open to your team: colleagues you invite in People (and you) can open it after signing in. Anyone else needs a share link from you.';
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

  // Share & export panel: links are read fresh each time it opens.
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
  // Event bindings: editor, tabs, upload, header
  // ---------------------------------------------------------------------------

  els.codeEditor.addEventListener('input', () => setDirty(true));
  els.saveBtn.addEventListener('click', () => {
    saveActiveFile().catch((err) => setStatus(err.message, true));
  });

  window.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      saveActiveFile().catch((err) => setStatus(err.message, true));
    }
  });

  const tabs = [
    { tab: els.tabFiles, pane: els.filesPane },
    { tab: els.tabVersions, pane: els.versionsPane }
  ];
  function activateTab(index, focus = false) {
    tabs.forEach(({ tab, pane }, i) => {
      const on = i === index;
      tab.classList.toggle('active', on);
      tab.setAttribute('aria-selected', on ? 'true' : 'false');
      tab.tabIndex = on ? 0 : -1;
      pane.classList.toggle('hidden', !on);
    });
    if (focus) tabs[index].tab.focus();
  }
  tabs.forEach(({ tab }, i) => {
    tab.addEventListener('click', () => activateTab(i));
    tab.addEventListener('keydown', (e) => {
      let next = null;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (i + 1) % tabs.length;
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (i - 1 + tabs.length) % tabs.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = tabs.length - 1;
      if (next === null) return;
      e.preventDefault();
      activateTab(next, true);
    });
  });

  els.addFileBtn.addEventListener('click', async () => {
    const name = els.newFileName.value.trim();
    if (!name) return;
    if (!confirmDiscard()) return;
    try {
      await apiJson('/api/site/file', {
        method: 'PUT',
        body: JSON.stringify({ path: name, content: newFileContent(name), summary: `Created ${name}` })
      });
      els.newFileName.value = '';
      setDirty(false);
      state.activePath = name;
      await refreshWorkspace();
      setStatus(`Created ${name}`);
    } catch (err) {
      setStatus(err.message, true);
    }
  });
  els.newFileName.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      els.addFileBtn.click();
    }
  });

  els.resetBtn.addEventListener('click', async () => {
    const ok = window.confirm(
      'Reset to the starter site?\n\nThis replaces your WHOLE site with the starter page. Your current site is kept as a snapshot in Versions, so you can restore it.' +
        dirtyWarning()
    );
    if (!ok) return;
    try {
      await apiJson('/api/site/reset', { method: 'POST', body: '{}' });
      setDirty(false);
      state.activePath = 'index.html';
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
    const set = (open) => {
      menu.classList.toggle('hidden', !open);
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) menu.querySelector('[role^="menuitem"]')?.focus();
    };
    btn.addEventListener('click', () => set(menu.classList.contains('hidden')));
    menu.addEventListener('click', () => set(false));
    menu.addEventListener('keydown', (e) => {
      const items = [...menu.querySelectorAll('[role^="menuitem"]')];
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
  // Upload's peer call to action: AI builder, straight to Agent Connect.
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
  els.previewFrame.addEventListener('load', () => {
    try {
      els.previewFrame.contentWindow?.postMessage({ type: 'ev-studio-hello' }, '*');
    } catch {
      // the frame navigated away
    }
  });
  window.addEventListener('message', (e) => {
    if (!e.source || e.source !== els.previewFrame.contentWindow) return;
    const d = e.data;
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
    repoEls.watchStatus.textContent = where + lastText;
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
    if (!confirmDiscard()) return;
    setDirty(false);
    try {
      await apiJson('/auth/logout', { method: 'POST', body: '{}' });
    } catch (err) {
      // Signed out here regardless; during an outage, say that other sessions are still open.
      if (err.status === 503) window.alert(err.message);
    }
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
      setOwnerMsg('Setting up sign-in…');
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

  /** Starter content for "+ Add": in Carbon mode a new .html file is a minimal valid Carbon page. */
  function newFileContent(name) {
    if (state.design.system !== 'carbon' || !/\.html?$/i.test(name) || !state.design.version) return `/* ${name} */\n`;
    const base = `/_carbon/${state.design.version}`;
    const title = name.replace(/^.*\//, '').replace(/\.html?$/i, '').replace(/[-_]+/g, ' ').replace(/[<>&"]/g, '') || 'New page';
    return [
      '<!doctype html>',
      '<html lang="en">',
      '<head>',
      '  <meta charset="utf-8" />',
      '  <meta name="viewport" content="width=device-width, initial-scale=1" />',
      `  <title>${title}</title>`,
      `  <link rel="stylesheet" href="${base}/carbon.css" />`,
      `  <script type="module" src="${base}/carbon.js"></script>`,
      '</head>',
      '<body class="cds--white">',
      '  <main id="main-content" class="cds--css-grid">',
      '    <div class="cds--css-grid-column cds--sm:col-span-4 cds--md:col-span-8 cds--lg:col-span-16">',
      `      <h1>${title}</h1>`,
      '    </div>',
      '  </main>',
      '</body>',
      '</html>',
      ''
    ].join('\n');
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

  function hideDesignReport() {
    els.designReportBox.classList.add('hidden');
    els.designReportList.replaceChildren();
  }

  // Preview-first: the code editor stays hidden unless the owner opens the Code panel.
  // ---------------------------------------------------------------------------
  // Panels beside the preview, opened from the header utilities, one at a time. Some panels hold sub-views with
  // tabs at the top: Code | History | Connect a repo, AI builder | Agent Connect, and People | Data.
  // ---------------------------------------------------------------------------
  const flyouts = {
    upload: { panel: els.uploadPanel, toggle: els.uploadToggle },
    code: { panel: els.codeFlyout, view: els.codePanel, toggle: els.codeToggle },
    history: { panel: els.codeFlyout, view: els.historyPanel, toggle: els.codeToggle },
    repo: { panel: els.codeFlyout, view: repoEls.panel, toggle: els.codeToggle },
    ai: { panel: els.aiFlyout, view: els.aiPanel, toggle: els.aiToggle },
    agent: { panel: els.aiFlyout, view: els.agentPanel, toggle: els.aiToggle },
    share: { panel: els.sharePanel, toggle: els.shareToggle },
    people: { panel: els.peopleFlyout, view: els.peoplePanel, toggle: els.peopleBtn },
    data: { panel: els.peopleFlyout, view: els.dataPanel, toggle: els.peopleBtn }
  };
  const flyoutPanels = [...new Set(Object.values(flyouts).map((f) => f.panel))];
  const flyoutToggles = [...new Set(Object.values(flyouts).map((f) => f.toggle))];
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
  /** Focus a header button, or ⋮ when the button has moved into the menu. */
  function focusToggle(toggle) {
    if (toggle && toggle.offsetParent !== null) toggle.focus();
    else els.moreMenuBtn.focus();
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
      const target = next === 'code' ? els.codeEditor : next === 'ai' ? els.wxPrompt : next === 'upload' ? els.dropzone : title;
      setTimeout(() => (target.disabled ? title : target).focus(), 0);
    }
  }

  // ---------------------------------------------------------------------------
  // Header: one row at every width. Brand and preview controls on the left; the actions (Upload, Code, AI builder,
  // Share & export, People, Open) right-aligned, then ⋮, then Save & Deploy pinned at the far right. As it narrows
  // (header-layout.js decides): every action label drops at once to a square icon, the product name goes, the
  // lowest-priority actions move into ⋮, Save & Deploy shortens to "Deploy", then to an icon, and on phones the
  // preview controls move into ⋮ too. Actions keep the owner's order (drag to reorder).
  // ---------------------------------------------------------------------------
  const HL = window.HeaderLayout;
  const UTIL_ORDER_KEY = 'ev.utilOrder.v3'; // v3: one header; Upload, Code, AI builder, Share & export, People, Open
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
    shellHeader.classList.remove('hdr-no-brand', 'hdr-save-short', 'hdr-save-icon', 'hdr-no-preview');
    let plan = planHeaderActions();
    if (plan.overflow.length) {
      shellHeader.classList.add('hdr-no-brand');
      plan = planHeaderActions();
    }
    if (plan.overflow.length) {
      shellHeader.classList.add('hdr-save-short');
      plan = planHeaderActions();
    }
    // Phones: the preview controls move into ⋮ before the panel actions do.
    if (plan.overflow.length && window.innerWidth <= 480) {
      shellHeader.classList.add('hdr-no-preview');
      plan = planHeaderActions();
    }
    // Only when even every action in ⋮ leaves no room: Save & Deploy becomes an icon, then the preview controls go.
    if (!headerFits()) {
      shellHeader.classList.add('hdr-save-icon');
      plan = planHeaderActions();
    }
    if (!headerFits()) {
      shellHeader.classList.add('hdr-no-preview');
      planHeaderActions();
    }
    renderOverflowUtils();
    matchFlyoutToRow();
  }

  // The open panel is never narrower than the utility row above it, so the active tab always sits over its panel.
  function rowLeft() {
    const shown = utilToggles().filter((t) => !t.classList.contains('hidden') && !t.classList.contains('is-overflow'));
    const lefts = shown.map((t) => t.getBoundingClientRect().left).filter((x) => x > 0);
    return lefts.length ? Math.min(...lefts) : window.innerWidth;
  }
  function matchFlyoutToRow() {
    const vw = window.innerWidth;
    if (vw <= 720) {
      document.documentElement.style.removeProperty('--flyout-w');
      return;
    }
    const width = Math.min(vw, Math.max(440, Math.ceil(vw - rowLeft())));
    document.documentElement.style.setProperty('--flyout-w', `${width}px`);
  }
  new ResizeObserver(() => layoutHeaderUtils()).observe(shellHeader);
  document.fonts?.ready.then(() => layoutHeaderUtils()).catch(() => {});

  // Alt-drag (Option-drag) an action to reorder it; Alt+←/→ does the same from the keyboard. Actions are only
  // draggable while Alt is held, so a normal click never starts a drag and the grab cursor shows only then.
  // ⋮ and Save & Deploy stay pinned at the right.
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

  function setCodeVisible(visible) {
    if (visible) setFlyout('code', { focus: false });
    else if (openFlyoutName === 'code') setFlyout(null);
  }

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
  // The studio opens with Upload ready beside the preview on wider screens; on phones panels start closed.
  setFlyout(window.matchMedia('(min-width: 721px)').matches ? 'upload' : null, { focus: false });

  function jumpToLine(line) {
    setCodeVisible(true);
    const lines = els.codeEditor.value.split('\n');
    const target = Math.max(1, Math.min(lines.length, Number(line) || 1));
    let pos = 0;
    for (let i = 0; i < target - 1; i += 1) pos += lines[i].length + 1;
    els.codeEditor.focus();
    els.codeEditor.setSelectionRange(pos, pos + (lines[target - 1] || '').length);
    const lineHeight = parseFloat(getComputedStyle(els.codeEditor).lineHeight) || 18;
    els.codeEditor.scrollTop = Math.max(0, (target - 4) * lineHeight);
  }

  function violationNode(v, { interactive }) {
    const el = document.createElement(interactive ? 'button' : 'div');
    if (interactive) el.type = 'button';
    el.className = 'design-violation';
    const sev = document.createElement('span');
    sev.className = `design-violation-sev design-violation-sev--${v.severity === 'error' ? 'error' : 'warn'}`;
    sev.textContent = v.severity === 'error' ? 'Error' : 'Warning';
    const where = `${v.path ? `${v.path} ` : ''}line ${v.line}: `;
    el.append(sev, document.createTextNode(`${where}${v.message}`));
    if (v.fix) {
      const fix = document.createElement('span');
      fix.className = 'design-violation-fix';
      fix.textContent = `Fix: ${v.fix}`;
      el.appendChild(fix);
    }
    if (interactive) {
      el.setAttribute('aria-label', `${sev.textContent}, ${where}${v.message}. ${v.fix ? `Fix: ${v.fix}. ` : ''}Press to go to the line.`);
      el.addEventListener('click', () => {
        if (v.path && v.path !== state.activePath && !selectFile(v.path)) return;
        jumpToLine(v.line);
      });
    }
    return el;
  }

  /** Shows a design report above the editor. opts.rejected: the save was refused (enforce mode). */
  function renderDesignReport(report, { rejected = false } = {}) {
    if (!report) {
      hideDesignReport();
      return;
    }
    const list = Array.isArray(report.violations) ? report.violations : [];
    els.designReportBox.classList.remove('hidden');
    els.designReportBox.classList.toggle('design-report--error', rejected || report.errors > 0);
    els.designReportBox.classList.toggle('design-report--ok', !rejected && report.errors === 0);
    const responsive = isResponsiveReport(report);
    els.designReportTitle.textContent = rejected ? `${checkName(report)} failed: not saved` : checkName(report);
    els.designReportList.setAttribute('aria-label', responsive ? 'Responsive check findings' : 'Carbon check findings');
    if (rejected) {
      els.designReportSummary.textContent = `This studio enforces Carbon rules. Fix the ${report.errors} error(s) below and save again${report.warnings ? ` (${report.warnings} warning(s) are optional)` : ''}.`;
    } else if (report.errors === 0 && report.warnings === 0) {
      els.designReportSummary.textContent = responsive
        ? 'Saved. The page has a viewport tag and no fixed-width page frames, so it should fit phones and tablets.'
        : 'Saved. The page uses Carbon components correctly.';
    } else if (responsive && !report.errors) {
      els.designReportSummary.textContent = `Saved with ${report.warnings} warning(s) that may make the page hard to use on phones or tablets. They don't block saving. Select an item to go to its line.`;
    } else {
      els.designReportSummary.textContent = `Saved with ${report.errors} error(s) and ${report.warnings} warning(s). Select an item to go to its line.`;
    }
    els.designReportList.replaceChildren();
    for (const v of list) {
      const li = document.createElement('li');
      li.appendChild(violationNode(v, { interactive: true }));
      els.designReportList.appendChild(li);
    }
    if (rejected) els.designReportTitle.focus();
  }

  function renderWxDesignReport(report, carbon) {
    els.wxDesignReport.replaceChildren();
    if (!report) {
      els.wxDesignReport.classList.add('hidden');
      return;
    }
    els.wxDesignReport.classList.remove('hidden');
    const head = document.createElement('p');
    const extras = [];
    if (carbon?.template) extras.push(`started from the ${carbon.template} template`);
    if (carbon?.repaired) extras.push('repaired once after the first check');
    head.textContent = `${designCountsText(report)}${extras.length ? ` (${extras.join(', ')})` : ''}.${
      state.design.enforcement === 'enforce' && report.errors > 0 ? ' Enforce mode will reject this edit until the errors are fixed.' : ''
    }`;
    els.wxDesignReport.appendChild(head);
    const ul = document.createElement('ul');
    ul.className = 'wx-design-list';
    for (const v of (report.violations || []).slice(0, 8)) {
      const li = document.createElement('li');
      li.appendChild(violationNode(v, { interactive: false }));
      ul.appendChild(li);
    }
    if ((report.violations || []).length > 8) {
      const li = document.createElement('li');
      li.textContent = `…and ${report.violations.length - 8} more (shown in full after you apply).`;
      ul.appendChild(li);
    }
    els.wxDesignReport.appendChild(ul);
  }

  els.designReportCloseBtn.addEventListener('click', () => {
    hideDesignReport();
    if (openFlyoutName === 'code') els.codeEditor.focus();
    else focusToggle(els.codeToggle);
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
    const exists = state.manifest?.files.some((f) => f.path === fileName);
    if (exists && !window.confirm(`${fileName} already exists. Replace it with the template? The current version stays in Versions.`)) return;
    if (!confirmDiscard()) return;
    els.carbonTemplateCreateBtn.disabled = true;
    els.carbonTemplateMsg.textContent = 'Creating…';
    try {
      const tpl = await apiJson(`/api/carbon/templates/${encodeURIComponent(chosen.value)}`);
      const saved = await saveFile(fileName, tpl.html, `New page from Carbon template ${chosen.value}`);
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

  function renderPeople(data) {
    const users = Array.isArray(data?.users) ? data.users : [];
    const max = Number(data?.maxUsers) || 0;
    els.peopleListTitle.textContent = max ? `Invited people (${users.length} of ${max})` : `Invited people (${users.length})`;
    const seconds = Number(data?.cacheSeconds) || Number(state.posture?.colleagues?.removalTakesEffectSeconds) || 0;
    els.peopleRemovalNote.textContent = seconds
      ? `Removing someone stops their sign-in within ${seconds} seconds.`
      : 'Removing someone stops their sign-in within a few minutes.';
    els.peopleAppIdNote.textContent = data?.appIdManaged === false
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
      const remove = makeButton('Remove', 'bx-btn bx-btn--ghost bx-btn--sm', `Remove ${user.email}`);
      remove.addEventListener('click', async () => {
        const ok = window.confirm(
          `Remove ${user.email}?\n\nThey won't be able to sign in to your site any more (within ${seconds || 'a few'} seconds). Anything they saved in your tools stays.`
        );
        if (!ok) return;
        try {
          const r = await apiJson(`/api/users?email=${encodeURIComponent(user.email)}`, { method: 'DELETE' });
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
    } catch (err) {
      setPanelMsg(els.peopleMsg, err.message, true);
    } finally {
      els.peopleInviteBtn.disabled = false;
      els.peopleInviteBtn.textContent = 'Send invite';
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
  Promise.all([refreshWorkspace(), posturePromise, previewPromise]).catch((err) => {
    setStatus(err.message, true);
  });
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
