import test from 'node:test';
import assert from 'node:assert/strict';
import { consoleShortcutFromUrl, labelForConsolePath, COMMON_CONSOLE_PAGES } from '../public/consoleLinks.js';
import { migrateDefaultShortcuts, buildDefaultShortcuts } from '../src/defaults.js';

test('a pasted console link gets a label from its path and loses user-specific query noise', () => {
  assert.deepEqual(consoleShortcutFromUrl('https://cloud.ibm.com/iam/groups?bss_account=abc123&interface=ui'), { ok: true, url: 'https://cloud.ibm.com/iam/groups', label: 'Access groups' });
  assert.equal(consoleShortcutFromUrl('cloud.ibm.com/unifiedsupport/cases/').label, 'Support cases');
  assert.equal(consoleShortcutFromUrl('https://cloud.ibm.com/vpc-ext/network/vpcs?region=us-south').url, 'https://cloud.ibm.com/vpc-ext/network/vpcs?region=us-south');
  assert.equal(labelForConsolePath('/iam/groups/AccessGroup-1a2b3c4d5e6f'), 'Access groups');
  assert.equal(labelForConsolePath('/event-notifications/overview'), 'Event notifications');
  assert.equal(consoleShortcutFromUrl('https://paver.cloud.ibm.com/').ok, true);
});

test('only https links on cloud.ibm.com or *.cloud.ibm.com are accepted', () => {
  for (const bad of ['', 'not a url', 'http://cloud.ibm.com/resources', 'https://cloud.ibm.com.evil.example/x', 'https://evilcloud.ibm.com.example/', 'https://example.com/cloud.ibm.com', 'https://user@cloud.ibm.com/']) {
    assert.equal(consoleShortcutFromUrl(bad).ok, false, bad);
  }
  assert.ok(COMMON_CONSOLE_PAGES.every((p) => consoleShortcutFromUrl(`https://cloud.ibm.com${p.path}`).label === p.label));
});

test('default shortcuts: app-duplicating defaults retire only when untouched; team shortcuts stay', () => {
  const defaults = buildDefaultShortcuts({});
  assert.deepEqual(defaults.map((s) => s.label), ['Resource list', 'Projects', 'Access groups', 'Support cases', 'Catalog']);
  const saved = [
    { id: 'resource-list', label: 'Resource list', url: 'https://cloud.ibm.com/resources' },
    { id: 'billing-usage', label: 'Billing & usage', url: 'https://cloud.ibm.com/billing' },
    { id: 'iam-access', label: 'Access (IAM)', url: 'https://cloud.ibm.com/iam/overview' },
    { id: 'account', label: 'Our account', url: 'https://cloud.ibm.com/account/settings' },
    { id: 'sc-1', label: 'Runbook', url: 'https://github.com/acme/runbook' }
  ];
  const next = migrateDefaultShortcuts(saved, defaults);
  assert.deepEqual(next.map((s) => s.id), ['resource-list', 'account', 'sc-1', 'projects', 'access-groups', 'support-cases', 'team-catalog']);
  assert.deepEqual(migrateDefaultShortcuts(next, defaults), next, 'idempotent');
  const oldCatalog = migrateDefaultShortcuts([{ id: 'team-catalog', label: 'Catalogs', url: 'https://cloud.ibm.com/content-mgmt/catalogs' }], defaults);
  assert.deepEqual(oldCatalog.map((s) => [s.label, s.url]), [['Catalog', 'https://cloud.ibm.com/catalog']]);
  const custom = [{ id: 'sc-2', label: 'Wiki', url: 'https://example.com' }];
  assert.equal(migrateDefaultShortcuts(custom, defaults), custom, 'nothing retired: untouched');
});
