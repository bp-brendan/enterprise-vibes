import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';

import { DEPLOY_DAILY_LIMIT, deploySummary, parseDeployInfo } from '../src/deploy.js';
import { EXAMPLE_STUDIO_URL, buildCurlSnippet, buildWorkflowYaml } from '../src/deploy-templates.js';
import { createApp } from '../src/server.js';
import { extractTarGz } from '../src/tar.js';
import { createZip } from '../src/zip.js';

const JSON_HEADERS = { 'Content-Type': 'application/json' };
const BOOT = 'boot-secret-deploy-test-77';
const VIEWPORT = '<meta name="viewport" content="width=device-width, initial-scale=1">';
const PAGE = `<!doctype html><html lang="en"><head>${VIEWPORT}<title>Repo site</title></head><body><main><h1>From a repo</h1></main></body></html>`;
const SHA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function tarHeader(name, { size = 0, type = '0', linkname = '', prefix = '' } = {}) {
  const h = Buffer.alloc(512, 0);
  h.write(name, 0, 100, 'utf8');
  h.write('0000644\0', 100, 'ascii');
  h.write('0000000\0', 108, 'ascii');
  h.write('0000000\0', 116, 'ascii');
  h.write(`${size.toString(8).padStart(11, '0')}\0`, 124, 'ascii');
  h.write('00000000000\0', 136, 'ascii');
  h.write('        ', 148, 'ascii');
  h.write(type, 156, 'ascii');
  h.write(linkname, 157, 100, 'utf8');
  h.write('ustar\0', 257, 'ascii');
  h.write('00', 263, 'ascii');
  h.write(prefix, 345, 155, 'utf8');
  let sum = 0;
  for (const b of h) sum += b;
  h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'ascii');
  return h;
}

function pad(buf) {
  const rem = buf.length % 512;
  return rem ? Buffer.concat([buf, Buffer.alloc(512 - rem)]) : buf;
}

function paxRecord(key, value) {
  const body = ` ${key}=${value}\n`;
  let len = body.length + 1;
  while (String(len).length + body.length !== len) len = String(len).length + body.length;
  return `${len}${body}`;
}

/** entries: [{ name, data?, type?, linkname?, pax? }] -> tar.gz Buffer (GitHub-style: pax global header first). */
function makeTarGz(entries, { globalPax = true } = {}) {
  const parts = [];
  if (globalPax) {
    const g = Buffer.from(paxRecord('comment', SHA));
    parts.push(tarHeader('pax_global_header', { size: g.length, type: 'g' }), pad(g));
  }
  for (const e of entries) {
    const data = Buffer.from(e.data ?? '');
    if (e.pax) {
      const x = Buffer.from(paxRecord('path', e.pax));
      parts.push(tarHeader('PaxHeader', { size: x.length, type: 'x' }), pad(x));
    }
    parts.push(tarHeader(e.name, { size: e.type && e.type !== '0' ? 0 : data.length, type: e.type || '0', linkname: e.linkname || '' }));
    if (!e.type || e.type === '0') parts.push(pad(data));
  }
  parts.push(Buffer.alloc(1024));
  return zlib.gzipSync(Buffer.concat(parts));
}

async function withServer(overrides, deps, fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'evibes-deploy-'));
  const app = createApp({
    storageMode: 'local',
    localDataDir: dir,
    bootstrapToken: BOOT,
    bootstrapTokenIssuedAt: new Date().toISOString(),
    sessionSecret: 'session-secret-deploy-test',
    adminEmail: 'owner@example.com',
    ...overrides
  }, deps);
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${app.server.address().port}`;
  try {
    const cookie = await bootstrapLogin(baseUrl);
    return await fn({ ...app, baseUrl, cookie, dir });
  } finally {
    app.server.closeAllConnections?.();
    await new Promise((resolve) => app.server.close(resolve));
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function bootstrapLogin(baseUrl) {
  await fetch(`${baseUrl}/auth/bootstrap?token=${BOOT}`, { redirect: 'manual' });
  const res = await fetch(`${baseUrl}/auth/bootstrap`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: baseUrl },
    body: new URLSearchParams({ token: BOOT }).toString()
  });
  assert.equal(res.status, 303);
  return res.headers.get('set-cookie').split(';')[0];
}

function owner(srv, pathName, { method = 'GET', body } = {}) {
  return fetch(`${srv.baseUrl}${pathName}`, {
    method,
    headers: { Cookie: srv.cookie, Origin: srv.baseUrl, ...JSON_HEADERS },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

async function createKey(srv, label = 'my-org/my-site', ttlDays = 90) {
  const res = await owner(srv, '/api/deploy/keys', { method: 'POST', body: { label, ttlDays } });
  assert.equal(res.status, 201);
  return res.json();
}

function bearer(srv, key, pathName, { method = 'GET', body, headers = {} } = {}) {
  return fetch(`${srv.baseUrl}${pathName}`, {
    method,
    headers: { Authorization: `Bearer ${key}`, ...JSON_HEADERS, ...headers },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

function zipBody(files = { 'index.html': PAGE, 'css/site.css': 'body{margin:0}' }, extra = {}) {
  return { fileName: 'site.zip', dataBase64: createZip(files).toString('base64'), ...extra };
}

function clock(start = Date.parse('2026-12-01T00:00:00Z')) {
  const c = { t: start, now: () => c.t, advance: (ms) => { c.t += ms; } };
  return c;
}

function sign(secret, body) {
  return `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
}

// ---------------------------------------------------------------------------
// tar.gz reader
// ---------------------------------------------------------------------------

