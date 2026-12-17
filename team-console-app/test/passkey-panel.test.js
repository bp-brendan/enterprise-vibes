// Passkeys inside Workplane (public/passkeyPanel.js): your own in the profile, and an Admin's invite links and resets in
// Manage team. The browser's own passkey prompt is covered by ci/e2e/workplane-passkeys.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { createStore } from '../src/store.js';
import { installDom } from './dom-shim.js';

const doc = installDom();
const { formerAdminNotice, inviterPanel, passkeySection, signInControls, signInNotice } = await import('../public/passkeyPanel.js');
const { buildDefaultConfig, SIGN_IN_FOOTNOTES } = await import('../src/defaults.js');
const read = (f) => fs.readFile(new URL(`../${f}`, import.meta.url), 'utf8');
const tick = () => new Promise((r) => setTimeout(r, 10));
const mount = (children) => {
  const root = doc.createElement('div');
  for (const c of [].concat(children)) if (c) root.appendChild(c);
  doc.body.appendChild(root);
  return root;
};
const buttons = (root, text) => [...root.querySelectorAll('button')].filter((b) => b.textContent === text);
const passkey = (id, over = {}) => ({ id, name: `Key ${id}`, createdAt: '2026-12-01T00:00:00Z', lastUsedAt: '2026-12-02T00:00:00Z', worksHere: true, current: false, ...over });

test('Your passkeys: the only one can’t be removed, and asks for a second', async () => {
  const root = mount(passkeySection({ api: async () => ({ max: 10, passkeys: [passkey('a', { current: true }), passkey('b', { worksHere: false })] }), signedOut() {} }));
  await tick();
  assert.equal(root.querySelector('.tc-info-callout').hidden, false);
  const [only, old] = buttons(root, 'Remove');
  assert.equal(only.disabled, true);
  assert.match(only.getAttribute('aria-label'), /your only passkey, so add another one first/);
  assert.equal(old.disabled, false, 'one that no longer works here can go');
  assert.match(root.textContent, /an address this Workplane no longer has/);
});

test('Your passkeys: removing takes two clicks, says what happens, and signs out only when the server says so', async () => {
  let keys = [passkey('a', { current: true }), passkey('b')];
  const calls = [];
  let out = 0;
  const api = async (url, opts = {}) => {
    if (opts.method !== 'DELETE') return { max: 2, passkeys: keys };
    calls.push(url);
    const id = url.split('/').pop();
    const signedOut = keys.find((k) => k.id === id).current;
    keys = keys.filter((k) => k.id !== id);
    return { ok: true, signedOut };
  };
  const root = mount(passkeySection({ api, signedOut: () => { out += 1; } }));
  await tick();
  assert.equal(root.querySelector('.tc-info-callout').hidden, true, 'two passkeys: no hint');
  assert.equal(buttons(root, 'Add a passkey')[0].disabled, true, 'as many as allowed');
  const b = buttons(root, 'Remove')[1];
  b.click();
  await tick();
  assert.equal(calls.length, 0, 'the first click only asks');
  b.click();
  await tick();
  assert.deepEqual(calls, ['/api/me/passkeys/b']);
  assert.match(root.querySelector('[role="status"]').textContent, /Removed “Key b”/);
  assert.equal(out, 0);
  keys = [passkey('a', { current: true }), passkey('c')];
  const again = mount(passkeySection({ api, signedOut: () => { out += 1; } }));
  await tick();
  const a = buttons(again, 'Remove')[0];
  a.click();
  assert.equal(a.textContent, 'Click again: signs you out');
  a.click();
  await tick();
  assert.equal(out, 1);
});

test('Your passkeys: a name is shown as text, and a problem is read out', async () => {
  const root = mount(passkeySection({ api: async () => ({ max: 10, passkeys: [passkey('a', { name: '<img src=x onerror=alert(1)>' })] }), signedOut() {} }));
  await tick();
  assert.equal(root.querySelector('img'), null);
  assert.match(root.textContent, /<img src=x/);
  const down = mount(passkeySection({ api: async () => { throw new Error('Workplane can’t read its sign-in records.'); }, signedOut() {} }));
  await tick();
  assert.equal(down.querySelector('[role="alert"]').textContent, 'Workplane can’t read its sign-in records.');
});

