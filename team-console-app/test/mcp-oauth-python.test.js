import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fakeIamService, makeTempDir, PROD_ENV, startServer } from './helpers.js';

// The official Python MCP SDK's OAuth client (OAuthClientProvider) against Workplane: discovery from the 401,
// dynamic client registration, PKCE, consent (the "browser" posts Allow with a signed-in cookie) and token exchange.
// Runs when Python with `mcp` is installed (CI installs it; set MCP_PYTHON to pick the interpreter).
const PY = process.env.MCP_PYTHON || 'python3';
const hasPythonSdk = spawnSync(PY, ['-c', 'import mcp.client.auth, mcp.client.streamable_http'], { stdio: 'ignore' }).status === 0;

const PY_CLIENT = `
import asyncio, json, re, sys, html, urllib.request, urllib.parse
import mcp.client.streamable_http as sh
from mcp import ClientSession
from mcp.client.auth import OAuthClientProvider
from mcp.shared.auth import OAuthClientMetadata
url, cookie = sys.argv[1], sys.argv[2]

class Mem:
    def __init__(self): self.tokens = None; self.client = None
    async def get_tokens(self): return self.tokens
    async def set_tokens(self, t): self.tokens = t
    async def get_client_info(self): return self.client
    async def set_client_info(self, c): self.client = c

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k): return None
opener = urllib.request.build_opener(NoRedirect)
result = {}

def browser(auth_url):
    page = opener.open(urllib.request.Request(auth_url, headers={'Cookie': cookie})).read().decode()
    req = html.unescape(re.search(r'name="request" value="([^"]+)"', page).group(1))
    body = urllib.parse.urlencode({'request': req, 'decision': 'allow'}).encode()
    post = urllib.request.Request(url.rsplit('/mcp', 1)[0] + '/oauth/authorize', data=body, headers={'Cookie': cookie, 'Content-Type': 'application/x-www-form-urlencoded'})
    try:
        opener.open(post)
    except urllib.error.HTTPError as e:
        q = urllib.parse.parse_qs(urllib.parse.urlparse(e.headers['Location']).query)
        result.update({k: v[0] for k, v in q.items()})

async def redirect_handler(auth_url):
    await asyncio.to_thread(browser, auth_url)

async def callback_handler():
    try:
        from mcp.shared.auth import AuthorizationCodeResult
        return AuthorizationCodeResult(code=result['code'], state=result.get('state'), iss=result.get('iss'))
    except ImportError:
        return result['code'], result.get('state')

async def main():
    meta = OAuthClientMetadata(client_name='Python SDK test', redirect_uris=['http://127.0.0.1:3030/callback'], grant_types=['authorization_code', 'refresh_token'], response_types=['code'])
    provider = OAuthClientProvider(server_url=url, client_metadata=meta, storage=Mem(), redirect_handler=redirect_handler, callback_handler=callback_handler)
    if hasattr(sh, 'streamablehttp_client'):
        cm = sh.streamablehttp_client(url, auth=provider)
    else:
        cm = sh.streamable_http_client(url, http_client=sh.create_mcp_http_client(auth=provider))
    async with cm as streams:
        async with ClientSession(streams[0], streams[1]) as s:
            await s.initialize()
            tools = await s.list_tools()
            res = await s.call_tool('get_team_notes', {})
            print(json.dumps({'tools': len(tools.tools), 'isError': bool(getattr(res, 'isError', False) or getattr(res, 'is_error', False))}))
asyncio.run(asyncio.wait_for(main(), 30))
`;

test('real Python SDK OAuth client: discovery, registration, PKCE, consent and MCP calls', { skip: hasPythonSdk || process.env.MCP_PYTHON ? false : 'Python mcp SDK not installed' }, async () => {
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService(), mcpLog: null, oauthLimiter: { take: () => true } });
  const dir = await makeTempDir('tc-pyoauth-');
  try {
    const script = path.join(dir, 'client.py');
    await fs.writeFile(script, PY_CLIENT);
    const child = spawn(PY, ['-I', script, `${srv.baseUrl}/mcp`, srv.cookieFor('admin@corp.example', 'admin')]);
    let out = '';
    let errOut = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (errOut += d));
    const code = await new Promise((resolve) => {
      const timer = setTimeout(() => child.kill('SIGKILL'), 45_000);
      child.on('close', (c) => { clearTimeout(timer); resolve(c); });
    });
    assert.equal(code, 0, errOut.slice(-3000));
    const result = JSON.parse(out.trim().split('\n').pop());
    assert.ok(result.tools > 0);
    assert.equal(result.isError, false);
    const grant = (await srv.auth.listMcpTokens()).find((k) => k.source === 'oauth');
    assert.equal(grant.label, 'Python SDK test');
    assert.ok(grant.useCount >= 1);
  } finally {
    await srv.close();
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});
