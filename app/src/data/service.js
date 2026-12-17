import { httpError, logError } from '../errors.js';
import { createMutex } from '../mutex.js';
import { ACCESS_MODES, MAX_COLLECTIONS, assertCollectionName, decide, isValidCollectionName, listScope, normalizeRule } from './rules.js';
import { ID_RE, newDocId } from './store.js';

/**
 * Vibes Data service: everything between the HTTP routes (site /_data, studio /api/data, MCP) and the store.
 * Every operation takes a principal and goes through rules.decide(); nothing here trusts the caller's role.
 */

export const MAX_DOC_BYTES = 64 * 1024;
export const MAX_FIELDS = 100;
export const MAX_DEPTH = 20;
export const MAX_FILTERS = 10;
export const MAX_LIMIT = 100;
export const DEFAULT_LIMIT = 20;
export const RULES_CACHE_MS = 5_000;
export const MAX_EXPORT_DOCS_PER_COLLECTION = 10_000;
export const RATE_LIMITS = {
  // per principal, per app instance, per minute
  read: { user: 120, anon: 60, owner: 600 },
  write: { user: 30, anon: 10, owner: 300 }
};
const FIELD_RE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const SERVER_FIELDS = new Set(['_id', '_owner', '_created', '_updated', '_rev']);
const SORT_FIELDS = { _created: 'created', _updated: 'updated' };
const MAX_FILTER_STRING = 500;
const WINDOW_MS = 60_000;
export const ANONYMOUS_OWNER = 'anonymous';

function depthOf(value, depth = 0) {
  if (depth > MAX_DEPTH) return depth;
  if (Array.isArray(value)) return Math.max(depth, ...value.map((v) => depthOf(v, depth + 1)));
  if (value && typeof value === 'object') return Math.max(depth, ...Object.values(value).map((v) => depthOf(v, depth + 1)));
  return depth;
}

/** Validates the user part of a document. Server fields (_id, _owner, ...) are ignored, never trusted. */
export function sanitizeDocBody(body, { partial = false } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw httpError(400, 'The request body must be a JSON object of fields.');
  const data = {};
  for (const [key, value] of Object.entries(body)) {
    if (SERVER_FIELDS.has(key)) continue;
    if (!FIELD_RE.test(key)) {
      throw httpError(400, `Field "${String(key).slice(0, 40)}" is not allowed: use letters, digits, "_" and "-", starting with a letter (fields starting with "_" are set by the server).`);
    }
    if (value === undefined) continue;
    if (value === null && !partial) continue;
    data[key] = value;
  }
  if (Object.keys(data).length > MAX_FIELDS) throw httpError(400, `An item can have at most ${MAX_FIELDS} fields.`);
  if (depthOf(data) > MAX_DEPTH) throw httpError(400, `Values can be nested at most ${MAX_DEPTH} levels deep.`);
  return data;
}

function byteSize(data) {
  return Buffer.byteLength(JSON.stringify(data), 'utf8');
}

/**
 * Whitelisted query subset: equality on top-level fields (or _owner), one sort field (_created or _updated),
 * asc/desc, limit <= 100, opaque bookmark. Anything else (operators, nested paths, arrays, objects) is a 400.
 */
export function parseQuery(input = {}) {
  const q = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const where = [];
  if (q.where !== undefined && q.where !== null) {
    if (typeof q.where !== 'object' || Array.isArray(q.where)) throw httpError(400, 'where must be an object of field: value pairs.');
    const entries = Object.entries(q.where);
    if (entries.length > MAX_FILTERS) throw httpError(400, `At most ${MAX_FILTERS} filters.`);
    for (const [field, value] of entries) {
      if (field !== '_owner' && !FIELD_RE.test(field)) {
        throw httpError(400, `Cannot filter on "${String(field).slice(0, 40)}": only top-level fields (letters, digits, "_", "-") and _owner.`);
      }
      const ok = value === null || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)) ||
        (typeof value === 'string' && value.length <= MAX_FILTER_STRING);
      if (!ok) throw httpError(400, 'Only equality filters are supported: each value must be a string, number, boolean or null (no operators, objects or arrays).');
      where.push([field, value]);
    }
  }
  const sortName = q.sort === undefined || q.sort === null || q.sort === '' ? '_created' : String(q.sort);
  if (!SORT_FIELDS[sortName]) throw httpError(400, 'sort must be "_created" or "_updated".');
  const order = q.order === undefined || q.order === null || q.order === '' ? 'desc' : String(q.order);
  if (order !== 'asc' && order !== 'desc') throw httpError(400, 'order must be "asc" or "desc".');
  let limit = DEFAULT_LIMIT;
  if (q.limit !== undefined && q.limit !== null && q.limit !== '') {
    limit = Number(q.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) throw httpError(400, `limit must be a whole number from 1 to ${MAX_LIMIT}.`);
  }
  let bookmark = null;
  if (q.bookmark !== undefined && q.bookmark !== null && q.bookmark !== '') {
    bookmark = String(q.bookmark);
    if (bookmark.length > 4000 || !/^[A-Za-z0-9_\-+/=.]+$/.test(bookmark)) throw httpError(400, 'Invalid bookmark');
  }
  return { where, sort: SORT_FIELDS[sortName], order, limit, bookmark };
}