test('tar reader: strips <repo>-<sha>/, honours the subfolder, skips dotfiles and other files, reads pax paths', () => {
  const top = `my-site-${SHA}`;
  const longName = `${top}/site/${'deep/'.repeat(25)}page.html`;
  const entries = [
    { name: `${top}/`, type: '5' },
    { name: `${top}/README.md`, data: '# readme' },
    { name: `${top}/LICENSE`, data: 'MIT' },
    { name: `${top}/.gitignore`, data: 'node_modules' },
    { name: `${top}/.github/workflows/x.yml`, data: 'x' },
    { name: `${top}/site/index.html`, data: PAGE },
    { name: `${top}/site/app.js`, data: 'console.log(1)' },
    { name: `${top}/site/.env`, data: 'SECRET=1' },
    { name: `${top}/site/src/app.ts`, data: 'let x = 1' },
    { name: `${top}/link-outside`, type: '2', linkname: '/etc/passwd' },
    { name: 'PaxHeader', pax: longName, data: '<p>deep</p>' }
  ];
  const gz = makeTarGz(entries);
  // Publishing the whole repo would include the symlink at its root: refused.
  assert.throws(() => extractTarGz(gz), /Symbolic and hard links are not permitted: "link-outside"/);

  const whole = extractTarGz(makeTarGz(entries.filter((e) => e.type !== '2')));
  assert.ok(whole.files.has('README.md'));
  assert.ok(whole.files.has('site/index.html'));
  assert.ok(!whole.files.has('LICENSE'));
  assert.equal(whole.skipped.dotfiles, 3);

  const sub = extractTarGz(gz, { subfolder: 'site' });
  assert.deepEqual([...sub.files.keys()].sort(), ['app.js', `${'deep/'.repeat(25)}page.html`, 'index.html'].sort());
  assert.equal(sub.files.get('index.html').toString(), PAGE);
  assert.equal(sub.skipped.dotfiles, 1, '.env inside the subfolder is skipped');
  assert.equal(sub.skipped.extensions, 1, 'app.ts is skipped');
  assert.ok(sub.skipped.outside >= 2);

  assert.throws(() => extractTarGz(gz, { subfolder: 'nope' }), /No web files found in the "nope" folder/);
  assert.throws(() => extractTarGz(gz, { subfolder: '../x' }), /Subfolder must be/);
});

test('tar reader: rejects traversal, absolute paths, links in the published folder, oversize, too many files and corrupt headers', () => {
  const top = 'r-abc';
  assert.throws(() => extractTarGz(makeTarGz([{ name: `${top}/../../etc/passwd.txt`, data: 'x' }])), /Path traversal rejected/);
  assert.throws(() => extractTarGz(makeTarGz([{ name: '/etc/index.html', data: 'x' }])), /Absolute paths/);
  assert.throws(() => extractTarGz(makeTarGz([{ name: `${top}/a\\b.html`, data: 'x' }])), /Backslashes/);
  assert.throws(() => extractTarGz(makeTarGz([{ name: 'PaxHeader', pax: `${top}/../evil.html`, data: 'x' }])), /Path traversal rejected/);
  assert.throws(
    () => extractTarGz(makeTarGz([{ name: `${top}/index.html`, data: PAGE }, { name: `${top}/style.css`, type: '2', linkname: '/etc/passwd' }])),
    /Symbolic and hard links are not permitted/
  );
  assert.throws(
    () => extractTarGz(makeTarGz([{ name: `${top}/index.html`, data: PAGE }, { name: `${top}/copy.html`, type: '1', linkname: `${top}/index.html` }])),
    /Symbolic and hard links/
  );
  // A link outside the published subfolder is ignored, not fatal.
  const outside = extractTarGz(makeTarGz([{ name: `${top}/site/index.html`, data: PAGE }, { name: `${top}/docs/x.css`, type: '2', linkname: '/etc' }]), { subfolder: 'site' });
  assert.deepEqual([...outside.files.keys()], ['index.html']);

  // Too many files to publish.
  const many = Array.from({ length: 6 }, (_, i) => ({ name: `${top}/p${i}.html`, data: 'x' }));
  assert.throws(() => extractTarGz(makeTarGz(many), { maxFiles: 5 }), /more than 5 web files/);
  // Oversize: the gunzip stream is capped (a small gzip that inflates past the limit).
  const big = makeTarGz([{ name: `${top}/index.html`, data: Buffer.alloc(300 * 1024, 0x61) }]);
  assert.ok(big.length < 10 * 1024);
  assert.throws(() => extractTarGz(big, { maxUnpackedBytes: 200 * 1024 }), /maximum unpacked size/);
  // Corrupt header checksum and non-gzip input.
  const raw = zlib.gunzipSync(makeTarGz([{ name: `${top}/index.html`, data: PAGE }], { globalPax: false }));
  raw[10] ^= 0xff;
  assert.throws(() => extractTarGz(zlib.gzipSync(raw)), /checksum mismatch/);
  assert.throws(() => extractTarGz(Buffer.from('definitely not a gzip stream')), /not a gzip file|gzip data is corrupt/);
  // More than one top-level folder.
  assert.throws(() => extractTarGz(makeTarGz([{ name: 'a/index.html', data: 'x' }, { name: 'b/index.html', data: 'x' }])), /more than one top-level/);
});

// ---------------------------------------------------------------------------
// deploy keys
// ---------------------------------------------------------------------------

test('deploy info validation and snapshot summary', () => {
  assert.deepEqual(parseDeployInfo({ commit: SHA.toUpperCase(), ref: 'refs/heads/main', repo: 'my-org/my-site' }, 'label'),
    { commit: SHA, ref: 'main', repo: 'my-org/my-site' });
  assert.equal(parseDeployInfo({}, 'my-org/site').repo, 'my-org/site');
  assert.equal(deploySummary({ repo: 'o/r', commit: SHA, ref: 'main' }), 'Deployed from o/r@a1b2c3d (main)');
  assert.equal(deploySummary({ repo: 'o/r' }), 'Deployed from o/r');
  for (const bad of ['abc', 'g'.repeat(40), `${SHA}0`, 'a1b2c3d; rm -rf']) {
    assert.throws(() => parseDeployInfo({ commit: bad }), (e) => e.statusCode === 400 && /commit/.test(e.message), bad);
  }
  for (const bad of ['a b', '../x', 'x"y', 'a'.repeat(121)]) {
    assert.throws(() => parseDeployInfo({ ref: bad }), (e) => e.statusCode === 400 && /ref/.test(e.message), bad);
  }
  assert.throws(() => parseDeployInfo({ repo: 'no-slash' }), /owner\/name/);
});

