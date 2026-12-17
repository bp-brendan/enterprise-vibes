// A header, menu or footer that pages share (public/shared-parts.js): found, changed once, and copied into every page
// without touching what a page does its own way.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';

import '../public/shared-parts.js';
import { getCarbonTemplate, validateCarbon } from '../src/carbon/index.js';

const { find, named, hold, restore, check, apply, moveStyles } = globalThis.SharedParts;

const doc = (title, body, head = '') => `<!doctype html>\n<html lang="en">\n<head>\n  <title>${title}</title>${head}\n</head>\n<body>\n${body}\n</body>\n</html>\n`;

/** Written by hand: the current page is marked with a class and aria-current, and each page says its own title. */
const HAND = Object.fromEntries(['index', 'about', 'menu', 'visit', 'contact'].map((me) => [`${me}.html`, doc(me, `  <header class="site-header">
    <a class="logo" href="index.html">Juniper</a>
    <nav aria-label="Main">
      <ul>
${['index', 'about', 'menu', 'visit', 'contact'].map((p) => `        <li><a href="${p}.html"${p === me ? ' class="active" aria-current="page"' : ''}>${p}</a></li>`).join('\n')}
      </ul>
    </nav>
  </header>
  <main><h1>${me}</h1><nav class="toc"><a href="#x">x</a></nav></main>
  <footer><p>© 2026 Juniper · <a href="contact.html">Contact</a></p></footer>`)]));

/** From a site generator: minified, the mark on the <li>, folders with ../ links, utility classes that swap. */
const GENERATED = (() => {
  const pages = { 'index.html': '', 'docs/index.html': '../', 'docs/setup/index.html': '../../', 'blog/first.html': '../', 'blog/second.html': '../' };
  const items = [['', 'Home', 'index.html'], ['docs/', 'Docs', 'docs/index.html'], ['blog/first.html', 'Blog', 'blog/first.html']];
  return Object.fromEntries(Object.entries(pages).map(([path, up]) => [path, doc(path, `<div id="root"><nav class="navbar"><a href="${up || './'}"><img src="${up}img/logo.svg" alt="Home"></a><ul>${items.map(([href, label, page]) =>
    `<li class="nav-item${page === path ? ' current' : ''}"><a class="px-4 ${page === path ? 'text-blue-600 font-bold' : 'text-gray-600'}" href="${up}${href || (up ? '' : './')}">${label}</a></li>`).join('')}</ul></nav><h1>${path}</h1></div>`)]));
})();

/** Carbon pages from the dashboard template: active is an attribute, and pages link to each other without .html. */
const CARBON = (() => {
  const html = getCarbonTemplate('shell-dashboard').html;
  const plain = html.replace('href="./" active>Overview', 'href="./">Overview');
  return {
    'index.html': html,
    'services.html': plain.replace('href="services">', 'href="services" active>').replace('<h1', '<h1 data-page="services"'),
    'settings.html': plain.replace('href="settings">', 'href="settings" active>')
  };
})();

/** What the AI does with the piece it's given. */
const edit = (contents, kind, change, options) => {
  const part = find(contents, options)[kind];
  assert.ok(part, `${kind} is shared`);
  const code = change(part.html);
  assert.notEqual(code, part.html, 'the test changes something');
  const answer = check(part.html, code);
  assert.equal(answer.problem, undefined);
  return { part, ...apply({ kind, sample: part.sample, base: part.html, code: answer.html }, contents) };
};
const menuOf = (html) => /<nav[\s\S]*?<\/nav>/.exec(html)[0];

