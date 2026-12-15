import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { LAUNCH_LINK_TTL_MS, createAuthManager, launchLinkExpired } from '../src/auth.js';
import { createStore } from '../src/store.js';
import { PROD_ENV, fakeIamService, makeTempDir, startServer } from './helpers.js';

const daysAgo = (d) => new Date(Date.now() - d * 24 * 60 * 60 * 1000).toISOString();
const ADMIN = 'admin@corp.example';

const server = (env) => startServer({ ...PROD_ENV, ADMIN_EMAILS: ADMIN, ...env }, { iamService: fakeIamService() });
const open = (srv, token, headers = {}) => fetch(`${srv.baseUrl}/launch?token=${token}`, { redirect: 'manual', headers });
const press = (srv, token, headers = {}) =>
  fetch(`${srv.baseUrl}/launch`, { method: 'POST', redirect: 'manual', headers: { Origin: srv.baseUrl, ...headers }, body: new URLSearchParams({ token }) });
const me = async (srv, cookie) => {
  const res = await fetch(`${srv.baseUrl}/api/me`, { headers: { Cookie: cookie } });
  return res.status === 200 ? (await res.json()).user : null;
};

test('launchLinkExpired: 7 days from the issue time, failing closed on a missing or invalid time', () => {
  const issued = '2026-12-15T10:00:00Z';
  const t = Date.parse(issued);
  assert.equal(launchLinkExpired(issued, t), false);
  assert.equal(launchLinkExpired(issued, t + LAUNCH_LINK_TTL_MS - 1), false);
  assert.equal(launchLinkExpired(issued, t + LAUNCH_LINK_TTL_MS), true);
  assert.equal(launchLinkExpired(issued, t - 2 * 60 * 60 * 1000), true, 'an issue time well ahead of the server clock');
  for (const bad of ['', undefined, null, 'soon', '2026-12-15', '1765792800000']) assert.equal(launchLinkExpired(bad, t), true, String(bad));
});

