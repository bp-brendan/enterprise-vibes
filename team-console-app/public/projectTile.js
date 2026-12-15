// Project tile helpers, pure so they can be tested without a DOM.

/**
 * Whether a project's tile shows its status pill. A healthy project (Deployed, green, nothing needing attention and
 * no Status pulse item for it) shows none: the tile stays quiet and the status is read out by a visually hidden
 * "Deployed, healthy". Everything else (Needs attention, Deploy failed, Deploying, Draft, drift) shows the pill.
 */
export function showsStatusPill(proj, pulseBlocks = []) {
  if (!proj || proj.pending) return true;
  const healthy = proj.statusTone === 'green' && !(proj.needsAttentionState || []).length && !(pulseBlocks || []).some((b) => b?.projectId === proj.id && b.actionType !== 'extend');
  return !healthy;
}