test('deploy keys: owner-only lifecycle, shown once, hashed at rest, 5 active, expiry choices', async () => {
  await withServer({}, {}, async (srv) => {
    const created = await createKey(srv, 'my-org/my-site', 30);
    assert.match(created.key, /^ev_deploy_[A-Za-z0-9_-]{43}$/);
    assert.equal(created.record.label, 'my-org/my-site');
    assert.equal(created.record.active, true);
    const stored = await fs.readFile(path.join(srv.dir, '_meta', 'deploy-keys.json'), 'utf8');
    assert.ok(!stored.includes(created.key), 'the raw key is never stored');
    assert.ok(stored.includes(crypto.createHash('sha256').update(created.key).digest('hex')));

    const list = await (await owner(srv, '/api/deploy/keys')).json();
    assert.equal(list.keys.length, 1);
    assert.equal(list.keys[0].hash, undefined);
    assert.equal(JSON.stringify(list).includes(created.key), false);

    for (const ttlDays of [7, 31, 0, 'x']) {
      assert.equal((await owner(srv, '/api/deploy/keys', { method: 'POST', body: { label: 'a/b', ttlDays } })).status, 400, `ttl ${ttlDays}`);
    }
    for (const label of ['', ' ', '<script>', '-leading', 'x'.repeat(101)]) {
      assert.equal((await owner(srv, '/api/deploy/keys', { method: 'POST', body: { label, ttlDays: 90 } })).status, 400, `label ${label}`);
    }
    for (const ttl of [90, 180, 365, 365]) await createKey(srv, 'org/other', ttl);
    const sixth = await owner(srv, '/api/deploy/keys', { method: 'POST', body: { label: 'org/six', ttlDays: 90 } });
    assert.equal(sixth.status, 400);
    assert.match((await sixth.json()).error, /at most 5 active deploy keys/);

    // Agent tokens can't manage deploy keys; deploy keys can't mint any token.
    const agent = await (await owner(srv, '/api/agent/tokens', { method: 'POST', body: { label: 'bot', ttlDays: 7 } })).json();
    assert.equal((await bearer(srv, agent.token, '/api/deploy/keys', { method: 'POST', body: { label: 'a/b', ttlDays: 90 } })).status, 403);
    assert.equal((await bearer(srv, agent.token, '/api/deploy')).status, 403);
    assert.equal((await bearer(srv, created.key, '/api/deploy/keys', { method: 'POST', body: { label: 'a/b', ttlDays: 90 } })).status, 403);
    assert.equal((await bearer(srv, created.key, '/api/agent/tokens', { method: 'POST', body: { label: 'x', ttlDays: 7 } })).status, 403);

    // Revoke frees a slot and kills the key at once.
    assert.equal((await owner(srv, `/api/deploy/keys/${created.record.id}`, { method: 'DELETE' })).status, 200);
    const after = await bearer(srv, created.key, '/api/site/versions');
    assert.equal(after.status, 401);
    const body = await after.json();
    assert.equal(body.code, 'unauthorized');
    assert.ok(Array.isArray(body.errors));
    assert.equal((await owner(srv, '/api/deploy/keys/dk_nope', { method: 'DELETE' })).status, 404);
    await createKey(srv, 'org/six', 90);
  });
});

test('deploy keys: only POST /api/site/upload and GET /api/site/versions; every other route family is 403', async () => {
  await withServer({ dataEnabled: false }, {}, async (srv) => {
    const { key } = await createKey(srv);
    const ok = await bearer(srv, key, '/api/site/versions');
    assert.equal(ok.status, 200);
    assert.ok(Array.isArray((await ok.json()).versions));

    const denied = [
      ['GET', '/api/site'],
      ['PUT', '/api/site/file', { path: 'index.html', content: PAGE }],
      ['DELETE', '/api/site/file?path=a.css'],
      ['POST', '/api/site/reset', {}],
      ['GET', '/api/site/export?format=zip'],
      ['POST', '/api/site/versions/abc/restore', {}],
      ['POST', '/api/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' }],
      ['GET', '/api/mcp'],
      ['GET', '/api/share'],
      ['POST', '/api/share/links', { label: 'x', ttlDays: 7 }],
      ['GET', '/api/agent/tokens'],
      ['POST', '/api/agent/tokens', { label: 'x', ttlDays: 7 }],
      ['DELETE', '/api/agent/tokens/tok_x'],
      ['GET', '/api/deploy'],
      ['GET', '/api/deploy/keys'],
      ['POST', '/api/deploy/keys', { label: 'a/b', ttlDays: 90 }],
      ['DELETE', '/api/deploy/keys/dk_x'],
      ['PUT', '/api/deploy/watch', { repo: 'a/b' }],
      ['POST', '/api/deploy/watch/secret', {}],
      ['GET', '/api/users'],
      ['POST', '/api/users', { email: 'x@example.com' }],
      ['GET', '/api/data'],
      ['GET', '/api/data/export'],
      ['POST', '/api/vibe', { prompt: 'hi' }],
      ['GET', '/api/posture'],
      ['GET', '/api/agent-guide'],
      ['GET', '/api/owner'],
      ['POST', '/api/owner/claim', { email: 'a@example.com' }],
      ['GET', '/api/carbon/templates'],
      ['POST', '/api/carbon/validate', { html: PAGE }],
      ['GET', '/api/nope']
    ];
    for (const [method, p, body] of denied) {
      const res = await bearer(srv, key, p, { method, body });
      assert.equal(res.status, 403, `${method} ${p}`);
      const json = await res.json();
      assert.equal(json.code, 'forbidden', `${method} ${p}`);
      assert.ok(Array.isArray(json.errors));
    }

    // Single assets (not a whole site) are refused, without spending the rate limit.
    const asset = await bearer(srv, key, '/api/site/upload', { method: 'POST', body: { fileName: 'logo.png', dataBase64: 'AAAA' } });
    assert.equal(asset.status, 400);
    assert.match((await asset.json()).error, /\.zip bundle or a single \.html/);
    const res = await bearer(srv, key, '/api/site/upload', { method: 'POST', body: zipBody() });
    assert.equal(res.status, 200, await res.clone().text());
  });
});