const controls = (over = {}) => {
  const links = new Map();
  const said = [];
  const c = signInControls({ api: async () => ({}), email: 'blake@workplane.example', name: 'Blake', status: null, links, changed: async (text) => { said.push(text); }, ...over, ...(over.links ? {} : { links }) });
  return { ...c, links, said, root: mount([c.line, ...c.buttons, c.box]) };
};

test('Manage team: nothing to reset without a passkey or link; the link is shown with who gets it and until when', async () => {
  const link = { email: 'blake@workplane.example', url: 'https://wp.example/auth/passkey#invite=abc', expiresAt: '2026-12-24T12:00:00Z', inTeam: true };
  const sent = [];
  const first = controls({ api: async (url, opts) => { sent.push([url, JSON.parse(opts.body)]); return link; } });
  assert.equal(first.line.textContent, 'No passkey yet');
  assert.equal(buttons(first.root, 'Reset sign-in').length, 0);
  buttons(first.root, 'Invite link')[0].click();
  await tick();
  assert.deepEqual(sent, [['/api/team/sign-in-link', { email: 'blake@workplane.example' }]]);
  assert.equal(first.links.get('blake@workplane.example'), link);
  assert.deepEqual(first.said, ['Invite link ready.']);
  const shown = controls({ links: first.links, status: { passkeys: 0, inviteExpiresAt: link.expiresAt } });
  assert.match(shown.root.textContent, /Whoever opens it first becomes Blake here/);
  assert.equal(shown.root.querySelector('code').textContent, link.url);
  assert.doesNotMatch(shown.root.textContent, /isn’t in this team/);
  assert.equal(buttons(shown.root, 'New invite link').length, 1);
});

test('Manage team: a link for someone outside the team, or when IBM Cloud didn’t answer, says it gives no access', () => {
  const link = { url: 'https://wp.example/auth/passkey#invite=abc', expiresAt: '2026-12-24T12:00:00Z' };
  const show = (inTeam) => controls({ links: new Map([['blake@workplane.example', { ...link, inTeam }]]) }).root.textContent;
  assert.match(show(false), /blake@workplane\.example isn’t in this team yet\. The link only works once they are/);
  assert.match(show(null), /IBM Cloud didn’t answer.*The link only works once they are/);
});

test('Manage team: Reset sign-in asks first, and revokes agent keys unless that is unticked', async () => {
  const asked = [];
  const open = (over = {}) => {
    const c = controls({ status: { passkeys: 2, inviteExpiresAt: null }, api: async (url, opts) => { asked.push([url, JSON.parse(opts.body)]); return { removed: 2, revoked: 1, agentKeys: 0 }; }, ...over });
    buttons(c.root, 'Reset sign-in')[0].click();
    return { ...c, go: buttons(c.root, 'Reset sign-in')[1], keys: c.root.querySelector('input') };
  };
  const c = open();
  assert.equal(c.line.textContent, '2 passkeys');
  assert.equal(buttons(c.root, 'Invite link').length + buttons(c.root, 'New invite link').length, 0, 'no link next to a passkey');
  assert.equal(asked.length, 0, 'it only asks');
  assert.equal(c.keys.checked, true);
  assert.match(c.root.textContent, /Removes their 2 passkeys, signs them out everywhere.*Also revoke their agent keys/);
  c.go.click();
  await tick();
  assert.deepEqual(asked, [['/api/team/reset-sign-in', { email: 'blake@workplane.example', keepAgentKeys: false }]]);
  assert.match(c.said[0], /^Reset sign-in for Blake: 2 passkeys and 1 agent key removed, signed out within 30 seconds\. Create an invite link/);
  const keep = open({ api: async (url, opts) => { asked.push(JSON.parse(opts.body).keepAgentKeys); return { removed: 2, revoked: 0, agentKeys: 1 }; } });
  keep.keys.checked = false;
  keep.go.click();
  await tick();
  assert.equal(asked.pop(), true);
  assert.match(keep.said[0], /1 agent key of theirs still works: revoke it in Work with AI → Access/);
  const never = open();
  buttons(never.root, 'Cancel')[0].click();
  assert.equal(buttons(never.root, 'Reset sign-in').length, 1);
  assert.equal(asked.length, 1);
  const bad = open({ api: async () => { throw new Error('Please try again.'); } });
  bad.go.click();
  await tick();
  assert.equal(bad.said.length, 0);
  assert.equal(bad.go.disabled, false);
  assert.equal(bad.root.querySelector('[role="alert"]').textContent, 'Please try again.');
});

