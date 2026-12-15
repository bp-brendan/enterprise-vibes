const MAX_RETURN_LENGTH = 512;

/**
 * Same-origin return path for after sign-in: must start with a single "/", no backslashes, no control
 * characters, bounded length. Anything else becomes "/". Checked again after normalising: "/.//host" becomes "//host".
 */
export function sanitizeReturnPath(raw) {
  const value = String(raw ?? '');
  if (!value || value.length > MAX_RETURN_LENGTH) return '/';
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return '/';
  if (/[\u0000-\u001f\u007f]/.test(value)) return '/';
  try {
    const u = new URL(value, 'http://site.invalid');
    if (u.origin !== 'http://site.invalid') return '/';
    if (u.pathname.startsWith('//') || u.pathname.startsWith('/_auth/')) return '/';
    return `${u.pathname}${u.search}`;
  } catch {
    return '/';
  }
}
