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
    newlyMintedToken: null,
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
    fileInput: $('fileInput'),
    fileList: $('fileList'),
    versionList: $('versionList'),
    tabFiles: $('tabFiles'),
    tabVersions: $('tabVersions'),
    filesPane: $('filesPane'),
    versionsPane: $('versionsPane'),
    newFileName: $('newFileName'),
    addFileBtn: $('addFileBtn'),
    activeFileLabel: $('activeFileLabel'),
    dirtyBadge: $('dirtyBadge'),
    statusMsg: $('statusMsg'),
    codeEditor: $('codeEditor'),
    saveBtn: $('saveBtn'),
    previewStage: $('previewStage'),
    previewFrame: $('previewFrame'),
    viewportDesktop: $('viewportDesktop'),
    viewportMobile: $('viewportMobile'),
    reloadPreviewBtn: $('reloadPreviewBtn'),
    openSiteBtn: $('openSiteBtn'),
    shareBtn: $('shareBtn'),
    exportHtmlBtn: $('exportHtmlBtn'),
    exportZipBtn: $('exportZipBtn'),
    resetBtn: $('resetBtn'),
    logoutBtn: $('logoutBtn'),
    envBadge: $('envBadge'),
    postureBtn: $('postureBtn'),
    postureModal: $('postureModal'),
    postureGrid: $('postureGrid'),
    agentBtn: $('agentBtn'),
    agentModal: $('agentModal'),
    copyAgentGuideBtn: $('copyAgentGuideBtn'),
    downloadAgentGuideBtn: $('downloadAgentGuideBtn'),
    downloadBobSkillBtn: $('downloadBobSkillBtn'),
    downloadBobMcpBtn: $('downloadBobMcpBtn'),
    createTokenForm: $('createTokenForm'),
    tokenLabelInput: $('tokenLabelInput'),
    tokenTtlSelect: $('tokenTtlSelect'),
    createTokenBtn: $('createTokenBtn'),
    tokenRevealBox: $('tokenRevealBox'),
    newTokenValue: $('newTokenValue'),
    copyNewTokenBtn: $('copyNewTokenBtn'),
    tokenList: $('tokenList'),
    mcpConfigCode: $('mcpConfigCode'),
    copyMcpConfigBtn: $('copyMcpConfigBtn'),
    shareModal: $('shareModal'),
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
    wxRejectBtn: $('wxRejectBtn'),
    wxForm: $('wxForm'),
    wxPrompt: $('wxPrompt'),
    wxSendBtn: $('wxSendBtn'),
    designBadge: $('designBadge'),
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
    headerMenu: $('headerMenu'),
    shareModeBadge: $('shareModeBadge'),
    shareModeTag: $('shareModeTag'),
    shareTeamBox: $('shareTeamBox'),
    shareTeamUrl: $('shareTeamUrl'),
    copyShareTeamUrlBtn: $('copyShareTeamUrlBtn'),
    paneTabEditor: $('paneTabEditor'),
    paneTabPreview: $('paneTabPreview'),
    paneTabAssistant: $('paneTabAssistant'),
    editorPane: $('editorPane'),
    previewPane: $('previewPane'),
    assistantPane: $('assistantPane'),
    peopleBtn: $('peopleBtn'),
    peopleModal: $('peopleModal'),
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
    dataBtn: $('dataBtn'),
    dataModal: $('dataModal'),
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

  const NARROW_QUERY = window.matchMedia('(max-width: 960px)');

  // ---------------------------------------------------------------------------
  // Status + errors
  // ---------------------------------------------------------------------------

  function setStatus(msg, isError = false) {
    els.statusMsg.textContent = msg ? `${isError ? '⚠ Error: ' : '✓ '}${msg}` : '';
    els.statusMsg.title = els.statusMsg.textContent; // the line is truncated on narrow toolbars
    els.statusMsg.classList.toggle('status-msg--error', Boolean(isError));
  }

  function friendlyStatusMessage(status) {
    if (status === 401) return 'Your session has expired. Please sign in again.';
    if (status === 403) return "You don't have permission to do that.";
    if (status === 404) return "That item couldn't be found. It may have been removed.";
    if (status === 413) return 'That upload is too large (the limit is 20 MB).';
    if (status === 429) return 'Too many requests. Wait a moment and try again.';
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

  async function apiJson(url, options = {}) {
    let res;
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
    const data = await res.json().catch(() => ({}));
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
   * Preview pages that use Vibes Data call /_data on the site origin, which needs allow-same-origin. That is only
   * added when the preview is on a different origin from the studio, so the page can never reach studio cookies.
   */
  function previewSandboxFor(url) {
    if (!state.posture?.data?.enabled || !url) return PREVIEW_SANDBOX;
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
        if (!w) setStatus('Preview link refreshed. Press "Open site" again to open it.');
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
    // A trigger inside the collapsed header menu is hidden by now: return focus to the menu button instead.
    if (back && back.offsetParent === null && els.headerMenu.contains(back) && els.moreMenuBtn.offsetParent !== null) {
      back = els.moreMenuBtn;
    }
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

  function renderFiles() {
    els.fileList.replaceChildren();
    const files = state.manifest?.files || [];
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
    if (!ok) return;
    try {
      await apiJson(`/api/site/versions/${encodeURIComponent(ver.versionId)}/restore`, { method: 'POST' });
      setDirty(false);
      await refreshWorkspace();
      reloadPreview();
      setStatus(`Restored snapshot from ${when}`);
    } catch (err) {
      setStatus(err.message, true);
    }
  }

  async function refreshVersions() {
    const data = await apiJson('/api/site/versions');
    els.versionList.replaceChildren();
    for (const ver of data.versions || []) {
      const li = document.createElement('li');
      li.className = 'version-item';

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
      time.textContent = `${new Date(ver.updatedAt).toLocaleString()} · ${ver.fileCount} file(s)`;

      const btn = document.createElement('button');
      btn.className = 'bx-btn bx-btn--secondary bx-btn--sm';
      btn.type = 'button';
      btn.textContent = 'Restore snapshot';
      btn.setAttribute('aria-label', `Restore snapshot from ${new Date(ver.updatedAt).toLocaleString()}`);
      btn.addEventListener('click', () => restoreVersion(ver));

      li.append(sum, time, btn);
      els.versionList.appendChild(li);
    }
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
  }

  function applyWatsonxAvailability(wx) {
    const disabled = wx && wx.enabled === false;
    state.wxDisabled = Boolean(disabled);
    els.wxDisabledNotice.classList.toggle('hidden', !disabled);
    if (disabled) {
      els.wxDisabledNotice.textContent =
        'ⓘ The AI assistant is turned off for this deployment, so it can\'t suggest changes. You can still edit, save and share your site. To turn it on, set enable_watsonx_ai to true in IBM Cloud Projects, then validate and deploy.';
    }
    for (const el of [els.wxPrompt, els.wxSendBtn, els.wxModelSelect, ...document.querySelectorAll('.chip-btn')]) {
      el.disabled = Boolean(disabled);
    }
    els.wxForm.setAttribute('aria-disabled', disabled ? 'true' : 'false');
  }

  function shareModeLabel(mode) {
    if (mode === 'public') return 'Public (anyone with the address)';
    if (mode === 'private') return 'Private (sharing off)';
    if (mode === 'link') return 'Share links only (expiring)';
    if (mode === 'users') return 'Team sign-in (invited colleagues) + share links';
    return null;
  }

  const SHARE_BADGES = {
    users: { text: 'Sharing: team sign-in', title: 'Invited colleagues (and you) open the site after signing in. Share links also work.' },
    link: { text: 'Sharing: links', title: 'Only people you send an expiring share link to can see the site.' },
    public: { text: 'Sharing: public', title: 'Anyone with the site address can see it.' },
    private: { text: 'Sharing: private', title: 'Only you can see the site, in the studio preview.' }
  };

  function applyShareBadge(mode) {
    const badge = SHARE_BADGES[mode];
    els.shareModeBadge.classList.toggle('hidden', !badge);
    if (!badge) return;
    els.shareModeBadge.textContent = badge.text;
    els.shareModeBadge.title = badge.title;
    els.shareModeTag.textContent = badge.text.replace(/^Sharing: /, '');
  }

  function applyInternalTools(posture) {
    const inviteEnabled = Boolean(posture?.colleagues?.inviteEnabled);
    const dataEnabled = Boolean(posture?.data?.enabled);
    els.peopleBtn.classList.toggle('hidden', !inviteEnabled);
    els.dataBtn.classList.toggle('hidden', !dataEnabled);
  }

  async function refreshPosture() {
    const posture = await apiJson('/api/posture');
    state.posture = posture;

    const sec = posture.security || {};
    const wx = posture.watsonx || {};
    const mp = posture.managementPlane || { provider: 'IBM Cloud Projects', environment: 'production' };
    els.envBadge.textContent = `${mp.environment} · ${String(posture.storage?.mode || '').toUpperCase()} · CBR:${sec.cbrEnforcementMode}`;
    els.wxModeTag.textContent = wx.enabled === false ? 'Off' : wx.mockMode ? 'Mock Mode' : 'watsonx.ai Live';

    if (els.wxModelSelect.options.length === 0) {
      for (const m of wx.supportedModels || []) {
        const opt = document.createElement('option');
        opt.value = m.id;
        opt.textContent = m.label;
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
      ['CBR Enforcement Mode', sec.cbrEnforcementMode],
      ['Storage Backend', posture.storage?.cosBucket ? `COS Lite (${posture.storage.cosBucket})` : 'Local Dev Store'],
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

  async function saveFile(filePath, content, summary) {
    let result;
    try {
      result = await apiJson('/api/site/file', {
        method: 'PUT',
        body: JSON.stringify({
          path: filePath,
          content,
          summary: summary || `Edited ${filePath}`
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

  async function fileToBase64(file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  async function handleFileUpload(file) {
    if (!file) return;
    if (replacesWholeSite(file.name)) {
      const isZip = file.name.toLowerCase().endsWith('.zip');
      const ok = window.confirm(
        isZip
          ? `Upload ${file.name}?\n\nThis replaces your WHOLE site with the files in this ZIP. Every current file is removed. Your current site is kept as a snapshot in Versions, so you can restore it.` +
              dirtyWarning()
          : `Upload ${file.name}?\n\nA single .html file replaces your WHOLE site: every current file (CSS, scripts, images, other pages) is removed and this page becomes index.html. Your current site is kept as a snapshot in Versions, so you can restore it.` +
              dirtyWarning()
      );
      if (!ok) {
        setStatus('Upload cancelled');
        return;
      }
    } else if (state.dirty && state.activePath === file.name && !confirmDiscard()) {
      return;
    }
    setStatus(`Uploading ${file.name}…`);
    const dataBase64 = await fileToBase64(file);
    let uploadResult;
    try {
      uploadResult = await apiJson('/api/site/upload', {
        method: 'POST',
        body: JSON.stringify({ fileName: file.name, dataBase64 })
      });
    } catch (err) {
      if (err.status === 422 && err.data?.designReport) {
        renderDesignReport(err.data.designReport, { rejected: true });
        throw new Error(`Not uploaded: ${file.name} failed the Carbon check. See the list above the editor.`);
      }
      throw err;
    }
    if (replacesWholeSite(file.name)) {
      state.activePath = 'index.html';
      setDirty(false);
    } else if (!state.dirty) {
      state.activePath = file.name;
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
    const dataNote = uploadResult?.dataBackupFound && typeof uploadResult.dataNote === 'string' ? ` · ${uploadResult.dataNote}` : '';
    if (uploadResult?.designReport) {
      renderDesignReport(uploadResult.designReport);
      setStatus(`Hosted ${file.name} · ${designCountsText(uploadResult.designReport)}${dataNote}`);
    } else {
      setStatus(`Hosted ${file.name}${dataNote}`);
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

  function renderDiff(oldText, newText) {
    const diff = lineDiff(oldText, newText);
    els.wxDiff.replaceChildren();
    if (diff.tooLarge) {
      els.wxDiffStats.textContent = `This edit is too large to compare line by line (${diff.removed} lines changed into ${diff.added}). Review it in the editor after applying, or restore from Versions if needed.`;
      els.wxDiff.classList.add('hidden');
      return;
    }
    els.wxDiff.classList.remove('hidden');
    els.wxDiffStats.textContent =
      diff.added === 0 && diff.removed === 0
        ? 'No line changes: the proposed file is identical to the current one.'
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
        s.textContent = '  … diff truncated; apply to see the full file in the editor …\n';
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
    els.wxDiff.appendChild(frag);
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

  function clearPending() {
    state.pendingVibe = null;
    els.wxPendingBox.classList.add('hidden');
    els.wxDesignReport.classList.add('hidden');
    els.wxDesignReport.replaceChildren();
    els.wxDiff.replaceChildren();
    els.wxDiffStats.textContent = '';
  }

  function setGenerating(busy) {
    els.wxSendBtn.disabled = busy || state.wxDisabled;
    els.wxSendBtn.textContent = busy ? 'Generating…' : 'Generate with watsonx.ai';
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
    if (template && baseContent.trim() && !window.confirm(`Start from the "${template}" Carbon template?\n\nThe suggestion will replace ${filePath} with the template plus your requested change. Nothing changes until you click Apply & Deploy.`)) {
      return;
    }
    appendWxMessage(prompt, 'user');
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
          ...(template ? { template } : {})
        })
      });
      waiting.remove();
      if (template) els.wxTemplateSelect.value = '';
      state.pendingVibe = { ...result, filePath, baseContent };
      appendWxMessage(result.summary || 'Edit generated.', 'assistant');
      renderWxDesignReport(result.designReport, result.carbon);
      els.wxPendingFile.textContent = `For ${filePath}`;
      els.wxPendingSummary.textContent = result.summary || '';
      renderDiff(baseContent, result.code);
      els.wxPendingBox.classList.remove('hidden');
      if (state.posture && result.usage) {
        state.posture.watsonx.usage = result.usage;
        updateTokenMeter(state.posture.watsonx);
      }
    } catch (err) {
      waiting.remove();
      appendWxMessage(err.message, 'error');
    } finally {
      setGenerating(false);
    }
  });

  els.wxApplyBtn.addEventListener('click', async () => {
    const pending = state.pendingVibe;
    if (!pending) return;
    const target = pending.filePath;
    const meta = state.manifest?.files.find((f) => f.path === target);
    if (!meta || !meta.editable) {
      appendWxMessage(`Can't apply: ${target} no longer exists in your site. Reject this suggestion and ask again.`, 'error');
      return;
    }
    if (state.activePath !== target) {
      if (!selectFile(target)) return; // user kept their unsaved work elsewhere
      setStatus(`Switched to ${target} to apply the suggestion`);
    }
    const current = els.codeEditor.value;
    if (current !== pending.baseContent) {
      const ok = window.confirm(
        `${target} has changed since watsonx.ai wrote this suggestion.\n\nApplying it will overwrite those newer changes. Apply anyway?`
      );
      if (!ok) return;
    }
    const summary = `watsonx.ai (${pending.modelId}): ${pending.summary}`;
    els.wxApplyBtn.disabled = true;
    try {
      els.codeEditor.value = pending.code;
      setDirty(true);
      const saved = await saveFile(target, pending.code, summary);
      const tplMeta = pending.carbon?.template ? (state.carbonTemplates || []).find((t) => t.name === pending.carbon.template) : null;
      const dataNote = await ensureTemplateCollection(tplMeta?.data);
      if (dataNote) setStatus(`${saved}. ${dataNote}`);
      clearPending();
    } catch (err) {
      setStatus(err.message, true);
    } finally {
      els.wxApplyBtn.disabled = false;
    }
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

  els.shareBtn.addEventListener('click', () => {
    setShareMsg('');
    els.shareResultBox.classList.add('hidden');
    refreshShare()
      .then(() => openModal(els.shareModal, null, els.shareBtn))
      .catch((err) => setStatus(err.status === 404 ? 'Sharing is not available on this server yet.' : err.message, true));
  });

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

  // Preview width: Mobile (375 px) / Tablet (768 px) / Desktop (full width). A toggle group of pressed buttons.
  const deviceButtons = [els.viewportMobile, els.viewportTablet, els.viewportDesktop];
  function setPreviewDevice(device) {
    els.previewStage.dataset.device = device;
    for (const btn of deviceButtons) {
      const on = btn.dataset.device === device;
      btn.classList.toggle('active-toggle', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }
  for (const btn of deviceButtons) {
    btn.addEventListener('click', () => setPreviewDevice(btn.dataset.device));
  }
  setPreviewDevice('desktop');
  els.reloadPreviewBtn.addEventListener('click', reloadPreview);

  // ---------------------------------------------------------------------------
  // Narrow screens: one pane at a time (Editor / Preview / Assistant tabs)
  // ---------------------------------------------------------------------------

  const paneTabs = [
    { name: 'editor', tab: els.paneTabEditor, pane: els.editorPane },
    { name: 'preview', tab: els.paneTabPreview, pane: els.previewPane },
    { name: 'assistant', tab: els.paneTabAssistant, pane: els.assistantPane }
  ];

  function selectPane(name, focus = false) {
    document.body.dataset.pane = name;
    for (const p of paneTabs) {
      const on = p.name === name;
      p.tab.classList.toggle('active', on);
      p.tab.setAttribute('aria-selected', on ? 'true' : 'false');
      p.tab.tabIndex = on ? 0 : -1;
      if (on && focus) p.tab.focus();
    }
  }

  // Tab/tabpanel roles only while the tab bar is visible; on wide screens all panes show side by side.
  function applyPaneSemantics() {
    const narrow = NARROW_QUERY.matches;
    for (const p of paneTabs) {
      if (narrow) {
        p.pane.setAttribute('role', 'tabpanel');
        p.pane.setAttribute('aria-labelledby', p.tab.id);
      } else {
        p.pane.removeAttribute('role');
        p.pane.removeAttribute('aria-labelledby');
      }
    }
    if (!narrow) setMenuOpen(false);
  }

  paneTabs.forEach((p, i) => {
    p.tab.addEventListener('click', () => selectPane(p.name));
    p.tab.addEventListener('keydown', (e) => {
      let next = null;
      if (e.key === 'ArrowRight') next = (i + 1) % paneTabs.length;
      else if (e.key === 'ArrowLeft') next = (i - 1 + paneTabs.length) % paneTabs.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = paneTabs.length - 1;
      if (next === null) return;
      e.preventDefault();
      selectPane(paneTabs[next].name, true);
    });
  });

  // ---------------------------------------------------------------------------
  // Header "More" menu (narrow screens): a disclosure that holds the secondary actions
  // ---------------------------------------------------------------------------

  function setMenuOpen(open, focusButton = false) {
    const wasOpen = els.headerMenu.classList.contains('open');
    els.headerMenu.classList.toggle('open', open);
    els.moreMenuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open && !wasOpen) {
      const first = Array.from(els.headerMenu.querySelectorAll('a[href], button:not([disabled])')).find((el) => el.offsetParent !== null);
      first?.focus();
    } else if (!open && wasOpen && focusButton) {
      els.moreMenuBtn.focus();
    }
  }

  els.moreMenuBtn.addEventListener('click', () => setMenuOpen(!els.headerMenu.classList.contains('open')));
  els.headerMenu.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && els.headerMenu.classList.contains('open')) {
      e.preventDefault();
      setMenuOpen(false, true);
    }
  });
  els.headerMenu.addEventListener('click', (e) => {
    if (e.target.closest('a, button')) setMenuOpen(false);
  });
  els.headerMenu.addEventListener('focusout', (e) => {
    const to = e.relatedTarget;
    if (to && !els.headerMenu.contains(to) && to !== els.moreMenuBtn) setMenuOpen(false);
  });
  document.addEventListener('pointerdown', (e) => {
    if (!els.headerMenu.classList.contains('open')) return;
    if (els.headerMenu.contains(e.target) || els.moreMenuBtn.contains(e.target)) return;
    setMenuOpen(false);
  });

  NARROW_QUERY.addEventListener('change', applyPaneSemantics);
  applyPaneSemantics();
  selectPane('editor');

  els.dropzone.addEventListener('click', () => els.fileInput.click());
  els.dropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
      e.preventDefault();
      els.fileInput.click();
    }
  });
  els.fileInput.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) {
      handleFileUpload(file).catch((err) => setStatus(err.message, true));
    }
    els.fileInput.value = '';
  });

  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth += 1;
    els.dropOverlay.classList.remove('hidden');
  });
  window.addEventListener('dragleave', (e) => {
    e.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) els.dropOverlay.classList.add('hidden');
  });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    els.dropOverlay.classList.add('hidden');
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      handleFileUpload(file).catch((err) => setStatus(err.message, true));
    }
  });

  els.postureBtn.addEventListener('click', () => {
    refreshPosture()
      .then(() => openModal(els.postureModal, null, els.postureBtn))
      .catch((err) => setStatus(err.message, true));
  });

  // ---------------------------------------------------------------------------
  // Agent Connect
  // ---------------------------------------------------------------------------

  function clearNewlyMintedToken() {
    state.newlyMintedToken = null;
    els.newTokenValue.textContent = '';
    els.tokenRevealBox.classList.add('hidden');
  }

  function renderTokenList(tokens) {
    els.tokenList.replaceChildren();
    if (!tokens || tokens.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'token-meta';
      empty.textContent = 'No agent tokens created yet (external API/MCP publishing disabled by default).';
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
        const revokeBtn = document.createElement('button');
        revokeBtn.className = 'bx-btn bx-btn--ghost bx-btn--sm';
        revokeBtn.type = 'button';
        revokeBtn.textContent = 'Revoke';
        revokeBtn.setAttribute('aria-label', `Revoke agent token ${tok.label}`);
        revokeBtn.addEventListener('click', async () => {
          if (!window.confirm(`Revoke agent token "${tok.label}"? Any agent using it loses access straight away.`)) return;
          try {
            await apiJson(`/api/agent/tokens/${encodeURIComponent(tok.id)}`, { method: 'DELETE' });
            await refreshAgentPanel();
            await refreshPosture();
            setStatus(`Revoked token ${tok.label}`);
          } catch (err) {
            setStatus(err.message, true);
          }
        });
        li.appendChild(revokeBtn);
      }

      els.tokenList.appendChild(li);
    }
  }

  async function refreshAgentPanel() {
    const [guideData, tokensData] = await Promise.all([
      apiJson('/api/agent-guide?format=json'),
      apiJson('/api/agent/tokens')
    ]);
    state.agentGuide = guideData;
    const mcpSnippet = {
      mcpServers: {
        'enterprise-vibes': {
          type: 'streamable-http',
          url: guideData.mcpUrl,
          headers: {
            Authorization: `Bearer ${state.newlyMintedToken || '<YOUR_AGENT_TOKEN>'}`
          }
        }
      }
    };
    els.mcpConfigCode.textContent = JSON.stringify(mcpSnippet, null, 2);
    renderTokenList(tokensData.tokens || []);
  }

  els.agentBtn.addEventListener('click', () => {
    refreshAgentPanel()
      .then(() => openModal(els.agentModal, clearNewlyMintedToken, els.agentBtn))
      .catch((err) => setStatus(err.message, true));
  });

  els.copyAgentGuideBtn.addEventListener('click', async () => {
    try {
      if (!state.agentGuide) await refreshAgentPanel();
      await copyText(state.agentGuide.markdown, 'Copied AGENTS.md to clipboard');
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
    const blob = new Blob([`${content}\n`], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'mcp.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setStatus('Downloaded .bob/mcp.json');
  });

  els.copyNewTokenBtn.addEventListener('click', () => {
    if (state.newlyMintedToken) copyText(state.newlyMintedToken, 'Copied Agent Token');
  });

  els.copyMcpConfigBtn.addEventListener('click', () => {
    copyText(els.mcpConfigCode.textContent, 'Copied MCP client JSON');
  });

  els.createTokenForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    els.createTokenBtn.disabled = true;
    try {
      const created = await apiJson('/api/agent/tokens', {
        method: 'POST',
        body: JSON.stringify({
          label: els.tokenLabelInput.value.trim() || 'AI Agent',
          ttlDays: Number(els.tokenTtlSelect.value) || 30
        })
      });
      state.newlyMintedToken = created.token;
      els.newTokenValue.textContent = created.token;
      els.tokenRevealBox.classList.remove('hidden');
      els.tokenLabelInput.value = '';
      await Promise.all([refreshAgentPanel(), refreshPosture()]);
      setStatus(`Generated agent token ${created.record.label}`);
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
    btn: $('repoBtn'),
    modal: $('repoModal'),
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
      lastText = last.ok
        ? ` Last deploy ${formatWhen(last.at)}: ${String(last.commit || '').slice(0, 7)}, ${last.files} files.`
        : ` Last push ${formatWhen(last.at)} failed: ${last.error}`;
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

  repoEls.btn.addEventListener('click', () => {
    refreshRepoPanel()
      .then(() => openModal(repoEls.modal, clearRepoSecrets, repoEls.btn))
      .catch((err) => setStatus(err.message, true));
  });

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
    } catch {
      /* sign out locally regardless */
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
    els.designBadge.classList.toggle('hidden', !carbon);
    els.designBadge.classList.toggle('design-badge--enforce', enforcement === 'enforce');
    if (carbon) {
      els.designBadge.textContent = `Carbon mode: ${enforcement}`;
      els.designBadge.title =
        enforcement === 'enforce'
          ? 'Pages must pass the Carbon check: saves with errors are rejected.'
          : enforcement === 'report'
            ? 'Pages are checked against Carbon rules on save; problems are listed but saves go through.'
            : 'Carbon components are used, but saves are not checked.';
    }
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

  function jumpToLine(line) {
    const lines = els.codeEditor.value.split('\n');
    const target = Math.max(1, Math.min(lines.length, Number(line) || 1));
    let pos = 0;
    for (let i = 0; i < target - 1; i += 1) pos += lines[i].length + 1;
    if (NARROW_QUERY.matches) selectPane('editor');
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
    els.codeEditor.focus();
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

  els.peopleBtn.addEventListener('click', () => {
    setPanelMsg(els.peopleMsg, '');
    refreshPeople()
      .then(() => openModal(els.peopleModal, null, els.peopleBtn))
      .catch((err) => setStatus(err.message, true));
  });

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

  els.dataBtn.addEventListener('click', () => {
    setPanelMsg(els.dataMsg, '');
    closeDocs();
    refreshDataPanel()
      .then(() => openModal(els.dataModal, closeDocs, els.dataBtn))
      .catch((err) => setStatus(err.message, true));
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
        body: JSON.stringify({ fileName: file.name, dataBase64: await fileToBase64(file) })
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
