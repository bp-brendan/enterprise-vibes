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
    'editionLabel', 'peopleToggle', 'peopleToggleLabel', 'peopleTab', 'dataTab', 'peopleFlyout',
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
  assert.match(html, /<button id="peopleToggle" class="flyout-toggle hidden" draggable="false" data-util="people"[^>]*aria-controls="peopleFlyout"/);
  assert.doesNotMatch(html, /id="dataToggle"/);
  assert.match(html, /<aside id="peopleFlyout" class="flyout [\w-]+"[^>]*>[\s\S]*?role="tablist"[\s\S]*?data-subview="people"[\s\S]*?data-subview="data"/);
  for (const name of ['people', 'data']) {
    assert.match(html, new RegExp(`<section id="${name}Panel" class="flyout-view [\\w-]+" role="tabpanel" aria-labelledby="${name}Tab"`));
    assert.match(js, new RegExp(`${name}: \\{ panel: els\\.peopleFlyout, view: els\\.${name}Panel, toggle: els\\.peopleBtn \\}`));
  }
  // The enable flags still decide what shows: the button needs either feature, each tab its own.
  assert.match(js, /els\.peopleBtn\.classList\.toggle\('hidden', !inviteEnabled && !dataEnabled\)/);
  assert.match(js, /els\.peopleTab\.classList\.toggle\('hidden', !inviteEnabled\)/);
  assert.match(js, /els\.dataTab\.classList\.toggle\('hidden', !dataEnabled\)/);
  assert.match(js, /els\.peopleToggleLabel\.textContent = inviteEnabled \? 'People' : 'Data'/);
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
  // A sub-view of the Code panel (Code | History | Connect a repo), not a header utility of its own.
  assert.doesNotMatch(html, /id="repoToggle"/);
  assert.match(html, /<section id="repoPanel" class="flyout-view [\w-]+" role="tabpanel" aria-labelledby="repoTab"/);
  assert.match(html, /<h2 id="repoPanelTitle" class="flyout-title" tabindex="-1">Connect a repo<\/h2>/);
  for (const ttl of [30, 90, 180, 365]) assert.match(html, new RegExp(`<option value="${ttl}"`));
  assert.match(html, /Settings &gt; Secrets and variables &gt; Actions/);
  assert.match(js, /previous === 'repo' && next !== 'repo'\) clearRepoSecrets\(\)/, 'the one-time key and secret are cleared when the panel closes');
  assert.match(js, /\/api\/deploy\/keys/);
  assert.match(js, /\/api\/deploy\/watch\/secret/);
  assert.match(js, /ver\.deploy/, 'Versions show deploy snapshots');
  assert.match(css, /\.repo-code \{[^}]*overflow: auto/);
});

