import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import net from 'node:net';
import test from 'node:test';

import { OPEN_BODY_BYTES, SERVER_OPTIONS, beginRequest, hasArrived, readBody, requestUrl, settleBody } from '../src/request.js';
import { createSessionGuard } from '../src/sessionGuard.js';

const MB = 1024 * 1024;

/** A server that runs `handle(req)` and answers with what it returns, or with the status it throws. */
async function serve(t, handle) {
  const server = http.createServer(SERVER_OPTIONS, async (req, res) => {
    beginRequest(req, res);
    try {
      res.end(String(await handle(req)));
    } catch (err) {
      res.writeHead(err.statusCode || 500, err.retryAfterSec ? { 'Retry-After': err.retryAfterSec } : {}).end(err.message);
    }
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const url = `http://127.0.0.1:${server.address().port}`;
  return { server, url, port: server.address().port, post: (body) => fetch(url, { method: 'POST', body }) };
}

test('one address: without the Host header, and refused when it can be read two ways', () => {
  const at = (url) => { const u = requestUrl({ url, headers: { host: 'evil.example' } }); return u.origin + u.pathname + u.search; };
  assert.equal(at('/a/b?x=1'), 'http://localhost/a/b?x=1');
  assert.equal(at('//evil.example/a'), 'http://localhost//evil.example/a');
  assert.equal(at('http://proxy.example/a?x=1'), 'http://localhost/a?x=1');
  assert.equal(at('/a/../b'), 'http://localhost/b');
  for (const bad of ['/a\\b', '/a#b', '/a?x=\\', '/a b', '/a\tb', '*', 'a']) assert.throws(() => requestUrl({ url: bad }), (err) => err.statusCode === 400, bad);
  const req = { url: '/a' };
  assert.equal(requestUrl(req), requestUrl(req), 'the router and the guard get the same one');
});

test('a body is read once, and each reader still has its own limit', async (t) => {
  const s = await serve(t, async (req) => {
    const { error } = await settleBody(req, { limit: 2 * MB, known: () => true });
    assert.equal(Boolean(error) || req.complete, true);
    const all = await readBody(req, 2 * MB);
    return readBody(req, 10).then(() => all.length, (err) => `${all.length} ${err.statusCode}`);
  });
  assert.equal(await (await s.post('12345')).text(), '5');
  assert.equal(await (await s.post('x'.repeat(11))).text(), '11 413');
  assert.equal((await s.post('x'.repeat(2 * MB + 1))).status, 413);
});

test('more than a small body is only taken from someone with a way in, and they are asked about once, before it is read', async (t) => {
  let asked = 0;
  let yes = false;
  const s = await serve(t, async (req) => {
    await settleBody(req, { limit: 5 * MB, known: async () => { asked += 1; assert.equal(req.complete, false); return yes; } });
    return (await readBody(req, 5 * MB)).length;
  });
  assert.equal(await (await s.post('x'.repeat(OPEN_BODY_BYTES))).text(), String(OPEN_BODY_BYTES));
  assert.equal(asked, 0);
  assert.equal((await s.post('x'.repeat(3 * MB))).status, 401);
  yes = true;
  asked = 0;
  assert.equal(await (await s.post('x'.repeat(3 * MB))).text(), String(3 * MB));
  assert.equal(asked, 1);
  // Without saying how much is coming: asked as soon as it's more than a small one, and nothing is lost over that.
  const pieces = async function* () { for (let i = 0; i < 300; i += 1) yield Buffer.alloc(1001, 'ab'); };
  const res = await fetch(s.url, { method: 'POST', body: pieces(), duplex: 'half' });
  assert.equal(await res.text(), String(300 * 1001));
  assert.equal(asked, 2);
});

test('strangers get a fixed amount of memory together: then 503 and when to come back, and all of it is given back', async (t) => {
  const s = await serve(t, async (req) => (await readBody(req, OPEN_BODY_BYTES)).length);
  const some = 'x'.repeat(OPEN_BODY_BYTES - 1);
  const open = [];
  let first = '';
  while (!first && open.length < 260) {
    const socket = net.connect(s.port, '127.0.0.1').on('error', () => {}).on('data', (d) => { first ||= String(d); });
    open.push(socket);
    await once(socket, 'connect');
    await new Promise((resolve) => socket.write(`POST / HTTP/1.1\r\nHost: x\r\nContent-Length: ${OPEN_BODY_BYTES}\r\n\r\n${some}`, resolve));
  }
  for (let i = 0; i < 100 && !first; i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(open.length > 100, 'as many small ones as an instance takes at once are never refused');
  assert.match(first, /^HTTP\/1.1 503 /);
  assert.match(first, /^Retry-After: 5\r$/m);
  for (const socket of open) socket.destroy();
  for (let i = 0; i < 100 && (await s.post(some)).status === 503; i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
  const all = await Promise.all(Array.from({ length: 20 }, async () => (await s.post(some)).status));
  assert.deepEqual([...new Set(all)], [200]);
});

test('an answered request whose body never ends does not keep its connection, or a closing server, waiting', { timeout: 15_000 }, async (t) => {
  const s = await serve(t, async (req) => { await settleBody(req, { limit: 100 }); return (await readBody(req, 100)).length; });
  const socket = net.connect(s.port, '127.0.0.1', () => socket.write('POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 5000\r\n\r\nabc'));
  assert.match(String((await once(socket, 'data'))[0]), /^HTTP\/1.1 413 /);
  await new Promise((resolve) => s.server.close(resolve));
});

test('a body that never ends is given up on, and one that breaks off is not taken for a whole one', async (t) => {
  let heard;
  const s = await serve(t, async (req) => {
    const { error } = await settleBody(req, { limit: 100, timeoutMs: 60 });
    heard?.(error?.statusCode);
    throw error;
  });
  const send = (text) => new Promise((resolve) => {
    const socket = net.connect(s.port, '127.0.0.1', () => socket.write(text));
    socket.on('data', (d) => { resolve(String(d).split('\r\n')[0]); socket.destroy(); }).on('error', () => {});
    s.socket = socket;
  });
  assert.match(await send('POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 50\r\n\r\nabc'), /^HTTP\/1.1 408/);
  const broken = new Promise((resolve) => { heard = resolve; });
  send('POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 50\r\n\r\nabc');
  setTimeout(() => s.socket.destroy(), 20);
  assert.equal(await broken, 400);
});

test('the guard will not say whether a session is good for a change while the request is still arriving', async () => {
  const storage = { getSessionEpoch: async () => 0, bumpSessionEpoch: async () => 1 };
  const guard = createSessionGuard({ secret: 's', storage, cookieName: () => 'c' });
  const cookie = `c=${guard.issue({ method: 'x', ep: 0 })}`;
  const req = { method: 'POST', url: '/', complete: false, headers: { cookie } };
  assert.equal(hasArrived(req), false);
  await assert.rejects(guard.check(req), /before the whole request arrived/);
  assert.ok(await guard.check({ ...req, method: 'GET' }));
  assert.ok(await guard.check({ ...req, complete: true }));
});