test('deploy keys: labelled snapshots, expiry, per-key and daily rate limits with Retry-After', async () => {
  const c = clock();
  await withServer({}, { now: c.now }, async (srv) => {
    const { key, record } = await createKey(srv, 'my-org/my-site', 30);

    const bad = await bearer(srv, key, '/api/site/upload', { method: 'POST', body: zipBody(undefined, { commit: 'xyz' }) });
    assert.equal(bad.status, 400);
    const badJson = await bad.json();
    assert.equal(badJson.ok, false);
    assert.equal(badJson.code, 'invalid_bundle');
    assert.match(badJson.errors[0].message, /commit/);

    const res = await bearer(srv, key, '/api/site/upload', {
      method: 'POST',
      body: zipBody(undefined, { commit: SHA, ref: 'refs/heads/main', repo: 'my-org/my-site' })
    });
    assert.equal(res.status, 200);
    const out = await res.json();
    assert.equal(out.ok, true);
    assert.equal(out.summary, 'Deployed from my-org/my-site@a1b2c3d (main)');
    assert.equal(out.files, 2);
    assert.deepEqual(out.deploy, { via: 'deploy-key', repo: 'my-org/my-site', commit: SHA, ref: 'main' });

    const versions = await (await bearer(srv, key, '/api/site/versions')).json();
    assert.equal(versions.versions[0].summary, 'Deployed from my-org/my-site@a1b2c3d (main)');
    assert.equal(versions.versions[0].source, 'deploy-key');
    assert.equal(versions.versions[0].deploy.commit, SHA);
    assert.equal((await fetch(`${srv.baseUrl}/site/index.html`, { headers: { Cookie: srv.cookie } })).status, 200);

    // Second deploy within a minute: 429 + Retry-After.
    c.advance(20 * 1000);
    const limited = await bearer(srv, key, '/api/site/upload', { method: 'POST', body: zipBody() });
    assert.equal(limited.status, 429);
    assert.equal(limited.headers.get('retry-after'), '40');
    const lj = await limited.json();
    assert.equal(lj.code, 'rate_limited');
    assert.equal(lj.retryAfterSec, 40);

    // After a minute it works; without repo/commit the key's label names the snapshot.
    c.advance(41 * 1000);
    const again = await bearer(srv, key, '/api/site/upload', { method: 'POST', body: { fileName: 'page.html', dataBase64: Buffer.from(PAGE).toString('base64') } });
    assert.equal(again.status, 200);
    assert.equal((await again.json()).summary, 'Deployed from my-org/my-site');
    const list = await (await owner(srv, '/api/deploy/keys')).json();
    assert.ok(list.keys.find((k) => k.id === record.id).lastDeployAt);

    // Daily cap across the deployment.
    await srv.storage.updateDeployLog((log) => ({
      entries: Array.from({ length: DEPLOY_DAILY_LIMIT }, (_, i) => ({ at: c.t - 3600 * 1000 + i, by: 'other' })),
      lastBy: log.lastBy
    }));
    c.advance(61 * 1000);
    const daily = await bearer(srv, key, '/api/site/upload', { method: 'POST', body: zipBody() });
    assert.equal(daily.status, 429);
    assert.match((await daily.json()).error, /30 deploys a day/);
    assert.ok(Number(daily.headers.get('retry-after')) > 22 * 3600);

    // Expiry: 30 days later the key no longer authenticates.
    c.advance(31 * 24 * 3600 * 1000);
    assert.equal((await bearer(srv, key, '/api/site/versions')).status, 401);
    const listed = await (await owner(srv, '/api/deploy/keys')).json();
    assert.equal(listed.keys.find((k) => k.id === record.id).active, false);
  });
});

test('deploy keys: Carbon enforce failures return 422 with a stable errors[] report and save nothing', async () => {
  await withServer({ designSystem: 'carbon', designEnforcement: 'enforce' }, {}, async (srv) => {
    const { key } = await createKey(srv);
    const before = (await (await bearer(srv, key, '/api/site/versions')).json()).versions.length;
    const plain = '<!doctype html><html lang="en"><head><title>x</title></head><body><button>Go</button><input></body></html>';
    const res = await bearer(srv, key, '/api/site/upload', { method: 'POST', body: zipBody({ 'index.html': plain }, { commit: SHA }) });
    assert.equal(res.status, 422);
    const json = await res.json();
    assert.equal(json.ok, false);
    assert.equal(json.code, 'carbon_check_failed');
    assert.match(json.error, /Nothing was saved/);
    assert.ok(json.errors.length > 0);
    for (const e of json.errors) {
      assert.deepEqual(Object.keys(e).sort(), ['fix', 'line', 'message', 'path', 'rule']);
      assert.equal(e.path, 'index.html');
      assert.equal(typeof e.line, 'number');
    }
    assert.ok(Array.isArray(json.warnings));
    assert.equal(json.designReport.errors, json.errors.length);
    const after = (await (await bearer(srv, key, '/api/site/versions')).json()).versions.length;
    assert.equal(after, before, 'nothing was saved');
  });
});

