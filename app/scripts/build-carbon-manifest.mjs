#!/usr/bin/env node
// Derives app/src/carbon/components.json from @carbon/web-components' custom-elements.json
// (old schema: top-level tags[] with name/path/description/attributes) plus the enum declarations
// in the package's .d.ts files, and the hex colours used by the vendored Carbon theme CSS.
// Node built-ins only:  node app/scripts/build-carbon-manifest.mjs [--wc <tgz|name@version>]
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTarball, readTarEntries } from './lib/npm-tarball.mjs';
import { ENTRIES } from './vendor-carbon.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const argVal = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const VERSION = argVal('version', '2.69.0');
const OUT = path.join(APP_ROOT, 'src', 'carbon', 'components.json');
const CSS = path.join(APP_ROOT, 'public', '_carbon', VERSION, 'carbon.css');

// Attribute types that cannot be expressed as an HTML attribute value.
const NON_ATTRIBUTE_TYPE = /=>|\[\]|\{|^Function|^HTMLElement|^Element|NumberFormatOptions|ShouldFilterItem|ColumnSpec|ActionButton|^Date\b/;

function firstSentence(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  const m = t.match(/^(.+?[.!?])(\s|$)/);
  return (m ? m[1] : t).slice(0, 200);
}

function parseEnums(files) {
  const enums = new Map(); // NAME -> [{dir, values}]
  for (const [p, buf] of files) {
    const dir = (p.match(/^es\/components\/([^/]+)\//) || [])[1] || '';
    const text = buf.toString('utf8');
    for (const m of text.matchAll(/export declare enum (\w+)\s*\{([\s\S]*?)\n\}/g)) {
      const values = [...m[2].matchAll(/^\s*(?:\w+|'[^']*'|"[^"]*")\s*=\s*"([^"]*)"/gm)].map((v) => v[1]);
      if (!values.length) continue;
      if (!enums.has(m[1])) enums.set(m[1], []);
      enums.get(m[1]).push({ dir, values });
    }
  }
  return enums;
}

function resolveType(rawType, dir, enums) {
  const type = String(rawType || '').replace(/\s*\|\s*(undefined|null)\b/g, '').trim();
  if (!type) return { t: 'string' };
  if (NON_ATTRIBUTE_TYPE.test(type)) return null;
  if (type === 'boolean') return { t: 'boolean' };
  if (type === 'number') return { t: 'number' };
  if (type === 'string') return { t: 'string' };
  const literals = [...type.matchAll(/"([^"]*)"|'([^']*)'/g)].map((m) => m[1] ?? m[2]);
  if (literals.length && /^(\s*("[^"]*"|'[^']*')\s*\|?)+$/.test(type)) return { t: 'enum', v: literals };
  const named = type.match(/^([A-Z][A-Z0-9_]+)$/);
  if (named && enums.has(named[1])) {
    const defs = enums.get(named[1]);
    const local = defs.find((d) => d.dir === dir);
    const values = local ? local.values : [...new Set(defs.flatMap((d) => d.values))];
    return { t: 'enum', v: values };
  }
  if (/boolean/.test(type)) return { t: 'boolean' };
  return { t: 'string' };
}

async function main() {
  const wc = await loadTarball(argVal('wc', `@carbon/web-components@${VERSION}`));
  const files = readTarEntries(
    wc.bytes,
    (p) => p === 'custom-elements.json' || p === 'package.json' || /^es\/components\/[^/]+\/.*\.d\.ts$/.test(p)
  );
  const pkg = JSON.parse(files.get('package.json').toString('utf8'));
  if (pkg.version !== VERSION) throw new Error(`Tarball is ${pkg.version}, expected ${VERSION}`);
  const cem = JSON.parse(files.get('custom-elements.json').toString('utf8'));
  if (!Array.isArray(cem.tags)) throw new Error('custom-elements.json: expected top-level tags[] (old schema)');
  const enums = parseEnums([...files.entries()].filter(([p]) => p.endsWith('.d.ts')));
  const vendored = new Set(ENTRIES);

  const tags = {};
  const otherTags = new Set();
  for (const tag of cem.tags) {
    const name = String(tag.name || '');
    if (!/^cds-[a-z0-9-]+$/.test(name)) continue; // story/demo elements
    const dir = (String(tag.path || '').match(/components\/([^/]+)\//) || [])[1] || '';
    if (!vendored.has(dir) || name.startsWith('cds-preview-')) {
      otherTags.add(name);
      continue;
    }
    const entry = tags[name] || { entry: dir, d: firstSentence(tag.description), attrs: {} };
    for (const a of tag.attributes || []) {
      const attrName = String(a.name || '').toLowerCase();
      if (!attrName || !/^[a-z][a-z0-9-]*$/.test(attrName)) continue;
      const resolved = resolveType(a.type, dir, enums);
      if (!resolved) continue;
      const out = { ...resolved };
      if (a.deprecatedMessage) out.dep = firstSentence(a.deprecatedMessage) || true;
      const def = a.default !== undefined && a.default !== null ? String(a.default).replace(/^"(.*)"$/, '$1') : undefined;
      if (def && def !== 'undefined' && def.length <= 40 && out.t !== 'boolean') out.def = def;
      entry.attrs[attrName] = out;
    }
    tags[name] = entry;
  }
  for (const n of Object.keys(tags)) otherTags.delete(n);

  let hexColors = [];
  try {
    const css = await fs.readFile(CSS, 'utf8');
    hexColors = [...new Set([...css.matchAll(/#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g)].map((m) => `#${m[1].toLowerCase()}`))].sort();
  } catch {
    console.warn(`WARN: ${CSS} not found; run vendor-carbon.mjs first so theme hex colours are recorded.`);
  }

  const sortedTags = Object.fromEntries(Object.keys(tags).sort().map((k) => [k, tags[k]]));
  const manifest = {
    $comment: 'GENERATED by app/scripts/build-carbon-manifest.mjs from @carbon/web-components custom-elements.json. Do not edit by hand.',
    package: '@carbon/web-components',
    version: VERSION,
    assetBase: `/_carbon/${VERSION}`,
    entries: ENTRIES,
    tags: sortedTags,
    otherTags: [...otherTags].sort(),
    hexColors
  };
  await fs.writeFile(OUT, `${JSON.stringify(manifest)}\n`);
  console.log(`Wrote ${path.relative(process.cwd(), OUT)}: ${Object.keys(sortedTags).length} tags, ${otherTags.size} non-vendored, ${hexColors.length} theme colours`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