test('shared parts: found on real-looking sites', () => {
  const at = (site, options) => Object.fromEntries(Object.entries(find(site, options)).map(([k, v]) => [k, [v.sample, v.pages.length, v.different, v.without]]));
  const five = Object.keys(HAND);
  assert.deepEqual(at(HAND, { current: 'visit.html' }), { header: ['visit.html', 5, [], []], menu: ['visit.html', 5, [], []], footer: ['visit.html', 5, [], []] }, 'a table of contents in <main> is not the menu');
  assert.deepEqual(at(GENERATED), { menu: ['index.html', 5, [], []] });
  assert.deepEqual(at(CARBON), { header: ['index.html', 3, [], []], menu: ['index.html', 3, [], []], side: ['index.html', 3, [], []] });
  assert.equal(find(CARBON).side.name, 'cds-side-nav');
  // One page without a menu, one whose menu is another.
  const mixed = { ...HAND, 'print.html': doc('Print', '<p>Nothing here</p>'), 'old.html': doc('Old', '<nav><select><option>Go</option></select></nav>') };
  assert.deepEqual(at(mixed).menu, ['index.html', 5, ['old.html'], ['print.html']]);
  assert.equal(find(mixed, { current: 'old.html' }).menu.sample, 'index.html', 'an odd one out is never what the others get');
  // One page, or nothing in common.
  assert.deepEqual(at({ 'index.html': HAND['index.html'], 'styles.css': 'a{}' }), {});
  assert.deepEqual(at({ 'index.html': HAND['index.html'], 'b.html': doc('b', '<p>x</p>') }), {});
  assert.deepEqual(at(HAND, { among: ['about.html', 'contact.html'] }).footer, ['about.html', 2, [], []]);
  // Two menus in one header (wide and phone): the header is the piece.
  const twice = Object.fromEntries(five.map((p) => [p, HAND[p].replace('</nav>\n  </header>', '</nav>\n    <nav class="phone"><a href="index.html">Home</a></nav>\n  </header>')]));
  assert.equal(find(twice).menu.html, find(twice).header.html);
});

test('shared parts: a menu item on every page, with the current one, folders and everything else as they were', () => {
  const pricing = (html) => html.replace(/(\s*)<li><a href="contact\.html"/, '$1<li><a href="pricing.html">Pricing</a></li>$&');
  const hand = edit(HAND, 'menu', pricing, { current: 'contact.html' });
  assert.deepEqual([hand.part.sample, Object.keys(hand.files).length, hand.left, hand.done], ['contact.html', 5, [], []].map((x, i) => (i === 1 ? 5 : x)));
  for (const [page, html] of Object.entries(hand.files)) {
    const me = page.replace('.html', '');
    assert.equal(html.replace('\n        <li><a href="pricing.html">Pricing</a></li>', ''), HAND[page], `${page}: one line more, nothing else`);
    assert.match(html, new RegExp(`<a href="${me}\\.html" class="active" aria-current="page">`));
    assert.equal(html.match(/aria-current/g).length, 1);
  }

  // Folders, minified, marks on the <li> and utility classes.
  const site = { ...GENERATED, 'pricing.html': GENERATED['index.html'].replace(' current', '').replace('text-blue-600 font-bold', 'text-gray-600') };
  const gen = edit(site, 'menu', (h) => h.replace('</ul>', '<li class="nav-item"><a class="px-4 text-gray-600" href="pricing.html">Pricing</a></li></ul>'));
  const added = (page) => /<li[^>]*><a[^>]*>Pricing<\/a><\/li>/.exec(gen.files[page])[0];
  assert.equal(added('docs/setup/index.html'), '<li class="nav-item"><a class="px-4 text-gray-600" href="../../pricing.html">Pricing</a></li>');
  assert.equal(added('blog/first.html'), '<li class="nav-item"><a class="px-4 text-gray-600" href="../pricing.html">Pricing</a></li>');
  assert.equal(added('pricing.html'), '<li class="nav-item current"><a class="px-4 text-blue-600 font-bold" href="pricing.html">Pricing</a></li>', 'the new page gets the mark the others use');
  for (const p of Object.keys(site)) assert.equal(gen.files[p].replace(added(p), ''), site[p], p);

  // A change to every link keeps each page's own mark.
  const styled = edit(GENERATED, 'menu', (h) => h.replaceAll('px-4', 'px-6'));
  for (const p of Object.keys(GENERATED)) assert.equal(styled.files[p], GENERATED[p].replaceAll('px-4', 'px-6'), p);
  const hover = edit(HAND, 'menu', (h) => h.replace(/<a href/g, '<a data-x="1" href'));
  assert.match(hover.files['about.html'], /<a data-x="1" href="about\.html" class="active" aria-current="page">/);
  assert.match(hover.files['about.html'], /<a data-x="1" href="index\.html">/);

  // Removed, renamed, reordered.
  const gone = edit(HAND, 'menu', (h) => h.replace(/\s*<li><a href="visit\.html".*<\/li>/, ''));
  for (const p of Object.keys(HAND)) assert.doesNotMatch(menuOf(gone.files[p]), /visit/);
  const named2 = edit(HAND, 'menu', (h) => h.replace('>about<', '>Our story<'));
  assert.match(named2.files['about.html'], /class="active" aria-current="page">Our story</);
  const moved = edit(HAND, 'menu', (h) => h.replace(/(\s*<li><a href="about.*<\/li>)(\s*<li><a href="menu.*<\/li>)/, '$2$1'));
  for (const p of ['about.html', 'menu.html', 'index.html']) {
    assert.match(menuOf(moved.files[p]), /menu\.html[\s\S]*about\.html[\s\S]*visit\.html/, p);
    assert.match(moved.files[p], new RegExp(`href="${p.replace('.', '\\.')}" class="active" aria-current="page"`), p);
  }
});