// ---------------------------------------------------------------------------
// public-repo webhook
// ---------------------------------------------------------------------------

function githubMock({ privateRepo = false, tarball } = {}) {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    const u = new URL(String(url));
    if (u.hostname === 'api.github.com') {
      if (u.pathname === '/repos/octo/site') {
        return new Response(JSON.stringify({ full_name: 'octo/site', private: privateRepo, visibility: privateRepo ? 'private' : 'public' }), { status: privateRepo ? 404 : 200 });
      }
      if (u.pathname === '/repos/octo/site/branches/main') return new Response('{}', { status: 200 });
      return new Response('{}', { status: 404 });
    }
    if (u.hostname === 'codeload.github.com') {
      return new Response(tarball, { status: 200, headers: { 'content-length': String(tarball.length) } });
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  return { fetchImpl, calls };
}

function pushPayload(overrides = {}) {
  return JSON.stringify({ ref: 'refs/heads/main', after: SHA, deleted: false, repository: { full_name: 'octo/site' }, ...overrides });
}

function hook(srv, body, { event = 'push', secret, signature, delivery = 'delivery-1' } = {}) {
  return fetch(`${srv.baseUrl}/api/hooks/github`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-GitHub-Event': event,
      'X-GitHub-Delivery': delivery,
      ...(signature !== undefined ? { 'X-Hub-Signature-256': signature } : secret ? { 'X-Hub-Signature-256': sign(secret, body) } : {})
    },
    body
  });
}

test('webhook: public-repo check, signature, ping, ignored events and branches, pinned tarball deploy, rate limit, rotation', async () => {
  const tarball = makeTarGz([
    { name: `site-${SHA}/README.md`, data: '# hi' },
    { name: `site-${SHA}/public/index.html`, data: PAGE },
    { name: `site-${SHA}/public/.env`, data: 'X=1' },
    { name: `site-${SHA}/public/app.css`, data: 'body{margin:0}' }
  ]);
  const gh = githubMock({ tarball });
  const c = clock();
  await withServer({}, { fetchImpl: gh.fetchImpl, now: c.now }, async (srv) => {
    assert.equal((await hook(srv, pushPayload(), { secret: 'x' })).status, 404, 'nothing watched yet');

    for (const repo of ['nope', 'a/b/c', '../x']) {
      assert.equal((await owner(srv, '/api/deploy/watch', { method: 'PUT', body: { repo, branch: 'main' } })).status, 400, repo);
    }
    const set = await owner(srv, '/api/deploy/watch', { method: 'PUT', body: { repo: 'https://github.com/octo/site.git', branch: 'main', subfolder: 'public', note: 'docs site' } });
    assert.equal(set.status, 200);
    const setJson = await set.json();
    assert.equal(setJson.watch.repo, 'octo/site');
    assert.equal(setJson.watch.subfolder, 'public');
    assert.match(setJson.hookUrl, /\/api\/hooks\/github$/);
    const secret = setJson.watch.secret;
    assert.ok(secret && secret.length >= 40);
    assert.equal((await (await owner(srv, '/api/deploy/watch')).json()).watch.secret, undefined, 'the secret is shown once');

    const body = pushPayload();
    assert.equal((await hook(srv, body, {})).status, 401, 'missing signature');
    assert.equal((await hook(srv, body, { signature: sign('wrong', body) })).status, 401, 'bad signature');
    assert.equal((await hook(srv, body, { signature: 'sha256=zz' })).status, 401);
    const ping = await hook(srv, '{"zen":"hi"}', { event: 'ping', secret });
    assert.equal(ping.status, 200);
    assert.equal((await ping.json()).pong, true);
    const issue = await hook(srv, '{}', { event: 'issues', secret });
    assert.equal(issue.status, 202);
    assert.equal((await issue.json()).ignored, true);
    const otherBranch = pushPayload({ ref: 'refs/heads/dev' });
    const ob = await hook(srv, otherBranch, { secret });
    assert.equal(ob.status, 202);
    assert.match((await ob.json()).reason, /refs\/heads\/main/);
    const otherRepo = pushPayload({ repository: { full_name: 'evil/site' } });
    assert.equal((await (await hook(srv, otherRepo, { secret })).json()).ignored, true);
    const deleted = pushPayload({ deleted: true, after: '0'.repeat(40) });
    assert.equal((await (await hook(srv, deleted, { secret })).json()).ignored, true);
    assert.equal(gh.calls.filter((u) => u.includes('codeload')).length, 0, 'nothing downloaded so far');

    const res = await hook(srv, body, { secret, delivery: 'd-push-1' });
    assert.equal(res.status, 202, await res.clone().text());
    const out = await res.json();
    assert.equal(out.accepted, true);
    assert.equal(out.commit, SHA);
    await srv.deploy.idle();
    const dl = gh.calls.filter((u) => u.includes('codeload'));
    assert.deepEqual(dl, [`https://codeload.github.com/octo/site/tar.gz/${SHA}`], 'pinned to the pushed sha, never the branch');
    const live = await fetch(`${srv.baseUrl}/site/app.css`, { headers: { Cookie: srv.cookie } });
    assert.equal(await live.text(), 'body{margin:0}');
    const versions = await (await owner(srv, '/api/site/versions')).json();
    assert.equal(versions.versions[0].source, 'repo-webhook');
    assert.equal(versions.versions[0].summary, `Deployed from octo/site@${SHA.slice(0, 7)} (main)`);
    assert.equal(versions.versions[0].deploy.via, 'github-webhook');
    const status = await (await owner(srv, '/api/deploy/watch')).json();
    assert.equal(status.watch.lastDelivery.ok, true);
    assert.equal(status.watch.lastDelivery.status, 'deployed');
    assert.equal(status.watch.lastDelivery.files, 2);
    assert.equal(status.watch.lastDelivery.commit, SHA);
    assert.equal(status.watch.lastDelivery.deliveryId, 'd-push-1');

    // Duplicates: a redelivery (same X-GitHub-Delivery) or the same commit again: 200, no download, no quota.
    const usageBefore = (await (await owner(srv, '/api/deploy')).json()).usage.last24h;
    c.advance(120000);
    const redelivered = await hook(srv, body, { secret, delivery: 'd-push-1' });
    assert.equal(redelivered.status, 200);
    assert.equal((await redelivered.json()).reason, 'duplicate_delivery');
    const samesha = await hook(srv, body, { secret, delivery: 'd-push-2' });
    assert.equal(samesha.status, 200);
    const sameJson = await samesha.json();
    assert.equal(sameJson.duplicate, true);
    assert.equal(sameJson.reason, 'already_deployed');
    await srv.deploy.idle();
    assert.equal(gh.calls.filter((u) => u.includes('codeload')).length, 1, 'duplicates never download');
    assert.equal((await (await owner(srv, '/api/deploy')).json()).usage.last24h, usageBefore, 'duplicates use no quota');
    const recent = JSON.parse(await fs.readFile(path.join(srv.dir, '_meta', 'repo-watch.json'), 'utf8')).recentDeliveries;
    assert.deepEqual(recent, ['d-push-1', 'd-push-2'], 'delivery ids are persisted');

    // Rate limit: one webhook deploy a minute. The reply is still 202; the failure is recorded.
    const SHA2 = 'b'.repeat(40);
    assert.equal((await hook(srv, pushPayload({ after: SHA2 }), { secret, delivery: 'd-push-3' })).status, 202);
    await srv.deploy.idle();
    c.advance(5000);
    const limited = await hook(srv, pushPayload({ after: 'c'.repeat(40) }), { secret, delivery: 'd-push-4' });
    assert.equal(limited.status, 202);
    await srv.deploy.idle();
    const limitedStatus = (await (await owner(srv, '/api/deploy/watch')).json()).watch.lastDelivery;
    assert.equal(limitedStatus.status, 'failed');
    assert.equal(limitedStatus.httpStatus, 429);
    assert.match(limitedStatus.error, /one deploy a minute/);

    // Regenerating rotates the secret: the old one stops working.
    const regen = await (await owner(srv, '/api/deploy/watch/secret', { method: 'POST', body: {} })).json();
    assert.notEqual(regen.watch.secret, secret);
    assert.equal((await hook(srv, '{}', { event: 'ping', secret })).status, 401);
    assert.equal((await hook(srv, '{}', { event: 'ping', secret: regen.watch.secret })).status, 200);
    assert.equal((await fs.readFile(path.join(srv.dir, '_meta', 'repo-watch.json'), 'utf8')).includes(regen.watch.secret), false, 'never in _meta as it is');

    // Agent tokens can't touch the watch; stopping it disables the hook.
    const agent = await (await owner(srv, '/api/agent/tokens', { method: 'POST', body: { label: 'bot', ttlDays: 7 } })).json();
    assert.equal((await bearer(srv, agent.token, '/api/deploy/watch', { method: 'PUT', body: { repo: 'octo/site' } })).status, 403);
    assert.equal((await owner(srv, '/api/deploy/watch', { method: 'DELETE' })).status, 200);
    assert.equal((await hook(srv, '{}', { event: 'ping', secret: regen.watch.secret })).status, 404);
  });
});

