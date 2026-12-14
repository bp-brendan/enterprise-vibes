import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import {
  checkPreviewUrl,
  createUrlPreviewer,
  decodePng,
  isBlockedAddress,
  normalizeIcon,
  parseHead,
  PreviewError,
  resizeToPng,
  resolvePublic,
  tidyTitle
} from '../src/urlPreview.js';
import { fakeIamService, PROD_ENV, startServer } from './helpers.js';

/** A solid RGBA PNG of w×h, uncompressed enough to be big when w is big. */
function makePng(w, h, level = 0) {
  const rows = [];
  for (let y = 0; y < h; y += 1) {
    const row = Buffer.alloc(1 + w * 4);
    for (let x = 0; x < w; x += 1) row.set([(x * 7) & 255, (y * 13) & 255, (x ^ y) & 255, 255], 1 + x * 4);
    rows.push(row);
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b) => {
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (t, d) => {
    const l = Buffer.alloc(4);
    l.writeUInt32BE(d.length);
    const td = Buffer.concat([Buffer.from(t), d]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([l, td, c]);
  };
  const hdr = Buffer.alloc(13);
  hdr.writeUInt32BE(w, 0);
  hdr.writeUInt32BE(h, 4);
  hdr[8] = 8;
  hdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', hdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows), { level })), chunk('IEND', Buffer.alloc(0))]);
}

test('isBlockedAddress refuses private, loopback, link-local, CGNAT, metadata and their IPv6 forms', () => {
  for (const ip of [
    '127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '100.127.255.254',
    '0.0.0.0', '255.255.255.255', '224.0.0.1', '198.18.0.1', '192.0.0.170',
    '::', '::1', 'fe80::1', 'fc00::1', 'fd00:ec2::254', 'ff02::1', '::ffff:127.0.0.1', '::ffff:169.254.169.254', '::ffff:a9fe:a9fe',
    '64:ff9b::a9fe:a9fe', '64:ff9b::10.0.0.1', '2002:7f00:1::', '2001:db8::1', '2001::1', 'fe80::1%lo0', 'not-an-ip'
  ]) assert.equal(isBlockedAddress(ip), true, ip);
  for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '100.128.0.1', '2606:4700:4700::1111', '::ffff:8.8.8.8', '64:ff9b::808:808']) {
    assert.equal(isBlockedAddress(ip), false, ip);
  }
});

test('checkPreviewUrl allows https on 443 only, without credentials or internal names', () => {
  assert.equal(checkPreviewUrl('https://example.com/a#x').href, 'https://example.com/a');
  assert.equal(checkPreviewUrl('https://example.com:443/').href, 'https://example.com/');
  for (const bad of [
    'http://example.com', 'ftp://example.com', 'file:///etc/passwd', 'javascript:alert(1)', 'https://user:pw@example.com', // pragma: allowlist secret
    'https://example.com:8443/', 'https://127.0.0.1/', 'https://[::1]/', 'https://169.254.169.254/latest/meta-data',
    'https://[::ffff:169.254.169.254]/', 'https://localhost/', 'https://intranet/', 'https://printer.local/', 'https://metadata.google.internal/', 'not a url'
  ]) assert.throws(() => checkPreviewUrl(bad), (e) => e instanceof PreviewError && e.blocked, bad);
});

test('resolvePublic refuses a name with any private address (DNS rebinding) and pins the first public one', async () => {
  await assert.rejects(resolvePublic('evil.example', async () => [{ address: '10.0.0.5', family: 4 }]), /private/);
  await assert.rejects(resolvePublic('mixed.example', async () => [{ address: '93.184.216.34', family: 4 }, { address: '169.254.169.254', family: 4 }]), /private/);
  await assert.rejects(resolvePublic('v6.example', async () => [{ address: '::1', family: 6 }]), /private/);
  await assert.rejects(resolvePublic('none.example', async () => { throw new Error('ENOTFOUND'); }), /didn’t resolve/);
  assert.deepEqual(await resolvePublic('ok.example', async () => [{ address: '93.184.216.34', family: 4 }]), { address: '93.184.216.34', family: 4 });
});