test('shared parts: Carbon pages keep the active item and still pass the check', () => {
  const before = Object.fromEntries(Object.entries(CARBON).map(([p, h]) => [p, validateCarbon(h).errors]));
  const top = edit(CARBON, 'menu', (h) => h.replace('</cds-header-nav>', '  <cds-header-nav-item href="pricing">Pricing</cds-header-nav-item>\n    </cds-header-nav>'));
  const side = edit(top.files, 'side', (h) => h.replace('<cds-side-nav-link href="settings"', '<cds-side-nav-link href="pricing">Pricing</cds-side-nav-link>\n      $&'));
  for (const [p, html] of Object.entries(side.files)) {
    assert.equal(html.match(/>Pricing</g).length, 2, p);
    assert.equal(validateCarbon(html).errors, before[p], p);
  }
  assert.match(side.files['services.html'], /<cds-side-nav-link href="services" active>/);
  assert.match(side.files['services.html'], /<cds-side-nav-link href="\.\/">Overview/);
  assert.match(side.files['index.html'], /<cds-side-nav-link href="\.\/" active>/);
});

test('shared parts: what a page has of its own stays, and what can’t be merged is left alone and said', () => {
  const year = (h) => h.replace('2026', '2027');
  const site = {
    ...HAND,
    'about.html': HAND['about.html'].replace('</a></p></footer>', '</a> · <a href="press.html">Press</a></p></footer>').replace(/\n/g, '\r\n'),
    'visit.html': HAND['visit.html'].replace('© 2026 Juniper', '© 2026 Juniper, open late'),
    'plain.html': doc('Plain', '<p>No footer</p>'),
    'menu.html': HAND['menu.html'].replace('2026', '2027')
  };
  const out = edit(site, 'footer', year);
  assert.deepEqual(Object.keys(out.files), ['index.html', 'about.html', 'contact.html']);
  assert.match(out.files['about.html'], /© 2027 Juniper · <a href="contact\.html">Contact<\/a> · <a href="press\.html">Press/, 'its extra link stays');
  assert.equal(out.files['about.html'].replace('2027', '2026'), site['about.html'], 'line breaks too');
  assert.deepEqual(out.left, [{ path: 'visit.html', why: 'different' }, { path: 'plain.html', why: 'without' }]);
  assert.deepEqual(out.done, ['menu.html'], 'it had the change already');

  // The new item is on one page already: not added twice.
  const item = '<li><a href="pricing.html">Pricing</a></li>';
  const twice = edit({ ...HAND, 'about.html': HAND['about.html'].replace('<ul>', `<ul>${item}`) }, 'menu', (h) => h.replace('</ul>', `${item}</ul>`));
  assert.deepEqual([Object.keys(twice.files).length, twice.done], [4, ['about.html']]);

  // A header that says the page's name: it stays, and the change goes around it.
  const titled = Object.fromEntries(Object.entries(HAND).map(([p, h]) => [p, h.replace('</nav>\n  </header>', `</nav>\n    <p>You are on ${p}</p>\n  </header>`)]));
  const header = edit(titled, 'header', (h) => h.replace('>Juniper<', '>Juniper Bakery<'));
  for (const p of Object.keys(titled)) assert.equal(header.files[p], titled[p].replace('>Juniper<', '>Juniper Bakery<'), p);

  // "#visit" is on the sample page only.
  const anchors = { ...HAND, 'index.html': HAND['index.html'].replace('<h1>', '<h1 id="offers">') };
  const hash = edit(anchors, 'menu', (h) => h.replace('</ul>', '<li><a href="#offers">Offers</a></li></ul>'));
  assert.match(hash.files['index.html'], /href="#offers"/);
  assert.match(hash.files['about.html'], /href="index\.html#offers"/);
});

