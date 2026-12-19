import { createHash } from 'node:crypto';
import { hexContrast, readableInk } from '../public/brandTokens.js';
import { DEFAULT_THEME, fontCss, themeShared, themeTokens } from '../public/themes.js';

/**
 * The pages people see before they're signed in: the passkey page (signing in, and creating a passkey with a launch
 * link or an Admin's invite link) and the small notices around it (launch link, signed in, timed out, slow down). They
 * have the team's look from Customize, as the App ID page did and more: logo, name, footnote, the theme's light and dark
 * colors (with the system's setting), the three fonts, and the accent as the header. What anyone may do is decided by
 * POST /auth/passkey/* (server.js); these pages only ask.
 *
 * Nothing here is secret: it's what the team shows everyone on its sign-in page. Every color is recomputed here from
 * #rrggbb values, and a pair that would read below WCAG AA (a custom accent can) is corrected, so a page always reads.
 */

const DEFAULT_LOGO = '/brand/workplane-logo.png';
const LOGO_RE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i;
const HEX_RE = /^#[0-9a-f]{6}$/i;
const LEGAL = 'An independent product by Quo Vadimus. Not affiliated with or endorsed by IBM. IBM, IBM Cloud, watsonx and Carbon are trademarks of IBM.';
const esc = (text) => String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const hex = (value, fallback) => (HEX_RE.test(String(value || '').trim()) ? String(value).trim().toLowerCase() : fallback);

