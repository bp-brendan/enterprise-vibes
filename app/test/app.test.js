import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { loadConfig } from '../src/config.js';
import { createIamClient } from '../src/iam.js';
import { createApp } from '../src/server.js';
import { createStorage } from '../src/storage.js';
import { createZip, extractZip } from '../src/zip.js';

async function withTempDir(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'evibes-test-'));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function startTestServer(overrides = {}, deps = {}) {
  const { server, config, storage, auth, iamClient, watsonx } = createApp(overrides, deps);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  return {
    baseUrl,
    config,
    storage,
    auth,
    iamClient,
    watsonx,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

test('ZIP round-trip, wrapper-folder stripping, and zip-slip blocking', () => {
  const inputFiles = new Map([
    ['my-bundle/index.html', Buffer.from('<!doctype html><html><body>Hello ZIP</body></html>')],
    ['my-bundle/css/site.css', Buffer.from('body { color: #0f62fe; }')]
  ]);

  const zipBuf = createZip(inputFiles);
  const extracted = extractZip(zipBuf);

  assert.equal(extracted.size, 2);
  assert.equal(extracted.get('index.html').toString('utf8'), '<!doctype html><html><body>Hello ZIP</body></html>');
  assert.equal(extracted.get('css/site.css').toString('utf8'), 'body { color: #0f62fe; }');

  // Craft a malicious ZIP entry name directly inside a valid ZIP buffer to test zip-slip defense
  const cleanZip = createZip({ 'aa/evil.html': '<h1>pwn</h1>' });
  const patched = Buffer.from(cleanZip);
  // Replace all occurrences of 'aa/evil.html' with '../evil.html' (same byte length = 12)
  const needle = Buffer.from('aa/evil.html', 'utf8');
  const replacement = Buffer.from('../evil.html', 'utf8');
  assert.equal(needle.length, replacement.length);
  let idx = patched.indexOf(needle);
  while (idx !== -1) {
    replacement.copy(patched, idx);
    idx = patched.indexOf(needle, idx + replacement.length);
  }

  assert.throws(() => extractZip(patched), /Path traversal rejected/);
});

test('initial_html via INITIAL_HTML_B64 renders on first load and never overwrites later edits', async () => {
  await withTempDir(async (dir) => {
    const snippet = '<style>h1{color:#0f62fe}</style><h1>Born With Deployment</h1>';
    const envConfig = loadConfig({
      LOCAL_DATA_DIR: dir,
      INITIAL_HTML_B64: Buffer.from(snippet, 'utf8').toString('base64')
    });

    const srv1 = await startTestServer(envConfig);
    try {
      const siteRes = await fetch(`${srv1.baseUrl}/site/`);
      assert.equal(siteRes.status, 200);
      const html = await siteRes.text();
      assert.match(html, /<!doctype html>/i);
      assert.match(html, /Born With Deployment/);

      // Edit index.html via Studio API (local-dev auto mode)
      const editRes = await fetch(`${srv1.baseUrl}/api/site/file`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: 'index.html', content: '<!doctype html><html><body>Edited Persisted</body></html>' })
      });
      assert.equal(editRes.status, 200);
    } finally {
      await srv1.close();
    }

    // Simulate Code Engine scale-from-zero cold start with the same INITIAL_HTML_B64
    const srv2 = await startTestServer(envConfig);
    try {
      const siteRes2 = await fetch(`${srv2.baseUrl}/site/`);
      const html2 = await siteRes2.text();
      assert.match(html2, /Edited Persisted/);
      assert.doesNotMatch(html2, /Born With Deployment/);
    } finally {
      await srv2.close();
    }
  });
});

