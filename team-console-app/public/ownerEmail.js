// The owner of what a template deploys. A template with an `admin_email` input (exactly that key: other email inputs
// could mean anyone) gives that person the first sign-in. Workplane fills it with the email of whoever starts the
// project, so the owner isn't whoever opens the one-time sign-in link first. The server fills it
// (src/server.js); the page shows it before they start. Pure: no DOM, no network.
export const OWNER_EMAIL_KEY = 'admin_email';

/** Looks like an address IBM's templates accept: one @, no spaces, a dot in the domain. */
export function isEmail(value) {
  const v = String(value ?? '').trim();
  return v.length <= 254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v);
}

/** The template's owner input when it's free to fill: not locked or secret, and neither the catalog nor an Admin set it. */
export function ownerEmailInput(item) {
  const v = (Array.isArray(item?.variables) ? item.variables : []).find((x) => x?.key === OWNER_EMAIL_KEY);
  if (!v || v.sensitive || v.readOnly || v.defaultTooLarge || v.hasDefault === true) return null;
  return String(v.default ?? '').trim() ? null : v;
}

/** Whether people may change it: not when an Admin hid the input in the template's team settings. */
export function canChangeOwner(item) {
  return Boolean(ownerEmailInput(item)) && !(item?.team?.hidden || []).includes(OWNER_EMAIL_KEY);
}
