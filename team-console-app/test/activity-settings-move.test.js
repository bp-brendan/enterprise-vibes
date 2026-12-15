import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const appJs = await fs.readFile('public/app.js', 'utf8');

function bodyOf(marker) {
  const start = appJs.indexOf(marker);
  assert.ok(start >= 0, `app.js has ${marker}`);
  const next = appJs.indexOf('\nfunction ', start + 10);
  return appJs.slice(start, next < 0 ? undefined : next);
}

test('Activity drawer has no settings switch, only a pointer to Customize for Admins', () => {
  const drawer = bodyOf('function openActivityDrawer(');
  assert.doesNotMatch(drawer, /switchField/);
  assert.match(drawer, /Change in Customize/);
  assert.match(drawer, /openSettingsDrawer\('layout', \{ section: 'activity' \}\)/);
});

test('Customize → Content & layout has an Activity section with the fleet lock and repo read-only handling', () => {
  const sec = bodyOf('function renderActivitySettingsSection(');
  assert.match(sec, /ui\.switchField/);
  assert.match(sec, /policyLocked\('activityAdminsOnly'\) \|\| repoReadOnly\(\)/);
  assert.match(sec, /policyLockBadge\('activityAdminsOnly'\)/);
  assert.match(appJs, /settingsAccordion\('Activity', [^\n]*renderActivitySettingsSection\(renderPanel\)[^\n]*focusSection === 'activity'/);
});