test('one-time magic bootstrap URL authenticates once, sets HttpOnly cookie, and blocks replay', async () => {
  await withTempDir(async (dir) => {
    const srv = await startTestServer({
      localDataDir: dir,
      bootstrapToken: 'super-secret-one-time-bootstrap-token-42',
      sessionSecret: 'test-session-signing-secret-xyz',
      adminEmail: 'deployer@example.com'
    });

    try {
      // Unauthenticated API request must fail with 401
      const unauthApi = await fetch(`${srv.baseUrl}/api/site`);
      assert.equal(unauthApi.status, 401);

      // Unauthenticated /studio serves login screen with security headers
      const loginPage = await fetch(`${srv.baseUrl}/studio`);
      assert.equal(loginPage.status, 200);
      assert.equal(loginPage.headers.get('x-frame-options'), 'DENY');
      assert.equal(loginPage.headers.get('x-content-type-options'), 'nosniff');
      assert.match(loginPage.headers.get('content-security-policy'), /script-src 'self'/);
      const loginHtml = await loginPage.text();
      assert.match(loginHtml, /Single-User Studio Access/);

      // Wrong bootstrap token rejected
      const badBoot = await fetch(`${srv.baseUrl}/auth/bootstrap?token=wrong-token`, { redirect: 'manual' });
      assert.equal(badBoot.status, 401);

      // Valid bootstrap token succeeds once and sets HttpOnly cookie
      const goodBoot = await fetch(`${srv.baseUrl}/auth/bootstrap?token=super-secret-one-time-bootstrap-token-42`, {
        redirect: 'manual'
      });
      assert.equal(goodBoot.status, 302);
      assert.equal(goodBoot.headers.get('location'), '/studio');
      const setCookie = goodBoot.headers.get('set-cookie');
      assert.ok(setCookie);
      assert.match(setCookie, /ev_session=/);
      assert.match(setCookie, /HttpOnly/i);
      const cookiePair = setCookie.split(';')[0];

      // Authenticated API call works using cookie
      const authedApi = await fetch(`${srv.baseUrl}/api/site`, {
        headers: { Cookie: cookiePair }
      });
      assert.equal(authedApi.status, 200);
      const siteData = await authedApi.json();
      assert.equal(siteData.manifest.entryFile, 'index.html');

      // Replay of same one-time bootstrap URL must fail with 403
      const replayBoot = await fetch(`${srv.baseUrl}/auth/bootstrap?token=super-secret-one-time-bootstrap-token-42`, {
        redirect: 'manual'
      });
      assert.equal(replayBoot.status, 403);
    } finally {
      await srv.close();
    }
  });
});

test('upload HTML & ZIP, serve /site/* with CSP isolation, rollback versions, and export HTML/ZIP', async () => {
  await withTempDir(async (dir) => {
    const srv = await startTestServer({ localDataDir: dir });
    try {
      // 1. Upload standalone HTML
      const htmlUpload = await fetch(`${srv.baseUrl}/api/site/upload`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileName: 'landing.html',
          dataBase64: Buffer.from('<!doctype html><html><body><h1>V1 HTML</h1></body></html>').toString('base64')
        })
      });
      assert.equal(htmlUpload.status, 200);

      const v1Res = await fetch(`${srv.baseUrl}/site/`);
      assert.equal(v1Res.status, 200);
      assert.equal(v1Res.headers.get('x-content-type-options'), 'nosniff');
      assert.match(v1Res.headers.get('content-security-policy'), /frame-ancestors 'self'/);
      assert.match(await v1Res.text(), /V1 HTML/);

      // 2. Upload multi-file ZIP bundle
      const bundleZip = createZip({
        'dist/index.html': '<!doctype html><html><head><link rel="stylesheet" href="app.css"></head><body><h1>V2 ZIP</h1></body></html>',
        'dist/app.css': 'body { background: #161616; }'
      });
      const zipUpload = await fetch(`${srv.baseUrl}/api/site/upload`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileName: 'dist.zip',
          dataBase64: bundleZip.toString('base64')
        })
      });
      assert.equal(zipUpload.status, 200);

      const cssRes = await fetch(`${srv.baseUrl}/site/app.css`);
      assert.equal(cssRes.status, 200);
      assert.match(cssRes.headers.get('content-type'), /text\/css/);
      assert.match(await cssRes.text(), /#161616/);

      // 3. Export HTML and ZIP
      const expHtml = await fetch(`${srv.baseUrl}/api/site/export?format=html`);
      assert.equal(expHtml.status, 200);
      assert.match(await expHtml.text(), /V2 ZIP/);

      const expZip = await fetch(`${srv.baseUrl}/api/site/export?format=zip`);
      assert.equal(expZip.status, 200);
      const expZipBuf = Buffer.from(await expZip.arrayBuffer());
      const unpacked = extractZip(expZipBuf);
      assert.equal(unpacked.get('app.css').toString('utf8'), 'body { background: #161616; }');

      // 4. List versions & restore V1 HTML snapshot
      const versRes = await fetch(`${srv.baseUrl}/api/site/versions`);
      const { versions } = await versRes.json();
      assert.ok(versions.length >= 2);
      const v1Version = versions.find((v) => v.summary.includes('landing.html'));
      assert.ok(v1Version);

      const restoreRes = await fetch(`${srv.baseUrl}/api/site/versions/${v1Version.versionId}/restore`, {
        method: 'POST'
      });
      assert.equal(restoreRes.status, 200);

      const restoredHtml = await (await fetch(`${srv.baseUrl}/site/`)).text();
      assert.match(restoredHtml, /V1 HTML/);
    } finally {
      await srv.close();
    }
  });
});

