import { BRAND_ICONS, renderAppIconSvg, UI_ICONS } from './icons.js';

const state = {
  me: null,
  config: null,
  notes: null,
  status: null,
  projects: [],
  catalog: null,
  team: null,
  skills: [],
  demoScenario: 'alerts',
  editAppsMode: false,
  notesEditing: false,
  activeDrawer: null,
  activeModal: null,
  chatHistory: []
};

const $ = (id) => document.getElementById(id);

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else node.setAttribute(k, String(v));
  }
  for (const child of Array.isArray(children) ? children : [children]) {
    if (child === null || child === undefined) continue;
    node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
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
 * across Apps, Shortcuts, Console deep-links, Team Notes links, Status Pulse, and ChatDrawer.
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
  return a;
}

let toastTimer = null;
function showToast(msg) {
  const t = $('tc-toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    t.hidden = true;
  }, 2200);
}

async function copyText(text, label = 'Copied to clipboard') {
  try {
    await navigator.clipboard.writeText(String(text));
    showToast(label);
  } catch {
    showToast('Copy failed — select text manually');
  }
}

async function api(url, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (opts.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
  const res = await fetch(url, { ...opts, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data;
}

function isAdmin() {
  return state.me?.user?.role === 'admin';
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
  const lightLines = Object.entries(tokens.light || {}).map(([k, v]) => `  ${k}: ${v};`).join('\n');
  const sharedLines = Object.entries(tokens.shared || {}).map(([k, v]) => `  ${k}: ${v};`).join('\n');
  const darkLines = Object.entries(tokens.dark || {}).map(([k, v]) => `  ${k}: ${v};`).join('\n');
  $('tc-dynamic-tokens').textContent = `:root {\n${lightLines}\n${sharedLines}\n}\n@media (prefers-color-scheme: dark) {\n  :root {\n${darkLines}\n  }\n}`;
}

function renderBrandAndHeader() {
  const cfg = state.config;
  const user = state.me?.user;
  const title = cfg?.title || 'Team Console';
  $('tc-brand-title').textContent = title;
  $('tc-hero-heading').textContent = `Ask ${title}`;
  document.title = title;

  const iconEl = $('tc-brand-icon');
  iconEl.textContent = '';
  if (cfg?.brandIcon === 'custom' && cfg?.customBrandIconUrl) {
    const img = el('img', { src: cfg.customBrandIconUrl, alt: '' });
    iconEl.appendChild(img);
  } else {
    iconEl.innerHTML = BRAND_ICONS[cfg?.brandIcon] || BRAND_ICONS.grid;
  }

  $('tc-role-label').textContent = isAdmin() ? 'Admin' : 'User';
  const roleChip = $('tc-role-chip');
  roleChip.classList.toggle('is-static', !state.me?.demoMode);
  roleChip.title = state.me?.demoMode ? 'Demo Mode: click to toggle Admin / User role' : 'Active IAM role';

  $('tc-team-count').textContent = String(state.team?.members?.length || 0);
  $('tc-user-avatar').textContent = user?.initials || 'TC';
  $('tc-user-avatar').title = `${user?.name || 'User'} (${user?.email || ''})`;

  const admin = isAdmin();
  $('tc-btn-settings').hidden = !admin;
  $('tc-apps-admin-actions').hidden = !admin;
  $('tc-btn-edit-shortcuts').hidden = !admin;
  if (!admin && state.editAppsMode) {
    state.editAppsMode = false;
  }
}

/* Safe rich-text Markdown renderer (no raw innerHTML injection) */
function appendInlineFormatted(container, text) {
  const tokenRe = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g;
  let last = 0;
  let m;
  while ((m = tokenRe.exec(text)) !== null) {
    if (m.index > last) container.appendChild(document.createTextNode(text.slice(last, m.index)));
    const tok = m[0];
    if (tok.startsWith('**') && tok.endsWith('**')) {
      container.appendChild(el('strong', { text: tok.slice(2, -2) }));
    } else if (tok.startsWith('*') && tok.endsWith('*')) {
      container.appendChild(el('em', { text: tok.slice(1, -1) }));
    } else if (tok.startsWith('`') && tok.endsWith('`')) {
      container.appendChild(el('code', { text: tok.slice(1, -1) }));
    } else if (tok.startsWith('[')) {
      const lm = tok.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
      if (lm) {
        container.appendChild(createExternalLink(lm[2], `${lm[1]} ↗`));
      } else {
        container.appendChild(document.createTextNode(tok));
      }
    }
    last = tokenRe.lastIndex;
  }
  if (last < text.length) container.appendChild(document.createTextNode(text.slice(last)));
}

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

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushList();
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

function renderNotes() {
  const notes = state.notes;
  const view = $('tc-notes-view');
  view.textContent = '';
  if (notes?.title) {
    view.appendChild(el('h3', { text: notes.title }));
  }
  const body = el('div');
  renderMarkdownInto(body, notes?.markdown || '');
  view.appendChild(body);
  $('tc-notes-footer').textContent = `Last edited by ${notes?.updatedBy || 'Team'} · ${formatRelativeTime(notes?.updatedAt)}`;
}

function renderStatusPulse() {
  const stack = $('tc-status-stack');
  stack.textContent = '';
  const demoBtn = $('tc-demo-scenario-btn');
  if (state.me?.demoMode) {
    demoBtn.hidden = false;
    demoBtn.textContent = state.demoScenario === 'healthy' ? 'Preview: All Green' : 'Preview: Alerts';
  } else {
    demoBtn.hidden = true;
  }

  const blocks = state.status?.blocks || [];
  for (const b of blocks) {
    const toneClass = `tone-${b.tone || 'green'}`;
    if (b.actionType === 'outputs' && b.projectId) {
      const btn = el('button', {
        type: 'button',
        class: `tc-status-block ${toneClass}`,
        onClick: () => openProjectOutputsDrawer(b.projectId)
      }, [
        el('span', { class: 'tc-status-dot' }),
        el('strong', { text: b.badge }),
        el('span', { text: `· ${b.text}` })
      ]);
      stack.appendChild(btn);
    } else {
      const content = el('span', { style: 'display:inline-flex;align-items:center;gap:0.55rem;' }, [
        el('span', { class: 'tc-status-dot' }),
        el('strong', { text: b.badge }),
        el('span', { text: b.text ? `· ${b.text}` : '' })
      ]);
      stack.appendChild(createExternalLink(b.url || 'https://cloud.ibm.com/status', content, { className: `tc-status-block ${toneClass}` }));
    }
  }
}

function renderApps() {
  const grid = $('tc-apps-grid');
  grid.textContent = '';
  const apps = state.config?.apps || [];
  $('tc-btn-add-app').hidden = !state.editAppsMode;
  $('tc-btn-edit-apps').textContent = state.editAppsMode ? 'Done' : 'Edit Apps';

  apps.forEach((appItem, idx) => {
    const iconBox = el('span', { class: 'tc-app-icon-box' });
    iconBox.innerHTML = renderAppIconSvg(appItem.icon);

    const titleRow = el('div', { class: 'tc-app-title-row' }, [
      el('span', { class: 'tc-app-name', text: appItem.name }),
      appItem.badge ? el('span', { class: 'tc-badge-new', text: appItem.badge }) : null
    ]);
    const meta = el('div', { class: 'tc-app-meta' }, [
      titleRow,
      el('div', { class: 'tc-app-desc', text: appItem.description || appItem.url })
    ]);

    if (state.editAppsMode) {
      const removeBtn = el('button', {
        type: 'button',
        class: 'tc-app-remove',
        title: `Remove ${appItem.name}`,
        text: '✕',
        onClick: async (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          const nextApps = apps.filter((_, i) => i !== idx);
          await saveConfigPatch({ apps: nextApps });
        }
      });
      const tile = el('div', { class: 'tc-app-tile is-editing', draggable: 'true', 'data-idx': idx }, [iconBox, meta, removeBtn]);
      tile.addEventListener('dragstart', (e) => e.dataTransfer.setData('text/plain', String(idx)));
      tile.addEventListener('dragover', (e) => e.preventDefault());
      tile.addEventListener('drop', async (e) => {
        e.preventDefault();
        const from = Number(e.dataTransfer.getData('text/plain'));
        if (!Number.isInteger(from) || from === idx) return;
        const next = [...apps];
        const [moved] = next.splice(from, 1);
        next.splice(idx, 0, moved);
        await saveConfigPatch({ apps: next });
      });
      grid.appendChild(tile);
    } else {
      const link = createExternalLink(appItem.url, null, { className: 'tc-app-tile' });
      link.append(iconBox, meta);
      grid.appendChild(link);
    }
  });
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

async function togglePinOutput(projectId, outputKey) {
  const resp = await api('/api/config/pinned-outputs', {
    method: 'PUT',
    body: JSON.stringify({ projectId, outputKey })
  });
  state.config.pinnedOutputs = resp.pinnedOutputs;
  renderProjects();
  if (state.activeDrawer === `outputs:${projectId}`) {
    openProjectOutputsDrawer(projectId);
  }
}

function makeMiniIconButton(svgHtml, title, active, onClick) {
  const btn = el('button', { type: 'button', class: `tc-mini-btn ${active ? 'is-pinned' : ''}`, title, 'aria-label': title, onClick });
  btn.innerHTML = svgHtml;
  return btn;
}

function renderProjects() {
  const grid = $('tc-projects-grid');
  grid.textContent = '';
  const projects = state.projects || [];
  if (projects.length === 0) {
    grid.appendChild(
      el('div', { class: 'tc-card' }, [
        el('p', { class: 'tc-muted-sm', text: 'No IBM Cloud Projects yet. Click "+ New project" to deploy from your Team Catalog.' })
      ])
    );
    return;
  }

  for (const proj of projects) {
    const { ordered, pinSet } = getOrderedOutputs(proj);
    const previewOutputs = ordered.slice(0, 2);

    const previewBox = el('div', { class: 'tc-outputs-preview' });
    if (previewOutputs.length === 0) {
      previewBox.appendChild(el('span', { class: 'tc-muted-sm', text: 'No outputs exported yet' }));
    } else {
      for (const out of previewOutputs) {
        const pinned = pinSet.has(out.key);
        const row = el('div', { class: 'tc-output-preview-row' }, [
          el('div', { class: 'tc-output-kv', title: `${out.key}: ${out.value}` }, [
            el('span', { class: 'tc-output-key', text: `${out.key}: ` }),
            el('span', { text: out.value })
          ]),
          el('div', { class: 'tc-output-actions' }, [
            makeMiniIconButton(UI_ICONS.copy, `Copy ${out.key}`, false, () => copyText(out.value, `Copied ${out.key}`)),
            makeMiniIconButton(pinned ? UI_ICONS.pinFilled : UI_ICONS.pin, pinned ? `Unpin ${out.key}` : `Pin ${out.key}`, pinned, () =>
              togglePinOutput(proj.id, out.key).catch((e) => showToast(e.message))
            )
          ])
        ]);
        previewBox.appendChild(row);
      }
    }

    const card = el('article', { class: 'tc-project-card' }, [
      el('div', { class: 'tc-project-head' }, [
        el('div', {}, [
          el('h3', { class: 'tc-project-name', text: proj.name }),
          el('div', { class: 'tc-project-sub', text: `${proj.region} · ${proj.configCount} ${proj.configCount === 1 ? 'config' : 'configs'}` })
        ]),
        el('span', { class: `tc-state-pill tone-${proj.statusTone || 'neutral'}`, text: proj.statusLabel || 'Draft' })
      ]),
      previewBox,
      el('button', {
        type: 'button',
        class: 'tc-view-outputs-link',
        text: `View all ${(proj.outputs || []).length} outputs →`,
        onClick: () => openProjectOutputsDrawer(proj.id)
      })
    ]);
    grid.appendChild(card);
  }
}

function renderShortcuts() {
  const row = $('tc-shortcuts-row');
  row.textContent = '';
  const shortcuts = state.config?.shortcuts || [];
  for (const s of shortcuts) {
    const label = el('span', {}, [document.createTextNode(`${s.label} ↗`)]);
    row.appendChild(createExternalLink(s.url, label, { className: 'tc-shortcut-pill' }));
  }
}

function renderAll() {
  applyDesignTokens(state.config);
  renderBrandAndHeader();
  renderNotes();
  renderStatusPulse();
  renderApps();
  renderProjects();
  renderShortcuts();
}

async function saveConfigPatch(patch) {
  const updated = await api('/api/config', { method: 'PUT', body: JSON.stringify(patch) });
  state.config = updated;
  renderAll();
  showToast('Saved console configuration');
}

/* Drawers & Modals (strictly one drawer active at a time) */
function closeOverlays() {
  state.activeDrawer = null;
  state.activeModal = null;
  $('tc-drawer').hidden = true;
  $('tc-modal').hidden = true;
  $('tc-backdrop').hidden = true;
}

function openDrawer(key, title, subtitle, widthPx, renderFn) {
  closeOverlays();
  state.activeDrawer = key;
  const drawer = $('tc-drawer');
  drawer.style.setProperty('--drawer-width', `${widthPx}px`);
  $('tc-drawer-title').textContent = title;
  $('tc-drawer-sub').textContent = subtitle || '';
  const body = $('tc-drawer-body');
  body.textContent = '';
  renderFn(body);
  $('tc-backdrop').hidden = false;
  drawer.hidden = false;
}

function openModal(key, title, subtitle, renderFn) {
  closeOverlays();
  state.activeModal = key;
  $('tc-modal-title').textContent = title;
  $('tc-modal-sub').textContent = subtitle || '';
  const body = $('tc-modal-body');
  body.textContent = '';
  renderFn(body);
  $('tc-backdrop').hidden = false;
  $('tc-modal').hidden = false;
}

/* 1. ProjectOutputsDrawer (440px) */
function openProjectOutputsDrawer(projectId) {
  const proj = state.projects.find((p) => p.id === projectId);
  if (!proj) return;
  openDrawer(`outputs:${proj.id}`, proj.name, `${proj.region} · ${(proj.outputs || []).length} outputs · ${proj.statusLabel}`, 440, (body) => {
    const topBar = el('div', { class: 'tc-btn-group' }, [
      createExternalLink(proj.consoleUrl, 'Open in Console ↗', { className: 'tc-btn-subtle' }),
      el('button', {
        type: 'button',
        class: 'tc-btn-subtle',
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
    const searchInput = el('input', { type: 'search', class: 'tc-input', placeholder: 'Filter outputs by key or value...' });
    const listWrap = el('div', { style: 'display:flex;flex-direction:column;gap:0.7rem;' });

    function drawOutputs(filter = '') {
      listWrap.textContent = '';
      const q = filter.trim().toLowerCase();
      const { pinned, unpinned, pinSet } = getOrderedOutputs(proj);
      const matches = (o) => !q || o.key.toLowerCase().includes(q) || String(o.value).toLowerCase().includes(q);
      const pinnedList = pinned.filter(matches);
      const otherList = unpinned.filter(matches);

      const renderGroup = (heading, items) => {
        if (!items.length) return;
        listWrap.appendChild(el('div', { class: 'tc-label', text: heading }));
        for (const o of items) {
          const isPinned = pinSet.has(o.key);
          listWrap.appendChild(
            el('div', { class: 'tc-output-full-row' }, [
              el('div', { class: 'tc-output-full-top' }, [
                el('strong', { style: 'font-size:0.84rem;', text: o.key }),
                el('div', { class: 'tc-output-actions' }, [
                  makeMiniIconButton(UI_ICONS.copy, `Copy ${o.key}`, false, () => copyText(o.value, `Copied ${o.key}`)),
                  makeMiniIconButton(isPinned ? UI_ICONS.pinFilled : UI_ICONS.pin, isPinned ? 'Unpin' : 'Pin to project card', isPinned, () =>
                    togglePinOutput(proj.id, o.key).catch((e) => showToast(e.message))
                  )
                ])
              ]),
              el('div', { class: 'tc-mono-val', text: o.value })
            ])
          );
        }
      };

      renderGroup('Pinned to card', pinnedList);
      renderGroup(pinnedList.length ? 'All outputs' : 'Outputs', otherList);
      if (!pinnedList.length && !otherList.length) {
        listWrap.appendChild(el('p', { class: 'tc-muted-sm', text: 'No matching outputs.' }));
      }
    }

    searchInput.addEventListener('input', () => drawOutputs(searchInput.value));
    drawOutputs();
    body.append(topBar, searchInput, listWrap);
  });
}

/* 2. ChatDrawer (420px) */
function openChatDrawer(initialPrompt = '') {
  openDrawer('chat', 'Team Assistant', 'Powered by watsonx.ai Lite · Workspace-grounded', 420, (body) => {
    const messagesEl = el('div', { class: 'tc-chat-messages' });
    const form = el('form', { style: 'display:flex;gap:0.5rem;margin-top:auto;' });
    const input = el('input', { type: 'text', class: 'tc-input', placeholder: 'Ask a follow-up...' });
    const sendBtn = el('button', { type: 'submit', class: 'tc-pill-cta tc-btn-sm', text: 'Send' });
    form.append(input, sendBtn);

    function drawMessages() {
      messagesEl.textContent = '';
      if (!state.chatHistory.length) {
        messagesEl.appendChild(el('div', { class: 'tc-chat-msg assistant', text: 'Ask about project outputs, Team Catalog offerings, Team Notes, or connecting IBM Bob / Claude over MCP.' }));
      }
      for (const msg of state.chatHistory) {
        const box = el('div', { class: `tc-chat-msg ${msg.role}` });
        if (msg.role === 'user') {
          box.textContent = msg.content;
        } else {
          renderMarkdownInto(box, msg.content);
          if (Array.isArray(msg.actions) && msg.actions.length) {
            const actRow = el('div', { class: 'tc-btn-group', style: 'margin-top:0.65rem;flex-wrap:wrap;' });
            for (const act of msg.actions) {
              if (act.type === 'external') {
                actRow.appendChild(createExternalLink(act.url, `${act.label} ↗`, { className: 'tc-btn-subtle tc-btn-xs' }));
              } else if (act.type === 'copy') {
                actRow.appendChild(el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs', text: act.label, onClick: () => copyText(act.value, 'Copied URL') }));
              } else if (act.type === 'copy-mcp') {
                actRow.appendChild(el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs', text: act.label, onClick: () => copyText(buildMcpSnippet('bob'), 'Copied MCP JSON') }));
              } else if (act.type === 'open-connect-ai') {
                actRow.appendChild(el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs', text: act.label, onClick: openConnectAiModal }));
              } else if (act.type === 'open-new-project') {
                actRow.appendChild(el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs', text: act.label, onClick: openNewProjectDrawer }));
              }
            }
            box.appendChild(actRow);
          }
        }
        messagesEl.appendChild(box);
      }
      body.scrollTop = body.scrollHeight;
    }

    async function sendPrompt(text) {
      const q = String(text || '').trim();
      if (!q) return;
      state.chatHistory.push({ role: 'user', content: q });
      drawMessages();
      sendBtn.disabled = true;
      try {
        const resp = await api('/api/chat', {
          method: 'POST',
          body: JSON.stringify({ prompt: q, history: state.chatHistory.slice(-6), scenario: state.demoScenario })
        });
        state.chatHistory.push({ role: 'assistant', content: resp.reply, actions: resp.actions || [] });
      } catch (err) {
        state.chatHistory.push({ role: 'assistant', content: `Error: ${err.message}` });
      } finally {
        sendBtn.disabled = false;
        drawMessages();
      }
    }

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const val = input.value;
      input.value = '';
      sendPrompt(val);
    });

    body.append(messagesEl, form);
    drawMessages();
    if (initialPrompt) sendPrompt(initialPrompt);
  });
}

/* 3. NewProjectDrawer (520px) */
function openNewProjectDrawer() {
  openDrawer('new-project', 'Start a new project', 'Provision from Team Catalog or curated IBM Cloud architectures', 520, (body) => {
    const cat = state.catalog || { privateOfferings: [], curatedOfferings: [], teamCatalogUrl: 'https://cloud.ibm.com/admin/catalogs/private' };
    let activeTab = 'team';
    let selectedOffering = null;

    const tabs = el('div', { class: 'tc-tabs' });
    const tabTeam = el('button', { type: 'button', class: 'tc-tab is-active', text: `Team Catalog (${cat.privateOfferings.length})` });
    const tabIbm = el('button', { type: 'button', class: 'tc-tab', text: `Try Ours (IBM Cloud)` });
    tabs.append(tabTeam, tabIbm);

    const content = el('div', { style: 'display:flex;flex-direction:column;gap:0.85rem;' });

    function renderTab() {
      tabTeam.classList.toggle('is-active', activeTab === 'team');
      tabIbm.classList.toggle('is-active', activeTab === 'ibm');
      content.textContent = '';

      if (selectedOffering) {
        const form = el('form', { style: 'display:flex;flex-direction:column;gap:0.75rem;' });
        const nameIn = el('input', { type: 'text', class: 'tc-input', required: true, value: `${selectedOffering.name}-dev` });
        const regIn = el('input', { type: 'text', class: 'tc-input', value: selectedOffering.region || state.me?.region || 'us-south' });
        form.append(
          el('button', { type: 'button', class: 'tc-btn-subtle', style: 'align-self:flex-start;', text: '← Back to offerings', onClick: () => { selectedOffering = null; renderTab(); } }),
          el('div', { class: 'tc-list-box' }, [
            el('strong', { text: selectedOffering.label }),
            el('span', { class: 'tc-muted-sm', text: selectedOffering.description })
          ]),
          el('div', {}, [el('label', { class: 'tc-label', text: 'Project Name' }), nameIn]),
          el('div', {}, [el('label', { class: 'tc-label', text: 'Target Region' }), regIn])
        );
        const varInputs = {};
        for (const v of selectedOffering.variables || []) {
          const inp = el('input', { type: 'text', class: 'tc-input', value: v.default || '' });
          varInputs[v.key] = inp;
          form.appendChild(el('div', {}, [el('label', { class: 'tc-label', text: v.label || v.key }), inp]));
        }
        const submitBtn = el('button', { type: 'submit', class: 'tc-pill-cta', text: 'Create project' });
        form.appendChild(submitBtn);
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          submitBtn.disabled = true;
          try {
            const inputs = {};
            for (const [k, inp] of Object.entries(varInputs)) inputs[k] = inp.value;
            const resp = await api('/api/projects', {
              method: 'POST',
              body: JSON.stringify({
                name: nameIn.value,
                region: regIn.value,
                offeringName: selectedOffering.label,
                catalogId: selectedOffering.catalogId,
                offeringId: selectedOffering.id,
                flavorName: selectedOffering.flavor,
                inputs
              })
            });
            state.projects.unshift(resp.project);
            renderProjects();
            content.textContent = '';
            content.appendChild(
              el('div', { class: 'tc-list-box' }, [
                el('strong', { text: `Created "${resp.project.name}"` }),
                el('span', { class: 'tc-muted-sm', text: `Region: ${resp.project.region} · Status: ${resp.project.statusLabel}` }),
                createExternalLink(resp.project.consoleUrl, 'Open in Console ↗', { className: 'tc-btn-subtle' })
              ])
            );
            showToast('Project created');
          } catch (err) {
            showToast(err.message);
            submitBtn.disabled = false;
          }
        });
        content.appendChild(form);
        return;
      }

      const list = activeTab === 'team' ? cat.privateOfferings : cat.curatedOfferings;
      if (activeTab === 'team' && list.length === 0) {
        content.appendChild(
          el('div', { class: 'tc-list-box' }, [
            el('strong', { text: 'Your Team Catalog is empty' }),
            el('p', { class: 'tc-muted-sm', style: 'margin:0;', text: 'Publish approved Deployable Architectures into your Private Catalog so teammates can launch governed projects in one click.' }),
            el('div', { class: 'tc-btn-group' }, [
              createExternalLink(cat.teamCatalogUrl, 'Manage Team Catalog in Console ↗', { className: 'tc-btn-subtle' }),
              el('button', { type: 'button', class: 'tc-btn-subtle', text: 'Browse Try Ours →', onClick: () => { activeTab = 'ibm'; renderTab(); } })
            ])
          ])
        );
        return;
      }

      for (const item of list) {
        content.appendChild(
          el('div', { class: 'tc-list-box' }, [
            el('div', { style: 'display:flex;justify-content:space-between;gap:0.5rem;align-items:center;' }, [
              el('strong', { text: item.label }),
              el('span', { class: 'tc-badge-new', text: item.costTier || item.flavor || 'Offering' })
            ]),
            el('span', { class: 'tc-muted-sm', text: item.description }),
            el('div', { class: 'tc-btn-group' }, [
              el('button', { type: 'button', class: 'tc-pill-cta tc-btn-sm', text: 'Configure & launch', onClick: () => { selectedOffering = item; renderTab(); } }),
              createExternalLink(item.consoleUrl, 'Catalog docs ↗', { className: 'tc-btn-subtle tc-btn-xs' })
            ])
          ])
        );
      }
    }

    tabTeam.addEventListener('click', () => { activeTab = 'team'; selectedOffering = null; renderTab(); });
    tabIbm.addEventListener('click', () => { activeTab = 'ibm'; selectedOffering = null; renderTab(); });
    body.append(tabs, content);
    renderTab();
  });
}

/* 4. TeamDrawer (440px) */
function openTeamDrawer() {
  openDrawer('team', 'Team Management', 'Backed by additive IAM Access Groups (Users & Admins)', 440, (body) => {
    const admin = isAdmin();
    const listWrap = el('div', { style: 'display:flex;flex-direction:column;gap:0.65rem;' });

    function drawMembers() {
      listWrap.textContent = '';
      const members = state.team?.members || [];
      $('tc-team-count').textContent = String(members.length);
      for (const m of members) {
        const actions = el('div', { class: 'tc-btn-group' });
        if (admin) {
          const nextRole = m.role === 'admin' ? 'user' : 'admin';
          actions.appendChild(
            el('button', {
              type: 'button',
              class: 'tc-btn-subtle tc-btn-xs',
              text: m.role === 'admin' ? 'Demote' : 'Promote',
              onClick: async () => {
                await api(`/api/team/members/${encodeURIComponent(m.iamId)}`, { method: 'PATCH', body: JSON.stringify({ role: nextRole }) });
                state.team = await api('/api/team');
                drawMembers();
                showToast(`Updated ${m.name} to ${nextRole}`);
              }
            })
          );
          actions.appendChild(
            el('button', {
              type: 'button',
              class: 'tc-btn-subtle tc-btn-xs tc-btn-danger',
              text: 'Remove',
              onClick: async () => {
                await api(`/api/team/members/${encodeURIComponent(m.iamId)}`, { method: 'DELETE' });
                state.team = await api('/api/team');
                drawMembers();
                showToast(`Removed ${m.name}`);
              }
            })
          );
        }
        listWrap.appendChild(
          el('div', { class: 'tc-list-box' }, [
            el('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:0.5rem;' }, [
              el('div', {}, [
                el('strong', { style: 'font-size:0.88rem;', text: m.name }),
                el('div', { class: 'tc-muted-sm', text: m.email })
              ]),
              el('span', { class: `tc-state-pill ${m.role === 'admin' ? 'tone-green' : 'tone-neutral'}`, text: m.role === 'admin' ? 'Admin' : 'User' })
            ]),
            admin ? actions : null
          ])
        );
      }
    }

    if (admin) {
      const addBox = el('form', { class: 'tc-list-box' });
      const emailIn = el('input', { type: 'email', class: 'tc-input', placeholder: 'colleague@company.com', required: true });
      const roleSel = el('select', { class: 'tc-select' }, [
        el('option', { value: 'user', text: 'User (standard access)' }),
        el('option', { value: 'admin', text: 'Admin (full governance)' })
      ]);
      const suggestSelect = el('select', { class: 'tc-select' }, [el('option', { value: '', text: 'Or pick from IBM Cloud account users...' })]);
      api('/api/team/account-users').then((res) => {
        for (const u of res.users || []) {
          suggestSelect.appendChild(el('option', { value: u.email, text: `${u.name} (${u.email})` }));
        }
      }).catch(() => {});
      suggestSelect.addEventListener('change', () => {
        if (suggestSelect.value) emailIn.value = suggestSelect.value;
      });
      addBox.append(
        el('strong', { style: 'font-size:0.88rem;', text: 'Add team member' }),
        suggestSelect,
        emailIn,
        roleSel,
        el('div', { class: 'tc-btn-group' }, [
          el('button', { type: 'submit', class: 'tc-pill-cta tc-btn-sm', text: 'Add to team' }),
          createExternalLink('https://cloud.ibm.com/iam/users/invite-users', 'Invite to IBM Cloud ↗', { className: 'tc-btn-subtle tc-btn-xs' })
        ])
      );
      addBox.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await api('/api/team/members', { method: 'POST', body: JSON.stringify({ email: emailIn.value, role: roleSel.value }) });
          state.team = await api('/api/team');
          emailIn.value = '';
          drawMembers();
          showToast('Added member to IAM Access Group');
        } catch (err) {
          showToast(err.message);
        }
      });
      body.appendChild(addBox);
    }

    body.appendChild(listWrap);
    drawMembers();
  });
}

/* 5. SettingsDrawer (Admin-only, 460px — NO light/dark toggle anywhere) */
function openSettingsDrawer() {
  if (!isAdmin()) return;
  openDrawer('settings', 'Console Settings', 'Branding, Light & Dark design tokens, and shared Team Skills', 460, (body) => {
    let tab = 'brand';
    const tabs = el('div', { class: 'tc-tabs' });
    const tBrand = el('button', { type: 'button', class: 'tc-tab is-active', text: 'Brand & Tokens' });
    const tSkills = el('button', { type: 'button', class: 'tc-tab', text: 'Team Skills' });
    tabs.append(tBrand, tSkills);
    const panel = el('div', { style: 'display:flex;flex-direction:column;gap:0.85rem;' });

    function renderBrandTab() {
      const cfg = state.config;
      const titleIn = el('input', { type: 'text', class: 'tc-input', value: cfg.title || 'Team Console', maxlength: 60 });
      const iconSel = el('select', { class: 'tc-select' }, [
        el('option', { value: 'grid', text: '4-Tile Grid (Default)' }),
        el('option', { value: 'compass', text: 'Compass' }),
        el('option', { value: 'shield', text: 'Shield' }),
        el('option', { value: 'spark', text: 'Spark' }),
        el('option', { value: 'custom', text: 'Custom uploaded / URL icon' })
      ]);
      iconSel.value = cfg.brandIcon || 'grid';
      const customIconIn = el('input', { type: 'text', class: 'tc-input', placeholder: 'https://... or upload below', value: cfg.customBrandIconUrl || '' });
      const fileIn = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/svg+xml' });
      fileIn.addEventListener('change', () => {
        const f = fileIn.files?.[0];
        if (!f) return;
        const reader = new FileReader();
        reader.onload = () => {
          customIconIn.value = String(reader.result || '');
          iconSel.value = 'custom';
        };
        reader.readAsDataURL(f);
      });

      const editableTokenKeys = [
        ['--tc-canvas', 'Canvas background'],
        ['--tc-surface', 'Card surface'],
        ['--tc-border', 'Card border'],
        ['--tc-ink-primary', 'Primary text'],
        ['--tc-cta-bg', 'Primary pill CTA'],
        ['--tc-accent-blue', 'Accent blue']
      ];
      const lightInputs = {};
      const darkInputs = {};
      const tokenGrid = el('div', { class: 'tc-list-box' }, [
        el('strong', { style: 'font-size:0.85rem;', text: 'Light & Dark Mode Tokens (auto-follows OS preference)' })
      ]);
      for (const [k, label] of editableTokenKeys) {
        const li = el('input', { type: 'text', class: 'tc-input', value: cfg.tokens.light[k] || '' });
        const di = el('input', { type: 'text', class: 'tc-input', value: cfg.tokens.dark[k] || '' });
        lightInputs[k] = li;
        darkInputs[k] = di;
        tokenGrid.appendChild(
          el('div', { style: 'display:grid;grid-template-columns:1fr 1fr;gap:0.4rem;' }, [
            el('div', {}, [el('label', { class: 'tc-muted-sm', text: `${label} (Light)` }), li]),
            el('div', {}, [el('label', { class: 'tc-muted-sm', text: `${label} (Dark)` }), di])
          ])
        );
      }

      const radiusCardIn = el('input', { type: 'text', class: 'tc-input', value: cfg.tokens.shared['--tc-radius-card'] || '20px' });
      const radiusTileIn = el('input', { type: 'text', class: 'tc-input', value: cfg.tokens.shared['--tc-radius-tile'] || '16px' });

      const saveBtn = el('button', {
        type: 'button',
        class: 'tc-pill-cta',
        text: 'Save branding & tokens',
        onClick: async () => {
          const nextTokens = structuredClone(cfg.tokens);
          for (const [k, inp] of Object.entries(lightInputs)) nextTokens.light[k] = inp.value;
          for (const [k, inp] of Object.entries(darkInputs)) nextTokens.dark[k] = inp.value;
          nextTokens.shared['--tc-radius-card'] = radiusCardIn.value;
          nextTokens.shared['--tc-radius-tile'] = radiusTileIn.value;
          await saveConfigPatch({
            title: titleIn.value,
            brandIcon: iconSel.value,
            customBrandIconUrl: customIconIn.value,
            tokens: nextTokens
          });
        }
      });

      const resetBtn = el('button', {
        type: 'button',
        class: 'tc-btn-subtle',
        text: 'Reset defaults',
        onClick: () => saveConfigPatch({ title: 'Team Console', brandIcon: 'grid', customBrandIconUrl: '', tokens: { light: state.me.defaultTokens.light, dark: state.me.defaultTokens.dark, shared: state.me.defaultTokens.shared } })
      });

      panel.append(
        el('div', {}, [el('label', { class: 'tc-label', text: 'Console Title (updates header & browser tab)' }), titleIn]),
        el('div', {}, [el('label', { class: 'tc-label', text: 'Brand Icon' }), iconSel]),
        el('div', {}, [el('label', { class: 'tc-label', text: 'Custom Icon URL / Upload' }), customIconIn, fileIn]),
        tokenGrid,
        el('div', { style: 'display:grid;grid-template-columns:1fr 1fr;gap:0.5rem;' }, [
          el('div', {}, [el('label', { class: 'tc-label', text: 'Card Radius' }), radiusCardIn]),
          el('div', {}, [el('label', { class: 'tc-label', text: 'Tile Radius' }), radiusTileIn])
        ]),
        el('div', { class: 'tc-btn-group' }, [saveBtn, resetBtn])
      );
    }

    async function renderSkillsTab() {
      const skillsData = await api('/api/skills');
      state.skills = skillsData.skills || [];
      const nameIn = el('input', { type: 'text', class: 'tc-input', placeholder: 'new-skill-name (lowercase-hyphens)' });
      const contentArea = el('textarea', { class: 'tc-textarea', rows: 10, placeholder: '---\nname: my-skill\ndescription: When to apply this skill\n---\n\n# Guidelines' });

      const selector = el('select', { class: 'tc-select' }, [
        el('option', { value: '', text: '+ Create new Team Skill...' }),
        ...state.skills.map((s) => el('option', { value: s.name, text: s.name }))
      ]);

      selector.addEventListener('change', async () => {
        if (!selector.value) {
          nameIn.value = '';
          nameIn.disabled = false;
          contentArea.value = '';
          return;
        }
        const sk = await api(`/api/skills/${encodeURIComponent(selector.value)}`);
        nameIn.value = sk.name;
        nameIn.disabled = true;
        contentArea.value = sk.content;
      });

      const saveSkillBtn = el('button', {
        type: 'button',
        class: 'tc-pill-cta tc-btn-sm',
        text: 'Save SKILL.md',
        onClick: async () => {
          try {
            await api(`/api/skills/${encodeURIComponent(nameIn.value)}`, {
              method: 'PUT',
              body: JSON.stringify({ content: contentArea.value })
            });
            showToast(`Saved skill ${nameIn.value}`);
            renderPanel();
          } catch (err) {
            showToast(err.message);
          }
        }
      });

      const delSkillBtn = el('button', {
        type: 'button',
        class: 'tc-btn-subtle tc-btn-sm tc-btn-danger',
        text: 'Delete skill',
        onClick: async () => {
          if (!selector.value) return;
          await api(`/api/skills/${encodeURIComponent(selector.value)}`, { method: 'DELETE' });
          showToast(`Deleted skill ${selector.value}`);
          renderPanel();
        }
      });

      panel.append(
        el('div', {}, [el('label', { class: 'tc-label', text: 'Select or create Team Skill' }), selector]),
        el('div', {}, [el('label', { class: 'tc-label', text: 'Skill Folder Name' }), nameIn]),
        el('div', {}, [el('label', { class: 'tc-label', text: 'SKILL.md Markdown' }), contentArea]),
        el('div', { class: 'tc-btn-group' }, [saveSkillBtn, delSkillBtn])
      );
    }

    function renderPanel() {
      tBrand.classList.toggle('is-active', tab === 'brand');
      tSkills.classList.toggle('is-active', tab === 'skills');
      panel.textContent = '';
      if (tab === 'brand') renderBrandTab();
      else renderSkillsTab().catch((e) => showToast(e.message));
    }

    tBrand.addEventListener('click', () => { tab = 'brand'; renderPanel(); });
    tSkills.addEventListener('click', () => { tab = 'skills'; renderPanel(); });
    body.append(tabs, panel);
    renderPanel();
  });
}

/* 6. ConnectAiModal */
function buildMcpSnippet(client) {
  const mcpUrl = state.me?.mcpUrl || `${window.location.origin}/mcp`;
  const authNote = state.me?.demoMode ? 'Bearer demo-local-token' : 'Bearer <YOUR_MCP_API_TOKEN>';
  if (client === 'claude') {
    return JSON.stringify({
      mcpServers: {
        'team-console': {
          type: 'http',
          url: mcpUrl,
          headers: { Authorization: authNote }
        }
      }
    }, null, 2);
  }
  if (client === 'cursor') {
    return JSON.stringify({
      mcpServers: {
        'team-console': {
          url: mcpUrl,
          headers: { Authorization: authNote }
        }
      }
    }, null, 2);
  }
  return JSON.stringify({
    mcpServers: {
      'team-console': {
        type: 'streamable-http',
        url: mcpUrl,
        headers: { Authorization: authNote }
      }
    }
  }, null, 2);
}

function openConnectAiModal() {
  openModal('connect-ai', 'Connect AI', 'Sync IBM Bob, Claude Code/Desktop, or Cursor with live projects & Team Skills', (body) => {
    let client = 'bob';
    const tabs = el('div', { class: 'tc-tabs' });
    const tBob = el('button', { type: 'button', class: 'tc-tab is-active', text: 'IBM Bob' });
    const tClaude = el('button', { type: 'button', class: 'tc-tab', text: 'Claude Code / Desktop' });
    const tCursor = el('button', { type: 'button', class: 'tc-tab', text: 'Cursor' });
    tabs.append(tBob, tClaude, tCursor);

    const pre = el('pre', { class: 'tc-code-pre' });
    const bundleUrl = state.me?.skillsBundleUrl || `${window.location.origin}/api/skills/bundle.zip`;
    const curlCmd = `mkdir -p .bob/skills && curl -sSL "${bundleUrl}" -o /tmp/team-skills.zip && unzip -o /tmp/team-skills.zip -d .bob/skills`;

    function draw() {
      tBob.classList.toggle('is-active', client === 'bob');
      tClaude.classList.toggle('is-active', client === 'claude');
      tCursor.classList.toggle('is-active', client === 'cursor');
      pre.textContent = buildMcpSnippet(client);
    }

    tBob.addEventListener('click', () => { client = 'bob'; draw(); });
    tClaude.addEventListener('click', () => { client = 'claude'; draw(); });
    tCursor.addEventListener('click', () => { client = 'cursor'; draw(); });
    draw();

    body.append(
      tabs,
      pre,
      el('div', { class: 'tc-btn-group' }, [
        el('button', { type: 'button', class: 'tc-pill-cta tc-btn-sm', text: 'Copy MCP JSON', onClick: () => copyText(pre.textContent, 'Copied MCP config') }),
        el('a', { href: bundleUrl, class: 'tc-btn-subtle', text: 'Download Skills (.zip)', download: 'team-skills-bundle.zip' })
      ]),
      el('div', {}, [
        el('label', { class: 'tc-label', text: 'Sync Team Skills into .bob/skills/' }),
        el('pre', { class: 'tc-code-pre', text: curlCmd }),
        el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs', style: 'margin-top:0.45rem;', text: 'Copy curl command', onClick: () => copyText(curlCmd, 'Copied sync script') })
      ])
    );

    if (isAdmin()) {
      const tokenWrap = el('div', { class: 'tc-list-box' });
      const labelIn = el('input', { type: 'text', class: 'tc-input', placeholder: 'Agent label (e.g. IBM Bob Laptop)' });
      const ttlSel = el('select', { class: 'tc-select' }, [
        el('option', { value: '7', text: '7 days' }),
        el('option', { value: '30', selected: true, text: '30 days' }),
        el('option', { value: '90', text: '90 days' })
      ]);
      const createdBanner = el('div', { class: 'tc-list-box', hidden: true });
      const listEl = el('div', { style: 'display:flex;flex-direction:column;gap:0.4rem;' });

      async function refreshTokens() {
        const res = await api('/api/mcp-tokens');
        listEl.textContent = '';
        for (const t of res.tokens || []) {
          listEl.appendChild(
            el('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:0.5rem;' }, [
              el('span', { class: 'tc-muted-sm', text: `${t.label} (${t.prefix}) · ${t.active ? 'Active' : 'Revoked'}` }),
              t.active
                ? el('button', {
                    type: 'button',
                    class: 'tc-btn-subtle tc-btn-xs tc-btn-danger',
                    text: 'Revoke',
                    onClick: async () => {
                      await api(`/api/mcp-tokens/${encodeURIComponent(t.id)}`, { method: 'DELETE' });
                      await refreshTokens();
                      showToast('Revoked MCP token');
                    }
                  })
                : null
            ])
          );
        }
      }

      const mintBtn = el('button', {
        type: 'button',
        class: 'tc-btn-subtle tc-btn-xs',
        text: 'Create scoped read-only MCP token',
        onClick: async () => {
          try {
            const minted = await api('/api/mcp-tokens', {
              method: 'POST',
              body: JSON.stringify({ label: labelIn.value, ttlDays: Number(ttlSel.value) })
            });
            labelIn.value = '';
            createdBanner.textContent = '';
            createdBanner.hidden = false;
            createdBanner.append(
              el('strong', { style: 'font-size:0.8rem;', text: 'Copy this scoped token now (shown once):' }),
              el('pre', { class: 'tc-code-pre', text: minted.token }),
              el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs', text: 'Copy token', onClick: () => copyText(minted.token, 'Copied MCP token') })
            );
            await refreshTokens();
          } catch (err) {
            showToast(err.message);
          }
        }
      });

      tokenWrap.append(
        el('strong', { style: 'font-size:0.85rem;', text: 'Scoped Read-Only MCP Tokens (Admin)' }),
        el('div', { style: 'display:grid;grid-template-columns:1.4fr 0.8fr;gap:0.4rem;' }, [labelIn, ttlSel]),
        mintBtn,
        createdBanner,
        listEl
      );
      body.appendChild(tokenWrap);
      refreshTokens().catch(() => {});
    }
  });
}

function openAddAppModal() {
  openModal('add-app', 'Add app to launcher', 'Pick a Recommended IBM SaaS app or add a custom link', (body) => {
    const picks = state.me?.recommendedSaas || [];
    const pickGrid = el('div', { style: 'display:flex;flex-direction:column;gap:0.5rem;' });
    pickGrid.appendChild(el('strong', { style: 'font-size:0.85rem;', text: 'Recommended IBM SaaS' }));
    for (const s of picks) {
      pickGrid.appendChild(
        el('div', { class: 'tc-list-box', style: 'flex-direction:row;align-items:center;justify-content:space-between;' }, [
          el('div', {}, [
            el('strong', { style: 'font-size:0.86rem;', text: s.name }),
            el('div', { class: 'tc-muted-sm', text: s.description })
          ]),
          el('button', {
            type: 'button',
            class: 'tc-btn-subtle tc-btn-xs',
            text: '+ Add',
            onClick: async () => {
              await saveConfigPatch({ apps: [...state.config.apps, s] });
              closeOverlays();
            }
          })
        ])
      );
    }

    const customForm = el('form', { class: 'tc-list-box' });
    const nameIn = el('input', { type: 'text', class: 'tc-input', placeholder: 'App name', required: true });
    const descIn = el('input', { type: 'text', class: 'tc-input', placeholder: 'Short description' });
    const urlIn = el('input', { type: 'url', class: 'tc-input', placeholder: 'https://...', required: true });
    const badgeIn = el('input', { type: 'text', class: 'tc-input', placeholder: 'Optional badge (e.g. New)' });
    customForm.append(
      el('strong', { style: 'font-size:0.85rem;', text: 'Custom app' }),
      nameIn,
      descIn,
      urlIn,
      badgeIn,
      el('button', { type: 'submit', class: 'tc-pill-cta tc-btn-sm', text: 'Add custom app' })
    );
    customForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await saveConfigPatch({
          apps: [
            ...state.config.apps,
            { id: `custom-${Date.now()}`, name: nameIn.value, description: descIn.value, url: urlIn.value, icon: 'paver', badge: badgeIn.value }
          ]
        });
        closeOverlays();
      } catch (err) {
        showToast(err.message);
      }
    });

    body.append(pickGrid, customForm);
  });
}

