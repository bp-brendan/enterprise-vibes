// Deploy from a repo: deploy keys (ev_deploy_…) for CI uploads, and an optional webhook that watches a
// public GitHub repo. Both end in the same deploy: a full-site replace through storage.saveSiteFiles, so
// the snapshot history, the Carbon gate and the data-backup rules all apply unchanged.
import crypto from 'node:crypto';
import { httpError, logError } from './errors.js';
import { createSecretBox } from './secret-box.js';
import { extractTarGz, normalizeSubfolder } from './tar.js';
import { MAX_UNCOMPRESSED_BYTES, MAX_ZIP_FILES } from './zip.js';

export const DEPLOY_KEY_PREFIX = 'ev_deploy_';
export const MAX_ACTIVE_DEPLOY_KEYS = 5;
export const DEPLOY_KEY_TTL_DAYS = [30, 90, 180, 365];
export const RECENT_DELIVERIES = 50; // X-GitHub-Delivery ids remembered for dedupe
const STALE_ACCEPTED_MS = 10 * 60 * 1000; // an 'accepted' deploy older than this is treated as lost
export const DEPLOY_MIN_INTERVAL_MS = 60 * 1000; // one deploy a minute per key (or for the webhook)
export const DEPLOY_DAILY_LIMIT = 30; // per deployment, rolling 24 hours
export const MAX_TARBALL_BYTES = 15 * 1024 * 1024; // compressed GitHub tarball
export const MAX_HOOK_BODY_BYTES = 5 * 1024 * 1024; // GitHub push payloads are usually a few KB
const DAY_MS = 24 * 60 * 60 * 1000;
const GITHUB_FETCH_TIMEOUT_MS = 10 * 1000;
const TARBALL_FETCH_TIMEOUT_MS = 30 * 1000;
const USER_AGENT = 'enterprise-vibes-clubhouse';

const LABEL_RE = /^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,99}$/;
const COMMIT_RE = /^[0-9a-f]{7,40}$/i;
const REF_RE = /^[A-Za-z0-9._/-]{1,120}$/;
const REPO_RE = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const GITHUB_REPO_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9_.-]{1,100}$/;
const BRANCH_RE = /^[A-Za-z0-9._/-]{1,100}$/;
const SHA40_RE = /^[0-9a-f]{40}$/;

function hashKey(raw) {
  return crypto.createHash('sha256').update(String(raw || ''), 'utf8').digest('hex');
}

function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function base64Url(buf) {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function cleanText(value, max) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);
}

function isValidRef(ref) {
  return REF_RE.test(ref) && !ref.includes('..') && !ref.startsWith('/') && !ref.endsWith('/');
}

