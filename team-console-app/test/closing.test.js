import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { once } from 'node:events';
import { PROD_ENV, fakeIamService, startServer } from './helpers.js';

// keepAliveTimeout is over 10 minutes, so a connection that goes quiet once the server is closing must be ended by us.
test('a closing server lets go of a request that was answered before all of it arrived', { timeout: 20_000 }, async () => {
  const srv = await startServer(PROD_ENV, { iamService: fakeIamService() });
  const { port } = new URL(srv.baseUrl);
  const socket = net.connect(Number(port), '127.0.0.1').on('error', () => {});
  await once(socket, 'connect');
  const size = 3_000_000;
  socket.write(`POST /oauth/register HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: ${size}\r\n\r\n`);
  const [answer] = await once(socket, 'data');
  assert.match(String(answer), /^HTTP\/1\.1 413 /);
  const closed = srv.close();
  await new Promise((resolve) => setTimeout(resolve, 200));
  socket.write(Buffer.alloc(size, 'x')); // the rest arrives while it's closing
  const started = Date.now();
  await closed;
  assert.ok(Date.now() - started < 4_000, 'closed as soon as the request was done');
  socket.destroy();
});
