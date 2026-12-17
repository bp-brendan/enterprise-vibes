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
    bootstrapTokenIssuedAt: new Date().toISOString(),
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

test('studio UI: People, Data, edition (in the ⋮ menu) and team address are wired as panels', async () => {
  const html = await read('studio.html');
  const js = await read('studio.js');
  const ids = [
    'editionLabel', 'peopleItem', 'peopleItemLabel', 'peopleTab', 'dataTab', 'peopleFlyout',
    'peoplePanel', 'peopleInviteForm', 'peopleEmailInput', 'peopleList', 'peopleTeamUrl', 'copyPeopleTeamUrlBtn', 'peopleRemovalNote',
    'dataPanel', 'dataCreateForm', 'dataNewName', 'dataNewAccess', 'dataNewEditOthers', 'dataCollectionList', 'dataDocList',
    'dataLoadMoreBtn', 'dataExportBtn', 'dataImportBtn', 'dataImportInput', 'dataEndpoint',
    'shareTeamBox', 'shareTeamUrl', 'copyShareTeamUrlBtn', 'shareModeTag'
  ];
  for (const id of ids) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} in studio.html`);
    assert.match(js, new RegExp(`\\$\\('${id}'\\)`), `${id} looked up in studio.js`);
  }
  // People and Data share one header utility and panel (People | Data sub-views), hidden until either is on.
  assert.match(html, /<button id="peopleItem" class="hidden" type="button" role="menuitem" aria-controls="peopleFlyout"/);
  assert.doesNotMatch(html, /id="dataToggle"/);
  assert.match(html, /<aside id="peopleFlyout" class="flyout [\w-]+"[^>]*>[\s\S]*?role="tablist"[\s\S]*?data-subview="people"[\s\S]*?data-subview="data"/);
  for (const name of ['people', 'data']) {
    assert.match(html, new RegExp(`<section id="${name}Panel" class="flyout-view [\\w-]+" role="tabpanel" aria-labelledby="${name}Tab"`));
    assert.match(js, new RegExp(`${name}: \\{ panel: els\\.peopleFlyout, view: els\\.${name}Panel, toggle: els\\.peopleItem \\}`));
  }
  // The enable flags still decide what shows: the button needs either feature, each tab its own.
  assert.match(js, /els\.peopleItem\.classList\.toggle\('hidden', !inviteEnabled && !dataEnabled\)/);
  assert.match(js, /els\.peopleTab\.classList\.toggle\('hidden', !inviteEnabled\)/);
  assert.match(js, /els\.dataTab\.classList\.toggle\('hidden', !dataEnabled\)/);
  assert.match(js, /els\.peopleItemLabel\.textContent = inviteEnabled \? 'People' : 'Data'/);
  assert.match(js, /next === 'people' && previous !== 'people'[\s\S]*?refreshPeople\(\)/);
  assert.match(js, /next === 'data' && previous !== 'data'[\s\S]*?refreshDataPanel\(\)/);
  assert.match(js, /previous === 'data' && next !== 'data'\) closeDocs\(\)/);
  // Preview iframe: allow-same-origin for any cross-origin preview (modern builds blank without it), never same-origin.
  assert.match(html, /sandbox="allow-scripts allow-forms allow-popups"/);
  assert.match(js, /allow-same-origin/);
  assert.match(js, /origin !== window\.location\.origin/);
  assert.doesNotMatch(js, /if \(!state\.posture\?\.data\?\.enabled \|\| !url\) return PREVIEW_SANDBOX/);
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
    'repoPanel', 'repoKeyForm', 'repoKeyLabel', 'repoKeyTtl', 'repoKeyCreateBtn', 'repoKeyReveal', 'repoKeyValue',
    'repoKeyCopyBtn', 'repoKeyList', 'repoWorkflowCode', 'repoCopyWorkflowBtn', 'repoDownloadWorkflowBtn', 'repoCurlCode',
    'repoCopyCurlBtn', 'repoWatchForm', 'repoWatchRepo', 'repoWatchBranch', 'repoWatchSubfolder', 'repoWatchNote',
    'repoHookUrl', 'repoSecretReveal', 'repoSecretValue', 'repoRegenSecretBtn', 'repoStopWatchBtn'
  ];
  for (const id of ids) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} in studio.html`);
    assert.match(js, new RegExp(`\\$\\('${id}'\\)`), `${id} looked up in studio.js`);
  }
  // A tab of the Upload panel, not a header utility of its own.
  assert.doesNotMatch(html, /id="repoToggle"/);
  assert.match(html, /<section id="repoPanel" class="flyout-view [\w-]+" role="tabpanel" aria-labelledby="repoTab"/);
  assert.match(html, /<h2 id="repoPanelTitle" class="flyout-title" tabindex="-1">Connect a repo<\/h2>/);
  for (const ttl of [30, 90, 180, 365]) assert.match(html, new RegExp(`<option value="${ttl}"`));
  assert.match(html, /Settings &gt; Secrets and variables &gt; Actions/);
  assert.match(js, /previous === 'repo' && next !== 'repo'\) clearRepoSecrets\(\)/, 'the one-time key and secret are cleared when the panel closes');
  assert.match(js, /\/api\/deploy\/keys/);
  assert.match(js, /\/api\/deploy\/watch\/secret/);
  assert.match(js, /ver\.deploy/, 'History shows deploy snapshots');
  assert.match(css, /\.repo-code \{[^}]*overflow: auto/);
});

