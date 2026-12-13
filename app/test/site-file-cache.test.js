import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { buildAgentGuideMarkdown } from '../src/agent-guide.js';
import { loadConfig } from '../src/config.js';
import { createApp, isHashedAssetPath } from '../src/server.js';
import { createZip } from '../src/zip.js';

const JSON_HEADERS = { 'Content-Type': 'application/json' };
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489', 'hex');

async function withServer(fn, overrides = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'evibes-cache-test-'));
  const app = createApp({ localDataDir: dir, ...overrides });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${app.server.address().port}`;
  try {
    return await fn(baseUrl);
  } finally {
    app.server.closeAllConnections?.();
    await new Promise((resolve) => app.server.close(resolve));
    await fs.rm(dir, { recursive: true, force: true });
  }
}

test('isHashedAssetPath only matches content-hashed build output', () => {
  for (const p of [
    'assets/index-BxY3k9aQ.js',
    'assets/index-a1b2c3d4.css',
    'assets/fonts/inter-Dk92mQ0x.woff2',
    '_next/static/chunks/main-3f2a1b9c8d7e.js',
    '_astro/hoisted.Cq8x1Lz2.js'
  ]) assert.equal(isHashedAssetPath(p), true, p);
  for (const p of [
    'index.html',
    'app.js',
    'assets/site-styles.css',
    'assets/responsive.css',
    'assets/logo.png',
    'css/index-BxY3k9aQ.css',
    'assets/index-BxY3k9aQ.html'
  ]) assert.equal(isHashedAssetPath(p), false, p);
});

test('hashed assets are cached immutably; HTML and plain files revalidate', async () => {
  await withServer(async (baseUrl) => {
    const zip = createZip({
      'index.html': '<!doctype html><html><body><script type="module" crossorigin src="/assets/index-BxY3k9aQ.js"></script></body></html>',
      'assets/index-BxY3k9aQ.js': 'console.log("hi")',
      'assets/site-styles.css': 'body{color:red}'
    });
    const up = await fetch(`${baseUrl}/api/site/upload`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ fileName: 'site.zip', dataBase64: zip.toString('base64') })
    });
    assert.equal(up.status, 200);

    const hashed = await fetch(`${baseUrl}/site/assets/index-BxY3k9aQ.js`);
    assert.equal(hashed.status, 200);
    assert.match(hashed.headers.get('cache-control'), /max-age=31536000, immutable/);

    const plain = await fetch(`${baseUrl}/site/assets/site-styles.css`);
    assert.match(plain.headers.get('cache-control'), /no-cache/);
    const html = await fetch(`${baseUrl}/site/`);
    assert.match(html.headers.get('cache-control'), /no-cache/);
  });
});

test('GET /api/site/file returns raw bytes for binary and text files', async () => {
  await withServer(async (baseUrl) => {
    const zip = createZip({ 'index.html': '<!doctype html><p>hi</p>', 'assets/hero.png': PNG });
    const up = await fetch(`${baseUrl}/api/site/upload`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ fileName: 'site.zip', dataBase64: zip.toString('base64') })
    });
    assert.equal(up.status, 200);

    const img = await fetch(`${baseUrl}/api/site/file?path=assets/hero.png`);
    assert.equal(img.status, 200);
    assert.equal(img.headers.get('content-type'), 'image/png');
    assert.match(img.headers.get('content-disposition'), /attachment; filename="hero.png"/);
    assert.deepEqual(Buffer.from(await img.arrayBuffer()), PNG);

    const page = await fetch(`${baseUrl}/api/site/file?path=index.html`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /<p>hi<\/p>/);

    assert.equal((await fetch(`${baseUrl}/api/site/file?path=nope.png`)).status, 404);
    assert.equal((await fetch(`${baseUrl}/api/site/file?path=../etc/passwd`)).status, 400);
    assert.equal((await fetch(`${baseUrl}/api/site/file`)).status, 400);
  });
});

test('agent guide documents raw downloads, agent-token scope and wake-up retries', () => {
  const md = buildAgentGuideMarkdown(loadConfig({}), 'https://studio.example', {});
  assert.match(md, /GET \/api\/site\/file\?path=/);
  assert.match(md, /What an agent token can do/);
  assert.match(md, /It cannot\*\* create or revoke share links/);
  assert.match(md, /activator request timeout/);
  assert.match(md, /retry with backoff/);
  assert.match(md, /502/);
  assert.match(md, /site_keep_warm/);
});

test('site_csp_mode: relaxed by default, strict drops inline and third-party scripts', async () => {
  assert.equal(loadConfig({}).siteCspMode, 'relaxed');
  assert.equal(loadConfig({ SITE_CSP_MODE: 'strict' }).siteCspMode, 'strict');
  assert.equal(loadConfig({ SITE_CSP_MODE: 'bogus' }).siteCspMode, 'relaxed');
  const cspOf = (overrides) => withServer(async (baseUrl) => (await fetch(`${baseUrl}/site/`)).headers.get('content-security-policy'), overrides);
  const relaxed = await cspOf({});
  assert.match(relaxed, /script-src 'self' 'unsafe-inline' https:;/);
  const strict = await cspOf({ siteCspMode: 'strict' });
  assert.match(strict, /script-src 'self';/);
  assert.doesNotMatch(strict, /script-src[^;]*(unsafe-inline|https:)/);
  assert.doesNotMatch(strict, /default-src[^;]*https:/);
  assert.match(strict, /object-src 'none'/);
  assert.match(strict, /sandbox allow-scripts/);
  const md = buildAgentGuideMarkdown({ ...loadConfig({}), siteCspMode: 'strict' }, 'https://studio.example', {});
  assert.match(md, /strict\*\* Content-Security-Policy/);
  assert.doesNotMatch(buildAgentGuideMarkdown(loadConfig({}), 'https://studio.example', {}), /strict\*\* Content-Security-Policy/);
});
