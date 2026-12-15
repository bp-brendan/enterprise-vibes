// Request building of modules/team-console-core/scripts/orchestrate-register.sh (auto_register_orchestrate), run
// against a fake curl on PATH. Skipped where the Terraform module or bash isn't present (the app image).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const SCRIPT = new URL('../../modules/team-console-core/scripts/orchestrate-register.sh', import.meta.url).pathname;
const HAVE = fs.existsSync(SCRIPT) && spawnSync('bash', ['-c', 'true']).status === 0;
const API = 'https://api.au-syd.watson-orchestrate.cloud.ibm.com/instances/11111111-2222-3333-4444-555555555555';
const KEY = 'tc_mcp_' + 'k'.repeat(43);

// Fake curl: logs "METHOD URL<TAB>BODY" and answers by route. FAKE_EXISTING=1 means everything already exists;
// FAKE_FAIL=<substring> makes matching requests return 403.
const FAKE_CURL = `#!/usr/bin/env bash
method=GET; url=; out=/dev/null; body=
while [ $# -gt 0 ]; do
  case "$1" in
    -X) method="$2"; shift ;;
    -o) out="$2"; shift ;;
    -w|-H|-m) shift ;;
    --data-binary) body="$(cat)"; shift ;;
    http*) url="$1" ;;
  esac
  shift
done
printf '%s %s\\t%s\\n' "$method" "$url" "$body" >> "$FAKE_LOG"
p="\${url#*/v1/orchestrate}"
code=200; resp='{}'
if [ -n "\${FAKE_FAIL:-}" ] && [[ "$method $p" == *"$FAKE_FAIL"* ]]; then code=403
else case "$method $p" in
  "GET /connections/applications?app_id=workplane")
    if [ "\${FAKE_EXISTING:-}" = 1 ] || [ -f "$FAKE_LOG.created" ]; then resp='{"connection_id":"conn-123","app_id":"workplane"}'; else code=404; fi ;;
  "POST /connections/applications") touch "$FAKE_LOG.created"; code=201 ;;
  "GET /connections/applications/workplane/configurations/"*|"GET /connections/applications/runtime_credentials"*)
    [ "\${FAKE_EXISTING:-}" = 1 ] || code=404 ;;
  "GET /toolkits"*) if [ "\${FAKE_EXISTING:-}" = 1 ]; then resp='[{"id":"tk-old","name":"workplane"}]'; else resp='[]'; fi ;;
  "POST /toolkits") resp='{"id":"tk-new"}'; code=201 ;;
esac; fi
printf '%s' "$resp" > "$out"
printf '%s' "$code"
`;

function run(extraEnv = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-orch-'));
  fs.writeFileSync(path.join(dir, 'curl'), FAKE_CURL, { mode: 0o755 });
  const log = path.join(dir, 'log');
  fs.writeFileSync(log, '');
  const res = spawnSync('bash', [SCRIPT], {
    encoding: 'utf8',
    env: { PATH: `${dir}:${process.env.PATH}`, FAKE_LOG: log, ORCHESTRATE_API: API, IAM_TOKEN: 'Bearer iam-abc', MCP_URL: 'https://tc.example/mcp', MCP_KEY: KEY, RETRIES: '1', GUIDE_URL: 'https://guide', ...extraEnv }
  });
  const calls = fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => {
    const [req, body] = l.split('\t');
    const [method, url] = req.split(' ');
    return { method, path: url.replace(`${API}/v1/orchestrate`, ''), body: body ? JSON.parse(body) : null };
  });
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  return { ...res, calls };
}

test('fresh instance: connection, draft+live team bearer config and credentials, then the remote MCP toolkit', { skip: !HAVE }, () => {
  const { status, stdout, stderr, calls } = run();
  assert.equal(status, 0);
  assert.match(stdout, /watsonx Orchestrate registration: registered/);
  assert.ok(!stdout.includes(KEY) && !stderr.includes(KEY), 'key never printed');
  const seq = calls.map((c) => `${c.method} ${c.path.split('?')[0]}`);
  assert.deepEqual(seq, [
    'GET /connections/applications',
    'POST /connections/applications',
    'GET /connections/applications/workplane/configurations/draft',
    'POST /connections/applications/workplane/configurations',
    'GET /connections/applications/runtime_credentials',
    'POST /connections/applications/workplane/configs/draft/runtime_credentials',
    'GET /connections/applications/workplane/configurations/live',
    'POST /connections/applications/workplane/configurations',
    'GET /connections/applications/runtime_credentials',
    'POST /connections/applications/workplane/configs/live/runtime_credentials',
    'GET /connections/applications',
    'GET /toolkits',
    'POST /toolkits'
  ]);
  assert.deepEqual(calls[1].body, { app_id: 'workplane' });
  assert.deepEqual(calls[3].body, { app_id: 'workplane', environment: 'draft', preference: 'team', security_scheme: 'bearer_token', sso: false });
  assert.equal(calls[7].body.environment, 'live');
  assert.deepEqual(calls[5].body, { runtime_credentials: { token: KEY } });
  const tk = calls.at(-1).body;
  assert.equal(tk.name, 'workplane');
  assert.deepEqual(tk.mcp.tools, ['*']);
  assert.equal(tk.mcp.server_url, 'https://tc.example/mcp');
  assert.equal(tk.mcp.transport, 'streamable_http');
  assert.deepEqual(tk.mcp.connections, { workplane: 'conn-123' });
});

test('re-run: updates configs and credentials with PATCH and replaces the existing toolkit', { skip: !HAVE }, () => {
  const { status, stdout, calls } = run({ FAKE_EXISTING: '1' });
  assert.equal(status, 0);
  assert.match(stdout, /registered/);
  const seq = calls.map((c) => `${c.method} ${c.path.split('?')[0]}`);
  assert.ok(!seq.includes('POST /connections/applications'));
  assert.ok(seq.includes('PATCH /connections/applications/workplane/configurations/live'));
  assert.ok(seq.includes('PATCH /connections/applications/workplane/configs/live/runtime_credentials'));
  assert.deepEqual(seq.slice(-2), ['DELETE /toolkits/tk-old', 'POST /toolkits']);
});

test('failure never fails the deploy: exit 0 with a clear message and the guided steps', { skip: !HAVE }, () => {
  const { status, stdout, calls } = run({ FAKE_FAIL: 'POST /toolkits' });
  assert.equal(status, 0);
  assert.match(stdout, /registration: failed \(add MCP server: HTTP 403\)/);
  assert.match(stdout, /guided steps: https:\/\/guide/);
  assert.ok(calls.length > 0);
});

test('missing token or key: skipped without any request', { skip: !HAVE }, () => {
  const { status, stdout, calls } = run({ IAM_TOKEN: '' });
  assert.equal(status, 0);
  assert.match(stdout, /skipped \(no IAM token/);
  assert.equal(calls.length, 0);
  assert.match(run({ MCP_KEY: '' }).stdout, /skipped \(missing MCP_KEY\)/);
});
