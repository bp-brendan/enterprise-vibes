// A header, menu or footer that pages share (public/shared-parts.js): found, changed once, and copied into every page
// without touching what a page does its own way.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';

import '../public/shared-parts.js';
import { getCarbonTemplate, validateCarbon } from '../src/carbon/index.js';

const { find, named, hold, restore, check, accept, unasked, ownErrors, apply, moveStyles } = globalThis.SharedParts;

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
  assert.equal(restore(held.html, held.kept).html, part.html);
  const code = restore(held.html.replace('</ul>', '<li><a href="faq.html">FAQ</a></li></ul>'), held.kept).html;
  const out = apply({ kind: 'menu', sample: part.sample, base: part.html, code: check(part.html, code).html }, site);
  for (const p of Object.keys(site)) assert.equal(out.files[p].replace(/\s*<li><a href="faq\.html">FAQ<\/a><\/li>/, ''), site[p], p);
  const stand = /<script data-keep[^>]*><\/script>/.exec(held.html)[0];
  for (const broken of [held.html.replace(stand, ''), held.html.replace(stand, stand + stand), held.html.replace(stand, stand.replace('></', '>alert(1)</'))]) assert.ok(restore(broken, held.kept).problem);
  const pricing = 'Add Pricing to the menu';
  const answer = (change, message = pricing) => accept(part.html, held.kept, change(held.html), message);
  assert.equal(answer((h) => h).html, part.html);
  const noDrawing = (h) => h.replace(/<svg.*?<\/svg>/, '');
  assert.match(answer(noDrawing).problem, /image in it is missing/);
  assert.ok(answer(noDrawing, 'Remove the drawing from the menu').html);
  assert.match(answer((h) => h.replace(/data:keep-\d+/, 'data:keep-9')).problem, /does not exist/, 'a stand-in with another number');
  assert.match(answer((h) => h.replace(/data:keep-\d+/, 'data:keep-9'), 'Remove the logo').problem, /does not exist/, 'never left behind, whatever is asked');
  assert.match(answer((h) => h.replace(/data-keep="\d+"/, 'data-keep="7"')).problem, /does not exist/);
  assert.match(answer((h) => h.replace(/<img[^>]*>/, '$&$&')).problem, /image in it is there twice/);
  assert.match(hold(part.html, { drawings: false }).html, /M0 0/, 'sent when the request is about it');
});

test('shared parts: an answer that changes scripts is refused, unless the message is about them', () => {
  const base = '<nav><script src="menu.js"></script><button onclick="go()">Open</button><a href="index.html">Home</a></nav>';
  const answer = (change, message = 'Add Pricing to the menu') => accept(base, [], change(base), message);
  for (const [why, change] of Object.entries({
    gone: (h) => h.replace('<script src="menu.js"></script>', ''),
    'another file': (h) => h.replace('menu.js', 'menu2.js'),
    added: (h) => h.replace('</nav>', '<script src="https://cdn.example/x.js"></script></nav>'),
    'added inline': (h) => h.replace('</nav>', '<script>x()</script></nav>'),
    twice: (h) => h.replace('</script>', '</script><script src="menu.js"></script>'),
    'a javascript: link': (h) => h.replace('index.html', ' java\tscript:x()')
  })) {
    assert.match(answer(change).problem || '', /script/, why);
    assert.ok(answer(change, 'Change the script in the menu').html, `${why}, asked for`);
    assert.deepEqual(unasked(base, change(base), 'Change the script in the menu').lost.includes('a script'), true, `${why}: shown first all the same`);
  }
  assert.ok(answer((h) => h.replace('</nav>', '<a href="pricing.html">Pricing</a></nav>')).html);
});

test('shared parts: links and images that go without being asked for are named, so the change is shown first', () => {
  const base = '<nav><a href="index.html"><img src="logo.png" alt="Juniper"></a><a href="index.html">Home</a><a href="services.html">Services</a><a href="contact.html">Contact us</a><svg><path d="M0 0"/></svg></nav>';
  const without = (...parts) => parts.reduce((h, p) => { assert.ok(h.includes(p)); return h.replace(p, ''); }, base);
  const [services, contact] = ['<a href="services.html">Services</a>', '<a href="contact.html">Contact us</a>'];
  for (const [message, code, want] of [
    ['Add Pricing to the menu', base.replace('</nav>', '<a href="pricing.html">Pricing</a></nav>'), []],
    ['Rename Services to Repairs', base.replace('>Services<', '>Repairs<'), []],
    ['Add Pricing to the menu', without(services), ['the link "Services"']],
    ['Put Pricing after Contact us', without(contact), ['the link "Contact us"']],
    ['Remove Services from the menu', without(services), []],
    ['Remove the contact page from the menu', without(contact), []],
    ['Remove Services from the menu', without(services, contact), ['the link "Contact us"']],
    ['Change the Services link to go to repairs.html', base.replace('services.html', 'repairs.html'), []],
    ['Add Pricing to the menu', base.replace('services.html', 'service.html'), ['the link "Services"']],
    ['Change the colour of Services to red', without(services), ['the link "Services"']],
    ['Add Pricing to the menu', without('<a href="index.html">Home</a>'), ['the link "Home"']],
    ['Add Pricing to the menu', without('<img src="logo.png" alt="Juniper">'), ['the image "Juniper"']],
    ['Remove the logo', without('<img src="logo.png" alt="Juniper">'), []],
    ['Add Pricing to the menu', without('<svg><path d="M0 0"/></svg>'), ['an image']]
  ]) assert.deepEqual(unasked(base, code, message), { lost: want, added: [] }, `${message} ${code}`);
});

