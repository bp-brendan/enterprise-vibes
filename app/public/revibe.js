(() => {
  // Placeholder until the IBM Cloud catalog tile has its final URL; keep it in this one place.
  const CATALOG_URL = 'https://cloud.ibm.com/catalog?search=Enterprise%20Vibes%20Clubhouse';
  const TOKEN_PATTERN = /^[A-Za-z0-9_.-]{8,2048}$/;

  const $ = (id) => document.getElementById(id);
  const els = {
    loading: $('revibeLoading'),
    error: $('revibeError'),
    errorTitle: $('revibeErrorTitle'),
    errorText: $('revibeErrorText'),
    content: $('revibeContent'),
    label: $('revibeLabel'),
    updated: $('revibeUpdated'),
    openSite: $('revibeOpenSite'),
    download: $('revibeDownload'),
    frame: $('revibeFrame'),
    files: $('revibeFiles'),
    fileCount: $('revibeFileCount'),
    code: $('revibeCode'),
    codeText: $('revibeCodeText'),
    codeLabel: $('revibeCodeLabel'),
    catalogLink: $('revibeCatalogLink'),
    main: $('revibeMain')
  };

  els.catalogLink.href = CATALOG_URL;

  // Get your own Clubhouse: the catalog, or a ready-made note for whoever looks after AI or IBM Cloud.
  const getOwnMessage = $('getOwnMessage');
  $('getOwnCatalogLink').href = CATALOG_URL;
  $('emailGetOwnLink').href = `mailto:?subject=${encodeURIComponent('Could I get my own Enterprise Vibes Clubhouse?')}&body=${encodeURIComponent(getOwnMessage.textContent)}`;
  $('copyGetOwnBtn').addEventListener('click', async () => {
    const note = $('getOwnCopied');
    try {
      await navigator.clipboard.writeText(getOwnMessage.textContent);
      note.textContent = 'Copied.';
    } catch {
      note.textContent = 'Select the message and copy it.';
    }
  });

  function showError(title, text) {
    els.loading.classList.add('hidden');
    els.content.classList.add('hidden');
    els.errorTitle.textContent = title;
    els.errorText.textContent = text;
    els.error.classList.remove('hidden');
    document.title = 'Link unavailable — Enterprise Vibes Clubhouse';
  }

  function readToken() {
    const m = /^\/revibe\/([^/]+)\/?$/.exec(window.location.pathname);
    if (!m) return null;
    let token;
    try {
      token = decodeURIComponent(m[1]);
    } catch {
      return null;
    }
    return TOKEN_PATTERN.test(token) ? token : null;
  }

  function formatSize(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  }

  function safeHttpUrl(value) {
    try {
      const u = new URL(String(value), window.location.href);
      return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
    } catch {
      return null;
    }
  }

  function render(data, token) {
    const label = typeof data.label === 'string' && data.label.trim() ? data.label.trim() : 'Shared site';
    els.label.textContent = label;
    document.title = `${label} · Revibe — Enterprise Vibes Clubhouse`;

    const updated = data.updatedAt ? new Date(data.updatedAt) : null;
    els.updated.textContent =
      updated && !Number.isNaN(updated.getTime())
        ? `Updated ${updated.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`
        : '';

    const siteUrl = safeHttpUrl(data.siteUrl);
    if (siteUrl) {
      els.frame.src = siteUrl;
      els.frame.title = `${label} (shared site preview)`;
      els.openSite.href = siteUrl;
    } else {
      els.openSite.classList.add('hidden');
    }
    els.download.href = `/api/public/revibe/${encodeURIComponent(token)}/bundle.zip`;

    const files = Array.isArray(data.files) ? data.files : [];
    const contents = data.contents && typeof data.contents === 'object' ? data.contents : {};
    els.fileCount.textContent = `${files.length} file${files.length === 1 ? '' : 's'}`;

    const buttons = [];
    function selectFile(file) {
      for (const b of buttons) b.setAttribute('aria-pressed', b.dataset.path === file.path ? 'true' : 'false');
      els.codeLabel.textContent = `Source of ${file.path} (read-only)`;
      const text = Object.prototype.hasOwnProperty.call(contents, file.path) ? contents[file.path] : null;
      if (typeof text === 'string') {
        els.codeText.textContent = text;
      } else {
        els.codeText.textContent = `/* ${file.path} is a binary file (${formatSize(file.size)}), so it isn't shown here. It's included in the bundle download. */`;
      }
      els.code.scrollTop = 0;
      els.code.scrollLeft = 0;
    }

    els.files.replaceChildren();
    for (const file of files) {
      if (!file || typeof file.path !== 'string') continue;
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'revibe-file-btn';
      btn.dataset.path = file.path;
      btn.setAttribute('aria-pressed', 'false');
      btn.textContent = file.path;
      btn.title = `${file.path} · ${formatSize(file.size)}${file.editable ? '' : ' · binary'}`;
      btn.addEventListener('click', () => selectFile(file));
      li.appendChild(btn);
      els.files.appendChild(li);
      buttons.push(btn);
    }

    const first = files.find((f) => f && f.path === 'index.html') || files.find((f) => f && f.editable) || files[0];
    if (first) {
      selectFile(first);
    } else {
      els.codeText.textContent = 'This site has no files to show.';
    }

    els.loading.classList.add('hidden');
    els.error.classList.add('hidden');
    els.content.classList.remove('hidden');
  }

  async function load() {
    const token = readToken();
    if (!token) {
      showError(
        "This link isn't working",
        'The Revibe link looks incomplete. Check that you copied the whole link, or ask the person who shared it to send it again.'
      );
      return;
    }
    let res;
    try {
      res = await fetch(`/api/public/revibe/${encodeURIComponent(token)}`, {
        credentials: 'omit',
        headers: { Accept: 'application/json' }
      });
    } catch {
      showError(
        "We couldn't reach the Clubhouse",
        'Check your internet connection and reload the page. If the Clubhouse has been asleep, the first try can take 10–20 seconds.'
      );
      return;
    }
    if (res.status === 404 || res.status === 403 || res.status === 410) {
      showError(
        'This Revibe link has expired or was turned off',
        'Share links stop working when they expire or when the owner revokes them. Ask the person who shared it for a new link.'
      );
      return;
    }
    if (!res.ok) {
      showError(
        'Something went wrong',
        "The Clubhouse couldn't load this Revibe right now. Wait a moment and reload the page."
      );
      return;
    }
    let data;
    try {
      data = await res.json();
    } catch {
      showError('Something went wrong', "The Clubhouse sent a response we couldn't read. Reload the page to try again.");
      return;
    }
    render(data || {}, token);
  }

  load();
})();
