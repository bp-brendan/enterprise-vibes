(() => {
  const state = {
    manifest: null,
    contents: {},
    activePath: 'index.html',
    dirty: false,
    pendingVibe: null,
    posture: null
  };

  const els = {
    dropOverlay: document.getElementById('dropOverlay'),
    dropzone: document.getElementById('dropzone'),
    fileInput: document.getElementById('fileInput'),
    fileList: document.getElementById('fileList'),
    versionList: document.getElementById('versionList'),
    tabFiles: document.getElementById('tabFiles'),
    tabVersions: document.getElementById('tabVersions'),
    filesPane: document.getElementById('filesPane'),
    versionsPane: document.getElementById('versionsPane'),
    newFileName: document.getElementById('newFileName'),
    addFileBtn: document.getElementById('addFileBtn'),
    activeFileLabel: document.getElementById('activeFileLabel'),
    dirtyBadge: document.getElementById('dirtyBadge'),
    statusMsg: document.getElementById('statusMsg'),
    codeEditor: document.getElementById('codeEditor'),
    saveBtn: document.getElementById('saveBtn'),
    previewStage: document.getElementById('previewStage'),
    previewFrame: document.getElementById('previewFrame'),
    viewportDesktop: document.getElementById('viewportDesktop'),
    viewportMobile: document.getElementById('viewportMobile'),
    reloadPreviewBtn: document.getElementById('reloadPreviewBtn'),
    openSiteBtn: document.getElementById('openSiteBtn'),
    exportHtmlBtn: document.getElementById('exportHtmlBtn'),
    exportZipBtn: document.getElementById('exportZipBtn'),
    resetBtn: document.getElementById('resetBtn'),
    logoutBtn: document.getElementById('logoutBtn'),
    envBadge: document.getElementById('envBadge'),
    postureBtn: document.getElementById('postureBtn'),
    postureModal: document.getElementById('postureModal'),
    closePostureBtn: document.getElementById('closePostureBtn'),
    postureGrid: document.getElementById('postureGrid'),
    wxModelSelect: document.getElementById('wxModelSelect'),
    wxModeTag: document.getElementById('wxModeTag'),
    tokenMeterText: document.getElementById('tokenMeterText'),
    tokenMeterFill: document.getElementById('tokenMeterFill'),
    wxMessages: document.getElementById('wxMessages'),
    wxPendingBox: document.getElementById('wxPendingBox'),
    wxPendingSummary: document.getElementById('wxPendingSummary'),
    wxApplyBtn: document.getElementById('wxApplyBtn'),
    wxRejectBtn: document.getElementById('wxRejectBtn'),
    wxForm: document.getElementById('wxForm'),
    wxPrompt: document.getElementById('wxPrompt'),
    wxSendBtn: document.getElementById('wxSendBtn')
  };

  function setStatus(msg, isError = false) {
    els.statusMsg.textContent = msg;
    els.statusMsg.style.color = isError ? '#fa4d56' : '#42be65';
  }

  function setDirty(dirty) {
    state.dirty = dirty;
    els.dirtyBadge.classList.toggle('hidden', !dirty);
  }

  function reloadPreview() {
    els.previewFrame.src = `/site/?t=${Date.now()}`;
  }

  async function apiJson(url, options = {}) {
    const res = await fetch(url, {
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {})
      },
      ...options
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  }

  function renderFiles() {
    els.fileList.innerHTML = '';
    const files = state.manifest?.files || [];
    for (const file of files) {
      const li = document.createElement('li');
      li.className = `file-item ${file.path === state.activePath ? 'active' : ''}`;

      const left = document.createElement('div');
      left.style.minWidth = '0';
      const nameDiv = document.createElement('div');
      nameDiv.className = 'file-name';
      nameDiv.textContent = file.path;

      const metaDiv = document.createElement('div');
      metaDiv.className = 'file-meta';
      metaDiv.textContent = `${file.size} B${file.editable ? '' : ' · binary'}`;

      left.append(nameDiv, metaDiv);
      li.appendChild(left);

      if (file.path !== 'index.html') {
        const del = document.createElement('button');
        del.className = 'file-del';
        del.type = 'button';
        del.title = `Delete ${file.path}`;
        del.textContent = '✕';
        del.addEventListener('click', async (e) => {
          e.stopPropagation();
          try {
            await apiJson(`/api/site/file?path=${encodeURIComponent(file.path)}`, { method: 'DELETE' });
            if (state.activePath === file.path) state.activePath = 'index.html';
            await refreshWorkspace();
            reloadPreview();
            setStatus(`Deleted ${file.path}`);
          } catch (err) {
            setStatus(err.message, true);
          }
        });
        li.appendChild(del);
      }

      li.addEventListener('click', () => selectFile(file.path));
      els.fileList.appendChild(li);
    }
  }

  function selectFile(filePath) {
    state.activePath = filePath;
    els.activeFileLabel.textContent = filePath;
    const fileMeta = state.manifest?.files.find((f) => f.path === filePath);
    if (fileMeta && fileMeta.editable) {
      els.codeEditor.disabled = false;
      els.codeEditor.value = state.contents[filePath] ?? '';
    } else {
      els.codeEditor.disabled = true;
      els.codeEditor.value = `/* Binary asset (${filePath}) — previewed directly via /site/${filePath} */`;
    }
    setDirty(false);
    renderFiles();
  }

  async function refreshWorkspace() {
    const data = await apiJson('/api/site');
    state.manifest = data.manifest;
    state.contents = data.contents || {};
    if (!state.manifest.files.some((f) => f.path === state.activePath)) {
      state.activePath = 'index.html';
    }
    selectFile(state.activePath);
    await refreshVersions();
  }

  async function refreshVersions() {
    const data = await apiJson('/api/site/versions');
    els.versionList.innerHTML = '';
    for (const ver of data.versions || []) {
      const li = document.createElement('li');
      li.className = 'version-item';

      const sum = document.createElement('div');
      sum.className = 'version-summary';
      sum.textContent = ver.summary || ver.source;

      const time = document.createElement('div');
      time.className = 'version-time';
      time.textContent = `${new Date(ver.updatedAt).toLocaleString()} · ${ver.fileCount} file(s)`;

      const btn = document.createElement('button');
      btn.className = 'bx-btn bx-btn--secondary bx-btn--sm';
      btn.type = 'button';
      btn.textContent = 'Restore Snapshot';
      btn.addEventListener('click', async () => {
        try {
          await apiJson(`/api/site/versions/${encodeURIComponent(ver.versionId)}/restore`, { method: 'POST' });
          await refreshWorkspace();
          reloadPreview();
          setStatus(`Restored ${ver.versionId}`);
        } catch (err) {
          setStatus(err.message, true);
        }
      });

      li.append(sum, time, btn);
      els.versionList.appendChild(li);
    }
  }

  function updateTokenMeter(watsonxInfo) {
    const limit = watsonxInfo?.monthlyTokenLimit || 300000;
    const used = watsonxInfo?.usage?.totalTokens || 0;
    const pct = Math.min(100, Math.round((used / limit) * 100));
    els.tokenMeterText.textContent = `${used.toLocaleString()} / ${limit.toLocaleString()}`;
    els.tokenMeterFill.style.width = `${pct}%`;
  }

  async function refreshPosture() {
    const posture = await apiJson('/api/posture');
    state.posture = posture;

    const sec = posture.security;
    const wx = posture.watsonx;
    const mp = posture.managementPlane || { provider: 'IBM Cloud Projects', environment: 'production' };
    els.envBadge.textContent = `${mp.environment} · ${posture.storage.mode.toUpperCase()} · CBR:${sec.cbrEnforcementMode}`;
    els.wxModeTag.textContent = wx.mockMode ? 'Mock Mode' : 'watsonx.ai Live';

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

    const cards = [
      ['Management Plane', `${mp.provider} (${mp.environment})`],
      ['IBM Cloud Project', mp.projectId ? `${mp.projectId}` : 'Managed via Projects Console'],
      ['Signed-In Owner', `${posture.user.email} (${posture.user.authMethod})`],
      ['App ID Single-User Lock', sec.appIdOidcEnabled ? 'OIDC Active (Signup Disabled)' : 'Local Dev Mode'],
      ['IAM Trusted Profile', sec.trustedProfileId || 'Not configured (Local)'],
      ['Compute Resource Token', sec.trustedProfileTokenMounted ? 'Mounted & Active' : sec.iamAuthMethod],
      ['CBR Enforcement Mode', sec.cbrEnforcementMode],
      ['Storage Backend', posture.storage.cosBucket ? `COS Lite (${posture.storage.cosBucket})` : 'Local Dev Store'],
      ['Hosted Site Visibility', sec.publicHostedSite ? 'Public (/site/)' : 'Private (Owner Only)'],
      ['Container Runtime', `Non-root UID ${sec.nonRootContainerUid} · Zero npm deps`]
    ];

    els.postureGrid.innerHTML = '';
    for (const [k, v] of cards) {
      const div = document.createElement('div');
      div.className = 'posture-item';
      div.innerHTML = `<div class="posture-k"></div><div class="posture-v"></div>`;
      div.querySelector('.posture-k').textContent = k;
      div.querySelector('.posture-v').textContent = String(v);
      els.postureGrid.appendChild(div);
    }
  }

  async function saveActiveFile(summary) {
    if (els.codeEditor.disabled) return;
    await apiJson('/api/site/file', {
      method: 'PUT',
      body: JSON.stringify({
        path: state.activePath,
        content: els.codeEditor.value,
        summary: summary || `Edited ${state.activePath}`
      })
    });
    setDirty(false);
    await refreshWorkspace();
    reloadPreview();
    setStatus(`Deployed ${state.activePath}`);
  }

  async function handleFileUpload(file) {
    if (!file) return;
    setStatus(`Uploading ${file.name}…`);
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    const dataBase64 = btoa(binary);
    await apiJson('/api/site/upload', {
      method: 'POST',
      body: JSON.stringify({ fileName: file.name, dataBase64 })
    });
    if (file.name.toLowerCase().endsWith('.html') || file.name.toLowerCase().endsWith('.zip')) {
      state.activePath = 'index.html';
    } else {
      state.activePath = file.name;
    }
    await refreshWorkspace();
    reloadPreview();
    setStatus(`Hosted ${file.name}`);
  }

  function appendWxMessage(text, kind = 'assistant') {
    const div = document.createElement('div');
    div.className = `wx-msg wx-msg--${kind}`;
    div.textContent = text;
    els.wxMessages.appendChild(div);
    els.wxMessages.scrollTop = els.wxMessages.scrollHeight;
  }

  // Event bindings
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

  els.tabFiles.addEventListener('click', () => {
    els.tabFiles.classList.add('active');
    els.tabVersions.classList.remove('active');
    els.filesPane.classList.remove('hidden');
    els.versionsPane.classList.add('hidden');
  });

  els.tabVersions.addEventListener('click', () => {
    els.tabVersions.classList.add('active');
    els.tabFiles.classList.remove('active');
    els.versionsPane.classList.remove('hidden');
    els.filesPane.classList.add('hidden');
  });

  els.addFileBtn.addEventListener('click', async () => {
    const name = els.newFileName.value.trim();
    if (!name) return;
    try {
      await apiJson('/api/site/file', {
        method: 'PUT',
        body: JSON.stringify({ path: name, content: `/* ${name} */\n`, summary: `Created ${name}` })
      });
      els.newFileName.value = '';
      state.activePath = name;
      await refreshWorkspace();
      setStatus(`Created ${name}`);
    } catch (err) {
      setStatus(err.message, true);
    }
  });

  els.resetBtn.addEventListener('click', async () => {
    try {
      await apiJson('/api/site/reset', { method: 'POST', body: '{}' });
      state.activePath = 'index.html';
      await refreshWorkspace();
      reloadPreview();
      setStatus('Reset to starter site');
    } catch (err) {
      setStatus(err.message, true);
    }
  });

  els.exportHtmlBtn.addEventListener('click', () => {
    window.location.href = '/api/site/export?format=html';
  });
  els.exportZipBtn.addEventListener('click', () => {
    window.location.href = '/api/site/export?format=zip';
  });

  els.viewportDesktop.addEventListener('click', () => {
    els.previewStage.classList.remove('mobile-mode');
    els.viewportDesktop.classList.add('active-toggle');
    els.viewportMobile.classList.remove('active-toggle');
  });
  els.viewportMobile.addEventListener('click', () => {
    els.previewStage.classList.add('mobile-mode');
    els.viewportMobile.classList.add('active-toggle');
    els.viewportDesktop.classList.remove('active-toggle');
  });
  els.reloadPreviewBtn.addEventListener('click', reloadPreview);

  els.dropzone.addEventListener('click', () => els.fileInput.click());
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
      .then(() => els.postureModal.classList.remove('hidden'))
      .catch((err) => setStatus(err.message, true));
  });
  els.closePostureBtn.addEventListener('click', () => els.postureModal.classList.add('hidden'));

  els.logoutBtn.addEventListener('click', async () => {
    await apiJson('/auth/logout', { method: 'POST', body: '{}' });
    window.location.href = '/auth/login';
  });

  document.querySelectorAll('.chip-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      els.wxPrompt.value = btn.getAttribute('data-prompt') || '';
      els.wxPrompt.focus();
    });
  });

  els.wxForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const prompt = els.wxPrompt.value.trim();
    if (!prompt) return;

    appendWxMessage(prompt, 'user');
    els.wxPrompt.value = '';
    els.wxSendBtn.disabled = true;

    try {
      const result = await apiJson('/api/vibe', {
        method: 'POST',
        body: JSON.stringify({
          prompt,
          filePath: state.activePath,
          fileContent: els.codeEditor.value,
          modelId: els.wxModelSelect.value
        })
      });
      state.pendingVibe = result;
      appendWxMessage(result.summary || 'Edit generated.', 'assistant');
      els.wxPendingSummary.textContent = result.summary;
      els.wxPendingBox.classList.remove('hidden');
      if (state.posture) {
        state.posture.watsonx.usage = result.usage;
        updateTokenMeter(state.posture.watsonx);
      }
    } catch (err) {
      appendWxMessage(err.message, 'error');
    } finally {
      els.wxSendBtn.disabled = false;
    }
  });

  els.wxApplyBtn.addEventListener('click', async () => {
    if (!state.pendingVibe) return;
    els.codeEditor.value = state.pendingVibe.code;
    const summary = `watsonx.ai (${state.pendingVibe.modelId}): ${state.pendingVibe.summary}`;
    state.pendingVibe = null;
    els.wxPendingBox.classList.add('hidden');
    await saveActiveFile(summary).catch((err) => setStatus(err.message, true));
  });

  els.wxRejectBtn.addEventListener('click', () => {
    state.pendingVibe = null;
    els.wxPendingBox.classList.add('hidden');
  });

  // Boot
  Promise.all([refreshWorkspace(), refreshPosture()]).catch((err) => {
    setStatus(err.message, true);
  });
})();
