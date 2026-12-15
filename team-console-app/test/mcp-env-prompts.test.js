import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeIamService, PROD_ENV, startServer } from './helpers.js';
import zlib from 'node:zlib';

/** Read the local file entries of a ZIP that createZip wrote (stored or deflated). */
function readZipEntries(buf) {
  const out = new Map();
  let i = 0;
  while (i + 30 <= buf.length && buf.readUInt32LE(i) === 0x04034b50) {
    const method = buf.readUInt16LE(i + 8);
    const size = buf.readUInt32LE(i + 18);
    const nameLen = buf.readUInt16LE(i + 26);
    const extraLen = buf.readUInt16LE(i + 28);
    const name = buf.subarray(i + 30, i + 30 + nameLen).toString('utf8');
    const start = i + 30 + nameLen + extraLen;
    const data = buf.subarray(start, start + size);
    out.set(name, method === 8 ? zlib.inflateRawSync(data) : data);
    i = start + size;
  }
  return out;
}

// Option 2 of agent connection security: prompts and the Agent Kit never hold a key. They refer to
// ${WORKPLANE_MCP_TOKEN}; the key is shown once and copied on its own.

test('setup prompt, AGENTS.md and the Agent Kit refer to ${WORKPLANE_MCP_TOKEN}, never a key', async () => {
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService(), mcpLog: null });
  try {
    const cookie = srv.cookieFor('admin@corp.example', 'admin');
    const me = await (await fetch(`${srv.baseUrl}/api/me`, { headers: { Cookie: cookie } })).json();
    assert.match(me.agentSetupPrompt, /curl -sSL -H "Authorization: Bearer \$\{WORKPLANE_MCP_TOKEN\}"/);
    assert.match(me.agentSetupPrompt, /header "Authorization: Bearer \$\{WORKPLANE_MCP_TOKEN\}"/);
    assert.match(me.agentSetupPrompt, /Never print it, write its value into a file or commit it/);
    assert.doesNotMatch(me.agentSetupPrompt, /tc_mcp_|YOUR_SCOPED/);
    assert.equal(me.mcpTokenEnv, 'WORKPLANE_MCP_TOKEN');
    assert.deepEqual(me.mcpTokenClientNotes.map(([c]) => c), ['Shell', 'Claude Code', 'Cursor', 'IBM Bob']);

    const minted = await (await fetch(`${srv.baseUrl}/api/mcp-tokens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ label: 'env test', ttlDays: 7 })
    })).json();
    const bearer = { Authorization: `Bearer ${minted.token}` };
    const agents = await (await fetch(`${srv.baseUrl}/AGENTS.md`, { headers: bearer })).text();
    assert.match(agents, /Authorization: Bearer \$\{WORKPLANE_MCP_TOKEN\}/);
    assert.match(agents, /Cursor: .*\$\{env:WORKPLANE_MCP_TOKEN\}/);
    assert.ok(!agents.includes(minted.token));

    const kit = await fetch(`${srv.baseUrl}/api/agent-kit.zip`, { headers: bearer });
    assert.equal(kit.status, 200);
    const files = readZipEntries(Buffer.from(await kit.arrayBuffer()));
    const mcpJson = JSON.parse(files.get('mcp.json').toString('utf8'));
    assert.deepEqual(Object.keys(mcpJson.mcpServers), ['workplane']);
    assert.equal(mcpJson.mcpServers.workplane.headers.Authorization, 'Bearer ${WORKPLANE_MCP_TOKEN}');
    for (const [name, buf] of files) assert.ok(!buf.toString('utf8').includes(minted.token), `${name} holds no key`);
  } finally {
    await srv.close();
  }
});