test('IAM Trusted Profile CR-token exchange and caching', async () => {
  await withTempDir(async (dir) => {
    const crPath = path.join(dir, 'cr-token');
    await fs.writeFile(crPath, 'mock-code-engine-cr-jwt', 'utf8');

    let iamCalls = 0;
    const mockFetch = async (url, init) => {
      iamCalls += 1;
      assert.equal(url, 'https://iam.cloud.ibm.com/identity/token');
      assert.match(init.body, /grant_type=urn%3Aibm%3Aparams%3Aoauth%3Agrant-type%3Acr-token/);
      assert.match(init.body, /cr_token=mock-code-engine-cr-jwt/);
      assert.match(init.body, /profile_id=Profile-123/);
      return new Response(JSON.stringify({ access_token: 'iam-bearer-abc', expires_in: 3600 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    };

    const iam = createIamClient(
      {
        iamUrl: 'https://iam.cloud.ibm.com',
        trustedProfileId: 'Profile-123',
        crTokenPath: crPath,
        iamApiKey: ''
      },
      { fetchImpl: mockFetch, now: () => 1_700_000_000_000 }
    );

    assert.equal(await iam.isTrustedProfileReady(), true);
    const t1 = await iam.getAccessToken();
    const t2 = await iam.getAccessToken();
    assert.equal(t1, 'iam-bearer-abc');
    assert.equal(t2, 'iam-bearer-abc');
    assert.equal(iamCalls, 1);
    assert.equal(iam.getAuthMethod(), 'trusted-profile-cr-token');
  });
});

test('watsonx.ai /api/vibe proxy extracts Granite code and tracks 300k monthly token limit', async () => {
  await withTempDir(async (dir) => {
    const crPath = path.join(dir, 'cr-token');
    await fs.writeFile(crPath, 'mock-cr-jwt', 'utf8');

    const mockFetch = async (url, init) => {
      if (url === 'https://iam.cloud.ibm.com/identity/token') {
        return new Response(JSON.stringify({ access_token: 'wx-iam-token', expires_in: 3600 }), { status: 200 });
      }
      if (url.startsWith('https://us-south.ml.cloud.ibm.com/ml/v1/text/chat')) {
        const body = JSON.parse(init.body);
        assert.equal(body.model_id, 'ibm/granite-3-3-8b-instruct');
        assert.equal(body.project_id, 'wx-proj-123');
        assert.equal(init.headers.Authorization, 'Bearer wx-iam-token');
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: 'Updated heading color.\n```html\n<!doctype html><html><body><h1>Vibe Updated</h1></body></html>\n```'
                }
              }
            ],
            usage: { prompt_tokens: 120, completion_tokens: 80 }
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    const srv = await startTestServer(
      {
        localDataDir: dir,
        trustedProfileId: 'Profile-wx',
        crTokenPath: crPath,
        watsonxEnabled: true,
        watsonxMock: false,
        watsonxUrl: 'https://us-south.ml.cloud.ibm.com',
        watsonxProjectId: 'wx-proj-123',
        watsonxMonthlyTokenLimit: 300,
        projectId: 'proj-abc-999',
        projectEnvironment: 'staging'
      },
      { fetchImpl: mockFetch }
    );

    try {
      const vibe1 = await fetch(`${srv.baseUrl}/api/vibe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Make it say Vibe Updated',
          filePath: 'index.html',
          fileContent: '<h1>Old</h1>',
          modelId: 'ibm/granite-3-3-8b-instruct'
        })
      });
      assert.equal(vibe1.status, 200);
      const data1 = await vibe1.json();
      assert.equal(data1.mocked, false);
      assert.match(data1.code, /Vibe Updated/);
      assert.equal(data1.usage.totalTokens, 200);

      // Second call uses remaining 100 tokens -> total 400 > 300 cap
      const vibe2 = await fetch(`${srv.baseUrl}/api/vibe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: 'Another edit', filePath: 'index.html', fileContent: '<h1>Old</h1>' })
      });
      assert.equal(vibe2.status, 200);

      // Third call must be blocked with 429 Lite quota guard
      const vibe3 = await fetch(`${srv.baseUrl}/api/vibe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: 'Over quota', filePath: 'index.html', fileContent: '<h1>Old</h1>' })
      });
      assert.equal(vibe3.status, 429);

      const posture = await (await fetch(`${srv.baseUrl}/api/posture`)).json();
      assert.equal(posture.security.trustedProfileTokenMounted, true);
      assert.equal(posture.watsonx.usage.totalTokens, 400);
      assert.equal(posture.managementPlane.provider, 'IBM Cloud Projects');
      assert.equal(posture.managementPlane.projectId, 'proj-abc-999');
      assert.equal(posture.managementPlane.environment, 'staging');
      assert.equal(posture.managementPlane.consoleUrl, 'https://cloud.ibm.com/projects/proj-abc-999');
    } finally {
      await srv.close();
    }
  });
});
