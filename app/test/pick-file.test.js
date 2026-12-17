import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';

// The browser file, run as it is (the app is an ES module package, so require() can't load it).
const sandbox = { module: { exports: {} }, URL };
vm.runInNewContext(await fs.readFile(new URL('../public/pick-file.js', import.meta.url), 'utf8'), sandbox);
const { pickFile, isFix } = sandbox.module.exports;
const plain = ({ by, ...v }) => JSON.parse(JSON.stringify(v));

const page = (title, head = '<style>h1{}</style>') => `<!doctype html><html><head><title>${title}</title>${head}</head><body></body></html>`;
const contents = {
  'index.html': page('Juniper Bakery'),
  'about.html': page('Our story | Juniper Bakery'),
  'contact.html': page('Contact | Juniper Bakery'),
  'opening-hours.html': page('Opening hours | Juniper Bakery'),
  'styles.css': 'h1{}',
  'app.js': '1'
};
const files = Object.keys(contents);
const pages = files.filter((f) => f.endsWith('.html'));
const pick = (message, extra = {}) => plain(pickFile(message, { files, contents, current: 'contact.html', ...extra }));

test('pick a file: what each message is about (the preview shows contact.html)', () => {
  const here = 'contact.html';
  for (const [message, want] of [
    // Named
    ['Make the heading on the about page bigger', 'about.html'],
    ['Change ABOUT.HTML: shorter intro', 'about.html'],
    ['In styles.css, use a warmer background', 'styles.css'],
    ['Fix the typo on the Our story page', 'about.html'],
    ['Add a photo on Our story', 'about.html'],
    ['Put our holiday times on the opening hours page', 'opening-hours.html'],
    ['Add a map to /opening-hours.html', 'opening-hours.html'],
    ['Make the home page friendlier', 'index.html'],
    ['Shorten the text on the homepage', 'index.html'],
    ['Tidy up the stylesheet', 'styles.css'],
    ['On the about page, add a link to the contact page', 'about.html'],
    ['Make the about page look like the home page', 'about.html'],
    ['Remove the footer from about.html', 'about.html'],
    // Only ordinary words, or a page that's mentioned but not the one to change
    ['Make the heading bigger', here],
    ['Tell people about us', here],
    ['Write a note about page speed', here],
    ['Say that you can contact us by phone', here],
    ['Add the opening hours', here],
    ['Add a link to the about page', here],
    ['Add an about page link to the menu', here],
    ['Copy the footer from about.html', here],
    ['Change the heading to "Our story"', here],
    ['This should read like a home page for a bakery', here],
    ['Make it work without Node.js or missing.html', here],
    ['Make the links bigger and tell people about us', here],
    // Several
    ['Move the photo from the home page to the about page', ['index.html', 'about.html']],
    ['Use the same intro on the about and contact pages', ['about.html', 'contact.html']],
    ['Change index.html and styles.css', ['index.html', 'styles.css']],
    ['Add the phone number to every page', pages],
    ['Make the Juniper Bakery page warmer', pages]
  ]) assert.deepEqual(pick(message), Array.isArray(want) ? { ask: want } : { path: want }, message);
});

test('pick a file: names that fit several files, and folders', () => {
  const site = { 'index.html': page('Home'), 'about.html': page('A'), 'team/about.html': page('B'), 'team/index.html': page('C'), 'shop/cart.html': page('D') };
  const at = (message) => plain(pickFile(message, { files: Object.keys(site), contents: site, current: 'index.html' }));
  assert.deepEqual(at('Shorten the about page'), { ask: ['about.html', 'team/about.html'] });
  assert.deepEqual(at('Shorten about.html'), { path: 'about.html' }, 'the full path settles it');
  assert.deepEqual(at('Shorten team/about.html'), { path: 'team/about.html' });
  assert.deepEqual(at('Shorten cart.html'), { path: 'shop/cart.html' });
  assert.deepEqual(at('Shorten the team page'), { path: 'team/index.html' });
});

test('only a message that asks for nothing but a fix goes on with a refused change', () => {
  for (const m of ['Fix the errors', 'fix it', 'Please fix these Carbon errors.', 'Can you fix all the problems in the menu?'.replace('?', ''), 'Correct the issues please', 'Try again', 'Resolve the violations on every page']) assert.equal(isFix(m), true, m);
  for (const m of ['Add a testimonials section under the heading', 'Make the menu shorter', 'Fix the errors and add a testimonials section', 'Fix the typo in the heading', 'Fix the errors. Make the heading red', 'Fix the header so it stays at the top']) assert.equal(isFix(m), false, m);
});

test('pick a file: one file needs no picking, whatever the message says', () => {
  assert.deepEqual(plain(pickFile('Change about.html and every page', { files: ['index.html'], contents, current: 'index.html' })), { path: 'index.html' });
});

test('pick a file: looks go to the stylesheet only when it holds all the styles of the page', () => {
  const linked = (head) => ({ ...contents, 'contact.html': page('Contact', head) });
  const sheet = linked('<link rel="stylesheet" href="styles.css?v=2">');
  const pills = ['Make the main heading bigger and bolder. Change nothing else.', 'Switch the page to a dark color scheme with readable contrast. Change only the colors.', 'Give every button rounded corners and a subtle hover effect. Change nothing else.'];
  for (const m of pills) {
    assert.deepEqual(pick(m, { contents: sheet }), { path: 'styles.css' }, m);
    assert.deepEqual(pick(m), { path: 'contact.html' }, `styles in the page: ${m}`);
  }
  for (const m of ['Add a short footer at the bottom of the page with the current year. Change nothing else.', 'Add a dark banner that says Open today', 'Shorten the intro']) {
    assert.deepEqual(pick(m, { contents: sheet }), { path: 'contact.html' }, m);
  }
  assert.deepEqual(pick('Make the about page darker', { contents: sheet }), { path: 'about.html' }, 'a named page wins');
  // Every page, and they share one stylesheet.
  const all = Object.fromEntries(Object.entries(contents).map(([p, text]) => [p, p.endsWith('.html') ? page(p, '<link rel="stylesheet" href="styles.css">') : text]));
  for (const m of ['Make every page darker', 'Use a warmer palette on the whole site', 'Bigger buttons on all pages']) {
    assert.deepEqual(pick(m, { contents: all }), { path: 'styles.css' }, m);
    assert.deepEqual(pick(m), { ask: pages }, `styles in the pages: ${m}`);
    assert.deepEqual(pick(m, { contents: { ...all, 'about.html': contents['about.html'] } }), { ask: pages }, `one page with its own: ${m}`);
  }
  assert.deepEqual(pick('Add a dark banner to every page', { contents: all }), { ask: pages }, 'content is not in the stylesheet');
  for (const head of ['<link rel="stylesheet" href="styles.css"><style>h1{}</style>', '<link rel="stylesheet" href="/_carbon/1/x.css"><link rel="stylesheet" href="styles.css">', '<link rel="stylesheet" href="gone.css">']) {
    assert.deepEqual(pick(pills[1], { contents: linked(head) }), { path: 'contact.html' }, head);
  }
});
