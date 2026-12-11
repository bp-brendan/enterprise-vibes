#!/usr/bin/env node
// One-off: vendors Carbon Web Components (official CDN build of the pinned version), a Carbon CSS
// subset (theme tokens, reset, CSS grid) and IBM Plex Sans into app/public/_carbon/<version>/.
// Node built-ins only. Run from anywhere:  node app/scripts/vendor-carbon.mjs [--version 2.69.0]
//
// Sources (all Apache-2.0 except IBM Plex, which is SIL OFL-1.1):
//   - JS:    https://1.www.s81c.com/common/carbon/web-components/version/v<version>/<component>.min.js
//            (the CDN build published by the Carbon team for exactly this npm version; it uses shared
//            relative ESM chunks, which this script follows and downloads)
//   - CSS:   npm @carbon/styles css/styles.css (subset: reset, :root tokens, theme zones, grid)
//   - Fonts: npm @ibm/plex-sans fonts/split/woff2 (Latin1 + Latin2 subsets, 300/400/400i/600)
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTarball, readTarEntries } from './lib/npm-tarball.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, '..');

const args = process.argv.slice(2);
function arg(name, fallback) {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}

const VERSION = arg('version', '2.69.0');
const STYLES_VERSION = arg('styles-version', '1.121.0'); // lowest @carbon/styles satisfying web-components' range
const PLEX_VERSION = arg('plex-version', '2.0.0');
const CDN = `https://1.www.s81c.com/common/carbon/web-components/version/v${VERSION}`;
const OUT = path.join(APP_ROOT, 'public', '_carbon', VERSION);

// Component directories (= CDN entry names) vendored. Keep in sync with VENDORED_ENTRIES in
// app/src/carbon/components.json (written by build-carbon-manifest.mjs from this list).
export const ENTRIES = [
  'accordion',
  'breadcrumb',
  'button',
  'checkbox',
  'combo-box',
  'content-switcher',
  'data-table',
  'dropdown',
  'fluid-form',
  'fluid-select',
  'fluid-text-input',
  'form',
  'form-group',
  'heading',
  'icon-button',
  'inline-loading',
  'layer',
  'link',
  'list',
  'loading',
  'modal',
  'notification',
  'number-input',
  'pagination',
  'progress-bar',
  'progress-indicator',
  'radio-button',
  'search',
  'select',
  'stack',
  'structured-list',
  'tabs',
  'tag',
  'text-input',
  'textarea',
  'tile',
  'toggle',
  'tooltip',
  'ui-shell'
];

const FONT_WEIGHTS = [
  ['Light', 300, 'normal'],
  ['Regular', 400, 'normal'],
  ['Italic', 400, 'italic'],
  ['SemiBold', 600, 'normal']
];
const FONT_SUBSETS = {
  Latin1:
    'U+0000, U+000D, U+0020-007E, U+00A0-00A3, U+00A4-00FF, U+0131, U+0152-0153, U+02C6, U+02DA, U+02DC, U+2013-2014, U+2018-201A, U+201C-201E, U+2020-2022, U+2026, U+2030, U+2039-203A, U+2044, U+20AC, U+2122, U+2212, U+FB01-FB02',
  Latin2:
    'U+0100-024F, U+0259, U+1E00-1EFF, U+20A0-20AB, U+20AD-20CF, U+2C60-2C7F, U+A720-A7FF, U+FB01-FB02'
};

