// The real app in a process of its own with little memory, for tests that try to fill it. For both apps' tests.
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const self = fileURLToPath(import.meta.url);

if (process.argv[1] === self && process.send) {
  process.on('message', () => process.send({ peakMb: process.resourceUsage().maxRSS / 1024 })); // the most it ever had
  await import(pathToFileURL(process.argv[2]));
}

async function freePort() {
  const probe = net.createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

/** Starts `index` with `heapMb` of JavaScript memory. `peakMb()` is the most memory it has had in all (null: it died). */
export async function startSmallApp(t, { index, heapMb, env }) {
  const dir = await mkdtemp(path.join(tmpdir(), 'small-app-'));
  const port = await freePort();
  const child = fork(self, [fileURLToPath(index)], {
    execArgv: [`--max-old-space-size=${heapMb}`],
    env: { PATH: process.env.PATH, STORAGE_MODE: 'local', DATA_DIR: dir, LOCAL_DATA_DIR: dir, PORT: String(port), PUBLIC_BASE_URL: `http://localhost:${port}`, WATSONX_MOCK: 'true', DISABLE_LIVE_STATUS_FETCH: 'true', ...env },
    stdio: 'ignore'
  });
  const gone = new Promise((resolve) => child.once('exit', resolve));
  t.after(async () => {
    child.kill('SIGKILL');
    await gone;
    await rm(dir, { recursive: true, force: true });
  });
  const alive = () => fetch(`http://127.0.0.1:${port}/healthz`).then((res) => res.ok, () => false);
  for (let i = 0; i < 200 && !(await alive()); i += 1) await new Promise((resolve) => setTimeout(resolve, 50));
  return {
    port,
    alive,
    peakMb: () => Promise.race([gone.then(() => null), new Promise((resolve) => { child.once('message', (m) => resolve(m.peakMb)); child.send('peak', () => {}); })])
  };
}

/**
 * `count` requests at once, each with `bytes` of body in pieces of one byte, left open just before the end: everything the
 * app keeps for them, it keeps at the same time. Returns the statuses answered, once they are ended.
 */
export async function flood(port, { count, bytes, method = 'POST', path: where, headers = {} }) {
  const head = [`${method} ${where} HTTP/1.1`, 'Host: localhost', 'Content-Type: application/json', 'Transfer-Encoding: chunked', ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`), '', ''].join('\r\n');
  const piece = '1\r\na\r\n'.repeat(8 * 1024);
  const open = Array.from({ length: count }, () => {
    const one = { text: '', left: Math.ceil(bytes / 8192), closed: false };
    const socket = net.connect(port, '127.0.0.1');
    const more = () => { while (one.left > 0) { one.left -= 1; if (!socket.write(piece)) return; } };
    socket.on('connect', () => { socket.write(head); more(); }).on('drain', more).on('data', (d) => { one.text += d; }).on('error', () => {}).on('close', () => { one.closed = true; });
    return Object.assign(one, { socket });
  });
  const until = async (done, ms) => { for (const end = Date.now() + ms; Date.now() < end && !open.every(done);) await new Promise((resolve) => setTimeout(resolve, 20)); };
  await until((o) => o.closed || (o.left <= 0 && !o.socket.writableLength), 8000);
  await new Promise((resolve) => setTimeout(resolve, 300));
  for (const o of open) o.socket.end('0\r\n\r\n');
  await until((o) => o.text || o.closed, 8000);
  for (const o of open) o.socket.destroy();
  return open.map((o) => Number(o.text.split(' ')[1]) || 0);
}

/**
 * Strangers send a small app all they can, one way after another: it must stay up, in the memory it has, and answer the
 * next person. Returns the app.
 */
export async function withstands(t, { index, env, api, token, hook = null }) {
  const app = await startSmallApp(t, { index, env, heapMb: 96 });
  const signed = { 'X-GitHub-Event': 'push', 'X-Hub-Signature-256': `sha256=${'a'.repeat(64)}` };
  for (const [what, attack] of Object.entries({
    'large bodies': { count: 4, bytes: 600_000, path: api },
    'large bodies with a made-up key': { count: 8, bytes: 600_000, path: api, headers: { Authorization: `Bearer ${token}` } },
    'many small bodies': { count: 30, bytes: 70_000, path: api },
    'bodies nothing reads': { count: 30, bytes: 70_000, method: 'GET', path: api },
    ...(hook ? { 'made-up deliveries': { count: 4, bytes: 600_000, path: hook, headers: signed } } : {})
  })) {
    const statuses = await flood(app.port, attack);
    assert.deepEqual(statuses.filter((s) => s >= 200 && s < 300), [], what);
    const peak = await app.peakMb();
    assert.ok(peak, `${what}: the app ran out of memory`);
    assert.ok(peak < 220, `${what}: ${Math.round(peak)} MB`);
    assert.equal(await app.alive(), true, what);
  }
  return app;
}

/** One request with a whole body. */
export const send = (port, { method = 'POST', path: where, headers = {}, body }) => new Promise((resolve, reject) => {
  const req = http.request({ port, host: '127.0.0.1', method, path: where, agent: false, headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), ...headers } });
  req.on('error', reject).on('response', async (res) => {
    let text = '';
    for await (const chunk of res) text += chunk;
    resolve({ status: res.statusCode, headers: res.headers, text });
  });
  req.end(body);
});