test('parseHead reads og tags, title, description, theme-color and icons; skips SVG and the body', () => {
  const html = `<html><head><title>Acme Billing | Sign in</title>
    <meta name="description" content="Pay &amp; track invoices for every team, with exports, approvals and a very long tail of words that keeps going past the limit">
    <meta name="theme-color" content="#0F62FE">
    <link rel="icon" type="image/svg+xml" href="/i.svg">
    <link rel="icon" sizes="32x32" href="/fav-32.png">
    <link rel="apple-touch-icon" href="https://cdn.acme.example/touch.png">
    <link rel="icon" href="http://insecure.example/i.png">
    </head><body><meta property="og:site_name" content="Body tag"></body></html>`;
  const m = parseHead(html, new URL('https://billing.acme.example/login'));
  assert.equal(m.name, 'Acme Billing');
  assert.ok(m.description.length <= 100 && m.description.startsWith('Pay & track'));
  assert.equal(m.themeColor, '#0f62fe');
  assert.deepEqual(m.icons, ['https://cdn.acme.example/touch.png', 'https://billing.acme.example/fav-32.png', 'https://billing.acme.example/favicon.ico']);
  assert.equal(parseHead('<head><meta property="og:site_name" content="Acme"><title>x</title></head>', new URL('https://a.example/')).name, 'Acme');
  assert.equal(tidyTitle('Dashboard - Grafana', 'grafana.example'), 'Grafana');
});

