import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ADMIN_SETTING_KEYS, FLEET_POLICY_SCHEMA, validate } from '../src/repo/schemas.js';

// fleet_policy keys are documented in three places outside the app: the solution and module variables.tf and every
// team-console flavor in ibm_catalog.json. Each key they name must be one the app accepts, so a renamed console
// setting can't leave a deploy-time policy that Teamspace silently ignores.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
// "Keys: a, b.c, d." (or "Keys are console.json paths: ..."): the list ends at the first ". " before a capital.
const KEY_LIST = /Keys(?: are console\.json paths)?:\s*(.+?)\.(?:\s+[A-Z]|\s*$)/;

function documentedKeys(text) {
  const m = KEY_LIST.exec(text);
  assert.ok(m, `no "Keys: ..." list in: ${text.slice(0, 120)}`);
  return m[1].split(',').map((s) => s.trim()).filter(Boolean);
}

async function variableDescription(file) {
  const src = await fs.readFile(path.join(ROOT, file), 'utf8');
  const block = src.split(/^variable "fleet_policy" \{/m)[1];
  assert.ok(block, `${file} has no fleet_policy variable`);
  const desc = /description\s*=\s*"((?:[^"\\]|\\.)*)"/.exec(block);
  assert.ok(desc, `${file} fleet_policy has no description`);
  return desc[1].replace(/\\"/g, '"');
}

test('fleet_policy keys named in Terraform and the catalog are real Admin settings', async () => {
  const known = new Set(ADMIN_SETTING_KEYS);
  const sources = [['solutions/team-console/variables.tf', await variableDescription('solutions/team-console/variables.tf')]];
  const moduleDesc = await variableDescription('modules/team-console-core/variables.tf');
  if (/Keys/.test(moduleDesc)) sources.push(['modules/team-console-core/variables.tf', moduleDesc]);
  const catalog = JSON.parse(await fs.readFile(path.join(ROOT, 'ibm_catalog.json'), 'utf8'));
  for (const product of catalog.products) {
    for (const flavor of product.flavors || []) {
      const input = (flavor.configuration || []).find((c) => c.key === 'fleet_policy');
      if (input?.description && /Keys/.test(input.description)) sources.push([`ibm_catalog.json ${product.name}/${flavor.name}`, input.description]);
      if (input?.default_value) {
        assert.deepEqual(validate(FLEET_POLICY_SCHEMA, JSON.parse(input.default_value)), [], `${flavor.name} default fleet_policy is invalid`);
      }
    }
  }
  assert.ok(sources.length >= 2, 'expected the solution variable and at least one catalog flavor to document fleet_policy keys');
  for (const [where, text] of sources) {
    const keys = documentedKeys(text);
    assert.ok(keys.length > 0, `${where}: empty key list`);
    const unknown = keys.filter((k) => !known.has(k));
    assert.deepEqual(unknown, [], `${where} documents fleet_policy keys Teamspace doesn't accept`);
  }
});

test('the catalog example fleet_policy validates', () => {
  const example = { defaults: { 'assistant.enabled': false }, locked: ['assistant.enabled'] };
  assert.deepEqual(validate(FLEET_POLICY_SCHEMA, example), []);
});
