// Instances that save and clear up at the same time, on one Object Storage: whatever the order, what's live is the
// current version in History, and "saved" is only said when it is.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';

import { createStorage } from '../src/storage.js';

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const etagOf = (b) => `"${crypto.createHash('md5').update(b).digest('hex')}"`;
const NOTE = '_meta/saving.json';
const MANIFEST = '_meta/manifest.json';
const OLD = { 'about.html': 'about 1', 'team/index.html': 'team 1' };
const NEW = { 'about.html': 'about 2 styles.css', 'team/index.html': 'team 2 styles.css', 'styles.css': 'css' };
const THIRD = { 'about.html': 'about 3', 'team/index.html': 'team 3', 'styles.css': 'css 3' };
const list = (files) => Object.entries(files).map(([path, content]) => ({ path, content }));

/** One bucket. `before(op, key)` runs ahead of each request of an instance. */
function bucket() {
  const objects = new Map();
  const instance = (before = async () => {}) => {
    const step = async (op, key, act) => { await before(op, key); return act(); };
    const backend = {
      getObject: async (k) => (await backend.getObjectWithEtag(k))?.body ?? null,
      getObjectWithEtag: (k) => step('get', k, () => (objects.has(k) ? { body: objects.get(k), etag: etagOf(objects.get(k)) } : null)),
      putObject: (k, body, _type, { ifMatch, ifNoneMatch } = {}) => step('put', k, () => {
        const now = objects.get(k);
        if ((ifMatch && (!now || etagOf(now) !== ifMatch)) || (ifNoneMatch && now)) throw Object.assign(new Error('conflict'), { statusCode: 409 });
        // Every note looks old, so that the others take the save for one that broke off.
        objects.set(k, k === NOTE ? Buffer.from(JSON.stringify({ ...JSON.parse(body), at: '2026-01-01T00:00:00Z' })) : Buffer.from(body));
        return { etag: etagOf(objects.get(k)) };
      }),
      deleteObject: (k) => step('delete', k, () => { objects.delete(k); }),
      listKeys: (prefix) => step('list', prefix, () => [...objects.keys()].filter((k) => k.startsWith(prefix)).sort())
    };
    return createStorage({ storageMode: 'local', localDataDir: '', initialHtml: '' }, { backend });
  };
  return { objects, instance, live: (p) => objects.get(`live/${p}`)?.toString() ?? null };
}
async function site() {
  const b = bucket();
  await b.instance().updateFiles(list(OLD), 'Start');
  return b;
}
const saved = (p) => p.then((m) => m, (err) => { assert.equal(err.statusCode, 409, err.stack); return null; });

/** What has to be true once everybody is done. `saves`: what each save said (its manifest, or null for "not saved"). */
async function settled(b, name, saves = []) {
  const manifest = JSON.parse(b.objects.get(MANIFEST));
  for (const f of manifest.files) {
    assert.equal(b.live(f.path), b.objects.get(`versions/${manifest.versionId}/files/${f.path}`).toString(), `${name}: ${f.path} is the one in History`);
  }
  const now = Object.fromEntries(['about.html', 'team/index.html', 'styles.css'].map((p) => [p, manifest.files.some((f) => f.path === p) ? b.live(p) : undefined]));
  const whole = [OLD, NEW, THIRD].some((v) => v['about.html'] === now['about.html'] && v['team/index.html'] === now['team/index.html'] && now['styles.css'] === v['styles.css']);
  assert.ok(whole, `${name}: no mix of versions ${JSON.stringify(now)}`);
  const history = JSON.parse(b.objects.get('_meta/versions.json')).map((v) => v.versionId);
  for (const m of saves.filter(Boolean)) assert.ok(m.versionId === manifest.versionId || history.includes(m.versionId), `${name}: said to be saved`);
  return manifest;
}

/** Runs `slow` up to its nth request, or the first one that `at` picks, and stops there: `go()` lets it finish. */
function paused(b, act, at) {
  let n = 0;
  let here;
  let go;
  let stopped = false;
  const reached = new Promise((r) => { here = r; });
  const gate = new Promise((r) => { go = r; });
  const storage = b.instance(async (op, key) => {
    n += 1;
    if (stopped || !at(op, key, n)) return;
    stopped = true;
    here(true);
    await gate;
  });
  const done = saved(act(storage));
  return { reached: Promise.race([reached, done.then(() => false)]), finish: () => { go(); return done; } };
}
const change = (files) => (s) => s.updateFiles(list(files), 'Change');
const isCommit = (op, key) => op === 'put' && key === MANIFEST;

