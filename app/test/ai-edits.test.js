// The studio's AI edits (public/ai-edits.js): nothing saved over newer work, nothing lost, nothing claimed that isn't known.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const self = {};
vm.runInNewContext(await fs.readFile(new URL('../public/ai-edits.js', import.meta.url), 'utf8'), { self, setTimeout });
const { createSuggestions, createEditor, requestContent } = self.AiEdits;
const sha = (text) => (text === null ? null : crypto.createHash('sha256').update(text).digest('hex'));

/** A site with the server's rule for `baseSha`. `on` hooks in just before a save; `lose` drops answers. */
function site(files) {
  const s = { files: { ...files }, puts: [], on: null, offline: false, lose: null };
  s.readLive = async (path) => {
    if (s.offline) throw new Error('offline');
    const text = s.files[path] ?? null;
    return { text, sha: sha(text) };
  };
  s.put = async (body) => {
    s.puts.push(body);
    s.on?.(body);
    if (s.answer) throw Object.assign(new Error('refused'), s.answer);
    if (s.lose === 'before') throw new Error('no answer');
    if (body.baseSha !== sha(s.files[body.path] ?? null)) throw Object.assign(new Error('changed'), { status: 409, data: { code: 'file_changed' } });
    s.files[body.path] = body.content;
    if (s.lose) { s.offline = s.lose === 'and go offline'; throw new Error('no answer'); }
    return { ok: true };
  };
  s.putAll = async (body) => {
    s.puts.push(body);
    s.on?.(body);
    if (s.answer) throw Object.assign(new Error('refused'), s.answer);
    if (s.lose === 'before') throw new Error('no answer');
    if (body.files.some((f) => f.baseSha !== sha(s.files[f.path] ?? null))) throw Object.assign(new Error('changed'), { status: 409, data: { code: 'file_changed' } });
    for (const f of body.files) {
      if (f.content === null) delete s.files[f.path];
      else s.files[f.path] = f.content;
    }
    if (s.lose) { s.offline = s.lose === 'and go offline'; throw new Error('no answer'); }
    return { ok: true };
  };
  return Object.assign(s, createEditor({ readLive: s.readLive, put: s.put, putAll: s.putAll, wait: async () => {} }));
}
const edit = (extra) => ({ filePath: 'about.html', base: 'one', code: 'two', modelId: 'm', summary: 'Changed it', ...extra });
function storage() {
  const map = new Map();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => { map.set(k, v); }, removeItem: (k) => { map.delete(k); } };
}

test('AI edits: an apply saves the suggestion to its own file, against the version it read', async () => {
  const s = site({ 'about.html': 'one', 'styles.css': 'css' });
  const out = await s.apply(edit());
  assert.equal(out.status, 'saved');
  assert.equal(out.before, 'one');
  assert.deepEqual(s.files, { 'about.html': 'two', 'styles.css': 'css' });
  assert.equal(s.puts[0].baseSha, sha('one'));
  assert.equal((await site({ 'about.html': 'a\r\nb' }).apply(edit({ base: 'a\nb' }))).status, 'saved', 'line breaks alone are no change');
});

test('AI edits: a file changed elsewhere is never replaced until the person has seen it', async () => {
  const s = site({ 'about.html': 'newer' });
  const it = edit();
  assert.equal((await s.apply(it)).status, 'changed');
  assert.equal(s.puts.length, 0);
  // Changed once more after it was shown: shown again.
  s.files['about.html'] = 'newest';
  assert.equal((await s.apply(it)).status, 'changed');
  assert.equal(s.files['about.html'], 'newest');
  const out = await s.apply(it);
  assert.deepEqual([out.status, out.before, s.files['about.html']], ['saved', 'newest', 'two'], 'Undo would bring the newest back');
});

test('AI edits: a change between the check and the save is caught by the server', async () => {
  const s = site({ 'about.html': 'one' });
  s.on = () => { s.files['about.html'] = 'agent'; s.on = null; };
  const out = await s.apply(edit());
  assert.deepEqual([out.status, out.live.text, s.files['about.html']], ['changed', 'agent', 'agent']);
});

