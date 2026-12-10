import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { getMimeType, isTextExtension, sanitizeRelativePath } from './zip.js';

const MAX_VERSIONS = 15;

export function resolveInitialHtml(rawSnippet) {
  const trimmed = String(rawSnippet || '').trim();
  if (!trimmed) {
    return STARTER_HTML;
  }
  if (/^\s*(?:<!doctype\s+html|<html\b)/i.test(trimmed)) {
    return trimmed;
  }
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Enterprise Vibes Clubhouse — Hosted Page</title>
</head>
<body>
${trimmed}
</body>
</html>
`;
}

export const STARTER_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Enterprise Vibes Clubhouse — Starter Site</title>
  <style>
    :root {
      --bg: #161616;
      --surface: #262626;
      --border: #393939;
      --text: #f4f4f4;
      --muted: #c6c6c6;
      --blue: #0f62fe;
      --purple: #a56eff;
      --green: #42be65;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      font-family: 'IBM Plex Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      background: radial-gradient(circle at top right, #001d6c 0%, var(--bg) 52%);
      color: var(--text);
      display: grid;
      place-items: center;
      padding: 2rem;
    }
    .card {
      width: min(760px, 100%);
      background: rgba(38, 38, 38, 0.92);
      border: 1px solid var(--border);
      border-top: 3px solid var(--blue);
      padding: 2.5rem;
    }
    .eyebrow {
      font-size: 0.75rem;
      letter-spacing: 0.1em;
      text-transform: uppercase;
      color: var(--purple);
      font-weight: 600;
      margin-bottom: 0.75rem;
    }
    h1 {
      margin: 0 0 0.75rem;
      font-size: clamp(1.75rem, 3vw, 2.5rem);
      font-weight: 600;
      line-height: 1.15;
    }
    p {
      margin: 0 0 1.5rem;
      color: var(--muted);
      line-height: 1.6;
    }
    .badges {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      margin-bottom: 1.75rem;
    }
    .badge {
      padding: 0.35rem 0.65rem;
      background: #161616;
      border: 1px solid var(--border);
      font-size: 0.8rem;
      color: var(--text);
    }
    .badge strong { color: var(--green); }
    .cta-row {
      display: flex;
      gap: 0.75rem;
      flex-wrap: wrap;
    }
    button {
      border: 0;
      background: var(--blue);
      color: #fff;
      padding: 0.85rem 1.25rem;
      font-size: 0.9rem;
      font-weight: 500;
      cursor: pointer;
    }
    button:hover { background: #0353e9; }
    .counter {
      padding: 0.85rem 1rem;
      background: #161616;
      border: 1px solid var(--border);
      font-family: 'IBM Plex Mono', monospace;
      font-size: 0.85rem;
    }
  </style>
</head>
<body>
  <main class="card">
    <div class="eyebrow">IBM Cloud · Code Engine + COS Lite + watsonx.ai</div>
    <h1>Welcome to Enterprise Vibes Clubhouse</h1>
    <p>
      This live page is hosted from your Enterprise Vibes Clubhouse workspace. Drag and drop any
      <code>.html</code> file or <code>.zip</code> bundle into the Studio, edit code directly,
      or ask IBM watsonx.ai Granite to restyle and extend this page in seconds.
    </p>
    <div class="badges">
      <span class="badge"><strong>●</strong> Trusted Profile IAM</span>
      <span class="badge"><strong>●</strong> App ID Single-User Lock</span>
      <span class="badge"><strong>●</strong> Context-Based Restrictions</span>
      <span class="badge"><strong>●</strong> $0/mo Free-Tier Stack</span>
    </div>
    <div class="cta-row">
      <button id="pulseBtn" type="button">Test Interactive Script</button>
      <div class="counter" id="status">Interactive state: 0 clicks</div>
    </div>
  </main>
  <script>
    let clicks = 0;
    document.getElementById('pulseBtn').addEventListener('click', () => {
      clicks += 1;
      document.getElementById('status').textContent = 'Interactive state: ' + clicks + ' click' + (clicks === 1 ? '' : 's');
    });
  </script>
</body>
</html>
`;

function decodeXmlEntities(str) {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function parseListObjectsXml(xml) {
  const keys = [];
  const keyMatches = xml.matchAll(/<Key>([\s\S]*?)<\/Key>/g);
  for (const match of keyMatches) {
    keys.push(decodeXmlEntities(match[1]));
  }
  const truncated = /<IsTruncated>true<\/IsTruncated>/i.test(xml);
  const nextTokenMatch = xml.match(/<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/);
  const nextContinuationToken = nextTokenMatch ? decodeXmlEntities(nextTokenMatch[1]) : null;
  return { keys, truncated, nextContinuationToken };
}

class LocalBackend {
  constructor(baseDir) {
    this.baseDir = baseDir;
  }

  _resolve(key) {
    const clean = key.replace(/^\/+/, '');
    const resolved = path.resolve(this.baseDir, clean);
    if (!resolved.startsWith(this.baseDir + path.sep) && resolved !== this.baseDir) {
      throw new Error(`Unsafe storage key: ${key}`);
    }
    return resolved;
  }

  async getObject(key) {
    try {
      return await fs.readFile(this._resolve(key));
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
  }

  async putObject(key, buffer) {
    const target = this._resolve(key);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, buffer);
  }

  async deleteObject(key) {
    try {
      await fs.unlink(this._resolve(key));
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
  }

  async listKeys(prefix) {
    const cleanPrefix = prefix.replace(/^\/+/, '');
    const results = [];
    const baseDir = this.baseDir;

    async function walk(dir) {
      let entries;
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch (err) {
        if (err.code === 'ENOENT') return;
        throw err;
      }
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(full);
        } else if (entry.isFile()) {
          const rel = path.relative(baseDir, full).split(path.sep).join('/');
          if (rel.startsWith(cleanPrefix)) {
            results.push(rel);
          }
        }
      }
    }

    await walk(baseDir);
    return results.sort();
  }
}

class CosBackend {
  constructor(config, iamClient, fetchImpl = globalThis.fetch) {
    this.endpoint = config.cosEndpoint;
    this.bucket = config.cosBucket;
    this.instanceId = config.cosInstanceId;
    this.iamClient = iamClient;
    this.fetchImpl = fetchImpl;
  }

  _objectUrl(key) {
    const encodedKey = key
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');
    return `${this.endpoint}/${encodeURIComponent(this.bucket)}/${encodedKey}`;
  }

  async _headers(extra = {}) {
    const token = await this.iamClient.getAccessToken();
    const headers = {
      Authorization: `Bearer ${token}`,
      ...extra
    };
    if (this.instanceId) {
      headers['ibm-service-instance-id'] = this.instanceId;
    }
    return headers;
  }

  async getObject(key) {
    const res = await this.fetchImpl(this._objectUrl(key), {
      method: 'GET',
      headers: await this._headers()
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`COS GET ${key} failed (${res.status}): ${await res.text()}`);
    }
    const arr = await res.arrayBuffer();
    return Buffer.from(arr);
  }

  async putObject(key, buffer, contentType = 'application/octet-stream') {
    const res = await this.fetchImpl(this._objectUrl(key), {
      method: 'PUT',
      headers: await this._headers({ 'Content-Type': contentType }),
      body: buffer
    });
    if (!res.ok) {
      throw new Error(`COS PUT ${key} failed (${res.status}): ${await res.text()}`);
    }
  }

  async deleteObject(key) {
    const res = await this.fetchImpl(this._objectUrl(key), {
      method: 'DELETE',
      headers: await this._headers()
    });
    if (!res.ok && res.status !== 404) {
      throw new Error(`COS DELETE ${key} failed (${res.status}): ${await res.text()}`);
    }
  }

  async listKeys(prefix) {
    const keys = [];
    let continuationToken = null;
    do {
      const qs = new URLSearchParams({
        'list-type': '2',
        prefix
      });
      if (continuationToken) {
        qs.set('continuation-token', continuationToken);
      }
      const res = await this.fetchImpl(`${this.endpoint}/${encodeURIComponent(this.bucket)}?${qs.toString()}`, {
        method: 'GET',
        headers: await this._headers()
      });
      if (!res.ok) {
        throw new Error(`COS ListObjectsV2 failed (${res.status}): ${await res.text()}`);
      }
      const xml = await res.text();
      const parsed = parseListObjectsXml(xml);
      keys.push(...parsed.keys);
      continuationToken = parsed.truncated ? parsed.nextContinuationToken : null;
    } while (continuationToken);
    return keys.sort();
  }
}

export function createStorage(config, { iamClient, fetchImpl = globalThis.fetch } = {}) {
  const useCos = config.storageMode === 'cos' && Boolean(config.cosBucket);
  const backend = useCos
    ? new CosBackend(config, iamClient, fetchImpl)
    : new LocalBackend(config.localDataDir);

  async function readJson(key, fallback = null) {
    const buf = await backend.getObject(key);
    if (!buf) return fallback;
    try {
      return JSON.parse(buf.toString('utf8'));
    } catch {
      return fallback;
    }
  }

  async function writeJson(key, obj) {
    const buf = Buffer.from(JSON.stringify(obj, null, 2), 'utf8');
    await backend.putObject(key, buf, 'application/json; charset=utf-8');
  }

  function getInitialHtml() {
    return resolveInitialHtml(config.initialHtml);
  }

  async function ensureInitialized() {
    const manifest = await readJson('_meta/manifest.json', null);
    if (manifest && Array.isArray(manifest.files) && manifest.files.length > 0) {
      return manifest;
    }
    const hasCustomInitial = Boolean(config.initialHtml && config.initialHtml.trim());
    const starterMap = new Map([['index.html', Buffer.from(getInitialHtml(), 'utf8')]]);
    return saveSiteFiles(starterMap, {
      source: hasCustomInitial ? 'catalog-initial-html' : 'starter',
      summary: hasCustomInitial
        ? 'Initial HTML/CSS deployed from catalog input'
        : 'Initial Enterprise Vibes starter site'
    });
  }

  async function getManifest() {
    return ensureInitialized();
  }

  async function getLiveFile(relPath) {
    await ensureInitialized();
    const safePath = sanitizeRelativePath(relPath);
    return backend.getObject(`live/${safePath}`);
  }

  async function getAllLiveFiles() {
    const manifest = await ensureInitialized();
    const fileMap = new Map();
    for (const fileMeta of manifest.files) {
      const buf = await backend.getObject(`live/${fileMeta.path}`);
      if (buf) {
        fileMap.set(fileMeta.path, buf);
      }
    }
    return { manifest, files: fileMap };
  }

  async function saveSiteFiles(fileMap, meta = {}) {
    if (!(fileMap instanceof Map) || fileMap.size === 0) {
      throw new Error('Cannot save an empty workspace');
    }

    const normalized = new Map();
    for (const [rawPath, rawBuf] of fileMap.entries()) {
      const safePath = sanitizeRelativePath(rawPath);
      const buf = Buffer.isBuffer(rawBuf) ? rawBuf : Buffer.from(String(rawBuf), 'utf8');
      normalized.set(safePath, buf);
    }

    if (!normalized.has('index.html')) {
      const firstHtml = Array.from(normalized.keys()).find((p) => p.endsWith('.html') || p.endsWith('.htm'));
      if (firstHtml) {
        normalized.set('index.html', normalized.get(firstHtml));
      } else {
        throw new Error('Uploaded bundle must contain an index.html (or .html) entry file');
      }
    }

    // Remove stale live keys no longer in workspace
    const existingLiveKeys = await backend.listKeys('live/');
    for (const key of existingLiveKeys) {
      const rel = key.slice('live/'.length);
      if (!normalized.has(rel)) {
        await backend.deleteObject(key);
      }
    }

    const versionId = `${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomBytes(3).toString('hex')}`;
    const fileMetaList = [];

    for (const [safePath, buf] of normalized.entries()) {
      const mime = getMimeType(safePath);
      await backend.putObject(`live/${safePath}`, buf, mime);
      await backend.putObject(`versions/${versionId}/files/${safePath}`, buf, mime);
      fileMetaList.push({
        path: safePath,
        size: buf.length,
        mime,
        editable: isTextExtension(safePath)
      });
    }

    fileMetaList.sort((a, b) => {
      if (a.path === 'index.html') return -1;
      if (b.path === 'index.html') return 1;
      return a.path.localeCompare(b.path);
    });

    const manifest = {
      versionId,
      updatedAt: new Date().toISOString(),
      source: meta.source || 'editor',
      summary: meta.summary || 'Workspace updated',
      entryFile: 'index.html',
      files: fileMetaList
    };

    await writeJson(`versions/${versionId}/manifest.json`, manifest);
    await writeJson('_meta/manifest.json', manifest);

    const history = (await readJson('_meta/versions.json', [])) || [];
    const nextHistory = [
      {
        versionId,
        updatedAt: manifest.updatedAt,
        source: manifest.source,
        summary: manifest.summary,
        fileCount: fileMetaList.length
      },
      ...history
    ];

    const pruned = nextHistory.slice(0, MAX_VERSIONS);
    const removed = nextHistory.slice(MAX_VERSIONS);
    await writeJson('_meta/versions.json', pruned);

    // Best-effort pruning of old snapshots
    for (const oldVer of removed) {
      const oldKeys = await backend.listKeys(`versions/${oldVer.versionId}/`);
      for (const oldKey of oldKeys) {
        await backend.deleteObject(oldKey);
      }
    }

    return manifest;
  }

  async function updateSingleFile(relPath, contentBuffer, summary) {
    const safePath = sanitizeRelativePath(relPath);
    const { files } = await getAllLiveFiles();
    files.set(safePath, Buffer.isBuffer(contentBuffer) ? contentBuffer : Buffer.from(String(contentBuffer), 'utf8'));
    return saveSiteFiles(files, {
      source: 'editor',
      summary: summary || `Updated ${safePath}`
    });
  }

  async function deleteSingleFile(relPath) {
    const safePath = sanitizeRelativePath(relPath);
    if (safePath === 'index.html') {
      throw new Error('Cannot delete entry file index.html');
    }
    const { files } = await getAllLiveFiles();
    if (!files.has(safePath)) {
      throw new Error(`File not found: ${safePath}`);
    }
    files.delete(safePath);
    return saveSiteFiles(files, {
      source: 'editor',
      summary: `Deleted ${safePath}`
    });
  }

  async function listVersions() {
    await ensureInitialized();
    return (await readJson('_meta/versions.json', [])) || [];
  }

  async function restoreVersion(versionId) {
    if (!/^[a-zA-Z0-9_-]+$/.test(versionId)) {
      throw new Error('Invalid version ID');
    }
    const snapshotManifest = await readJson(`versions/${versionId}/manifest.json`, null);
    if (!snapshotManifest || !Array.isArray(snapshotManifest.files)) {
      throw new Error(`Version snapshot not found: ${versionId}`);
    }
    const restoredMap = new Map();
    for (const f of snapshotManifest.files) {
      const buf = await backend.getObject(`versions/${versionId}/files/${f.path}`);
      if (buf) {
        restoredMap.set(f.path, buf);
      }
    }
    if (restoredMap.size === 0) {
      throw new Error(`Version snapshot files missing: ${versionId}`);
    }
    return saveSiteFiles(restoredMap, {
      source: 'restore',
      summary: `Restored snapshot ${versionId}`
    });
  }

  async function isBootstrapConsumed() {
    const state = await readJson('_meta/bootstrap.json', null);
    return Boolean(state?.consumed);
  }

  async function markBootstrapConsumed(actor = 'deployer') {
    await writeJson('_meta/bootstrap.json', {
      consumed: true,
      consumedAt: new Date().toISOString(),
      actor
    });
  }

  function currentMonthKey() {
    const d = new Date();
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    return `${y}-${m}`;
  }

  async function getTokenUsage(monthKey = currentMonthKey()) {
    const data = await readJson(`_meta/usage-${monthKey}.json`, null);
    return data || {
      month: monthKey,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      requests: 0
    };
  }

  async function addTokenUsage(inputTokens, outputTokens, monthKey = currentMonthKey()) {
    const current = await getTokenUsage(monthKey);
    const next = {
      month: monthKey,
      inputTokens: current.inputTokens + (Number(inputTokens) || 0),
      outputTokens: current.outputTokens + (Number(outputTokens) || 0),
      totalTokens: current.totalTokens + (Number(inputTokens) || 0) + (Number(outputTokens) || 0),
      requests: current.requests + 1,
      updatedAt: new Date().toISOString()
    };
    await writeJson(`_meta/usage-${monthKey}.json`, next);
    return next;
  }

  async function getAgentTokens() {
    const data = await readJson('_meta/agent-tokens.json', []);
    return Array.isArray(data) ? data : [];
  }

  async function saveAgentTokens(tokens) {
    await writeJson('_meta/agent-tokens.json', Array.isArray(tokens) ? tokens : []);
  }

  return {
    mode: useCos ? 'cos' : 'local',
    getInitialHtml,
    getManifest,
    getLiveFile,
    getAllLiveFiles,
    saveSiteFiles,
    updateSingleFile,
    deleteSingleFile,
    listVersions,
    restoreVersion,
    isBootstrapConsumed,
    markBootstrapConsumed,
    getTokenUsage,
    addTokenUsage,
    getAgentTokens,
    saveAgentTokens
  };
}
