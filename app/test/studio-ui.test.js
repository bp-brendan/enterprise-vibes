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

test('studio UI: People, Data, share-mode badge, team address and device toggle are wired', async () => {
  const html = await read('studio.html');
  const js = await read('studio.js');
  const ids = [
    'shareModeBadge', 'moreMenuBtn', 'headerMenu', 'peopleBtn', 'dataBtn',
    'peopleModal', 'peopleInviteForm', 'peopleEmailInput', 'peopleList', 'peopleTeamUrl', 'copyPeopleTeamUrlBtn', 'peopleRemovalNote',
    'dataModal', 'dataCreateForm', 'dataNewName', 'dataNewAccess', 'dataNewEditOthers', 'dataCollectionList', 'dataDocList',
    'dataLoadMoreBtn', 'dataExportBtn', 'dataImportBtn', 'dataImportInput', 'dataEndpoint',
    'shareTeamBox', 'shareTeamUrl', 'copyShareTeamUrlBtn', 'shareModeTag',
    'paneTabEditor', 'paneTabPreview', 'paneTabAssistant', 'editorPane', 'previewPane', 'assistantPane',
    'viewportMobile', 'viewportTablet', 'viewportDesktop'
  ];
  for (const id of ids) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} in studio.html`);
    assert.match(js, new RegExp(`\\$\\('${id}'\\)`), `${id} looked up in studio.js`);
  }
  // New dialogs follow the existing modal pattern (focus heading, Close button, aria-modal).
  for (const modal of ['peopleModal', 'dataModal']) {
    const m = new RegExp(`<div id="${modal}" class="modal-backdrop hidden" role="dialog" aria-modal="true" aria-labelledby="(\\w+)"`).exec(html);
    assert.ok(m, `${modal} is a labelled modal dialog`);
    assert.match(html, new RegExp(`<h2 id="${m[1]}" tabindex="-1">`));
  }
  assert.match(js, /openModal\(els\.peopleModal/);
  assert.match(js, /openModal\(els\.dataModal/);
  // Device toggle: a labelled group of pressed buttons.
  assert.match(html, /role="group" aria-label="Preview width"/);
  for (const id of ['viewportMobile', 'viewportTablet', 'viewportDesktop']) {
    assert.match(html, new RegExp(`id="${id}"[^>]*aria-pressed="(true|false)"`));
  }
  // Preview iframe: allow-same-origin only for a cross-origin preview with Vibes Data on.
  assert.match(html, /sandbox="allow-scripts allow-forms allow-popups"/);
  assert.match(js, /allow-same-origin/);
  assert.match(js, /origin !== window\.location\.origin/);
  // Responsive design reports.
  assert.match(js, /Responsive check/);
  // Uploads surface the data backup note.
  assert.match(js, /dataNote/);
});

test('studio UI: narrow layout has an accessible Editor / Preview / Assistant tablist', async () => {
  const html = await read('studio.html');
  const js = await read('studio.js');
  assert.match(html, /<div id="paneTabs" class="pane-tabs" role="tablist" aria-label="Studio panes">/);
  for (const [tab, pane] of [['paneTabEditor', 'editorPane'], ['paneTabPreview', 'previewPane'], ['paneTabAssistant', 'assistantPane']]) {
    assert.match(html, new RegExp(`id="${tab}"[^>]*role="tab"[^>]*aria-selected="(true|false)"[^>]*aria-controls="${pane}"`));
  }
  assert.match(js, /setAttribute\('role', 'tabpanel'\)/);
  assert.match(js, /ArrowRight/);
  assert.match(js, /ArrowLeft/);
  assert.match(js, /matchMedia\('\(max-width: 960px\)'\)/);
  assert.match(html, /id="moreMenuBtn"[^>]*aria-expanded="false"[^>]*aria-controls="headerMenu"/);
});

test('studio UI: CSS collapses to one pane, keeps touch targets and fits dialogs on small screens', async () => {
  const css = await read('studio.css');
  const narrow = [...css.matchAll(/@media \(max-width: 960px\) \{([\s\S]*?)\n\}/g)].map((m) => m[1]).join('\n');
  assert.ok(narrow, 'a narrow-screen block exists');
  assert.match(narrow, /\.pane-tabs \{\s*display: grid/);
  assert.match(narrow, /\.header-menu\.open \{\s*display: flex/);
  assert.match(narrow, /data-pane="preview"\] \.preview-pane/);
  assert.match(css, /@media \(max-width: 960px\), \(pointer: coarse\) \{[\s\S]*?min-height: 44px/);
  assert.match(css, /@media \(max-width: 600px\) \{[\s\S]*?\.modal-card,[\s\S]*?width: 100%/);
  assert.match(css, /\.modal-card \{[^}]*max-height: calc\(100dvh - 32px\)[^}]*overflow-y: auto/);
  assert.match(css, /\.preview-stage\[data-device="mobile"\] \.preview-frame \{\s*width: 375px/);
  assert.match(css, /\.preview-stage\[data-device="tablet"\] \.preview-frame \{\s*width: 768px/);
  assert.match(css, /overflow-wrap: anywhere/);
});

test('studio UI: Connect a repo panel is wired (keys shown once, workflow, curl, public-repo watch)', async () => {
  const html = await read('studio.html');
  const js = await read('studio.js');
  const css = await read('studio.css');
  const ids = [
    'repoBtn', 'repoModal', 'repoKeyForm', 'repoKeyLabel', 'repoKeyTtl', 'repoKeyCreateBtn', 'repoKeyReveal', 'repoKeyValue',
    'repoKeyCopyBtn', 'repoKeyList', 'repoWorkflowCode', 'repoCopyWorkflowBtn', 'repoDownloadWorkflowBtn', 'repoCurlCode',
    'repoCopyCurlBtn', 'repoWatchForm', 'repoWatchRepo', 'repoWatchBranch', 'repoWatchSubfolder', 'repoWatchNote',
    'repoHookUrl', 'repoSecretReveal', 'repoSecretValue', 'repoRegenSecretBtn', 'repoStopWatchBtn'
  ];
  for (const id of ids) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} in studio.html`);
    assert.match(js, new RegExp(`\\$\\('${id}'\\)`), `${id} looked up in studio.js`);
  }
  // Sits next to Agent Connect in the header menu, and is a labelled modal like the others.
  assert.match(html, /id="agentBtn"[^\n]*\n\s*<button id="repoBtn"/);
  assert.match(html, /<div id="repoModal" class="modal-backdrop hidden" role="dialog" aria-modal="true" aria-labelledby="repoModalTitle"/);
  assert.match(html, /<h2 id="repoModalTitle" tabindex="-1">Connect a repo<\/h2>/);
  for (const ttl of [30, 90, 180, 365]) assert.match(html, new RegExp(`<option value="${ttl}"`));
  assert.match(html, /Settings &gt; Secrets and variables &gt; Actions/);
  assert.match(js, /openModal\(repoEls\.modal, clearRepoSecrets/, 'the one-time key and secret are cleared when the panel closes');
  assert.match(js, /\/api\/deploy\/keys/);
  assert.match(js, /\/api\/deploy\/watch\/secret/);
  assert.match(js, /ver\.deploy/, 'Versions show deploy snapshots');
  assert.match(css, /\.repo-code \{[^}]*overflow: auto/);
  assert.match(css, /@media \(max-width: 600px\) \{[\s\S]*?\.agent-modal-card \{/);
});
