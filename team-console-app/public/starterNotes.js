// The starter text Home shows (and the editor starts from) while a team has no notes. UI only: agents, Ask and MCP
// treat notes that are still exactly this text as "no team notes yet". Shared by app.js and the server.

export const STARTER_NOTES = {
  title: '',
  markdown: [
    'Notes everyone on the team sees on Home, and that Ask and connected agents can read. For example:',
    '',
    '- **Release:** v1.4 goes to production Thursday; freeze from Wednesday noon',
    '- **Sandbox:** use `dev-sandbox-vpc` for experiments; it is torn down every Friday',
    '- **On call this week:** Sam (primary), Priya (backup)',
    '- **Runbook:** how to roll back a deploy, linked from the team wiki',
    '- **Reminder:** architecture review Thursdays at 10:00'
  ].join('\n')
};

const squash = (t) => String(t || '').replace(/\s+/g, ' ').trim();

/** True when notes are empty or still the untouched starter example (saved as is from the editor). */
export function isStarterOrEmptyNotes(markdown) {
  const md = squash(markdown);
  return !md || md === squash(STARTER_NOTES.markdown);
}

/** Notes as agents and Ask should see them: the starter example reads as no notes. */
export function notesForAgents(notes) {
  if (!notes || !isStarterOrEmptyNotes(notes.markdown)) return notes;
  return { ...notes, title: '', markdown: '', empty: true, message: 'No team notes yet.' };
}
