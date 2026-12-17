/**
 * Workplane configuration as code: keeps the console in step with a folder in the team's GitHub repo.
 *
 * - Import (on start, on a webhook push to the branch, on "Sync now"): read the folder at the branch head,
 *   validate every file, and apply it all or nothing. A console value changed since the last sync is kept
 *   (the console wins and the next background commit writes it); everything else follows the repo.
 * - Two tiers of console edits, decided per category by the team (console.json `governance.prRequiredFor`,
 *   or the mode's default: `pull-request` governs catalog, skills-content, cards-content, rollback and project-config;
 *   `direct` governs nothing):
 *   - everyday edits (look, apps, shortcuts, ai, notes, pins, skills-toggle, cards-toggle) save at once and a debounced
 *     background sync commits only the changed fields straight to the branch;
 *   - governed changes open a pull request and take effect when it merges. Ungoverned non-everyday changes
 *     (a catalog edit in `direct` mode) commit directly and apply at once.
 *   In `read-only` mode, or with no token, repo-managed sections can't be edited in the console.
 * - History and rollback through the GitHub API, with every apply/export/rollback in the audit log.
 */
import crypto from 'node:crypto';
import { httpError, logError } from '../errors.js';
import { createMutex } from '../mutex.js';
import {
  CONSOLE_FIELD_CATEGORY,
  canonical,
  catalogJsonFromState,
  changedCategories,
  mergeConsoleJson,
  notesText,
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
import { cardFileText, DEFAULT_PR_REQUIRED_FOR, EVERYDAY_CATEGORIES, GOVERNANCE_CATEGORIES, parseFrontmatter, stripEnabledFlag, validateCardFile, withEnabledFlag } from './schemas.js';
import { createFakeGithub } from './fakeGithub.js';
import { STARTER_CARDS } from '../cards/starters.js';
import { pinsWithoutChip } from '../../public/cardTypes.js';
import { createGithubClient, isValidBranch, isValidFolder, isValidRepoName } from './github.js';
import { architectureFromIbmCatalogJson, hasTeamSettings, sanitizeTeamSettings } from '../services/ibmCatalog.js';

export const DEMO_WEBHOOK_SECRET = 'workplane-demo-webhook-secret'; // pragma: allowlist secret
export const DEMO_REPO_NAME = 'demo-team/workplane-config';
const INSIGHTS_TTL_MS = 2 * 60 * 1000;
const CAPABILITY_TTL_MS = 5 * 60 * 1000;
const PENDING_REFRESH_MS = 2 * 60 * 1000;
const BACKGROUND_SYNC_DELAY_MS = 15 * 1000;
const SECTION_LABELS = { config: 'console settings', notes: 'team notes', skills: 'team skills', cards: 'cards', catalog: 'team catalog' };

/** A display name that never carries an email address into GitHub. */
export function displayName(actor) {
  const raw = String((actor && typeof actor === 'object' ? actor.name || actor.email : actor) || 'Someone').trim();
  const clean = raw.includes('@') ? raw.split('@')[0] : raw;
  return clean.replace(/[\r\n<>]/g, ' ').slice(0, 60) || 'Someone';
}

/** The signed-in person's email for an Activity entry, so people find their own actions (never in commits). */
const emailOf = (actor) => String(actor?.email || '');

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

function isWorkplaneFile(rel) {
  return REPO_FILES.includes(rel) || /^skills\/[^/]+\/SKILL\.md$/.test(rel) || /^cards\/[^/]+\.json$/.test(rel);
}

const CATEGORY_LABELS = {
  look: 'look',
  apps: 'apps',
  shortcuts: 'shortcuts',
  ai: 'AI settings',
  notes: 'team notes',
  pins: 'pins',
  'skills-toggle': 'skill switches',
  'cards-toggle': 'card switches'
};

function listText(items) {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

/** True when `value` differs from the last-synced copy in `synced[key]`; `fallback` when there is none. */
function changedSinceSync(synced, key, value, fallback = false) {
  if (synced && typeof synced === 'object' && key in synced) return canonical(value) !== canonical(synced[key]);
  return fallback;
}

/** Settings newer than the record of the last sync: one that's set but has no record was turned on since, so it's a change.
    The first sync with a repo that has its own takes the repo's, like any setting. */
const setSince = (field, value, synced, theirs) => field === 'cards' && value !== undefined && (Boolean(synced.console) || theirs === undefined);

/** The card files known to be in the repo after `changes`. Without this, a repo whose last card file was deleted would look
    like one that never had any. */
function cardFilesAfter(known, changes, folder) {
  const out = new Set(known || []);
  for (const c of changes) {
    const name = c.path.startsWith(`${folder}/`) ? c.path.slice(folder.length + 1).match(/^cards\/([^/]+)\.json$/)?.[1] : '';
    if (name) out[c.content === null ? 'delete' : 'add'](name);
  }
  return [...out];
}

/** A value as remembered after a sync. A setting the repo leaves out is kept as null: undefined would be lost on save, and
    turning that setting on later would then look like nothing changed. */
const syncedValue = (value) => structuredClone(value) ?? null;

/** True when a pinnedOutputs map pins at least one output. */
export function hasPins(pins) {
  return Boolean(pins) && typeof pins === 'object' && Object.values(pins).some((list) => Array.isArray(list) && list.length > 0);
}

function repoError(statusCode, message, code) {
  const err = httpError(statusCode, message);
  err.code = code;
  return err;
}

/** Make the team catalog's IBM Cloud architectures match `wanted` (adds and removes); returns the new list. */
export async function reconcileTeamCatalogDAs({ catalogService, current, wanted = [], actor = 'GitHub' }) {
  let teamDAs = Array.isArray(current) ? [...current] : [];
  const wantedIds = new Set(wanted.map((w) => w.id.toLowerCase()));
  for (const d of [...teamDAs]) {
    if (wantedIds.has(String(d.id).toLowerCase())) continue;
    const r = await catalogService.removeDaFromTeamCatalog({ id: d.id, consoleConfig: { teamCatalogDAs: teamDAs } });
    teamDAs = r.remaining;
  }
  for (const w of wanted) {
    const have = teamDAs.find((d) => String(d.id).toLowerCase() === w.id.toLowerCase());
    if (have) {
      // The self-destruct timer flag, the team settings and the version the team is on follow the repo.
      let next = have;
      if (Boolean(have.ephemeral) !== Boolean(w.ephemeral)) next = w.ephemeral ? { ...next, ephemeral: true } : (({ ephemeral: _e, ...rest }) => rest)(next);
      const team = w.team ? sanitizeTeamSettings(w.team, have.variables) : null;
      if (JSON.stringify(team && hasTeamSettings(team) ? team : null) !== JSON.stringify(have.team || null)) {
        next = team && hasTeamSettings(team) ? { ...next, team, sync: { ...(next.sync || {}), state: 'pending' } } : (({ team: _t, ...rest }) => ({ ...rest, ...(rest.sync ? { sync: { ...rest.sync, state: 'pending' } } : {}) }))(next);
      }
      const wantVersion = String(w.version || '').replace(/^v/i, '');
      const onVersion = have.updating?.version || have.version || have.targetVersion || '';
      if (wantVersion && onVersion && wantVersion !== onVersion && have.importState === 'ready') next = { ...next, updating: { version: wantVersion } };
      if (next !== have) teamDAs = teamDAs.map((d) => (d === have ? next : d));
      continue;
    }
    const r = await catalogService.addDaToTeamCatalog({ da: w, consoleConfig: { teamCatalogDAs: teamDAs }, actorEmail: actor });
    if (!r.alreadyPresent) teamDAs = [...teamDAs, r.item];
  }
  return teamDAs;
}

export function createRepoSync({
  config,
  store,
  catalogService,
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  backgroundSyncDelayMs = BACKGROUND_SYNC_DELAY_MS,
  onImported = () => {}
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
      path: o?.path || config.teamRepoPath || 'workplane',
      mode: o?.mode || config.repoSyncMode || 'pull-request',
      source: o ? 'settings' : demoGithub ? 'demo' : 'deploy'
    };
  }

  /** The categories that need a pull request: console.json `governance`, else the mode's default. */
  function governedList(conn, st) {
    if (Array.isArray(st?.governance?.prRequiredFor)) return [...new Set(st.governance.prRequiredFor)];
    return conn?.mode === 'direct' ? [] : [...DEFAULT_PR_REQUIRED_FOR];
  }

  /** True when an edit in `category` must go through a pull request right now. */
  async function isGoverned(category) {
    const conn = await getConnection();
    if (!conn || effectiveMode(conn) === 'read-only' || (await isAwaitingExport())) return false;
    return governedList(conn, await store.getRepoState()).includes(category);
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
    const [cfg, notes, skills, cards, spec] = await Promise.all([
      store.getConfig(),
      store.getNotes(),
      store.getAllSkillsForRepo(),
      store.getAllCards(),
      store.getCatalogSpec()
    ]);
    const st = await store.getRepoState();
    const consoleJson = consoleJsonFromConfig(cfg);
    // The repo's governance section has no console setting; carry it so exports keep it.
    if (st.governance) consoleJson.governance = structuredClone(st.governance);
    // A locked fleet policy can name a card that has no chip. Home skips it, and the repo's checks would refuse the file.
    const flat = pinsWithoutChip(consoleJson.cards?.teamPins, cards).map((p) => p.index);
    if (flat.length) consoleJson.cards.teamPins = consoleJson.cards.teamPins.filter((_, i) => !flat.includes(i));
    return {
      console: consoleJson,
      notes: { title: notes.title, markdown: notes.markdown },
      skills,
      cards: Object.fromEntries(Object.entries(cards).map(([name, c]) => [name, { card: c.card, enabled: c.enabled }])),
      catalog: catalogJsonFromState(spec, cfg.teamCatalogDAs)
    };
  }

  /**
   * Apply a validated repo model. For everyday categories that aren't governed, a console value that changed
   * since the last sync is kept (the next background commit writes it); untouched values follow the repo.
   * Team notes and pins in an empty console (a redeploy or restore) always take the repo's.
   * Returns { catalogSync, synced } where `synced` is the new last-synced snapshot.
   */
  async function applyModel(parsed, meta) {
    const governed = meta.governed || [];
    const st = await store.getRepoState();
    const synced = st.synced || {};
    const cfg = await store.getConfig();
    const local = await currentModel();
    const model = { ...parsed, skills: structuredClone(parsed.skills || {}), cards: parsed.cards ? structuredClone(parsed.cards) : null };
    const kept = { console: new Set(), notes: false, skills: new Set(), cards: new Set() };
    // The last card file went from the repo: its cards go here too. The ones that never had a file there stay.
    if (!model.cards && st.repoCards?.length) model.cards = Object.fromEntries(Object.entries(structuredClone(local.cards)).filter(([name]) => !st.repoCards.includes(name)));

    const effective = { ...model.console };
    for (const [field, cat] of Object.entries(CONSOLE_FIELD_CATEGORY)) {
      if (governed.includes(cat)) continue;
      const value = local.console[field];
      const isPins = field === 'pinnedOutputs';
      if (isPins && !hasPins(value)) continue;
      if (changedSinceSync(synced.console, field, value, isPins || setSince(field, value, synced, parsed.console[field]))) {
        effective[field] = structuredClone(value);
        kept.console.add(field);
      }
    }
    model.console = effective;

    // Optional files that are missing from the repo leave the console's own copy in place.
    const hasLocalNotes = Boolean(String(local.notes.markdown || '').trim());
    const notesChanged = hasLocalNotes && changedSinceSync(synced, 'notes', notesText(local.notes), true);
    if (!model.notes || (!governed.includes('notes') && notesChanged)) {
      model.notes = { ...local.notes };
      kept.notes = true;
    }
    if (!governed.includes('skills-toggle')) {
      for (const [name, s] of Object.entries(model.skills)) {
        const mine = local.skills[name];
        if (mine && changedSinceSync(synced.skills, name, Boolean(mine.enabled))) {
          s.enabled = Boolean(mine.enabled);
          kept.skills.add(name);
        }
      }
    }
    // Cards: the same rule for the switches. A card the repo has no file for (a starter, or no cards/ folder) keeps its own.
    for (const [name, mine] of Object.entries(local.cards)) {
      const theirs = model.cards?.[name];
      const changed = changedSinceSync(synced.cards, name, mine.enabled, Boolean(STARTER_CARDS[name]) && !mine.enabled);
      if (theirs && !governed.includes('cards-toggle') && changed) theirs.enabled = mine.enabled;
      else if (theirs || !changed) continue;
      kept.cards.add(name);
    }
    if (!model.catalog) model.catalog = catalogJsonFromState(await store.getCatalogSpec(), cfg.teamCatalogDAs);
    const configPatch = configPatchFromConsoleJson(model.console, cfg);

    // IBM Cloud architectures listed in catalog.json become the console's team catalog entries.
    const teamDAs = await reconcileTeamCatalogDAs({ catalogService, current: cfg.teamCatalogDAs, wanted: model.catalog.ibmArchitectures, actor: 'GitHub' });
    configPatch.teamCatalogDAs = teamDAs;

    await store.applyRepoModel({
      configPatch,
      notes: model.notes,
      skills: model.skills,
      catalogSpec: model.catalog,
      notesAuthor: meta.author || 'GitHub',
      appliedAt: new Date(now()).toISOString()
    });

    if (model.cards) {
      const local2 = Object.fromEntries(Object.entries(local.cards).filter(([name, c]) => !model.cards[name] && kept.cards.has(name) && STARTER_CARDS[name] && !c.enabled));
      await store.replaceCards({ ...local2, ...model.cards });
    }

    let catalogSync;
    try {
      catalogSync = await catalogService.syncRepoOfferings({
        offerings: model.catalog.offerings || [],
        prune: Boolean(model.catalog.prune),
        keepNames: teamDAs.map((d) => d.name)
      });
    } catch (err) {
      logError('Team catalog sync from repo failed', err);
      catalogSync = { synced: false, error: "Can't update the team catalog right now.", results: [] };
    }
    await store.saveCatalogSpec({ lastSync: { ...catalogSync, at: new Date(now()).toISOString(), commitSha: meta.sha } });

    const after = await currentModel();
    const nextSynced = { console: { ...(synced.console || {}) }, notes: synced.notes, skills: {}, cards: {} };
    for (const field of Object.keys(CONSOLE_FIELD_CATEGORY)) {
      if (!kept.console.has(field)) nextSynced.console[field] = syncedValue(after.console[field]);
    }
    if (!kept.notes) nextSynced.notes = notesText(after.notes);
    for (const [name, s] of Object.entries(after.skills)) {
      nextSynced.skills[name] = kept.skills.has(name) ? synced.skills[name] : Boolean(s.enabled);
    }
    for (const [name, c] of Object.entries(after.cards)) nextSynced.cards[name] = kept.cards.has(name) ? synced.cards?.[name] : c.enabled;
    return { catalogSync, synced: nextSynced };
  }

  /** Record that the repo now holds the console's values for `categories` (after a commit of ours). */
  async function markSynced(categories, committed = null) {
    const model = committed || (await currentModel());
    await store.updateRepoState((s) => {
      const synced = { console: { ...(s.synced?.console || {}) }, notes: s.synced?.notes, skills: { ...(s.synced?.skills || {}) }, cards: { ...(s.synced?.cards || {}) } };
      for (const [field, cat] of Object.entries(CONSOLE_FIELD_CATEGORY)) {
        if (categories.includes(cat)) synced.console[field] = syncedValue(model.console[field]);
      }
      if (categories.includes('notes')) synced.notes = notesText(model.notes);
      if (categories.includes('skills-toggle') || categories.includes('skills-content')) {
        synced.skills = {};
        for (const [name, sk] of Object.entries(model.skills)) {
          synced.skills[name] = categories.includes('skills-toggle') || !(name in (s.synced?.skills || {})) ? Boolean(sk.enabled) : s.synced.skills[name];
        }
      }
      if (categories.includes('cards-toggle') || categories.includes('cards-content')) {
        synced.cards = Object.fromEntries(Object.entries(model.cards).map(([name, c]) => [name, categories.includes('cards-toggle') || !(name in (s.synced?.cards || {})) ? c.enabled : s.synced.cards[name]]));
      }
      return { ...s, synced };
    });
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

  async function importLocked({ actor = 'Workplane', reason = 'sync', force = false } = {}) {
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
    if (!force && st.lastApplied?.commitSha === commit.sha && st.synced) {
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

    const governance = model.console.governance ? { prRequiredFor: [...new Set(model.console.governance.prRequiredFor || [])] } : null;
    const governed = governedList(conn, { governance });
    const { catalogSync, synced } = await applyModel(model, { author: commit.author, sha: commit.sha, governed });
    await store.updateRepoState((s) => ({
      ...s,
      governance,
      synced,
      repoCards: Object.keys(model.cards || {}),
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
    return lock.run(() => importLocked(opts)).then((result) => {
      if (result?.ok) onImported(result);
      return result;
    });
  }

  function prBody({ who, what, changes, conn, extra = '', lead = '' }) {
    return [
      lead || `**${who}** made this change in Workplane: ${what}.`,
      '',
      'Files in this pull request:',
      ...changes.map((c) => `- \`${c.path}\`${c.content === null ? ' (removed)' : ''}`),
      '',
      extra,
      `Merging applies the change: Workplane imports \`${conn.path}/\` from \`${conn.branch}\` when the push reaches its webhook. Until then Workplane keeps using the current configuration.`,
      '',
      '_Opened by Workplane. Secrets, tokens and member emails are never written to this repo._'
    ]
      .filter((line, i, arr) => !(line === '' && arr[i - 1] === ''))
      .join('\n');
  }

  async function openPullRequest({ conn, gh, head, changes, message, branchSlug, body, sections, who }) {
    const branchName = `workplane/${branchSlug}-${shortId()}`;
    const sha = await gh.createCommit({ parent: head, changes, message });
    await gh.createBranch(branchName, sha);
    const pr = await gh.createPull({ title: message, body, head: branchName, base: conn.branch });
    const record = { number: pr.number, url: pr.url, title: message, branch: branchName, sections, by: who, createdAt: new Date(now()).toISOString() };
    await store.updateRepoState((s) => ({ ...s, pendingPrs: [...(Array.isArray(s.pendingPrs) ? s.pendingPrs : []), record] }));
    return { record, sha };
  }

  /**
   * Commit `changes` straight to the branch (then run `applyLocally`), or open a pull request when `review`.
   * Caller holds the lock. `head` is the branch head the changes were computed against.
   */
  async function submitChange({ conn, gh, head, changes, what, actor, review, sections, applyLocally, categories = [] }) {
    const who = displayName(actor);
    const message = `Workplane: ${what} (by ${who})`;
    if (!review) {
      const sha = await gh.createCommit({ parent: head, changes, message });
      await gh.updateBranch(conn.branch, sha);
      const result = applyLocally ? await applyLocally() : undefined;
      const stamp = new Date(now()).toISOString();
      await store.updateRepoState((s) => {
        const out = { ...s, emptyFolder: false, headSha: sha, lastError: null, repoCards: cardFilesAfter(s.repoCards, changes, conn.path) };
        // When the console was in step with the branch, our own commit needs no re-import.
        if (!s.lastApplied || s.lastApplied.commitSha === head.sha) {
          out.lastApplied = { commitSha: sha, shortSha: sha.slice(0, 7), author: who, message, url: `https://github.com/${conn.repo}/commit/${sha}`, appliedAt: stamp };
        }
        return out;
      });
      if (categories.length) await markSynced(categories);
      await store.appendAudit({ action: 'export', actor: who, actorEmail: emailOf(actor), commitSha: sha, detail: `direct commit: ${what}` });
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
    await store.appendAudit({ action: 'export-pr', actor: who, actorEmail: emailOf(actor), commitSha: sha, pr: record.number, detail: what });
    return { mode: 'pull-request', pendingReview: { number: record.number, url: record.url, title: record.title, sections } };
  }

  /**
   * Send a console edit to the repo. `next` is the model after the edit; `applyLocally` runs the console's
   * own save. Everyday edits that aren't governed save at once and sync in the background; governed
   * edits open a pull request (the console keeps its state until merge); others commit directly.
   * Returns { mode: 'background'|'direct'|'pull-request', pendingReview?, commitSha?, noChange?, result? }.
   */
  async function proposeChange({ next, what, actor, applyLocally, governedAs = '', forceReview = false }) {
    const conn = await requireConnection();
    await assertWritable(conn);
    const governed = governedList(conn, await store.getRepoState());
    const categories = changedCategories(await currentModel(), next);
    // governedAs: the change as a whole is of that kind (such as a rollback), whatever fields it touches.
    // forceReview: always a pull request (an agent's skill proposal), whatever the team's governance list says.
    const review = forceReview || Boolean(governedAs && governed.includes(governedAs)) || categories.some((c) => governed.includes(c));
    if (!review && categories.length && categories.every((c) => EVERYDAY_CATEGORIES.includes(c))) {
      const result = applyLocally ? await applyLocally() : undefined;
      scheduleBackgroundSync({ actor });
      return { mode: 'background', syncing: true, categories, result };
    }
    return lock.run(async () => {
      const gh = client(conn);
      const current = await currentModel();
      const rel = diffFiles(filesFromModel(current, { repoPath: conn.path }), filesFromModel(next, { repoPath: conn.path }));
      if (!rel.length) {
        // Nothing the repo manages changed (for example an uploaded logo): save it in the console only.
        return { mode: effectiveMode(conn), noChange: true, result: applyLocally ? await applyLocally() : undefined };
      }
      const { commit: head, files: repoFiles } = await gh.readFolder(conn.branch, conn.path);
      // console.json gets only the changed fields, written onto the repo's current file.
      const changes = rel.map((c) => ({
        path: `${conn.path}/${c.path}`,
        content: c.path === 'console.json' && c.content !== null ? mergeConsoleJson(repoFiles.get('console.json'), current.console, next.console) : c.content
      }));
      return submitChange({ conn, gh, head, changes, what, actor, review, sections: sectionsForChanges(rel), applyLocally, categories });
    });
  }

  /**
   * A governed change that isn't a console field edit, such as a project deploy or config-input change
   * (`kind: 'project-config'`). `changes` are `[{ path, content|null }]` relative to the repo folder.
   * Opens a pull request when `kind` is governed; otherwise commits directly and runs `apply`.
   * With no repo (or a folder awaiting its first export) it only runs `apply`.
   */
  async function governedChange({ kind, what, actor, changes = [], apply } = {}) {
    if (!GOVERNANCE_CATEGORIES.includes(kind)) throw httpError(400, `Unknown change kind: ${kind}`);
    const conn = await getConnection();
    if (!conn || (await isAwaitingExport())) return { mode: 'local', result: apply ? await apply() : undefined };
    await assertWritable(conn);
    const review = governedList(conn, await store.getRepoState()).includes(kind);
    for (const c of changes) {
      const rel = String(c?.path || '');
      if (!rel || rel.startsWith('/') || rel.split('/').some((part) => !part || part === '..' || part === '.')) {
        throw httpError(400, 'Change paths must be relative to the repo folder.');
      }
    }
    if (!changes.length) return { mode: 'local', noChange: true, result: apply ? await apply() : undefined };
    return lock.run(async () => {
      const gh = client(conn);
      const head = await gh.getCommit(conn.branch);
      const full = changes.map((c) => ({ path: `${conn.path}/${c.path}`, content: c.content ?? null }));
      return submitChange({ conn, gh, head, changes: full, what: String(what || kind).slice(0, 80), actor, review, sections: [kind], applyLocally: apply });
    });
  }

  /**
   * Commit the console's everyday edits straight to the branch (in every writable mode). Only fields that
   * changed since the last sync and aren't governed are written, onto the repo's current files, so other
   * edits on GitHub are kept. Never throws: the outcome is kept in repo state as `lastBackgroundSync`.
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
        const st = await store.getRepoState();
        const governed = governedList(conn, st);
        const synced = st.synced || {};
        const model = await currentModel();
        const changes = [];
        const touched = new Set();

        if (!governed.includes('notes')) {
          const text = notesText(model.notes);
          const changed = changedSinceSync(synced, 'notes', text, Boolean(String(model.notes.markdown || '').trim()));
          const repoNotes = files.has('notes.md') ? notesText(notesFromMarkdown(files.get('notes.md'))) : null;
          if (changed) {
            touched.add('notes');
            if (repoNotes !== text) changes.push({ path: `${conn.path}/notes.md`, content: text });
          }
        }

        if (files.has('console.json')) {
          let json = null;
          try {
            json = JSON.parse(files.get('console.json'));
          } catch {
            json = null; // An invalid console.json is reported by the import; leave it alone here.
          }
          if (json && typeof json === 'object' && !Array.isArray(json)) {
            let dirty = false;
            for (const [field, cat] of Object.entries(CONSOLE_FIELD_CATEGORY)) {
              if (governed.includes(cat)) continue;
              const value = model.console[field];
              if (!changedSinceSync(synced.console, field, value, (field === 'pinnedOutputs' && hasPins(value)) || setSince(field, value, synced, json[field]))) continue;
              touched.add(cat);
              if (canonical(json[field]) !== canonical(value)) {
                json[field] = structuredClone(value);
                dirty = true;
              }
            }
            if (dirty) changes.push({ path: `${conn.path}/console.json`, content: `${JSON.stringify(json, null, 2)}\n` });
          }
        }

        if (!governed.includes('skills-toggle')) {
          for (const [name, sk] of Object.entries(model.skills)) {
            const file = `skills/${name}/SKILL.md`;
            if (!files.has(file) || !changedSinceSync(synced.skills, name, Boolean(sk.enabled))) continue;
            touched.add('skills-toggle');
            const repoText = files.get(file);
            if ((parseFrontmatter(repoText)?.enabled !== false) !== Boolean(sk.enabled)) {
              changes.push({ path: `${conn.path}/${file}`, content: withEnabledFlag(stripEnabledFlag(repoText), name, sk.enabled) });
            }
          }
        }

        if (!governed.includes('cards-toggle')) {
          for (const [name, c] of Object.entries(model.cards)) {
            // Starters are on unless someone switched them off, so one with no file and no record counts as on.
            if (!changedSinceSync(synced.cards, name, c.enabled, Boolean(STARTER_CARDS[name]) && !c.enabled)) continue;
            const file = `cards/${name}.json`;
            // A switched starter gets its file here; a team card's file comes only with its own (governed) change.
            if (!files.has(file) && !STARTER_CARDS[name]) continue;
            touched.add('cards-toggle');
            const theirs = files.has(file) ? validateCardFile(name, files.get(file)) : null;
            if (theirs && !theirs.card) continue; // an invalid file is reported by the import; leave it alone here
            if (!theirs || theirs.enabled !== c.enabled) changes.push({ path: `${conn.path}/${file}`, content: cardFileText(theirs?.card || c.card, c.enabled) });
          }
        }

        if (!changes.length) {
          await store.updateRepoState((s) => ({ ...s, headSha: head.sha }));
          if (touched.size) await markSynced([...touched], model);
          return record({ ok: true, commitSha: null });
        }
        const labels = EVERYDAY_CATEGORIES.filter((c) => touched.has(c)).map((c) => CATEGORY_LABELS[c]);
        const message = `Workplane: sync ${listText(labels)} (by ${who})`;
        const sha = await gh.createCommit({ parent: head, changes, message });
        await gh.updateBranch(conn.branch, sha);
        await store.updateRepoState((s) => {
          const out = { ...s, headSha: sha, repoCards: cardFilesAfter(s.repoCards, changes, conn.path) };
          // When the console was in step with the branch, our own commit needs no re-import.
          if (s.lastApplied?.commitSha === head.sha) {
            out.lastApplied = { commitSha: sha, shortSha: sha.slice(0, 7), author: who, message, url: `https://github.com/${conn.repo}/commit/${sha}`, appliedAt: stamp };
          }
          return out;
        });
        await markSynced([...touched], model);
        await store.appendAudit({ action: 'background-sync', actor: who, actorEmail: emailOf(actor), commitSha: sha, detail: `synced ${changes.map((c) => c.path.slice(conn.path.length + 1)).join(' and ')}` });
        return record({ ok: true, commitSha: sha });
      } catch (err) {
        lastErr = err; // Most likely the branch moved under us: read it again once.
      }
    }
    logError('Background sync to the repo failed', lastErr);
    return record({ ok: false, error: lastErr?.message || "Couldn't sync console edits to the repo." });
  }

  /**
   * Queue a background sync of everyday edits. Bursts of edits within the delay become one commit,
   * credited to whoever made the latest edit. Fire and forget: `whenIdle()` waits for it.
   */
  function scheduleBackgroundSync({ actor } = {}) {
    backgroundJob.actor = actor;
    if (backgroundJob.timer) clearTimeout(backgroundJob.timer);
    if (!backgroundJob.resolve) track(new Promise((resolve) => (backgroundJob.resolve = resolve)));
    backgroundJob.timer = setTimeout(runQueuedSync, Math.max(0, backgroundSyncDelayMs));
    backgroundJob.timer.unref?.();
  }

  function runQueuedSync() {
    const { resolve, actor: who } = backgroundJob;
    backgroundJob.timer = null;
    backgroundJob.resolve = null;
    resolve?.(lock.run(() => backgroundSyncLocked({ actor: who })));
  }

  /** Run a queued background sync now instead of waiting out the debounce (tests, and Sync now). */
  function flushBackgroundSync() {
    if (!backgroundJob.timer) return;
    clearTimeout(backgroundJob.timer);
    runQueuedSync();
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
      const rel = diffFiles(repoFiles, after).filter((c) => c.content !== null || isWorkplaneFile(c.path));
      if (!rel.length) return { noChange: true };
      const changes = rel.map((c) => ({ path: `${conn.path}/${c.path}`, content: c.content }));
      const who = displayName(actor);
      const message = `Workplane: export the current console (by ${who})`;
      const { record, sha } = await openPullRequest({
        conn,
        gh,
        head,
        changes,
        message,
        branchSlug: 'export',
        body: prBody({ who, changes, conn, lead: `**${who}** exported the whole Workplane configuration to this repo.` }),
        sections: sectionsForChanges(rel),
        who
      });
      await store.appendAudit({ action: 'export-pr', actor: who, actorEmail: emailOf(actor), commitSha: sha, pr: record.number, detail: 'export the current console' });
      return { mode: 'pull-request', pendingReview: { number: record.number, url: record.url, title: record.title, sections: record.sections } };
    });
  }

  async function history() {
    const conn = await requireConnection();
    const commits = await client(conn).listCommits({ branch: conn.branch, path: conn.path, perPage: 20 });
    const st = await store.getRepoState();
    return commits.map((c) => ({ ...c, applied: c.sha === st.lastApplied?.commitSha }));
  }

  /** Restore the folder to its contents at `sha`: a pull request (when `rollback` is governed), or a direct commit plus import. */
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
      const message = `Workplane: roll back to ${short} (by ${who})`;
      if (!governedList(conn, await store.getRepoState()).includes('rollback')) {
        const newSha = await gh.createCommit({ parent: current.commit, changes, message });
        await gh.updateBranch(conn.branch, newSha);
        await store.appendAudit({ action: 'rollback', actor: who, actorEmail: emailOf(actor), commitSha: newSha, detail: `restored ${conn.path}/ to ${short}` });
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
      await store.appendAudit({ action: 'rollback-pr', actor: who, actorEmail: emailOf(actor), commitSha: prSha, pr: record.number, detail: `restore ${conn.path}/ to ${short}` });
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
      await store.updateRepoState((s) => ({ ...s, connection: { disconnected: true }, pendingPrs: [], lastError: null, lastApplied: null, emptyFolder: false, synced: null, repoCards: null, governance: null }));
      await store.appendAudit({ action: 'disconnect', actor: who, actorEmail: emailOf(actor), detail: 'unlinked the repo' });
      return { connected: false };
    }
    const repo = String(input?.repo || '').trim().replace(/^https:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/\/+$/, '');
    const branch = String(input?.branch || 'main').trim();
    const path = String(input?.path || 'workplane').trim().replace(/^\/+|\/+$/g, '');
    const mode = String(input?.mode || 'pull-request').trim();
    if (!isValidRepoName(repo)) throw httpError(400, 'Repo must look like "owner/name".');
    if (!isValidBranch(branch)) throw httpError(400, 'Branch name is not valid.');
    if (!isValidFolder(path)) throw httpError(400, 'Folder must be a relative path like "workplane".');
    if (!['pull-request', 'direct', 'read-only'].includes(mode)) throw httpError(400, 'Mode must be pull-request, direct or read-only.');
    const prev = await getConnection();
    const sameRepo = prev && prev.repo === repo && prev.branch === branch && prev.path === path;
    await store.updateRepoState((s) => ({
      ...s,
      connection: { repo, branch, path, mode },
      ...(sameRepo ? {} : { pendingPrs: [], lastApplied: null, lastError: null, emptyFolder: false, synced: null, repoCards: null, governance: null })
    }));
    capabilityCache = null;
    await store.appendAudit({ action: 'connect', actor: who, actorEmail: emailOf(actor), detail: `${repo}@${branch}:${path} (${mode})` });
    return importNow({ actor: who, reason: 'connect', force: true });
  }

  function signatureOk(secret, rawBody, given) {
    const expected = `sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`;
    const a = Buffer.from(given);
    const b = Buffer.from(expected);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  /** The previous secret while its overlap window lasts (REPO_WEBHOOK_SECRET_PREVIOUS until …_UNTIL). */
  function previousSecret() {
    const prev = config.repoWebhookSecretPrevious;
    const until = Date.parse(config.repoWebhookSecretPreviousUntil || '');
    if (!prev || !Number.isFinite(until) || now() >= until || prev === config.repoWebhookSecret) return null;
    return { secret: prev, until: new Date(until).toISOString() };
  }

  /** Check `X-Hub-Signature-256` with a constant-time compare, against the secret and then the previous one. */
  function verifySignature(rawBody, header) {
    const secret = webhookSecret();
    if (!secret) return { ok: false, reason: 'not-configured' };
    const given = String(header || '');
    if (!given.startsWith('sha256=')) return { ok: false, reason: 'missing' };
    if (signatureOk(secret, rawBody, given)) return { ok: true };
    const prev = previousSecret();
    if (prev && signatureOk(prev.secret, rawBody, given)) return { ok: true, previous: true };
    return { ok: false, reason: 'mismatch' };
  }

  const SELF_TEST_PREFIX = 'workplane-self-test-';

  /** Records the last webhook delivery in the repo state (survives restarts and scale to zero). Never throws. */
  function noteDelivery(event, outcome, detail = '', extra = {}) {
    const deliveryId = String(extra.deliveryId || '').slice(0, 80);
    if (deliveryId.startsWith(SELF_TEST_PREFIX)) return Promise.resolve();
    const entry = {
      at: new Date(now()).toISOString(),
      event: String(event || '').slice(0, 40),
      outcome,
      detail: String(detail || '').slice(0, 160),
      ...(deliveryId ? { deliveryId } : {}),
      ...(extra.commit ? { commit: String(extra.commit).slice(0, 7) } : {}),
      ...(extra.previousSecret ? { previousSecret: true } : {})
    };
    return track(
      store.updateRepoState((s) => {
        // A later outcome for the same delivery replaces "accepted"; an older delivery never overwrites a newer one.
        const cur = s.webhook?.lastDelivery;
        if (extra.finishes && cur && cur.deliveryId !== entry.deliveryId) return s;
        return { ...s, webhook: { ...(s.webhook || {}), lastDelivery: entry } };
      })
    );
  }

  async function handleWebhook(event, payload, meta = {}) {
    const extra = { deliveryId: meta.deliveryId, previousSecret: meta.previousSecret };
    try {
      const result = await handleWebhookInner(event, payload, extra);
      if (!result.importing) {
        await noteDelivery(event, result.ignored ? 'ignored' : result.pong ? 'pong' : 'accepted', result.ignored || (result.closed ? `PR #${result.closed} closed` : ''), extra);
      }
      return result;
    } catch (err) {
      await noteDelivery(event, 'failed', err?.message, extra);
      throw err;
    }
  }

  async function handleWebhookInner(event, payload, extra = {}) {
    const conn = await getConnection();
    if (event === 'ping') return { ok: true, pong: true };
    if (!conn) return { ok: true, ignored: 'no repo linked' };
    const fullName = String(payload?.repository?.full_name || '').toLowerCase();
    if (fullName !== conn.repo.toLowerCase()) return { ok: true, ignored: 'different repo' };
    if (event === 'push') {
      if (payload?.ref !== `refs/heads/${conn.branch}`) return { ok: true, ignored: 'different branch' };
      const pusher = String(payload?.pusher?.name || payload?.sender?.login || 'GitHub').slice(0, 60);
      const pushed = /^[0-9a-f]{40}$/i.test(String(payload?.after || '')) ? String(payload.after) : '';
      await noteDelivery(event, 'accepted', `importing, pushed by ${pusher}`, { ...extra, commit: pushed });
      track(
        importNow({ actor: `GitHub push by ${pusher}`, reason: 'webhook' }).then(
          (r) => {
            const sha = r?.commitSha || pushed;
            if (r?.ok) return noteDelivery(event, r.unchanged ? 'unchanged' : 'imported', r.unchanged ? 'already up to date' : r.empty ? 'folder is empty' : '', { ...extra, commit: sha, finishes: true });
            const why = r?.errors?.length ? `${r.errors.length} problem${r.errors.length === 1 ? '' : 's'} in the folder; nothing applied` : r?.error || (r?.connected === false ? 'no repo linked' : 'import failed');
            return noteDelivery(event, 'failed', why, { ...extra, commit: sha, finishes: true });
          },
          (err) => noteDelivery(event, 'failed', err?.message || 'import failed', { ...extra, commit: pushed, finishes: true })
        )
      );
      return { ok: true, importing: true };
    }
    if (event === 'pull_request' && payload?.action === 'closed') {
      const number = Number(payload?.pull_request?.number);
      await store.updateRepoState((s) => ({ ...s, pendingPrs: (s.pendingPrs || []).filter((p) => p.number !== number) }));
      return { ok: true, closed: number };
    }
    return { ok: true, ignored: event };
  }

  /** What Customize → Repo → Webhook shows: setup values, rotation overlap and the last delivery (no secrets). */
  function webhookInfo(baseUrl, st) {
    const prev = previousSecret();
    return {
      url: `${baseUrl}/hooks/github`,
      contentType: 'application/json',
      events: ['push', 'pull_request'],
      secretConfigured: Boolean(config.repoWebhookSecret),
      secretOutput: 'repo_webhook_secret',
      rotationInput: 'rotate_repo_webhook_secret',
      previousSecretUntil: prev ? prev.until : null,
      demoSecret: config.demoMode && !config.repoWebhookSecret ? DEMO_WEBHOOK_SECRET : undefined,
      lastDelivery: st.webhook?.lastDelivery || null
    };
  }

  /**
   * Test delivery: sends a ping signed with the current secret to this console's own /hooks/github, and,
   * with a token that can read webhooks, lists the GitHub hook pointing here and its last few deliveries
   * (GET /repos/{owner}/{repo}/hooks and /hooks/{id}/deliveries).
   */
  async function testWebhook({ baseUrl = '', selfFetch = globalThis.fetch } = {}) {
    const url = `${baseUrl}/hooks/github`;
    const out = { url, selfTest: null, github: null };
    const secret = webhookSecret();
    if (!secret) {
      out.selfTest = { ok: false, detail: 'No webhook secret is configured (REPO_WEBHOOK_SECRET).' };
    } else {
      const body = JSON.stringify({ zen: 'Workplane self-test', hook_id: 0 });
      const sig = `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
      try {
        const res = await selfFetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-GitHub-Event': 'ping', 'X-GitHub-Delivery': `${SELF_TEST_PREFIX}${crypto.randomUUID()}`, 'X-Hub-Signature-256': sig },
          body,
          signal: AbortSignal.timeout(15000)
        });
        out.selfTest = res.ok
          ? { ok: true, status: res.status, detail: 'The payload URL answered and accepted a ping signed with the current secret.' }
          : { ok: false, status: res.status, detail: res.status === 401 ? 'The payload URL rejected the signature.' : `The payload URL answered ${res.status}.` };
      } catch {
        out.selfTest = { ok: false, detail: `Workplane could not reach its own payload URL (${url}).` };
      }
    }
    const conn = await getConnection();
    if (!conn) {
      out.github = { ok: false, detail: 'No repo is linked.' };
      // A reachable URL is not a working webhook: with no repo linked, deliveries change nothing.
      if (out.selfTest?.ok) out.selfTest = { ...out.selfTest, ok: false, noRepo: true, detail: 'The payload URL accepted a signed ping, but no repo is linked, so deliveries change nothing yet. Link a repo first.' };
    }
    else if (!token) out.github = { ok: false, detail: 'No GitHub token is configured, so Workplane cannot read the webhook from GitHub. Check Recent Deliveries in the repo settings instead.' };
    else {
      try {
        const gh = client(conn);
        const hooks = await gh.listHooks();
        const hook = hooks.find((h) => h.url.replace(/\/+$/, '') === url) || null;
        if (!hook) {
          out.github = { ok: false, hooks: hooks.length, detail: `No webhook in ${conn.repo} points at ${url}. Add one with the values above.` };
        } else {
          const deliveries = await gh.listHookDeliveries(hook.id, 5);
          const problems = [];
          if (!hook.active) problems.push('the webhook is inactive');
          if (hook.contentType !== 'json') problems.push('content type should be application/json');
          for (const e of ['push', 'pull_request']) if (!hook.events.includes(e) && !hook.events.includes('*')) problems.push(`the ${e === 'push' ? 'push' : 'pull request'} event is not selected`);
          if (!hook.secretSet) problems.push('no secret is set on the webhook');
          out.github = { ok: problems.length === 0, hook: { id: hook.id, active: hook.active, events: hook.events, contentType: hook.contentType, secretSet: hook.secretSet }, problems, deliveries };
        }
      } catch (err) {
        out.github = { ok: false, detail: `${err.message || 'GitHub refused the request.'} Reading webhooks needs the token's Webhooks read permission (admin:repo_hook for a classic token).` };
      }
    }
    return out;
  }

  async function status({ admin = false, baseUrl = '' } = {}) {
    const conn = await getConnection();
    const st = await store.getRepoState();
    if (!conn) {
      const out = { connected: false, tokenConfigured: Boolean(token) };
      if (admin) {
        out.webhook = webhookInfo(baseUrl, st);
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
      lastBackgroundSync: st.lastBackgroundSync || null,
      governance: { prRequiredFor: governedList(conn, st), source: st.governance ? 'console.json' : 'mode' }
    };
    if (admin) {
      const spec = await store.getCatalogSpec();
      out.lastError = st.lastError || null;
      out.warnings = st.warnings || [];
      out.capability = await capability(conn);
      out.webhook = webhookInfo(baseUrl, st);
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

  /** Yellow status pulse items: a repo config that failed validation, and failing CI on project repos. */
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
          badge: 'Workplane repo',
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
          badge: 'Workplane repo',
          text: "Recent edits are saved here but haven't reached the repo yet; Workplane retries on the next edit.",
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

  /** Add repo blocks to a status pulse result (before the green summary). */
  function mergePulse(pulse, blocks) {
    if (!pulse || !blocks.length) return pulse;
    const last = pulse.blocks.filter((b) => ['no-projects', 'none-running'].includes(b.id));
    const nonGreen = pulse.blocks.filter((b) => b.tone !== 'green' && !['no-projects', 'none-running'].includes(b.id));
    const healthy = pulse.counts?.healthy ?? 0;
    const green = pulse.blocks.filter((b) => b.tone === 'green' && b.id !== 'all-healthy');
    if (!green.length && healthy) {
      green.push({ id: 'operational-summary', tone: 'green', badge: `${healthy} ${healthy === 1 ? 'Project' : 'Projects'}`, text: 'healthy', actionType: 'external', url: 'https://cloud.ibm.com/status' });
    }
    return {
      ...pulse,
      blocks: [...nonGreen, ...blocks, ...green, ...last],
      counts: { ...pulse.counts, attention: (pulse.counts?.attention || 0) + blocks.filter((b) => b.tone !== 'neutral').length }
    };
  }

  /** What agents may see (MCP `get_team_repo`). */
  async function describeForAgents() {
    const conn = await getConnection();
    if (!conn) return { connected: false, note: 'No GitHub repo is linked to this Workplane.' };
    const st = await store.getRepoState();
    return {
      connected: true,
      repo: conn.repo,
      branch: conn.branch,
      path: conn.path,
      syncMode: effectiveMode(conn),
      prRequiredFor: governedList(conn, st),
      folderUrl: folderUrl(conn),
      lastAppliedCommit: st.lastApplied || null,
      lastError: st.lastError ? st.lastError.message : null,
      pendingPullRequests: (st.pendingPrs || []).map((p) => ({ number: p.number, url: p.url, title: p.title, sections: p.sections })),
      howToChange:
        'Propose changes as pull requests to this folder; Workplane applies them after merge. Everyday console edits (look, apps, shortcuts, AI settings, notes, pins, skill switches) commit straight to the branch unless listed in prRequiredFor. MCP tokens are read-only.'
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
    governedChange,
    isGoverned,
    scheduleBackgroundSync,
    flushBackgroundSync,
    cancelBackgroundSync,
    exportAll,
    history,
    rollback,
    setConnection,
    verifySignature,
    handleWebhook,
    noteDelivery,
    testWebhook,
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
