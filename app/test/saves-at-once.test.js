// Instances that save at the same time on one Object Storage, stop halfway or are slow: whatever the order, what's live
// in the end is the current version in History, and "saved" is only said when it's in there.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';

import { createStorage } from '../src/storage.js';

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const etagOf = (b) => `"${crypto.createHash('md5').update(b).digest('hex')}"`;
const MANIFEST = '_meta/manifest.json';
const OLD = { 'about.html': 'about 1', 'team/index.html': 'team 1' };
const NEW = { 'about.html': 'about 2 styles.css', 'team/index.html': 'team 2 styles.css', 'styles.css': 'css' };
const THIRD = { 'about.html': 'about 3', 'team/index.html': 'team 3', 'styles.css': 'css 3' };
const list = (files) => Object.entries(files).map(([path, content]) => ({ path, content }));

/** One bucket. `before(op, key)` runs ahead of each request of an instance. */
function bucket() {
  const objects = new Map();
  const instance = (before = async () => {}, onPut = () => {}) => {
    const step = async (op, key, act) => { await before(op, key); return act(); };
    const backend = {
      getObject: async (k) => (await backend.getObjectWithEtag(k))?.body ?? null,
      getObjectWithEtag: (k) => step('get', k, () => (objects.has(k) ? { body: objects.get(k), etag: etagOf(objects.get(k)) } : null)),
      putObject: (k, body, _type, { ifMatch, ifNoneMatch } = {}) => step('put', k, () => {
        onPut(k, body, { ifMatch, ifNoneMatch });
        const now = objects.get(k);
        if ((ifMatch && (!now || etagOf(now) !== ifMatch)) || (ifNoneMatch && now)) throw Object.assign(new Error('conflict'), { statusCode: 409 });
        objects.set(k, Buffer.from(body));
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
  assert.equal([...b.objects.keys()].filter((k) => k.startsWith('live/')).length, manifest.files.length, `${name}: nothing left over`);
  const history = JSON.parse(b.objects.get('_meta/versions.json')).map((v) => v.versionId);
  for (const m of saves.filter(Boolean)) assert.ok(history.includes(m.versionId), `${name}: said to be saved`);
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

const isLiveWrite = (op, key) => op !== 'get' && key.startsWith('live/');

test('until a save is committed nothing of it is live, and one that is refused never is', async () => {
  for (const newer of [null, THIRD, NEW]) {
    const b = await site();
    const slow = paused(b, change(NEW), isCommit);
    assert.ok(await slow.reached);
    await b.instance().getManifest();
    for (const [p, text] of Object.entries(OLD)) assert.equal(b.live(p), text);
    assert.equal(b.live('styles.css'), null);
    const other = newer && await change(newer)(b.instance());
    const result = await slow.finish();
    assert.equal(Boolean(result), !newer, 'refused if someone saved in between, also the very same files');
    const manifest = await settled(b, 'in the end', [other, result]);
    assert.equal(manifest.versionId, (other || result).versionId);
  }
});

test('a save that goes live slowly, while another instance starts or saves: every one that said "saved" is in History, the last one is live', async () => {
  for (const [why, act, files] of [['another starts', (s) => s.getManifest(), NEW], ['the same change again', change(NEW), NEW], ['another change', change(THIRD), THIRD], ['back to how it was', (s) => s.updateFiles([...list(OLD), { path: 'styles.css', content: null }], 'Back'), OLD]]) {
    for (let n = 1; ; n += 1) {
      const b = await site();
      let committed = false;
      let k = 0;
      const slow = paused(b, change(NEW), (op, key) => {
        if (committed) return (k += 1) === n;
        committed = isCommit(op, key);
        return false;
      });
      const there = await slow.reached;
      const other = await saved(act(b.instance()));
      const name = `${why}, ahead of request ${n}`;
      assert.ok(other, name);
      const result = await slow.finish();
      assert.ok(result, `${name}: it was committed`);
      await settled(b, name, [result, ...(act.length && why !== 'another starts' ? [other] : [])]);
      for (const [p, text] of Object.entries(files)) assert.equal(b.live(p), text, `${name}: ${p}`);
      if (!there) break;
      assert.ok(n < 100);
    }
  }
});

test('an app that stops at any step of a save: one or two others that start finish it, or nothing has changed', async () => {
  const seen = new Set();
  for (let n = 1; ; n += 1) {
    const b = await site();
    const dead = paused(b, change(NEW), (_op, _key, k) => k === n); // and never goes on
    if (!(await dead.reached)) break;
    assert.ok(n < 200);
    for (let m = 1; ; m += 1) {
      const copy = bucket();
      for (const [k, v] of b.objects) copy.objects.set(k, v);
      // The second one starts ahead of request m of the first.
      let k = 0;
      let met = false;
      await copy.instance(async () => {
        if ((k += 1) !== m) return;
        met = true;
        await copy.instance().getManifest();
      }).getManifest();
      const name = `stopped at ${n}, the second starts at ${m}`;
      const manifest = await settled(copy, name);
      assert.equal(JSON.parse(copy.objects.get('_meta/versions.json'))[0].versionId, manifest.versionId, `${name}: in History`);
      seen.add(copy.live('about.html'));
      if (!met) break;
    }
  }
  assert.deepEqual([...seen].sort(), [OLD['about.html'], NEW['about.html']]);
});

test('a commit whose answer is lost and that arrives late: either it counts, or it is stopped and not saved', async (t) => {
  t.mock.method(console, 'error', () => {});
  // It arrives when: ahead of which request after the one that got no answer.
  const outcomes = new Set();
  for (let n = 1; n < 40; n += 1) {
    const b = await site();
    const real = b.instance;
    let sent = null;
    let k = 0;
    let arrived = null;
    const arrive = () => {
      const now = b.objects.get(MANIFEST);
      arrived = etagOf(now) === sent.ifMatch ? 'in time' : 'stopped';
      if (arrived === 'in time') b.objects.set(MANIFEST, sent.body);
    };
    const storage = real(async (op, key) => { if (sent && !arrived && (k += 1) === n) arrive(); }, (key, body, conditions) => {
      if (key !== MANIFEST || sent) return;
      sent = { body: Buffer.from(body), ...conditions };
      throw new Error('timed out');
    });
    const result = await change(NEW)(storage).then((m) => m, (err) => { assert.match(err.message, /timed out/); return null; });
    if (!arrived) arrive();
    const name = `ahead of request ${n}, ${arrived}`;
    assert.equal(Boolean(result), arrived === 'in time', name);
    await settled(b, name, [result]);
    assert.equal(b.live('about.html'), (result ? NEW : OLD)['about.html'], name);
    outcomes.add(arrived);
  }
  assert.equal(outcomes.size, 2);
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
    refusals += a && c ? 0 : 1;
    assert.ok(a || c?.summary === 'Change', `seed ${seed}: only refused if another one was saved`);
    try {
      await settled(b, `seed ${seed}`, [a, c?.summary === 'Change' ? c : null]);
    } catch (err) {
      err.message += `\n${trace.join('\n')}`;
      throw err;
    }
  }
  assert.ok(seeds < 100 || (refusals > 10 && refusals < seeds), `${refusals} of ${seeds} refused`);
});