test('webhook secret: whoever reads the bucket, as the public site may, can not use it; one kept as it is gets encrypted at the next start', async () => {
  const gh = githubMock({ tarball: makeTarGz([{ name: `site-${SHA}/index.html`, data: PAGE }]) });
  await withServer({ shareSecret: 'what-the-site-app-has' }, { fetchImpl: gh.fetchImpl }, async (srv) => { // pragma: allowlist secret
    const file = path.join(srv.dir, '_meta', 'repo-watch.json');
    const watch = () => owner(srv, '/api/deploy/watch', { method: 'PUT', body: { repo: 'octo/site', branch: 'main' } }).then((r) => r.json());
    const { secret } = (await watch()).watch;
    const inBucket = async () => JSON.parse(await fs.readFile(file, 'utf8'));
    const stored = await inBucket();
    for (const form of [secret, Buffer.from(secret).toString('base64'), Buffer.from(secret).toString('hex')]) assert.equal(JSON.stringify(stored).includes(form), false);
    assert.equal((await hook(srv, '{}', { event: 'ping', secret })).status, 200);
    // Every saved change keeps it that way, and a large push from GitHub is taken.
    const large = pushPayload({ commits: [{ message: 'x'.repeat(3_000_000) }] });
    assert.equal((await hook(srv, large, { secret })).status, 202);
    await srv.deploy.idle();
    assert.equal((await fs.readFile(file, 'utf8')).includes(secret), false);

    // From a version that kept it as it was.
    const { sealed, ...rest } = await inBucket();
    assert.ok(sealed);
    await fs.writeFile(file, JSON.stringify({ ...rest, secret }));
    await fs.rm(path.join(srv.dir, '_meta', 'deploy-log.json')); // where it's noted that this was done
    const again = createApp({ ...srv.config }, { fetchImpl: gh.fetchImpl });
    await again.deploy.sealStoredSecret();
    assert.equal((await fs.readFile(file, 'utf8')).includes(secret), false);
    assert.equal((await hook(srv, '{}', { event: 'ping', secret })).status, 200);

    // After that a secret kept as it is isn't one the studio saved: refused, also by a studio that starts later.
    const planted = 'a-secret-someone-else-put-there'; // pragma: allowlist secret
    const good = await inBucket();
    for (const [doc, real] of [[{ ...good, secret: planted }, 200], [{ ...rest, secret: planted }, 503]]) {
      await fs.writeFile(file, JSON.stringify(doc));
      for (const deploy of [srv.deploy, createApp({ ...srv.config }, { fetchImpl: gh.fetchImpl }).deploy]) {
        const ping = Buffer.from('{}');
        const ask = async (by) => (await deploy.handleGithubHook({ rawBody: ping, event: 'ping', signature: sign(by, ping) })).status;
        assert.notEqual(await ask(planted), 200);
        assert.equal(await ask(secret), real);
        await deploy.sealStoredSecret();
        assert.notEqual(await ask(planted), 200);
        assert.equal(await ask(secret), real);
      }
      assert.equal((await fs.readFile(file, 'utf8')).includes(planted), false);
    }
    await fs.writeFile(file, JSON.stringify(good));

    // Another SESSION_SECRET: it can't be read, and everything says what to do.
    const other = createApp({ ...srv.config, sessionSecret: 'another-session-secret' }, { fetchImpl: gh.fetchImpl }); // pragma: allowlist secret
    await other.deploy.sealStoredSecret();
    const body = Buffer.from('{}');
    const refused = await other.deploy.handleGithubHook({ rawBody: body, event: 'ping', signature: sign(secret, body) });
    assert.deepEqual([refused.status, refused.body.code], [503, 'reconnect']);
    assert.match(refused.body.error, /connect the repo again/i);
    assert.equal((await other.deploy.getWatch()).reconnect, true);
    const back = await other.deploy.setWatch({ repo: 'octo/site', branch: 'main' });
    assert.equal(back.secretShown, true);
    assert.equal(back.watch.reconnect, undefined);
    assert.equal((await other.deploy.handleGithubHook({ rawBody: body, event: 'ping', signature: sign(back.watch.secret, body) })).status, 200);
  });
});

