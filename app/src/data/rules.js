import { httpError } from '../errors.js';

/**
 * Vibes Data collection rules (_meta/data-rules.json), set by the owner in the studio or with MCP data_put_rules.
 *
 * Principals:
 *   owner  the studio owner (site sign-in as owner, the owner's 2-hour preview link, studio APIs); with `agent: true`
 *          (agent tokens over MCP, an agent's preview link) it reads everything but never writes items
 *   user   a signed-in, invited colleague (COLLEAGUE_ACCESS=invite)
 *   anon   anyone else who can open the site: share-link visitors, and everyone in share_mode "public"
 *
 * | access       | owner | user                                                      | anon            |
 * |--------------|-------|-----------------------------------------------------------|-----------------|
 * | private      | all   | -                                                         | -               |
 * | users-read   | all   | read all                                                  | -               |
 * | users-write  | all   | read all, create, update/delete own (any with editOthers) | -               |
 * | submit-only  | all   | create, read/update/delete own                            | create          |
 * | public-read  | all   | read all                                                  | read all        |
 *
 * A collection without a rule does not exist (404 for everyone, including the owner's hosted pages): the owner
 * creates collections by giving them a rule. That keeps typos from silently creating public data.
 */

export const ACCESS_MODES = ['private', 'users-read', 'users-write', 'submit-only', 'public-read'];
export const MAX_COLLECTIONS = 50;
export const COLLECTION_RE = /^[a-z][a-z0-9-]{0,39}$/;
export const ACCESS_DESCRIPTIONS = {
  private: 'Only you (the owner).',
  'users-read': 'Signed-in colleagues can read; only you write.',
  'users-write': 'Signed-in colleagues can read everything and add items; they edit or delete only their own (or any item, with "colleagues can edit each other\'s items").',
  'submit-only': 'Anyone who can open the tool can add items but never sees other people\'s; signed-in colleagues see and edit their own. You see everything.',
  'public-read': 'Anyone who can open the tool can read; only you write.'
};

export function isValidCollectionName(name) {
  return typeof name === 'string' && COLLECTION_RE.test(name);
}

export function assertCollectionName(name) {
  if (!isValidCollectionName(name)) {
    throw httpError(400, 'Collection names use 1-40 lowercase letters, digits and hyphens, starting with a letter (for example "requests").');
  }
}

/** Validates an owner-supplied rule. Returns { access, editOthers }. */
export function normalizeRule(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw httpError(400, 'A rule must be an object like {"access":"users-write"}.');
  const access = String(input.access || '').trim();
  if (!ACCESS_MODES.includes(access)) {
    throw httpError(400, `access must be one of: ${ACCESS_MODES.join(', ')}.`);
  }
  if (input.editOthers !== undefined && typeof input.editOthers !== 'boolean') throw httpError(400, 'editOthers must be true or false.');
  return { access, editOthers: access === 'users-write' && input.editOthers === true };
}

/**
 * Which documents a principal may list in a collection: 'all', 'own' (only documents they created), or null.
 */
export function listScope(principal, rule) {
  if (!principal || !rule) return null;
  if (principal.kind === 'owner') return 'all';
  const { access } = rule;
  if (principal.kind === 'user') {
    if (access === 'users-read' || access === 'users-write' || access === 'public-read') return 'all';
    if (access === 'submit-only') return 'own';
    return null;
  }
  if (principal.kind === 'anon') return access === 'public-read' ? 'all' : null;
  return null;
}

function owns(principal, doc) {
  return Boolean(principal?.kind === 'user' && doc && principal.email && doc.owner === principal.email);
}

/**
 * The single access decision. action: 'list' | 'read' | 'create' | 'update' | 'delete'.
 * `doc` (stored record with .owner) is required for read/update/delete of a specific document.
 */
export function decide(principal, action, rule, doc = null) {
  if (!principal || !rule || !ACCESS_MODES.includes(rule.access)) return false;
  // Agents act for the owner but only read items (MCP data_query, an agent's preview link); they never write or delete.
  if (principal.kind === 'owner') return principal.agent === true ? action === 'list' || action === 'read' : true;
  if (principal.kind !== 'user' && principal.kind !== 'anon') return false;
  const scope = listScope(principal, rule);
  switch (action) {
    case 'list':
      return scope !== null;
    case 'read':
      if (scope === 'all') return true;
      if (scope === 'own') return owns(principal, doc);
      return false;
    case 'create':
      if (rule.access === 'submit-only') return true;
      return principal.kind === 'user' && rule.access === 'users-write';
    case 'update':
    case 'delete':
      if (principal.kind !== 'user') return false;
      if (rule.access === 'users-write') return rule.editOthers === true || owns(principal, doc);
      if (rule.access === 'submit-only') return owns(principal, doc);
      return false;
    default:
      return false;
  }
}
