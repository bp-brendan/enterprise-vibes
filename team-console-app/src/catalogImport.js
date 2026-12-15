// Team catalog import: when an Admin adds an IBM Cloud catalog or community registry deployable architecture, a
// background job copies the chosen variation (one flavor; older entries every flavor) into the team's private catalog through Catalog
// Management's public API, so it's a real private offering, deployable and visible in the IBM Cloud console.
//
// - Job state lives on the team catalog entry itself (importState, targetVersion, updating), saved with the rest of
//   the config, so a restart picks up where it left off. Every step is idempotent: a version that's already in the
//   private offering is never imported twice.
// - Team settings (input defaults, hidden inputs) are synced into the private version's configuration with the
//   documented Update offering call; locks and the team note stay in Workplane. Workplane stays the source of truth:
//   a sync that fails is retried later, and deploys send the team's defaults anyway.
// - A background check notes newer public versions ("Update available"); nothing changes until an Admin pulls one in.
import { httpError, logError } from './errors.js';
import { DEPLOYABLE_TYPE, offeringType } from './offeringTypes.js';
import { friendlyFromError } from './platformLimits.js';
import { createMutex } from './mutex.js';
import { COMMUNITY_CATALOG_ID, compareVersions, flavorMatches, hasTeamSettings, latestVersionOf, normalizeCatalogConfigVars, offeringVersions, readyVersionsOnly, upstreamOf, publisherFacts } from './services/ibmCatalog.js';

const SWEEP_MS = 30_000;
const UPDATE_CHECK_MS = 6 * 60 * 60 * 1000;
const SYNC_RETRY_MS = 10 * 60 * 1000;
const DEMO_IMPORT_MS = 1500;

const sameId = (d, id) => String(d?.id || '').toLowerCase() === String(id || '').toLowerCase() || String(d?.name || '').toLowerCase() === String(id || '').toLowerCase();

/** A plain-language reason an import failed, without upstream details. */
function importFailure(err) {
  const status = err?.statusCode || err?.status || err?.upstream?.status || 0;
  if (status === 422 && err?.message) return err.message;
  // A catalog quota or rate limit: the shared plain-words mapping (platformLimits.js).
  const friendly = friendlyFromError(err, { action: 'import this into the team catalog' });
  if (friendly) return friendly.message;
  if (status === 401 || status === 403) return "Workplane isn't allowed to add offerings to the team catalog. Check its trusted profile has the Editor role on Catalog Management.";
  if (status === 404 && err?.notFoundAnywhere) return "Not found in IBM's public catalog or the Community catalog. An Admin can add templates from a private catalog directly to the team catalog in Catalog Management.";
  if (status === 404) return "This architecture or version isn't in the IBM Cloud catalog any more.";
  if (status === 409) return 'The team catalog already has an offering with this name. Remove it in Catalog Management, then retry.';
  if (status === 429 || status >= 500 || status === 0) return "IBM Cloud didn't answer in time. Your entry is safe; retry in a minute.";
  return "IBM Cloud didn't accept the import. Your entry is safe; retry, or check the offering in Catalog Management.";
}

/** The newest version of each flavor at `version` (one Catalog Management version per flavor), or of one flavor. */
function versionsAt(offering, version, flavor = '') {
  const byFlavor = new Map();
  for (const v of offeringVersions(offering)) {
    if (compareVersions(v.version, version) !== 0 || !flavorMatches(v, flavor)) continue;
    byFlavor.set(String(v.flavor?.name || v.flavor?.label || ''), v);
  }
  return [...byFlavor.values()].slice(0, 10);
}

const hasVersion = (offering, version, flavor) =>
  offeringVersions(offering).some((v) => compareVersions(v.version, version) === 0 && String(v.flavor?.name || '') === String(flavor || ''));

/** The one flavor an entry is scoped to (entries added one variation at a time), or '' for every flavor. */
const scopeOf = (entry) => entry?.variation?.name || '';

/** Inputs added, removed or with a changed default between two versions' configurations. */
export function inputsDiff(fromConfig = [], toConfig = []) {
  const a = new Map(normalizeCatalogConfigVars(fromConfig).map((v) => [v.key, v]));
  const b = new Map(normalizeCatalogConfigVars(toConfig).map((v) => [v.key, v]));
  const added = [...b.values()].filter((v) => !a.has(v.key)).map((v) => ({ key: v.key, label: v.label, required: v.required && !v.hasDefault }));
  const removed = [...a.values()].filter((v) => !b.has(v.key)).map((v) => ({ key: v.key, label: v.label }));
  const changed = [...b.values()]
    .filter((v) => a.has(v.key) && !v.sensitive && JSON.stringify(a.get(v.key).default ?? null) !== JSON.stringify(v.default ?? null))
    .map((v) => ({ key: v.key, label: v.label, from: a.get(v.key).default ?? '', to: v.default ?? '' }));
  return { added, removed, changed };
}