function openEditShortcutsModal() {
  openModal('edit-shortcuts', 'Edit Shortcuts', 'Configure shortcut pills and Admin-only visibility', (body) => {
    let draft = structuredClone(state.config.shortcuts || []);
    const listWrap = el('div', { style: 'display:flex;flex-direction:column;gap:0.55rem;' });

    function draw() {
      listWrap.textContent = '';
      draft.forEach((sc, idx) => {
        const lbl = el('input', { type: 'text', class: 'tc-input', value: sc.label });
        const url = el('input', { type: 'url', class: 'tc-input', value: sc.url });
        const chk = el('input', { type: 'checkbox' });
        chk.checked = Boolean(sc.adminOnly);
        lbl.addEventListener('input', () => { sc.label = lbl.value; });
        url.addEventListener('input', () => { sc.url = url.value; });
        chk.addEventListener('change', () => { sc.adminOnly = chk.checked; });

        listWrap.appendChild(
          el('div', { class: 'tc-list-box' }, [
            el('div', { style: 'display:grid;grid-template-columns:1fr 1.4fr;gap:0.4rem;' }, [lbl, url]),
            el('div', { style: 'display:flex;justify-content:space-between;align-items:center;' }, [
              el('label', { class: 'tc-muted-sm', style: 'display:inline-flex;align-items:center;gap:0.4rem;' }, [chk, document.createTextNode('Admin-only')]),
              el('button', { type: 'button', class: 'tc-btn-subtle tc-btn-xs tc-btn-danger', text: 'Remove', onClick: () => { draft.splice(idx, 1); draw(); } })
            ])
          ])
        );
      });
    }
    draw();

    body.append(
      listWrap,
      el('div', { class: 'tc-btn-group' }, [
        el('button', {
          type: 'button',
          class: 'tc-btn-subtle',
          text: '+ Add shortcut',
          onClick: () => { draft.push({ id: `sc-${Date.now()}`, label: 'New link', url: 'https://cloud.ibm.com', adminOnly: false }); draw(); }
        }),
        el('button', {
          type: 'button',
          class: 'tc-pill-cta tc-btn-sm',
          text: 'Save shortcuts',
          onClick: async () => { await saveConfigPatch({ shortcuts: draft }); closeOverlays(); }
        })
      ])
    );
  });
}