// ---------------------------------------------------------------------------
// JS: follow relative ESM imports from each CDN entry
// ---------------------------------------------------------------------------
const IMPORT_RE = /(?:\bfrom\s*|\bimport\s*\(?\s*)["'`](\.\/[A-Za-z0-9._-]+\.js)["'`]/g;

async function fetchText(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

async function vendorJs(files) {
  const queue = ENTRIES.map((e) => `${e}.min.js`);
  const seen = new Set();
  const external = new Set();
  while (queue.length) {
    const name = queue.shift();
    if (seen.has(name)) continue;
    seen.add(name);
    const buf = await fetchText(`${CDN}/${name}`);
    const text = buf.toString('utf8');
    for (const m of text.matchAll(IMPORT_RE)) {
      const dep = m[1].slice(2);
      if (!seen.has(dep)) queue.push(dep);
    }
    for (const m of text.matchAll(/https?:\/\/[A-Za-z0-9.-]+\.[a-z]{2,}[^\s"'`)]*/g)) {
      if (!/npmjs\.com|w3\.org|github\.com|carbondesignsystem\.com|apache\.org|ibm\.com\/(?:design|standards)/.test(m[0])) {
        external.add(m[0].slice(0, 120));
      }
    }
    files.set(`js/${name}`, buf);
  }
  const entryLines = ENTRIES.map((e) => `import './js/${e}.min.js';`).join('\n');
  files.set(
    'carbon.js',
    Buffer.from(
      `/**\n * @license Apache-2.0. Carbon Web Components v${VERSION} (IBM Corp.), vendored for Enterprise Vibes Clubhouse.\n * Loads every vendored component. Pages may instead load individual entries from ./js/<component>.min.js.\n */\n${entryLines}\n`,
      'utf8'
    )
  );
  return { modules: seen.size, external: [...external] };
}

// ---------------------------------------------------------------------------
// CSS: subset @carbon/styles to reset + tokens + theme zones + CSS grid + layer + a11y helpers
// ---------------------------------------------------------------------------
const KEEP_CLASS = [
  /^cds--(white|g10|g90|g100)$/,
  /^cds--layer-(one|two|three)$/,
  /^cds--layer__with-background$/,
  /^cds--css-grid/,
  /^cds--subgrid/,
  /^cds--grid-column-hang$/,
  /^cds--col-(span|start|end)-/,
  /^cds--(sm|md|lg|xlg|max)\\:col-(span|start|end)-/,
  /^cds--aspect-ratio/,
  /^cds--visually-hidden$/,
  /^cds--assistive-text$/
];

function splitTopLevel(text, sep) {
  const parts = [];
  let depth = 0;
  let cur = '';
  for (const ch of text) {
    if (ch === '(' || ch === '[') depth += 1;
    if (ch === ')' || ch === ']') depth -= 1;
    if (ch === sep && depth === 0) {
      parts.push(cur);
      cur = '';
    } else cur += ch;
  }
  parts.push(cur);
  return parts.map((p) => p.trim()).filter(Boolean);
}

function keepSelector(sel) {
  if (sel.includes('#')) return false;
  const classes = [...sel.matchAll(/\.((?:\\.|[A-Za-z0-9_-])+)/g)].map((m) => m[1]);
  if (classes.length === 0) return !/\[/.test(sel) || /^\s*\[dir/.test(sel);
  return classes.every((c) => KEEP_CLASS.some((re) => re.test(c)));
}

function parseBlocks(css) {
  // Returns [{prelude, body}] for top-level blocks (comments already stripped).
  const blocks = [];
  let i = 0;
  while (i < css.length) {
    const open = css.indexOf('{', i);
    const semi = css.indexOf(';', i);
    if (open === -1) break;
    if (semi !== -1 && semi < open) {
      // at-statement like @charset/@import: skip
      i = semi + 1;
      continue;
    }
    const prelude = css.slice(i, open).trim();
    let depth = 1;
    let j = open + 1;
    let quote = null;
    while (j < css.length && depth > 0) {
      const ch = css[j];
      if (quote) {
        if (ch === '\\') j += 1;
        else if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === '{') depth += 1;
      else if (ch === '}') depth -= 1;
      j += 1;
    }
    blocks.push({ prelude, body: css.slice(open + 1, j - 1) });
    i = j;
  }
  return blocks;
}

function minifyDecls(body) {
  return body
    .split(';')
    .map((d) => d.trim().replace(/\s*:\s*/, ':').replace(/\s+/g, ' '))
    .filter(Boolean)
    .join(';');
}

function subsetCss(css) {
  const out = [];
  for (const { prelude, body } of parseBlocks(css)) {
    if (prelude.startsWith('@media') || prelude.startsWith('@supports') || prelude.startsWith('@layer')) {
      const inner = subsetCss(body);
      if (inner) out.push(`${prelude.replace(/\s+/g, ' ')}{${inner}}`);
      continue;
    }
    if (prelude.startsWith('@')) continue; // @font-face (remote URLs), @keyframes, etc.
    const kept = splitTopLevel(prelude, ',').filter(keepSelector);
    if (kept.length) out.push(`${kept.join(',')}{${minifyDecls(body)}}`);
  }
  return out.join('\n');
}

// Carbon spacing/layout tokens are SCSS-only in @carbon/styles; expose them as custom properties so pages
// can write var(--cds-spacing-05) without fallbacks. Values from @carbon/layout (spacing scale).
const SPACING = ['0.125rem', '0.25rem', '0.5rem', '0.75rem', '1rem', '1.5rem', '2rem', '2.5rem', '3rem', '4rem', '5rem', '6rem', '10rem'];
function tokenExtrasCss() {
  const spacing = SPACING.map((v, i) => `--cds-spacing-${String(i + 1).padStart(2, '0')}:${v}`).join(';');
  // Custom elements set display on :host, which beats the UA [hidden] rule; keep `hidden` working on cds-* hosts.
  return `/* Enterprise Vibes addition: Carbon spacing scale as custom properties; [hidden] wins over :host display */\n:root{${spacing}}\n[hidden]{display:none!important}`;
}

function fontFaceCss() {
  const rules = [];
  for (const [weightName, weight, style] of FONT_WEIGHTS) {
    for (const [subset, range] of Object.entries(FONT_SUBSETS)) {
      rules.push(
        `@font-face{font-display:swap;font-family:"IBM Plex Sans";font-style:${style};font-weight:${weight};src:url("./fonts/IBMPlexSans-${weightName}-${subset}.woff2") format("woff2");unicode-range:${range}}`
      );
    }
  }
  return rules.join('\n');
}

async function main() {
  const files = new Map();

  console.log(`Vendoring Carbon Web Components v${VERSION} -> ${path.relative(process.cwd(), OUT)}`);
  const wc = await loadTarball(arg('wc', `@carbon/web-components@${VERSION}`));
  const wcFiles = readTarEntries(wc.bytes, (p) => p === 'LICENSE' || p === 'package.json');
  const wcPkg = JSON.parse(wcFiles.get('package.json').toString('utf8'));
  if (wcPkg.version !== VERSION) throw new Error(`Tarball is ${wcPkg.version}, expected ${VERSION}`);
  files.set('LICENSE-carbon.txt', wcFiles.get('LICENSE'));

  const js = await vendorJs(files);
  console.log(`  JS: ${ENTRIES.length} entries, ${js.modules} modules`);
  if (js.external.length) console.log(`  NOTE external URLs referenced in JS: ${js.external.join(', ')}`);

  const styles = await loadTarball(arg('styles', `@carbon/styles@${STYLES_VERSION}`));
  const stylesFiles = readTarEntries(styles.bytes, (p) => p === 'css/styles.css' || p === 'LICENSE');
  const rawCss = stylesFiles.get('css/styles.css').toString('utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const css = `/*! Carbon Design System (@carbon/styles ${STYLES_VERSION}, Apache-2.0) subset: reset, tokens, themes (.cds--white/.cds--g10/.cds--g90/.cds--g100), layers, CSS grid. IBM Plex Sans (OFL-1.1). */\n${fontFaceCss()}\n${subsetCss(rawCss)}\n${tokenExtrasCss()}\n`;
  files.set('carbon.css', Buffer.from(css, 'utf8'));

  const plex = await loadTarball(arg('plex', `@ibm/plex-sans@${PLEX_VERSION}`));
  const wanted = new Set();
  for (const [w] of FONT_WEIGHTS) for (const s of Object.keys(FONT_SUBSETS)) wanted.add(`fonts/split/woff2/IBMPlexSans-${w}-${s}.woff2`);
  const plexFiles = readTarEntries(plex.bytes, (p) => wanted.has(p) || p === 'LICENSE.txt');
  for (const p of wanted) {
    if (!plexFiles.has(p)) throw new Error(`Missing font ${p}`);
    files.set(`fonts/${path.basename(p)}`, plexFiles.get(p));
  }
  files.set('LICENSE-IBM-Plex.txt', plexFiles.get('LICENSE.txt'));

  await fs.rm(OUT, { recursive: true, force: true });
  const listing = [];
  let total = 0;
  for (const [rel, buf] of [...files.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const full = path.join(OUT, rel);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, buf);
    total += buf.length;
    listing.push({ path: rel, bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex') });
  }
  const vendor = {
    name: 'Carbon Design System (vendored)',
    webComponentsVersion: VERSION,
    stylesVersion: STYLES_VERSION,
    plexSansVersion: PLEX_VERSION,
    sources: {
      js: `${CDN}/<entry>.min.js`,
      webComponentsTarball: wc.url,
      stylesTarball: styles.url,
      plexTarball: plex.url
    },
    licenses: { carbon: 'Apache-2.0 (LICENSE-carbon.txt)', plex: 'SIL OFL-1.1 (LICENSE-IBM-Plex.txt)' },
    entries: ENTRIES,
    totalBytes: total,
    files: listing
  };
  await fs.writeFile(path.join(OUT, 'VENDOR.json'), `${JSON.stringify(vendor, null, 2)}\n`);
  console.log(`  Wrote ${listing.length} files, ${(total / 1024 / 1024).toFixed(2)} MB`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