test('webhook secret: a studio that never had one kept as it is takes none later either', async () => {
  const gh = githubMock({});
  const planted = 'a-secret-someone-else-put-there'; // pragma: allowlist secret
  const ping = Buffer.from('{}');
  for (const before of ['started', 'connected']) {
    await withServer({}, { fetchImpl: gh.fetchImpl }, async (srv) => {
      const file = path.join(srv.dir, '_meta', 'repo-watch.json');
      const next = () => createApp({ ...srv.config }, { fetchImpl: gh.fetchImpl }).deploy;
      if (before === 'started') await srv.deploy.sealStoredSecret(); // at start, with no repo to watch
      else await srv.deploy.setWatch({ repo: 'octo/site', branch: 'main' });
      await fs.writeFile(file, JSON.stringify({ repo: 'octo/site', branch: 'main', secret: planted }));
      for (const deploy of [srv.deploy, next()]) {
        await deploy.sealStoredSecret();
        const answer = await deploy.handleGithubHook({ rawBody: ping, event: 'ping', signature: sign(planted, ping) });
        assert.deepEqual([before, answer.status, answer.body.code], [before, 503, 'reconnect']);
      }
    });
  }
});

test('SESSION_SECRET is for the studio alone: the site app is never given it', async () => {
  const tf = await fs.readFile(new URL('../../solutions/quickstart/main.tf', import.meta.url), 'utf8');
  const app = (name) => tf.slice(tf.indexOf(`resource "ibm_code_engine_app" "${name}"`)).split(/\n}\n/)[0];
  assert.match(app('studio'), /"SESSION_SECRET"/);
  const site = app('site').replace(/#.*$/gm, '');
  assert.match(site, /"SHARE_SECRET"/);
  assert.doesNotMatch(site, /SESSION_SECRET|session_secret|secret_full_reference/);
});

test('webhook: private repos are refused at setup; Carbon failures and bad tarballs are reported as JSON', async () => {
  const priv = githubMock({ privateRepo: true, tarball: Buffer.alloc(0) });
  await withServer({}, { fetchImpl: priv.fetchImpl }, async (srv) => {
    const res = await owner(srv, '/api/deploy/watch', { method: 'PUT', body: { repo: 'octo/site', branch: 'main' } });
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /Private repos can't be watched: use the GitHub Actions workflow/);
  });

  const evil = makeTarGz([{ name: `site-${SHA}/index.html`, data: PAGE }, { name: `site-${SHA}/../../x.html`, data: 'x' }]);
  const gh = githubMock({ tarball: evil });
  await withServer({}, { fetchImpl: gh.fetchImpl }, async (srv) => {
    const { watch } = await (await owner(srv, '/api/deploy/watch', { method: 'PUT', body: { repo: 'octo/site', branch: 'main' } })).json();
    const res = await hook(srv, pushPayload(), { secret: watch.secret });
    assert.equal(res.status, 202, 'accepted before the download');
    await srv.deploy.idle();
    const status = await (await owner(srv, '/api/deploy/watch')).json();
    assert.equal(status.watch.lastDelivery.ok, false);
    assert.equal(status.watch.lastDelivery.status, 'failed');
    assert.equal(status.watch.lastDelivery.httpStatus, 400);
    assert.match(status.watch.lastDelivery.error, /Path traversal rejected/);
  });

  const carbonBad = makeTarGz([{ name: `site-${SHA}/index.html`, data: '<!doctype html><html lang="en"><head><title>x</title></head><body><button>x</button></body></html>' }]);
  const gh2 = githubMock({ tarball: carbonBad });
  await withServer({ designSystem: 'carbon', designEnforcement: 'enforce' }, { fetchImpl: gh2.fetchImpl }, async (srv) => {
    const { watch } = await (await owner(srv, '/api/deploy/watch', { method: 'PUT', body: { repo: 'octo/site', branch: 'main' } })).json();
    const res = await hook(srv, pushPayload(), { secret: watch.secret });
    assert.equal(res.status, 202);
    await srv.deploy.idle();
    const last = (await (await owner(srv, '/api/deploy/watch')).json()).watch.lastDelivery;
    assert.equal(last.status, 'failed');
    assert.equal(last.httpStatus, 422);
    assert.equal(last.code, 'carbon_check_failed');
  });
});