test('normalizeIcon accepts PNG/ICO/WebP by magic bytes, refuses SVG and junk, and scales big PNGs under 32 KB', () => {
  assert.equal(normalizeIcon(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null);
  assert.equal(normalizeIcon(Buffer.from('<html>not an image</html>')), null);
  const small = makePng(32, 32, 9);
  assert.deepEqual(normalizeIcon(small), { type: 'image/png', data: small });
  const big = makePng(256, 256, 0); // ~256 KB uncompressed
  assert.ok(big.length > 32 * 1024);
  const out = normalizeIcon(big);
  assert.equal(out.type, 'image/png');
  assert.ok(out.data.length <= 32 * 1024);
  const img = decodePng(out.data);
  assert.equal(img.w, 64);
  assert.equal(img.h, 64);
  assert.equal(decodePng(resizeToPng(decodePng(makePng(10, 20)), 64)).h, 20);
  const ico = Buffer.alloc(22 + 4);
  ico.writeUInt16LE(1, 2);
  ico.writeUInt16LE(1, 4);
  assert.equal(normalizeIcon(ico).type, 'image/x-icon');
  const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 '), Buffer.alloc(8)]);
  assert.equal(normalizeIcon(webp).type, 'image/webp');
});

/** A fake network: hosts → addresses, URLs → responses. Records every connection the previewer makes. */
function fakeNet(dnsTable, pages) {
  const connects = [];
  return {
    connects,
    lookupAll: async (h) => {
      if (!dnsTable[h]) throw new Error('ENOTFOUND');
      return dnsTable[h].map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
    },
    transport: async ({ url, address }) => {
      connects.push({ url: url.href, address });
      const p = pages[url.href];
      if (!p) return { status: 404, headers: {}, body: Buffer.alloc(0) };
      return { status: p.status || 200, headers: p.headers || {}, body: Buffer.from(p.body || '') };
    }
  };
}

test('preview follows up to 3 redirects, re-checks each hop and never connects to a private address', async () => {
  const net = fakeNet(
    { 'a.example': ['93.184.216.34'], 'b.example': ['93.184.216.35'], 'rebind.example': ['10.0.0.9'] },
    {
      'https://a.example/': { status: 302, headers: { location: 'https://rebind.example/' } },
      'https://a.example/meta': { status: 301, headers: { location: 'http://169.254.169.254/latest/meta-data/' } },
      'https://a.example/1': { status: 302, headers: { location: '/2' } },
      'https://a.example/2': { status: 302, headers: { location: '/3' } },
      'https://a.example/3': { status: 302, headers: { location: '/4' } },
      'https://a.example/4': { status: 302, headers: { location: '/5' } },
      'https://b.example/': { status: 302, headers: { location: 'https://b.example/home' } },
      'https://b.example/home': { headers: { 'content-type': 'text/html' }, body: '<head><title>Bee</title></head>' }
    }
  );
  const p = createUrlPreviewer(net);
  await assert.rejects(p.preview('https://a.example/'), (e) => e.blocked && /private/.test(e.message));
  await assert.rejects(p.preview('https://a.example/meta'), (e) => e.blocked);
  assert.ok(net.connects.every((c) => !isBlockedAddress(c.address)));
  const tooMany = await p.preview('https://a.example/1');
  assert.equal(tooMany.ok, false);
  assert.match(tooMany.reason, /redirects too many/);
  const ok = await p.preview('https://b.example/');
  assert.equal(ok.ok, true);
  assert.equal(ok.name, 'Bee');
  assert.equal(ok.finalUrl, 'https://b.example/home');
});

test('preview falls back to the hostname for login walls, errors and timeouts', async () => {
  const net = fakeNet({ 'wall.example': ['93.184.216.34'], 'slow.example': ['93.184.216.36'] }, { 'https://wall.example/': { status: 401 } });
  const p = createUrlPreviewer(net);
  const wall = await p.preview('https://wall.example/');
  assert.deepEqual([wall.ok, wall.hostname], [false, 'wall.example']);
  assert.match(wall.reason, /sign-in/);
  const missing = await p.preview('https://nowhere.example/');
  assert.equal(missing.ok, false);
  const slow = createUrlPreviewer({
    lookupAll: net.lookupAll,
    transport: ({ signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')))),
    limits: { timeoutMs: 30 }
  });
  const timedOut = await slow.preview('https://slow.example/');
  assert.equal(timedOut.ok, false);
  assert.match(timedOut.reason, /too long/);
});

test('POST /api/url-preview: Admin only, stores the icon, serves it from /app-icons, rate-limited and audited', async () => {
  const icon = makePng(16, 16, 9);
  const urlPreviewer = createUrlPreviewer({
    lookupAll: async () => [{ address: '93.184.216.34', family: 4 }],
    transport: async ({ url }) =>
      url.pathname === '/favicon.ico'
        ? { status: 200, headers: {}, body: icon }
        : { status: 200, headers: { 'content-type': 'text/html' }, body: Buffer.from('<head><title>Acme</title><meta name="description" content="Tools"></head>') }
  });
  const srv = await startServer(PROD_ENV, { urlPreviewer, iamService: fakeIamService() });
  try {
    const post = (cookie, url) => fetch(`${srv.baseUrl}/api/url-preview`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ url }) });
    const admin = srv.cookieFor('admin@corp.example', 'admin');
    assert.equal((await post(srv.cookieFor('user@corp.example'), 'https://acme.example/')).status, 403);
    assert.equal((await post(admin, 'https://169.254.169.254/')).status, 400);
    const res = await post(admin, 'https://acme.example/');
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.name, 'Acme');
    assert.equal(body.description, 'Tools');
    assert.match(body.iconId, /^[a-f0-9]{32}$/);
    assert.equal(body.icon, undefined);
    const img = await fetch(`${srv.baseUrl}/app-icons/${body.iconId}`, { headers: { cookie: admin } });
    assert.equal(img.status, 200);
    assert.equal(img.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await img.arrayBuffer()), icon);
    assert.equal((await fetch(`${srv.baseUrl}/app-icons/${body.iconId}`)).status, 401);
    const audit = await srv.store.getAuditLog(5);
    assert.ok(audit.some((e) => e.action === 'url-preview' && /acme\.example/.test(e.detail)));
    let limited = false;
    for (let i = 0; i < 12 && !limited; i += 1) limited = (await post(admin, 'https://acme.example/')).status === 429;
    assert.ok(limited, 'rate limit kicks in');
  } finally {
    await srv.close();
  }
});

test('GET /favicon.ico serves the brand mark', async () => {
  const srv = await startServer({ DEMO_MODE: 'true' });
  try {
    const res = await fetch(`${srv.baseUrl}/favicon.ico`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/png');
  } finally {
    await srv.close();
  }
});