test('studio UI: one header — brand, preview controls, Launch, Work with AI, ⋮ in every edition', async () => {
  const html = await read('studio.html');
  const js = await read('studio.js');
  const css = await read('studio.css');
  const header = html.slice(html.indexOf('<header class="shell-header">'), html.indexOf('</header>'));
  const menuAt = header.indexOf('<div id="moreMenu"');
  const bar = header.slice(0, menuAt);
  const menu = header.slice(menuAt);
  // No flavor label in the header bar; the edition lives in the ⋮ menu only.
  assert.doesNotMatch(bar, /editionLabel|Quickstart/);
  assert.match(menu, /<p id="editionLabel" class="more-edition hidden" role="none"><\/p>/);
  assert.match(js, /els\.editionLabel\.textContent = `Edition: \$\{edition\}`/);
  const ids = (part) => [...part.matchAll(/<(?:button|a) id="(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(ids(bar), ['viewportDesktop', 'viewportTablet', 'viewportMobile', 'reloadPreviewBtn', 'screenshotBtn', 'ownerSetupBtn',
    'openSiteBtn', 'aiToggle', 'moreMenuBtn']);
  assert.match(bar, /id="aiToggle"[^>]*aria-label="Work with AI"[\s\S]*?<span class="hdr-label">Work with AI<\/span>/);
  assert.match(js, /\[role\^="menuitem"\]:not\(\.hidden\)/, 'the arrow keys skip People when it is off');
  // Always in ⋮, whatever the width; what doesn't fit in the header goes between Export and Security Posture.
  assert.deepEqual(ids(menu), ['historyItem', 'peopleItem', 'uploadItem', 'shareItem', 'exportItem', 'postureBtn', 'logoutBtn']);
  assert.ok(menu.indexOf('id="exportItem"') < menu.indexOf('id="moreUtils"') && menu.indexOf('id="moreUtils"') < menu.indexOf('id="postureBtn"'));
  for (const [id, panel] of [['historyItem', 'historyPanel'], ['uploadItem', 'uploadFlyout'], ['shareItem', 'sharePanel'], ['exportItem', 'exportPanel']]) {
    assert.match(menu, new RegExp(`id="${id}" type="button" role="menuitem" aria-controls="${panel}"`));
  }
  for (const id of ids(bar).filter((x) => x !== 'ownerSetupBtn')) {
    assert.match(header, new RegExp(`id="${id}"[^>]*aria-label="[^"]+"`), `${id} has an aria-label`);
  }
  assert.match(bar, /<a id="openSiteBtn"[^>]*aria-label="Launch your site \(opens in a new tab\)"[\s\S]*?<span class="hdr-label">Launch<\/span>/);
  assert.match(css, /\.studio-body \.shell-header\.hdr-compact \.flyout-toggle \.hdr-label/);
  // Overflow: header-layout.js decides; studio.js measures with a ResizeObserver and moves whole items into ⋮.
  assert.match(html, /<script src="\/header-layout\.js" defer><\/script>\s*<script src="\/agent-prompt\.js" defer><\/script>\s*<script src="\/token-meter\.js" defer><\/script>\s*<script src="\/ai-edits\.js" defer><\/script>\s*<script src="\/pick-file\.js" defer><\/script>\s*<script src="\/shared-parts\.js" defer><\/script>\s*<script src="\/studio\.js" defer><\/script>/);
  assert.match(js, /HL\.planActions\(items, togglesBox\.clientWidth \+ 0\.5\)/);
  assert.match(js, /new ResizeObserver\(\(\) => layoutHeaderUtils\(\)\)\.observe\(shellHeader\)/);
  assert.match(js, /\[role\^="menuitem"\]/, '⋮ keyboard navigation covers menuitem and menuitemradio');
  // Drag order: stored order wins, new actions slot back in; only while Alt is held (no grab cursor otherwise).
  assert.match(js, /HL\.mergeOrder\(saved, DEFAULT_UTIL_ORDER\)/);
  assert.match(css, /\.flyout-toggles\.is-reordering \.flyout-toggle \{ cursor: grab; \}/);
  assert.match(css, /\.shell-header \{ flex-wrap: nowrap; height: 48px;/);
  // One width for every panel, as wide as the header actions above it; the AI builder opens first on wide screens.
  assert.match(css, /:root \{ --flyout-w: 320px; \}/);
  assert.doesNotMatch(js, /--flyout-w/, 'the same in every edition');
  assert.doesNotMatch(css, /\.flyout\.[\w-]+ \{[^}]*\bwidth: \d/, 'no panel sets its own width');
  assert.match(js, /setFlyout\(window\.matchMedia\('\(min-width: 721px\)'\)\.matches \? 'ai' : null/);
  // Phones keep bottom sheets.
  assert.match(css, /@media \(max-width: 720px\) \{\n  \.flyout[^{]*\{ top: auto; height: 85vh;/);
  assert.match(html, /id="wxLimitNotice"[\s\S]*?id="wxLimitAgentBtn"/);
  assert.match(js, /els\.wxLimitAgentBtn\.addEventListener\('click', \(\) => setFlyout\('agent'\)\)/);
  assert.match(js, /showTokenLimit\(m\.usedUp\)/);
});

test('studio UI: no code view, and no file list: the AI builder works out the file', async () => {
  const html = await read('studio.html');
  const js = await read('studio.js');
  const css = await read('studio.css');
  for (const gone of ['codeEditor', 'saveBtn', 'codeToggle', 'codeFlyout', 'codePanel', 'activeFileSelect', 'wxTokenBar']) {
    assert.doesNotMatch(html + js + css, new RegExp(`\\b${gone}\\b`), gone);
  }
  // Read-only boxes (the agent prompt) and the AI message are the only text areas: no hidden copy of a file.
  assert.deepEqual([...html.matchAll(/<textarea id="(\w+)"/g)].map((m) => m[1]).sort(), ['agentPromptText', 'wxPrompt']);
  assert.doesNotMatch(js, /beforeunload/, 'nothing unsaved to warn about');
  assert.doesNotMatch(html + js, /File to change|wxFileSelect/);
  assert.match(js, /severalFiles\(\) && state\.pageKnown \? `Ask for a change to \$\{state\.previewPage\}…` : 'Ask for a change…'/);
  // The file is fixed when the message is sent: from there on it's a parameter, and the page in the preview can't move it.
  const send = js.slice(js.indexOf('async function sendRequest('), js.indexOf('function offerAnotherFile('));
  assert.match(send, /^async function sendRequest\(request, filePath, said = null\)/);
  assert.doesNotMatch(send, /pickFile\(/);
  // Every save of a page from the studio goes through the check for newer work (an upload replaces on purpose).
  assert.equal(js.match(/apiJson\('\/api\/site\/file', \{/g).length, 2);
  assert.match(js, /open History and choose Restore/, 'an Undo the Carbon check refuses points to History');
});

test('studio UI: Quick Vibes are pills right above the message box, on one line', async () => {
  const html = await read('studio.html');
  const js = await read('studio.js');
  const css = await read('studio.css');
  const form = html.slice(html.indexOf('<form id="wxForm"'), html.indexOf('</form>', html.indexOf('<form id="wxForm"')));
  assert.ok(form.indexOf('id="wxChips"') > 0 && form.indexOf('id="wxChips"') < form.indexOf('id="wxComposer"'), 'pills, then the message box');
  assert.match(form, /id="wxChips" class="wx-chips" role="group" aria-label="Quick Vibes"/);
  assert.equal(html.match(/class="chip-btn" type="button" data-prompt="/g).length, 4);
  assert.equal(form.match(/class="chip-btn"/g).length, 4);
  assert.match(js, /chip\.disabled = Boolean\(show\) \|\| state\.wxDisabled/);
  assert.match(css, /\.wx-chips \{[^}]*height: 44px;[^}]*overflow-x: auto/);
});

test('studio UI: AI tokens pill opens its details; closes on Escape, outside click or leaving it', async () => {
  const html = await read('studio.html');
  const js = await read('studio.js');
  assert.match(html, /<button id="wxTokenPill"[^>]*aria-expanded="false"[^>]*aria-controls="wxTokenPop"/);
  assert.match(html, /<div id="wxTokenPop"[^>]*hidden>/);
  assert.match(html, /id="wxTokenLight"[^>]*aria-hidden="true"/, 'the colour repeats what the words say');
  assert.match(js, /pointerdown[\s\S]{0,120}!els\.wxTokens\.contains\(e\.target\)\) setTokenPop\(false\)/);
  assert.doesNotMatch(html, /Lite Monthly Tokens/);
});

test('studio UI: combined panels — Upload | Connect a repo, AI builder | Agent Connect', async () => {
  const html = await read('studio.html');
  const js = await read('studio.js');
  const groups = {
    uploadFlyout: ['uploadItem', [['upload', 'Upload'], ['repo', 'Connect a repo']]],
    aiFlyout: ['aiToggle', [['ai', 'AI builder'], ['agent', 'Agent Connect']]]
  };
  for (const [flyout, [toggle, views]] of Object.entries(groups)) {
    const start = html.indexOf(`<aside id="${flyout}"`);
    assert.ok(start > 0, flyout);
    const aside = html.slice(start, html.indexOf('</aside>', start));
    assert.match(aside, /<div class="subview-tabs" role="tablist" aria-label="[^"]+ views">/);
    for (const [key, label] of views) {
      assert.match(aside, new RegExp(`<button id="${key}Tab" type="button" role="tab" class="subview-tab" data-subview="${key}" aria-selected="false" aria-controls="${key}Panel" tabindex="-1">${label}</button>`));
      assert.match(aside, new RegExp(`<section id="${key}Panel" class="flyout-view [\\w-]+" role="tabpanel" aria-labelledby="${key}Tab"`));
      assert.match(js, new RegExp(`${key}: \\{ panel: els\\.${flyout}, view: (?:els\\.${key}Panel|repoEls\\.panel), toggle: els\\.${toggle} \\}`));
    }
  }
  assert.match(html, /id="aiToggle"[^>]*aria-controls="aiFlyout"/);
  // A header button reopens the sub-view last used in its panel, skipping tabs that are turned off.
  assert.match(js, /function viewForToggle\(toggle\)/);
  // Keyboard: ←/→, Home and End move between visible tabs; Escape closes and returns focus (or to ⋮).
  assert.match(js, /\['ArrowLeft', 'ArrowRight', 'Home', 'End'\]\.includes\(e\.key\)/);
  assert.match(js, /\.subview-tab:not\(\.hidden\)/);
  assert.match(js, /e\.key === 'Escape' && !e\.defaultPrevented[\s\S]*?focusToggle\(toggle\)/);
  assert.match(js, /function focusToggle\(toggle\)[\s\S]*?els\.moreMenuBtn\.focus\(\)/);
  assert.match(js, /next === 'history'\) refreshVersions\(\)/);
});

test('studio UI: Share and Export are panels of their own', async () => {
  const html = await read('studio.html');
  const js = await read('studio.js');
  const panelOf = (id) => { const start = html.indexOf(`<aside id="${id}"`); assert.ok(start > 0, id); return html.slice(start, html.indexOf('</aside>', start)); };
  const share = panelOf('sharePanel');
  for (const id of ['shareModeTag', 'shareModeText', 'sharePublicBox', 'shareTeamBox', 'sharePrivateBox', 'shareForm', 'shareTypeSite', 'shareTypeRevibe',
    'shareLabelInput', 'shareTtlSelect', 'createShareBtn', 'shareResultBox', 'shareResultUrl', 'shareLinkList', 'shareMsg']) {
    assert.match(share, new RegExp(`id="${id}"`), `${id} in the Share panel`);
  }
  assert.match(panelOf('exportPanel'), /id="exportZipBtn"[\s\S]*?id="exportHtmlBtn"/);
  assert.match(js, /els\.exportHtmlBtn\.addEventListener\('click', \(\) => navigateDownload\('\/api\/site\/export\?format=html'\)\)/);
  assert.match(js, /els\.exportZipBtn\.addEventListener\('click', \(\) => navigateDownload\('\/api\/site\/export\?format=zip'\)\)/);
  assert.match(js, /els\.exportZipDataNote\.classList\.toggle\('hidden', !dataEnabled\)/);
  // Opening the panel reloads the links; sharing stays owner-only on the server.
  assert.match(js, /next === 'share' && previous !== 'share'\) openSharePanel\(\)/);
  assert.match(js, /\/api\/share\/links/);
  assert.match(js, /Sharing is not available on this server yet\./);
});

test('studio UI: Screenshot captures the preview through the Screen Capture API', async () => {
  const html = await read('studio.html');
  const js = await read('studio.js');
  const css = await read('studio.css');
  assert.match(html, /<button id="reloadPreviewBtn"[^\n]*\n\s*<button id="screenshotBtn" class="icon-btn" type="button" aria-label="Screenshot the preview[^"]*" title="[^"]*share this tab[^"]*">/);
  assert.match(js, /els\.screenshotBtn\.addEventListener\('click', \(\) => screenshotPreview\(\)\)/);
  assert.match(js, /async function screenshotPreview\(\)/);
  assert.match(js, /getDisplayMedia\(\{[\s\S]*?displaySurface: 'browser'[\s\S]*?preferCurrentTab: true,[\s\S]*?selfBrowserSurface: 'include'/);
  assert.match(js, /els\.previewFrame\.getBoundingClientRect\(\)/);
  assert.match(js, /`vibes-preview-\$\{viewportMode\}-\$\{stamp\}\.png`/);
  assert.match(js, /for \(const t of stream\.getTracks\(\)\) t\.stop\(\)/);
  assert.match(js, /if \(!navigator\.mediaDevices\?\.getDisplayMedia\) \{\s*setStatus\(/);
  assert.match(js, /'Screenshot cancelled\.'/);
  assert.doesNotMatch(js.slice(js.indexOf('async function screenshotPreview'), js.indexOf("els.screenshotBtn.addEventListener")), /alert\(/);
  assert.match(css, /body\.is-capturing \.preview-pane > \.status-msg, body\.is-capturing \.upload-progress \{ visibility: hidden; \}/);
});
