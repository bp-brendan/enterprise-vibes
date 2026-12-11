import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { httpError, logError } from './errors.js';
import { attachDesignReport, createDesignGate, getCarbonTemplate } from './carbon/index.js';
import { createMutex } from './mutex.js';
import { getMimeType, isTextExtension, sanitizeRelativePath } from './zip.js';

const MAX_VERSIONS = 15;

/** Data backups (_vibes/data.json in an export ZIP) must never become public site files. */
export const DATA_BACKUP_PREFIX = '_vibes/';
export function isReservedSitePath(safePath) {
  return String(safePath || '').toLowerCase().startsWith(DATA_BACKUP_PREFIX);
}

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

function conflictError() {
  return httpError(
    409,
    'The workspace was changed by another session at the same time. Reload and try again.'
  );
}

function storageUnavailable(cause) {
  const err = httpError(503, 'Storage is temporarily unavailable. Please try again in a moment.', { expose: true });
  err.cause = cause;
  return err;
}

function md5Etag(buf) {
  return `"${crypto.createHash('md5').update(buf).digest('hex')}"`;
}

class LocalBackend {
  constructor(baseDir) {
    this.baseDir = baseDir;
    this.supportsConditionalWrites = true;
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
    const res = await this.getObjectWithEtag(key);
    return res ? res.body : null;
  }

  async getObjectWithEtag(key) {
    try {
      const body = await fs.readFile(this._resolve(key));
      return { body, etag: md5Etag(body) };
    } catch (err) {
      if (err.code === 'ENOENT' || err.code === 'EISDIR') return null;
      throw err;
    }
  }

