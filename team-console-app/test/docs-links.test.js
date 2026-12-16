import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { ACCESS_GUIDE, docsUrl } from '../public/docsLinks.js';

const appJs = await fs.readFile('public/app.js', 'utf8');
const { version } = JSON.parse(await fs.readFile('package.json', 'utf8'));

test('docs links open the page of the running release, and main only while the version is unknown', () => {
  const base = 'https://github.com/bp-brendan/enterprise-vibes/blob';
  assert.equal(docsUrl('docs/x.md', '2.8.5'), `${base}/tc-v2.8.5/docs/x.md`);
  assert.equal(docsUrl('docs/x.md', version), `${base}/tc-v${version}/docs/x.md`, 'the version in package.json is a release tag');
  for (const odd of ['', undefined, null, 'dev', '2.8', '../main']) assert.equal(docsUrl('docs/x.md', odd || ''), `${base}/main/docs/x.md`);
});

test('How access works: the page exists, and members and Admins get the link in Access and in the Team panel', async () => {
  assert.match(await fs.readFile(`../${ACCESS_GUIDE}`, 'utf8'), /^# Who can do what, from spin up to spin down/);
  assert.match(appJs, /createExternalLink\(docsUrl\(ACCESS_GUIDE, state\.version\), 'How access works'/, 'opens in a new tab, for this version');
  const access = appJs.slice(appJs.indexOf('async function renderAccessTab('), appJs.indexOf('\nfunction openConnectAiDrawer('));
  // After the Admins' policy block and the members' line, so in neither branch.
  assert.match(access, /Your Admins decide what agents can do\.' \}\)\);\n {2}\}\n {2}panel\.append\(el\('p', \{ class: 'tc-muted-sm tc-access-guide'[^\n]*accessGuideLink\(\), ': who does what/);
  const team = appJs.slice(appJs.indexOf('function openTeamDrawer('));
  assert.match(team.slice(0, team.indexOf('\n/* ', 10)), /\[accessGuideLink\(\), ': who does what during a deploy\.'\]\);\n {4}peoplePanel\.append\(avatarEditorBox, listWrap, agentsBox, accessGuide\);/);
});
