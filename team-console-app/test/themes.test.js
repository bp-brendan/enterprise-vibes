import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hexContrast } from '../public/brandTokens.js';
import {
  DEFAULT_FONTS,
  BODY_TEXT_PAIRS,
  DEFAULT_THEME,
  ENHANCED_CONTRAST_EXCEPTIONS,
  FONT_IDS,
  FONTS,
  fontCss,
  fontPreloads,
  fontAdjustments,
  effectiveTextPx,
  HIGH_CONTRAST_UI_PAIRS,
  normalizeFonts,
  TEXT_PAIRS,
  THEME_IDS,
  THEMES,
  themeTokens,
  UI_PAIRS
} from '../public/themes.js';
import { DEFAULT_DESIGN_TOKENS } from '../src/defaults.js';
import { configPatchFromConsoleJson, consoleJsonFromConfig } from '../src/repo/export.js';
import { CONSOLE_SCHEMA, validate } from '../src/repo/schemas.js';
import { withThemeTokens } from '../src/store.js';
import { PROD_ENV, fakeIamService, startServer } from './helpers.js';

const publicDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

test('the theme set: nine presets, Carbon White first and the default, each a full light and dark token set', () => {
  assert.deepEqual(THEME_IDS, ['carbon-white', 'carbon-g10', 'carbon-g90', 'carbon-g100', 'high-contrast', 'ocean', 'forest', 'dusk', 'sand']);
  assert.equal(DEFAULT_THEME, 'carbon-white');
  assert.deepEqual(DEFAULT_DESIGN_TOKENS.light, THEMES['carbon-white'].light);
  for (const id of THEME_IDS) {
    for (const m of ['light', 'dark']) {
      assert.deepEqual(Object.keys(THEMES[id][m]).sort(), Object.keys(DEFAULT_DESIGN_TOKENS[m]).sort(), `${id} ${m} sets every token`);
      for (const v of Object.values(THEMES[id][m])) assert.match(v, /^#[0-9A-F]{6}$/, `${id} ${m}: ${v}`);
    }
  }
  assert.notEqual(themeTokens('ocean').light, THEMES.ocean.light, 'a fresh copy');
  assert.deepEqual(themeTokens('nope'), themeTokens(DEFAULT_THEME));
});

test('every theme meets WCAG AA in light and dark: text 4.5:1, UI 3:1, High contrast borders 3:1', () => {
  const failures = [];
  for (const id of THEME_IDS) {
    for (const m of ['light', 'dark']) {
      const set = THEMES[id][m];
      const check = (pairs, min) => {
        for (const [fg, bg] of pairs) {
          const ratio = hexContrast(set[fg], set[bg]);
          if (ratio < min) failures.push(`${id} ${m}: ${fg} on ${bg} is ${ratio.toFixed(2)}:1 (needs ${min}:1)`);
        }
      };
      check(TEXT_PAIRS, 4.5);
      check(UI_PAIRS, 3);
      if (THEMES[id].highContrast) check(HIGH_CONTRAST_UI_PAIRS, 3);
    }
  }
  assert.deepEqual(failures, []);
});

test('enhanced contrast (WCAG 1.4.6): body, status and chip text 7:1 in every theme; High contrast 7:1 for everything', () => {
  const failures = [];
  const below7 = new Set();
  for (const id of THEME_IDS) {
    for (const m of ['light', 'dark']) {
      const set = THEMES[id][m];
      const pairs = THEMES[id].highContrast ? [...TEXT_PAIRS, ...UI_PAIRS, ...HIGH_CONTRAST_UI_PAIRS] : TEXT_PAIRS;
      for (const [fg, bg] of pairs) {
        const ratio = hexContrast(set[fg], set[bg]);
        if (ratio >= 7) continue;
        if (!THEMES[id].highContrast && ENHANCED_CONTRAST_EXCEPTIONS.includes(fg)) { below7.add(fg); continue; }
        failures.push(`${id} ${m}: ${fg} on ${bg} is ${ratio.toFixed(2)}:1 (needs 7:1)`);
      }
    }
  }
  assert.deepEqual(failures, []);
  assert.ok(BODY_TEXT_PAIRS.length === 6, 'primary and secondary text on canvas, surface and subtle');
  // Every listed exception is still needed (remove one from the list, and the docs, once it meets 7:1).
  assert.deepEqual([...below7].sort(), [...ENHANCED_CONTRAST_EXCEPTIONS].sort());
});

test('fonts: every family is self-hosted with its OFL licence, and only the chosen ones load', () => {
  for (const id of FONT_IDS) {
    for (const w of FONTS[id].weights) assert.ok(fs.statSync(path.join(publicDir, 'fonts', id, `${w}.woff2`)).size > 1000, `${id} ${w}`);
    assert.match(fs.readFileSync(path.join(publicDir, 'fonts', id, 'OFL.txt'), 'utf8'), /SIL Open Font License, Version 1\.1/);
  }
  const notice = fs.readFileSync(path.join(publicDir, 'fonts', 'NOTICE.md'), 'utf8');
  for (const id of FONT_IDS) assert.ok(notice.includes(FONTS[id].name), `NOTICE lists ${FONTS[id].name}`);

  assert.deepEqual(normalizeFonts({}), DEFAULT_FONTS);
  assert.deepEqual(normalizeFonts({ text: 'plex-mono', code: 'inter', headings: 'atkinson' }), { text: 'plex-sans', headings: 'atkinson', code: 'plex-mono' }, 'each role takes only its own fonts');

  const css = fontCss({ text: 'inter', headings: 'plex-serif', code: 'jetbrains-mono' });
  assert.match(css, /font-family: 'Inter'/);
  assert.match(css, /font-family: 'IBM Plex Serif'/);
  assert.match(css, /font-family: 'JetBrains Mono'/);
  assert.doesNotMatch(css, /IBM Plex Sans'/, 'unused families are not declared');
  assert.ok(css.split('@font-face').slice(1).every((r) => r.includes('font-display: swap')));
  assert.match(css, /--tc-font-heading: 'IBM Plex Serif'/);
  assert.deepEqual(fontPreloads({ text: 'inter', headings: 'atkinson' }), ['fonts/inter/400.woff2', 'fonts/atkinson/700.woff2']);
  assert.deepEqual(fontPreloads(DEFAULT_FONTS), ['fonts/plex-sans/400.woff2', 'fonts/plex-sans/600.woff2']);
});

test('fonts adjust themselves for reading: per-family size-adjust from x-height, thin fonts heavier, no warnings', () => {
  assert.deepEqual(fontAdjustments('plex-sans'), { sizeAdjust: 100, bodyWeight: 400 });
  assert.deepEqual(fontAdjustments('inter'), { sizeAdjust: 100, bodyWeight: 400 }, 'a larger x-height is never shrunk');
  assert.deepEqual(fontAdjustments('atkinson'), { sizeAdjust: 100, bodyWeight: 400 });
  assert.deepEqual(fontAdjustments('source-sans-3'), { sizeAdjust: 110, bodyWeight: 500 });
  assert.deepEqual(fontAdjustments('plex-serif'), { sizeAdjust: 104, bodyWeight: 500 });
  for (const id of Object.keys(FONTS)) {
    assert.ok(fontAdjustments(id).bodyWeight >= 400, id);
    assert.ok(effectiveTextPx(14, id) >= 14, `${id} body text reads at least 14px`);
    assert.ok(effectiveTextPx(16, id) >= 16, `${id} long-form reads at least 16px`);
  }
  const css = fontCss({ text: 'source-sans-3' });
  assert.match(css, /font-family: 'Source Sans 3';[^}]*size-adjust: 110%;/);
  assert.match(css, /--tc-font-text-weight: 500;/);
  assert.doesNotMatch(fontCss(DEFAULT_FONTS), /size-adjust/);
  assert.match(fontCss(DEFAULT_FONTS), /--tc-font-text-weight: 400;/);
});

test('a theme without colors (fleet default, teamspace_config, repo) takes the theme colors; Customize tweaks are kept', () => {
  const current = { theme: 'carbon-white', tokens: structuredClone(DEFAULT_DESIGN_TOKENS) };
  const patched = withThemeTokens({ theme: 'dusk' }, current);
  assert.deepEqual(patched.tokens.light, THEMES.dusk.light);
  assert.equal(patched.tokens.shared['--tc-radius-card'], '20px');
  const tweaked = { theme: 'dusk', tokens: { light: { '--tc-accent-blue': '#123456' } } };
  assert.equal(withThemeTokens(tweaked, current), tweaked);
  assert.equal(withThemeTokens({ theme: 'carbon-white' }, current).tokens, undefined, 'same theme: no change');
  assert.equal(withThemeTokens({ theme: 'high-contrast' }, current).tokens.shared['--tc-focus-width'], '4px');

  // console.json: theme and fonts round-trip; written only when not the defaults.
  assert.equal(consoleJsonFromConfig({ title: 'T', theme: 'carbon-white', fonts: DEFAULT_FONTS }).brand.theme, undefined);
  const json = consoleJsonFromConfig({ title: 'T', theme: 'sand', fonts: { text: 'atkinson', headings: 'plex-sans', code: 'plex-mono' } });
  assert.equal(json.brand.theme, 'sand');
  assert.equal(json.brand.fonts.text, 'atkinson');
  assert.deepEqual(validate(CONSOLE_SCHEMA, json), []);
  assert.ok(validate(CONSOLE_SCHEMA, { version: 1, title: 'T', brand: { theme: 'neon' } }).length);
  assert.ok(validate(CONSOLE_SCHEMA, { version: 1, title: 'T', brand: { fonts: { code: 'inter' } } }).length);
  const patch = configPatchFromConsoleJson({ version: 1, title: 'T', brand: { theme: 'forest' } }, { tokens: DEFAULT_DESIGN_TOKENS });
  assert.equal(patch.theme, 'forest');
  assert.deepEqual(patch.tokens.light, THEMES.forest.light);
});

test('first paint: index.html carries the theme colors, only the chosen fonts, their preloads and a self-only CSP', async () => {
  const srv = await startServer({ ...PROD_ENV }, { iamService: fakeIamService() });
  try {
    const cookie = srv.cookieFor('admin@corp.example', 'admin');
    const put = (body) => fetch(`${srv.baseUrl}/api/config`, { method: 'PUT', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await put({ theme: 'neon' })).status, 400);
    assert.equal((await put({ fonts: { code: 'inter' } })).status, 400);
    const res = await put({ theme: 'ocean', fonts: { text: 'atkinson', headings: 'plex-serif', code: 'jetbrains-mono' } });
    assert.equal(res.status, 200);
    const cfg = await res.json();
    assert.equal(cfg.theme, 'ocean');
    assert.equal(cfg.tokens.light['--tc-header-bg'], THEMES.ocean.light['--tc-header-bg'], 'the API theme switch fills the colors');

    const page = await fetch(`${srv.baseUrl}/`, { headers: { Cookie: cookie } });
    const csp = page.headers.get('content-security-policy');
    assert.match(csp, /font-src 'self';/);
    assert.doesNotMatch(csp, /googleapis|gstatic/);
    const html = await page.text();
    assert.doesNotMatch(html, /fonts\.googleapis\.com/);
    assert.match(html, /<link rel="preload" href="fonts\/atkinson\/400\.woff2" as="font" type="font\/woff2" crossorigin \/>/);
    assert.match(html, /<style id="tc-dynamic-fonts">[^<]*'Atkinson Hyperlegible'[^<]*'IBM Plex Serif'[^<]*'JetBrains Mono'/);
    assert.doesNotMatch(html.match(/<style id="tc-dynamic-fonts">[^<]*/)[0], /Inter'/);
    assert.match(html, new RegExp(`--tc-header-bg: ${THEMES.ocean.light['--tc-header-bg']}`));

    const font = await fetch(`${srv.baseUrl}/fonts/atkinson/400.woff2`);
    assert.equal(font.status, 200);
    assert.equal(font.headers.get('content-type'), 'font/woff2');
    assert.equal((await fetch(`${srv.baseUrl}/fonts/atkinson/OFL.txt`)).headers.get('content-type'), 'text/plain; charset=utf-8');
  } finally {
    await srv.close();
  }
});

test('Customize → Style offers the themes, Reset to theme, the three font roles and Reset to IBM Plex', () => {
  const js = fs.readFileSync(path.join(publicDir, 'app.js'), 'utf8');
  assert.match(js, /for \(const id of THEME_IDS\)/);
  assert.match(js, /text: 'Reset to theme'/);
  assert.match(js, /text: 'Reset to IBM Plex'/);
  assert.doesNotMatch(js, /fontReadabilityWarnings|title: 'Readability'/, 'no warning UI: fonts adjust themselves');
  assert.match(js, /theme: draftTheme,\s*tokens: currentTokens\(\),\s*fonts: draftFonts/);
  assert.match(js, /policyLockBadge\('theme', 'tokens'\)/);
  const css = fs.readFileSync(path.join(publicDir, 'styles.css'), 'utf8');
  assert.match(css, /outline: var\(--tc-focus-width, 3px\) solid var\(--tc-focus, var\(--tc-accent-blue\)\)/);
  assert.match(css, /h1, h2, h3, h4[^{]*\{ font-family: var\(--tc-font-heading/);
});

test('copy fields: the field layer stands out from the drawer surface (visible step, 3:1 edge) and keeps text 4.5:1', () => {
  const css = fs.readFileSync(path.join(publicDir, 'styles.css'), 'utf8');
  const rule = css.match(/\.tc-copy-field \{ background: color-mix\(in srgb, var\(--tc-ink-primary\) (\d+)%, var\(--tc-surface-subtle\)\); box-shadow: inset 0 -1px 0 var\(--tc-ink-secondary\);/);
  assert.ok(rule, 'the copy field uses the field layer and a bottom edge');
  assert.match(css, /\.tc-drawer \{[^}]*background: var\(--tc-surface\);/, 'the drawer sits on --tc-surface');
  const pct = Number(rule[1]) / 100;
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  // color-mix(in srgb, a p%, b): each sRGB channel a·p + b·(1 − p).
  const mix = (a, b, p) => `#${rgb(a).map((c, i) => Math.round(c * p + rgb(b)[i] * (1 - p)).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
  const failures = [];
  for (const id of THEME_IDS) {
    for (const m of ['light', 'dark']) {
      const set = THEMES[id][m];
      const field = mix(set['--tc-ink-primary'], set['--tc-surface-subtle'], pct);
      const step = hexContrast(field, set['--tc-surface']);
      const edge = hexContrast(set['--tc-ink-secondary'], set['--tc-surface']);
      const text = hexContrast(set['--tc-ink-primary'], field);
      if (field === set['--tc-surface'] || step < 1.1) failures.push(`${id} ${m}: field ${field} vs surface is only ${step.toFixed(2)}:1`);
      if (edge < 3) failures.push(`${id} ${m}: edge ${edge.toFixed(2)}:1`);
      if (text < 4.5) failures.push(`${id} ${m}: text on field ${text.toFixed(2)}:1`);
    }
  }
  assert.deepEqual(failures, []);
});