test('Manage team: before an Admin goes, the people who got in through their links are reset unless unticked', async () => {
  const people = [{ email: 'b@workplane.example', name: 'Blake', by: '' }, { email: 'c@workplane.example', name: 'c@workplane.example', by: 'Blake' }];
  const sent = [];
  let closed = 0;
  const open = (send, done = () => {}) => {
    const { panel } = inviterPanel({ name: 'Kim', action: 'remove', people, send, done, cancel: () => { closed += 1; } });
    const root = mount([panel]);
    return { root, go: buttons(root, 'Remove')[0], boxes: root.querySelectorAll('input') };
  };
  const first = open(async (body) => { sent.push(body); return { reset: [] }; }, (answer) => sent.push(answer));
  assert.match(first.root.textContent, /2 people got in through Kim’s invite links.*that could have been Kim/);
  assert.match(first.root.textContent, /Blake · b@workplane\.example/);
  assert.match(first.root.textContent, /c@workplane\.example · invited by Blake/);
  assert.deepEqual([...first.boxes].map((b) => b.checked), [true, true]);
  first.boxes[1].checked = false;
  first.go.click();
  await tick();
  assert.deepEqual(sent, [{ keepSignIn: ['c@workplane.example'] }, { reset: [] }]);
  const bad = open(async () => { throw new Error('Please try again.'); });
  bad.go.click();
  await tick();
  assert.deepEqual([bad.go.disabled, bad.root.querySelector('[role="alert"]').textContent], [false, 'Please try again.']);
  buttons(bad.root, 'Cancel')[0].click();
  assert.equal(closed, 1);
});

test('Manage team: a passkey from an Admin who isn’t one any more is pointed out', () => {
  const show = (admin) => controls({ status: { passkeys: 1, inviteExpiresAt: null, invitedBy: { email: 'k@workplane.example', name: 'Kim', admin } } }).root.textContent;
  assert.match(show(false), /invite link from Kim, who isn’t an Admin any more.*use Reset sign-in/);
  assert.doesNotMatch(show(true), /Kim/);
  const behind = controls({ status: { passkeys: 1, inviteExpiresAt: null, invitedBy: { email: 'k@workplane.example', name: 'Kim', admin: true, via: 'lee@workplane.example' } } }).root.textContent;
  const vouched = controls({ status: { passkeys: 1, inviteExpiresAt: null, invitedBy: { email: 'k@workplane.example', name: 'Kim', admin: false, vouched: true } } }).root.textContent;
  assert.match(vouched, /They were vouched for by Kim, who isn’t an Admin any more.*really Blake/);
  assert.match(behind, /invite link from Kim, whose own way in goes back to lee@workplane\.example, who isn’t an Admin any more/);
});

test('an Admin lost the role in IBM Cloud itself: Home says so, and Manage team asks whose sign-in to reset', async () => {
  assert.equal(formerAdminNotice({ former: [] }), null);
  const asked = [];
  const banner = mount(formerAdminNotice({ former: [{ email: 'lee@workplane.example', people: 1 }, { email: 'x@workplane.example', people: 2 }], check: (email) => asked.push(email) }));
  assert.match(banner.textContent, /lee@workplane\.example isn’t an Admin any more\. 1 person got in.*Nobody’s sign-in was changed.*1 other former Admin\./);
  buttons(banner, 'Check them')[0].click();
  assert.deepEqual(asked, ['lee@workplane.example']);
  const sent = [];
  const { panel } = inviterPanel({ name: 'Lee', action: 'check', people: [{ email: 'b@workplane.example', name: 'Blake', by: '' }], send: async (body) => sent.push(body), done() {}, cancel() {} });
  const root = mount([panel]);
  assert.match(root.textContent, /Lee isn’t an Admin any more.*Reset sign-in for/);
  buttons(root, 'Reset sign-in')[0].click();
  await tick();
  assert.deepEqual(sent, [{ keepSignIn: [] }]);
  assert.equal(buttons(root, 'Not now').length, 1);
});

