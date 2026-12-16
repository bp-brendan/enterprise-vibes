import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

const PUBLIC_DIR = path.resolve('public');
const appJs = await fs.readFile(path.join(PUBLIC_DIR, 'app.js'), 'utf8');
const indexHtml = await fs.readFile(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
const componentsJs = await fs.readFile(path.join(PUBLIC_DIR, 'components.js'), 'utf8');
const stylesCss = await fs.readFile(path.join(PUBLIC_DIR, 'styles.css'), 'utf8');

/** The body of the function that `marker` starts (from its `) {` to the matching brace). */
function blockAfter(marker) {
  const start = appJs.indexOf(marker);
  assert.ok(start >= 0, `app.js has ${marker}`);
  const open = appJs.indexOf(') {', start) + 2;
  let depth = 0;
  for (let i = open; i < appJs.length; i += 1) {
    if (appJs[i] === '{') depth += 1;
    else if (appJs[i] === '}') {
      depth -= 1;
      if (depth === 0) return appJs.slice(start, i + 1);
    }
  }
  throw new Error(`unbalanced block after ${marker}`);
}

test('app.js has one optimistic helper next to api(), with rollback and a Retry toast', () => {
  const apiAt = appJs.indexOf('async function api(');
  const helperAt = appJs.indexOf('async function optimistic(');
  assert.ok(apiAt >= 0 && helperAt > apiAt, 'optimistic() follows api()');
  const helper = blockAfter('async function optimistic(');
  assert.match(helper, /apply \? apply\(\)/, 'applies the change before the request');
  assert.match(helper, /await request\(\)/);
  assert.match(helper, /reconcile/);
  assert.match(helper, /undo\(\)|rollback\(\)/, 'puts the change back on failure');
  assert.match(helper, /label: 'Retry'/, 'offers Retry');
  assert.match(helper, /showError\(err, /, "shows the server's message, with its IDs behind Details");
  assert.match(helper, /pendingReview/, 'says when a pull request is waiting for review');
  assert.match(helper, /Pending review: PR #/);
  assert.match(helper, /Saved · syncing to repo/);
  assert.match(helper, /Saving…/);
  assert.match(helper, /setControlBusy\(control, true\)/, 'disables only the control in flight');
  assert.doesNotMatch(helper, /overlay|spinner/i, 'no spinner overlay');

  assert.match(blockAfter('function showToast('), /action/, 'toasts can carry an action button');
  assert.match(indexHtml, /id="tc-save-state"[^>]*role="status"/, 'a quiet save-state note');
  assert.match(stylesCss, /\.tc-save-state\s*{/);
  assert.match(stylesCss, /\.tc-toast-action\s*{/);
});

test('the slow actions use the optimistic helper', () => {
  const handlers = {
    'pin and unpin an output': 'function togglePinOutput(',
    'console settings and app visibility (saveConfigPatch)': 'function saveConfigPatch(',
    'pin an app to Home': 'function setPersonalPin(',
    'team member invite, promote and remove': 'function optimisticTeamEdit(',
    'save team notes': "form.addEventListener('submit', (e) => {\n    e.preventDefault();\n    const draft",
    'Sync now': "text: isInFlight('repo-sync')",
    'create a project': "const pendingId = `pending-${Date.now()}`;"
  };
  for (const [what, marker] of Object.entries(handlers)) {
    const at = appJs.indexOf(marker);
    assert.ok(at >= 0, `${what}: found ${marker}`);
    const block = marker.startsWith('function') ? blockAfter(marker) : appJs.slice(at, at + 1600);
    assert.match(block, /optimistic\(\{/, `${what} uses optimistic()`);
  }

  const teamDrawer = blockAfter('function openTeamDrawer(');
  assert.equal((teamDrawer.match(/optimisticTeamEdit\(\{/g) || []).length >= 3, true, 'promote, remove and invite are optimistic');

  const newProject = blockAfter('function openNewProjectDrawer(');
  assert.match(newProject, /key: `team-da:\$\{item\.id\}`[\s\S]*method: 'DELETE'/, 'removing a team catalog architecture is optimistic');
  assert.match(newProject, /key: `team-da:\$\{item\.id\}`[\s\S]*'\/api\/catalog\/team-das', \{ method: 'POST'/, 'adding one is optimistic');
  assert.match(newProject, /statusLabel: 'Creating…'/, 'a "Creating…" card shows at once');

  assert.match(appJs, /saveConfigPatch\(\{ shortcuts: structuredClone\(draft\) \}/, 'shortcuts save optimistically');
  assert.match(appJs, /optimistic\(\{\s*key: 'app-order'/, 'reordering apps is optimistic');
  assert.match(appJs, /optimistic\(\{\s*key: 'project-order'/, 'reordering projects is optimistic');
  assert.match(appJs, /optimistic\(\{\s*key: `skill:\$\{s\.name\}`/, 'turning a skill on or off is optimistic');
});

test('nothing awaits a slow save before updating the page, and the repo badges stay', () => {
  assert.doesNotMatch(appJs, /await saveConfigPatch\(/, 'no handler waits for the config save');
  assert.doesNotMatch(appJs, /await togglePinOutput\(/);
  assert.match(appJs, /Pending review: PR #\$\{pr\.number\}/);
  assert.match(appJs, /'Managed in repo'/);
  // Team notes follow the console, so read-only repo mode no longer hides the editor.
  assert.doesNotMatch(blockAfter('function renderNotes('), /repoReadOnly\(\)/);
});

test('the apps panel has single-select filter chips that scroll, take arrow keys and grow to 44 px on touch', () => {
  const chips = blockAfter('function createFilterChips(');
  assert.match(chips, /ui\.filterChips\(/);
  assert.match(componentsJs, /role: 'radiogroup'/);
  assert.match(componentsJs, /ArrowRight/);
  assert.match(componentsJs, /ArrowLeft/);
  assert.match(chips, /present\.has\(id\)/, 'only categories with at least one app are shown');
  for (const label of ['Developer', 'AI & data', 'Infrastructure & ops', 'Security & compliance', 'FinOps & billing', 'Admin & account', 'Partner & seller']) {
    assert.ok(appJs.includes(`'${label}'`), label);
  }
  const drawer = blockAfter('function openAppsDrawer(');
  assert.match(drawer, /createFilterChips\(/);
  assert.match(drawer, /matchesCategory\(a, category\)/, 'chips and search combine');
  assert.match(stylesCss, /\.tc-chip-row::-webkit-scrollbar \{\s*display: none;/);
  assert.match(stylesCss, /scrollbar-width: none/);
  assert.match(stylesCss, /mask-image: linear-gradient/);
  assert.match(stylesCss, /@media \(pointer: coarse\) \{\s*\.tc-filter-chip \{\s*min-height: 44px;/);
});

test('the team catalog picker searches live with a debounce, pages with Load more, and previews the diagram before adding', () => {
  const drawer = blockAfter('function openNewProjectDrawer(');
  assert.match(drawer, /setTimeout\(\(\) => loadPublic\(\), 300\)/);
  assert.match(drawer, /\/api\/catalog\/public-das\?q=\$\{encodeURIComponent\(q\)\}&offset=/);
  assert.match(drawer, /'Load more'/);
  assert.match(drawer, /leading: \[\['one-click', 'One click deploy'\], \['free', 'Free'\]\]/, 'One click deploy is the first filter, Free next to it');
  assert.match(drawer, /leading: \[\['one-click', 'One click deploy'\]\]/, 'the team catalog tab filters one click deploy too');
  assert.match(drawer, /some\(\(d\) => d\.oneClick\) \? 'one-click' : 'all'/, 'One click deploy is the default filter, All when there are none');
  assert.match(drawer, /tag\('One click deploy', /, 'One click deploy tag on cards');
  assert.match(drawer, /tabs\.element\.hidden = Boolean\(selectedOffering\)/, 'tabs step aside once a template is picked');
  assert.doesNotMatch(drawer, /Back to offerings/);
  assert.match(drawer, /createFilterChips\(/);
  assert.match(drawer, /return templatePreview\(\{ el, ui, api, createExternalLink \}/, 'the preview is the shared component');
  assert.match(drawer, /text: 'Add to team catalog', disabled: isInFlight\(`team-da:\$\{item\.id\}`\), onClick: \(e\) => \{ e\.stopPropagation\(\); addToTeam\(\); \}/, 'Add to team catalog adds at once (no hidden preview step)');
  assert.match(drawer, /text: previewOpen\.has\(item\.id\) \? 'Hide preview' : 'Preview diagram and cost'/, 'the preview is a ⋯ menu item');
  assert.match(drawer, /'IBM-verified'/);
});