/* Rich text Team Notes editor */
function setupNotesEditor() {
  const editBtn = $('tc-notes-edit-btn');
  const cancelBtn = $('tc-notes-cancel-btn');
  const form = $('tc-notes-editor');
  const view = $('tc-notes-view');
  const titleIn = $('tc-notes-title-input');
  const area = $('tc-notes-textarea');
  const autoLabel = $('tc-notes-autosave');
  let saveTimer = null;

  async function persistNotes(silent = false) {
    const saved = await api('/api/notes', {
      method: 'PUT',
      body: JSON.stringify({ title: titleIn.value, markdown: area.value })
    });
    state.notes = saved;
    renderNotes();
    autoLabel.textContent = `Saved · ${formatRelativeTime(saved.updatedAt)}`;
    if (!silent) showToast('Team Notes saved');
  }

  editBtn.addEventListener('click', () => {
    state.notesEditing = !state.notesEditing;
    if (state.notesEditing) {
      titleIn.value = state.notes?.title || '';
      area.value = state.notes?.markdown || '';
      view.hidden = true;
      form.hidden = false;
      editBtn.textContent = 'Close';
    } else {
      view.hidden = false;
      form.hidden = true;
      editBtn.textContent = 'Edit';
    }
  });

  cancelBtn.addEventListener('click', () => {
    state.notesEditing = false;
    view.hidden = false;
    form.hidden = true;
    editBtn.textContent = 'Edit';
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    await persistNotes(false);
    state.notesEditing = false;
    view.hidden = false;
    form.hidden = true;
    editBtn.textContent = 'Edit';
  });

  const scheduleAutosave = () => {
    autoLabel.textContent = 'Saving...';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      persistNotes(true).catch(() => { autoLabel.textContent = 'Save failed'; });
    }, 900);
  };
  titleIn.addEventListener('input', scheduleAutosave);
  area.addEventListener('input', scheduleAutosave);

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
      area.focus();
      scheduleAutosave();
    });
  });
}