test('AI edits: a deleted file comes back only when asked for', async () => {
  const s = site({});
  const it = edit();
  const first = await s.apply(it);
  assert.deepEqual([first.status, first.live.text, s.puts.length], ['changed', null, 0]);
  assert.equal((await s.apply(it)).status, 'saved');
  assert.equal(s.puts[0].baseSha, null);
});

test('AI edits: Undo asks before it drops later changes, and cancelling changes nothing', async () => {
  const done = { filePath: 'about.html', before: 'one', after: 'two', summary: 'x' };
  const never = () => assert.fail('nothing to ask');
  const s = site({ 'about.html': 'two' });
  assert.equal((await s.undo(done, never)).status, 'saved');
  assert.equal(s.files['about.html'], 'one');
  assert.equal((await s.undo(done, never)).status, 'saved', 'already undone');
  assert.equal(s.puts.length, 1);
  for (const files of [{ 'about.html': 'later' }, {}]) {
    const t = site(files);
    const asked = [];
    assert.equal((await t.undo(done, (live) => { asked.push(live.text); return false; })).status, 'cancelled');
    assert.deepEqual(asked, [files['about.html'] ?? null]);
    assert.deepEqual([t.files, t.puts.length], [files, 0]);
    assert.equal((await t.undo(done, () => true)).status, 'saved');
    assert.equal(t.files['about.html'], 'one');
  }
  // Changed again while the question was open: ask again.
  const u = site({ 'about.html': 'later' });
  let asks = 0;
  await u.undo(done, () => { asks += 1; if (asks === 1) u.files['about.html'] = 'even later'; return true; });
  assert.equal(asks, 2);
});

test('AI edits: Undo gives up after two tries when the file can never be saved', async () => {
  // A deleted file whose content can still be read: the read finds it, every save is refused as changed.
  const s = site({ 'about.html': 'two' });
  s.answer = { status: 409, data: { code: 'file_changed' } };
  const out = await s.undo({ filePath: 'about.html', before: 'one', after: 'two', summary: 'x' }, () => true);
  assert.deepEqual([out.status, s.puts.length, s.files['about.html']], ['changed', 2, 'two']);
});

// One change on several pages: "old" becomes "new" wherever a page has it.
const PAGES = { 'a.html': 'old a', 'b.html': 'old b', 'c.html': 'c' };
const build = (texts) => {
  const out = { files: {}, done: [], left: [] };
  for (const [p, text] of Object.entries(texts)) {
    if (text.includes('old')) out.files[p] = text.replace('old', 'new');
    else if (text.includes('new')) out.done.push(p);
    else out.left.push({ path: p, why: 'without' });
  }
  return out;
};

test('AI edits: several pages change in one save, and one Undo puts them back', async () => {
  const s = site(PAGES);
  const it = edit();
  const out = await s.applyAll(it, Object.keys(PAGES), build);
  assert.deepEqual([out.status, out.left[0].path, s.puts.length], ['saved', 'c.html', 1]);
  assert.deepEqual(s.files, { 'a.html': 'new a', 'b.html': 'new b', 'c.html': 'c' });
  assert.equal(s.puts[0].files.map((f) => `${f.path} ${f.baseSha}`).join(), `a.html ${sha('old a')},b.html ${sha('old b')}`);
  assert.equal(s.puts[0].via, 'ai');
  const never = () => assert.fail('nothing to ask');
  assert.equal((await s.undoAll(out.files, 'Undid', never)).status, 'saved');
  assert.deepEqual([s.files, s.puts.length], [PAGES, 2]);
  assert.equal((await s.undoAll(out.files, 'Undid', never)).status, 'saved', 'already undone');
  assert.equal(s.puts.length, 2);
  assert.deepEqual((await s.applyAll(edit(), ['c.html'], build)).status, 'nothing');
});