const MAX_BUCKETS = 5000;

function principalKey(p) {
  if (p.kind === 'owner') return 'owner';
  if (p.kind === 'user') return `user:${p.email}`;
  return `anon:${p.key || 'unknown'}`;
}

export function createRateLimiter({ now = () => Date.now(), limits = RATE_LIMITS } = {}) {
  const buckets = new Map(); // key -> { start, count }
  function check(principal, kind) {
    const limit = limits[kind]?.[principal.kind];
    if (!limit) return;
    const key = `${kind}|${principalKey(principal)}`;
    const t = now();
    let b = buckets.get(key);
    if (!b || t - b.start >= WINDOW_MS) {
      b = { start: t, count: 0 };
      buckets.delete(key); // to the end: the map is in order of age
      buckets.set(key, b);
      // Full: the oldest goes, which can only let someone do more, never refuse them.
      if (buckets.size > MAX_BUCKETS) buckets.delete(buckets.keys().next().value);
    }
    b.count += 1;
    if (b.count > limit) {
      const err = httpError(429, 'Too many requests. Wait a moment and try again.');
      err.retryAfterSec = Math.max(1, Math.ceil((b.start + WINDOW_MS - t) / 1000));
      throw err;
    }
  }
  return { check };
}

export function createDataService(config, { storage, store, now = () => Date.now(), rateLimiter } = {}) {
  const enabled = Boolean(config.dataEnabled && store);
  const limiter = rateLimiter || createRateLimiter({ now });
  const ruleLock = createMutex();
  let rulesCache = null; // { at, rules }
  // Rule changes reach the site app within RULES_CACHE_MS (config.dataRulesCacheMs exists for tests).
  const rulesCacheMs = Number.isFinite(config.dataRulesCacheMs) ? config.dataRulesCacheMs : RULES_CACHE_MS;

  function assertEnabled() {
    if (!enabled) throw httpError(404, 'Vibes Data is not enabled for this deployment.');
  }

  async function getRules({ fresh = false } = {}) {
    if (!fresh && rulesCache && now() - rulesCache.at < rulesCacheMs) return rulesCache.rules;
    const raw = await storage.getDataRules();
    const rules = {};
    for (const [name, rule] of Object.entries(raw || {})) {
      if (!isValidCollectionName(name) || !rule || !ACCESS_MODES.includes(rule.access)) continue;
      rules[name] = { access: rule.access, editOthers: rule.access === 'users-write' && rule.editOthers === true, updatedAt: rule.updatedAt || null };
    }
    rulesCache = { at: now(), rules };
    return rules;
  }

  async function ruleFor(collection) {
    if (!isValidCollectionName(collection)) throw httpError(404, 'Unknown collection');
    const rules = await getRules();
    const rule = rules[collection];
    if (!rule) throw httpError(404, `Unknown collection "${collection}". The owner creates collections in the studio's Data panel.`);
    return rule;
  }

  function present(rec, principal) {
    const out = { ...rec.data, _id: rec.id, _created: rec.created, _updated: rec.updated };
    // Signed-in people see who created an item; anonymous visitors never see email addresses.
    if (principal.kind !== 'anon') out._owner = rec.owner;
    return out;
  }

  function ownerTag(principal) {
    if (principal.kind === 'owner') return principal.email || 'owner';
    if (principal.kind === 'user') return principal.email;
    return ANONYMOUS_OWNER;
  }

  // ---------------- document API (site /_data, MCP data_query) ----------------

  async function list(principal, collection, rawQuery) {
    assertEnabled();
    limiter.check(principal, 'read');
    const rule = await ruleFor(collection);
    const scope = listScope(principal, rule);
    if (!scope || !decide(principal, 'list', rule)) throw httpError(403, 'You are not allowed to read this collection.');
    const q = parseQuery(rawQuery);
    const owner = scope === 'own' ? principal.email : undefined;
    const { items, bookmark } = await store.list(collection, { ...q, owner });
    return { collection, items: items.map((r) => present(r, principal)), bookmark, limit: q.limit };
  }

  async function loadDoc(collection, id) {
    if (!ID_RE.test(String(id || ''))) throw httpError(404, 'Not found');
    return store.get(collection, id);
  }

  async function get(principal, collection, id) {
    assertEnabled();
    limiter.check(principal, 'read');
    const rule = await ruleFor(collection);
    const rec = await loadDoc(collection, id);
    // 404 (not 403) when the item exists but is not theirs, so ids of other people's items leak nothing.
    if (!rec || !decide(principal, 'read', rule, rec)) throw httpError(404, 'Not found');
    return present(rec, principal);
  }

  async function create(principal, collection, body) {
    assertEnabled();
    limiter.check(principal, 'write');
    const rule = await ruleFor(collection);
    if (!decide(principal, 'create', rule)) throw httpError(403, 'You are not allowed to add items to this collection.');
    const data = sanitizeDocBody(body);
    if (byteSize(data) > MAX_DOC_BYTES) throw httpError(413, `An item can be at most ${MAX_DOC_BYTES / 1024} KB.`);
    const ts = new Date(now()).toISOString();
    const rec = { owner: ownerTag(principal), created: ts, updated: ts, data };
    let id = newDocId(now());
    try {
      await store.create(collection, id, rec);
    } catch (err) {
      if (err.statusCode !== 409) throw err;
      id = newDocId(now());
      await store.create(collection, id, rec);
    }
    return present({ id, ...rec }, principal);
  }

  async function update(principal, collection, id, body) {
    assertEnabled();
    limiter.check(principal, 'write');
    const rule = await ruleFor(collection);
    const rec = await loadDoc(collection, id);
    if (!rec || !decide(principal, 'read', rule, rec)) throw httpError(404, 'Not found');
    if (!decide(principal, 'update', rule, rec)) throw httpError(403, 'You can only change items you created.');
    const patch = sanitizeDocBody(body, { partial: true });
    const data = { ...rec.data };
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) delete data[k];
      else data[k] = v;
    }
    if (Object.keys(data).length > MAX_FIELDS) throw httpError(400, `An item can have at most ${MAX_FIELDS} fields.`);
    if (byteSize(data) > MAX_DOC_BYTES) throw httpError(413, `An item can be at most ${MAX_DOC_BYTES / 1024} KB.`);
    const next = { owner: rec.owner, created: rec.created, updated: new Date(now()).toISOString(), data };
    await store.replace(collection, id, rec.rev, next);
    return present({ id, ...next }, principal);
  }

  async function remove(principal, collection, id) {
    assertEnabled();
    limiter.check(principal, 'write');
    const rule = await ruleFor(collection);
    const rec = await loadDoc(collection, id);
    if (!rec || !decide(principal, 'read', rule, rec)) throw httpError(404, 'Not found');
    if (!decide(principal, 'delete', rule, rec)) throw httpError(403, 'You can only delete items you created.');
    await store.remove(collection, id, rec.rev);
    return { ok: true, _id: id };
  }

  // ---------------- owner-only management (studio /api/data, MCP) ----------------

  function assertOwner(principal) {
    if (principal?.kind !== 'owner') throw httpError(403, 'Only the owner can manage Vibes Data.');
  }

  async function listCollections(principal) {
    assertEnabled();
    assertOwner(principal);
    const rules = await getRules({ fresh: true });
    return Object.entries(rules)
      .map(([name, r]) => ({ name, access: r.access, editOthers: r.editOthers, updatedAt: r.updatedAt }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async function putRule(principal, collection, input) {
    assertEnabled();
    assertOwner(principal);
    assertCollectionName(collection);
    const rule = normalizeRule(input);
    // Agent tokens act for the owner, but like share links (which they cannot create), making data readable by
    // anyone stays a decision for the owner in the studio.
    if (principal.agent && rule.access === 'public-read') {
      throw httpError(403, 'Agent tokens cannot make a collection public-read. Set that rule in the studio\'s Data panel.');
    }
    await ruleLock.run(() =>
      storage.updateDataRules((rules) => {
        if (!rules[collection] && Object.keys(rules).length >= MAX_COLLECTIONS) {
          throw httpError(400, `You can have up to ${MAX_COLLECTIONS} collections. Delete one first.`);
        }
        rules[collection] = { ...rule, updatedAt: new Date(now()).toISOString() };
        return rules;
      })
    );
    rulesCache = null;
    return { collection, ...rule };
  }

  async function deleteCollection(principal, collection) {
    assertEnabled();
    assertOwner(principal);
    assertCollectionName(collection);
    const rules = await getRules({ fresh: true });
    if (!rules[collection]) throw httpError(404, 'Unknown collection');
    // Rule first: from this moment nobody can read or write it; then remove the documents.
    await ruleLock.run(() =>
      storage.updateDataRules((all) => {
        delete all[collection];
        return all;
      })
    );
    rulesCache = null;
    await store.purge(collection);
    return { ok: true, collection };
  }

  async function exportAll(principal) {
    assertEnabled();
    assertOwner(principal);
    const rules = await getRules({ fresh: true });
    const collections = {};
    const truncated = [];
    for (const name of Object.keys(rules).sort()) {
      const { items, truncated: cut } = await store.exportCollection(name, MAX_EXPORT_DOCS_PER_COLLECTION);
      if (cut) truncated.push(name);
      collections[name] = items.map((r) => ({ _id: r.id, _owner: r.owner, _created: r.created, _updated: r.updated, ...r.data }));
    }
    return {
      format: 'enterprise-vibes-data',
      version: 1,
      exportedAt: new Date(now()).toISOString(),
      rules: Object.fromEntries(Object.entries(rules).map(([n, r]) => [n, { access: r.access, editOthers: r.editOthers }])),
      collections,
      ...(truncated.length ? { truncated } : {})
    };
  }

  /**
   * Restores a data.json backup: rules are set from the backup, documents are added back or overwritten by id.
   * Documents created after the backup are kept. Validation runs on everything before anything is written.
   */
  async function importAll(principal, backup) {
    assertEnabled();
    assertOwner(principal);
    if (!backup || typeof backup !== 'object' || backup.format !== 'enterprise-vibes-data' || backup.version !== 1) {
      throw httpError(400, 'This is not an Enterprise Vibes data backup (data.json from Export ZIP or Export data).');
    }
    const rulesIn = backup.rules && typeof backup.rules === 'object' ? backup.rules : {};
    const colsIn = backup.collections && typeof backup.collections === 'object' ? backup.collections : {};
    const plan = [];
    const names = new Set([...Object.keys(rulesIn), ...Object.keys(colsIn)]);
    if (names.size > MAX_COLLECTIONS) throw httpError(400, `A backup can hold at most ${MAX_COLLECTIONS} collections.`);
    for (const name of names) {
      assertCollectionName(name);
      const rule = normalizeRule(rulesIn[name] || { access: 'private' });
      const docs = Array.isArray(colsIn[name]) ? colsIn[name] : [];
      if (docs.length > MAX_EXPORT_DOCS_PER_COLLECTION) throw httpError(400, `Collection "${name}" has too many items to restore.`);
      const records = docs.map((d) => {
        if (!d || typeof d !== 'object' || !ID_RE.test(String(d._id || ''))) throw httpError(400, `Collection "${name}" has an item with an invalid _id.`);
        const data = sanitizeDocBody(d);
        if (byteSize(data) > MAX_DOC_BYTES) throw httpError(400, `An item in "${name}" is larger than ${MAX_DOC_BYTES / 1024} KB.`);
        const created = typeof d._created === 'string' && !Number.isNaN(Date.parse(d._created)) ? d._created : new Date(now()).toISOString();
        const updated = typeof d._updated === 'string' && !Number.isNaN(Date.parse(d._updated)) ? d._updated : created;
        const owner = typeof d._owner === 'string' && d._owner.length <= 254 ? d._owner.toLowerCase() : ANONYMOUS_OWNER;
        return { id: d._id, owner, created, updated, data };
      });
      plan.push({ name, rule, records });
    }
    await ruleLock.run(() =>
      storage.updateDataRules((rules) => {
        for (const { name, rule } of plan) rules[name] = { ...rule, updatedAt: new Date(now()).toISOString() };
        if (Object.keys(rules).length > MAX_COLLECTIONS) throw httpError(400, `Restoring would exceed ${MAX_COLLECTIONS} collections.`);
        return rules;
      })
    );
    rulesCache = null;
    let written = 0;
    let failed = 0;
    for (const { name, records } of plan) {
      if (records.length === 0) continue;
      const r = await store.bulkPut(name, records);
      written += r.written;
      failed += r.failed;
    }
    if (failed) logError('Data restore: some documents failed to write', new Error(`${failed} failed`));
    return { ok: true, collections: plan.length, documents: written, failed };
  }

  return {
    enabled,
    getRules,
    list,
    get,
    create,
    update,
    remove,
    listCollections,
    putRule,
    deleteCollection,
    exportAll,
    importAll
  };
}