test('shared parts: changed by someone else since the AI read it', () => {
  const part = find(HAND).menu;
  const code = part.html.replace('</ul>', '  <li><a href="pricing.html">Pricing</a></li>\n      </ul>');
  // An agent added another item on every page, and rewrote one page.
  const now = Object.fromEntries(Object.entries(HAND).map(([p, h]) => [p, h.replace('<ul>', '<ul><li><a href="jobs.html">Jobs</a></li>')]));
  now['visit.html'] = doc('Visit', '<nav><button>Menu</button></nav>');
  const out = apply({ kind: 'menu', sample: part.sample, base: part.html, code }, now);
  assert.deepEqual(out.left, [{ path: 'visit.html', why: 'different' }]);
  for (const p of Object.keys(out.files)) assert.match(out.files[p], /Jobs[\s\S]*Pricing/, 'both changes are there');
  assert.equal(Object.keys(out.files).length, 4);
  // The very thing the AI changed was changed.
  const clash = apply({ kind: 'menu', sample: part.sample, base: part.html, code: part.html.replace('>about</a>', '>Our story</a>') }, { ...HAND, 'about.html': HAND['about.html'].replace('>about</a>', '>Us</a>') });
  assert.deepEqual(clash.left, [{ path: 'about.html', why: 'different' }]);
});

test('shared parts: an answer that breaks the markup is refused', () => {
  const base = find(HAND).menu.html;
  for (const [why, answer] of Object.entries({
    'never closed': base.replace('</nav>', ''),
    'a tag never closed': base.replace('<ul>', '<ul><div>'),
    'closes nothing': base.replace('<ul>', '</div><ul>'),
    'another element': base.replaceAll('nav', 'div'),
    'a whole page': HAND['index.html'],
    'two of them': base + base,
    'text around it': `Here you go: ${base}`,
    'left out': base.replace(/<li>[\s\S]*<\/li>/, '<!-- rest of the items unchanged -->'),
    'an open quote': base.replace('href="index.html"', 'href="index.html'),
    empty: ''
  })) assert.ok(check(base, answer).problem, why);
  assert.equal(check(base, `\n<!-- menu -->\n${base}\n`).html, base);
  const noted = base.replace('<ul>', '<!-- Other pages --><ul>');
  assert.equal(check(noted, noted).html, noted, 'a comment that was there before');
  assert.equal(check('<ul class="menu"><li>a<li>b</ul>', '<ul class="menu"><li>a<li>b<li>c</ul>').problem, undefined, 'an end tag HTML lets you leave out');
});

test('shared parts: scripts, drawings and embedded images stay out of the request and come back as they were', () => {
  const script = '<script>\n  document.querySelector("button").onclick = () => { if (1 < 2) toggle("</ul>"); };\n</script>';
  const svg = `<svg viewBox="0 0 9 9"><path d="${'M0 0L9 9'.repeat(50)}"/></svg>`;
  const logo = `data:image/png;base64,${'iVBOR'.repeat(60)}`;
  const site = Object.fromEntries(Object.entries(HAND).map(([p, h]) => [p, h.replace('<ul>', `${svg}<img src="${logo}" alt=""><button>Menu</button><ul>`).replace('</nav>\n  </header>', `${script}</nav>\n  </header>`)]));
  const part = find(site).menu;
  const held = hold(part.html);
  assert.ok(held.html.length < 700 && !/toggle|iVBOR|M0 0/.test(held.html), held.html);
  assert.equal(restore(held.html, held.kept), part.html);
  const code = restore(held.html.replace('</ul>', '<li><a href="faq.html">FAQ</a></li></ul>'), held.kept);
  const out = apply({ kind: 'menu', sample: part.sample, base: part.html, code: check(part.html, code).html }, site);
  for (const p of Object.keys(site)) assert.equal(out.files[p].replace(/\s*<li><a href="faq\.html">FAQ<\/a><\/li>/, ''), site[p], p);
  const stand = /<script data-keep[^>]*><\/script>/.exec(held.html)[0];
  for (const broken of [held.html.replace(stand, ''), held.html.replace(stand, stand + stand), held.html.replace(stand, stand.replace('></', '>alert(1)</'))]) assert.equal(restore(broken, held.kept), null);
  assert.ok(restore(held.html.replace(/<svg.*?<\/svg>/, ''), held.kept), 'a drawing may go: "remove the logo"');
  assert.match(hold(part.html, { drawings: false }).html, /M0 0/, 'sent when the request is about it');
});

