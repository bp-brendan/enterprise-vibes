// The one place that decides whether a request comes from Workplane's own pages. All *.codeengine.appdomain.cloud apps
// count as one site in a browser, so SameSite cookies don't keep another app out.

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** The only routes another site may send a changing request to, and why that is safe. The rest never reach their handler. */
export const CROSS_ORIGIN_ROUTES = new Map([
  ['/mcp', 'checks Origin itself; agents send a key'],
  ['/hooks/github', 'no session; GitHub signs the body'],
  ['/launch', 'checks the origin itself and answers with a page']
]);

/**
 * True for Workplane's own pages, and for tools that aren't browsers (they send neither header and carry no one's cookies).
 * A form on a no-referrer page sends `Origin: null`: trusted only when the browser also says it's same-origin.
 */
export function fromOwnPage(req, baseUrl) {
  const site = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  if (site && site !== 'same-origin' && site !== 'none') return false;
  const { origin } = req.headers;
  if (!origin || origin === baseUrl) return true;
  if (origin === 'null') return site === 'same-origin';
  // A second address of the same Workplane: the page's host is the one this request was sent to.
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
  try {
    return Boolean(host) && new URL(origin).host.toLowerCase() === host;
  } catch {
    return false;
  }
}

/** Whether a request may go on to its route: it changes nothing, is one of the exceptions, or comes from our own page. */
export function originAllowed(req, pathname, baseUrl) {
  return SAFE_METHODS.has(String(req.method || 'GET').toUpperCase()) || CROSS_ORIGIN_ROUTES.has(pathname) || fromOwnPage(req, baseUrl);
}
