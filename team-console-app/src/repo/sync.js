/**
 * Teamspace configuration as code: keeps the console in step with a folder in the team's GitHub repo.
 *
 * - Import (on start, on a webhook push to the branch, on "Sync now"): read the folder at the branch head,
 *   validate every file, and apply it all or nothing.
 * - Export (on console edits): a pull request (`pull-request` mode) or a direct commit (`direct` mode).
 *   In `read-only` mode, or with no token, repo-managed sections can't be edited in the console.
 * - Team Notes and pinned outputs follow the console: they save at once and a debounced background sync
 *   commits them straight to the branch in any writable mode (never a pull request). An import only fills
 *   them when the console has none (a redeploy or restore).
 * - History and rollback through the GitHub API, with every apply/export/rollback in the audit log.
 */
import crypto from 'node:crypto';
import { httpError, logError } from '../errors.js';
import { createMutex } from '../mutex.js';
import {
  catalogJsonFromState,
  configPatchFromConsoleJson,
  consoleJsonFromConfig,
  diffFiles,
  filesFromModel,
  modelFromFiles,
  notesFromMarkdown,
  notesToMarkdown,
  REPO_FILES,
  scrubEmails,
  sectionsForChanges
} from './export.js';
import { createFakeGithub } from './fakeGithub.js';
import { createGithubClient, isValidBranch, isValidFolder, isValidRepoName } from './github.js';
import { architectureFromIbmCatalogJson } from '../services/ibmCatalog.js';

export const DEMO_WEBHOOK_SECRET = 'teamspace-demo-webhook-secret'; // pragma: allowlist secret
export const DEMO_REPO_NAME = 'demo-team/teamspace-config';
const INSIGHTS_TTL_MS = 2 * 60 * 1000;
const CAPABILITY_TTL_MS = 5 * 60 * 1000;
const PENDING_REFRESH_MS = 2 * 60 * 1000;
const BACKGROUND_SYNC_DELAY_MS = 15 * 1000;
const SECTION_LABELS = { config: 'console settings', notes: 'Team Notes', skills: 'Team Skills', catalog: 'Team Catalog' };

/** A display name that never carries an email address into GitHub. */
export function displayName(actor) {
  const raw = String(actor?.name || actor || 'Someone').trim();
  const clean = raw.includes('@') ? raw.split('@')[0] : raw;
  return clean.replace(/[\r\n<>]/g, ' ').slice(0, 60) || 'Someone';
}

function slugify(text) {
  return String(text || 'change')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'change';
}

function shortId() {
  return crypto.randomBytes(3).toString('hex');
}

function isTeamspaceFile(rel) {
  return REPO_FILES.includes(rel) || /^skills\/[^/]+\/SKILL\.md$/.test(rel);
}

/** JSON with object keys sorted, so two values compare equal whatever their key order. */
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/** True when a pinnedOutputs map pins at least one output. */
export function hasPins(pins) {
  return Boolean(pins) && typeof pins === 'object' && Object.values(pins).some((list) => Array.isArray(list) && list.length > 0);
}

function repoError(statusCode, message, code) {
  const err = httpError(statusCode, message);
  err.code = code;
  return err;
}

