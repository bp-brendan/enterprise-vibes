// The Ask box and chat: skill buttons run at once (or ask for input first), friendly network errors with Retry and a
// single quiet retry, attachment chips, and the panel subtitle.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { installDom } from './dom-shim.js';
import { skillUiMeta } from '../src/repo/schemas.js';

const doc = installDom();
const ui = await import('../public/components.js');
const appJs = await fs.readFile(new URL('../public/app.js', import.meta.url), 'utf8');

/** The source of the function that `marker` starts (to its matching brace). */
function fnSource(marker) {
  const start = appJs.indexOf(marker);
  assert.ok(start >= 0, `app.js has ${marker}`);
  const open = appJs.indexOf('{', appJs.indexOf(')', start));
  let depth = 0;
  for (let i = open; i < appJs.length; i += 1) {
    if (appJs[i] === '{') depth += 1;
    else if (appJs[i] === '}' && --depth === 0) return appJs.slice(start, i + 1);
  }
  throw new Error(`unbalanced ${marker}`);
}

function loadAskApi(apiImpl) {
  const src = `${fnSource('function isNetworkError(')}\n${fnSource('async function askApi(')}\nreturn { isNetworkError, askApi };`;
  return new Function('api', src)(apiImpl);
}

test('network failures retry once quietly, then surface; server errors never retry', async () => {
  const netErr = () => Object.assign(new TypeError('Failed to fetch'));
  let calls = 0;
  const flaky = loadAskApi(async () => {
    calls += 1;
    if (calls === 1) throw netErr();
    return { reply: 'ok' };
  });
  assert.deepEqual(await flaky.askApi({ prompt: 'x' }, { wait: 0 }), { reply: 'ok' });
  assert.equal(calls, 2);

  calls = 0;
  const down = loadAskApi(async () => {
    calls += 1;
    throw netErr();
  });
  await assert.rejects(down.askApi({}, { wait: 0 }), /Failed to fetch/);
  assert.equal(calls, 2, 'only one retry');

  calls = 0;
  const server = loadAskApi(async () => {
    calls += 1;
    throw Object.assign(new Error('watsonx.ai request failed (502).'), { status: 502 });
  });
  await assert.rejects(server.askApi({}, { wait: 0 }), /502/);
  assert.equal(calls, 1, 'an answer from the server is not retried');
  assert.equal(server.isNetworkError(Object.assign(new Error('x'), { status: 500 })), false);
});

test('chat errors: friendly network text with Retry; Admins can open the details; no raw "Error:" prefix', () => {
  assert.match(appJs, /const NETWORK_ERROR_TEXT = 'Couldn’t reach Workplane\. Check your connection and try again\.';/);
  assert.ok(!appJs.includes('`Error: ${err.message}`'), 'no raw "Error: Failed to fetch"');
  assert.match(appJs, /text: 'Retry', disabled: sending, onClick: \(\) => msg\.error\.retry\(\)/);
  assert.match(appJs, /if \(isAdmin\(\) && msg\.error\.detail && msg\.error\.detail !== msg\.content\)/);
  assert.match(appJs, /filter\(\(m\) => !m\.error && !m\.asks\)/, 'error cards and skill questions stay out of the model history');
});

test('skill buttons run at once, or ask for the input first', () => {
  const src = `${fnSource('function skillInputQuestion(')}\n${fnSource('function runSkillFromButton(')}\nreturn { skillInputQuestion, runSkillFromButton };`;
  const skills = [
    { name: 'what-needs-attention', fallbackMode: 'event_list' },
    { name: 'format-team-note', fallbackMode: 'raw_cleanup' },
    { name: 'onboard', fallbackMode: 'hide', inputs: [{ name: 'who', description: 'Who is joining the team.', required: true }] }
  ];
  const opened = [];
  const fns = new Function('enabledSkills', 'openChatDrawer', 'skillLabel', src)(() => skills, (p, o) => opened.push([p, o]), () => '');
  fns.runSkillFromButton('what-needs-attention');
  assert.deepEqual(opened.pop(), ['/what-needs-attention', undefined], 'runs immediately, no extra send');
  fns.runSkillFromButton('format-team-note');
  const [prompt, opts] = opened.pop();
  assert.equal(prompt, '');
  assert.equal(opts.askSkill.name, 'format-team-note');
  assert.match(opts.askSkill.question, /Paste your rough notes/);
  const asked = [];
  fns.runSkillFromButton('onboard', { ask: (n, q) => asked.push([n, q]) });
  assert.equal(asked[0][0], 'onboard');
  assert.match(asked[0][1], /^Who is joining the team\?/);
  const sent = [];
  fns.runSkillFromButton('what-needs-attention', { send: (t) => sent.push(t) });
  assert.deepEqual(sent, ['/what-needs-attention']);
  // The answer to the question runs the skill with it.
  assert.match(appJs, /if \(pendingSkill && !detail && \(q \|\| files\.length\) && !q\.startsWith\('\/'\)\) q = `\/\$\{pendingSkill\} \$\{q\}`\.trim\(\);/);
});

