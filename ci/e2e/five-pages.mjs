// A realistic five-page site (a made-up bicycle workshop) for the browser test: one page in a folder, each with its own
// copy of the header, the styles and the footer, and a Pricing page that the menu doesn't link to yet.
const CSS = `
    :root { --ink: #1c2b2a; --paper: #fbf8f2; --accent: #0b6e4f; --line: #d9d2c3; }
    * { box-sizing: border-box; }
    body { margin: 0; font: 17px/1.6 Georgia, 'Times New Roman', serif; color: var(--ink); background: var(--paper); }
    .wrap { width: min(1040px, 100% - 2.5rem); margin-inline: auto; }
    .site-header { border-bottom: 1px solid var(--line); background: #fff; }
    .site-header .wrap { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .5rem 2rem; padding: 1rem 0; }
    .brand { font-size: 1.35rem; font-weight: 700; color: var(--ink); text-decoration: none; }
    .site-nav ul { display: flex; flex-wrap: wrap; gap: .25rem 1.25rem; margin: 0; padding: 0; list-style: none; }
    .site-nav a { display: inline-block; padding: .6rem .2rem; color: var(--ink); text-decoration: none; border-bottom: 3px solid transparent; }
    .site-nav a:hover { border-color: var(--line); }
    .site-nav a.active { border-color: var(--accent); font-weight: 700; }
    .hero { padding: 4rem 0 3rem; }
    .hero h1 { margin: 0 0 1rem; font-size: clamp(2rem, 5vw, 3.2rem); line-height: 1.15; max-width: 18ch; }
    .hero p { max-width: 60ch; font-size: 1.15rem; }
    .button { display: inline-block; padding: .8rem 1.4rem; background: var(--accent); color: #fff; text-decoration: none; border-radius: 4px; }
    .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 1.25rem; padding: 0 0 3rem; }
    .card { padding: 1.4rem; background: #fff; border: 1px solid var(--line); border-radius: 6px; }
    .card h2 { margin: 0 0 .5rem; font-size: 1.2rem; }
    .card p { margin: 0; }
    .story { padding: 0 0 3rem; max-width: 68ch; }
    .site-footer { border-top: 1px solid var(--line); padding: 2rem 0; font-size: .95rem; }
    .site-footer ul { display: flex; flex-wrap: wrap; gap: .25rem 1.25rem; margin: 1rem 0 0; padding: 0; list-style: none; }
    .site-footer a { color: var(--accent); }
  `;
const MENU = [['index.html', 'Home'], ['services.html', 'Services'], ['team/index.html', 'Our team'], ['contact.html', 'Contact']];
const TEXT = {
  'index.html': ['Bikes that run like new', 'We service, repair and rebuild bicycles in a small workshop by the canal. Bring yours in before ten and most repairs are ready the same day.'],
  'services.html': ['What we do', 'From a quick brake check to a full rebuild, every job starts with a look at the bike together with you, so you know what it needs and what can wait.'],
  'pricing.html': ['Clear prices', 'You get a price before we start, and we call you first if we find something else. Parts are charged at the list price.'],
  'team/index.html': ['The people at the stand', 'Four mechanics, one wheel builder and a very old coffee machine. Between us we have worked on just about everything with two wheels.'],
  'contact.html': ['Come by the workshop', 'We are open Tuesday to Saturday, nine to six. The entrance is on the canal side, and there is room to lock your bike inside.']
};
const CARDS = [
  ['Yearly service', 'Brakes, gears, bearings and bolts checked, cleaned and set. The wheels are trued, the chain is measured and replaced when it is worn, and we take the bike for a ride before you do.'],
  ['Wheel building', 'Hand-built wheels for touring, commuting and cargo bikes. You choose the rims and hubs with our wheel builder, and we check the tension again after your first two hundred kilometres.'],
  ['Winter storage', 'Dry, locked storage from November to March. We empty the tyres, oil the chain and hang the bike up; in spring it comes back serviced and ready to ride.'],
  ['Flat tyre, fast', 'Walk in with a flat and walk out twenty minutes later. We look for what caused it, so that the new tube lasts longer than the old one did.'],
  ['Loan bikes', 'Leave your bike with us and take one of ours to work. Loan bikes are free during a repair: just bring it back with the lock.'],
  ['Repair evenings', 'On the first Thursday of the month we put out extra stands and tools. Come and fix your own bike, with a mechanic at hand when you get stuck.']
];

export function fivePages() {
  const pages = {};
  for (const [path, [title, intro]] of Object.entries(TEXT)) {
    const up = path.includes('/') ? '../' : '';
    const link = ([to, label]) => `          <li><a href="${up}${to}"${to === path ? ' class="active" aria-current="page"' : ''}>${label}</a></li>`;
    pages[path] = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title} | Canalside Cycles</title>
  <style>${CSS}</style>
</head>
<body>
  <header class="site-header">
    <div class="wrap">
      <a class="brand" href="${up}index.html">Canalside Cycles</a>
      <nav class="site-nav" aria-label="Main">
        <ul>
${MENU.map(link).join('\n')}
        </ul>
      </nav>
    </div>
  </header>
  <main class="wrap">
    <section class="hero">
      <h1>${title}</h1>
      <p>${intro}</p>
      <p><a class="button" href="${up}contact.html">Book a repair</a></p>
    </section>
    <section class="cards" aria-label="${title}">
${CARDS.map(([h, p]) => `      <article class="card">\n        <h2>${h}</h2>\n        <p>${p}</p>\n      </article>`).join('\n')}
    </section>
    <section class="story">
      <h2>How it works</h2>
      <p>Call us or walk in. We put your bike on the stand, go over it with you and write down what we agree. You get a message when it is ready, and you pay when you pick it up. Every repair has a guarantee of six months: if something we fixed comes loose, we fix it again.</p>
    </section>
  </main>
  <footer class="site-footer">
    <div class="wrap">
      <p>Canalside Cycles · 12 Lock Lane · Open Tuesday to Saturday, 9 to 6</p>
      <ul>
        <li><a href="${up}contact.html">Contact</a></li>
        <li><a href="mailto:hello@canalside.example">hello@canalside.example</a></li>
      </ul>
    </div>
  </footer>
</body>
</html>
`;
  }
  return pages;
}