test('shared parts: which one a message is about', () => {
  const parts = find(HAND);
  const is = (message, contents = {}, of = parts) => named(message, of, contents).map((p) => p.kind);
  for (const [message, want] of [
    ['Add Pricing to the menu', ['menu']],
    ['Add a menu item for Pricing', ['menu']],
    ['Put a link to the about page in the navigation bar', ['menu']],
    ['Make the nav links bigger on every page', ['menu']],
    ['Add a link to the about page in the menu in the header', ['menu']],
    ['Change the footer to say 2027', ['footer']],
    ['Add our phone number to the footer on all pages', ['footer']],
    ['Change the links in the footer menu', ['footer']],
    ['Make the header taller', ['header']],
    ['Use the same colour in the header and the footer', ['header', 'footer']],
    ['Add a short footer at the bottom of the page with the current year. Change nothing else.', []],
    ['Copy the footer from about.html', []],
    ['Add a photo below the header', []],
    ['Put a map above the footer', []],
    ['Make the table header blue', []],
    ['Make the heading bigger', []],
    ['Add a lunch menu with prices', []],
    ['Shorten the menu page', []],
    ['Rewrite the intro', []]
  ]) assert.deepEqual(is(message), want, message);
  assert.deepEqual(is('Add tiramisu to the menu', HAND), [], 'a site with a menu page: the dishes');
  assert.deepEqual(is('Add Pricing to the navigation menu', HAND), ['menu']);
  assert.deepEqual(is('Make the header dark', {}, find(GENERATED)), ['menu'], 'no header: the menu is at the top');
});

test('one stylesheet: the same <style> on every page moves to styles.css, word for word', async () => {
  const css = '\n    body { margin: 0; }\n    h1 { color: teal; }\n  ';
  const site = { 'index.html': doc('a', '<p>a</p>', `\n  <style>${css}</style>`), 'team/b.html': doc('b', '<p>b</p>', `<style type="text/css">${css}</style>`) };
  const files = moveStyles(site);
  assert.equal(files['styles.css'], 'body { margin: 0; }\nh1 { color: teal; }\n');
  assert.match(files['index.html'], /<title>a<\/title>\n  <link rel="stylesheet" href="styles\.css">\n<\/head>/);
  assert.match(files['team/b.html'], /<link rel="stylesheet" href="\.\.\/styles\.css">/);
  assert.doesNotMatch(Object.values(files).join(''), /<style/);
  for (const [why, other] of Object.entries({
    'other styles': { ...site, 'c.html': doc('c', '', '<style>p{}</style>') },
    'no styles': { ...site, 'c.html': doc('c', '') },
    'two blocks': { ...site, 'index.html': site['index.html'].replace('</head>', '<style>p{}</style></head>') },
    'for print': { ...site, 'index.html': site['index.html'].replace('<style', '<style media="print"') },
    'styles.css is taken': { ...site, 'styles.css': '' },
    'its images are found from the page’s folder': Object.fromEntries(Object.entries(site).map(([p, h]) => [p, h.replace('teal', 'url(a.png)')]))
  })) assert.equal(moveStyles(other), null, why);
  assert.ok(moveStyles({ 'index.html': site['index.html'] }), 'a new page');
  assert.match(await fs.readFile(new URL('../public/studio.html', import.meta.url), 'utf8'), /shared-parts\.js/);
});