test('SKILL.md required inputs reach the page', () => {
  const md = '---\nname: onboard\ndescription: x\ninputs:\n  - name: who\n    description: Who is joining.\n    required: true\n  - name: team\n    description: Optional team.\n---\nbody';
  assert.deepEqual(skillUiMeta(md).inputs, [{ name: 'who', description: 'Who is joining.', required: true }]);
  assert.equal(skillUiMeta('---\nname: x\ndescription: y\n---\n').inputs, undefined);
});

test('chat panel subtitle: plain, lowercase feature names', () => {
  assert.ok(appJs.includes("'Answers from your team’s projects, status pulse, team notes and skills (refreshed every 2 minutes).'"));
  assert.ok(!appJs.includes('Grounded in your status pulse'));
});

test('fileChip: name, size, and a remove button labelled with the file name', () => {
  let removed = 0;
  const chip = ui.fileChip({ name: 'deploy.log', meta: '1.2 KB', detail: '1 masked', onRemove: () => { removed += 1; } });
  doc.body.appendChild(chip);
  assert.equal(chip.tagName, 'LI');
  const btn = chip.querySelector('button');
  assert.equal(btn.getAttribute('aria-label'), 'Remove deploy.log');
  assert.equal(btn.getAttribute('type'), 'button');
  btn.click();
  assert.equal(removed, 1);
  assert.equal(ui.fileChip({ name: 'sent.txt' }).querySelector('button'), null, 'sent chips have no remove button');
});

test('attachment tray: labelled list, live announcements, keyboard-reachable paperclip, listeners torn down', () => {
  const tray = appJs.slice(appJs.indexOf('function createAttachmentTray('), appJs.indexOf('function createDictationButton('));
  assert.match(tray, /'aria-label': 'Attached files'/);
  assert.match(tray, /ui\.announce\(`Attached \$\{finalName\}/);
  assert.match(tray, /ui\.announce\(`Removed \$\{name\}\.`\)/);
  assert.match(tray, /'aria-label': `Attach text files/);
  assert.match(tray, /listeners\.abort\(\)/);
  assert.match(tray, /isLargePaste\(text\)/, 'large pastes become attachments');
});

test('"/" outside a text field jumps to the Ask box (scrolling only when off screen) and opens the skill list', () => {
  const src = `${fnSource('function startSlashCommand(')}\nreturn startSlashCommand;`;
  class El { closest(sel) { return this.field && /input|textarea/.test(sel) ? this : null; } }
  const make = ({ top = 100, reduce = false, drawer = null, dialog = false } = {}) => {
    const calls = { scroll: [], focus: 0 };
    const hero = {
      offsetParent: {},
      value: '',
      getBoundingClientRect: () => ({ top, bottom: top + 40 }),
      scrollIntoView: (o) => calls.scroll.push(o),
      focus: () => { calls.focus += 1; },
      setSelectionRange() {},
      dispatchEvent: (ev) => { calls.event = ev.type; }
    };
    const doc = { querySelector: (q) => (q === 'dialog[open]' && dialog ? {} : null), documentElement: { clientHeight: 800, classList: { contains: () => false } } };
    const win = { innerHeight: 800, matchMedia: () => ({ matches: reduce }) };
    const fn = new Function('Element', '$', 'state', 'document', 'window', 'openChatDrawer', 'Event', 'ui', src)(El, () => hero, { config: {}, activeDrawer: drawer }, doc, win, () => {}, class { constructor(t) { this.type = t; } }, { motionReduced: () => reduce });
    return { fn, hero, calls };
  };
  const press = (target = new El()) => { const e = { target, prevented: false, preventDefault() { this.prevented = true; } }; return e; };

  let t = make({ top: 100 });
  let e = press();
  t.fn(e);
  assert.ok(e.prevented);
  assert.equal(t.hero.value, '/');
  assert.equal(t.calls.event, 'input', 'opens the skills typeahead');
  assert.equal(t.calls.scroll.length, 0, 'already in view: focus only');
  assert.equal(t.calls.focus, 1);

  t = make({ top: 2000 });
  t.fn(press());
  assert.deepEqual(t.calls.scroll, [{ block: 'center', behavior: 'smooth' }]);
  t = make({ top: 2000, reduce: true });
  t.fn(press());
  assert.deepEqual(t.calls.scroll, [{ block: 'center', behavior: 'auto' }], 'instant under reduced motion');

  const typing = new El();
  typing.field = true;
  t = make();
  e = press(typing);
  t.fn(e);
  assert.equal(e.prevented, false, 'never hijacks "/" while typing');
  for (const opts of [{ drawer: 'customize' }, { dialog: true }]) {
    t = make(opts);
    e = press();
    t.fn(e);
    assert.equal(e.prevented, false, `left alone with ${JSON.stringify(opts)}`);
  }
});

test('Markdown copy (inline code and code blocks) uses the shared copyButton: Copied + check, then back', async () => {
  const copied = [];
  Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async (t) => { copied.push(t); } } }, configurable: true });
  for (const node of [ui.copyableCode('tc-vpc'), ui.codeBlock('terraform plan')]) {
    doc.body.appendChild(node);
    const btn = node.querySelector('button.tc-copy-btn');
    assert.ok(btn, 'a real copy button');
    btn.click();
    await new Promise((r) => setTimeout(r, 0));
    assert.ok(btn.classList.contains('is-copied'));
    assert.equal(btn.querySelector('.tc-copy-done').textContent, 'Copied');
    assert.equal(btn.getAttribute('aria-label'), 'Copied');
  }
  assert.deepEqual(copied, ['tc-vpc', 'terraform plan']);
  // Clicking the inline code presses the same button.
  const inline = ui.copyableCode('abc');
  doc.body.appendChild(inline);
  inline.querySelector('code').click();
  await new Promise((r) => setTimeout(r, 0));
  assert.ok(inline.querySelector('button').classList.contains('is-copied'));
  const comp = await fs.readFile(new URL('../public/components.js', import.meta.url), 'utf8');
  const fn = comp.slice(comp.indexOf('export function copyableCode('), comp.indexOf('\n}\n', comp.indexOf('export function copyableCode(')));
  assert.match(fn, /copyButton\(/);
  assert.ok(!/copyToClipboard|is-copied/.test(fn), 'no separate inline copy implementation');
});