/** Validates the optional { commit, ref, repo } fields a CI upload sends. Throws 400 with a clear message. */
export function parseDeployInfo(body, fallbackRepo) {
  const out = {};
  if (body?.commit !== undefined && body.commit !== null && body.commit !== '') {
    const commit = String(body.commit).trim();
    if (!COMMIT_RE.test(commit)) throw httpError(400, '"commit" must be a git commit SHA: 7 to 40 hexadecimal characters.');
    out.commit = commit.toLowerCase();
  }
  if (body?.ref !== undefined && body.ref !== null && body.ref !== '') {
    const ref = String(body.ref).trim().replace(/^refs\/(heads|tags)\//, '');
    if (!isValidRef(ref)) throw httpError(400, '"ref" must be a branch or tag name (letters, digits, ".", "_", "-", "/"; up to 120 characters).');
    out.ref = ref;
  }
  if (body?.repo !== undefined && body.repo !== null && body.repo !== '') {
    const repo = String(body.repo).trim();
    if (!REPO_RE.test(repo) || repo.includes('..')) throw httpError(400, '"repo" must look like "owner/name".');
    out.repo = repo;
  }
  out.repo = out.repo || cleanText(fallbackRepo, 100) || 'repository';
  return out;
}

/** "Deployed from <repo>@<sha7> (<ref>)"; parts without a value are left out. */
export function deploySummary({ repo, commit, ref }) {
  return `Deployed from ${repo}${commit ? `@${commit.slice(0, 7)}` : ''}${ref ? ` (${ref})` : ''}`;
}

const RECONNECT = "The studio can't read this webhook's secret any more, because its SESSION_SECRET changed. Connect the repo again: in the studio, open Upload, Connect a repo, click Regenerate secret, and paste the new secret into the webhook in GitHub.";

/** Stable, CI-friendly error body: always { ok:false, error, code, errors:[{message,…}] }. */
export function deployErrorBody(err) {
  const known = Number.isInteger(err?.statusCode) && err.statusCode >= 400 && (err.statusCode < 500 || err.expose === true);
  const status = known ? err.statusCode : 500;
  const message = known ? String(err?.message || 'Deploy failed') : 'Deploy failed on the server. Try again in a minute.';
  if (status === 422 && err?.designReport) {
    const report = err.designReport;
    const errors = (report.violations || [])
      .filter((v) => v.severity === 'error')
      .map((v) => ({ path: v.path || null, line: v.line ?? null, rule: v.rule, message: v.message, fix: v.fix || null }));
    const warnings = (report.violations || [])
      .filter((v) => v.severity !== 'error')
      .map((v) => ({ path: v.path || null, line: v.line ?? null, rule: v.rule, message: v.message, fix: v.fix || null }));
    return { status, body: { ok: false, code: 'carbon_check_failed', error: message, errors, warnings, designReport: report } };
  }
  const code = err?.code === 'saved_not_live' ? err.code : status === 429 ? 'rate_limited'
    : status === 413 ? 'too_large'
      : status === 401 ? 'unauthorized'
        : status === 403 ? 'forbidden'
          : status === 409 ? 'conflict'
          : status >= 500 ? (known ? 'upstream_error' : 'server_error')
            : 'invalid_bundle';
  const body = { ok: false, code, error: message, errors: [{ message }] };
  if (err?.retryAfterSec) body.retryAfterSec = err.retryAfterSec;
  return { status, body };
}

export function createDeployManager(config, { storage, fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
  // ---------- deploy keys ----------
  function isKeyActive(rec, currentMs = now()) {
    if (!rec || rec.revokedAt) return false;
    if (rec.expiresAt && Date.parse(rec.expiresAt) <= currentMs) return false;
    return true;
  }

  function publicKey(rec, lastBy = {}, currentMs = now()) {
    const last = lastBy[rec.id];
    return {
      id: rec.id,
      label: rec.label,
      prefix: rec.prefix,
      createdAt: rec.createdAt,
      expiresAt: rec.expiresAt,
      revokedAt: rec.revokedAt || null,
      lastDeployAt: last ? new Date(last).toISOString() : null,
      active: isKeyActive(rec, currentMs)
    };
  }

  async function listKeys() {
    const [keys, log] = await Promise.all([storage.getDeployKeys(), storage.getDeployLog()]);
    const currentMs = now();
    return keys.map((k) => publicKey(k, log.lastBy, currentMs));
  }

  async function countActiveKeys() {
    const keys = await storage.getDeployKeys();
    const currentMs = now();
    return keys.filter((k) => isKeyActive(k, currentMs)).length;
  }

  async function createKey({ label, ttlDays = 90 } = {}) {
    const ttl = Number(ttlDays);
    if (!DEPLOY_KEY_TTL_DAYS.includes(ttl)) throw httpError(400, `ttlDays must be one of ${DEPLOY_KEY_TTL_DAYS.join(', ')}`);
    const name = cleanText(label, 200); // validated below (max 100), never silently truncated
    if (!LABEL_RE.test(name)) {
      throw httpError(400, 'Name the key after its repo (for example "my-org/my-site"): letters, digits, spaces, ".", "_", "-" and "/", up to 100 characters.');
    }
    const key = `${DEPLOY_KEY_PREFIX}${base64Url(crypto.randomBytes(32))}`;
    const currentMs = now();
    const record = {
      id: `dk_${crypto.randomBytes(6).toString('hex')}`,
      label: name,
      prefix: `${key.slice(0, DEPLOY_KEY_PREFIX.length + 4)}…`,
      hash: hashKey(key),
      createdAt: new Date(currentMs).toISOString(),
      expiresAt: new Date(currentMs + ttl * DAY_MS).toISOString(),
      revokedAt: null
    };
    await storage.updateDeployKeys((existing) => {
      if (existing.filter((k) => isKeyActive(k, currentMs)).length >= MAX_ACTIVE_DEPLOY_KEYS) {
        throw httpError(400, `You can have at most ${MAX_ACTIVE_DEPLOY_KEYS} active deploy keys. Revoke one first.`);
      }
      return [record, ...existing].slice(0, 25);
    });
    return { key, record: publicKey(record, {}, currentMs) };
  }

  async function revokeKey(id) {
    const keyId = String(id || '').trim();
    let found = false;
    await storage.updateDeployKeys((existing) => {
      const idx = existing.findIndex((k) => k.id === keyId);
      if (idx === -1) return null;
      found = true;
      if (existing[idx].revokedAt) return null;
      existing[idx] = { ...existing[idx], revokedAt: new Date(now()).toISOString() };
      return existing;
    });
    if (!found) throw httpError(404, `Deploy key not found: ${keyId}`);
    return { ok: true, id: keyId };
  }

  /** Session for an ev_deploy_ bearer, or null (unknown, expired or revoked: never falls back). */
  async function authenticate(rawKey) {
    if (!String(rawKey || '').startsWith(DEPLOY_KEY_PREFIX)) return null;
    const incoming = hashKey(rawKey);
    const keys = await storage.getDeployKeys();
    const currentMs = now();
    const match = keys.find((k) => isKeyActive(k, currentMs) && timingSafeEqualStr(k.hash, incoming));
    if (!match) return null;
    return { method: 'deploy-key', isOwnerBrowser: false, keyId: match.id, keyLabel: match.label, email: 'deploy-key' };
  }

  // ---------- rate limits (persisted in _meta/deploy-log.json so restarts don't reset them) ----------
  function rateLimited(message, retryAfterSec) {
    const err = httpError(429, message);
    err.retryAfterSec = Math.max(1, Math.ceil(retryAfterSec));
    return err;
  }

  /** Reserves a deploy slot for `by` (a key id, or "webhook"). Throws 429 with retryAfterSec. */
  async function reserveDeploy(by) {
    const currentMs = now();
    await storage.updateDeployLog((log) => {
      const entries = log.entries.filter((e) => currentMs - e.at < DAY_MS).sort((a, b) => a.at - b.at);
      const last = Number(log.lastBy[by]) || 0;
      if (last && currentMs - last < DEPLOY_MIN_INTERVAL_MS) {
        throw rateLimited('Only one deploy a minute is allowed for each deploy key. Try again shortly.', (last + DEPLOY_MIN_INTERVAL_MS - currentMs) / 1000);
      }
      if (entries.length >= DEPLOY_DAILY_LIMIT) {
        throw rateLimited(`This studio allows ${DEPLOY_DAILY_LIMIT} deploys a day.`, (entries[0].at + DAY_MS - currentMs) / 1000);
      }
      entries.push({ at: currentMs, by });
      return { ...log, entries, lastBy: { ...log.lastBy, [by]: currentMs } };
    });
  }

  async function deployUsage() {
    const log = await storage.getDeployLog();
    const currentMs = now();
    return { last24h: log.entries.filter((e) => currentMs - e.at < DAY_MS).length, dailyLimit: DEPLOY_DAILY_LIMIT };
  }

  /** Full-site replace with deploy labelling. Carbon enforce failures throw 422 (err.designReport). */
  async function deployFiles(fileMap, info, via) {
    const deploy = { via, repo: info.repo, ...(info.commit ? { commit: info.commit } : {}), ...(info.ref ? { ref: info.ref } : {}) };
    return storage.saveSiteFiles(fileMap, { source: via === 'github-webhook' ? 'repo-webhook' : 'deploy-key', summary: deploySummary(info), deploy });
  }

  // ---------- watch a public GitHub repo ----------
  // GitHub signs with a secret the studio has to know as it is. The site app can read the bucket, so it's kept encrypted.
  const box = createSecretBox({ sessionSecret: config.sessionSecret, purpose: 'repo-webhook-secret' });
  const withSealedSecret = ({ secret, ...w }) => (typeof secret === 'string' ? { ...w, sealed: box.seal(secret) } : w);
  /** The webhook's secret. Null when SESSION_SECRET isn't the one it was saved with: the repo has to be connected again. */
  const secretOf = (w) => (w?.sealed ? box.open(w.sealed) : null);

  /** From now on a secret kept as it is isn't one this studio saved. In the deploy log: the file itself could be replaced. */
  async function noteSealed() {
    if (!(await storage.getDeployLog()).secretsSealed) await storage.updateDeployLog((log) => ({ ...log, secretsSealed: true }));
  }

  /**
   * Once: encrypts a secret that an earlier version kept as it was. Later ones are dropped. Noted at start also when no repo is
   * watched (`note`); a stranger's request to the webhook writes nothing then.
   */
  async function sealStoredSecret({ note = true } = {}) {
    const { secretsSealed } = await storage.getDeployLog();
    const watch = await storage.updateRepoWatch((current) => {
      if (current?.secret === undefined) return undefined;
      const { secret, ...rest } = current;
      return rest.sealed || secretsSealed ? rest : withSealedSecret(current);
    });
    if (watch || note) await noteSealed();
    if (watch && secretOf(watch) === null) logError('Watching a repo', new Error(RECONNECT));
  }

  let sealing = null; // by whoever needs the watched repo first, also before the one at start is done
  const sealed = () => (sealing ||= sealStoredSecret({ note: false }).catch((err) => {
    sealing = null;
    throw err;
  }));

  const readWatch = async () => {
    await sealed();
    return storage.getRepoWatch();
  };
  const updateWatch = async (mutator) => {
    await sealed();
    await noteSealed();
    return storage.updateRepoWatch(async (current) => {
      if (current) delete current.secret; // only ever a new one, from here
      const next = await mutator(current);
      return next ? withSealedSecret(next) : next;
    });
  };

  function publicWatch(w, { includeSecret = false } = {}) {
    if (!w) return null;
    return {
      repo: w.repo,
      branch: w.branch,
      subfolder: w.subfolder || '',
      note: w.note || '',
      createdAt: w.createdAt,
      updatedAt: w.updatedAt,
      secretSetAt: w.secretSetAt,
      lastDelivery: w.lastDelivery || null,
      ...(secretOf(w) === null ? { reconnect: true } : {}),
      ...(includeSecret ? { secret: secretOf(w) } : {})
    };
  }

  async function getWatch() {
    return publicWatch(await readWatch());
  }

  async function githubGet(path) {
    let res;
    try {
      res = await fetchImpl(`https://api.github.com${path}`, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': USER_AGENT, 'X-GitHub-Api-Version': '2022-11-28' },
        redirect: 'follow',
        signal: AbortSignal.timeout(GITHUB_FETCH_TIMEOUT_MS)
      });
    } catch {
      throw httpError(502, "Couldn't reach GitHub to check the repo. Try again in a minute.", { expose: true });
    }
    return res;
  }

  /** Unauthenticated GitHub API check: the repo (and branch) must exist and be public. */
  async function checkPublicRepo(repo, branch) {
    const res = await githubGet(`/repos/${repo}`);
    if (res.status === 404) {
      throw httpError(400, `GitHub has no public repo called "${repo}". Private repos can't be watched: use the GitHub Actions workflow with a deploy key instead.`);
    }
    if (res.status === 403 || res.status === 429) {
      throw httpError(503, "GitHub's API is limiting requests from this studio right now. Try again in a few minutes.", { expose: true });
    }
    if (!res.ok) throw httpError(502, `GitHub answered ${res.status} when checking the repo. Try again later.`, { expose: true });
    const info = await res.json().catch(() => ({}));
    if (info.private !== false || info.visibility && info.visibility !== 'public') {
      throw httpError(400, `"${repo}" is not a public repo. Use the GitHub Actions workflow with a deploy key instead.`);
    }
    const canonical = typeof info.full_name === 'string' && GITHUB_REPO_RE.test(info.full_name) ? info.full_name : repo;
    const branchRes = await githubGet(`/repos/${canonical}/branches/${encodeURIComponent(branch)}`);
    if (branchRes.status === 404) throw httpError(400, `"${canonical}" has no branch called "${branch}".`);
    return canonical;
  }

  function newSecret() {
    return base64Url(crypto.randomBytes(32));
  }

  /** Creates or updates the watched repo. A new watch, a different repo or one to connect again always gets a new secret. */
  async function setWatch(body) {
    const repo = String(body?.repo || '').trim().replace(/^https:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/\/+$/, '');
    if (!GITHUB_REPO_RE.test(repo) || repo.includes('..')) throw httpError(400, 'Enter the repo as owner/name, for example "my-org/my-site".');
    const branch = String(body?.branch || 'main').trim();
    if (!isValidRef(branch) || !BRANCH_RE.test(branch)) throw httpError(400, 'Enter a branch name, for example "main".');
    const subfolder = normalizeSubfolder(body?.subfolder);
    const note = cleanText(body?.note, 200);
    const canonical = await checkPublicRepo(repo, branch);
    const iso = new Date(now()).toISOString();
    let created = false;
    const saved = await updateWatch((current) => {
      const sameRepo = current && current.repo.toLowerCase() === canonical.toLowerCase();
      const secret = sameRepo ? secretOf(current) : null;
      created = !secret;
      return {
        repo: canonical,
        branch,
        subfolder,
        note,
        secret: secret || newSecret(),
        secretSetAt: secret ? current.secretSetAt : iso,
        createdAt: sameRepo ? current.createdAt : iso,
        updatedAt: iso,
        lastDelivery: sameRepo ? current.lastDelivery || null : null,
        ...(sameRepo && current.lastDeployedCommit ? { lastDeployedCommit: current.lastDeployedCommit } : {}),
        ...(sameRepo && Array.isArray(current.recentDeliveries) ? { recentDeliveries: current.recentDeliveries } : {})
      };
    });
    return { watch: publicWatch(saved, { includeSecret: created }), secretShown: created };
  }

  async function regenerateSecret() {
    const iso = new Date(now()).toISOString();
    const saved = await updateWatch((current) => {
      if (!current) throw httpError(404, 'No repo is being watched.');
      return { ...current, secret: newSecret(), secretSetAt: iso, updatedAt: iso };
    });
    return { watch: publicWatch(saved, { includeSecret: true }), secretShown: true };
  }

  async function removeWatch() {
    await updateWatch(() => null);
    return { ok: true };
  }

  function signatureMatches(secret, rawBody, header) {
    const sig = String(header || '');
    if (!secret || !/^sha256=[0-9a-f]{64}$/i.test(sig)) return false;
    const expected = crypto.createHmac('sha256', secret).update(rawBody).digest();
    const given = Buffer.from(sig.slice(7), 'hex');
    return given.length === expected.length && crypto.timingSafeEqual(given, expected);
  }

  /** Merges `result` into lastDelivery (and optional extra watch fields). Never throws. */
  async function recordDelivery(result, extra = () => ({})) {
    try {
      await updateWatch((current) => (current ? { ...current, ...extra(current), lastDelivery: { at: new Date(now()).toISOString(), ...result } } : undefined));
    } catch (err) {
      logError('Recording the webhook result failed', err);
    }
  }

  async function fetchTarball(repo, sha) {
    const url = `https://codeload.github.com/${repo}/tar.gz/${sha}`;
    let res;
    try {
      res = await fetchImpl(url, {
        headers: { 'User-Agent': USER_AGENT },
        redirect: 'follow',
        signal: AbortSignal.timeout(TARBALL_FETCH_TIMEOUT_MS)
      });
    } catch {
      throw httpError(502, "Couldn't download the commit from GitHub (timed out or unreachable).", { expose: true });
    }
    if (res.url) {
      const host = (() => {
        try {
          return new URL(res.url).hostname;
        } catch {
          return '';
        }
      })();
      if (host && host !== 'codeload.github.com') throw httpError(502, 'GitHub redirected the download somewhere unexpected.', { expose: true });
    }
    if (!res.ok) throw httpError(502, `GitHub answered ${res.status} for the commit download.`, { expose: true });
    const declared = Number(res.headers?.get?.('content-length'));
    if (Number.isFinite(declared) && declared > MAX_TARBALL_BYTES) {
      throw httpError(413, `The repo download is larger than ${MAX_TARBALL_BYTES / 1024 / 1024} MB.`);
    }
    const chunks = [];
    let total = 0;
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      for (;;) {
        let step;
        try {
          step = await reader.read();
        } catch {
          throw httpError(502, 'The download from GitHub was interrupted.', { expose: true });
        }
        if (step.done) break;
        total += step.value.length;
        if (total > MAX_TARBALL_BYTES) {
          reader.cancel().catch(() => {});
          throw httpError(413, `The repo download is larger than ${MAX_TARBALL_BYTES / 1024 / 1024} MB.`);
        }
        chunks.push(Buffer.from(step.value));
      }
    } else {
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > MAX_TARBALL_BYTES) throw httpError(413, `The repo download is larger than ${MAX_TARBALL_BYTES / 1024 / 1024} MB.`);
      chunks.push(buf);
    }
    return Buffer.concat(chunks);
  }

  // Background deploys started by the webhook (tests and shutdown can await them).
  const pendingDeploys = new Set();
  async function idle() {
    while (pendingDeploys.size) await Promise.allSettled([...pendingDeploys]);
  }

  /** Reserves a slot, downloads the pinned commit, publishes it and records deployed/failed. Never throws. */
  async function runWebhookDeploy(watch, sha, deliveryId) {
    const info = { repo: watch.repo, commit: sha, ref: watch.branch };
    try {
      await reserveDeploy('webhook');
      const gz = await fetchTarball(watch.repo, sha);
      const { files, skipped } = extractTarGz(gz, { subfolder: watch.subfolder || '', maxUnpackedBytes: MAX_UNCOMPRESSED_BYTES, maxFiles: MAX_ZIP_FILES });
      const manifest = await deployFiles(files, info, 'github-webhook');
      await recordDelivery(
        { ok: true, status: 'deployed', commit: sha, versionId: manifest.versionId, files: manifest.files.length, skipped: skipped.length, deliveryId },
        () => ({ lastDeployedCommit: sha })
      );
    } catch (err) {
      const { status, body } = deployErrorBody(err);
      if (body.code === 'server_error') logError('Webhook deploy failed', err);
      await recordDelivery({ ok: false, status: 'failed', commit: sha, httpStatus: status, code: body.code || null, error: String(body.error || 'Deploy failed').slice(0, 300), deliveryId });
    }
  }

  /**
   * Handles one GitHub delivery. Signature and payload checks run before replying; a push to the watched
   * branch is answered 202 at once and deployed in the background (GitHub gives up after 10 seconds).
   * Returns { status, body } and never throws for client-visible outcomes. rawBody is the exact bytes GitHub signed.
   */
  async function handleGithubHook({ rawBody, event, signature, contentType, deliveryId }) {
    const watch = await readWatch();
    if (!watch) return { status: 404, body: { ok: false, code: 'not_configured', error: 'No repo is being watched by this studio.', errors: [{ message: 'No repo is being watched by this studio.' }] } };
    const secret = secretOf(watch);
    if (secret === null) return { status: 503, body: { ok: false, code: 'reconnect', error: RECONNECT, errors: [{ message: RECONNECT }] } };
    if (!signatureMatches(secret, rawBody, signature)) {
      return { status: 401, body: { ok: false, code: 'bad_signature', error: 'Invalid or missing X-Hub-Signature-256.', errors: [{ message: 'Invalid or missing X-Hub-Signature-256.' }] } };
    }
    const ev = String(event || '').toLowerCase();
    if (ev === 'ping') return { status: 200, body: { ok: true, pong: true, repo: watch.repo, branch: watch.branch } };
    const ignore = (reason) => ({ status: 202, body: { ok: true, ignored: true, reason } });
    if (ev !== 'push') return ignore(`Only push events deploy (got "${ev || 'none'}").`);

    let payload;
    try {
      let text = rawBody.toString('utf8');
      if (/^application\/x-www-form-urlencoded/i.test(String(contentType || ''))) text = new URLSearchParams(text).get('payload') || '';
      payload = JSON.parse(text);
    } catch {
      return { status: 400, body: { ok: false, code: 'bad_payload', error: 'The push payload is not valid JSON.', errors: [{ message: 'The push payload is not valid JSON.' }] } };
    }
    const fullName = String(payload?.repository?.full_name || '');
    if (fullName.toLowerCase() !== watch.repo.toLowerCase()) return ignore(`Push is for "${fullName}", not the watched repo "${watch.repo}".`);
    if (payload?.ref !== `refs/heads/${watch.branch}`) return ignore(`Push is to "${payload?.ref}", not refs/heads/${watch.branch}.`);
    const sha = String(payload?.after || '').toLowerCase();
    if (payload?.deleted === true || !SHA40_RE.test(sha) || /^0+$/.test(sha)) return ignore('Branch deleted or no commit to deploy.');

    // Duplicates (GitHub redelivery, or the same commit pushed again) are answered 200 without using quota.
    const delivery = cleanText(deliveryId, 80) || null;
    let duplicate = null;
    const accepted = await updateWatch((current) => {
      if (!current || current.repo !== watch.repo) return undefined;
      const recent = Array.isArray(current.recentDeliveries) ? current.recentDeliveries : [];
      if (delivery && recent.includes(delivery)) {
        duplicate = { reason: 'duplicate_delivery', message: `Delivery ${delivery} was already received.` };
        return undefined;
      }
      const last = current.lastDelivery;
      const inFlight = last && last.status === 'accepted' && last.commit === sha && now() - Date.parse(last.at) < STALE_ACCEPTED_MS;
      if (current.lastDeployedCommit === sha || inFlight) {
        duplicate = { reason: 'already_deployed', message: `${sha.slice(0, 7)} is already ${inFlight ? 'being deployed' : 'deployed'}.` };
        return { ...current, recentDeliveries: delivery ? [...recent, delivery].slice(-RECENT_DELIVERIES) : recent };
      }
      return {
        ...current,
        recentDeliveries: delivery ? [...recent, delivery].slice(-RECENT_DELIVERIES) : recent,
        lastDelivery: { at: new Date(now()).toISOString(), ok: null, status: 'accepted', commit: sha, deliveryId: delivery }
      };
    });
    if (duplicate) return { status: 200, body: { ok: true, duplicate: true, reason: duplicate.reason, message: duplicate.message, commit: sha } };
    if (!accepted) return { status: 404, body: { ok: false, code: 'not_configured', error: 'No repo is being watched by this studio.', errors: [{ message: 'No repo is being watched by this studio.' }] } };

    const job = runWebhookDeploy(watch, sha, delivery).finally(() => pendingDeploys.delete(job));
    pendingDeploys.add(job);
    return { status: 202, body: { ok: true, accepted: true, commit: sha, message: `Accepted ${sha.slice(0, 7)}; deploying in the background. The studio shows the result in Upload, Connect a repo.` } };
  }

  return {
    listKeys,
    countActiveKeys,
    createKey,
    revokeKey,
    authenticate,
    reserveDeploy,
    deployUsage,
    deployFiles,
    getWatch,
    setWatch,
    regenerateSecret,
    removeWatch,
    handleGithubHook,
    sealStoredSecret,
    signatureMatches,
    idle
  };
}
