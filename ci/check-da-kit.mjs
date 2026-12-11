#!/usr/bin/env node
// Fail if any kit-managed file in an app was edited by hand. Copy this script into each consuming repo's CI.
// Usage: node check.mjs <app src dir>
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const target = process.argv[2] || '.';
const manifest = JSON.parse(await readFile(path.join(target, 'da-kit.json'), 'utf8'));
let bad = 0;
for (const [name, sha] of Object.entries(manifest.files)) {
  const got = createHash('sha256').update(await readFile(path.join(target, name), 'utf8')).digest('hex');
  if (got !== sha) {
    console.error(`${path.join(target, name)} differs from da-kit v${manifest.version}. Change it in da-kit and re-sync.`);
    bad += 1;
  }
}
if (bad) process.exit(1);
console.log(`${target}: ${Object.keys(manifest.files).length} da-kit v${manifest.version} files match.`);