test('what an Admin changed: a notice with who and when until it’s put away, and a list in the profile', async () => {
  const notices = [
    { id: 'n_2', kind: 'invite', by: 'alex@workplane.example', byName: 'Alex B.', at: '2026-12-02T10:00:00Z' },
    { id: 'n_1', kind: 'reset', by: 'sam@workplane.example', byName: 'sam@workplane.example', at: '2026-12-01T10:00:00Z' }
  ];
  assert.equal(signInNotice({ notices: [] }), null);
  const did = [];
  const banner = mount(signInNotice({ notices, review: () => did.push('review'), seen: () => did.push('seen') }));
  assert.match(banner.textContent, /A passkey was added through Alex B\. \(alex@workplane\.example\)’s invite link on .*2026/);
  assert.match(banner.textContent, /sam@workplane\.example reset your sign-in on .*2026.*If you didn’t expect this/);
  for (const b of ['Review passkeys', 'Got it']) buttons(banner, b)[0].click();
  assert.deepEqual(did, ['review', 'seen']);
  assert.match(signInNotice({ notices: Array.from({ length: 5 }, () => notices[0]) }).textContent, /And 2 more, in your profile/);
  const profile = mount(passkeySection({ api: async () => ({ max: 10, passkeys: [passkey('a')], notices }), signedOut() {} }));
  await tick();
  assert.match(profile.textContent, /What Admins changed.*Alex B\..*sam@workplane\.example reset your sign-in/);
  const app = await read('public/app.js');
  assert.match(app, /async function loadSignInNotices\(\) \{\n\s+if \(!byPasskey\(\)\) return;/);
});

test('the panels: Admins and passkey mode only, never for yourself, and #passkeys opens your own once', async () => {
  const app = await read('public/app.js');
  assert.match(app, /const signIn = admin && byPasskey\(\) && state\.team\?\.signIn && !m\.pending && !isSelf/);
  assert.match(app, /if \(admin && byPasskey\(\) && !q\) \{/);
  assert.match(app, /const passkeysSection = byPasskey\(\)/);
  assert.match(app, /hash === '#passkeys' && byPasskey\(\)\) \{[\s\S]{0,200}replaceState/);
});

test('Customize: the sign-in page is only called App ID when it is', async () => {
  const app = await read('public/app.js');
  assert.match(app, /byPasskey\(\) \? 'Title and footnote for the page where people use their passkey' : 'Title and footnote for your IBM Cloud App ID screen'/);
  assert.match(app, /The \$\{byPasskey\(\) \? '' : 'App ID '\}sign-in page uses its own font/);
  assert.equal(buildDefaultConfig({}).loginUi.footnote, SIGN_IN_FOOTNOTES['app-id']);
  assert.equal(buildDefaultConfig({ passkeyMode: true }).loginUi.footnote, SIGN_IN_FOOTNOTES.passkey);
  assert.doesNotMatch(SIGN_IN_FOOTNOTES.passkey, /credential|password/i);
});

test('the sign-in page footnote follows the sign-in method until someone writes their own', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wp-footnote-'));
  const open = (env) => createStore(loadConfig({ STORAGE_MODE: 'local', DATA_DIR: dir, ...env }));
  const passkey = { SIGNIN_METHOD: 'passkey', ADMIN_EMAILS: 'kim@workplane.example', PUBLIC_BASE_URL: 'https://wp.example' };
  try {
    const appId = open({ DEMO_MODE: 'true' });
    await appId.updateConfig({ loginUi: { footnote: SIGN_IN_FOOTNOTES['app-id'] } });
    assert.equal((await open(passkey).getConfig()).loginUi.footnote, SIGN_IN_FOOTNOTES.passkey);
    await appId.updateConfig({ loginUi: { footnote: 'Ask Kim for access.' } });
    assert.equal((await open(passkey).getConfig()).loginUi.footnote, 'Ask Kim for access.');
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});