// ---------------------------------------------------------------------------
// templates
// ---------------------------------------------------------------------------

test('workflow template: rendered with the studio URL, SHA-pinned, secret via env, and the shipped example matches', async () => {
  await withServer({}, {}, async (srv) => {
    const res = await owner(srv, '/api/deploy');
    assert.equal(res.status, 200);
    const info = await res.json();
    assert.equal(info.studioUrl, srv.baseUrl);
    assert.equal(info.uploadUrl, `${srv.baseUrl}/api/site/upload`);
    assert.equal(info.hookUrl, `${srv.baseUrl}/api/hooks/github`);
    assert.match(info.workflowYaml, new RegExp(`CLUBHOUSE_URL: ${srv.baseUrl.replace(/[.]/g, '\\.')}\\n`));
    assert.match(info.curlSnippet, new RegExp(`CLUBHOUSE_URL="${srv.baseUrl.replace(/[.]/g, '\\.')}"`));
    assert.deepEqual(info.keys, []);
    assert.equal(info.watch, null);
  });

  const yml = buildWorkflowYaml('https://studio.example.com/');
  assert.match(yml, /CLUBHOUSE_URL: https:\/\/studio\.example\.com\n/);
  assert.match(yml, /\non:\n {2}push:\n {4}branches: \[main\]\n {2}workflow_dispatch:\n/);
  assert.match(yml, /\npermissions:\n {2}contents: read\n/);
  assert.match(yml, /OUTPUT_DIR: \.\n/);
  assert.match(yml, /# - run: npm ci && npm run build/);
  assert.match(yml, /zip -r -q/);
  assert.match(yml, /-x '\.\*' '\*\/\.\*' '\.git\/\*' '\.github\/\*' 'node_modules\/\*'/);
  assert.match(yml, /base64 -w0 "\$RUNNER_TEMP\/site\.zip" > "\$RUNNER_TEMP\/site\.b64"/);
  assert.match(yml, /--rawfile data/);
  assert.match(yml, /--data-binary "@\$RUNNER_TEMP\/body\.json"/);
  assert.match(yml, /CLUBHOUSE_DEPLOY_KEY: \$\{\{ secrets\.CLUBHOUSE_DEPLOY_KEY \}\}/);
  assert.match(yml, /Authorization: Bearer \$CLUBHOUSE_DEPLOY_KEY/);
  assert.match(yml, /--fail-with-body/);
  assert.match(yml, /"422"[\s\S]*\.errors\[\]/);
  assert.match(yml, /Settings > Secrets and variables > Actions/);
  // Every action is pinned by full commit SHA, using the same pins as this repo's CI.
  const ci = await fs.readFile(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const uses = [...yml.matchAll(/uses: ([^\s@]+)@(\S+)/g)];
  assert.ok(uses.length >= 2);
  for (const [, action, ref] of uses) {
    assert.match(ref, /^[0-9a-f]{40}$/, action);
    assert.ok(ci.includes(`${action}@${ref}`), `${action} pin matches ci.yml`);
  }
  assert.ok(!yml.includes('${{ secrets.CLUBHOUSE_DEPLOY_KEY }}"'), 'the secret is never interpolated into the script');
  assert.equal(buildWorkflowYaml('javascript:alert(1)').includes('javascript:'), false);

  const example = await fs.readFile(new URL('../../examples/github-actions/deploy-to-clubhouse.yml', import.meta.url), 'utf8');
  assert.equal(example, buildWorkflowYaml(EXAMPLE_STUDIO_URL), 'examples/github-actions/deploy-to-clubhouse.yml matches the template');

  const curl = buildCurlSnippet('https://studio.example.com');
  assert.match(curl, /--fail-with-body/);
  assert.match(curl, /--data-binary @\/tmp\/body\.json/);
  assert.match(curl, /GitLab/);
  assert.match(curl, /Bitbucket/);
});

test('agent guides, llms.txt and the Bob skill explain Deploy from a repo and the deploy-key scope', async () => {
  const { buildAgentGuideMarkdown, buildBobSkillMarkdown, buildLlmsTxt } = await import('../src/agent-guide.js');
  const config = { shareMode: 'link', designSystem: 'none' };
  for (const text of [buildAgentGuideMarkdown(config, 'https://studio.example'), buildBobSkillMarkdown(config, 'https://studio.example'), buildLlmsTxt(config, 'https://studio.example')]) {
    assert.match(text, /## Deploy from a repo/);
    assert.match(text, /Connect a repo/);
    assert.match(text, /POST https:\/\/studio\.example\/api\/site\/upload/);
    assert.match(text, /https:\/\/studio\.example\/api\/hooks\/github/);
    assert.match(text, /replaces the whole site/);
    assert.match(text, /422/);
  }
  const repoDoc = await fs.readFile(new URL('../../docs/deploy-from-repo.md', import.meta.url), 'utf8');
  for (const s of ['Settings → Secrets and variables → Actions', 'codeload.github.com', 'X-Hub-Signature-256', '100 files', '15 MB', 'last 15', '30 a day', 'stored encrypted']) {
    assert.ok(repoDoc.includes(s), `docs/deploy-from-repo.md mentions ${s}`);
  }
});

test('a deploy that is saved but not all live yet says so in its code', async () => {
  const { deployErrorBody } = await import('../src/deploy.js');
  const { status, body } = deployErrorBody(Object.assign(new Error('Saved as a new version.'), { statusCode: 503, expose: true, code: 'saved_not_live' }));
  assert.deepEqual([status, body.code], [503, 'saved_not_live']);
});
