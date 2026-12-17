import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { httpError, logError } from './errors.js';
import { attachDesignReport, createDesignGate, getCarbonTemplate } from './carbon/index.js';
import { createMutex } from './mutex.js';
import { getMimeType, isTextExtension, sanitizeRelativePath } from './zip.js';

const MAX_VERSIONS = 15;
/** Pinned versions are kept on top of the newest MAX_VERSIONS. */
export const MAX_PINNED_VERSIONS = 10;
const VERSION_ID_RE = /^[a-zA-Z0-9_-]+$/;

/** Who made a change, as stored with each version: { kind: 'owner' | 'agent' | 'ai' | 'system', name? }. */
function cleanActor(actor) {
  if (!actor || typeof actor !== 'object') return null;
  const kind = ['owner', 'agent', 'ai', 'system'].includes(actor.kind) ? actor.kind : null;
  if (!kind) return null;
  const name = typeof actor.name === 'string' ? actor.name.replace(/[\u0000-\u001f]/g, '').slice(0, 80) : '';
  return name ? { kind, name } : { kind };
}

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
<html lang="en" data-ev-starter>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Your new site</title>
  <style>
    :root {
      --bg: #161616;
      --surface: #262626;
      --border: #525252;
      --text: #f4f4f4;
      --muted: #c6c6c6;
      --blue: #0f62fe;
      --blue-hover: #0353e9;
      --focus: #ffffff;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      font-family: 'IBM Plex Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      background: radial-gradient(circle at top right, #001d6c 0%, var(--bg) 52%);
      color: var(--text);
      display: grid;
      justify-items: center;
      align-content: start;
      padding: clamp(2rem, 10vh, 5rem) 2rem 2rem;
      box-sizing: border-box;
    }
    main { width: min(720px, 100%); }
    h1 {
      margin: 0 0 0.75rem;
      font-size: clamp(2rem, 4vw, 3rem);
      font-weight: 600;
      line-height: 1.1;
    }
    p { margin: 0 0 1.5rem; color: var(--muted); line-height: 1.6; }
    .studio-only { display: none; }
    .in-studio .studio-only { display: block; }
    .in-studio .visitor-only { display: none; }
    .drop {
      display: grid;
      place-items: center;
      gap: 0.75rem;
      min-height: 260px;
      padding: 2rem;
      border: 2px dashed var(--border);
      background: rgba(38, 38, 38, 0.85);
      text-align: center;
      cursor: pointer;
      transition: border-color 120ms, background-color 120ms;
    }
    .drop:hover, .drag-over .drop { border-color: var(--blue); background: rgba(15, 98, 254, 0.12); }
    .drop:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .drop-title { font-size: 1.25rem; font-weight: 600; }
    .drop-sub { color: var(--muted); font-size: 0.9rem; }
    .drop button {
      border: 0;
      background: var(--blue);
      color: #fff;
      padding: 0.8rem 1.25rem;
      font: inherit;
      font-size: 0.9rem;
      cursor: pointer;
    }
    .drop button:hover { background: var(--blue-hover); }
    .drop button:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    kbd { font-family: 'IBM Plex Mono', monospace; font-size: 0.8rem; padding: 0 0.3rem; border: 1px solid var(--border); }
    #note { min-height: 1.5rem; margin-top: 1rem; font-size: 0.9rem; }
    @media (prefers-reduced-motion: reduce) { .drop { transition: none; } }
  </style>
