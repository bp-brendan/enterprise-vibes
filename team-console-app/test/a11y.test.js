// Accessibility and interaction contracts (docs/accessibility.md): components and the CSS baseline. Browser checks
// (axe per theme, 44px targets, focus, keyboard flows, forced colors, reflow) live in ci/e2e.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { installDom } from './dom-shim.js';

const doc = installDom();
const ui = await import('../public/components.js');
const read = (f) => fs.readFile(new URL(`../public/${f}`, import.meta.url), 'utf8');
const [appJs, css, html] = await Promise.all([read('app.js'), read('styles.css'), read('index.html')]);
const tick = () => new Promise((r) => setTimeout(r, 5));
const key = (node, k) => node.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
const mount = (node) => { doc.body.appendChild(node); return node; };
const baseline = css.slice(css.indexOf('/* ===== Accessibility baseline'));

test('CSS baseline: thick focus ring, 44px targets, underlined text links, reduced motion, forced colors', () => {
  assert.match(baseline, /outline: max\(3px, var\(--tc-focus-width, 3px\)\) solid var\(--tc-focus/, '2.4.13: at least 3px');
  assert.match(baseline, /min-height: 44px !important;\s*min-width: 44px !important;/, '2.5.5');
  assert.match(baseline, /p a\[href\], li a\[href\][^{]*\{\s*text-decoration: underline;/, '1.4.1');
  assert.match(baseline, /@media \(prefers-reduced-motion: reduce\) \{\s*\*, \*::before, \*::after \{ animation-duration: 0\.01ms !important;/);
  assert.doesNotMatch(css, /tc-reduce-motion/, '2.3.3: only the system setting applies (no in-app switch)');
  assert.match(baseline, /@media \(forced-colors: active\) \{[\s\S]*outline: 3px solid Highlight/);
  assert.match(css, /html \{ scroll-padding-top: calc\(var\(--tc-header-h/, '2.4.11: focus clears the sticky header');
  assert.match(html, /<a class="tc-skip-link" href="#top">Skip to main content<\/a>/);
  assert.match(html, /aria-describedby="tc-drawer-sub"/);
  assert.match(html, /Accessibility<span class="tc-sr-only"> \(opens in a new tab\)<\/span>/, 'footer links the accessibility statement');
  for (const label of ['Heading', 'Bold', 'Italic', 'Bulleted list', 'Numbered list', 'Inline code', 'Hyperlink']) assert.match(html, new RegExp(`aria-label="${label}"`));
});

test('stableWidth: a changing label never changes the width; the sizer is hidden from the accessible name', () => {
  const b = ui.toggleButton({ labels: ['Show more', 'Show less'] });
  assert.ok(b.classList.contains('tc-stable-width'));
  assert.equal(b.getAttribute('data-stable'), 'Show more');
  assert.equal(b.textContent, 'Show more', 'text content is only the visible label');
  const c = ui.confirmButton({ text: 'Remove', confirmText: 'Click again to remove' });
  assert.equal(c.getAttribute('data-stable'), 'Click again to remove');
  assert.match(css, /\.tc-stable-width::after \{ content: attr\(data-stable\); height: 0; overflow: hidden; visibility: hidden;/);
  assert.match(css, /\.tc-role-chip\.is-regular:not\(\.is-static\) \.tc-role-icon-user \{ display: inline; \}/, 'User view has its own icon in the same slot');
});

test('confirmButton: no time limit by default; arming is announced and named', async () => {
  const b = mount(ui.confirmButton({ text: 'Revoke', confirmText: 'Click again to revoke', ariaLabel: 'Revoke CI key', onConfirm() {} }));
  b.click();
  await tick();
  assert.equal(b.textContent, 'Click again to revoke');
  assert.equal(b.getAttribute('aria-label'), 'Click again to revoke (Revoke CI key)');
  await new Promise((r) => setTimeout(r, 60));
  assert.ok(b.classList.contains('is-armed'), 'stays armed: no timer (WCAG 2.2.1)');
  key(b, 'Escape');
  assert.equal(b.getAttribute('aria-label'), 'Revoke CI key');
});

test('toast: every toast leaves on its own (6 s, 8 s with an action), pauses on hover/focus, Esc or ✕ dismisses, one at a time', async () => {
  assert.equal(ui.TOAST_MS, 6000);
  assert.equal(ui.TOAST_ACTION_MS, 8000);
  const timers = [];
  const realSet = globalThis.setTimeout;
  const realClear = globalThis.clearTimeout;
  globalThis.setTimeout = (fn, ms) => { const t = { fn, ms, live: true }; timers.push(t); return t; };
  globalThis.clearTimeout = (t) => { if (t) t.live = false; };
  const pending = (ms) => timers.filter((t) => t.live && t.ms === ms);
  try {
    const host = mount(ui.el('div', { hidden: true }));
    ui.toast(host, 'Moved', { action: { label: 'Undo', onClick() {} } });
    assert.equal(host.dataset.action, '1');
    assert.equal(pending(8000).length, 1, 'an Undo toast auto-dismisses after 8 s');
    host.dispatchEvent(new Event('mouseenter'));
    assert.equal(pending(8000).length, 0, 'hover pauses');
    host.dispatchEvent(new Event('mouseleave'));
    assert.equal(pending(8000).length, 1, 'and resumes');
    host.dispatchEvent(new Event('focusin'));
    assert.equal(pending(8000).length, 0, 'keyboard focus pauses');
    pending(8000).forEach((t) => t.fn());
    ui.toast(host, 'Saved');
    assert.equal(host.querySelectorAll('span').length, 1, 'replaces, never stacks');
    assert.equal(host.dataset.action, undefined);
    assert.ok(host.querySelector('[aria-label="Dismiss message"]'), 'every toast has ✕');
    const six = pending(6000);
    assert.equal(six.length, 1);
    six[0].fn();
    assert.ok(!host.classList.contains('is-open'), 'gone after 6 s');
    ui.toast(host, 'Again');
    key(host, 'Escape');
    assert.ok(!host.classList.contains('is-open'), 'Esc dismisses');

    ui.setToastPersistence(true);
    timers.length = 0;
    ui.toast(host, 'Moved', { action: { label: 'Undo', onClick() {} } });
    assert.equal(timers.filter((t) => t.live && t.ms >= 6000).length, 0, '"Keep notifications until dismissed": no timer (2.2.1)');
    host.querySelector('[aria-label="Dismiss message"]').click();
    assert.ok(!host.classList.contains('is-open'));
  } finally {
    ui.setToastPersistence(false);
    globalThis.setTimeout = realSet;
    globalThis.clearTimeout = realClear;
  }
  assert.match(appJs, /label: 'Keep notifications until dismissed'/);
});

test('toast: touch-hold pauses like hover; errors use role="alert" and still auto-dismiss; failures go through showError', () => {
  const timers = [];
  const realSet = globalThis.setTimeout;
  const realClear = globalThis.clearTimeout;
  globalThis.setTimeout = (fn, ms) => { const t = { fn, ms, live: true }; timers.push(t); return t; };
  globalThis.clearTimeout = (t) => { if (t) t.live = false; };
  const pending = (ms) => timers.filter((t) => t.live && t.ms === ms);
  const pointer = (node, type, pointerType) => node.dispatchEvent(Object.assign(new Event(type), { pointerType }));
  try {
    const host = mount(ui.el('div', { hidden: true }));
    ui.toast(host, 'Moved', { action: { label: 'Undo', onClick() {} } });
    pointer(host, 'pointerdown', 'touch');
    assert.equal(pending(8000).length, 0, 'a finger on the toast pauses it');
    pointer(host, 'pointerup', 'touch');
    assert.equal(pending(8000).length, 1, 'and lifting it resumes');
    pointer(host, 'pointerdown', 'mouse');
    assert.equal(pending(8000).length, 1, 'a mouse press is not a touch-hold');
    pointer(host, 'pointerdown', 'pen');
    pointer(host, 'pointercancel', 'pen');
    assert.equal(pending(8000).length, 1, 'a cancelled hold resumes');

    ui.toast(host, "Couldn't save. Check your connection.", { error: true, action: { label: 'Retry', onClick() {} } });
    assert.equal(host.getAttribute('role'), 'alert');
    assert.equal(host.getAttribute('aria-live'), 'assertive');
    assert.equal(host.dataset.persistent, undefined, 'errors are not persistent by default');
    assert.equal(pending(8000).length, 1, 'an error with Retry auto-dismisses like any action toast');
    ui.toast(host, 'Network down', { error: true });
    const six = pending(6000);
    assert.equal(six.length, 1, 'a plain error auto-dismisses after 6 s');
    six[0].fn();
    assert.ok(!host.classList.contains('is-open'));
    ui.toast(host, 'Saved');
    assert.equal(host.getAttribute('role'), 'status', 'the next plain message is polite again');
    assert.equal(host.getAttribute('aria-live'), 'polite');
  } finally {
    globalThis.setTimeout = realSet;
    globalThis.clearTimeout = realClear;
  }
  // Failed saves (with Retry), network and IBM Cloud errors use showError → role="alert"; persistence is only the setting.
  assert.match(appJs, /function showError\(err, \{ action = null, details = err\?\.details \|\| \[\] \} = \{\}\) \{[\s\S]{0,260}?showToast\([^\n]*, \{ action, details, error: true \}\);/);
  assert.match(appJs, /ui\.toast\(\$\('tc-toast'\), msg, \{ action, error, details, persistent: keepToasts\(\) \}\)/);
  assert.match(appJs, /showError\(err, \{ action: \{ label: 'Retry', onClick: run \} \}\)/);
  assert.doesNotMatch(appJs, /showToast\((err|e|e2|error)\.message/, 'error messages use showError');
});

test('tabs: one tab or none renders no tab row (no gap above the content)', () => {
  assert.equal(ui.tabs({ items: [{ key: 'a', label: 'A' }] }).element.hidden, true);
  assert.equal(ui.tabs({ items: [{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }] }).element.hidden, false);
  assert.match(appJs, /switcherRow\.hidden = switcher\.element\.hidden && addSlot\.hidden;|body\.append\(switcher\.element, panel\)/);
});

test('scrollArea: a Home card is a scroller only while it overflows, and never traps page scrolling', () => {
  const n = mount(ui.el('div'));
  ui.scrollArea(n);
  assert.ok(n.classList.contains('tc-scroll-area'));
  assert.ok(!n.classList.contains('is-scroller'), 'no overflow, no scroll container');
  assert.match(css, /\.tc-scroll-area \{ overflow-y: visible; overscroll-behavior: auto; \}/);
  assert.match(css, /\.tc-scroll-area\.is-scroller \{ overflow-y: auto; \}/);
  assert.match(css, /@media \(pointer: coarse\) \{ \.tc-glance-grid \.tc-scroll-area \{ max-height: min\(50vh, 380px\); \} \}/);
  assert.doesNotMatch(css, /\.tc-notes-view, \.tc-chat-messages \{ overscroll-behavior: contain; \}/, 'contain is for drawers and modals only');
});

test('matchPeople and isEmail: typeahead matching by name or email, prefix first; the New user option needs a valid email', () => {
  const people = [{ name: 'Ana Ruiz', email: 'ana@corp.example' }, { name: 'Dana Li', email: 'dli@corp.example' }, { name: 'Bo Chen', email: 'bo@corp.example' }];
  assert.deepEqual(ui.matchPeople(people, 'an').map((p) => p.name), ['Ana Ruiz', 'Dana Li'], 'prefix matches first');
  assert.deepEqual(ui.matchPeople(people, 'BO@').map((p) => p.name), ['Bo Chen']);
  assert.deepEqual(ui.matchPeople(people, ''), []);
  assert.ok(ui.isEmail('new.person@corp.example'));
  assert.ok(!ui.isEmail('new.person@corp'));
  assert.ok(!ui.isEmail('Ana'));
});

test('combobox: ARIA combobox with a listbox; arrows move, Enter picks, Escape closes; disabled options are skipped', async () => {
  const input = ui.el('input', { type: 'email' });
  const picked = [];
  const combo = ui.combobox({
    input,
    getOptions: (q) => (q ? [{ id: 'a', value: 'ana@corp.example', label: 'Ana' }, { id: 'b', value: 'bo@corp.example', label: 'Bo', disabled: true, note: 'In team' }] : []),
    onSelect: (o) => picked.push(o.value)
  });
  mount(combo.element);
  assert.equal(input.getAttribute('role'), 'combobox');
  assert.equal(input.getAttribute('aria-autocomplete'), 'list');
  const list = combo.element.querySelector('[role="listbox"]');
  assert.equal(input.getAttribute('aria-controls'), list.id);
  input.focus();
  input.value = 'a';
  input.dispatchEvent(new Event('input'));
  assert.equal(input.getAttribute('aria-expanded'), 'true');
  assert.equal(list.querySelectorAll('[role="option"]').length, 2);
  assert.equal(list.querySelectorAll('[aria-disabled="true"]').length, 1);
  key(input, 'ArrowDown');
  assert.equal(input.getAttribute('aria-activedescendant'), `${list.id}-0`);
  key(input, 'Enter');
  assert.deepEqual(picked, ['ana@corp.example']);
  assert.equal(input.value, 'ana@corp.example');
  assert.equal(input.getAttribute('aria-expanded'), 'false');
  input.dispatchEvent(new Event('input'));
  key(input, 'ArrowDown');
  key(input, 'ArrowDown');
  key(input, 'Enter');
  assert.deepEqual(picked, ['ana@corp.example'], 'a disabled option is not picked');
  key(input, 'Escape');
  assert.equal(input.getAttribute('aria-expanded'), 'false');
});

test('backHeader: Back and Escape return from a sub-view', () => {
  let back = 0;
  const scope = mount(ui.el('div'));
  const head = ui.backHeader({ title: 'Account users', onBack: () => back++, scope });
  scope.append(head);
  head.querySelector('button').click();
  key(scope, 'Escape');
  assert.equal(back, 2);
  assert.match(head.querySelector('button').getAttribute('aria-label'), /Back from Account users/);
});

test('Manage team → Invite: Email (typeahead + New user) and Group by default; Browse account users with Back', () => {
  const start = appJs.indexOf('function openTeamDrawer(');
  const drawer = appJs.slice(start, appJs.indexOf('\n/* ', start + 10));
  assert.match(drawer, /el\('label', \{ class: 'tc-label', for: emailId, text: 'Email' \}\), combo\.element/);
  assert.match(drawer, /el\('label', \{ class: 'tc-label', for: 'tc-invite-group', text: 'Group' \}\), roleSel/);
  assert.match(drawer, /label: `New user: \$\{q\.trim\(\)\}`/);
  assert.match(drawer, /text: 'Browse account users', onClick: showBrowse/);
  assert.match(drawer, /ui\.backHeader\(\{ title: 'Account users', onBack: showForm, scope: browse \}\)/);
  assert.match(drawer, /note: role \? `In team · /, 'members already in the team are marked, not addable');
  assert.match(drawer, /Enter a full email address, like name@company\.com/, '3.3.3 error suggestion');
  // Member cards: role tag and its change grouped top right; "User" wording.
  assert.match(drawer, /class: 'tc-tag tc-tag-quiet tc-member-role-tag'/);
  assert.match(drawer, /text: m\.role === 'admin' \? 'Make user' : 'Make admin'/);
});

test('view switcher: "User view" wording, a dialog popover whose options are described; no Home note', () => {
  assert.doesNotMatch(appJs + html, /Regular view/);
  assert.match(html, /id="tc-view-menu" role="dialog" aria-label="Workspace view"/);
  assert.match(appJs, /'aria-describedby': 'tc-view-desc' }, \[roleIcon\('user'\), 'User view'\]/);
  assert.match(appJs, /You’re seeing what members see\. The view switcher is the only Admin-only part here\./);
  assert.doesNotMatch(appJs, /tc-regular-note|showRegularViewNote/);
});

test('sortable: the item is its own ghost slot, Escape or a release outside restores, Undo after a real move', () => {
  const comp = appJs && ui.sortable.toString();
  assert.match(comp, /restoreOrder\(drag\.containerEl, drag\.initial\)/);
  assert.match(comp, /next\.join\(','\) === drag\.initial\.join\(','\)/, 'only a changed order saves');
  assert.match(comp, /label: 'Undo', onClick: \(\) => drag\.onReorder\?\.\(drag\.initial\)/);
  assert.match(css, /\.tc-sortable\.is-dragging \{ opacity: 0\.45; outline: 2px dashed/);
});

test('project tile: the self-destruct timer is a footer bar pinned to the bottom, Extend on the right', async () => {
  assert.match(appJs, /class: 'tc-project-actions' \}, \[[\s\S]{0,700}onClick: \(\) => openProjectOutputsDrawer\(proj\.id\)\n\s*\}\)\n\s*\]\),\n[\s\S]{0,300}selfDestructLine\(proj\)\n\s*\]\);/);
  // No overflow (kebab) menu and no diagram button on project tiles: just Details (the diagram lives in project details).
  const tiles = appJs.slice(appJs.indexOf('function renderProjects('), appJs.indexOf('function projectRepoLine('));
  assert.doesNotMatch(tiles, /overflowMenu|tc-project-more|diagramButton|tc-project-diagram/);
  assert.doesNotMatch(appJs, /function diagramButton|tc-status-arch/, 'Status pulse items open details, no diagram shortcut');
  // The tile's quiet Details link opens project details, where the live diagram preview comes first.
  assert.match(tiles, /text: proj\.pending \? 'Creating in IBM Cloud Projects…' : 'Details'/);
  const details = appJs.slice(appJs.indexOf('function openProjectOutputsDrawer('), appJs.indexOf('function createAssistantAvatar('));
  // Notices first (hidden when none), then the actions row, then the Architecture accordion (open by default,
  // remembered per session), then the others. Notices come from the architecture response (one model with the badges).
  assert.match(details, /api\(`\/api\/projects\/\$\{encodeURIComponent\(proj\.id\)\}\/architecture`\)\.then\(\(d\) => \{ served = .*renderNotices/);
  assert.match(details, /noticesBox\.hidden = !list\.length;/);
  assert.match(details, /body\.append\(\n\s*noticesBox,\n\s*topBar,\n\s*\.\.\.\(proj\.pending \? \[\] : \[projectOwnerRow\(proj\)\]\.filter\(Boolean\)\),\n\s*\.\.\.\(proj\.pending \? \[\] : \[section\('architecture', 'Architecture', \[architecturePreview\(proj\.id, proj\.name, \{ returnTo: reopenHere \}\)\]\)\]\)/);
  assert.match(details, /ui\.collapsibleSection\(\{[^}]*sessionStorage\.setItem/);
  const arch = await fs.readFile(new URL('../public/architecture.js', import.meta.url), 'utf8');
  assert.match(arch, /title: 'Diagram unavailable'/, 'the preview explains when the diagram can’t load');
  assert.match(arch, /h\.skeletonLines\(\[90, 70, 80\]\)/, 'a skeleton while the preview loads');
  assert.match(css, /\.tc-project-card > \.tc-self-destruct \{\s*margin: auto -1\.2rem -1\.15rem;/);
  assert.match(css, /\.tc-project-card > \.tc-self-destruct \.tc-pill-cta \{ margin-left: auto; flex: none; \}/);
});

test('About Workplane holds the independence statement, licences and contacts; the footer stays slim', () => {
  const about = appJs.slice(appJs.indexOf('function openAboutDrawer('), appJs.indexOf('const PROFILE_OPEN_KEY'));
  assert.match(about, /Workplane is an independent product by Best Practice, not affiliated with or endorsed by IBM\. IBM, IBM Cloud, watsonx and Carbon are trademarks of IBM\./);
  assert.match(about, /fonts\/NOTICE\.md[\s\S]*icons\/NOTICE\.md/);
  assert.match(about, /docs\/accessibility\.md[\s\S]*docs\/support\.md[\s\S]*mailto:hello@madewithbestpractice\.com/);
  const footer = html.slice(html.indexOf('<footer'), html.indexOf('</footer>'));
  assert.doesNotMatch(footer, /not affiliated/, 'the statement lives in About, not the always-visible footer');
  assert.match(footer, /id="tc-footer-about">About Workplane</);
});

const profileFn = appJs.slice(appJs.indexOf('function openProfileDrawer('), appJs.indexOf('function openEditShortcutsDrawer('));

test('Profile: no Reduce motion switch; motion follows only the system setting', async () => {
  const comp = await read('components.js');
  for (const src of [appJs, comp, css]) assert.doesNotMatch(src, /tc-reduce-motion|REDUCE_MOTION_KEY|applyReduceMotion|label: 'Reduce motion'/);
  assert.match(comp, /export function motionReduced\(\) \{\s*return Boolean\(window\.matchMedia\?\.\('\(prefers-reduced-motion: reduce\)'\)\.matches\);/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\*, \*::before, \*::after/);
});

test('Profile header: avatar with a Change button (44px) left of the name, Admin tag only for Admins, email below', () => {
  assert.match(profileFn, /openDrawer\('profile', user\.name \|\| 'Your profile', user\.email \|\| ''/, 'name is the title, email its own line');
  assert.match(profileFn, /prepend\(\s*el\('div', \{ class: 'tc-profile-head-avatar' \}, \[\s*createAvatarElement\(\{ name: user\.name, email: user\.email, initials: user\.initials, avatarUrl: user\.avatarUrl \|\| '', size: 'lg' \}\),\s*changeBtn/);
  assert.match(profileFn, /ui\.toggleButton\(\{\s*labels: \['Change', 'Change'\],\s*controls: 'tc-profile-avatar-editor',/, 'keyboard button with aria-expanded');
  assert.match(profileFn, /changeBtn\.setAttribute\('aria-label', 'Change your photo'\)/);
  assert.match(profileFn, /renderInlineAvatarEditor\(profileAvatarEditor/);
  assert.match(profileFn, /if \(isAdmin\(\)\) titleEl\.append\(' ', el\('span', \{ class: 'tc-tag tc-tag-green tc-profile-admin-tag', text: 'Admin' \}\)\)/);
  assert.doesNotMatch(profileFn, /Change photo|tc-state-pill|text: isAdmin\(\) \? 'Admin' : 'User'/, 'no separate avatar/role row');
  assert.match(appJs, /querySelector\('\.tc-profile-head-avatar'\)\?\.remove\(\)/, 'other drawers get the plain header');
  assert.match(css, /\.tc-profile-head-avatar \.tc-profile-change-photo \{ min-height: 44px; min-width: 44px;/);
  assert.match(css, /\.tc-drawer-head:has\(\.tc-profile-head-avatar\) \.tc-drawer-title-wrap \{ flex: 1; min-width: 0;/, 'wraps at 360px');
  assert.match(css, /\.tc-drawer-head:has\(\.tc-profile-head-avatar\) :is\(\.tc-drawer-title, \.tc-drawer-sub\) \{ overflow-wrap: anywhere; \}/);
});

test('Profile sections: accurate headings, each a collapsibleSection with matching content; empty ones are left out', () => {
  // The helper drops a section with no children, and remembers open state for the session.
  assert.match(profileFn, /const kids = children\.filter\(Boolean\);\s*if \(!kids\.length\) return null;\s*return ui\.collapsibleSection\(/);
  assert.match(profileFn, /open: openState\[id\] \?\? defaultOpen/);
  assert.match(profileFn, /sessionStorage\.setItem\(PROFILE_OPEN_KEY/);
  // Heading → something that must be inside it.
  const expect = {
    Account: /section\('account', 'Account', \[\s*el\('p'[^\n]*Signed in with \$\{methodLabel\}[\s\S]*?\[demoRoleBtn, logoutBtn, signOutAllBtn\][\s\S]*?\], true\)/,
    'Your AI allowance': /aiTitle = allowanceLine && keysBtn \? 'Your AI allowance and agent keys' : allowanceLine \? 'Your AI allowance' : 'Your agent keys'/,
    'IBM Cloud CLI commands': /section\('cli', 'IBM Cloud CLI commands', cliCommands\.map/,
    'IBM Cloud links': /section\('links', 'IBM Cloud links', \[\s*el\('div'[^\n]*\[\s*createExternalLink\('https:\/\/cloud\.ibm\.com\/user\/profile'/,
    'IBM Cloud admin links': /section\('admin-links', 'IBM Cloud admin links', adminGroups\.flatMap/,
    'Workspace and API reference': /section\('reference', 'Workspace and API reference', metaRows\.map/,
    Accessibility: /section\('a11y', 'Accessibility', \[keepToastsSwitch\]\)/
  };
  for (const [title, re] of Object.entries(expect)) assert.match(profileFn, re, title);
  assert.match(profileFn, /\['Sign in with SSO and target', `ibmcloud login --sso/);
  assert.match(profileFn, /\[accountSection, passkeysSection, aiSection, cliSection, linksSection, adminLinksSection, referenceSection, a11ySection\]\.filter\(Boolean\)/, 'ordered by usefulness');
  assert.equal((profileFn.match(/section\('/g) || []).length, 8, 'every body section goes through the helper');
  assert.doesNotMatch(profileFn, /tc-list-box' \}, \[\s*el\('strong'/, 'no old boxed sections');
  for (const old of ['Display', 'IBM Cloud Profile & IAM', 'IBM Cloud CLI Quick Commands', 'Workspace & API Reference', 'IBM Cloud Shortcuts']) assert.doesNotMatch(profileFn, new RegExp(`'${old}'`));
  assert.match(css, /:is\(\.tc-connect-ways, \.tc-profile-sections\) > \.tc-settings-accordion\.is-open > \.tc-settings-accordion-body \{ animation: tc-fade-in/);
});

test('Keep notifications until dismissed: a device setting that keeps every toast, with a Dismiss button', () => {
  assert.match(profileFn, /label: 'Keep notifications until dismissed'/);
  assert.match(profileFn, /localStorage\.setItem\(KEEP_TOASTS_KEY, on \? '1' : '0'\)/);
  assert.match(appJs, /ui\.toast\(\$\('tc-toast'\), msg, \{ action, error, details, persistent: keepToasts\(\) \}\)/);
  const host = mount(ui.el('div', { hidden: true }));
  ui.toast(host, 'It failed. Try again.', { error: true, details: ['Transaction ID t1'] });
  assert.equal(host.querySelector('summary').textContent, 'Details');
  assert.equal(host.querySelector('.tc-error-detail').textContent, 'Transaction ID t1');
  ui.toast(host, 'Saved', { persistent: true });
  assert.equal(host.querySelector('.tc-error-detail'), null);
  assert.equal(host.dataset.persistent, '1', 'no timer for this toast');
  const close = host.querySelector('[aria-label="Dismiss message"]');
  assert.ok(close, 'a dismiss button');
  assert.equal(host.querySelector('.tc-toast-action'), null, 'no action button without an action');
  close.click();
  assert.ok(!host.classList.contains('is-open'));
});

test('Customize: Save (primary) and Cancel on the left, Reset right-aligned through the shared action row', () => {
  assert.match(appJs, /actionRow\(\{ className: 'tc-customize-actions', start: \[saveBtn, cancelBtn\], end: \[resetBtn\] \}\)/);
  assert.match(css, /\.tc-action-row-end \{ margin-left: auto; \}/);
  assert.match(css, /@media \(max-width: 480px\) \{\n\s*\.tc-action-row-end \{ flex-basis: 100%;/, 'Reset stacks under on narrow panels');
});