function rgb(color) {
  return [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
}
function toHex(parts) {
  return `#${parts.map((c) => Math.round(Math.max(0, Math.min(255, c))).toString(16).padStart(2, '0')).join('')}`;
}
/** `color` moved `share` (0 to 1) of the way to `target`. */
const mix = (color, target, share) => toHex(rgb(color).map((c, i) => c + (rgb(target)[i] - c) * share));

/**
 * A background and the text on it that reach `min` contrast: `ink` if it does, else white or near-black, else the
 * background moves away from the ink, a step at a time, until it does.
 */
export function readablePair(bg, ink, min = 4.5) {
  if (hexContrast(ink, bg) >= min) return { bg, ink };
  const best = readableInk(bg).toLowerCase();
  if (hexContrast(best, bg) >= min) return { bg, ink: best };
  const away = best === '#ffffff' ? '#000000' : '#ffffff';
  for (let share = 0.05; share <= 1; share += 0.05) {
    const next = mix(bg, away, share);
    if (hexContrast(best, next) >= min) return { bg: next, ink: best };
  }
  return { bg: away, ink: best };
}

/** `bg`, moved away from `ink` a step at a time until `ink` reads on it at `min`. */
export function behind(ink, bg, min = 4.5) {
  const away = readableInk(ink) === '#FFFFFF' ? '#ffffff' : '#000000'; // a light ink needs a darker background
  for (let share = 0; share <= 1; share += 0.05) {
    const next = mix(bg, away, share);
    if (hexContrast(ink, next) >= min) return next;
  }
  return away;
}

/** `color` if it shows against `bg` at `min`, else `fallback`. */
const shows = (color, bg, min, fallback) => (hexContrast(color, bg) >= min ? color : fallback);

/**
 * The sign-in page's colors for one mode of the team's tokens. `bar`: the header color asked for, `barInk` the text on
 * it (else white or near-black), `edge` a line under the header in the accent (else none).
 */
export function modeColors(set = {}, fallbackSet = {}, bar = '', { barInk = '', edge = '' } = {}) {
  const pick = (key) => hex(set[key], hex(fallbackSet[key], '#000000'));
  const canvas = pick('--tc-canvas');
  const surface = pick('--tc-surface');
  const ink = shows(pick('--tc-ink-primary'), surface, 4.5, readableInk(surface).toLowerCase());
  const ink2 = shows(pick('--tc-ink-secondary'), surface, 4.5, ink);
  const accent = pick('--tc-accent-blue');
  const button = readablePair(pick('--tc-cta-bg'), pick('--tc-cta-ink'));
  const header = readablePair(hex(bar, accent), hex(barInk, readableInk(hex(bar, accent)).toLowerCase()));
  const error = readablePair(pick('--tc-status-red-bg'), pick('--tc-status-red-ink'));
  return {
    '--si-canvas': canvas,
    '--si-surface': surface,
    '--si-subtle': pick('--tc-surface-subtle'),
    '--si-border': pick('--tc-border'),
    '--si-ink': ink,
    '--si-ink-2': ink2,
    '--si-link': shows(accent, surface, 4.5, ink),
    '--si-focus': shows(pick('--tc-focus'), surface, 3, ink),
    '--si-btn': button.bg,
    '--si-btn-ink': button.ink,
    '--si-btn-hover': behind(button.ink, mix(button.bg, button.ink, 0.12)),
    '--si-btn-2': behind(surface, mix(surface, ink, 0.8)),
    '--si-btn-2-ink': surface,
    '--si-bar': header.bg,
    '--si-on-bar': header.ink,
    '--si-bar-edge': hex(edge, header.bg),
    '--si-error-bg': error.bg,
    '--si-error-ink': error.ink,
    '--si-error-border': pick('--tc-status-red-border')
  };
}

/**
 * The team's look for these pages: { name, logo, css }. `cfg`: the stored console settings (may be empty, as when
 * storage can't be read: the default look then). The light set may itself be dark (Gray 90 and 100), so `color-scheme`
 * follows the colors, not the system.
 */
export function signInLook(cfg = {}, teamName = '') {
  const loginUi = cfg.loginUi || {};
  const theme = themeTokens(cfg.theme || DEFAULT_THEME);
  const tokens = cfg.tokens && typeof cfg.tokens === 'object' ? cfg.tokens : {};
  const lightSet = { ...theme.light, ...(tokens.light || {}) };
  const darkSet = { ...theme.dark, ...(tokens.dark || {}) };
  // The header is the accent, as on the App ID page: Customize's one accent (saving the sign-in color sets it too).
  // loginUi.headerColor only when the tokens have none: it can be left behind by an older save.
  const light = modeColors(lightSet, theme.light, hex(tokens.light?.['--tc-accent-blue'], hex(loginUi.headerColor, lightSet['--tc-accent-blue'])));
  // In dark mode, as Workplane itself shows it: the theme's dark header, with the dark accent as a line under it. A
  // bar in the pale dark accent would be the brightest thing on a dark page.
  const dark = modeColors(darkSet, theme.dark, darkSet['--tc-header-bg'], { barInk: darkSet['--tc-header-ink'], edge: darkSet['--tc-accent-blue'] });
  const scheme = (set) => (readableInk(set['--si-canvas']) === '#FFFFFF' ? 'dark' : 'light');
  const focusWidth = /^[1-6]px$/.test(String(tokens.shared?.['--tc-focus-width'] || '')) ? tokens.shared['--tc-focus-width'] : themeShared(cfg.theme)['--tc-focus-width'];
  const lines = (set) => Object.entries(set).map(([k, v]) => `${k}:${v}`).join(';');
  // Fonts are served from /fonts/ for every page here, wherever its address is.
  const fonts = fontCss(cfg.fonts).replace(/url\('fonts\//g, "url('/fonts/");
  const css = `${fonts}\n:root{color-scheme:${scheme(light)};--si-focus-width:${focusWidth};${lines(light)}}\n@media (prefers-color-scheme: dark){:root{color-scheme:${scheme(dark)};${lines(dark)}}}`;
  return {
    name: String(loginUi.tabTitle || cfg.title || teamName || 'Workplane').slice(0, 80),
    logo: LOGO_RE.test(loginUi.logoDataUrl || '') ? loginUi.logoDataUrl : DEFAULT_LOGO,
    footnote: String(loginUi.footnote || '').slice(0, 300),
    css
  };
}

const styleHash = (css) => createHash('sha256').update(css).digest('base64');

/** The CSP for these pages: nothing from elsewhere, no script in the page, and only the look's inline style, by its hash. */
function pageCsp(css, { forms = false } = {}) {
  return `default-src 'none'; script-src 'self'; style-src 'self' 'sha256-${styleHash(css)}'; font-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action ${forms ? "'self'" : "'none'"}; frame-ancestors 'none'`;
}

function head(look, title, extra = '') {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${esc(title)}: ${esc(look.name)}</title>
<link rel="icon" href="/favicon.ico">
<link rel="stylesheet" href="/signIn.css">
<style>${look.css}</style>${extra}
</head>`;
}

const bar = (look) => `<header class="si-bar"><img src="${esc(look.logo)}" alt=""><span>${esc(look.name)}</span></header>`;

/** Returns { html, csp } for the passkey page. */
export function signInPage({ loginUi, title = '', cfg = null } = {}) {
  const look = signInLook(cfg || { loginUi }, title);
  const html = `${head(look, 'Sign in')}
<body data-name="${esc(look.name)}">
${bar(look)}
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
${look.footnote ? `<p class="si-footnote">${esc(look.footnote)}</p>` : ''}
<section id="si-help" class="si-help" aria-label="Help with signing in">
<h2>First time here?</h2>
<p>Ask an Admin of this Workplane for an invite link. You create your passkey with it, without a password.</p>
<h2>Lost every device with your passkey?</h2>
<p>Ask an Admin to reset your sign-in and send you a new link.</p>
<details>
<summary>You’re the Admin</summary>
<p>For a new Workplane, open the <code>launch_link_page</code> output of this deployment in IBM Cloud Projects, choose <strong>Show</strong> next to the value, then open that link. It works once, within 7 days of the deploy that issued it.</p>
<p>If no Admin can sign in any more, change the hidden input <code>rotate_bootstrap_token</code> to any new value (today’s date works) in IBM Cloud Projects and deploy. Then open <code>launch_link_page</code> again, choose <strong>Show</strong> and open the new link. Your Workplane’s settings are not affected.</p>
</details>
</section>
<p class="si-legal">${LEGAL}</p>
</main>
<script type="module" src="/signIn.js"></script>
</body>
</html>
`;
  return { html, csp: pageCsp(look.css) };
}

/**
 * Returns { html, csp } for a small notice in the same look. `bodyHtml` is our own markup: escape anything else in it.
 * `script`: one of our own files, by path. `forms`: the page posts a form back here (the App ID launch link).
 */
export function noticePage({ cfg = {}, teamName = '', title, heading = title, bodyHtml = '', script = '', forms = false } = {}) {
  const look = signInLook(cfg || {}, teamName);
  const html = `${head(look, title)}
<body>
${bar(look)}
<main class="si-main si-notice">
<h1>${heading}</h1>
${bodyHtml}
<p class="si-legal">${LEGAL}</p>
</main>${script ? `\n<script src="${esc(script)}"></script>` : ''}
</body>
</html>
`;
  return { html, csp: pageCsp(look.css, { forms }) };
}