export function createRepoSync({
  config,
  store,
  catalogService,
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  backgroundSyncDelayMs = BACKGROUND_SYNC_DELAY_MS
} = {}) {
  const demoGithub = config.demoMode && config.demoRepo && !config.teamRepo ? createFakeGithub({ repo: DEMO_REPO_NAME, files: {} }) : null;
  const githubFetch = demoGithub ? demoGithub.fetch : fetchImpl;
  const token = demoGithub ? demoGithub.token : config.githubToken || '';
  const lock = createMutex();
  const background = new Set();
  const insightsCache = new Map();
  let capabilityCache = null;
  const backgroundJob = { timer: null, resolve: null, actor: null };

  function webhookSecret() {
    return config.repoWebhookSecret || (config.demoMode ? DEMO_WEBHOOK_SECRET : '');
  }

  function track(promise) {
    const p = Promise.resolve(promise).catch((err) => logError('Repo sync background task failed', err));
    background.add(p);
    p.finally(() => background.delete(p));
    return p;
  }

  async function whenIdle() {
    while (background.size) await Promise.all([...background]);
  }

  async function getConnection() {
    const st = await store.getRepoState();
    const o = st.connection;
    if (o?.disconnected) return null;
    const repo = o?.repo || config.teamRepo || (demoGithub ? DEMO_REPO_NAME : '');
    if (!repo || !isValidRepoName(repo)) return null;
    return {
      repo,
      branch: o?.branch || config.teamRepoBranch || 'main',
      path: o?.path || config.teamRepoPath || 'teamspace',
      mode: o?.mode || config.repoSyncMode || 'pull-request',
      source: o ? 'settings' : demoGithub ? 'demo' : 'deploy'
    };
  }

  function effectiveMode(conn) {
    if (!conn) return null;
    if (conn.mode !== 'read-only' && !token) return 'read-only';
    return conn.mode;
  }

  function client(conn) {
    return createGithubClient({ repo: conn.repo, token, fetchImpl: githubFetch });
  }

  function folderUrl(conn) {
    return `https://github.com/${conn.repo}/tree/${conn.branch.split('/').map(encodeURIComponent).join('/')}/${conn.path}`;
  }

  async function requireConnection() {
    const conn = await getConnection();
    if (!conn) throw repoError(409, 'No repo is linked. Link one in Settings → Repo.', 'repo_not_connected');
    return conn;
  }

  /** Throws a 403 when repo-managed sections can't be edited in the console. */
  async function assertWritable(conn = null) {
    const c = conn || (await getConnection());
    if (!c) return;
    if (effectiveMode(c) === 'read-only') {
      const why = token ? 'This console is in read-only sync mode' : 'No GitHub token is configured';
      throw repoError(403, `Managed in repo: ${why}. Edit ${c.path}/ in ${c.repo} on GitHub instead.`, 'repo_read_only');
    }
  }

  async function capability(conn, { refresh = false } = {}) {
    if (!conn) return null;
    const key = `${conn.repo}`;
    if (!refresh && capabilityCache && capabilityCache.key === key && now() - capabilityCache.at < CAPABILITY_TTL_MS) {
      return capabilityCache.value;
    }
    let value;
    try {
      const info = await client(conn).getRepo();
      const canWrite = Boolean(token) && (info.permissions ? info.permissions.push !== false : true);
      value = { tokenConfigured: Boolean(token), canRead: true, canWrite, private: info.private, defaultBranch: info.defaultBranch };
    } catch (err) {
      value = { tokenConfigured: Boolean(token), canRead: false, canWrite: false, error: err.message };
    }
    capabilityCache = { key, at: now(), value };
    return value;
  }

  /** The console's repo-managed state as a model. */
  async function currentModel() {
    const [cfg, notes, skills, spec] = await Promise.all([
      store.getConfig(),
      store.getNotes(),
      store.getAllSkillsForRepo(),
      store.getCatalogSpec()
    ]);
    return {
      console: consoleJsonFromConfig(cfg),
      notes: { title: notes.title, markdown: notes.markdown },
      skills,
      catalog: catalogJsonFromState(spec, cfg.teamCatalogDAs)
    };
  }

  async function applyModel(parsed, meta) {
    const cfg = await store.getConfig();
    // Optional files that are missing from the repo leave the console's own copy in place.
    const model = { ...parsed };
    // Team Notes and pins follow the console: the repo's copies only fill a console that has none.
    const notes = await store.getNotes();
    if (!model.notes || String(notes.markdown || '').trim()) {
      model.notes = { title: notes.title, markdown: notes.markdown };
    }
    if (!model.catalog) model.catalog = catalogJsonFromState(await store.getCatalogSpec(), cfg.teamCatalogDAs);
    const configPatch = configPatchFromConsoleJson(model.console, cfg);
    if (hasPins(cfg.pinnedOutputs)) configPatch.pinnedOutputs = structuredClone(cfg.pinnedOutputs);

    // IBM Cloud architectures listed in catalog.json become the console's Team Catalog entries.
    let teamDAs = Array.isArray(cfg.teamCatalogDAs) ? [...cfg.teamCatalogDAs] : [];
    const wanted = model.catalog.ibmArchitectures || [];
    const wantedIds = new Set(wanted.map((w) => w.id.toLowerCase()));
    for (const d of [...teamDAs]) {
      if (wantedIds.has(String(d.id).toLowerCase())) continue;
      const r = await catalogService.removeDaFromTeamCatalog({ id: d.id, consoleConfig: { teamCatalogDAs: teamDAs } });
      teamDAs = r.remaining;
    }
    for (const w of wanted) {
      if (teamDAs.some((d) => String(d.id).toLowerCase() === w.id.toLowerCase())) continue;
      const r = await catalogService.addDaToTeamCatalog({ da: w, consoleConfig: { teamCatalogDAs: teamDAs }, actorEmail: 'GitHub' });
      if (!r.alreadyPresent) teamDAs = [...teamDAs, r.item];
    }
    configPatch.teamCatalogDAs = teamDAs;

    await store.applyRepoModel({
      configPatch,
      notes: model.notes,
      skills: model.skills,
      catalogSpec: model.catalog,
      notesAuthor: meta.author || 'GitHub',
      appliedAt: new Date(now()).toISOString()
    });

    let catalogSync;
    try {
      catalogSync = await catalogService.syncRepoOfferings({
        offerings: model.catalog.offerings || [],
        prune: Boolean(model.catalog.prune),
        keepNames: teamDAs.map((d) => d.name)
      });
    } catch (err) {
      logError('Team Catalog sync from repo failed', err);
      catalogSync = { synced: false, error: "Can't update the Team Catalog right now.", results: [] };
    }
    await store.saveCatalogSpec({ lastSync: { ...catalogSync, at: new Date(now()).toISOString(), commitSha: meta.sha } });
    return catalogSync;
  }

  async function refreshPending(conn, { force = false } = {}) {
    const st = await store.getRepoState();
    const pending = Array.isArray(st.pendingPrs) ? st.pendingPrs : [];
    if (!pending.length) return [];
    if (!force && st.pendingCheckedAt && now() - Date.parse(st.pendingCheckedAt) < PENDING_REFRESH_MS) return pending;
    const gh = client(conn);
    const keep = [];
    for (const pr of pending) {
      try {
        const live = await gh.getPull(pr.number);
        if (live && live.state === 'open') keep.push(pr);
      } catch {
        keep.push(pr);
      }
    }
    await store.updateRepoState((s) => ({ ...s, pendingPrs: keep, pendingCheckedAt: new Date(now()).toISOString() }));
    return keep;
  }

  async function importLocked({ actor = 'Teamspace', reason = 'sync', force = false } = {}) {
    const conn = await getConnection();
    if (!conn) return { connected: false };
    let read;
    try {
      read = await client(conn).readFolder(conn.branch, conn.path);
    } catch (err) {
      await store.updateRepoState((s) => ({
        ...s,
        lastError: { at: new Date(now()).toISOString(), message: err.message || 'GitHub is not reachable right now.', errors: [], kind: 'unreachable' },
        lastSyncAt: new Date(now()).toISOString()
      }));
      return { ok: false, error: err.message };
    }
    const { commit, files, oversize } = read;
    const stamp = new Date(now()).toISOString();

    if (files.size === 0 && oversize.length === 0) {
      await store.updateRepoState((s) => ({ ...s, emptyFolder: true, headSha: commit.sha, lastError: null, lastSyncAt: stamp }));
      return { ok: true, empty: true, commitSha: commit.sha };
    }

    const st = await store.getRepoState();
    if (!force && st.lastApplied?.commitSha === commit.sha) {
      await store.updateRepoState((s) => ({ ...s, emptyFolder: false, headSha: commit.sha, lastSyncAt: stamp }));
      await refreshPending(conn).catch(() => {});
      return { ok: true, unchanged: true, commitSha: commit.sha };
    }

    const { model, errors, warnings } = modelFromFiles(files);
    for (const f of oversize) errors.push({ file: f, path: '/', message: 'is larger than 256 KB' });
    if (errors.length || !model) {
      const message = `${errors.length} problem${errors.length === 1 ? '' : 's'} in ${conn.path}/ at ${commit.sha.slice(0, 7)}; nothing was applied.`;
      await store.updateRepoState((s) => ({
        ...s,
        emptyFolder: false,
        headSha: commit.sha,
        lastSyncAt: stamp,
        lastError: { at: stamp, commitSha: commit.sha, url: commit.htmlUrl, message, errors: errors.slice(0, 50), kind: 'invalid' }
      }));
      await store.appendAudit({ action: 'apply-failed', actor, commitSha: commit.sha, detail: `${reason}: ${errors[0].file} ${errors[0].path} ${errors[0].message}` });
      return { ok: false, commitSha: commit.sha, errors };
    }

    const catalogSync = await applyModel(model, { author: commit.author, sha: commit.sha });
    await store.updateRepoState((s) => ({
      ...s,
      emptyFolder: false,
      headSha: commit.sha,
      lastSyncAt: stamp,
      lastError: null,
      warnings: warnings.slice(0, 20),
      lastApplied: {
        commitSha: commit.sha,
        shortSha: commit.sha.slice(0, 7),
        author: commit.author,
        message: commit.message,
        url: commit.htmlUrl,
        appliedAt: stamp
      }
    }));
    await store.appendAudit({ action: 'apply', actor, commitSha: commit.sha, detail: `${reason}: "${commit.message}" by ${commit.author}` });
    await refreshPending(conn, { force: true }).catch(() => {});
    return { ok: true, commitSha: commit.sha, warnings, catalogSync };
  }

  function importNow(opts = {}) {
    return lock.run(() => importLocked(opts));
  }

  function prBody({ who, what, changes, conn, extra = '', lead = '' }) {
    return [
      lead || `**${who}** made this change in Teamspace: ${what}.`,
      '',
      'Files in this pull request:',
      ...changes.map((c) => `- \`${c.path}\`${c.content === null ? ' (removed)' : ''}`),
      '',
      extra,
      `Merging applies the change: Teamspace imports \`${conn.path}/\` from \`${conn.branch}\` when the push reaches its webhook. Until then Teamspace keeps using the current configuration.`,
      '',
      '_Opened by Teamspace. Secrets, tokens and member emails are never written to this repo._'
    ]
      .filter((line, i, arr) => !(line === '' && arr[i - 1] === ''))
      .join('\n');
  }

  async function openPullRequest({ conn, gh, head, changes, message, branchSlug, body, sections, who }) {
    const branchName = `teamspace/${branchSlug}-${shortId()}`;
    const sha = await gh.createCommit({ parent: head, changes, message });
    await gh.createBranch(branchName, sha);
    const pr = await gh.createPull({ title: message, body, head: branchName, base: conn.branch });
    const record = { number: pr.number, url: pr.url, title: message, branch: branchName, sections, by: who, createdAt: new Date(now()).toISOString() };
    await store.updateRepoState((s) => ({ ...s, pendingPrs: [...(Array.isArray(s.pendingPrs) ? s.pendingPrs : []), record] }));
    return { record, sha };
  }

  /**
   * Send a console edit to the repo. `next` is the model after the edit; `applyLocally` runs the
   * console's own save (only in direct mode, after the commit lands).
   * Returns { mode, pendingReview? , commitSha? , noChange? , result? }.
   */
  async function proposeChange({ next, what, actor, applyLocally }) {
    const conn = await requireConnection();
    await assertWritable(conn);
    return lock.run(async () => {
      const gh = client(conn);
      const current = await currentModel();
      const before = filesFromModel(current, { repoPath: conn.path });
      const after = filesFromModel(next, { repoPath: conn.path });
      const rel = diffFiles(before, after);
      if (!rel.length) {
        // Nothing the repo manages changed (for example an uploaded logo): save it in the console only.
        return { mode: effectiveMode(conn), noChange: true, result: applyLocally ? await applyLocally() : undefined };
      }
      const changes = rel.map((c) => ({ path: `${conn.path}/${c.path}`, content: c.content }));
      const sections = sectionsForChanges(rel);
      const who = displayName(actor);
      const message = `Teamspace: ${what} (by ${who})`;
      const head = await gh.getCommit(conn.branch);

      if (conn.mode === 'direct') {
        const sha = await gh.createCommit({ parent: head, changes, message });
        await gh.updateBranch(conn.branch, sha);
        const result = applyLocally ? await applyLocally() : undefined;
        const stamp = new Date(now()).toISOString();
        await store.updateRepoState((s) => ({
          ...s,
          emptyFolder: false,
          headSha: sha,
          lastError: null,
          lastApplied: { commitSha: sha, shortSha: sha.slice(0, 7), author: who, message, url: `https://github.com/${conn.repo}/commit/${sha}`, appliedAt: stamp }
        }));
        await store.appendAudit({ action: 'export', actor: who, commitSha: sha, detail: `direct commit: ${what}` });
        return { mode: 'direct', commitSha: sha, result };
      }

      const { record, sha } = await openPullRequest({
        conn,
        gh,
        head,
        changes,
        message,
        branchSlug: slugify(what),
        body: prBody({ who, what, changes, conn }),
        sections,
        who
      });
      await store.appendAudit({ action: 'export-pr', actor: who, commitSha: sha, pr: record.number, detail: what });
      return { mode: 'pull-request', pendingReview: { number: record.number, url: record.url, title: record.title, sections } };
    });
  }

  /**
   * Commit the console's Team Notes and pinned outputs straight to the branch (in every writable mode).
   * Only notes.md and the `pinnedOutputs` field of console.json change; the rest of the folder is left
   * exactly as it is in the repo. Never throws: the outcome is kept in repo state as `lastBackgroundSync`.
   */
  async function backgroundSyncLocked({ actor }) {
    const who = displayName(actor);
    const stamp = new Date(now()).toISOString();
    const record = async (entry) => {
      await store.updateRepoState((s) => ({ ...s, lastBackgroundSync: { at: stamp, by: who, commitSha: null, error: null, skipped: null, ...entry } }));
      return entry;
    };
    const conn = await getConnection();
    if (!conn) return record({ ok: true, skipped: 'No repo is linked.' });
    if (await isAwaitingExport()) return record({ ok: true, skipped: 'The repo folder is waiting for its first export.' });
    if (effectiveMode(conn) === 'read-only') {
      return record({ ok: true, skipped: token ? 'This console is in read-only sync mode.' : 'No GitHub token is configured.' });
    }
    const cap = await capability(conn);
    if (!cap?.canWrite) return record({ ok: true, skipped: "The GitHub token can't push to this repo." });

    let lastErr = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const gh = client(conn);
        const { commit: head, files } = await gh.readFolder(conn.branch, conn.path);
        const [cfg, notes] = await Promise.all([store.getConfig(), store.getNotes()]);
        const changes = [];

        const notesText = scrubEmails(notesToMarkdown(notes));
        const repoNotes = files.has('notes.md') ? scrubEmails(notesToMarkdown(notesFromMarkdown(files.get('notes.md')))) : null;
        if (repoNotes !== notesText) changes.push({ path: `${conn.path}/notes.md`, content: notesText });

        if (files.has('console.json')) {
          let json = null;
          try {
            json = JSON.parse(files.get('console.json'));
          } catch {
            json = null; // An invalid console.json is reported by the import; leave it alone here.
          }
          const pins = cfg.pinnedOutputs || {};
          if (json && typeof json === 'object' && !Array.isArray(json) && canonical(json.pinnedOutputs || {}) !== canonical(pins)) {
            const next = { ...json, pinnedOutputs: structuredClone(pins) };
            changes.push({ path: `${conn.path}/console.json`, content: `${JSON.stringify(next, null, 2)}\n` });
          }
        }

        if (!changes.length) {
          await store.updateRepoState((s) => ({ ...s, headSha: head.sha }));
          return record({ ok: true, commitSha: null });
        }
        const message = `Teamspace: sync Team Notes and pins (by ${who})`;
        const sha = await gh.createCommit({ parent: head, changes, message });
        await gh.updateBranch(conn.branch, sha);
        await store.updateRepoState((s) => {
          const out = { ...s, headSha: sha };
          // When the console was in step with the branch, our own commit needs no re-import.
          if (s.lastApplied?.commitSha === head.sha) {
            out.lastApplied = { commitSha: sha, shortSha: sha.slice(0, 7), author: who, message, url: `https://github.com/${conn.repo}/commit/${sha}`, appliedAt: stamp };
          }
          return out;
        });
        await store.appendAudit({ action: 'background-sync', actor: who, commitSha: sha, detail: `synced ${changes.map((c) => c.path.slice(conn.path.length + 1)).join(' and ')}` });
        return record({ ok: true, commitSha: sha });
      } catch (err) {
        lastErr = err; // Most likely the branch moved under us: read it again once.
      }
    }
    logError('Background sync of Team Notes and pins failed', lastErr);
    return record({ ok: false, error: lastErr?.message || "Couldn't sync Team Notes and pins to the repo." });
  }

  /**
   * Queue a background sync of Team Notes and pins. Bursts of edits within the delay become one commit,
   * credited to whoever made the latest edit. Fire and forget: `whenIdle()` waits for it.
   */
  function scheduleBackgroundSync({ actor } = {}) {
    backgroundJob.actor = actor;
    if (backgroundJob.timer) clearTimeout(backgroundJob.timer);
    if (!backgroundJob.resolve) track(new Promise((resolve) => (backgroundJob.resolve = resolve)));
    backgroundJob.timer = setTimeout(() => {
      const { resolve, actor: who } = backgroundJob;
      backgroundJob.timer = null;
      backgroundJob.resolve = null;
      resolve(lock.run(() => backgroundSyncLocked({ actor: who })));
    }, Math.max(0, backgroundSyncDelayMs));
    backgroundJob.timer.unref?.();
  }

  /** Drop a queued background sync (on shutdown). */
  function cancelBackgroundSync() {
    if (backgroundJob.timer) clearTimeout(backgroundJob.timer);
    backgroundJob.timer = null;
    backgroundJob.resolve?.({ cancelled: true });
    backgroundJob.resolve = null;
  }

  /** Open a pull request with the whole current console (used when the folder is empty or out of date). */
  async function exportAll({ actor }) {
    const conn = await requireConnection();
    await assertWritable(conn);
    return lock.run(async () => {
      const gh = client(conn);
      const { commit: head, files: repoFiles } = await gh.readFolder(conn.branch, conn.path);
      const after = filesFromModel(await currentModel(), { repoPath: conn.path });
      const rel = diffFiles(repoFiles, after).filter((c) => c.content !== null || isTeamspaceFile(c.path));
      if (!rel.length) return { noChange: true };
      const changes = rel.map((c) => ({ path: `${conn.path}/${c.path}`, content: c.content }));
      const who = displayName(actor);
      const message = `Teamspace: export the current console (by ${who})`;
      const { record, sha } = await openPullRequest({
        conn,
        gh,
        head,
        changes,
        message,
        branchSlug: 'export',
        body: prBody({ who, changes, conn, lead: `**${who}** exported the whole Teamspace configuration to this repo.` }),
        sections: sectionsForChanges(rel),
        who
      });
      await store.appendAudit({ action: 'export-pr', actor: who, commitSha: sha, pr: record.number, detail: 'export the current console' });
      return { mode: 'pull-request', pendingReview: { number: record.number, url: record.url, title: record.title, sections: record.sections } };
    });
  }

  async function history() {
    const conn = await requireConnection();
    const commits = await client(conn).listCommits({ branch: conn.branch, path: conn.path, perPage: 20 });
    const st = await store.getRepoState();
    return commits.map((c) => ({ ...c, applied: c.sha === st.lastApplied?.commitSha }));
  }

  /** Restore the folder to its contents at `sha`: a pull request, or a direct commit plus import. */
  async function rollback({ sha, actor }) {
    const target = String(sha || '').trim();
    if (!/^[0-9a-f]{7,40}$/i.test(target)) throw httpError(400, 'Pick a commit to roll back to.');
    const conn = await requireConnection();
    await assertWritable(conn);
    const who = displayName(actor);
    const outcome = await lock.run(async () => {
      const gh = client(conn);
      const old = await gh.readFolder(target, conn.path);
      if (!old.files.size) throw httpError(400, `The ${conn.path}/ folder is empty at ${target.slice(0, 7)}.`);
      const check = modelFromFiles(old.files);
      if (check.errors.length) {
        throw httpError(400, `That version doesn't pass validation (${check.errors[0].file}: ${check.errors[0].message}), so it can't be restored.`);
      }
      const current = await gh.readFolder(conn.branch, conn.path);
      const rel = diffFiles(current.files, old.files);
      if (!rel.length) return { noChange: true };
      const changes = rel.map((c) => ({ path: `${conn.path}/${c.path}`, content: c.content }));
      const short = old.commit.sha.slice(0, 7);
      const message = `Teamspace: roll back to ${short} (by ${who})`;
      if (conn.mode === 'direct') {
        const newSha = await gh.createCommit({ parent: current.commit, changes, message });
        await gh.updateBranch(conn.branch, newSha);
        await store.appendAudit({ action: 'rollback', actor: who, commitSha: newSha, detail: `restored ${conn.path}/ to ${short}` });
        return { mode: 'direct', commitSha: newSha, restoredFrom: old.commit.sha };
      }
      const { record, sha: prSha } = await openPullRequest({
        conn,
        gh,
        head: current.commit,
        changes,
        message,
        branchSlug: `rollback-${short}`,
        body: prBody({
          who,
          what: `roll back to ${short} ("${old.commit.message}")`,
          changes,
          conn,
          extra: `This restores \`${conn.path}/\` exactly as it was at ${old.commit.htmlUrl}.\n`
        }),
        sections: sectionsForChanges(rel),
        who
      });
      await store.appendAudit({ action: 'rollback-pr', actor: who, commitSha: prSha, pr: record.number, detail: `restore ${conn.path}/ to ${short}` });
      return { mode: 'pull-request', pendingReview: { number: record.number, url: record.url, title: record.title, sections: record.sections } };
    });
    if (outcome.mode === 'direct') {
      outcome.import = await importNow({ actor: who, reason: 'rollback', force: true });
    }
    return outcome;
  }

  async function setConnection(input, actor) {
    const who = displayName(actor);
    if (input?.disconnect === true) {
      await store.updateRepoState((s) => ({ ...s, connection: { disconnected: true }, pendingPrs: [], lastError: null, lastApplied: null, emptyFolder: false }));
      await store.appendAudit({ action: 'disconnect', actor: who, detail: 'unlinked the repo' });
      return { connected: false };
    }
    const repo = String(input?.repo || '').trim().replace(/^https:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/\/+$/, '');
    const branch = String(input?.branch || 'main').trim();
    const path = String(input?.path || 'teamspace').trim().replace(/^\/+|\/+$/g, '');
    const mode = String(input?.mode || 'pull-request').trim();
    if (!isValidRepoName(repo)) throw httpError(400, 'Repo must look like "owner/name".');
    if (!isValidBranch(branch)) throw httpError(400, 'Branch name is not valid.');
    if (!isValidFolder(path)) throw httpError(400, 'Folder must be a relative path like "teamspace".');
    if (!['pull-request', 'direct', 'read-only'].includes(mode)) throw httpError(400, 'Mode must be pull-request, direct or read-only.');
    const prev = await getConnection();
    const sameRepo = prev && prev.repo === repo && prev.branch === branch && prev.path === path;
    await store.updateRepoState((s) => ({
      ...s,
      connection: { repo, branch, path, mode },
      ...(sameRepo ? {} : { pendingPrs: [], lastApplied: null, lastError: null, emptyFolder: false })
    }));
    capabilityCache = null;
    await store.appendAudit({ action: 'connect', actor: who, detail: `${repo}@${branch}:${path} (${mode})` });
    return importNow({ actor: who, reason: 'connect', force: true });
  }

  /** Check `X-Hub-Signature-256` with a constant-time compare. */
  function verifySignature(rawBody, header) {
    const secret = webhookSecret();
    if (!secret) return { ok: false, reason: 'not-configured' };
    const given = String(header || '');
    if (!given.startsWith('sha256=')) return { ok: false, reason: 'missing' };
    const expected = `sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`;
    const a = Buffer.from(given);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { ok: false, reason: 'mismatch' };
    return { ok: true };
  }

  async function handleWebhook(event, payload) {
    const conn = await getConnection();
    if (event === 'ping') return { ok: true, pong: true };
    if (!conn) return { ok: true, ignored: 'no repo linked' };
    const fullName = String(payload?.repository?.full_name || '').toLowerCase();
    if (fullName !== conn.repo.toLowerCase()) return { ok: true, ignored: 'different repo' };
    if (event === 'push') {
      if (payload?.ref !== `refs/heads/${conn.branch}`) return { ok: true, ignored: 'different branch' };
      const pusher = String(payload?.pusher?.name || payload?.sender?.login || 'GitHub').slice(0, 60);
      track(importNow({ actor: `GitHub push by ${pusher}`, reason: 'webhook' }));
      return { ok: true, importing: true };
    }
    if (event === 'pull_request' && payload?.action === 'closed') {
      const number = Number(payload?.pull_request?.number);
      await store.updateRepoState((s) => ({ ...s, pendingPrs: (s.pendingPrs || []).filter((p) => p.number !== number) }));
      return { ok: true, closed: number };
    }
    return { ok: true, ignored: event };
  }

  async function status({ admin = false, baseUrl = '' } = {}) {
    const conn = await getConnection();
    const st = await store.getRepoState();
    if (!conn) {
      const out = { connected: false, tokenConfigured: Boolean(token) };
      if (admin) {
        out.webhook = { url: `${baseUrl}/hooks/github`, secretConfigured: Boolean(config.repoWebhookSecret), demoSecret: config.demoMode && !config.repoWebhookSecret ? DEMO_WEBHOOK_SECRET : undefined };
        out.deployDefaults = { repo: config.teamRepo, branch: config.teamRepoBranch, path: config.teamRepoPath, mode: config.repoSyncMode };
        out.audit = await store.getAuditLog(15);
      }
      return out;
    }
    const pendingPrs = await refreshPending(conn).catch(() => st.pendingPrs || []);
    const out = {
      connected: true,
      repo: conn.repo,
      branch: conn.branch,
      path: conn.path,
      mode: conn.mode,
      effectiveMode: effectiveMode(conn),
      source: conn.source,
      demo: Boolean(demoGithub),
      folderUrl: folderUrl(conn),
      tokenConfigured: Boolean(token),
      pendingPrs: pendingPrs || [],
      lastApplied: st.lastApplied || null,
      lastSyncAt: st.lastSyncAt || null,
      emptyFolder: Boolean(st.emptyFolder),
      lastError: st.lastError ? { message: st.lastError.message, at: st.lastError.at, url: st.lastError.url || '' } : null,
      lastBackgroundSync: st.lastBackgroundSync || null
    };
    if (admin) {
      const spec = await store.getCatalogSpec();
      out.lastError = st.lastError || null;
      out.warnings = st.warnings || [];
      out.capability = await capability(conn);
      out.webhook = {
        url: `${baseUrl}/hooks/github`,
        secretConfigured: Boolean(config.repoWebhookSecret),
        demoSecret: config.demoMode && !config.repoWebhookSecret ? DEMO_WEBHOOK_SECRET : undefined
      };
      out.deployDefaults = { repo: config.teamRepo, branch: config.teamRepoBranch, path: config.teamRepoPath, mode: config.repoSyncMode };
      out.catalog = { prune: spec.prune, offerings: spec.offerings, lastSync: spec.lastSync };
      out.audit = await store.getAuditLog(15);
    }
    return out;
  }

  /** Latest release and default-branch CI for a repo (cached for 2 minutes). */
  async function repoInsight(repo) {
    if (!isValidRepoName(repo)) return null;
    const hit = insightsCache.get(repo);
    if (hit && now() - hit.at < INSIGHTS_TTL_MS) return hit.value;
    let value;
    try {
      const gh = createGithubClient({ repo, token, fetchImpl: githubFetch });
      const info = await gh.getRepo();
      const [release, ci] = await Promise.all([gh.latestRelease(), gh.latestRun(info.defaultBranch)]);
      value = { repo, url: info.htmlUrl, defaultBranch: info.defaultBranch, release, ci };
    } catch (err) {
      value = { repo, url: `https://github.com/${repo}`, error: err.message };
    }
    insightsCache.set(repo, { at: now(), value });
    return value;
  }

  const archCache = new Map();

  /** Diagrams and variations from a repo's ibm_catalog.json (cached 15 minutes; null if unreadable). */
  async function repoArchitecture(repo, productName = '') {
    if (!isValidRepoName(repo)) return null;
    const key = `${repo}#${productName}`;
    const hit = archCache.get(key);
    if (hit && now() - hit.at < 15 * 60 * 1000) return hit.value;
    let value = null;
    try {
      const gh = createGithubClient({ repo, token, fetchImpl: githubFetch });
      const info = await gh.getRepo();
      const text = await gh.readFile(info.defaultBranch, 'ibm_catalog.json');
      if (text) value = architectureFromIbmCatalogJson(JSON.parse(text), productName);
    } catch {
      value = null;
    }
    archCache.set(key, { at: now(), value });
    return value;
  }

  function repoForProject(project, consoleConfig) {
    const map = consoleConfig?.projectRepos || {};
    return map[project.id] || map[project.name] || project.repo || '';
  }

  async function insights({ projects = [], consoleConfig, catalogSpec }) {
    const out = { projects: {}, offerings: {} };
    let budget = 20;
    for (const p of projects) {
      const repo = repoForProject(p, consoleConfig);
      if (!repo || budget-- <= 0) continue;
      out.projects[p.id] = await repoInsight(repo);
    }
    for (const o of catalogSpec?.offerings || []) {
      if (!o.repo || budget-- <= 0) continue;
      out.offerings[o.name] = await repoInsight(o.repo);
    }
    return out;
  }

  /** Yellow Status Pulse items: a repo config that failed validation, and failing CI on project repos. */
  async function pulseBlocks({ projects = [], consoleConfig } = {}) {
    const blocks = [];
    const prefs = consoleConfig?.statusPulse || {};
    if (prefs.repoAlerts !== false) {
      const conn = await getConnection();
      const st = await store.getRepoState();
      if (conn && st.lastError) {
        blocks.push({
          id: 'repo-config',
          tone: 'yellow',
          badge: 'Teamspace repo',
          text: st.lastError.kind === 'invalid' ? `Config at ${String(st.lastError.commitSha || '').slice(0, 7)} not applied: ${st.lastError.errors?.[0]?.file || ''} ${st.lastError.errors?.[0]?.message || ''}`.trim() : st.lastError.message,
          actionType: 'external',
          url: st.lastError.url || folderUrl(conn)
        });
      }
      const bg = st.lastBackgroundSync;
      if (conn && bg && bg.ok === false) {
        blocks.push({
          id: 'repo-background-sync',
          tone: 'neutral',
          badge: 'Teamspace repo',
          text: "Team Notes and pins are saved here but haven't reached the repo yet; Teamspace retries on the next edit.",
          actionType: 'external',
          url: folderUrl(conn)
        });
      }
    }
    if (prefs.ciAlerts !== false) {
      for (const p of projects) {
        const repo = repoForProject(p, consoleConfig);
        if (!repo) continue;
        const info = await repoInsight(repo);
        const c = info?.ci;
        if (c && ['failure', 'timed_out', 'startup_failure'].includes(c.conclusion)) {
          blocks.push({
            id: `ci-${p.id}`,
            tone: 'yellow',
            projectId: p.id,
            projectName: p.name,
            badge: 'CI failing',
            text: `${p.name}: ${c.name} failed on ${c.branch}`,
            actionType: 'external',
            url: c.url
          });
        }
      }
    }
    return blocks;
  }

  /** Add repo blocks to a Status Pulse result (before the green summary). */
  function mergePulse(pulse, blocks) {
    if (!pulse || !blocks.length) return pulse;
    const nonGreen = pulse.blocks.filter((b) => b.tone !== 'green');
    const healthy = pulse.counts?.healthy ?? 0;
    const green = pulse.blocks.filter((b) => b.tone === 'green' && b.id !== 'all-healthy');
    if (!green.length) {
      green.push({ id: 'operational-summary', tone: 'green', badge: `${healthy} Projects`, text: 'operational', actionType: 'external', url: 'https://cloud.ibm.com/status' });
    }
    return {
      ...pulse,
      blocks: [...nonGreen, ...blocks, ...green],
      counts: { ...pulse.counts, attention: (pulse.counts?.attention || 0) + blocks.filter((b) => b.tone !== 'neutral').length }
    };
  }

  /** What agents may see (MCP `get_team_repo`). */
  async function describeForAgents() {
    const conn = await getConnection();
    if (!conn) return { connected: false, note: 'No GitHub repo is linked to this Teamspace.' };
    const st = await store.getRepoState();
    return {
      connected: true,
      repo: conn.repo,
      branch: conn.branch,
      path: conn.path,
      syncMode: effectiveMode(conn),
      folderUrl: folderUrl(conn),
      lastAppliedCommit: st.lastApplied || null,
      lastError: st.lastError ? st.lastError.message : null,
      pendingPullRequests: (st.pendingPrs || []).map((p) => ({ number: p.number, url: p.url, title: p.title, sections: p.sections })),
      howToChange: 'Propose changes as pull requests to this folder; Teamspace applies them after merge. MCP tokens are read-only.'
    };
  }

  async function demoMerge(number) {
    if (!demoGithub) throw httpError(404, 'Not found');
    demoGithub.merge(number);
    await store.updateRepoState((s) => ({ ...s, pendingPrs: (s.pendingPrs || []).filter((p) => p.number !== Number(number)) }));
    return importNow({ actor: 'Demo merge', reason: 'webhook', force: false });
  }

  /** True while the linked folder is empty: edits stay in the console until "Export current console to repo". */
  async function isAwaitingExport() {
    const st = await store.getRepoState();
    return Boolean(st.emptyFolder);
  }

  return {
    isAwaitingExport,
    getConnection,
    effectiveMode,
    assertWritable,
    currentModel,
    importNow,
    proposeChange,
    scheduleBackgroundSync,
    cancelBackgroundSync,
    exportAll,
    history,
    rollback,
    setConnection,
    verifySignature,
    handleWebhook,
    status,
    insights,
    repoArchitecture,
    pulseBlocks,
    mergePulse,
    describeForAgents,
    demoMerge,
    demoGithub,
    whenIdle,
    sectionLabel: (s) => SECTION_LABELS[s] || s
  };
}