test('copyButton reverts with a fade and eased width (instant under reduced motion)', async () => {
  const comp = await fs.readFile(new URL('../public/components.js', import.meta.url), 'utf8');
  const css = await fs.readFile(new URL('../public/styles.css', import.meta.url), 'utf8');
  assert.equal(ui.COPY_REVERT_MS, 160);
  assert.match(comp, /timer = setTimeout\(revert, 1500\)/);
  assert.match(comp, /if \(motionReduced\(\) \|\| !btn\.isConnected\) \{\s*settle\(\);\s*paint\(false\);/);
  assert.match(comp, /btn\.style\.transition = `width \$\{COPY_REVERT_MS\}ms ease-out`/);
  assert.match(css, /\.tc-copy-btn\.is-reverting > \* \{ opacity: 0; transform: scale\(0\.9\); \}/);
  assert.match(css, /\.tc-copy-btn\.is-restored > \* \{ animation: tc-copy-back 160ms ease-out; \}/);

  // Behaviour: copied → (1.5 s) → reverting (width locked) → icon back, classes cleared.
  Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async () => {} } }, configurable: true });
  const timers = [];
  const realSet = globalThis.setTimeout;
  const btn = ui.copyButton({ text: 'x' });
  doc.body.appendChild(btn);
  globalThis.setTimeout = (fn, ms) => { if (ms >= 100) { timers.push(fn); return 0; } return realSet(fn, ms); };
  try {
    btn.click();
    await new Promise((r) => realSet(r, 0));
    assert.ok(btn.classList.contains('is-copied'));
    timers.shift()();
    const reduced = !btn.classList.contains('is-reverting');
    if (!reduced) {
      timers.shift()();
      assert.ok(!btn.classList.contains('is-copied'));
      assert.ok(btn.classList.contains('is-restored'));
      timers.shift()();
    }
    assert.ok(!btn.classList.contains('is-copied'));
    assert.ok(!btn.classList.contains('is-reverting') && !btn.classList.contains('is-restored'));
    assert.equal(btn.style.width, '');
    assert.equal(btn.getAttribute('aria-label'), 'Copy');
  } finally {
    globalThis.setTimeout = realSet;
  }
});