test('launch link: opening it never uses it up; the button signs the Admin in once', async () => {
  const srv = await server({ BOOTSTRAP_TOKEN: 'launch-a', BOOTSTRAP_TOKEN_ISSUED_AT: daysAgo(6.9) }); // pragma: allowlist secret
  try {
    for (let i = 0; i < 3; i += 1) {
      const scan = await open(srv, 'launch-a');
      assert.equal(scan.status, 200);
      assert.equal(scan.headers.get('set-cookie'), null);
      assert.match(await scan.text(), /<form method="post" action="\/launch">/);
    }
    // Another site can't press the button for someone; a no-referrer page's opaque origin counts only when same-origin.
    assert.equal((await press(srv, 'launch-a', { Origin: 'https://evil.example' })).status, 403);
    assert.equal((await press(srv, 'launch-a', { Origin: 'null', 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    const signedIn = await press(srv, 'launch-a', { Origin: 'null', 'Sec-Fetch-Site': 'same-origin' });
    assert.equal(signedIn.status, 302);
    assert.equal(signedIn.headers.get('location'), '/');
    const cookie = signedIn.headers.get('set-cookie').split(';')[0];
    assert.deepEqual([(await me(srv, cookie)).email, (await me(srv, cookie)).role], [ADMIN, 'admin']);

    // Used: a friendly page for anyone else, straight in for the Admin who's signed in.
    const replay = await press(srv, 'launch-a');
    assert.equal(replay.status, 403);
    assert.equal(replay.headers.get('set-cookie'), null);
    assert.match(await replay.text(), /already been used[\s\S]*rotate_bootstrap_token/);
    assert.equal((await open(srv, 'launch-a')).status, 403);
    assert.equal((await open(srv, 'launch-a', { Cookie: cookie })).headers.get('location'), '/');
    const wrong = await open(srv, '%22%3E%3Cscript%3E');
    assert.equal(wrong.status, 401);
    assert.doesNotMatch(await wrong.text(), /<script>/);
  } finally {
    await srv.close();
  }
});

test('launch link: expired, or without a valid issue time, it shows what to do and signs nobody in', async () => {
  for (const issuedAt of [daysAgo(7.01), '', 'not-a-time', new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString()]) {
    const srv = await server({ BOOTSTRAP_TOKEN: 'launch-b', BOOTSTRAP_TOKEN_ISSUED_AT: issuedAt }); // pragma: allowlist secret
    try {
      for (const res of [await open(srv, 'launch-b', { Date: daysAgo(6) }), await press(srv, 'launch-b', { Date: daysAgo(6) })]) {
        assert.equal(res.status, 403, issuedAt);
        assert.equal(res.headers.get('set-cookie'), null);
        const html = await res.text();
        assert.match(html, /This launch link has expired/);
        assert.match(html, /href="\/auth\/login"/);
        assert.match(html, /rotate_bootstrap_token[\s\S]*workplane_launch_url/);
      }
      const cookie = srv.cookieFor(ADMIN, 'admin');
      assert.equal((await open(srv, 'launch-b', { Cookie: cookie })).headers.get('location'), '/');
      assert.equal((await press(srv, 'launch-b', { Cookie: cookie })).headers.get('location'), '/');
    } finally {
      await srv.close();
    }
  }
});

test('launch link: a rotated token with a new issue time works, even after the old link was used', async () => {
  const srv = await server({ BOOTSTRAP_TOKEN: 'launch-old', BOOTSTRAP_TOKEN_ISSUED_AT: daysAgo(1) }); // pragma: allowlist secret
  try {
    assert.equal((await press(srv, 'launch-old')).status, 302);
    // What the redeploy gives the app: a new token and issue time over the same stored state.
    const later = { ...srv.config, bootstrapToken: 'launch-new', bootstrapTokenIssuedAt: new Date().toISOString() }; // pragma: allowlist secret
    const auth = createAuthManager(later, { store: srv.store, iamService: fakeIamService() });
    assert.equal((await auth.handleBootstrap('launch-old')).code, 'invalid');
    assert.equal((await auth.handleBootstrap('launch-new')).ok, true);
    assert.equal((await auth.handleBootstrap('launch-new')).code, 'used');
  } finally {
    await srv.close();
  }
});

/** Object Storage as two app instances share it: conditional PUTs (If-Match, If-None-Match) are atomic. */
function sharedBucket() {
  const objects = new Map();
  let version = 0;
  return async (url, init = {}) => {
    const key = new URL(url).pathname;
    await new Promise((resolve) => setImmediate(resolve));
    const current = objects.get(key);
    const headers = new Headers(init.headers);
    if (init.method === 'PUT') {
      if (headers.get('if-none-match') === '*' && current) return new Response('', { status: 412 });
      if (headers.get('if-match') && headers.get('if-match') !== current?.etag) return new Response('', { status: 412 });
      objects.set(key, { body: Buffer.from(init.body), etag: `"${(version += 1)}"` });
      return new Response('', { status: 200 });
    }
    return current ? new Response(current.body, { headers: { etag: current.etag } }) : new Response('', { status: 404 });
  };
}

test('launch link: two app instances never both accept it, first time or after a rotation', async () => {
  for (let round = 0; round < 20; round += 1) {
    const fetchImpl = sharedBucket();
    const config = { storageMode: 'cos', cosEndpoint: 'https://cos.workplane.example', cosBucket: 'b' };
    const stores = [0, 1].map(() => createStore(config, { fetchImpl, iamClient: { getAccessToken: async () => 'iam' } }));
    for (const hash of ['first', 'rotated']) {
      const wins = await Promise.all(stores.map((store) => store.consumeBootstrap(ADMIN, hash)));
      assert.deepEqual(wins.filter(Boolean).length, 1, `${hash}, round ${round}`);
      assert.deepEqual(await Promise.all(stores.map((store) => store.consumeBootstrap(ADMIN, hash))), [false, false]);
      assert.equal(await stores[1].isBootstrapConsumed(hash), true);
    }
  }
});

test('launch link: two stores over one local folder never both accept it', async () => {
  for (let round = 0; round < 20; round += 1) {
    const dataDir = await makeTempDir('tc-launch-');
    try {
      const stores = [0, 1].map(() => createStore({ storageMode: 'local', dataDir }));
      for (const hash of ['first', 'rotated']) {
        const wins = await Promise.all(stores.map((store) => store.consumeBootstrap(ADMIN, hash)));
        assert.equal(wins.filter(Boolean).length, 1, `${hash}, round ${round}`);
      }
    } finally {
      await fs.rm(dataDir, { recursive: true, force: true });
    }
  }
});