test('a slow save that commits before, while or after another instance clears up', async () => {
  // Counted from the recovery's write of the manifest, which is what stops the slow save.
  for (const [when, commits] of [
    ['before the recovery reads the manifest', (op, key, seen) => op === 'get' && key === MANIFEST && seen.notes > 0],
    ['between its reading and its writing', (op, key) => isCommit(op, key)],
    ['right after its writing', (op, key, seen) => seen.written],
    ['after it all', () => false]
  ]) {
    const b = await site();
    const slow = paused(b, change(NEW), isCommit);
    assert.ok(await slow.reached);
    assert.equal(b.live('about.html'), NEW['about.html'], 'its files are there, its version is not');
    let result;
    const seen = { notes: 0, written: false };
    let hit = false;
    const recovery = b.instance(async (op, key) => {
      if (result === undefined && commits(op, key, seen)) { hit = true; result = null; result = await slow.finish(); }
      if (op === 'get' && key === NOTE) seen.notes += 1;
      if (isCommit(op, key)) seen.written = true;
    });
    await recovery.getManifest();
    assert.equal(hit, when !== 'after it all', when);
    if (!hit) result = await slow.finish();
    const inTime = /^(?:before|between)/.test(when);
    assert.equal(Boolean(result), inTime, `${when}: ${inTime ? 'saved' : 'refused'}`);
    await settled(b, when, [result]);
    for (const [p, text] of Object.entries({ 'styles.css': null, ...(inTime ? NEW : OLD) })) assert.equal(b.live(p), text, `${when}: ${p}`);
    assert.equal(b.objects.has(NOTE), false, when);
  }
});

test('a slow save that was stopped leaves alone what a newer save wrote, also the very same files', async () => {
  for (const [why, files] of Object.entries({ 'the same change again': NEW, 'another change': THIRD })) {
    // The newer save runs before each of the requests of the slow one, from its first live file to its end.
    for (let n = 1; ; n += 1) {
      const b = await site();
      let started = false;
      let k = 0;
      const slow = paused(b, change(NEW), (op, key) => {
        started ||= op === 'put' && key.startsWith('live/');
        return started && (k += 1) === n;
      });
      const there = await slow.reached;
      const newer = await saved(change(files)(b.instance()));
      const result = await slow.finish();
      const name = `${why}, ahead of request ${n}`;
      await settled(b, name, [newer, result]);
      if (!there) break;
      assert.ok(n < 100);
      if (newer) for (const [p, text] of Object.entries(files)) assert.equal(b.live(p), text, `${name}: ${p}`);
    }
  }
});

test('two instances that clear up at once, with the slow save finishing anywhere in between', async () => {
  for (let n = 1; ; n += 1) {
    for (const finish of ['never', 'before the second', 'after the second']) {
      const b = await site();
      const slow = paused(b, change(NEW), isCommit);
      await slow.reached;
      let k = 0;
      let result;
      let met = false;
      const first = b.instance(async () => {
        if ((k += 1) !== n) return;
        met = true;
        if (finish === 'before the second') result = await slow.finish();
        await b.instance().getManifest();
        if (finish === 'after the second') result = await slow.finish();
      });
      await first.getManifest();
      const name = `request ${n}, the slow save finishes ${finish}`;
      await settled(b, name, [result]);
      assert.equal(b.objects.has(NOTE), false, name);
      if (!met) return;
      assert.ok(n < 100);
    }
  }
});

test('three instances in any order: the live site is always a version in History', async () => {
  let refusals = 0;
  const seeds = Number(process.env.SEEDS || 400);
  const first = Number(process.env.SEED || 1);
  for (let seed = first; seed < first + seeds; seed += 1) {
    let x = seed * 2654435761 % 4294967296;
    const random = (n) => { x = (x * 1664525 + 1013904223) % 4294967296; return Math.floor((x / 4294967296) * n); };
    const b = await site();
    const waiting = new Map(); // who → lets its next request go
    const trace = [];
    const turn = (who, what) => new Promise((go) => { waiting.set(who, () => { trace.push(`${who} ${what}`); go(); }); });
    const clearUp = (s) => s.getManifest();
    // A saves. The others start at some point while it does.
    const jobs = [
      ['A', change(NEW), 0],
      ['B', [change(NEW), change(THIRD), clearUp][random(3)], 8 + random(24)],
      ['C', clearUp, 8 + random(24)]
    ];
    let open = jobs.length;
    const results = jobs.map(([who, act]) => saved(turn(who, 'starts').then(() => act(b.instance((op, key) => turn(who, `${op} ${key}`))))).finally(() => { open -= 1; }));
    while (open) {
      await new Promise((r) => { setImmediate(r); });
      const idle = !waiting.has('A');
      const ready = [...waiting.keys()].sort().filter((w) => idle || trace.length >= jobs.find(([who]) => who === w)[2]);
      if (!ready.length) continue;
      const who = ready[random(ready.length)];
      const go = waiting.get(who);
      waiting.delete(who);
      go();
    }
    const [a, c] = await Promise.all(results);
    if (c?.summary !== 'Change') refusals += a ? 0 : 1; // stopped by a recovery, not by another save
    await b.instance().getManifest(); // the next start clears up what's left
    try {
      await settled(b, `seed ${seed}`, [a, c?.summary === 'Change' ? c : null]);
    } catch (err) {
      err.message += `\n${trace.join('\n')}`;
      throw err;
    }
  }
  assert.ok(seeds < 100 || (refusals > 10 && refusals < seeds / 2), `${refusals} of ${seeds} refused`);
});