test('AI edits: several pages, and someone saves in between: their work stays', async () => {
  const s = site(PAGES);
  s.on = () => { s.on = null; s.files['b.html'] = 'old b, by an agent'; };
  const out = await s.applyAll(edit(), Object.keys(PAGES), build);
  assert.deepEqual([out.status, s.files['b.html'], s.puts.length], ['saved', 'new b, by an agent', 2]);
  assert.equal(out.files.find((f) => f.path === 'b.html').before, 'old b, by an agent');
  // Undo asks first when a page changed since.
  s.files['a.html'] = 'later';
  const asked = [];
  assert.equal((await s.undoAll(out.files, 'Undid', (later) => { asked.push(...later); return false; })).status, 'cancelled');
  assert.deepEqual([asked, s.files['a.html']], [['a.html'], 'later']);
  assert.equal((await s.undoAll(out.files, 'Undid', () => true)).status, 'saved');
  assert.deepEqual([s.files['a.html'], s.files['b.html']], ['old a', 'old b, by an agent']);
  // It never stops changing.
  const busy = site(PAGES);
  let n = 0;
  busy.on = () => { busy.files['a.html'] = `old ${(n += 1)}`; };
  assert.deepEqual([(await busy.applyAll(edit(), Object.keys(PAGES), build)).status, busy.puts.length], ['changed', 3]);
});

test('AI edits: several pages and a lost answer, a refusal, or no connection', async () => {
  const lost = site(PAGES);
  lost.lose = 'after';
  assert.equal((await lost.applyAll(edit(), Object.keys(PAGES), build)).status, 'saved');
  const none = site(PAGES);
  none.lose = 'before';
  assert.deepEqual([(await none.applyAll(edit(), Object.keys(PAGES), build)).status, none.files], ['failed', PAGES]);
  const dark = site(PAGES);
  dark.lose = 'and go offline';
  const it = edit();
  assert.equal((await dark.applyAll(it, Object.keys(PAGES), build)).status, 'unknown');
  Object.assign(dark, { offline: false, lose: null });
  const again = await dark.applyAll(it, Object.keys(PAGES), build);
  assert.deepEqual([again.status, again.files.length, dark.puts.length], ['saved', 2, 1], 'it was saved, and Undo still knows the pages from before');
  const refused = site(PAGES);
  refused.answer = { status: 422, data: { designReport: { errors: 1 } } };
  assert.deepEqual([(await refused.applyAll(edit(), Object.keys(PAGES), build)).status, refused.files], ['refused', PAGES]);
  const unread = site(PAGES);
  unread.offline = true;
  assert.equal((await unread.applyAll(edit(), Object.keys(PAGES), build)).status, 'unread');
});

test('AI edits: a new page and its stylesheet are one save, and Undo takes the stylesheet away again', async () => {
  const s = site({ 'index.html': 'starter' });
  const it = edit({ filePath: 'index.html', base: 'starter', code: 'page', also: { 'styles.css': 'h1{}' } });
  const out = await s.apply(it);
  assert.deepEqual([out.status, s.files, s.puts.length], ['saved', { 'index.html': 'page', 'styles.css': 'h1{}' }, 1]);
  assert.equal((await s.undoAll(out.files, 'Undid', () => assert.fail('nothing to ask'))).status, 'saved');
  assert.deepEqual(s.files, { 'index.html': 'starter' });
  const taken = site({ 'index.html': 'starter', 'styles.css': 'theirs' });
  const no = await taken.apply(it);
  assert.deepEqual([no.status, taken.files['styles.css']], ['failed', 'theirs']);
  assert.match(no.error.message, /styles\.css was added/);
});

test('AI edits: after a lost answer, only what the site shows is said', async () => {
  const saved = site({ 'about.html': 'one' });
  saved.lose = 'after';
  assert.equal((await saved.apply(edit())).status, 'saved');
  const lost = site({ 'about.html': 'one' });
  lost.lose = 'before';
  assert.equal((await lost.apply(edit())).status, 'failed');
  const dark = site({ 'about.html': 'one' });
  dark.lose = 'and go offline';
  const it = edit();
  assert.equal((await dark.apply(it)).status, 'unknown');
  // Back online: trying again sees that it was saved, and Undo still has the page from before.
  Object.assign(dark, { offline: false, lose: null });
  const again = await dark.apply(it);
  assert.deepEqual([again.status, again.before, dark.puts.length], ['saved', 'one', 1]);
  const unread = site({ 'about.html': 'one' });
  unread.offline = true;
  assert.deepEqual([(await unread.apply(edit())).status, unread.puts.length], ['unread', 0]);
});

