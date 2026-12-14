// Static dashboard page for an instance. It never reads D1 or shows customer data: Teamspace itself runs in
// the customer's own account, so this page only explains how to deploy and open it.
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function dashboardPage(id) {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Teamspace</title>
<style>
  body { font-family: "IBM Plex Sans", system-ui, sans-serif; margin: 0; color: #161616; background: #f4f4f4; }
  main { max-width: 44rem; margin: 0 auto; padding: 2rem 1rem; }
  section { background: #fff; padding: 1.5rem; margin-bottom: 1rem; }
  h1 { font-weight: 400; } code { background: #e0e0e0; padding: 0 .25rem; overflow-wrap: anywhere; }
  a { color: #0f62fe; } li { margin: .5rem 0; }
</style>
</head>
<body>
<main>
  <h1>Your Teamspace subscription</h1>
  <section>
    <p>This IBM Cloud service instance is your Teamspace subscription. Teamspace itself runs in your own IBM Cloud
    account, deployed from the IBM Cloud catalog as the <strong>Teamspace</strong> deployable architecture.</p>
    <p>Instance: <code>${esc(id)}</code></p>
  </section>
  <section>
    <h2>Open your Teamspace</h2>
    <ol>
      <li>Open <a href="https://cloud.ibm.com/projects">IBM Cloud Projects</a> and pick the project that deployed Teamspace.</li>
      <li>Under <strong>Outputs</strong>, open <code>console_url</code>. Admins sign in with the email set in <code>admin_emails</code>.</li>
      <li>Not deployed yet? Find <strong>Teamspace</strong> in the <a href="https://cloud.ibm.com/catalog">IBM Cloud catalog</a> and choose <strong>Deploy</strong>.</li>
    </ol>
  </section>
  <section>
    <h2>Plans and billing</h2>
    <p>Lite is free, one per account. Standard is billed by the hour while the instance exists (US$49 for a full
    month). Change plan or delete the instance from the <a href="https://cloud.ibm.com/resources">Resource list</a>.</p>
    <p><a href="https://github.com/bp-brendan/enterprise-vibes/blob/main/docs/team-console.md">Teamspace guide</a></p>
  </section>
</main>
</body>
</html>`;
  return new Response(html, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'public, max-age=300',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
    },
  });
}
