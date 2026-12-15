// Project tile helpers, pure so they can be tested without a DOM.
import { projectNotices, tileStatus } from './projectNotices.js';

/**
 * A project's notices as the Status pulse served them (the server builds both from public/projectNotices.js, with the
 * matched IBM Cloud incidents), or, before the pulse has loaded, the same model built here from the project itself.
 */
export function noticesFor(proj, status = null) {
  const served = status?.projectNotices?.[proj?.id];
  return Array.isArray(served) ? served : projectNotices(proj);
}

/**
 * The tile's status pill, or null for a healthy project (Deployed, nothing in its notices): the tile stays quiet and
 * a visually hidden "Deployed, healthy" reads the status out. Same notices, wording and severity as the Status pulse,
 * the details panel and the diagram.
 */
export function tilePill(proj, status = null) {
  if (!proj) return null;
  if (proj.pending) return { tone: 'neutral', label: proj.statusLabel || 'Creating…', title: `Status: ${proj.statusLabel || 'Creating…'}`, count: 0, ids: [] };
  return tileStatus(proj, noticesFor(proj, status));
}

/** Whether a project's tile shows its status pill. */
export function showsStatusPill(proj, status = null) {
  return tilePill(proj, status) !== null;
}

/** The tile's owner line: "Started by Maya K." / "Created by Priya R." / "Owner: Alex B.", or '' with no owner. */
export function ownerLine(owner) {
  if (!owner?.name) return '';
  return owner.verb === 'Owner' || owner.source === 'assigned' ? `Owner: ${owner.name}` : `${owner.verb || 'Started by'} ${owner.name}`;
}