test('AI edits: clear refusals are told apart from lost answers', async () => {
  const s = site({ 'about.html': 'one' });
  s.answer = { status: 422, data: { designReport: { errors: 1 } } };
  const out = await s.apply(edit());
  assert.deepEqual([out.status, out.report.errors], ['refused', 1]);
  s.answer = { status: 401 };
  assert.equal((await s.apply(edit())).status, 'failed');
  s.answer = { status: 503 };
  s.on = (body) => { s.files[body.path] = body.content; };
  assert.equal((await s.apply(edit())).status, 'saved', 'a 503 can come after the save');
  const half = site({ 'about.html': 'one' });
  half.answer = { status: 503, data: { code: 'saved_not_live' } };
  const late = await half.apply(edit());
  assert.deepEqual([late.status, Boolean(late.result.notLive)], ['saved', true], 'saved, but not all of it live yet');
});

test('AI suggestions: one per file, kept through a sign-in until applied, rejected or replaced', () => {
  const tab = storage();
  const list = createSuggestions(tab);
  const about = edit({ seen: { text: 'x', sha: 'y' } });
  const css = edit({ filePath: 'styles.css' });
  assert.equal(list.put(about), true);
  list.put(css);
  list.remove(css);
  assert.deepEqual([...list.list()], [about], 'applying one file keeps the other’s');
  const back = createSuggestions(tab).get('about.html');
  assert.equal(back.code, 'two');
  assert.equal(back.seen, undefined, 'what was seen on the site is checked again');
  const newer = edit({ code: 'three' });
  list.put(newer);
  list.remove(about);
  assert.equal(list.get('about.html'), newer, 'finishing an old one leaves its replacement');
  const full = createSuggestions({ getItem: () => null, removeItem() {}, setItem() { throw new Error('quota'); } });
  assert.equal(full.put(about), false, 'says when the browser can’t keep it');
  assert.equal(full.get('about.html'), about);
  assert.equal(createSuggestions(null).list().length, 0);
});

test('AI suggestions: signing out clears them in every tab, also one restored later', () => {
  const shared = storage();
  const [tabA, tabB, asleep] = [storage(), storage(), storage()];
  const [a, b] = [createSuggestions(tabA, shared), createSuggestions(tabB, shared)];
  for (const list of [a, b, createSuggestions(asleep, shared)]) list.put(edit());
  a.signOut();
  assert.equal(b.signedOutElsewhere('ev.autoApply'), false);
  assert.equal(b.list().length, 1);
  assert.equal(b.signedOutElsewhere('ev.signedOutAt'), true);
  for (const tab of [tabA, tabB, asleep]) assert.equal(createSuggestions(tab, shared).list().length, 0);
  assert.equal(b.put(edit()), false, 'an answer that arrives after the sign-out isn’t stored');
  assert.equal(tabB.getItem('ev.suggestions'), null);
});

test('AI suggestions: a refused one goes along with the next request, unless the file changed since', () => {
  const refused = edit({ refused: { violations: [{ message: 'bad' }] } });
  const live = { text: 'one', sha: 's' };
  assert.deepEqual({ ...requestContent(live, refused) }, { fileContent: 'two', problems: refused.refused, resumed: true });
  assert.deepEqual({ ...requestContent({ text: 'newer', sha: 's' }, refused) }, { fileContent: 'newer' });
  assert.deepEqual({ ...requestContent(live, edit()) }, { fileContent: 'one' });
  assert.deepEqual({ ...requestContent(live, null) }, { fileContent: 'one' });
});
