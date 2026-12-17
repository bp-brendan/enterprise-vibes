// A request someone keeps open: the headers now, the body when the test says so. For both apps' tests.
import http from 'node:http';

/** Sends the headers (and a first byte of the body), and resolves once the server is handling it: `finish()` sends the rest. */
export async function heldOpen(who, pathname, { method = 'POST', body = {}, headers = {} } = {}) {
  const { srv, jar } = who;
  const text = JSON.stringify(body);
  const arrived = new Promise((resolve) => srv.server.once('request', resolve));
  const req = http.request(srv.baseUrl, {
    path: pathname, // as it is: a URL would tidy it up first
    method,
    agent: false,
    headers: { 'Content-Type': 'application/json', 'Transfer-Encoding': 'chunked', Origin: who.origin, ...(jar.size ? { Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } : {}), ...headers }
  });
  const answer = new Promise((resolve, reject) => {
    req.on('error', reject).on('response', async (res) => {
      let out = '';
      for await (const chunk of res) out += chunk;
      resolve({ status: res.statusCode, headers: res.headers, text: out });
    });
  });
  answer.catch(() => {}); // reported by finish()
  req.write(text.slice(0, 1));
  await arrived;
  await new Promise((resolve) => setTimeout(resolve, 15)); // long enough for a check that doesn't wait for the body
  return {
    async finish() {
      req.end(text.slice(1));
      return answer;
    }
  };
}
