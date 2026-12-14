/*
 * IBM Cloud console shortcuts: turn a pasted cloud.ibm.com link into a clean URL and a readable label, and the
 * pick-list of everyday console pages. Pure functions, shared by the Edit Shortcuts panel and the tests.
 */

/** Everyday console pages for the one-click pick-list (path → label). Every path is a cloud.ibm.com route. */
export const COMMON_CONSOLE_PAGES = [
  { path: '/resources', label: 'Resource list' },
  { path: '/projects', label: 'Projects' },
  { path: '/iam/groups', label: 'Access groups' },
  { path: '/iam/users', label: 'Users' },
  { path: '/iam/apikeys', label: 'API keys' },
  { path: '/iam/serviceids', label: 'Service IDs' },
  { path: '/iam/trusted-profiles', label: 'Trusted profiles' },
  { path: '/unifiedsupport/cases', label: 'Support cases' },
  { path: '/catalog', label: 'Catalog' },
  { path: '/billing/usage', label: 'Usage' },
  { path: '/shell', label: 'Cloud Shell' },
  { path: '/estimator', label: 'Cost estimator' },
  { path: '/status', label: 'IBM Cloud status' },
  { path: '/docs', label: 'Docs' },
  { path: '/vpc-ext/network/vpcs', label: 'VPCs' },
  { path: '/vpc-ext/compute/vs', label: 'Virtual server instances' },
  { path: '/codeengine/projects', label: 'Code Engine projects' },
  { path: '/kubernetes/clusters', label: 'Kubernetes clusters' }
];

/** Labels for known console paths beyond the pick-list; the longest matching prefix wins. */
const KNOWN_LABELS = {
  ...Object.fromEntries(COMMON_CONSOLE_PAGES.map((p) => [p.path, p.label])),
  '/iam': 'Access (IAM)',
  '/iam/overview': 'Access (IAM)',
  '/iam/roles': 'IAM roles',
  '/iam/settings': 'IAM settings',
  '/billing': 'Billing',
  '/account': 'Account',
  '/enterprise': 'Enterprise',
  '/context-based-restrictions': 'Context-based restrictions',
  '/schematics/workspaces': 'Schematics workspaces',
  '/automation/schematics': 'Schematics',
  '/unifiedsupport/supportcenter': 'Support center',
  '/content-mgmt/catalogs': 'Private catalogs',
  '/observability': 'Observability',
  '/security-compliance': 'Security and Compliance',
  '/secrets-manager': 'Secrets Manager',
  '/objectstorage': 'Object Storage'
};

/** Query parameters that only carry who is looking (account, user, tracking), never which page. */
const NOISE_PARAMS = /^(bss_account|ims_account|account|accountid|account_id|userid|user_id|iam_id|iamid|ref|referrer|source|interface|redirect|state|ts|_ga|utm_.*)$/i;

/** True for https://cloud.ibm.com and https://<anything>.cloud.ibm.com. */
export function isConsoleHost(host) {
  const h = String(host || '').toLowerCase();
  return h === 'cloud.ibm.com' || h.endsWith('.cloud.ibm.com');
}

/** An ID-like path segment (CRNs, GUIDs, long hex, AccessGroup-…): never used for a label. */
function isIdSegment(seg) {
  return /^crn:/i.test(seg) || /[0-9a-f]{8,}/i.test(seg) || (/\d/.test(seg) && seg.length > 14) || /^[A-Za-z]+-[0-9a-f-]{6,}$/i.test(seg);
}

function humanize(seg) {
  const words = decodeURIComponent(seg).replace(/[-_]+/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : '';
}

/** A label for a console path: a known page, else the last meaningful segment ("/iam/groups" → "Access groups"). */
export function labelForConsolePath(pathname) {
  const segs = String(pathname || '/').split('/').filter(Boolean);
  for (let n = segs.length; n > 0; n -= 1) {
    const key = `/${segs.slice(0, n).join('/')}`.toLowerCase();
    if (KNOWN_LABELS[key]) return KNOWN_LABELS[key];
  }
  const meaningful = segs.filter((s) => !isIdSegment(s) && !/^(overview|home|details|list)$/i.test(s));
  return humanize(meaningful[meaningful.length - 1] || '') || 'IBM Cloud';
}

/**
 * Parse a pasted console link. Returns { ok: true, url, label } with user-specific query noise removed, or
 * { ok: false, error } for anything that isn't an https link on cloud.ibm.com or a *.cloud.ibm.com host.
 */
export function consoleShortcutFromUrl(raw) {
  let text = String(raw || '').trim();
  if (!text) return { ok: false, error: 'Paste a link from cloud.ibm.com.' };
  if (/^(?:[a-z0-9-]+\.)*cloud\.ibm\.com(?:[/?#]|$)/i.test(text)) text = `https://${text}`;
  let u;
  try {
    u = new URL(text);
  } catch {
    return { ok: false, error: 'That isn’t a link. Paste a full cloud.ibm.com address.' };
  }
  if (u.protocol !== 'https:') return { ok: false, error: 'Console links start with https://.' };
  if (!isConsoleHost(u.hostname) || u.username || u.password || u.port) {
    return { ok: false, error: 'Only IBM Cloud console links (cloud.ibm.com) can be added here.' };
  }
  for (const key of [...u.searchParams.keys()]) {
    if (NOISE_PARAMS.test(key)) u.searchParams.delete(key);
  }
  const path = u.pathname.replace(/\/+$/, '') || '/';
  const search = u.searchParams.toString();
  const hash = u.hash && u.hash !== '#' ? u.hash : '';
  const url = `https://${u.hostname.toLowerCase()}${path === '/' ? '' : path}${search ? `?${search}` : ''}${hash}`;
  return { ok: true, url, label: labelForConsolePath(path) };
}
