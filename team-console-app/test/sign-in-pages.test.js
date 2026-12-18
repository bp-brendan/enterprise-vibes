import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';

import { hexContrast } from '../public/brandTokens.js';
import { THEME_IDS, themeTokens } from '../public/themes.js';
import { modeColors, noticePage, readablePair, signInLook, signInPage } from '../src/signInPage.js';
import { HOME, LAUNCH, browser, firstAdmin, workplane } from './passkey-helpers.js';

/** The --si-* values of one block of the page's CSS: { light, dark }. */
function colorsIn(css) {
  const [light, dark] = css.split('@media (prefers-color-scheme: dark)');
  const read = (part) => Object.fromEntries([...part.matchAll(/(--si-[a-z0-9-]+):(#[0-9a-f]{6})/g)].map((m) => [m[1], m[2]]));
  return { light: read(light), dark: read(dark) };
}

const PAIRS = [['--si-ink', '--si-surface', 4.5], ['--si-ink-2', '--si-surface', 4.5], ['--si-link', '--si-surface', 4.5], ['--si-btn-ink', '--si-btn', 4.5], ['--si-btn-ink', '--si-btn-hover', 4.5],
  ['--si-btn-2-ink', '--si-btn-2', 4.5], ['--si-on-bar', '--si-bar', 4.5], ['--si-error-ink', '--si-error-bg', 4.5], ['--si-focus', '--si-surface', 3]];

function assertReadable(css, label) {
  for (const [mode, set] of Object.entries(colorsIn(css))) {
    for (const [fg, bg, min] of PAIRS) assert.ok(hexContrast(set[fg], set[bg]) >= min, `${label} ${mode}: ${fg} ${set[fg]} on ${bg} ${set[bg]} is ${hexContrast(set[fg], set[bg]).toFixed(2)}`);
  }
}

test('every theme, light and dark, gives sign-in pages that read at WCAG AA', () => {
  for (const theme of THEME_IDS) {
    const look = signInLook({ theme, tokens: themeTokens(theme), loginUi: { headerColor: themeTokens(theme).light['--tc-accent-blue'] } });
    assertReadable(look.css, theme);
    assert.match(look.css, /@media \(prefers-color-scheme: dark\)\{:root\{color-scheme:(dark|light);/);
  }
});

test('a custom accent or color that would not read is corrected, never shown as is', () => {
  const mid = ['#ffd43b', '#777777', '#ff00ff', '#00ff00', '#0000ff', '#808080', '#ffffff', '#000000', '#7f7f7f', '#b0b0b0'];
  for (const color of mid) {
    const tokens = themeTokens('carbon-white');
    for (const set of [tokens.light, tokens.dark]) Object.assign(set, { '--tc-cta-bg': color, '--tc-cta-ink': color, '--tc-accent-blue': color, '--tc-focus': color });
    assertReadable(signInLook({ tokens, loginUi: { headerColor: color } }).css, color);
  }
  assert.deepEqual(readablePair('#0f62fe', '#ffffff'), { bg: '#0f62fe', ink: '#ffffff' }, 'a pair that reads is kept');
  assert.equal(readablePair('#ffd43b', '#ffffff').ink, '#161616');
  const gray = readablePair('#767676', '#767676', 7);
  assert.ok(hexContrast(gray.ink, gray.bg) >= 7);
  assert.equal(modeColors({}, {}, 'not a color')['--si-bar'], '#000000', 'nothing but #rrggbb reaches the page');
});

test('the look: theme, three fonts from /fonts/, logo, name and footnote; anything odd falls back to the default', () => {
  const tokens = themeTokens('dusk');
  const look = signInLook({ theme: 'dusk', tokens, fonts: { text: 'inter', headings: 'atkinson', code: 'jetbrains-mono' }, loginUi: { tabTitle: 'Atlas Platform', footnote: 'Ask Kim', logoDataUrl: 'data:image/png;base64,AAAA' } });
  assert.deepEqual([look.name, look.footnote, look.logo], ['Atlas Platform', 'Ask Kim', 'data:image/png;base64,AAAA']);
  assert.match(look.css, /url\('\/fonts\/inter\/400\.woff2'\)/);
  assert.match(look.css, /--tc-font-heading: 'Atkinson Hyperlegible'/);
  assert.match(look.css, /--tc-font-mono: 'JetBrains Mono'/);
  assert.doesNotMatch(look.css, /url\('fonts\//);
  assert.equal(colorsIn(look.css).light['--si-canvas'], tokens.light['--tc-canvas'].toLowerCase());
  assert.equal(colorsIn(look.css).dark['--si-canvas'], tokens.dark['--tc-canvas'].toLowerCase());
  assert.equal(colorsIn(look.css).light['--si-bar'], tokens.light['--tc-accent-blue'].toLowerCase(), 'the header is the accent, as on App ID');
  const dark = colorsIn(look.css).dark;
  assert.deepEqual([dark['--si-bar'], dark['--si-on-bar'], dark['--si-bar-edge']], [tokens.dark['--tc-header-bg'], tokens.dark['--tc-header-ink'], tokens.dark['--tc-accent-blue']].map((c) => c.toLowerCase()), 'dark: the theme\'s dark header with its dark accent as a line');
  // Gray 100 is dark in both: the page says so, so form controls match.
  assert.match(signInLook({ theme: 'carbon-g100', tokens: themeTokens('carbon-g100') }).css, /:root\{color-scheme:dark;/);
  const odd = signInLook({ theme: 'nope', tokens: { light: { '--tc-canvas': 'red;}body{x' } }, fonts: { text: '../x' }, loginUi: { logoDataUrl: 'javascript:alert(1)', tabTitle: '' } });
  assert.equal(odd.logo, '/brand/workplane-logo.png');
  assert.equal(odd.name, 'Workplane');
  assert.doesNotMatch(odd.css, /red|body\{|\.\.\//);
  assert.equal(signInLook().name, 'Workplane', 'storage unreadable: the default look');
});

test('pages: the CSP allows exactly the inline look by hash, and every page has the name and the independence statement', () => {
  const cfg = { theme: 'forest', tokens: themeTokens('forest'), loginUi: { tabTitle: 'Atlas <Platform>' } };
  for (const { html, csp } of [signInPage({ cfg }), noticePage({ cfg, title: 'Signed in', bodyHtml: '<p>ok</p>', script: '/signedIn.js' }), noticePage({ cfg, title: 'Open', forms: true })]) {
    const css = html.match(/<style>([\s\S]*?)<\/style>/)[1];
    assert.ok(csp.includes(`'sha256-${createHash('sha256').update(css).digest('base64')}'`));
    assert.doesNotMatch(csp, /unsafe/);
    assert.match(html, /Atlas &lt;Platform&gt;/);
    assert.match(html, /An independent product by Best Practice\. Not affiliated with or endorsed by IBM\./);
    assert.doesNotMatch(html, /\son\w+=|style="/);
  }
  assert.match(noticePage({ cfg, title: 'x', forms: true }).csp, /form-action 'self'/);
  assert.match(noticePage({ cfg, title: 'x' }).csp, /form-action 'none'/);
});

test('served: the sign-in page and its notices follow Customize, without anyone signed in', async (t) => {
  await workplane(async ({ srv }) => {
    const admin = await firstAdmin(srv);
    const tokens = themeTokens('ocean');
    tokens.light['--tc-accent-blue'] = '#ffd43b'; // a custom accent that white text can't sit on
    const saved = await admin.json('/api/config', { method: 'PUT', body: { theme: 'ocean', tokens, fonts: { text: 'source-sans-3', headings: 'plex-serif', code: 'plex-mono' } } });
    assert.equal(saved.status, 200);
    const stranger = browser(srv);
    for (const p of ['/auth/login', '/auth/passkey', '/auth/callback']) {
      const res = await stranger.fetch(p);
      const html = await res.text();
      assert.match(res.headers.get('content-security-policy'), /style-src 'self' 'sha256-/, p);
      assert.match(html, /--si-bar:#ffd43b;--si-on-bar:#161616/, p);
      assert.match(html, /url\('\/fonts\/source-sans-3\/400\.woff2'\)/, p);
      assert.match(html, new RegExp(`--si-canvas:${tokens.dark['--tc-canvas'].toLowerCase()}`), p);
      assert.match(html, /An independent product by Best Practice/, p);
    }
    assert.equal((await stranger.fetch('/fonts/source-sans-3/400.woff2')).status, 200);
  }, { t, env: { DEMO_MODE: 'false' } });
});

test('limits: one caller is slowed after 30 a minute, with Retry-After; others still sign in; the launch link gets a page', async (t) => {
  await workplane(async ({ srv, clock, lines }) => {
    const flooder = browser(srv);
    const headers = { 'X-Forwarded-For': '203.0.113.9' };
    const statuses = [];
    for (let i = 0; i < 32; i += 1) statuses.push((await flooder.fetch('/auth/passkey/signin/start', { method: 'POST', body: {}, headers })).status);
    assert.deepEqual([statuses.slice(0, 30).every((s) => s === 200), statuses.slice(30)], [true, [429, 429]]);
    const slowed = await flooder.fetch('/auth/passkey/signin/finish', { method: 'POST', body: {}, headers });
    assert.equal(slowed.status, 429);
    assert.ok(Number(slowed.headers.get('retry-after')) >= 1);
    assert.deepEqual(await slowed.json(), { error: 'Too many sign-in attempts just now. Wait a minute, then try again.', code: 'slow_down' });
    const links = [];
    for (let i = 0; i < 61; i += 1) links.push((await flooder.fetch('/auth/passkey/link', { method: 'POST', body: { invite: 'x' }, headers })).status);
    assert.deepEqual([links.slice(0, 60).includes(429), links[60]], [false, 429], 'an invite link takes three requests: twice the allowance');
    for (let i = 0; i < 30; i += 1) await flooder.fetch(`/launch?token=${LAUNCH}`, { headers });
    const launch = await flooder.fetch(`/launch?token=${LAUNCH}`, { headers });
    assert.deepEqual([launch.status, launch.headers.get('content-type')], [429, 'text/html; charset=utf-8']);
    assert.match(await launch.text(), /Try again in a minute/);
    assert.ok(lines.some((l) => l.includes('"sign-in-limited"')) && !lines.some((l) => l.includes('203.0.113.9')), 'logged without the address');
    // Someone else is not affected, and the status read is never limited.
    const admin = await firstAdmin(srv);
    assert.equal(await admin.me(), `admin ${'admin@corp.example'}`);
    assert.equal((await flooder.fetch('/auth/passkey/status', { headers })).status, 200);
    clock.at += 61_000;
    assert.equal((await flooder.fetch('/auth/passkey/signin/start', { method: 'POST', body: {}, headers })).status, 200);
    assert.equal(HOME.startsWith('https://'), true);
  }, { t, overrides: { signInLimiter: undefined } });
});

test('saving only the sign-in text keeps the color and logo; clearing the logo still clears it', async (t) => {
  await workplane(async ({ srv }) => {
    const admin = await firstAdmin(srv);
    const logo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const first = await admin.json('/api/login-ui', { method: 'PUT', body: { headerColor: '#8a3ffc', logoDataUrl: logo, footnote: 'old' } });
    assert.deepEqual([first.status, first.loginUi.headerColor], [200, '#8a3ffc']);
    const text = await admin.json('/api/login-ui', { method: 'PUT', body: { tabTitle: 'Atlas', footnote: 'Ask Kim' } });
    assert.deepEqual([text.loginUi.headerColor, text.loginUi.logoDataUrl, text.loginUi.tabTitle, text.loginUi.footnote], ['#8a3ffc', logo, 'Atlas', 'Ask Kim']);
    const html = await (await browser(srv).fetch('/auth/login')).text();
    assert.match(html, /--si-bar:#8a3ffc/);
    assert.ok(html.includes(logo));
    const cleared = await admin.json('/api/login-ui', { method: 'PUT', body: { clearLogo: true } });
    assert.deepEqual([cleared.loginUi.logoDataUrl, cleared.loginUi.headerColor, cleared.loginUi.tabTitle], ['', '#8a3ffc', 'Atlas']);
  }, { t });
});
