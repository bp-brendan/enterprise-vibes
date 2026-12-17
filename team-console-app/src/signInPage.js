import { createHash } from 'node:crypto';
import { readableInk } from '../public/brandTokens.js';

/**
 * The sign-in page for passkeys: signing in, and creating a passkey with a launch link or an Admin's sign-in link. It
 * has the team's title, footnote, logo and color from Customize, as the App ID page does. What anyone may do is decided
 * by POST /auth/passkey/* (server.js); the page itself only asks.
 */

const DEFAULT_LOGO = '/brand/workplane-logo.png';
const LOGO_RE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i;
const esc = (text) => String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Returns { html, csp }: nothing from elsewhere, no script in the page, and only this one inline style, by its hash. */
export function signInPage({ loginUi = {}, title = '' } = {}) {
  const color = /^#[0-9a-f]{6}$/i.test(loginUi.headerColor || '') ? loginUi.headerColor : '#0f62fe';
  const name = loginUi.tabTitle || title || 'Workplane';
  const logo = LOGO_RE.test(loginUi.logoDataUrl || '') ? loginUi.logoDataUrl : DEFAULT_LOGO;
  const css = `:root{--bar:${color};--on-bar:${readableInk(color)}}`;
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Sign in: ${esc(name)}</title>
<link rel="icon" href="/favicon.ico">
<link rel="stylesheet" href="/signIn.css">
<style>${css}</style>
</head>
<body data-name="${esc(name)}">
<header class="si-bar"><img src="${esc(logo)}" alt=""><span>${esc(name)}</span></header>
<main class="si-main">
<h1 id="si-title" tabindex="-1">Sign in</h1>
<p id="si-text">Use your passkey (Face ID, Touch ID, security key or device PIN).</p>
<noscript><p>Signing in with a passkey needs JavaScript. Turn it on for this page, then reload it.</p></noscript>
<div id="si-choices"></div>
<div class="si-actions">
<button id="si-go" class="si-btn" type="button">Sign in with a passkey</button>
<a id="si-next" class="si-btn" href="/" hidden>Open Workplane</a>
<a id="si-more" class="si-btn si-btn-secondary" href="/auth/login" hidden>Go to sign-in</a>
</div>
<p id="si-status" class="si-msg" role="status"></p>
<p id="si-error" class="si-msg si-error" role="alert"></p>
${loginUi.footnote ? `<p class="si-footnote">${esc(loginUi.footnote)}</p>` : ''}
<section id="si-help" class="si-help" aria-label="Help with signing in">
<h2>First time here?</h2>
<p>Ask an Admin of this Workplane for a sign-in link. You create your passkey with it, without a password.</p>
<h2>Lost every device with your passkey?</h2>
<p>Ask an Admin to reset your sign-in and send you a new link.</p>
<details>
<summary>You’re the Admin</summary>
<p>For a new Workplane, open the <code>workplane_launch_url</code> output from IBM Cloud Projects. It works once, within 7 days of the deploy that issued it.</p>
<p>If no Admin can sign in any more, change the hidden input <code>rotate_bootstrap_token</code> to any new value (today’s date works) in IBM Cloud Projects and deploy. Then open the new <code>workplane_launch_url</code>. Your Workplane’s settings are not affected.</p>
</details>
</section>
<p class="si-legal">An independent product by Best Practice. Not affiliated with or endorsed by IBM. IBM, IBM Cloud, watsonx and Carbon are trademarks of IBM.</p>
</main>
<script type="module" src="/signIn.js"></script>
</body>
</html>
`;
  const hash = createHash('sha256').update(css).digest('base64');
  return {
    html,
    csp: `default-src 'none'; script-src 'self'; style-src 'self' 'sha256-${hash}'; font-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`
  };
}
