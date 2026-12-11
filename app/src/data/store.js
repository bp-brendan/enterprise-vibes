import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { httpError, logError } from '../errors.js';
import { createMutex } from '../mutex.js';
import { COLLECTION_RE } from './rules.js';

/**
 * Vibes Data storage backends. Both speak the same small interface, in terms of stored records
 *   { id, rev, owner, created, updated, data }
 * so the rules engine and HTTP layer never see backend details.
 *
 * Cloudant (production): one database per deployment, IAM bearer tokens from the app's trusted profile
 * (no Cloudant legacy credentials). Documents are { _id: "<collection>:<id>", c, o, ct, ut, d }: user fields live
 * under "d" so they can never collide with CouchDB's reserved "_" fields or the server-set ones. Only actions in
 * Cloudant's IAM "Writer" role are used (document CRUD, _all_docs, _find, _bulk_docs); the two json indexes
 * [c, ct] and [c, ut] that sorted queries need are created by Terraform with the deployer's access, because
 * creating indexes needs "Manager".
 *
 * Throughput on Cloudant Lite is 20 reads/s, 10 writes/s and 5 global queries/s, so plain listings (newest or
 * oldest first, no filter) use _all_docs over the time-ordered ids (a read), and only filtered or
 * "_updated"-sorted listings use _find (a global query).
 */

export const ID_RE = /^[a-z0-9]{8,40}$/;
const BOOKMARK_RE = /^[A-Za-z0-9_\-+/=.]{1,4000}$/;
const EXPORT_PAGE = 200;

export function newDocId(nowMs = Date.now()) {
  return `${Math.floor(nowMs).toString(36).padStart(9, '0')}${crypto.randomBytes(5).toString('hex')}`;
}

function b64url(str) {
  return Buffer.from(String(str), 'utf8').toString('base64url');
}

function fromB64url(str) {
  return Buffer.from(String(str), 'base64url').toString('utf8');
}

function sortKey(sort) {
  return sort === 'updated' ? 'updated' : 'created';
}