test('shared parts: an iframe, object, embed or event handler that is added is always shown first', () => {
  const base = '<nav><button onclick="go()">Open</button><iframe src="map.html"></iframe><a href="index.html">Home</a></nav>';
  const adds = (html) => base.replace('</nav>', `${html}</nav>`);
  for (const message of ['Add Pricing to the menu', 'Add an iframe with a script to the menu']) {
    for (const [code, added, lost = []] of [
      [adds('<iframe src="https://shop.example/"></iframe>'), ['<iframe>']],
      [adds('<IFRAME srcdoc="&lt;script>x()&lt;/script>"></IFRAME>'), ['<iframe>']],
      [adds('<iframe src="map.html"></iframe>'), ['<iframe>']],
      [adds('<object data="a.svg"></object><embed src="b.svg">'), ['<object>', '<embed>']],
      [adds('<a href="pricing.html" onmouseover="x()">Pricing</a>'), ['onmouseover on <a>']],
      [adds('<img src="x.png" alt="" ONERROR=x()>'), ['onerror on <img>']],
      [base.replace('map.html', 'https://shop.example/'), ['<iframe>']],
      [base.replace('go()', 'stop()'), ['onclick on <button>'], ['a script']],
      [base.replace(' onclick="go()"', ''), [], ['a script']],
      [adds('<a href="pricing.html">Pricing</a>'), []]
    ]) {
      const out = accept(base, [], code, message);
      assert.ok(out.html, `${code}: ${out.problem}`);
      assert.deepEqual(unasked(base, out.html, message), { lost, added }, `${message} ${code}`);
    }
  }
});

test("shared parts: the AI's copy of the current-page mark never ends up on a second link", () => {
  const marks = (html) => [...html.matchAll(/<a [^>]*aria-current="page"[^>]*>([^<]*)</g)].map((m) => m[1]);
  const marked = '<li><a href="pricing.html" class="active" aria-current="page">Pricing</a></li>';
  const all = { ...HAND, 'pricing.html': HAND['about.html'].replace(' class="active" aria-current="page"', '') };
  for (const [why, change] of Object.entries({
    'on the new link too': (h) => h.replace('</ul>', `${marked}</ul>`),
    'moved to the new link': (h) => h.replace(' class="active" aria-current="page"', '').replace('</ul>', `${marked}</ul>`),
    'only aria-current': (h) => h.replace('</ul>', `${marked.replace(' class="active"', '')}</ul>`),
    'on a link that was there': (h) => h.replace('</ul>', `${marked.replace(/ class.*?page"/, '')}</ul>`).replace('<a href="about.html"', '<a href="about.html" class="active" aria-current="page"')
  })) {
    const { files, left } = edit(all, 'menu', change);
    assert.deepEqual(left, [], why);
    for (const p of Object.keys(all)) assert.deepEqual(marks(files[p]), [p === 'pricing.html' ? 'Pricing' : p.replace('.html', '')], `${why}: ${p}`);
  }
  // A page that marks another item already (its section) keeps just that one.
  const section = { ...all, 'pricing.html': HAND['about.html'] };
  assert.deepEqual(marks(edit(section, 'menu', (h) => h.replace('</ul>', `${marked}</ul>`)).files['pricing.html']), ['about']);
  // The mark on the <li>, and utility classes that swap.
  const generated = edit(GENERATED, 'menu', (h) => { const li = /<li[^>]*>(?:(?!<\/li>).)*<\/li>/.exec(h)[0]; return h.replace('</ul>', `${li.replace(/href="[^"]*"/, 'href="pricing.html"').replace('Home', 'Pricing')}</ul>`); });
  const item = (h) => /<li[^>]*>(?:(?!<\/li>).)*Pricing/.exec(h)[0];
  const usual = /<li[^>]*>(?:(?!<\/li>).)*Docs/.exec(GENERATED['index.html'])[0];
  for (const [p, html] of Object.entries(generated.files)) assert.equal(item(html).replace(/href="[^"]*"/, '').replace('Pricing', 'Docs'), usual.replace(/href="[^"]*"/, ''), p);
});

test('shared parts: errors that changing the part again cannot help with are told apart, by their line in the page now', () => {
  const contents = HAND;
  const part = find(contents).menu;
  const { files } = edit(contents, 'menu', (h) => h.replace('</ul>', '  <li><a href="pricing.html">Pricing</a></li>\n      </ul>'));
  const pages = Object.entries(files).map(([path, after]) => ({ path, before: contents[path], after }));
  const line = (html, text) => html.slice(0, html.indexOf(text)).split('\n').length;
  const error = (path, text, message) => ({ rule: 'r', severity: 'error', path, message, line: line(files[path], text) });
  const plan = { kind: 'menu', sample: part.sample };
  const everywhere = Object.keys(files).map((p) => error(p, 'pricing.html', 'Not a Carbon item'));
  assert.deepEqual(ownErrors(plan, pages, everywhere), [], 'in the part on every page: the AI can fix that');
  const footer = error('contact.html', '<footer>', 'Old footer');
  assert.deepEqual(ownErrors(plan, pages, [...everywhere, footer, { ...footer, severity: 'warn' }]), [{ path: 'contact.html', line: line(contents['contact.html'], '<footer>'), message: 'Old footer', inside: false }]);
  assert.equal(footer.line, line(contents['contact.html'], '<footer>') + 1, 'a line further down with the change');
  assert.deepEqual(ownErrors(plan, pages, [error('visit.html', '<ul>', 'Only here')]).map((e) => [e.path, e.inside]), [['visit.html', true]]);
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
