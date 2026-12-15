import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { createTeamConsoleServer } from '../src/server.js';

async function startTestServer() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tc-srv-'));
  const cfg = loadConfig({ STORAGE_MODE: 'local', DATA_DIR: dir, DEMO_MODE: 'true', PORT: '0' });
  const { server } = createTeamConsoleServer(cfg);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    dir,
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

test('HTTP server serves UI, enforces User vs Admin permissions, and streams skills ZIP', async () => {
  const srv = await startTestServer();
  try {
    const health = await fetch(`${srv.baseUrl}/healthz`);
    assert.equal(health.status, 200);
    const healthJson = await health.json();
    assert.equal(healthJson.ok, true);
    assert.match(healthJson.version, /^\d+\.\d+\.\d+$/);

    const htmlRes = await fetch(`${srv.baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /Workplane/);
    // No light/dark theme switcher anywhere in UI
    assert.equal(/dark.?mode.?toggle|theme.?switch/i.test(html), false);

    // User role: adminOnly shortcuts stripped, notes editable, settings/skills mutation forbidden (403)
    const userCfgRes = await fetch(`${srv.baseUrl}/api/config`, { headers: { 'x-demo-role': 'user' } });
    const userCfg = await userCfgRes.json();
    assert.equal(userCfg.shortcuts.some((s) => s.adminOnly), false);

    const userNoteRes = await fetch(`${srv.baseUrl}/api/notes`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-demo-role': 'user' },
      body: JSON.stringify({ title: 'Team Update', markdown: '- Shared edit by User' })
    });
    assert.equal(userNoteRes.status, 200);

    const userSettingsForbidden = await fetch(`${srv.baseUrl}/api/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-demo-role': 'user' },
      body: JSON.stringify({ title: 'Hacked' })
    });
    assert.equal(userSettingsForbidden.status, 403);

    const userSkillForbidden = await fetch(`${srv.baseUrl}/api/skills/test-skill`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-demo-role': 'user' },
      body: JSON.stringify({ content: '# Denied' })
    });
    assert.equal(userSkillForbidden.status, 403);

    // Admin role sees adminOnly shortcut and can update console title
    const adminCfgRes = await fetch(`${srv.baseUrl}/api/config`, { headers: { 'x-demo-role': 'admin' } });
    const adminCfg = await adminCfgRes.json();
    const withAdminOnly = await fetch(`${srv.baseUrl}/api/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-demo-role': 'admin' },
      body: JSON.stringify({ shortcuts: [...adminCfg.shortcuts, { id: 'sc-billing', label: 'Usage', url: 'https://cloud.ibm.com/billing/usage', adminOnly: true }] })
    });
    assert.equal((await withAdminOnly.json()).shortcuts.some((s) => s.adminOnly), true);
    const userAfter = await (await fetch(`${srv.baseUrl}/api/config`, { headers: { 'x-demo-role': 'user' } })).json();
    assert.equal(userAfter.shortcuts.some((s) => s.adminOnly), false, 'members never see Admin-only shortcuts');

    const adminUpdate = await fetch(`${srv.baseUrl}/api/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-demo-role': 'admin' },
      body: JSON.stringify({ title: 'Platform Engineering' })
    });
    assert.equal(adminUpdate.status, 200);
    assert.equal((await adminUpdate.json()).title, 'Platform Engineering');

    // Skills ZIP bundle starts with PK local file header
    const zipRes = await fetch(`${srv.baseUrl}/api/skills/bundle.zip`);
    assert.equal(zipRes.status, 200);
    const zipBuf = Buffer.from(await zipRes.arrayBuffer());
    assert.equal(zipBuf.readUInt32LE(0), 0x04034b50);

    // MCP POST works over HTTP
    const mcpRes = await fetch(`${srv.baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_team_notes', arguments: {} } })
    });
    assert.equal(mcpRes.status, 200);
    const mcpJson = await mcpRes.json();
    assert.match(mcpJson.result.content[0].text, /Shared edit by User/);
  } finally {
    await srv.close();
    await fs.rm(srv.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});
