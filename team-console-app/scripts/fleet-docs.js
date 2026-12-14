#!/usr/bin/env node
/**
 * Prints the fleet_policy reference table, or with --write replaces it in docs/team-console.md (between the
 * fleet-settings markers). test/fleet-parity.test.js fails while the docs table is out of date.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DOCS_BEGIN, DOCS_END, fleetSettingsTable } from '../src/fleetDocs.js';

const docsPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'docs', 'team-console.md');
const table = fleetSettingsTable();
if (!process.argv.includes('--write')) {
  process.stdout.write(`${table}\n`);
} else {
  const md = fs.readFileSync(docsPath, 'utf8');
  const start = md.indexOf(DOCS_BEGIN);
  const end = md.indexOf(DOCS_END);
  if (start < 0 || end < start) throw new Error(`docs/team-console.md has no ${DOCS_BEGIN} … ${DOCS_END} block`);
  fs.writeFileSync(docsPath, md.slice(0, start) + table + md.slice(end + DOCS_END.length));
  process.stdout.write('Updated docs/team-console.md\n');
}