function matches(rec, { owner, where }) {
  if (owner !== undefined && rec.owner !== owner) return false;
  for (const [field, value] of where || []) {
    const actual = field === '_owner' ? rec.owner : rec.data?.[field];
    if (actual !== value) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Local backend (STORAGE_MODE=local): one JSON file per collection, for development and tests.
// ---------------------------------------------------------------------------
export function createLocalDataStore(baseDir) {
  const dir = path.resolve(baseDir, '_vibes_data');
  const lock = createMutex();

  function fileFor(c) {
    if (!COLLECTION_RE.test(c)) throw httpError(400, 'Invalid collection name');
    return path.join(dir, `${c}.json`);
  }

  async function read(c) {
    try {
      const parsed = JSON.parse(await fs.readFile(fileFor(c), 'utf8'));
      return parsed && typeof parsed.docs === 'object' ? parsed : { docs: {} };
    } catch (err) {
      if (err.code === 'ENOENT') return { docs: {} };
      throw err;
    }
  }

  async function write(c, value) {
    await fs.mkdir(dir, { recursive: true });
    const target = fileFor(c);
    const tmp = `${target}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(value));
    await fs.rename(tmp, target);
  }

  function nextRev(rev) {
    const n = Number.parseInt(String(rev || '0').split('-')[0], 10) || 0;
    return `${n + 1}-${crypto.randomBytes(8).toString('hex')}`;
  }

  function toRecord(id, d) {
    return { id, rev: d.rev, owner: d.owner, created: d.created, updated: d.updated, data: d.data };
  }

  return {
    kind: 'local',
    async get(c, id) {
      const file = await read(c);
      const d = file.docs[id];
      return d ? toRecord(id, d) : null;
    },
    async create(c, id, rec) {
      return lock.run(async () => {
        const file = await read(c);
        if (file.docs[id]) throw httpError(409, 'Document id already exists');
        const rev = nextRev();
        file.docs[id] = { rev, owner: rec.owner, created: rec.created, updated: rec.updated, data: rec.data };
        await write(c, file);
        return rev;
      });
    },
    async replace(c, id, rev, rec) {
      return lock.run(async () => {
        const file = await read(c);
        const cur = file.docs[id];
        if (!cur) throw httpError(404, 'Not found');
        if (cur.rev !== rev) throw httpError(409, 'This item was changed by someone else. Reload and try again.');
        const next = nextRev(rev);
        file.docs[id] = { rev: next, owner: rec.owner, created: rec.created, updated: rec.updated, data: rec.data };
        await write(c, file);
        return next;
      });
    },
    async remove(c, id, rev) {
      return lock.run(async () => {
        const file = await read(c);
        const cur = file.docs[id];
        if (!cur) return;
        if (cur.rev !== rev) throw httpError(409, 'This item was changed by someone else. Reload and try again.');
        delete file.docs[id];
        await write(c, file);
      });
    },
    async list(c, { owner, where = [], sort = 'created', order = 'desc', limit = 20, bookmark = null } = {}) {
      const file = await read(c);
      const key = sortKey(sort);
      let offset = 0;
      if (bookmark) {
        let parsed;
        try {
          parsed = JSON.parse(fromB64url(bookmark));
        } catch {
          parsed = null;
        }
        if (!parsed || parsed.c !== c || !Number.isInteger(parsed.o) || parsed.o < 0) throw httpError(400, 'Invalid bookmark');
        offset = parsed.o;
      }
      const all = Object.entries(file.docs)
        .map(([id, d]) => toRecord(id, d))
        .filter((r) => matches(r, { owner, where }))
        .sort((a, b) => {
          const cmp = String(a[key]).localeCompare(String(b[key])) || a.id.localeCompare(b.id);
          return order === 'asc' ? cmp : -cmp;
        });
      const items = all.slice(offset, offset + limit);
      const more = offset + limit < all.length;
      return { items, bookmark: more ? b64url(JSON.stringify({ c, o: offset + limit })) : null };
    },
    async exportCollection(c, maxDocs) {
      const file = await read(c);
      const items = Object.entries(file.docs).map(([id, d]) => toRecord(id, d));
      items.sort((a, b) => a.id.localeCompare(b.id));
      return { items: items.slice(0, maxDocs), truncated: items.length > maxDocs };
    },
    async bulkPut(c, records) {
      return lock.run(async () => {
        const file = await read(c);
        for (const r of records) {
          const cur = file.docs[r.id];
          file.docs[r.id] = { rev: nextRev(cur?.rev), owner: r.owner, created: r.created, updated: r.updated, data: r.data };
        }
        await write(c, file);
        return { written: records.length, failed: 0 };
      });
    },
    async purge(c) {
      return lock.run(async () => {
        try {
          await fs.unlink(fileFor(c));
        } catch (err) {
          if (err.code !== 'ENOENT') throw err;
        }
      });
    }
  };
}

// ---------------------------------------------------------------------------
// Cloudant backend (IAM only)
// ---------------------------------------------------------------------------
export function createCloudantDataStore(config, { iamClient, fetchImpl = globalThis.fetch } = {}) {
  const base = String(config.cloudantUrl || '').replace(/\/+$/, '');
  const db = String(config.cloudantDb || '');
  const dbPath = `${base}/${encodeURIComponent(db)}`;

  async function request(method, pathPart, { body, query } = {}) {
    const token = await iamClient.getAccessToken();
    const qs = query ? `?${new URLSearchParams(query).toString()}` : '';
    let res;
    try {
      res = await fetchImpl(`${dbPath}${pathPart}${qs}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {})
      });
    } catch (err) {
      logError(`Cloudant ${method} request failed`, err);
      throw httpError(503, 'Vibes Data is not reachable right now. Please try again in a moment.', { expose: true });
    }
    let json = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    return { status: res.status, ok: res.ok, json };
  }

  function fail(op, r) {
    // Never forward Cloudant response bodies to clients; log a short reason server-side.
    logError(`Cloudant ${op} failed (${r.status})`, new Error(String(r.json?.reason || r.json?.error || '').slice(0, 200)));
    if (r.status === 429) {
      return httpError(429, 'The data store is busy right now (the free Cloudant Lite plan allows about 10 writes and 20 reads a second). Try again in a moment.');
    }
    if (r.status === 413) return httpError(413, 'That item is too large.');
    if (r.status === 400 && /index/i.test(String(r.json?.reason || r.json?.error || ''))) {
      return httpError(503, 'Vibes Data indexes are missing. Redeploy the configuration in IBM Cloud Projects to recreate them.', { expose: true });
    }
    if (r.status === 401 || r.status === 403) {
      return httpError(503, 'Vibes Data refused this app (check the Cloudant access policy in IBM Cloud Projects).', { expose: true });
    }
    return httpError(503, 'Vibes Data is temporarily unavailable. Please try again in a moment.', { expose: true });
  }

  const docPath = (c, id) => `/${encodeURIComponent(`${c}:${id}`)}`;

  function toRecord(doc) {
    const sep = String(doc._id).indexOf(':');
    return { id: String(doc._id).slice(sep + 1), rev: doc._rev, owner: doc.o, created: doc.ct, updated: doc.ut, data: doc.d && typeof doc.d === 'object' ? doc.d : {} };
  }

  function toDoc(c, id, rec, rev) {
    return { _id: `${c}:${id}`, ...(rev ? { _rev: rev } : {}), c, o: rec.owner, ct: rec.created, ut: rec.updated, d: rec.data };
  }

  async function allDocsRange(c, { descending, startkey, limit, skip = 0, includeDocs = true }) {
    const query = {
      include_docs: includeDocs ? 'true' : 'false',
      limit: String(limit),
      startkey: JSON.stringify(startkey),
      endkey: JSON.stringify(descending ? `${c}:` : `${c}:￰`),
      ...(descending ? { descending: 'true' } : {}),
      ...(skip ? { skip: String(skip) } : {})
    };
    const r = await request('GET', '/_all_docs', { query });
    if (!r.ok) throw fail('_all_docs', r);
    return Array.isArray(r.json?.rows) ? r.json.rows : [];
  }

  return {
    kind: 'cloudant',
    async get(c, id) {
      const r = await request('GET', docPath(c, id));
      if (r.status === 404) return null;
      if (!r.ok) throw fail('GET', r);
      if (!r.json || r.json.c !== c) return null;
      return toRecord(r.json);
    },
    async create(c, id, rec) {
      const r = await request('PUT', docPath(c, id), { body: toDoc(c, id, rec) });
      if (r.status === 409) throw httpError(409, 'Document id already exists');
      if (!r.ok) throw fail('PUT', r);
      return r.json?.rev;
    },
    async replace(c, id, rev, rec) {
      const r = await request('PUT', docPath(c, id), { body: toDoc(c, id, rec, rev) });
      if (r.status === 409) throw httpError(409, 'This item was changed by someone else. Reload and try again.');
      if (!r.ok) throw fail('PUT', r);
      return r.json?.rev;
    },
    async remove(c, id, rev) {
      const r = await request('DELETE', docPath(c, id), { query: { rev } });
      if (r.status === 404) return;
      if (r.status === 409) throw httpError(409, 'This item was changed by someone else. Reload and try again.');
      if (!r.ok) throw fail('DELETE', r);
    },
    async list(c, { owner, where = [], sort = 'created', order = 'desc', limit = 20, bookmark = null } = {}) {
      const descending = order !== 'asc';
      const plain = owner === undefined && where.length === 0 && sortKey(sort) === 'created';
      if (bookmark && !BOOKMARK_RE.test(bookmark)) throw httpError(400, 'Invalid bookmark');

      if (plain) {
        // _all_docs over time-ordered ids: one read, no global query.
        let startkey = descending ? `${c}:￰` : `${c}:`;
        let skip = 0;
        if (bookmark) {
          if (!bookmark.startsWith('a.')) throw httpError(400, 'Invalid bookmark');
          let key;
          try {
            key = fromB64url(bookmark.slice(2));
          } catch {
            key = '';
          }
          // The bookmark is client-supplied: it must stay inside this collection's key range.
          if (!key.startsWith(`${c}:`) || !ID_RE.test(key.slice(c.length + 1))) throw httpError(400, 'Invalid bookmark');
          startkey = key;
          skip = 1;
        }
        const rows = await allDocsRange(c, { descending, startkey, limit, skip });
        const items = rows.filter((row) => row.doc && row.doc.c === c).map((row) => toRecord(row.doc));
        const last = rows.at(-1);
        return { items, bookmark: rows.length === limit && last ? `a.${b64url(last.id)}` : null };
      }

      // _find with a selector built only from validated equality filters (never from client JSON).
      const field = sortKey(sort) === 'updated' ? 'ut' : 'ct';
      const selector = { c: { $eq: c }, [field]: { $gt: null } };
      if (owner !== undefined) selector.o = { $eq: owner };
      for (const [name, value] of where) {
        if (name === '_owner') selector.o = { $eq: value };
        else selector[`d.${name}`] = { $eq: value };
      }
      const dir = descending ? 'desc' : 'asc';
      const body = { selector, sort: [{ c: dir }, { [field]: dir }], limit };
      if (bookmark) {
        if (!bookmark.startsWith('f.')) throw httpError(400, 'Invalid bookmark');
        body.bookmark = bookmark.slice(2);
      }
      const r = await request('POST', '/_find', { body });
      if (!r.ok) throw fail('_find', r);
      const docs = Array.isArray(r.json?.docs) ? r.json.docs.filter((d) => d && d.c === c) : [];
      return { items: docs.map(toRecord), bookmark: docs.length === limit && r.json?.bookmark ? `f.${r.json.bookmark}` : null };
    },
    async exportCollection(c, maxDocs) {
      const items = [];
      let startkey = `${c}:`;
      let skip = 0;
      for (;;) {
        const rows = await allDocsRange(c, { descending: false, startkey, limit: EXPORT_PAGE, skip });
        for (const row of rows) if (row.doc && row.doc.c === c) items.push(toRecord(row.doc));
        if (items.length > maxDocs) return { items: items.slice(0, maxDocs), truncated: true };
        if (rows.length < EXPORT_PAGE) return { items, truncated: false };
        startkey = rows.at(-1).id;
        skip = 1;
      }
    },
    async bulkPut(c, records) {
      let written = 0;
      let failed = 0;
      for (let i = 0; i < records.length; i += 100) {
        const batch = records.slice(i, i + 100);
        const keys = batch.map((r) => `${c}:${r.id}`);
        const existing = await request('POST', '/_all_docs', { body: { keys } });
        if (!existing.ok) throw fail('_all_docs', existing);
        const revs = new Map();
        for (const row of existing.json?.rows || []) if (row?.value?.rev && !row.value.deleted) revs.set(row.id, row.value.rev);
        const docs = batch.map((r) => toDoc(c, r.id, r, revs.get(`${c}:${r.id}`)));
        const res = await request('POST', '/_bulk_docs', { body: { docs } });
        if (!res.ok) throw fail('_bulk_docs', res);
        for (const row of Array.isArray(res.json) ? res.json : []) {
          if (row?.error) failed += 1;
          else written += 1;
        }
      }
      return { written, failed };
    },
    async purge(c) {
      for (;;) {
        const rows = await allDocsRange(c, { descending: false, startkey: `${c}:`, limit: 100, includeDocs: false });
        if (rows.length === 0) return;
        const docs = rows.map((row) => ({ _id: row.id, _rev: row.value?.rev, _deleted: true }));
        const res = await request('POST', '/_bulk_docs', { body: { docs } });
        if (!res.ok) throw fail('_bulk_docs', res);
        if (rows.length < 100) return;
      }
    }
  };
}

export function createDataStore(config, { iamClient, fetchImpl } = {}) {
  if (config.cloudantUrl && config.cloudantDb) return createCloudantDataStore(config, { iamClient, fetchImpl });
  if (config.storageMode === 'local' || !config.cosBucket) return createLocalDataStore(config.localDataDir);
  return null;
}