/** What a version says changed: its change notices (breaking, new, updated) and long description. */
function changelogOf(version) {
  const notices = version?.change_notices || {};
  const list = [];
  for (const kind of ['breaking', 'new', 'update']) {
    for (const n of Array.isArray(notices[kind]) ? notices[kind] : []) {
      const title = String(n?.title || '').trim().slice(0, 160);
      if (title) list.push({ kind, title, description: String(n?.description || '').trim().slice(0, 400) });
    }
  }
  return { notes: list.slice(0, 20), description: String(version?.long_description || '').trim().slice(0, 1200) };
}

export function createCatalogImporter({ config, store, catalogService, onChange = () => {}, now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const cm = catalogService?.catalogManagement;
  const lock = createMutex();
  let running = null;
  let rerun = false;
  let timers = [];
  let lastUpdateCheck = 0;
  let started = false;

  const iso = () => new Date(now()).toISOString();

  /** Change one team catalog entry in the saved config (read-modify-write under a lock). Null when it's gone. */
  function patchEntry(id, fn) {
    return lock.run(async () => {
      const cfg = await store.getConfig();
      const list = Array.isArray(cfg.teamCatalogDAs) ? cfg.teamCatalogDAs : [];
      const current = list.find((d) => sameId(d, id));
      if (!current) return null;
      const next = fn({ ...current });
      if (!next) return current;
      await store.updateConfig({ teamCatalogDAs: list.map((d) => (d === current ? next : d)) });
      onChange(next);
      return next;
    });
  }

  async function entries() {
    const cfg = await store.getConfig();
    return Array.isArray(cfg.teamCatalogDAs) ? cfg.teamCatalogDAs : [];
  }

  /**
   * The offering an entry came from. An entry without one is looked up by name in IBM's public catalog; a curated
   * template not published there (like our own) is then looked for in the Community catalog.
   */
  async function resolveUpstream(entry) {
    const up = upstreamOf(entry);
    if (up) return up;
    const page = await catalogService.searchPublicDAs({ q: entry.name, limit: 50 }).catch(() => null);
    const hit = (page?.live ? page.architectures : []).find((a) => String(a.name).toLowerCase() === String(entry.name).toLowerCase());
    if (hit) return upstreamOf(hit);
    const found = await cm.findInCommunity({ name: entry.name, flavor: scopeOf(entry) });
    // "Not found" only when IBM's public catalog really answered; otherwise it's a retry.
    if (!found && !page?.live) throw httpError(503, "IBM's public catalog didn't answer");
    return found;
  }

  /** The offering an entry imports from. From the Community catalog, only its ready versions: never drafts. */
  async function readUpstream(up) {
    const source = await cm.getOffering(up.catalogId, up.offeringId);
    return up.catalogId === COMMUNITY_CATALOG_ID ? readyVersionsOnly(source) : source;
  }

  /** One import (or update) job, start to finish. Never throws: the outcome is saved on the entry. */
  async function runImport(entry) {
    const updating = Boolean(entry.updating && !entry.updating.error);
    /** What the import is doing now, for its tile: only steps that really happen, as they start. */
    const step = (importStep) => patchEntry(entry.id, (d) => ({ ...d, importStep }));
    if (config.demoMode || !cm?.isLive()) {
      if (!config.demoMode) {
        // No team catalog or credentials (a local run): the entry stays in Workplane and deploys as before.
        await patchEntry(entry.id, (d) => {
          const { updating: _u, targetVersion: _t, ...rest } = d;
          return { ...rest, importState: 'local' };
        });
        return;
      }
      for (const s of ['finding', 'copying', 'reading']) {
        await step(s);
        await sleep(DEMO_IMPORT_MS / 3);
      }
      await patchEntry(entry.id, (d) => {
        const version = updating ? d.updating.version : d.targetVersion || d.version || '1.0.0';
        const { targetVersion: _t, updating: _u, importError: _e, ...rest } = d;
        return { ...rest, importState: 'ready', importedAt: iso(), version, privateOfferingId: d.privateOfferingId || `demo-${d.id}`.slice(0, 100), ...(hasTeamSettings(d.team) ? { sync: { state: 'synced', at: iso() } } : {}) };
      });
      return;
    }
    try {
      await step('finding');
      const up = await resolveUpstream(entry);
      if (!up) throw Object.assign(new Error('not found'), { statusCode: 404, notFoundAnywhere: true });
      const source = await readUpstream(up);
      if (!source) throw Object.assign(new Error('not found'), { statusCode: 404 });
      const kind = offeringType(source);
      if (kind.type !== DEPLOYABLE_TYPE) throw httpError(422, `Workplane imports Terraform deployable architectures only${kind.type === 'unknown' ? ", and can't tell what this is" : `; this is another type (${kind.label})`}.`);
      const scope = scopeOf(entry);
      const version = (updating ? entry.updating.version : entry.targetVersion) || latestVersionOf(source, scope);
      // One variation: only that flavor is imported, as a version of the template's shared private offering.
      const picks = scope ? versionsAt(source, version, scope) : versionsAt(source, version);
      if (!picks.length && up.catalogId === COMMUNITY_CATALOG_ID) throw httpError(422, version ? `Version ${version} of this variation isn't ready in its catalog (only consumable or validated versions are copied).` : "This variation has no ready version in its catalog yet (only consumable or validated versions are copied).");
      if (!picks.length) throw Object.assign(new Error('version not found'), { statusCode: 404 });

      const siblingId = (await entries()).find((d) => d !== entry && !sameId(d, entry.id) && String(d.name || '').toLowerCase() === String(entry.name || '').toLowerCase() && d.privateOfferingId)?.privateOfferingId;
      let target = entry.privateOfferingId ? await cm.getTeamOffering(entry.privateOfferingId) : null;
      if (!target && siblingId) target = await cm.getTeamOffering(siblingId);
      if (!target) target = await cm.findTeamOffering(entry.name);
      await step('copying');
      for (const v of picks) {
        if (target && hasVersion(target, version, v.flavor?.name)) continue;
        const created = await cm.importVersion({ offeringId: target?.id || '', name: entry.name, label: entry.label, version: v });
        if (!target) target = created?.id ? created : null;
      }
      await step('reading');
      const fresh = (target?.id && (await cm.getTeamOffering(target.id))) || target;
      const mine = versionsAt(fresh, version, scope);
      // Drafts are for catalog editors only: make what was imported usable by the deploy profile (catalog Viewer).
      for (const v of mine) await cm.makeUsable?.(fresh, v);
      const privateVersions = mine
        .filter((v) => typeof v.version_locator === 'string')
        .map((v) => ({ flavor: String(v.flavor?.name || ''), label: String(v.flavor?.label || v.flavor?.name || ''), locator: v.version_locator, publisher: publisherFacts(picks.find((x) => String(x.flavor?.name || '') === String(v.flavor?.name || ''))) }));
      const variables = normalizeCatalogConfigVars((mine[0] || picks[0])?.configuration);
      await patchEntry(entry.id, (d) => {
        const { targetVersion: _t, updating: _u, importError: _e, updateAvailable, ...rest } = d;
        const stillNewer = updateAvailable && compareVersions(updateAvailable.version, version) > 0;
        return {
          ...rest,
          upstream: { catalogId: up.catalogId, offeringId: up.offeringId, source: up.source || 'ibm', label: String(source.label || d.label).slice(0, 90), ...(d.upstream?.url ? { url: d.upstream.url } : {}) },
          importState: 'ready',
          importedAt: iso(),
          version,
          privateOfferingId: String(fresh?.id || d.privateOfferingId || ''),
          privateVersions,
          // The version's own inputs: resource group checks trust these (an empty configuration says nothing).
          ...(variables.length ? { variables, inputsSource: 'catalog' } : { inputsSource: 'unknown' }),
          ...(stillNewer ? { updateAvailable } : {}),
          // A new version starts without the team's settings in IBM Cloud: sync them again.
          ...(hasTeamSettings(d.team) ? { sync: { ...(d.sync || {}), state: 'pending' } } : {})
        };
      });
      await syncSettings(entry.id);
    } catch (err) {
      logError(`Team catalog import failed for ${entry.name}`, err);
      const message = importFailure(err);
      // An update that fails leaves the current version as it was: still deployable, with the reason shown.
      await patchEntry(entry.id, (d) => (updating ? { ...d, updating: { version: d.updating.version, error: message } } : { ...d, importState: 'failed', importError: message }));
    }
  }

  /**
   * Put the team's input defaults and hidden inputs into the private offering's version configuration (Update
   * offering). What it changed first is kept in `sync.original`, so taking a setting off puts IBM Cloud's value back.
   */
  async function syncSettings(id) {
    const entry = (await entries()).find((d) => sameId(d, id));
    if (!entry || !entry.sync || entry.sync.state === 'synced') return entry?.sync || null;
    if (config.demoMode) return (await patchEntry(id, (d) => ({ ...d, sync: { state: 'synced', at: iso() } })))?.sync;
    if (!cm?.isLive()) return (await patchEntry(id, (d) => ({ ...d, sync: { state: 'local', at: iso() } })))?.sync;
    if (entry.importState !== 'ready' || !entry.privateOfferingId || !entry.version) return entry.sync;
    try {
      const offering = await cm.getTeamOffering(entry.privateOfferingId);
      if (!offering) throw Object.assign(new Error('gone'), { statusCode: 404 });
      const team = entry.team || { defaults: {}, hidden: [] };
      const original = { defaults: { ...(entry.sync.original?.defaults || {}) }, hidden: { ...(entry.sync.original?.hidden || {}) } };
      const hidden = new Set(team.hidden || []);
      for (const kind of offering.kinds || []) {
        for (const v of kind.versions || []) {
          if (compareVersions(v.version, entry.version) !== 0) continue;
          // A variation's team settings go only into its own flavor's version.
          if (scopeOf(entry) && !flavorMatches(v, scopeOf(entry))) continue;
          for (const c of Array.isArray(v.configuration) ? v.configuration : []) {
            const key = c?.key;
            if (!key || c.type === 'password' || /secure/i.test(String(c.type || ''))) continue;
            if (Object.prototype.hasOwnProperty.call(team.defaults || {}, key)) {
              if (!Object.prototype.hasOwnProperty.call(original.defaults, key)) original.defaults[key] = c.default_value ?? null;
              c.default_value = team.defaults[key];
            } else if (Object.prototype.hasOwnProperty.call(original.defaults, key)) {
              c.default_value = original.defaults[key];
            }
            if (hidden.has(key)) {
              if (!(key in original.hidden)) original.hidden[key] = c.hidden === true;
              c.hidden = true;
            } else if (key in original.hidden) {
              c.hidden = original.hidden[key];
            }
          }
        }
      }
      await cm.replaceOffering(offering);
      const keep = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => Object.prototype.hasOwnProperty.call(team.defaults || {}, k) || hidden.has(k)));
      return (await patchEntry(id, (d) => ({ ...d, sync: { state: 'synced', at: iso(), original: { defaults: keep(original.defaults), hidden: keep(original.hidden) } } })))?.sync;
    } catch (err) {
      logError(`Team settings sync failed for ${entry.name}`, err);
      return (await patchEntry(id, (d) => ({ ...d, sync: { ...(d.sync || {}), state: 'failed', at: iso(), error: "Saved in Workplane and used for deploys; IBM Cloud didn't take the change yet, so it will try again." } })))?.sync;
    }
  }

  const needsImport = (d) => d.importState === 'importing' || Boolean(d.updating && !d.updating.error);
  const needsSync = (d) => d.importState === 'ready' && (d.sync?.state === 'pending' || (d.sync?.state === 'failed' && now() - Date.parse(d.sync.at || 0) > SYNC_RETRY_MS));

  /** Run every pending job once (imports, updates, settings syncs). Calls made while it runs queue one more pass. */
  function kick() {
    if (!started) return Promise.resolve();
    if (running) {
      rerun = true;
      return running;
    }
    running = (async () => {
      do {
        rerun = false;
        for (const d of (await entries()).filter(needsImport)) await runImport(d);
        for (const d of (await entries()).filter(needsSync)) await syncSettings(d.id);
      } while (rerun);
    })()
      .catch((err) => logError('Team catalog import jobs', err))
      .finally(() => {
        running = null;
      });
    return running;
  }

  /** Note a newer public version on each imported entry ("Update available"); never changes the entry's version. */
  async function checkUpdates({ force = false } = {}) {
    if (!force && now() - lastUpdateCheck < UPDATE_CHECK_MS) return { checked: 0 };
    lastUpdateCheck = now();
    if (config.demoMode || !cm?.isLive()) return { checked: 0 };
    let checked = 0;
    for (const d of await entries()) {
      if (d.importState !== 'ready' || !d.version || !d.upstream) continue;
      try {
        const source = await readUpstream(d.upstream);
        // "Update available" is per variation: only a newer version of this entry's flavor counts.
        // One that became another type (a stack) has no update Workplane could import.
        const latest = offeringType(source).type === DEPLOYABLE_TYPE ? latestVersionOf(source, scopeOf(d)) : '';
        checked += 1;
        // Entries copied before Workplane kept the publisher's record of the version: fill it in from the same read.
        if ((d.privateVersions || []).some((v) => !v.publisher)) {
          const at = versionsAt(source, d.version, scopeOf(d));
          const factsOf = (v) => at.find((x) => String(x.flavor?.name || '') === v.flavor);
          await patchEntry(d.id, (e) => ({ ...e, privateVersions: (e.privateVersions || []).map((v) => (v.publisher || !factsOf(v) ? v : { ...v, publisher: publisherFacts(factsOf(v)) })) }));
        }
        const newer = latest && compareVersions(latest, d.version) > 0 && latest !== d.updateDismissed;
        await patchEntry(d.id, (e) => {
          if (newer) return e.updateAvailable?.version === latest ? null : { ...e, updateAvailable: { version: latest, checkedAt: iso() } };
          if (!e.updateAvailable) return null;
          const { updateAvailable: _u, ...rest } = e;
          return rest;
        });
      } catch (err) {
        logError(`Update check failed for ${d.name}`, err);
      }
    }
    return { checked };
  }

  /** What pulling in the newer version would change: changelog and inputs diff, and which team settings no longer apply. */
  async function reviewUpdate(id) {
    const entry = (await entries()).find((d) => sameId(d, id));
    if (!entry) return null;
    const target = entry.updateAvailable?.version || '';
    if (!target || config.demoMode || !cm?.isLive()) {
      return { current: entry.version || '', latest: target, notes: [], description: '', inputs: { added: [], removed: [], changed: [] }, settingsKept: [], settingsDropped: [] };
    }
    const source = await readUpstream(entry.upstream);
    const flavor = scopeOf(entry) || entry.privateVersions?.[0]?.flavor || '';
    const pick = (ver) => versionsAt(source, ver, flavor)[0] || (scopeOf(entry) ? null : versionsAt(source, ver)[0]);
    const from = pick(entry.version);
    const to = pick(target);
    const diff = inputsDiff(from?.configuration, to?.configuration);
    const removed = new Set(diff.removed.map((r) => r.key));
    const teamKeys = [...new Set([...Object.keys(entry.team?.defaults || {}), ...(entry.team?.hidden || []), ...(entry.team?.locked || [])])];
    return {
      current: entry.version,
      latest: target,
      ...changelogOf(to),
      inputs: diff,
      settingsKept: teamKeys.filter((k) => !removed.has(k)),
      settingsDropped: teamKeys.filter((k) => removed.has(k))
    };
  }

  /** Start pulling in a version (keeps the team settings; the current version stays deployable until it's done). */
  async function startUpdate(id, version) {
    const next = await patchEntry(id, (d) => ({ ...d, updating: { version } }));
    kick();
    return next;
  }

  /** Stay on the current version: hide "Update available" until a newer one than this appears. */
  function keepVersion(id) {
    return patchEntry(id, (d) => {
      if (!d.updateAvailable) return null;
      const { updateAvailable, ...rest } = d;
      return { ...rest, updateDismissed: updateAvailable.version };
    });
  }

  /** Retry a failed import or update, or finish one that only has the old empty shell. */
  async function retry(id) {
    const next = await patchEntry(id, (d) => {
      if (d.updating?.error) return { ...d, updating: { version: d.updating.version } };
      const { importError: _e, ...rest } = d;
      return { ...rest, importState: 'importing', importStartedAt: iso() };
    });
    kick();
    return next;
  }

  /** New team settings were saved: sync them into IBM Cloud soon. */
  async function settingsChanged(id) {
    const next = await patchEntry(id, (d) => ({ ...d, sync: { ...(d.sync || {}), state: 'pending' } }));
    kick();
    return next;
  }

  function start() {
    stop();
    started = true;
    kick();
    const sweep = setInterval(() => {
      kick();
      checkUpdates().catch(() => {});
    }, SWEEP_MS);
    sweep.unref?.();
    timers = [sweep];
  }

  function stop() {
    started = false;
    for (const t of timers) clearInterval(t);
    timers = [];
  }

  return { kick, start, stop, retry, startUpdate, keepVersion, reviewUpdate, checkUpdates, settingsChanged, syncSettings, idle: () => running || Promise.resolve() };
}
