import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { prepareAttachments, redactSecrets, trimForModel, TRIM_MAX_LINES } from '../src/attachments.js';
import { attachmentProblem, isLargePaste, MAX_ATTACHMENT_BYTES } from '../public/attachments.js';
import { consoleJsonFromConfig, configPatchFromConsoleJson } from '../src/repo/export.js';
import { fakeIamService, PROD_ENV, startServer } from './helpers.js';

const ADMIN = 'admin@corp.example';
const USER = 'user@corp.example';

/* ---------- Redaction ---------- */

test('redaction masks tokens, keys, passwords, private keys and connection strings', () => {
  const cases = [
    ['GitHub', 'token ghp_abcdefghijklmnopqrstuvwxyz0123456789AB done', 'ghp_'], // pragma: allowlist secret
    ['GitHub PAT', 'github_pat_11ABCDEFG0123456789_abcdefghijklmnopqrstuvwxyz', 'github_pat_'], // pragma: allowlist secret
    ['AWS', 'key AKIAIOSFODNN7EXAMPLE here', 'AKIAIOSFODNN7EXAMPLE'], // pragma: allowlist secret
    ['OpenAI', 'OPENAI sk-proj-abcdefghijklmnopqrstuvwxyz012345', 'sk-proj-'], // pragma: allowlist secret
    ['JWT', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U', 'eyJhbGci'], // pragma: allowlist secret
    ['Bearer', 'Authorization: Bearer abcdefghijklmnop0123456789', 'abcdefghijklmnop0123456789'], // pragma: allowlist secret
    ['IBM key=value', 'ibmcloud_api_key = "Ab3dEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCdEf"', 'Ab3dEfGh'], // pragma: allowlist secret
    ['password', 'db_password=hunter2hunter2', 'hunter2'], // pragma: allowlist secret
    ['JSON secret', '{"client_secret": "s3cr3t-value-123"}', 's3cr3t'], // pragma: allowlist secret
    ['YAML', 'apiKey: abcd1234efgh5678', 'abcd1234'], // pragma: allowlist secret
    ['connection string', 'postgres://admin:Sup3rS3cret@db.teamspace.example:5432/app', 'Sup3rS3cret'], // pragma: allowlist secret
    ['Teamspace key', 'use tc_mcp_0123456789abcdef0123', 'tc_mcp_0123'], // pragma: allowlist secret
    // Built from parts so the repo's private-key hook doesn't flag the fixture.
    ['private key', `-----BEGIN RSA ${'PRIVATE'} KEY-----\nMIIEowIBAAKCAQEA\nabc\n-----END RSA ${'PRIVATE'} KEY-----`, 'MIIEowIBAAKCAQEA'] // pragma: allowlist secret
  ];
  for (const [label, input, leaked] of cases) {
    const out = redactSecrets(input);
    assert.ok(!out.text.includes(leaked), `${label}: ${out.text}`);
    assert.ok(out.masked >= 1, `${label} counts a mask`);
    assert.match(out.text, /REDACTED/, label);
  }
});

test('redaction leaves placeholders, references and ordinary text alone', () => {
  const text = [
    'password = var.db_password', // pragma: allowlist secret
    'api_key = "${IBMCLOUD_API_KEY}"', // pragma: allowlist secret
    'token: null', // pragma: allowlist secret
    '  + password = (sensitive value)', // pragma: allowlist secret
    'secret = "<your secret>"', // pragma: allowlist secret
    'error: connection refused on port 5432',
    'resource "ibm_resource_key" "key" { name = "app-key" }'
  ].join('\n');
  const out = redactSecrets(text);
  assert.equal(out.masked, 0, out.text);
  assert.equal(out.text, text);
});

test('redaction counts each masked value', () => {
  const out = redactSecrets('password=abc12345\ntoken=zzzz9999yyyy\nnothing here'); // pragma: allowlist secret
  assert.equal(out.masked, 2);
});

/* ---------- Trimming ---------- */

test('short files are not trimmed', () => {
  const r = trimForModel('a\nb\nc');
  assert.equal(r.trimmed, false);
  assert.equal(r.text, 'a\nb\nc');
});

test('long logs keep head, tail and errors with context', () => {
  const lines = Array.from({ length: 5000 }, (_, i) => `info line ${i}`);
  lines[2500] = 'ERROR: bucket create failed: 403 Forbidden';
  lines[2499] = 'context before';
  const r = trimForModel(lines.join('\n'));
  assert.equal(r.trimmed, true);
  assert.equal(r.lines, 5000);
  assert.ok(r.keptLines <= TRIM_MAX_LINES);
  assert.match(r.text, /info line 0\n/);
  assert.match(r.text, /info line 4999$/);
  assert.match(r.text, /context before\nERROR: bucket create failed/);
  assert.match(r.text, /lines skipped/);
});

test('Terraform plans keep the summary and the changed resources', () => {
  const body = [];
  body.push('Terraform will perform the following actions:');
  for (let i = 0; i < 400; i += 1) {
    body.push(`  # ibm_is_subnet.s${i} will be created`, `  + resource "ibm_is_subnet" "s${i}" {`, '      + name = "x"', ...Array.from({ length: 10 }, () => '      + attr = (known after apply)'), '    }');
  }
  body.push('Plan: 400 to add, 0 to change, 0 to destroy.');
  const r = trimForModel(body.join('\n'));
  assert.equal(r.trimmed, true);
  assert.match(r.text, /Plan: 400 to add/);
  assert.match(r.text, /# ibm_is_subnet\.s10 will be created/);
  assert.ok(r.text.length <= 24000 + 100);
});

/* ---------- Limits ---------- */

test('size, type and count limits (page and server agree)', () => {
  assert.equal(attachmentProblem('plan.tf', 10), '');
  assert.match(attachmentProblem('photo.png', 10), /supported text file/);
  assert.match(attachmentProblem('big.log', MAX_ATTACHMENT_BYTES + 1), /limit is 200 KB/);
  assert.match(attachmentProblem('a.txt', 10, 3), /up to 3/);
  assert.ok(isLargePaste('x'.repeat(2000)));
  assert.ok(isLargePaste('a\n'.repeat(30)));
  assert.ok(!isLargePaste('short question'));

  assert.equal(prepareAttachments(undefined), null);
  assert.equal(prepareAttachments([]), null);
  assert.throws(() => prepareAttachments([{ name: 'x.png', text: 'hi' }]), /supported text file/);
  assert.throws(() => prepareAttachments([{ name: 'x.log', text: 'a'.repeat(MAX_ATTACHMENT_BYTES + 1) }]), /limit/);
  assert.throws(() => prepareAttachments([{ name: 'x.log', text: 'a\u0000b' }]), /binary/);
  assert.throws(() => prepareAttachments([1, 2, 3, 4].map((n) => ({ name: `${n}.txt`, text: 'x' }))), /up to 3/);
  assert.throws(() => prepareAttachments([{ name: 'x.txt', text: '   ' }]), /empty/);
  const p = prepareAttachments([{ name: '../../etc/app.log', text: 'password=abcd1234\nok' }]); // pragma: allowlist secret
  assert.equal(p.items[0].name, 'app.log');
  assert.deepEqual(p.notes, ['Masked 1 secret']);
  assert.ok(!p.block.includes('abcd1234'));
  assert.ok(p.tokens > 0);
});

test('assistant.attachments round-trips through console.json', () => {
  const json = consoleJsonFromConfig({ aiAttachments: false });
  assert.equal(json.assistant.attachments, false);
  assert.equal(configPatchFromConsoleJson({ assistant: { attachments: false } }, {}).aiAttachments, false);
});

/* ---------- Server ---------- */

async function withServer(fn, env = {}) {
  const srv = await startServer({ ...PROD_ENV, WATSONX_MOCK: 'true', ...env }, { iamService: fakeIamService() });
  const call = async (who, pathname, { method = 'GET', body } = {}) => {
    const res = await fetch(`${srv.baseUrl}${pathname}`, {
      method,
      headers: { Cookie: srv.cookieFor(who, who === ADMIN ? 'admin' : 'user'), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data };
  };
  try {
    await fn({ srv, call });
  } finally {
    await srv.close();
  }
}

async function allFilesText(dir) {
  let out = '';
  for (const entry of await fs.readdir(dir, { withFileTypes: true, recursive: true })) {
    if (entry.isFile()) out += await fs.readFile(path.join(entry.parentPath || entry.path, entry.name), 'utf8').catch(() => '');
  }
  return out;
}

test('Ask with an attachment: masked, answered, and nothing stored or logged', async () => {
  const MARKER = 'UNIQUE-ATTACHMENT-MARKER-7f3a';
  const SECRET = 'hunter2hunter2hunter2'; // pragma: allowlist secret
  const text = `${MARKER}\nERROR deploy failed\ndb_password=${SECRET}\n`;
  const logs = [];
  const orig = { log: console.log, error: console.error, warn: console.warn };
  for (const k of Object.keys(orig)) console[k] = (...a) => logs.push(a.join(' '));
  try {
    await withServer(async ({ srv, call }) => {
      const pre = await call(USER, '/api/chat/attachments', { method: 'POST', body: { attachments: [{ name: 'deploy.log', text }] } });
      assert.equal(pre.status, 200, JSON.stringify(pre.data));
      assert.equal(pre.data.masked, 1);
      assert.equal(pre.data.items[0].name, 'deploy.log');
      assert.ok(pre.data.estimate > pre.data.items[0].tokens);
      assert.equal(typeof pre.data.fits, 'boolean');
      assert.ok(!JSON.stringify(pre.data).includes(MARKER), 'the preview never echoes file text');

      const r = await call(USER, '/api/chat', { method: 'POST', body: { prompt: 'Why did this fail?', attachments: [{ name: 'deploy.log', text }] } });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      assert.match(r.data.reply, /deploy\.log/);
      assert.deepEqual(r.data.attachments.notes, ['Masked 1 secret']);
      assert.ok(r.data.actions.some((a) => a.type === 'save-team-note'));
      assert.ok(!JSON.stringify(r.data).includes(SECRET));

      const usage = await srv.store.getTokenUsage();
      assert.deepEqual(usage.attachments, { count: 1, bytes: Buffer.byteLength(text) });
      const stored = await allFilesText(srv.dir);
      assert.ok(!stored.includes(MARKER), 'attachment text is not in the bucket');
      assert.ok(!stored.includes(SECRET));
      assert.ok(!stored.includes('deploy.log'), 'not even the file name is stored');
    });
  } finally {
    Object.assign(console, orig);
  }
  assert.ok(!logs.join('\n').includes(MARKER), 'attachment text is not logged');
});

test('Ask attachments: limits enforced by the server', async () => {
  await withServer(async ({ call }) => {
    const big = await call(USER, '/api/chat', { method: 'POST', body: { prompt: 'x', attachments: [{ name: 'a.log', text: 'a'.repeat(MAX_ATTACHMENT_BYTES + 10) }] } });
    assert.equal(big.status, 400);
    const bad = await call(USER, '/api/chat', { method: 'POST', body: { prompt: 'x', attachments: [{ name: 'a.exe', text: 'MZ' }] } });
    assert.equal(bad.status, 400);
    const three = Array.from({ length: 3 }, (_, i) => ({ name: `f${i}.txt`, text: 'z'.repeat(MAX_ATTACHMENT_BYTES - 10) }));
    const ok = await call(USER, '/api/chat/attachments', { method: 'POST', body: { attachments: three } });
    assert.equal(ok.status, 200, 'three files at the limit fit in one request');
    assert.equal(ok.data.items.filter((i) => i.trimmed).length, 3);
  });
});

test('Ask attachments: over the allowance is refused before the model call', async () => {
  await withServer(async ({ srv, call }) => {
    await srv.store.updateConfig({ aiMonthlyTokensPerPerson: 500 });
    const lines = Array.from({ length: 290 }, (_, i) => `error line ${i} with plenty of words to count for tokens`).join('\n');
    const r = await call(USER, '/api/chat', { method: 'POST', body: { prompt: 'x', attachments: [{ name: 'a.log', text: lines }] } });
    assert.equal(r.status, 429, JSON.stringify(r.data));
    assert.match(r.data.error, /needs about/);
    assert.equal((await srv.store.getTokenUsage()).totalTokens, 0);
  });
});

test('assistant.attachments off (or Ask off): attachments refused, plain questions still work', async () => {
  await withServer(async ({ srv, call }) => {
    const cfg = await srv.store.getConfig();
    assert.equal(cfg.aiAttachments, true, 'on by default');
    await srv.store.updateConfig({ aiAttachments: false });
    const r = await call(USER, '/api/chat', { method: 'POST', body: { prompt: 'x', attachments: [{ name: 'a.txt', text: 'hello' }] } });
    assert.equal(r.status, 403);
    assert.match(r.data.error, /turned off/);
    assert.equal((await call(USER, '/api/chat', { method: 'POST', body: { prompt: 'hello' } })).status, 200);
    await srv.store.updateConfig({ aiAttachments: true, aiEnabled: false });
    const off = await call(USER, '/api/chat', { method: 'POST', body: { prompt: 'x', attachments: [{ name: 'a.txt', text: 'hello' }] } });
    assert.equal(off.status, 403);
    assert.match(off.data.error, /need the AI assistant/);
  });
});

test('fleet_policy can lock assistant.attachments off', async () => {
  const POLICY = JSON.stringify({ defaults: { 'assistant.attachments': false }, locked: ['assistant.attachments'] });
  await withServer(async ({ srv, call }) => {
    await srv.fleetPolicyReady;
    const cfg = await srv.store.getConfig();
    assert.equal(cfg.aiAttachments, false);
    assert.ok(cfg.fleetPolicy.lockedFields.includes('aiAttachments'));
    const r = await call(USER, '/api/chat', { method: 'POST', body: { prompt: 'x', attachments: [{ name: 'a.txt', text: 'hello' }] } });
    assert.equal(r.status, 403);
    assert.match(r.data.error, /Platform Team/);
  }, { FLEET_POLICY: POLICY });
});
