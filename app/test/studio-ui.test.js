import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { createApp } from '../src/server.js';

const PUBLIC = new URL('../public/', import.meta.url);
const read = (name) => fs.readFile(new URL(name, PUBLIC), 'utf8');
const VIEWPORT = /<meta name="viewport" content="width=device-width, initial-scale=1"\s*\/?>/;

test('studio UI: no inline scripts or innerHTML; textContent only', async () => {
  for (const name of ['studio.html', 'login.html', 'revibe.html']) {
    const html = await read(name);
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i, `${name}: every script is an external file`);
    assert.doesNotMatch(html, /\son[a-z]+\s*=/i, `${name}: no inline event handlers`);
  }
  for (const name of ['studio.js', 'revibe.js']) {
    assert.doesNotMatch(await read(name), /innerHTML\s*=|outerHTML\s*=|insertAdjacentHTML/, `${name} builds DOM with createElement/textContent`);
  }
});

test('studio UI: viewport meta on studio, login, revibe and server-rendered pages', async () => {
  for (const name of ['studio.html', 'login.html', 'revibe.html']) {
    assert.match(await read(name), VIEWPORT, name);
  }
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'evibes-ui-'));
  const app = createApp({
    storageMode: 'local',
    localDataDir: dir,
    bootstrapToken: 'ui-test-bootstrap-token-1234567890',
    sessionSecret: 'ui-test-session-secret-abcdef'
  });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  try {
    const confirm = await fetch(`${base}/auth/bootstrap?token=ui-test-bootstrap-token-1234567890`, { redirect: 'manual' });
    assert.equal(confirm.status, 200);
    const html = await confirm.text();
    assert.match(html, VIEWPORT);
    assert.match(html, /@media \(max-width:480px\)/, 'renderPage pages adapt to phones');
    assert.match(html, /min-height:44px/, 'renderPage buttons are touch-sized');
    assert.match(html, /overflow-wrap:anywhere/, 'long URLs and tokens wrap');
    assert.doesNotMatch(html, /<script/);
  } finally {
    app.server.closeAllConnections?.();
    await new Promise((resolve) => app.server.close(resolve));
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('studio UI: People, Data, share-mode badge and team address are wired as panels', async () => {
  const html = await read('studio.html');
  const js = await read('studio.js');
  const ids = [
    'shareModeBadge', 'peopleToggle', 'dataToggle',
    'peoplePanel', 'peopleInviteForm', 'peopleEmailInput', 'peopleList', 'peopleTeamUrl', 'copyPeopleTeamUrlBtn', 'peopleRemovalNote',
    'dataPanel', 'dataCreateForm', 'dataNewName', 'dataNewAccess', 'dataNewEditOthers', 'dataCollectionList', 'dataDocList',
    'dataLoadMoreBtn', 'dataExportBtn', 'dataImportBtn', 'dataImportInput', 'dataEndpoint',
    'shareTeamBox', 'shareTeamUrl', 'copyShareTeamUrlBtn', 'shareModeTag'
  ];
  for (const id of ids) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} in studio.html`);
    assert.match(js, new RegExp(`\\$\\('${id}'\\)`), `${id} looked up in studio.js`);
  }
  // People and Data are header utilities with a panel beside the preview, hidden until the feature is on.
  for (const name of ['people', 'data']) {
    assert.match(html, new RegExp(`<button id="${name}Toggle" class="flyout-toggle hidden" draggable="true" data-util="${name}"[^>]*aria-controls="${name}Panel"`));
    assert.match(html, new RegExp(`<aside id="${name}Panel" class="flyout [\\w-]+" aria-labelledby="${name}PanelTitle">`));
    assert.match(js, new RegExp(`${name}: \\{ panel: els\\.${name}Panel, toggle: els\\.${name}Btn \\}`));
  }
  assert.match(js, /next === 'people' && previous !== 'people'[\s\S]*?refreshPeople\(\)/);
  assert.match(js, /next === 'data' && previous !== 'data'[\s\S]*?refreshDataPanel\(\)/);
  assert.match(js, /previous === 'data' && next !== 'data'\) closeDocs\(\)/);
  // Preview iframe: allow-same-origin only for a cross-origin preview with Vibes Data on.
  assert.match(html, /sandbox="allow-scripts allow-forms allow-popups"/);
  assert.match(js, /allow-same-origin/);
  assert.match(js, /origin !== window\.location\.origin/);
  // Responsive design reports.
  assert.match(js, /Responsive check/);
  // Uploads surface the data backup note.
  assert.match(js, /dataNote/);
});

test('studio UI: CSS keeps touch targets, phone-safe inputs and fits dialogs on small screens', async () => {
  const css = await read('studio.css');
  const narrow = [...css.matchAll(/@media \(max-width: 960px\) \{([\s\S]*?)\n\}/g)].map((m) => m[1]).join('\n');
  assert.match(narrow, /font-size: 16px/, 'fields use 16px text on phones so focusing them does not zoom');
  assert.match(css, /@media \(max-width: 960px\), \(pointer: coarse\) \{[\s\S]*?min-height: 44px/);
  assert.match(css, /@media \(max-width: 600px\) \{[\s\S]*?\.modal-card,[\s\S]*?width: 100%/);
  assert.match(css, /\.modal-card \{[^}]*max-height: calc\(100dvh - 32px\)[^}]*overflow-y: auto/);
  assert.match(css, /overflow-wrap: anywhere/);
});

test('studio UI: Connect a repo panel is wired (keys shown once, workflow, curl, public-repo watch)', async () => {
  const html = await read('studio.html');
  const js = await read('studio.js');
  const css = await read('studio.css');
  const ids = [
    'repoToggle', 'repoPanel', 'repoKeyForm', 'repoKeyLabel', 'repoKeyTtl', 'repoKeyCreateBtn', 'repoKeyReveal', 'repoKeyValue',
    'repoKeyCopyBtn', 'repoKeyList', 'repoWorkflowCode', 'repoCopyWorkflowBtn', 'repoDownloadWorkflowBtn', 'repoCurlCode',
    'repoCopyCurlBtn', 'repoWatchForm', 'repoWatchRepo', 'repoWatchBranch', 'repoWatchSubfolder', 'repoWatchNote',
    'repoHookUrl', 'repoSecretReveal', 'repoSecretValue', 'repoRegenSecretBtn', 'repoStopWatchBtn'
  ];
  for (const id of ids) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} in studio.html`);
    assert.match(js, new RegExp(`\\$\\('${id}'\\)`), `${id} looked up in studio.js`);
  }
  // A header utility after History, with a panel beside the preview like the others.
  assert.match(html, /id="historyToggle"[^\n]*\n(?:\s*<button id="(?:people|data)Toggle"[^\n]*\n)*\s*<button id="repoToggle" class="flyout-toggle" draggable="true" data-util="repo"/);
  assert.match(html, /<aside id="repoPanel" class="flyout [\w-]+" aria-labelledby="repoPanelTitle">/);
  assert.match(html, /<h2 id="repoPanelTitle" class="flyout-title" tabindex="-1">Connect a repo<\/h2>/);
  for (const ttl of [30, 90, 180, 365]) assert.match(html, new RegExp(`<option value="${ttl}"`));
  assert.match(html, /Settings &gt; Secrets and variables &gt; Actions/);
  assert.match(js, /previous === 'repo' && next !== 'repo'\) clearRepoSecrets\(\)/, 'the one-time key and secret are cleared when the panel closes');
  assert.match(js, /\/api\/deploy\/keys/);
  assert.match(js, /\/api\/deploy\/watch\/secret/);
  assert.match(js, /ver\.deploy/, 'Versions show deploy snapshots');
  assert.match(css, /\.repo-code \{[^}]*overflow: auto/);
});
