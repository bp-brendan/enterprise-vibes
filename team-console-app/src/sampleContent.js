/**
 * Demo mode (Customize → Content & layout, console.json `sampleData`, the deployment's show_sample_data input): sample
 * content added to what Home shows, for demos. Sample projects come from the projects service; this module holds the
 * rest: team notes (only while the team has none), a broadcast banner (only while none is posted), and Activity.
 *
 * Nothing here is ever stored, synced to the team repo or sent to IBM Cloud: it is built on each read, every item is
 * marked `sample: true`, and turning demo mode off removes it all at once. Real settings and real content are never
 * touched.
 */

const MIN = 60 * 1000;
const ago = (now, minutes) => new Date(now.getTime() - minutes * MIN).toISOString();

export function sampleNotes(now = new Date()) {
  return {
    title: 'Sample: release week',
    markdown: [
      '### Release week (sample)',
      '- Deploy freeze for `sample-prod-internal-radio` until Friday 17:00',
      '- On call: Maya (primary), Ben (backup)',
      '- New starters: run **Catch me up**, then **Connect a coding agent**',
      '- Weekly architecture review: Thursdays 10:00'
    ].join('\n'),
    updatedBy: 'Maya (sample)',
    updatedAt: ago(now, 42),
    sample: true
  };
}

/** A stored-shape broadcast (see broadcast.js), so viewForMember and viewForAgents treat it like a real one. */
export function sampleBroadcast(now = new Date()) {
  return {
    id: 'sample-broadcast',
    severity: 'info',
    text: 'Sample broadcast: maintenance window on the sample sandbox Saturday 09:00–11:00 UTC. Demo mode shows this banner.',
    runbookUrl: '',
    poster: 'Maya (sample)',
    postedAt: ago(now, 95),
    updatedBy: 'Maya (sample)',
    // Stable for the day, so a member who dismisses it doesn't see it again until tomorrow.
    updatedAt: `${now.toISOString().slice(0, 10)}T00:00:00.000Z`,
    confirmedAt: ago(now, 95),
    expiry: 'none',
    expiresAt: null,
    shareWithAi: true,
    sample: true
  };
}

/** Activity entries in the audit-log shape (newest first). Member-visible actions, no snapshots, so no rollback. */
export function sampleActivity(now = new Date()) {
  return [
    { at: ago(now, 18), action: 'edit', actor: 'Ben (sample)', detail: 'Sample: included watsonx.ai on Home', sample: true },
    { at: ago(now, 42), action: 'edit', actor: 'Maya (sample)', detail: 'Sample: updated team notes (release week)', sample: true },
    { at: ago(now, 95), action: 'broadcast-post', actor: 'Maya (sample)', detail: 'Sample: posted an Info broadcast about sandbox maintenance', sample: true },
    { at: ago(now, 26 * 60), action: 'apply', actor: 'GitHub (sample)', detail: 'Sample: applied teamspace/skills from the team repo', sample: true },
    { at: ago(now, 50 * 60), action: 'edit', actor: 'Ana (sample)', detail: 'Sample: turned on the catch-me-up skill', sample: true }
  ];
}

/** Real entries with the sample ones merged in by time, newest first, capped at `limit`. */
export function withSampleActivity(entries, { on = false, now = new Date(), limit = 100 } = {}) {
  const real = Array.isArray(entries) ? entries : [];
  if (!on) return real;
  return [...real, ...sampleActivity(now)].sort((a, b) => Date.parse(b.at || 0) - Date.parse(a.at || 0)).slice(0, limit);
}