  async putObject(key, buffer, _contentType, { ifMatch, ifNoneMatch } = {}) {
    const target = this._resolve(key);
    if (ifMatch || ifNoneMatch) {
      const current = await this.getObjectWithEtag(key);
      if (ifNoneMatch === '*' && current) throw conflictError();
      if (ifMatch && (!current || current.etag !== ifMatch)) throw conflictError();
    }
    await fs.mkdir(path.dirname(target), { recursive: true });
    // Write-then-rename so readers never observe a half-written object
    const tmp = `${target}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    await fs.writeFile(tmp, buffer);
    await fs.rename(tmp, target);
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
        } else if (entry.isFile() && !entry.name.endsWith('.tmp')) {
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
    // Conditional PUT (If-Match / If-None-Match). Disabled automatically for this process if the
    // endpoint answers 501 NotImplemented, so an older COS endpoint can never break saves.
    this.supportsConditionalWrites = true;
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

  async _fail(op, key, res) {
    let detail = '';
    try {
      detail = (await res.text()).slice(0, 300);
    } catch {
      // ignore
    }
    // Log details server-side only; never surface COS response bodies to clients.
    logError(`COS ${op} ${key} failed (${res.status})`, new Error(detail));
    throw new Error(`COS ${op} failed (${res.status})`);
  }

  async getObject(key) {
    const res = await this.getObjectWithEtag(key);
    return res ? res.body : null;
  }

  async getObjectWithEtag(key) {
    const res = await this.fetchImpl(this._objectUrl(key), {
      method: 'GET',
      headers: await this._headers()
    });
    if (res.status === 404) return null;
    if (!res.ok) await this._fail('GET', key, res);
    const arr = await res.arrayBuffer();
    return { body: Buffer.from(arr), etag: res.headers?.get?.('etag') || null };
  }

  async putObject(key, buffer, contentType = 'application/octet-stream', { ifMatch, ifNoneMatch } = {}) {
    const extra = { 'Content-Type': contentType };
    const conditional = this.supportsConditionalWrites && (ifMatch || ifNoneMatch);
    if (conditional && ifMatch) extra['If-Match'] = ifMatch;
    if (conditional && ifNoneMatch) extra['If-None-Match'] = ifNoneMatch;
    const res = await this.fetchImpl(this._objectUrl(key), {
      method: 'PUT',
      headers: await this._headers(extra),
      body: buffer
    });
    if (res.status === 412 && conditional) throw conflictError();
    if (res.status === 501 && conditional) {
      this.supportsConditionalWrites = false;
      return this.putObject(key, buffer, contentType);
    }
    if (!res.ok) await this._fail('PUT', key, res);
  }

  async deleteObject(key) {
    const res = await this.fetchImpl(this._objectUrl(key), {
      method: 'DELETE',
      headers: await this._headers()
    });
    if (!res.ok && res.status !== 404) await this._fail('DELETE', key, res);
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
      if (!res.ok) await this._fail('LIST', prefix, res);
      const xml = await res.text();
      const parsed = parseListObjectsXml(xml);
      keys.push(...parsed.keys);
      continuationToken = parsed.truncated ? parsed.nextContinuationToken : null;
    } while (continuationToken);
    return keys.sort();
  }
}

const MANIFEST_KEY = '_meta/manifest.json';

/**
 * Studio boot: seed the starter site so the read-only site app has pages to serve on a fresh deploy.
 * On a first deploy Terraform links the trusted profile a little after the revision starts, so failures
 * are retried for a few minutes. Resolves true once seeded (or already present), false after giving up.
 */
export async function seedWorkspaceOnBoot(
  storage,
  { attempts = 8, delayMs = 30_000, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms).unref?.()), onError = () => {} } = {}
) {
  for (let i = 1; i <= attempts; i += 1) {
    try {
      await storage.ensureInitialized();
      return true;
    } catch (err) {
      onError(err, i);
      if (i < attempts) await sleep(delayMs);
    }
  }
  return false;
}

export function createStorage(config, { iamClient, fetchImpl = globalThis.fetch, backend: injectedBackend } = {}) {
  const useCos = config.storageMode === 'cos' && Boolean(config.cosBucket);
  const backend = injectedBackend || (useCos
    ? new CosBackend(config, iamClient, fetchImpl)
    : new LocalBackend(config.localDataDir));
  // The hosted-site app runs with a read-only (Content Reader) trusted profile.
  const readOnly = config.appRole === 'site';
  // Single in-process mutex for every read-modify-write of site, manifest, versions,
  // tokens, share links, usage and session epoch.
  const lock = createMutex();
  // Design-system write gate (Carbon mode). Checks only the HTML files a write creates or changes.
  const designGate = createDesignGate(config);

  function assertWritable() {
    if (readOnly) throw httpError(403, 'This app instance is read-only');
  }

  /** Strict JSON read: distinguishes "absent" from "unreadable". Throws on parse errors. */
  async function readJsonStrict(key) {
    const res = await backend.getObjectWithEtag(key);
    if (!res) return { exists: false, value: null, etag: null };
    try {
      return { exists: true, value: JSON.parse(res.body.toString('utf8')), etag: res.etag };
    } catch (cause) {
      throw storageUnavailable(cause);
    }
  }

  /** Lenient JSON read for non-critical metadata (falls back on absent/corrupt). */
  async function readJson(key, fallback = null) {
    const buf = await backend.getObject(key);
    if (!buf) return fallback;
    try {
      return JSON.parse(buf.toString('utf8'));
    } catch {
      return fallback;
    }
  }

  async function writeJson(key, obj, conditions) {
    const buf = Buffer.from(JSON.stringify(obj, null, 2), 'utf8');
    await backend.putObject(key, buf, 'application/json; charset=utf-8', conditions);
  }

  function getInitialHtml() {
    if (designGate.system === 'carbon' && !String(config.initialHtml || '').trim()) {
      return getCarbonTemplate('landing').html;
    }
    return resolveInitialHtml(config.initialHtml);
  }

  function isValidManifest(m) {
    return Boolean(m && Array.isArray(m.files) && m.files.length > 0);
  }

  async function readManifestOrThrow() {
    let res;
    try {
      res = await readJsonStrict(MANIFEST_KEY);
    } catch (err) {
      if (err.statusCode === 503) throw err;
      throw storageUnavailable(err);
    }
    return res;
  }

  /**
   * Returns the live manifest. Seeds the starter site ONLY when the manifest is genuinely absent
   * and live/ is empty. A missing manifest with live files present is rebuilt from live/ (never wiped).
   * Any read/parse error is a 503 — live files are never touched on a transient failure.
   */
  async function ensureInitialized() {
    const first = await readManifestOrThrow();
    if (first.exists) {
      if (isValidManifest(first.value)) return first.value;
      throw storageUnavailable(new Error('Manifest is present but unreadable'));
    }
    if (readOnly) {
      throw httpError(503, 'This site has not been published yet.', { expose: true });
    }
    return lock.run(async () => {
      const again = await readManifestOrThrow();
      if (again.exists) {
        if (isValidManifest(again.value)) return again.value;
        throw storageUnavailable(new Error('Manifest is present but unreadable'));
      }
      let liveKeys;
      try {
        liveKeys = await backend.listKeys('live/');
      } catch (err) {
        throw storageUnavailable(err);
      }
      if (liveKeys.length > 0) {
        const recovered = new Map();
        for (const key of liveKeys) {
          const rel = key.slice('live/'.length);
          try {
            const safe = sanitizeRelativePath(rel);
            const buf = await backend.getObject(key);
            if (buf) recovered.set(safe, buf);
          } catch {
            // skip unrecognised keys
          }
        }
        if (recovered.size > 0 && recovered.has('index.html')) {
          return saveUnlocked(recovered, {
            source: 'recovered',
            summary: 'Rebuilt workspace manifest from live files'
          });
        }
        throw storageUnavailable(new Error('Manifest missing and live files could not be recovered'));
      }
      const hasCustomInitial = Boolean(config.initialHtml && config.initialHtml.trim());
      const starterMap = new Map([['index.html', Buffer.from(getInitialHtml(), 'utf8')]]);
      return saveUnlocked(starterMap, {
        source: hasCustomInitial ? 'catalog-initial-html' : 'starter',
        summary: hasCustomInitial
          ? 'Initial HTML/CSS deployed from catalog input'
          : 'Initial Enterprise Vibes starter site'
      });
    });
  }

  async function getManifest() {
    return ensureInitialized();
  }

  /**
   * Read-only check used by the site app: has the studio published (seeded) the workspace yet?
   * Never writes. On a storage error it answers true so callers fall back to their normal 404.
   */
  async function hasPublishedSite() {
    try {
      const res = await readJsonStrict(MANIFEST_KEY);
      return res.exists && isValidManifest(res.value);
    } catch {
      return true;
    }
  }

  async function getLiveFile(relPath) {
    const safePath = sanitizeRelativePath(relPath);
    if (!readOnly) await ensureInitialized();
    return backend.getObject(`live/${safePath}`);
  }

  async function loadLiveUnlocked(manifest) {
    const fileMap = new Map();
    for (const fileMeta of manifest.files) {
      const buf = await backend.getObject(`live/${fileMeta.path}`);
      if (buf) {
        fileMap.set(fileMeta.path, buf);
      }
    }
    return fileMap;
  }

  async function getAllLiveFiles() {
    const manifest = await ensureInitialized();
    return { manifest, files: await loadLiveUnlocked(manifest) };
  }

  async function saveUnlocked(fileMap, meta = {}) {
    assertWritable();
    if (!(fileMap instanceof Map) || fileMap.size === 0) {
      throw httpError(400, 'Cannot save an empty workspace');
    }

    const normalized = new Map();
    for (const [rawPath, rawBuf] of fileMap.entries()) {
      const safePath = sanitizeRelativePath(rawPath);
      if (isReservedSitePath(safePath)) {
        throw httpError(400, `"${safePath}" is reserved: _vibes/ holds data backups, which are never published as site files.`);
      }
      const buf = Buffer.isBuffer(rawBuf) ? rawBuf : Buffer.from(String(rawBuf), 'utf8');
      normalized.set(safePath, buf);
    }

    if (!normalized.has('index.html')) {
      const firstHtml = Array.from(normalized.keys()).find((p) => p.endsWith('.html') || p.endsWith('.htm'));
      if (firstHtml) {
        normalized.set('index.html', normalized.get(firstHtml));
      } else {
        throw httpError(400, 'Uploaded bundle must contain an index.html (or .html) entry file');
      }
    }

    // Capture the manifest ETag up front so a concurrent writer on another instance is detected.
    const current = await readManifestOrThrow();

    const versionId = `${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomBytes(3).toString('hex')}`;
    const fileMetaList = [];

    // 1. Write the new live objects and the snapshot BEFORE removing anything stale.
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
      summary: String(meta.summary || 'Workspace updated').slice(0, 200),
      ...(meta.deploy ? { deploy: meta.deploy } : {}),
      entryFile: 'index.html',
      files: fileMetaList
    };

    await writeJson(`versions/${versionId}/manifest.json`, manifest);

    // 2. Commit the manifest (conditional on the ETag we read, where the backend supports it).
    const conditions = current.exists
      ? (current.etag ? { ifMatch: current.etag } : undefined)
      : { ifNoneMatch: '*' };
    await writeJson(MANIFEST_KEY, manifest, conditions);

    // 3. Best-effort removal of live objects no longer in the workspace.
    try {
      const existingLiveKeys = await backend.listKeys('live/');
      for (const key of existingLiveKeys) {
        const rel = key.slice('live/'.length);
        if (!normalized.has(rel)) {
          try {
            await backend.deleteObject(key);
          } catch (err) {
            logError(`Stale live object cleanup failed for ${key}`, err);
          }
        }
      }
    } catch (err) {
      logError('Stale live object listing failed', err);
    }

    // 4. Version history + best-effort snapshot pruning (never fails the save).
    try {
      const history = (await readJson('_meta/versions.json', [])) || [];
      const nextHistory = [
        {
          versionId,
          updatedAt: manifest.updatedAt,
          source: manifest.source,
          summary: manifest.summary,
          ...(manifest.deploy ? { deploy: manifest.deploy } : {}),
          fileCount: fileMetaList.length
        },
        ...(Array.isArray(history) ? history : [])
      ];
      const pruned = nextHistory.slice(0, MAX_VERSIONS);
      const removed = nextHistory.slice(MAX_VERSIONS);
      await writeJson('_meta/versions.json', pruned);
      for (const oldVer of removed) {
        try {
          const oldKeys = await backend.listKeys(`versions/${oldVer.versionId}/`);
          for (const oldKey of oldKeys) {
            await backend.deleteObject(oldKey);
          }
        } catch (err) {
          logError(`Snapshot pruning failed for ${oldVer.versionId}`, err);
        }
      }
    } catch (err) {
      logError('Version history update failed', err);
    }

    return manifest;
  }

  async function saveSiteFiles(fileMap, meta = {}) {
    assertWritable();
    // Throws 422 before anything is written when DESIGN_ENFORCEMENT=enforce and a page has errors.
    const designReport = fileMap instanceof Map ? designGate.check([...fileMap.entries()], { source: meta.source }) : null;
    const manifest = await lock.run(() => saveUnlocked(fileMap, meta));
    return attachDesignReport(manifest, designReport);
  }

  async function updateSingleFile(relPath, contentBuffer, summary) {
    assertWritable();
    const safePath = sanitizeRelativePath(relPath);
    const buf = Buffer.isBuffer(contentBuffer) ? contentBuffer : Buffer.from(String(contentBuffer), 'utf8');
    const designReport = designGate.check([[safePath, buf]], { source: 'editor' });
    await ensureInitialized();
    const manifest = await lock.run(async () => {
      const current = await readManifestOrThrow();
      if (!current.exists || !isValidManifest(current.value)) throw storageUnavailable();
      const files = await loadLiveUnlocked(current.value);
      files.set(safePath, buf);
      return saveUnlocked(files, {
        source: 'editor',
        summary: summary || `Updated ${safePath}`
      });
    });
    return attachDesignReport(manifest, designReport);
  }

  async function deleteSingleFile(relPath) {
    assertWritable();
    const safePath = sanitizeRelativePath(relPath);
    if (safePath === 'index.html') {
      throw httpError(400, 'Cannot delete entry file index.html');
    }
    await ensureInitialized();
    return lock.run(async () => {
      const current = await readManifestOrThrow();
      if (!current.exists || !isValidManifest(current.value)) throw storageUnavailable();
      const files = await loadLiveUnlocked(current.value);
      if (!files.has(safePath)) {
        throw httpError(404, `File not found: ${safePath}`);
      }
      files.delete(safePath);
      return saveUnlocked(files, {
        source: 'editor',
        summary: `Deleted ${safePath}`
      });
    });
  }

  async function listVersions() {
    await ensureInitialized();
    const list = await readJson('_meta/versions.json', []);
    return Array.isArray(list) ? list : [];
  }

  async function restoreVersion(versionId) {
    assertWritable();
    if (!/^[a-zA-Z0-9_-]+$/.test(String(versionId || ''))) {
      throw httpError(400, 'Invalid version ID');
    }
    const snapshotManifest = await readJson(`versions/${versionId}/manifest.json`, null);
    if (!snapshotManifest || !Array.isArray(snapshotManifest.files)) {
      throw httpError(404, `Version snapshot not found: ${versionId}`);
    }
    const restoredMap = new Map();
    for (const f of snapshotManifest.files) {
      const buf = await backend.getObject(`versions/${versionId}/files/${f.path}`);
      if (buf) {
        restoredMap.set(f.path, buf);
      }
    }
    if (restoredMap.size === 0) {
      throw httpError(404, `Version snapshot files missing: ${versionId}`);
    }
    return saveSiteFiles(restoredMap, {
      source: 'restore',
      summary: `Restored snapshot ${versionId}`
    });
  }

  /**
   * Whether the launch link for the token with `tokenHash` (SHA-256 hex) was already used.
   * Markers record the hash of the token that consumed them, so a rotated BOOTSTRAP_TOKEN re-arms the
   * link. Markers without a hash (written before v2) count as consumed unless `legacyConsumed` is false
   * (the deployment rotated the token since). With no `tokenHash`, any consumed marker counts.
   */
  function bootstrapConsumedFor(state, tokenHash, { legacyConsumed = true } = {}) {
    if (!state?.consumed) return false;
    if (!tokenHash) return true;
    if (typeof state.tokenHash === 'string' && state.tokenHash) return state.tokenHash === tokenHash;
    return legacyConsumed;
  }

  async function isBootstrapConsumed(tokenHash, opts) {
    const state = await readJson('_meta/bootstrap.json', null);
    return bootstrapConsumedFor(state, tokenHash, opts);
  }

  /**
   * Atomically consumes the one-time launch URL. Returns true only for the single caller
   * that consumed it (in-process mutex + re-check + If-None-Match / If-Match across instances).
   */
  async function consumeBootstrap(actor = 'deployer', tokenHash, opts) {
    assertWritable();
    return lock.run(async () => {
      const state = await readJsonStrict('_meta/bootstrap.json');
      if (state.exists && bootstrapConsumedFor(state.value, tokenHash, opts)) return false;
      try {
        await writeJson(
          '_meta/bootstrap.json',
          { consumed: true, consumedAt: new Date().toISOString(), actor, ...(tokenHash ? { tokenHash } : {}) },
          state.exists ? (state.etag ? { ifMatch: state.etag } : undefined) : { ifNoneMatch: '*' }
        );
      } catch (err) {
        if (err.statusCode === 409) return false;
        throw err;
      }
      return true;
    });
  }

  async function markBootstrapConsumed(actor = 'deployer') {
    return consumeBootstrap(actor);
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
    assertWritable();
    return lock.run(async () => {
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
    });
  }

  async function getAgentTokens() {
    const data = await readJson('_meta/agent-tokens.json', []);
    return Array.isArray(data) ? data : [];
  }

  /** Read-modify-write of the agent token list under the mutex. mutator(list) -> list. */
  async function updateAgentTokens(mutator) {
    assertWritable();
    return lock.run(async () => {
      const current = await getAgentTokens();
      const next = await mutator(current.map((r) => ({ ...r })));
      if (Array.isArray(next)) {
        await writeJson('_meta/agent-tokens.json', next);
        return next;
      }
      return current;
    });
  }

  async function saveAgentTokens(tokens) {
    return updateAgentTokens(() => (Array.isArray(tokens) ? tokens : []));
  }

  // lastUsedAt lives in its own object so a usage write can never resurrect a revoked token.
  async function getAgentTokenUsage() {
    const data = await readJson('_meta/agent-token-usage.json', {});
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  }

  async function touchAgentTokenUsage(tokenId, isoTime) {
    if (readOnly) return;
    await lock.run(async () => {
      const usage = await getAgentTokenUsage();
      usage[tokenId] = isoTime;
      await writeJson('_meta/agent-token-usage.json', usage);
    });
  }

  async function getShareLinks() {
    const data = await readJson('_meta/share-links.json', []);
    return Array.isArray(data) ? data : [];
  }

  async function updateShareLinks(mutator) {
    assertWritable();
    return lock.run(async () => {
      const current = await getShareLinks();
      const next = await mutator(current.map((r) => ({ ...r })));
      if (Array.isArray(next)) {
        await writeJson('_meta/share-links.json', next);
        return next;
      }
      return current;
    });
  }

  async function getSessionEpoch() {
    const data = await readJson('_meta/session-epoch.json', null);
    const n = Number(data?.epoch);
    return Number.isInteger(n) && n >= 0 ? n : 0;
  }

  async function bumpSessionEpoch() {
    assertWritable();
    return lock.run(async () => {
      const next = (await getSessionEpoch()) + 1;
      await writeJson('_meta/session-epoch.json', { epoch: next, updatedAt: new Date().toISOString() });
      return next;
    });
  }

  /** Owner email of record when ADMIN_EMAIL is not set (first-run claim). */
  async function getOwner() {
    const data = await readJson('_meta/owner.json', null);
    const email = typeof data?.email === 'string' ? data.email.trim().toLowerCase() : '';
    return email ? { email, claimedAt: data.claimedAt || null } : null;
  }

  /** Claims ownership once. Returns true only for the caller that created _meta/owner.json. */
  async function claimOwner(email) {
    assertWritable();
    return lock.run(async () => {
      const current = await readJsonStrict('_meta/owner.json');
      if (current.exists && current.value?.email) return false;
      try {
        await writeJson(
          '_meta/owner.json',
          { email, claimedAt: new Date().toISOString() },
          current.exists ? (current.etag ? { ifMatch: current.etag } : undefined) : { ifNoneMatch: '*' }
        );
      } catch (err) {
        if (err.statusCode === 409) return false;
        throw err;
      }
      return true;
    });
  }

  // ---------- Internal Tools: invited colleagues (_meta/users.json) ----------
  // Strict reads: an unreadable list throws, so sign-in fails closed instead of treating it as empty.
  async function getUsers() {
    const res = await readJsonStrict('_meta/users.json');
    if (!res.exists) return [];
    const list = Array.isArray(res.value?.users) ? res.value.users : null;
    if (!list) throw storageUnavailable(new Error('users.json has no users list'));
    return list.filter((u) => u && typeof u.email === 'string');
  }

  async function updateUsers(mutator) {
    assertWritable();
    return lock.run(async () => {
      const current = await getUsers();
      const next = await mutator(current.map((u) => ({ ...u })));
      if (Array.isArray(next)) {
        await writeJson('_meta/users.json', { version: 1, updatedAt: new Date().toISOString(), users: next });
        return next;
      }
      return current;
    });
  }

  // ---------- Vibes Data: collection rules (_meta/data-rules.json) ----------
  async function getDataRules() {
    const res = await readJsonStrict('_meta/data-rules.json');
    if (!res.exists) return {};
    const rules = res.value?.collections;
    if (!rules || typeof rules !== 'object' || Array.isArray(rules)) {
      throw storageUnavailable(new Error('data-rules.json has no collections map'));
    }
    return rules;
  }

  async function updateDataRules(mutator) {
    assertWritable();
    return lock.run(async () => {
      const current = await getDataRules();
      const next = await mutator(JSON.parse(JSON.stringify(current)));
      if (next && typeof next === 'object' && !Array.isArray(next)) {
        await writeJson('_meta/data-rules.json', { version: 1, updatedAt: new Date().toISOString(), collections: next });
        return next;
      }
      return current;
    });
  }

  // ---------- Deploy from a repo: deploy keys, the watched public repo, the deploy log ----------
  async function getDeployKeys() {
    const data = await readJson('_meta/deploy-keys.json', []);
    return Array.isArray(data) ? data : [];
  }

  async function updateDeployKeys(mutator) {
    assertWritable();
    return lock.run(async () => {
      const current = await getDeployKeys();
      const next = await mutator(current.map((r) => ({ ...r })));
      if (Array.isArray(next)) {
        await writeJson('_meta/deploy-keys.json', next);
        return next;
      }
      return current;
    });
  }

  /** The watched public GitHub repo, or null. Holds the raw webhook secret (HMAC needs it). */
  async function getRepoWatch() {
    const data = await readJson('_meta/repo-watch.json', null);
    return data && typeof data === 'object' && !Array.isArray(data) && data.repo ? data : null;
  }

  /** mutator(current|null) -> next object, null to delete, or undefined to keep. */
  async function updateRepoWatch(mutator) {
    assertWritable();
    return lock.run(async () => {
      const current = await getRepoWatch();
      const next = await mutator(current ? { ...current } : null);
      if (next === undefined) return current;
      if (next === null) {
        await backend.deleteObject('_meta/repo-watch.json');
        return null;
      }
      await writeJson('_meta/repo-watch.json', next);
      return next;
    });
  }

  async function getDeployLog() {
    const data = await readJson('_meta/deploy-log.json', null);
    const entries = Array.isArray(data?.entries) ? data.entries.filter((e) => e && typeof e.at === 'number') : [];
    const lastBy = data?.lastBy && typeof data.lastBy === 'object' && !Array.isArray(data.lastBy) ? data.lastBy : {};
    return { entries, lastBy };
  }

  async function updateDeployLog(mutator) {
    assertWritable();
    return lock.run(async () => {
      const current = await getDeployLog();
      const next = await mutator({ entries: [...current.entries], lastBy: { ...current.lastBy } });
      if (next && Array.isArray(next.entries)) {
        await writeJson('_meta/deploy-log.json', next);
        return next;
      }
      return current;
    });
  }

  return {
    mode: useCos ? 'cos' : 'local',
    designGate,
    getOwner,
    claimOwner,
    getUsers,
    updateUsers,
    getDataRules,
    updateDataRules,
    readOnly,
    getInitialHtml,
    getManifest,
    hasPublishedSite,
    ensureInitialized,
    getLiveFile,
    getAllLiveFiles,
    saveSiteFiles,
    updateSingleFile,
    deleteSingleFile,
    listVersions,
    restoreVersion,
    isBootstrapConsumed,
    consumeBootstrap,
    markBootstrapConsumed,
    getTokenUsage,
    addTokenUsage,
    getAgentTokens,
    updateAgentTokens,
    saveAgentTokens,
    getAgentTokenUsage,
    touchAgentTokenUsage,
    getShareLinks,
    updateShareLinks,
    getSessionEpoch,
    bumpSessionEpoch,
    getDeployKeys,
    updateDeployKeys,
    getRepoWatch,
    updateRepoWatch,
    getDeployLog,
    updateDeployLog
  };
}