</head>
<body>
  <main>
    <h1>Your site goes here</h1>
    <p class="visitor-only">This site is being set up. Check back soon.</p>
    <div class="studio-only">
      <div id="drop" class="drop">
        <div class="drop-title">Drop an HTML file or a ZIP of your site.</div>
        <button id="pick" type="button" aria-describedby="dropHint">Choose file</button>
        <div id="dropHint" class="drop-sub">Up to 20 MB. A ZIP replaces your whole site; every upload saves a version.</div>
      </div>
      <input id="files" type="file" multiple hidden accept=".html,.htm,.zip,.css,.js,.mjs,.json,.svg,.png,.jpg,.jpeg,.gif,.webp,.ico,.txt,.md,.woff,.woff2,.xml" />
      <div id="note" role="status" aria-live="polite"></div>
    </div>
  </main>
  <script>
    // Starter page only. Inside the studio preview it hands dropped, chosen or pasted files to the studio,
    // which uploads them. Anywhere else it is a plain placeholder page.
    (() => {
      const drop = document.getElementById('drop');
      const input = document.getElementById('files');
      const note = document.getElementById('note');
      let studio = null;
      let studioOrigin = '';

      window.addEventListener('message', (e) => {
        if (window.parent === window || e.source !== window.parent) return;
        if (!e.data || e.data.type !== 'ev-studio-hello') return;
        studio = e.source;
        studioOrigin = e.origin;
        document.documentElement.classList.add('in-studio');
      });

      async function send(fileList) {
        const files = Array.from(fileList || []);
        if (!studio || !files.length) return;
        note.textContent = 'Uploading ' + files.length + ' file' + (files.length === 1 ? '' : 's') + '…';
        const items = await Promise.all(files.map(async (f) => ({ name: f.name, type: f.type, data: await f.arrayBuffer() })));
        studio.postMessage({ type: 'ev-starter-files', files: items }, studioOrigin, items.map((i) => i.data));
      }

      // The whole zone opens the file picker on click; the Choose file button is the one keyboard control
      // (a focusable zone around a button would nest interactive controls).
      drop.addEventListener('click', () => input.click());
      input.addEventListener('change', () => { send(input.files); input.value = ''; });

      let depth = 0;
      document.addEventListener('dragenter', (e) => { e.preventDefault(); depth += 1; document.body.classList.add('drag-over'); });
      document.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) document.body.classList.remove('drag-over'); });
      document.addEventListener('dragover', (e) => e.preventDefault());
      document.addEventListener('drop', (e) => {
        e.preventDefault();
        depth = 0;
        document.body.classList.remove('drag-over');
        send(e.dataTransfer && e.dataTransfer.files);
      });

      document.addEventListener('paste', (e) => {
        if (!studio || !e.clipboardData) return;
        if (e.clipboardData.files && e.clipboardData.files.length) {
          e.preventDefault();
          send(e.clipboardData.files);
          return;
        }
        const text = e.clipboardData.getData('text/plain').trim();
        if (/^</.test(text) && /<\\/?[a-z][\\s\\S]*>/i.test(text)) {
          e.preventDefault();
          send([new File([text], 'index.html', { type: 'text/html' })]);
        } else {
          note.textContent = 'Paste HTML code, or copy files and paste them here.';
        }
      });
    })();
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
    return { etag: md5Etag(buffer) };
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