async function loadWorkspace() {
  const [me, config, notes, status, projectsResp, catalog, team] = await Promise.all([
    api('/api/me'),
    api('/api/config'),
    api('/api/notes'),
    api(`/api/status?scenario=${encodeURIComponent(state.demoScenario)}`),
    api('/api/projects'),
    api('/api/catalog'),
    api('/api/team')
  ]);
  state.me = me;
  state.config = config;
  state.notes = notes;
  state.status = status;
  state.projects = projectsResp.projects || [];
  state.catalog = catalog;
  state.team = team;
  renderAll();
}

function wireEvents() {
  $('tc-icon-team').innerHTML = UI_ICONS.team;
  $('tc-icon-connect').innerHTML = UI_ICONS.connect;
  $('tc-icon-settings').innerHTML = UI_ICONS.settings;
  $('tc-icon-spark').innerHTML = UI_ICONS.spark;

  $('tc-hero-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('tc-hero-input');
    const q = input.value.trim();
    if (!q) return;
    input.value = '';
    openChatDrawer(q);
  });

  $('tc-hero-chips').querySelectorAll('.tc-suggest-chip').forEach((btn) => {
    btn.addEventListener('click', () => openChatDrawer(btn.getAttribute('data-prompt')));
  });

  $('tc-role-chip').addEventListener('click', async () => {
    if (!state.me?.demoMode) return;
    const nextRole = isAdmin() ? 'user' : 'admin';
    await api('/api/demo/role', { method: 'POST', body: JSON.stringify({ role: nextRole }) });
    await loadWorkspace();
    showToast(`Switched demo role to ${nextRole === 'admin' ? 'Admin' : 'User'}`);
  });

  $('tc-demo-scenario-btn').addEventListener('click', async () => {
    if (!state.me?.demoMode) return;
    state.demoScenario = state.demoScenario === 'alerts' ? 'healthy' : 'alerts';
    state.status = await api(`/api/status?scenario=${encodeURIComponent(state.demoScenario)}`);
    renderStatusPulse();
  });

  $('tc-btn-team').addEventListener('click', openTeamDrawer);
  $('tc-btn-connect-ai').addEventListener('click', openConnectAiModal);
  $('tc-btn-settings').addEventListener('click', openSettingsDrawer);
  $('tc-btn-new-project').addEventListener('click', openNewProjectDrawer);
  $('tc-btn-edit-apps').addEventListener('click', () => {
    state.editAppsMode = !state.editAppsMode;
    renderApps();
  });
  $('tc-btn-add-app').addEventListener('click', openAddAppModal);
  $('tc-btn-edit-shortcuts').addEventListener('click', openEditShortcutsModal);

  $('tc-drawer-close').addEventListener('click', closeOverlays);
  $('tc-modal-close').addEventListener('click', closeOverlays);
  $('tc-backdrop').addEventListener('click', closeOverlays);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeOverlays();
  });

  setupNotesEditor();
}

wireEvents();
loadWorkspace().catch((err) => {
  showToast(err.message || 'Failed to load workspace');
});
