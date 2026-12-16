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
  return Object.assign(s, createEditor({ readLive: s.readLive, put: s.put, wait: async () => {} }));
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
