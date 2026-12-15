// Static dashboard page for an instance. It never reads D1 or shows customer data: Workplane itself runs in
// the customer's own account, so this page only explains how to deploy and open it.
import { withTimeout } from './util.js';
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function dashboardPage(id, user = null) {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Workplane</title>
<style>
  body { font-family: "IBM Plex Sans", system-ui, sans-serif; margin: 0; color: #161616; background: #f4f4f4; }
  main { max-width: 44rem; margin: 0 auto; padding: 2rem 1rem; }
  section { background: #fff; padding: 1.5rem; margin-bottom: 1rem; }
  h1 { font-weight: 400; } code { background: #e0e0e0; padding: 0 .25rem; overflow-wrap: anywhere; }
  a { color: #0f62fe; } li { margin: .5rem 0; }
</style>
</head>
<body>
<main>
  <h1>Your Workplane subscription</h1>
  <section>
    <p>This IBM Cloud service instance is your Workplane subscription. Workplane itself runs in your own IBM Cloud
    account, deployed from the IBM Cloud catalog as the <strong>Workplane</strong> deployable architecture.</p>
    <p>Instance: <code>${esc(id)}</code></p>${user ? `\n    <p>Signed in with IBM Cloud as <strong>${esc(user)}</strong>.</p>` : ''}
  </section>
  <section>
    <h2>Open your Workplane</h2>
    <ol>
      <li>Open <a href="https://cloud.ibm.com/projects">IBM Cloud Projects</a> and pick the project that deployed Workplane.</li>
      <li>Under <strong>Outputs</strong>, open <code>workplane_url</code>. Admins sign in with the email set in <code>admin_emails</code>.</li>
      <li>Not deployed yet? Find <strong>Workplane</strong> in the <a href="https://cloud.ibm.com/catalog">IBM Cloud catalog</a> and choose <strong>Deploy</strong>.</li>
    </ol>
  </section>
  <section>
    <h2>Plans and billing</h2>
    <p>Free costs nothing, one per account. Standard is charged by the month. Planned prices, not final: US$149 each for your
    first 5, US$119 for the 6th to 15th and US$89 from the 16th. We expect the first month to be prorated from the day you
    create it and later months to be charged in full. Deleting stops the next month's charge; we don't expect a refund for
    the current month. Change plan or delete the instance from the <a href="https://cloud.ibm.com/resources">Resource list</a>.</p>
    <p><a href="https://github.com/bp-brendan/enterprise-vibes/blob/main/docs/team-console.md">Workplane guide</a></p>
  </section>
</main>
</body>
</html>`;
  return new Response(html, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': user ? 'private, no-store' : 'public, max-age=300',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
    },
  });
}

// Optional IBM Cloud SSO (Partner Center "Set up IBM Cloud SSO"), following IBM's "Developing an authentication flow":
// 1) dashboard_url redirects to IAM's authorization_endpoint with client_id, redirect_uri, response_type=code and
// state; 2) IAM calls back with ?code&state; 3) the broker exchanges the code at the token_endpoint (Basic client
// credentials, grant_type=authorization_code, response_type=cloud_iam, account=<instance account>). The token is
// used only to confirm the user belongs to the instance's account; it is never stored.
const OIDC_TTL_MS = 3_600_000;
let oidcCache = null; // { url, at, conf }
export function resetSsoCache() {
  oidcCache = null;
}

async function oidc(cfg, fetchImpl, now) {
  const url = `${cfg.iamUrl}/identity/.well-known/openid-configuration`;
  if (oidcCache && oidcCache.url === url && now - oidcCache.at < OIDC_TTL_MS) return oidcCache.conf;
  const res = await fetchImpl(url, withTimeout({ headers: { accept: 'application/json' } }, 5000));
  if (!res.ok) throw new Error(`IAM discovery HTTP ${res.status}`);
  const conf = await res.json();
  if (!conf.authorization_endpoint || !conf.token_endpoint) throw new Error('IAM discovery incomplete');
  oidcCache = { url, at: now, conf };
  return conf;
}

const COOKIE = '__Host-ts_sso';
const plain = (status, text) =>
  new Response(text, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });

export async function ssoStart(cfg, id, fetchImpl, now) {
  let conf;
  try {
    conf = await oidc(cfg, fetchImpl, now);
  } catch {
    oidcCache = null; // IBM: refresh discovery after an error
    return dashboardPage(id); // degrade to the static page rather than lock the customer out
  }
  const nonce = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const q = new URLSearchParams({ client_id: cfg.sso.clientId, redirect_uri: cfg.sso.redirectUri, response_type: 'code', state: `${nonce}.${id}` });
  return new Response(null, {
    status: 302,
    headers: {
      location: `${conf.authorization_endpoint}?${q}`,
      'set-cookie': `${COOKIE}=${nonce}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=600`,
      'cache-control': 'no-store',
    },
  });
}

function cookie(request, name) {
  for (const part of (request.headers.get('cookie') || '').split(/;\s*/)) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i) === name) return part.slice(i + 1);
  }
  return null;
}

function jwtClaims(token) {
  try {
    const p = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(p + '==='.slice((p.length + 3) % 4)), (c) => c.charCodeAt(0))));
  } catch {
    return null;
  }
}

export async function ssoCallback(request, env, cfg, fetchImpl, now) {
  const q = new URL(request.url).searchParams;
  const code = q.get('code');
  const state = q.get('state') || '';
  const dot = state.indexOf('.');
  const nonce = dot > 0 ? state.slice(0, dot) : '';
  const id = dot > 0 ? state.slice(dot + 1) : '';
  const expected = cookie(request, COOKIE);
  if (!code || !nonce || !expected || nonce !== expected || !/^[A-Za-z0-9._:-]{1,200}$/.test(id)) {
    return plain(400, 'Sign-in could not be completed. Open the dashboard again from your IBM Cloud resource list.');
  }
  const inst = await env.DB.prepare('SELECT account_id FROM instances WHERE id = ? AND deleted_at IS NULL').bind(id).first();
  if (!inst) return plain(404, 'This Workplane subscription was not found.');
  let claims = null;
  try {
    const conf = await oidc(cfg, fetchImpl, now);
    const res = await fetchImpl(conf.token_endpoint, withTimeout({
      method: 'POST',
      headers: {
        authorization: 'Basic ' + btoa(`${cfg.sso.clientId}:${env.DASHBOARD_CLIENT_SECRET}`),
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        response_type: 'cloud_iam',
        redirect_uri: cfg.sso.redirectUri,
        code,
        account: inst.account_id,
      }),
    }, 5000));
    if (res.ok) claims = jwtClaims((await res.json()).access_token || '');
  } catch {
    claims = null;
  }
  // Token came straight from IAM over TLS; we only check it is scoped to the instance's account.
  if (!claims || !claims.account || claims.account.bss !== inst.account_id) {
    return plain(403, 'Your IBM Cloud sign-in is not a member of the account that owns this Workplane.');
  }
  const res = dashboardPage(id, String(claims.email || claims.name || claims.iam_id || 'IBM Cloud user').slice(0, 200));
  res.headers.append('set-cookie', `${COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0`);
  return res;
}