test('studio UI: one header — brand, preview controls, actions, ⋮, Save & Deploy last; no flavor label', async () => {
  const html = await read('studio.html');
  const js = await read('studio.js');
  const css = await read('studio.css');
  const header = html.slice(html.indexOf('<header class="shell-header">'), html.indexOf('</header>'));
  // The preview toolbar and its title are gone; its controls live in the header.
  assert.doesNotMatch(html, /preview-toolbar|Enterprise Vibe Preview<\/h1>|id="exportMenuBtn"|id="shareBtn"|id="shareModal"/);
  assert.doesNotMatch(js, /previewToolbar|exportMenuBtn|els\.shareModal/);
  // No flavor label or divider in the header bar; the edition lives in the ⋮ menu only.
  const bar = header.slice(0, header.indexOf('<div id="moreMenu"')) + header.slice(header.indexOf('<button id="saveBtn"'));
  assert.doesNotMatch(bar, /editionLabel|brand-edition|shell-divider|Quickstart/);
  assert.match(header, /<div id="moreMenu"[\s\S]*?<p id="editionLabel" class="more-edition hidden" role="none"><\/p>/);
  assert.match(js, /els\.editionLabel\.textContent = `Edition: \$\{edition\}`/);
  const order = ['shell-left', 'viewportDesktop', 'viewportTablet', 'viewportMobile', 'reloadPreviewBtn', 'screenshotBtn',
    'uploadToggle', 'codeToggle', 'aiToggle', 'shareToggle', 'peopleToggle', 'openSiteBtn', 'moreMenuBtn', 'saveBtn'];
  const at = order.map((k) => header.indexOf(`"${k}"`));
  assert.ok(at.every((i) => i >= 0), `all in header: ${order.filter((_, i) => at[i] < 0)}`);
  assert.deepEqual([...at].sort((x, y) => x - y), at, 'brand, preview controls, Upload … Open, ⋮, Save & Deploy');
  // Save & Deploy is the last control in the header.
  const controls = [...header.matchAll(/<(?:button|a) id="(\w+)"/g)].map((m) => m[1]);
  assert.equal(controls.at(-1), 'saveBtn');
  assert.match(header, /<button id="saveBtn" class="tb-btn tb-btn--primary"/);
  // Every icon-only control is a square with an aria-label; actions keep labels until they all drop at once.
  for (const id of ['viewportDesktop', 'viewportTablet', 'viewportMobile', 'reloadPreviewBtn', 'screenshotBtn', 'openSiteBtn', 'moreMenuBtn', 'saveBtn',
    'uploadToggle', 'codeToggle', 'aiToggle', 'shareToggle', 'peopleToggle']) {
    assert.match(header, new RegExp(`id="${id}"[^>]*aria-label="[^"]+"`), `${id} has an aria-label`);
  }
  assert.doesNotMatch(header, /device-dims/);
  assert.match(css, /aspect-ratio: 1/);
  assert.match(css, /\.studio-body \.shell-header\.hdr-compact \.flyout-toggle \.hdr-label/);
  // Overflow: header-layout.js decides; studio.js measures with a ResizeObserver and moves whole items into ⋮.
  assert.match(html, /<script src="\/header-layout\.js" defer><\/script>\s*<script src="\/agent-prompt\.js" defer><\/script>\s*<script src="\/studio\.js" defer><\/script>/);
  assert.match(js, /HL\.planActions\(items, togglesBox\.clientWidth \+ 0\.5\)/);
  assert.match(js, /new ResizeObserver\(\(\) => layoutHeaderUtils\(\)\)\.observe\(shellHeader\)/);
  assert.match(js, /item\.addEventListener\('click', \(\) => source\.click\(\)\)/);
  assert.match(js, /\[role\^="menuitem"\]/, '⋮ keyboard navigation covers menuitem and menuitemradio');
  // Drag order: stored order wins, new actions slot back in; only while Alt is held (no grab cursor otherwise).
  assert.match(js, /const UTIL_ORDER_KEY = 'ev\.utilOrder\.v3'/);
  assert.match(js, /HL\.mergeOrder\(saved, DEFAULT_UTIL_ORDER\)/);
  assert.doesNotMatch(css, /\[draggable="true"\] \{ cursor: grab/);
  assert.match(css, /\.flyout-toggles\.is-reordering \.flyout-toggle \{ cursor: grab; \}/);
  assert.match(css, /\.shell-header \{ flex-wrap: nowrap; height: 48px;/);
  // The preview takes the full height under the header.
  assert.match(html, /<section class="pane preview-pane">\s*<p id="statusMsg"[^>]*><\/p>\s*<div id="previewStage"/);
  // Utilities: Upload, Code, AI builder, Share & export, People. Code, History and Data aren't in ⋮ any more.
  const utils = [...html.matchAll(/<button id="(\w+)Toggle" class="flyout-toggle/g)].map((m) => m[1]);
  assert.deepEqual(utils, ['upload', 'code', 'ai', 'share', 'people']);
  for (const u of utils) assert.match(html, new RegExp(`id="${u}Toggle" class="flyout-toggle[^"]*" draggable="false"`), `${u} is reorderable`);
  assert.match(html, /<a id="openSiteBtn" class="flyout-toggle hdr-action--icon" draggable="false" data-util="open"/);
  assert.doesNotMatch(html + js, /always-overflow/);
  // The open panel is at least as wide as the utility row; Upload opens by default on wide screens.
  assert.match(js, /Math\.max\(440, Math\.ceil\(vw - rowLeft\(\)\)\)/);
  assert.match(js, /setFlyout\(window\.matchMedia\('\(min-width: 721px\)'\)\.matches \? 'upload' : null/);
  assert.match(html, /<body class="studio-body">/);
  // Phones keep bottom sheets.
  assert.match(css, /@media \(max-width: 720px\) \{\n  \.flyout, \.rail-right\.flyout \{ top: auto; height: 85vh;/);
  // Reload has the same button shape as the device sizes, its icon centred.
  assert.match(css, /\.preview-controls \.icon-btn \{\s*display: inline-grid; place-items: center; align-self: stretch;/);
  assert.doesNotMatch(html, /id="(?:designBadge|shareModeBadge)"/);
  assert.doesNotMatch(js, /watsonx\.ai Live/);
  assert.match(html, /id="wxLimitNotice"[\s\S]*?id="wxLimitAgentBtn"/);
  assert.match(js, /els\.wxLimitAgentBtn\.addEventListener\('click', \(\) => setFlyout\('agent'\)\)/);
  assert.match(js, /showTokenLimit\(used >= limit\)/);
});

test('studio UI: combined panels — Code | History | Connect a repo, AI builder | Agent Connect', async () => {
  const html = await read('studio.html');
  const js = await read('studio.js');
  const groups = {
    codeFlyout: [['code', 'Code'], ['history', 'History'], ['repo', 'Connect a repo']],
    aiFlyout: [['ai', 'AI builder'], ['agent', 'Agent Connect']]
  };
  for (const [flyout, views] of Object.entries(groups)) {
    const start = html.indexOf(`<aside id="${flyout}"`);
    assert.ok(start > 0, flyout);
    const aside = html.slice(start, html.indexOf('</aside>', start));
    assert.match(aside, /<div class="subview-tabs" role="tablist" aria-label="[^"]+ views">/);
    for (const [key, label] of views) {
      assert.match(aside, new RegExp(`<button id="${key}Tab" type="button" role="tab" class="subview-tab" data-subview="${key}" aria-selected="false" aria-controls="${key}Panel" tabindex="-1">${label}</button>`));
      assert.match(aside, new RegExp(`<section id="${key}Panel" class="flyout-view [\\w-]+" role="tabpanel" aria-labelledby="${key}Tab"`));
      assert.match(js, new RegExp(`${key}: \\{ panel: els\\.${flyout}, view: (?:els\\.${key}Panel|repoEls\\.panel), toggle: els\\.${key === 'code' || key === 'history' || key === 'repo' ? 'code' : 'ai'}Toggle \\}`));
    }
  }
  assert.match(html, /id="codeToggle"[^>]*aria-controls="codeFlyout"/);
  assert.match(html, /id="aiToggle"[^>]*aria-controls="aiFlyout"/);
  // A header button reopens the sub-view last used in its panel, skipping tabs that are turned off.
  assert.match(js, /function viewForToggle\(toggle\)/);
  assert.match(js, /lastView\.set\(activeToggle, next\)/);
  // Keyboard: ←/→, Home and End move between visible tabs; Escape closes and returns focus (or to ⋮).
  assert.match(js, /\['ArrowLeft', 'ArrowRight', 'Home', 'End'\]\.includes\(e\.key\)/);
  assert.match(js, /\.subview-tab:not\(\.hidden\)/);
  assert.match(js, /e\.key === 'Escape' && !e\.defaultPrevented[\s\S]*?focusToggle\(toggle\)/);
  assert.match(js, /function focusToggle\(toggle\)[\s\S]*?els\.moreMenuBtn\.focus\(\)/);
  assert.match(js, /flyouts\[name\] \? name : null/);
  assert.match(js, /next === 'history'\) refreshVersions\(\)/);
});

test('studio UI: Share & export is one panel with share links and the ZIP/HTML export', async () => {
  const html = await read('studio.html');
  const js = await read('studio.js');
  const start = html.indexOf('<aside id="sharePanel"');
  assert.ok(start > 0);
  const panel = html.slice(start, html.indexOf('</aside>', start));
  assert.match(html, /<button id="shareToggle" class="flyout-toggle" draggable="false" data-util="share"[^>]*aria-label="Share &amp; export"[^>]*aria-controls="sharePanel"><svg[\s\S]*?<span class="hdr-label">Share &amp; export<\/span>/);
  // Share: the existing site link and Revibe link choices, links list and mode boxes.
  for (const id of ['shareModeTag', 'shareModeText', 'sharePublicBox', 'shareTeamBox', 'sharePrivateBox', 'shareForm', 'shareTypeSite', 'shareTypeRevibe',
    'shareLabelInput', 'shareTtlSelect', 'createShareBtn', 'shareResultBox', 'shareResultUrl', 'shareLinkList', 'shareMsg']) {
    assert.match(panel, new RegExp(`id="${id}"`), `${id} in the Share & export panel`);
  }
  // Export: ZIP and HTML, same endpoints as before.
  assert.match(panel, /<h3 id="exportSectionTitle"[^>]*>Export<\/h3>/);
  assert.match(panel, /id="exportZipBtn"[\s\S]*?id="exportHtmlBtn"/);
  assert.match(js, /els\.exportHtmlBtn\.addEventListener\('click', \(\) => navigateDownload\('\/api\/site\/export\?format=html'\)\)/);
  assert.match(js, /els\.exportZipBtn\.addEventListener\('click', \(\) => navigateDownload\('\/api\/site\/export\?format=zip'\)\)/);
  assert.match(js, /els\.exportZipDataNote\.classList\.toggle\('hidden', !dataEnabled\)/);
  // Opening the panel reloads the links; sharing stays owner-only on the server.
  assert.match(js, /share: \{ panel: els\.sharePanel, toggle: els\.shareToggle \}/);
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
