import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import net from 'node:net';
import test from 'node:test';

import { OPEN_BODY_BYTES, hasArrived, readBody, requestUrl, settleBody } from '../src/request.js';
import { createSessionGuard } from '../src/sessionGuard.js';

const MB = 1024 * 1024;

/** A server that runs `handle(req)` and answers with what it returns, or with the status it throws. */
async function serve(t, handle) {
  const server = http.createServer(async (req, res) => {
    try {
      res.end(String(await handle(req)));
    } catch (err) {
      res.writeHead(err.statusCode || 500).end(err.message);
    }
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const url = `http://127.0.0.1:${server.address().port}`;
  return { url, port: server.address().port, post: (body) => fetch(url, { method: 'POST', body }) };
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

test('more than 1 MB is only taken from someone with a way in, and they are asked about once', async (t) => {
  let asked = 0;
  let yes = false;
  const s = await serve(t, async (req) => {
    await settleBody(req, { limit: 5 * MB, known: async () => { asked += 1; return yes; } });
    return (await readBody(req, 5 * MB)).length;
  });
  assert.equal(await (await s.post('x'.repeat(OPEN_BODY_BYTES))).text(), String(OPEN_BODY_BYTES));
  assert.equal(asked, 0);
  assert.equal((await s.post('x'.repeat(3 * MB))).status, 401);
  yes = true;
  asked = 0;
  assert.equal(await (await s.post('x'.repeat(3 * MB))).text(), String(3 * MB));
  assert.equal(asked, 1);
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