/** A write without an answer by then counts as failed. What it may have done all the same is looked up, or stopped. */
const WRITE_TIMEOUT_MS = 60_000;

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

  /** `must`: not at all when the condition can't be checked. */
  async putObject(key, buffer, contentType = 'application/octet-stream', { ifMatch, ifNoneMatch, must = false } = {}) {
    if (must && !(this.supportsConditionalWrites && (ifMatch || ifNoneMatch))) throw Object.assign(new Error('No conditional writes'), { code: 'no_conditions' });
    const extra = { 'Content-Type': contentType };
    const conditional = this.supportsConditionalWrites && (ifMatch || ifNoneMatch);
    if (conditional && ifMatch) extra['If-Match'] = ifMatch;
    if (conditional && ifNoneMatch) extra['If-None-Match'] = ifNoneMatch;
    const res = await this.fetchImpl(this._objectUrl(key), {
      method: 'PUT',
      headers: await this._headers(extra),
      body: buffer,
      signal: AbortSignal.timeout(WRITE_TIMEOUT_MS)
    });
    if (res.status === 412 && conditional) throw conflictError();
    if (res.status === 501 && conditional) {
      this.supportsConditionalWrites = false;
      return this.putObject(key, buffer, contentType, { must });
    }
    if (!res.ok) await this._fail('PUT', key, res);
    return { etag: res.headers?.get?.('etag') || null };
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
/** The version that is known to be live, all of it. Not the current one? Then a save is still running, or it stopped halfway. */
const LIVE_KEY = '_meta/live.json';
const HISTORY_KEY = '_meta/versions.json';
const MAX_CONFLICT_RETRIES = 6;
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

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
  // The version this instance has seen live as a whole, and whether it stopped while it put one live.
  let liveVersion = null;
  let halfway = false;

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

  /**
   * Read, change and save a JSON file only if nobody saved it in between, else start again with what they saved. Never
   * saves without that condition: if the bucket can't check it, the change is refused.
   */
  async function updateIfUnchanged(key, parse, mutator, wrap) {
    return lock.run(async () => {
      for (let attempt = 0; attempt < MAX_CONFLICT_RETRIES; attempt += 1) {
        const res = await readJsonStrict(key);
        const current = parse(res);
        const next = await mutator(structuredClone(current));
        if (!next) return current;
        try {
          await writeJson(key, wrap(next), { ...(res.exists ? { ifMatch: res.etag } : { ifNoneMatch: '*' }), must: true });
          return next;
        } catch (err) {
          // Not saved, or not known to be: nobody may be let in on it.
          if (err.statusCode !== 409) throw storageUnavailable(err);
        }
      }
      throw storageUnavailable(new Error(`${key} kept changing`));
    });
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
      if (isValidManifest(first.value)) {
        // Before anyone reads a file that an unfinished save didn't get to. If it can't be done now, the next request does it.
        if (!(await isLive(first.value.versionId))) await lock.run(() => isLive(first.value.versionId).then((done) => done || finishLive())).catch((err) => logError('Finishing a save failed', err));
        return first.value;
      }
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

  /**
   * The site's files as the current version has them, for a save that keeps most of them. (A live file can be behind
   * while another instance finishes a save.)
   */
  async function loadCurrent(manifest) {
    const files = await loadLiveUnlocked(manifest);
    for (const meta of manifest.files) {
      const buf = files.get(meta.path);
      if (buf && (!meta.sha || sha256(buf) === meta.sha)) continue;
      const body = await backend.getObject(`versions/${manifest.versionId}/files/${meta.path}`);
      if (body) files.set(meta.path, body);
    }
    return files;
  }

  /** Is all of this version live? Also asked when another instance saved it: that one may have stopped halfway. */
  async function isLive(versionId) {
    if (readOnly || (!halfway && liveVersion === versionId)) return true;
    if (halfway || (await readJson(LIVE_KEY, null))?.versionId !== versionId) return false;
    liveVersion = versionId;
    return true;
  }

  /**
   * Makes the live files those of the current version, from its snapshot. A save commits its manifest first, so this only
   * goes forward: there's nothing to take back, and it can be done again, also by several instances at once. Each one
   * looks at the manifest again after its last write, so one that was overtaken puts the newer version live.
   * Call it with the lock held.
   */
  async function finishLive() {
    halfway = true;
    for (let round = 0; round < 8; round += 1) {
      const { value: current } = await readManifestOrThrow();
      if (!isValidManifest(current)) throw storageUnavailable(new Error('No current version'));
      let changedMeanwhile = false;
      for (const f of current.files) {
        const key = `live/${sanitizeRelativePath(f.path)}`;
        const live = await backend.getObjectWithEtag(key);
        if (live && (!f.sha || sha256(live.body) === f.sha)) continue;
        const body = await backend.getObject(`versions/${current.versionId}/files/${f.path}`);
        if (!body) continue;
        try {
          await backend.putObject(key, body, getMimeType(f.path), live ? { ifMatch: live.etag } : { ifNoneMatch: '*' });
        } catch (err) {
          if (err.statusCode !== 409) throw err;
          changedMeanwhile = true;
        }
      }
      const keep = new Set(current.files.map((f) => `live/${f.path}`));
      for (const key of await backend.listKeys('live/')) if (!keep.has(key)) await backend.deleteObject(key);
      if (changedMeanwhile || (await readManifestOrThrow()).value?.versionId !== current.versionId) continue;
      await addToHistory(current); // if the save stopped before it got to that
      await writeJson(LIVE_KEY, { versionId: current.versionId });
      liveVersion = current.versionId;
      halfway = false;
      return;
    }
    throw storageUnavailable(new Error('The site kept changing'));
  }

  /**
   * The answer to a commit got lost. Was this version committed? After a "no" it can't be any more: the manifest is written
   * again with another ETag, so a write that is still on its way gets a 409.
   */
  async function committedOrStopped(versionId) {
    for (let tries = 0; tries < 5; tries += 1) {
      const { value: current, etag } = await readManifestOrThrow();
      if (!current) return false;
      if (current.versionId === versionId) return true;
      // Another instance may have saved on top of it.
      if ((await readHistory()).list.some((v) => v.versionId === versionId)) return true;
      try {
        await writeJson(MANIFEST_KEY, { ...current, settled: crypto.randomUUID() }, { ifMatch: etag, must: true });
        return false;
      } catch (err) {
        if (err.code === 'no_conditions') return false; // this storage can't stop it
        if (err.statusCode !== 409) throw err; // else someone saved in between: look again
      }
    }
    throw storageUnavailable(new Error('The manifest kept changing'));
  }

  async function readHistory() {
    const { value, etag } = await readJsonStrict(HISTORY_KEY).catch((err) => {
      if (err.cause instanceof SyntaxError) return { value: null, etag: null }; // unreadable: start again
      throw err;
    });
    return { list: Array.isArray(value) ? value : [], etag };
  }

  const historyEntry = (m) => ({
    versionId: m.versionId,
    updatedAt: m.updatedAt,
    source: m.source,
    summary: m.summary,
    ...(m.deploy ? { deploy: m.deploy } : {}),
    actor: m.actor,
    fileCount: m.files.length
  });

  async function addToHistory(manifest, previous = null) {
    let removed = [];
    for (let tries = 0; ; tries += 1) {
      const { list: known, etag } = await readHistory();
      const isKnown = (m) => known.some((v) => v.versionId === m.versionId);
      if (isKnown(manifest)) return; // by the save that came right after it
      // The version before this one, if writing it down failed then.
      const missed = isValidManifest(previous) && previous.versionId && !isKnown(previous) ? [historyEntry(previous)] : [];
      // Keep every pinned version plus the newest MAX_VERSIONS unpinned ones.
      const pruned = [];
      removed = [];
      let unpinned = 0;
      for (const entry of [historyEntry(manifest), ...missed, ...known]) {
        if (entry.pinned) pruned.push(entry);
        else if (unpinned < MAX_VERSIONS) {
          pruned.push(entry);
          unpinned += 1;
        } else removed.push(entry);
      }
      try {
        await writeJson(HISTORY_KEY, pruned, etag ? { ifMatch: etag } : undefined);
        break;
      } catch (err) {
        if (err.statusCode !== 409 || tries >= 4) throw err; // else another instance wrote it: look again
      }
    }
    for (const oldVer of removed) {
      try {
        for (const oldKey of await backend.listKeys(`versions/${oldVer.versionId}/`)) await backend.deleteObject(oldKey);
      } catch (err) {
        logError(`Snapshot pruning failed for ${oldVer.versionId}`, err);
      }
    }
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
    // A save that depends on what it read: another instance must not have saved in between.
    if (meta.onlyAfter && current.value?.versionId !== meta.onlyAfter) throw conflictError();

    const versionId = `${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomBytes(3).toString('hex')}`;
    const fileMetaList = [];

    // 1. Write the snapshot. Nothing is live yet, so a save that fails or is refused up to here changes nothing.
    for (const [safePath, buf] of normalized.entries()) {
      const mime = getMimeType(safePath);
      await backend.putObject(`versions/${versionId}/files/${safePath}`, buf, mime);
      fileMetaList.push({
        path: safePath,
        size: buf.length,
        sha: sha256(buf),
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
      actor: cleanActor(meta.actor),
      entryFile: 'index.html',
      files: fileMetaList
    };

    await writeJson(`versions/${versionId}/manifest.json`, manifest);
    // 2. Commit the manifest (conditional on the ETag we read, where the backend supports it).
    const conditions = current.exists
      ? (current.etag ? { ifMatch: current.etag } : undefined)
      : { ifNoneMatch: '*' };
    try {
      await writeJson(MANIFEST_KEY, manifest, conditions);
    } catch (err) {
      // A refusal is clear. Anything else may have been saved all the same.
      if (err.statusCode === 409 || !(await committedOrStopped(versionId))) throw err;
    }

    // 3. Version history + best-effort snapshot pruning (never fails the save).
    try {
      await addToHistory(manifest, current.value);
    } catch (err) {
      logError('Version history update failed', err);
    }

    // 4. Put it live. If that stops halfway, the next request of any instance goes on with it.
    try {
      await finishLive();
    } catch (err) {
      logError('Putting a saved version live failed', err);
      throw Object.assign(httpError(503, 'This was saved as a new version, but storage failed before all of it was live. The rest goes live the next time the studio can reach storage.', { expose: true }), { code: 'saved_not_live', cause: err });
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

  const updateSingleFile = (relPath, contentBuffer, summary, { actor, baseSha } = {}) =>
    updateFiles([{ path: relPath, content: contentBuffer, baseSha }], summary, { actor });

  /**
   * Saves one or more files as one version. Several files, or any with a `baseSha`: all of them or none, also when
   * storage fails halfway. `content: null` deletes a file. With a `baseSha`, a file is only replaced if it's still the
   * one that was read (null: only if there's none).
   */
  async function updateFiles(list, summary, { actor } = {}) {
    assertWritable();
    const changes = new Map();
    const shas = new Map();
    for (const { path: relPath, content, baseSha } of list) {
      const safePath = sanitizeRelativePath(relPath);
      if (changes.has(safePath)) throw httpError(400, `${safePath} is in this save twice`);
      if (content === null && safePath === 'index.html') throw httpError(400, 'Cannot delete entry file index.html');
      changes.set(safePath, content === null || Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8'));
      if (baseSha !== undefined) shas.set(safePath, baseSha);
    }
    if (!changes.size) throw httpError(400, 'Nothing to save');
    const designReport = designGate.check([...changes].filter(([, buf]) => buf !== null), { source: 'editor' });
    await ensureInitialized();
    const manifest = await lock.run(async () => {
      const current = await readManifestOrThrow();
      if (!current.exists || !isValidManifest(current.value)) throw storageUnavailable();
      const files = await loadCurrent(current.value);
      for (const [safePath, baseSha] of shas) {
        // Like GET /api/site/file: a deleted file's object can outlive the manifest.
        const now = files.get(safePath) ?? await backend.getObject(`live/${safePath}`);
        if ((now ? sha256(now) : null) !== baseSha) {
          throw Object.assign(httpError(409, `${safePath} changed since you read it, so nothing was saved. Read it again first.`), { code: 'file_changed' });
        }
      }
      for (const [safePath, buf] of changes) {
        if (buf === null) files.delete(safePath);
        else files.set(safePath, buf);
      }
      const [first] = changes.keys();
      return saveUnlocked(files, {
        source: 'editor',
        summary: summary || (changes.size > 1 ? `Updated ${changes.size} files` : `Updated ${first}`),
        actor,
        onlyAfter: current.value.versionId
      });
    });
    return attachDesignReport(manifest, designReport);
  }

  async function deleteSingleFile(relPath, { actor } = {}) {
    assertWritable();
    const safePath = sanitizeRelativePath(relPath);
    if (safePath === 'index.html') {
      throw httpError(400, 'Cannot delete entry file index.html');
    }
    await ensureInitialized();
    return lock.run(async () => {
      const current = await readManifestOrThrow();
      if (!current.exists || !isValidManifest(current.value)) throw storageUnavailable();
      const files = await loadCurrent(current.value);
      if (!files.has(safePath)) {
        throw httpError(404, `File not found: ${safePath}`);
      }
      files.delete(safePath);
      return saveUnlocked(files, {
        source: 'editor',
        summary: `Deleted ${safePath}`,
        actor,
        onlyAfter: current.value.versionId
      });
    });
  }

  async function listVersions() {
    await ensureInitialized();
    const list = await readJson(HISTORY_KEY, []);
    return Array.isArray(list) ? list : [];
  }

  function assertVersionId(versionId) {
    if (!VERSION_ID_RE.test(String(versionId || ''))) {
      throw httpError(400, 'Invalid version ID');
    }
  }

  /** A version's manifest: its files with sizes and (for versions saved since v2.0.12) content hashes. */
  async function getVersion(versionId) {
    assertVersionId(versionId);
    const snapshotManifest = await readJson(`versions/${versionId}/manifest.json`, null);
    if (!snapshotManifest || !Array.isArray(snapshotManifest.files)) {
      throw httpError(404, `Version snapshot not found: ${versionId}`);
    }
    return snapshotManifest;
  }

  /** One file's bytes as it was in a version. */
  async function readVersionFile(versionId, relPath) {
    const snapshotManifest = await getVersion(versionId);
    const safePath = sanitizeRelativePath(relPath);
    const meta = snapshotManifest.files.find((f) => f.path === safePath);
    const buf = meta ? await backend.getObject(`versions/${versionId}/files/${safePath}`) : null;
    if (!buf) throw httpError(404, `${safePath} is not in this version`);
    return { meta, buf };
  }

  async function describeVersion(versionId) {
    const history = (await readJson(HISTORY_KEY, [])) || [];
    const entry = Array.isArray(history) ? history.find((v) => v.versionId === versionId) : null;
    return entry?.summary ? `"${String(entry.summary).slice(0, 80)}"` : `version ${versionId}`;
  }

  /**
   * Makes a version live again. With `path`, restores only that file from the version and keeps the rest
   * of the current site.
   */
  async function restoreVersion(versionId, { path: relPath, actor } = {}) {
    assertWritable();
    if (relPath) {
      const { buf } = await readVersionFile(versionId, relPath);
      const safePath = sanitizeRelativePath(relPath);
      const label = await describeVersion(versionId);
      return updateSingleFile(safePath, buf, `Restored ${safePath} from ${label}`, { actor });
    }
    const snapshotManifest = await getVersion(versionId);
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
      summary: `Restored ${await describeVersion(versionId)}`,
      actor
    });
  }

  /** Pins a version so it is kept beyond the newest MAX_VERSIONS, or unpins it. */
  async function setVersionPinned(versionId, pinned) {
    assertWritable();
    assertVersionId(versionId);
    await ensureInitialized();
    return lock.run(async () => {
      const history = (await readJson(HISTORY_KEY, [])) || [];
      const list = Array.isArray(history) ? history : [];
      const entry = list.find((v) => v.versionId === versionId);
      if (!entry) throw httpError(404, `Version not found: ${versionId}`);
      if (pinned && !entry.pinned && list.filter((v) => v.pinned).length >= MAX_PINNED_VERSIONS) {
        throw httpError(409, `You can pin up to ${MAX_PINNED_VERSIONS} versions. Unpin one first.`, { expose: true });
      }
      if (pinned) entry.pinned = true;
      else delete entry.pinned;
      await writeJson(HISTORY_KEY, list);
      return list;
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

  // The watsonx.ai project this deployment made (src/watsonxProject.js): its ID, never anything secret.
  const getWatsonxProject = () => readJson('_meta/watsonx-project.json', null);
  const saveWatsonxProject = (value) => {
    assertWritable();
    return writeJson('_meta/watsonx-project.json', value);
  };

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

  const isEpoch = (n) => Number.isInteger(n) && n >= 0;

  /** With passkeys a damaged file throws: read as 0 it would bring back sessions that were signed out. */
  function epochIn(res) {
    if (!res.exists) return 0;
    if (!isEpoch(res.value?.epoch)) throw storageUnavailable(new Error('session-epoch.json has no epoch'));
    return res.value.epoch;
  }

  async function getSessionEpoch() {
    if (config.signinMethod === 'passkey') return epochIn(await readJsonStrict('_meta/session-epoch.json'));
    const data = await readJson('_meta/session-epoch.json', null);
    const n = Number(data?.epoch);
    return isEpoch(n) ? n : 0;
  }

  /** Starts a new epoch, which ends every session. With `from`, only if that is still the current one: else null. */
  async function bumpSessionEpoch({ from } = {}) {
    assertWritable();
    if (config.signinMethod === 'passkey') {
      let moved = false;
      const next = await updateIfUnchanged('_meta/session-epoch.json', epochIn, (current) => {
        moved = from !== undefined && current !== from;
        return moved ? null : current + 1;
      }, (epoch) => ({ epoch, updatedAt: new Date().toISOString() }));
      return moved ? null : next;
    }
    return lock.run(async () => {
      const current = await getSessionEpoch();
      if (from !== undefined && current !== from) return null;
      const next = current + 1;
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
  function usersIn(res) {
    if (!res.exists) return [];
    const list = Array.isArray(res.value?.users) ? res.value.users : null;
    if (!list) throw storageUnavailable(new Error('users.json has no users list'));
    return list.filter((u) => u && typeof u.email === 'string');
  }

  async function getUsers() {
    return usersIn(await readJsonStrict('_meta/users.json'));
  }

  async function updateUsers(mutator) {
    assertWritable();
    // With passkeys this list alone says whose sign-in still counts, so a slow write from the other instance must not
    // bring back someone who was just removed.
    if (config.signinMethod === 'passkey') {
      return updateIfUnchanged('_meta/users.json', usersIn, mutator, (users) => ({ version: 1, updatedAt: new Date().toISOString(), users }));
    }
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

  // ---------- Passkeys, invite links and used launch links (_meta/passkeys.json, studio only) ----------
  function passkeysIn(res) {
    if (!res.exists) return { version: 1, accounts: [], invites: [], launchUsed: [], answered: [] };
    const doc = res.value;
    if (!doc || typeof doc !== 'object' || !['accounts', 'invites', 'launchUsed', 'answered'].every((k) => Array.isArray(doc[k]))) {
      throw storageUnavailable(new Error('passkeys.json is not readable'));
    }
    return doc;
  }

  /** Strict: an unreadable file throws, so nobody signs in on a guess. The site app has no business with it. */
  async function getPasskeys() {
    assertWritable();
    return passkeysIn(await readJsonStrict('_meta/passkeys.json'));
  }

  /**
   * Changes the passkey file in one conditional write: what `mutator(doc)` checked still holds when it is saved, on every
   * instance. Saving a passkey and using up its link are one change here. The mutator throws to refuse, and may run again.
   */
  async function updatePasskeys(mutator) {
    assertWritable();
    return updateIfUnchanged('_meta/passkeys.json', passkeysIn, mutator, (doc) => ({ ...doc, version: 1, updatedAt: new Date().toISOString() }));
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

  /** The watched public GitHub repo, or null. Its webhook secret is encrypted (deploy.js). */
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
    return { entries, lastBy, ...(data?.secretsSealed === true ? { secretsSealed: true } : {}) }; // deploy.js: sealStoredSecret
  }

  async function updateDeployLog(mutator) {
    assertWritable();
    return lock.run(async () => {
      const current = await getDeployLog();
      const next = await mutator({ ...current, entries: [...current.entries], lastBy: { ...current.lastBy } });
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
    getPasskeys,
    updatePasskeys,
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
    updateFiles,
    deleteSingleFile,
    listVersions,
    getVersion,
    readVersionFile,
    restoreVersion,
    setVersionPinned,
    isBootstrapConsumed,
    consumeBootstrap,
    markBootstrapConsumed,
    getTokenUsage,
    getWatsonxProject,
    saveWatsonxProject,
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
