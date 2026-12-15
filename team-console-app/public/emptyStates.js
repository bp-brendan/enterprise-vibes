// What every empty widget says, in one place: one short sentence on how or when content appears, true to what the
// code does, worded for the viewer's role, plus at most one action label. app.js renders them with
// ui.emptyState(emptyCopy(key, ctx)). test/components.test.js checks every key for Admins and members.

/**
 * Copy for an empty widget. ctx: { admin, query, mode, readOnly }.
 * Returns { title?, text, actionLabel? }; app.js attaches the action's handler.
 */
export function emptyCopy(key, ctx = {}) {
  const admin = Boolean(ctx.admin);
  const q = String(ctx.query || '').trim();
  switch (key) {
    case 'projects':
      return {
        title: 'No projects yet',
        text: 'Start one from the team catalog, or import a project you already have in IBM Cloud. Projects here are shared with the whole team.',
        actionLabel: 'Start a project'
      };
    case 'notes':
      if (ctx.readOnly) return { text: 'Example notes. Only Admins add team notes here; theirs replace these.' };
      return {
        text: admin && ctx.mode === 'admins' ? 'Example notes. Only Admins can edit team notes.' : 'Example notes. Everyone on the team sees what you save.',
        actionLabel: 'Edit them to make them yours'
      };
    case 'status':
      return {
        text: 'Status pulse watches the IBM Cloud status feed, your custom apps’ status feeds and your projects, and checks again each time Home loads.'
      };
    case 'activity':
      return { text: 'Nothing yet. Changes to settings, notes, apps and repo syncs show here, newest first.' };
    case 'agentRequestsPending':
      return {
        text: admin
          ? 'Nothing waiting. Agent actions set to Needs approval in Customize → AI wait here for an Admin.'
          : 'Nothing waiting. If an Admin requires approval, your agents’ actions wait here until an Admin decides.'
      };
    case 'agentActions':
      return { text: admin ? 'No agent actions yet. Actions taken with write keys show here and in Activity.' : 'No agent actions yet. Actions your write keys take show here.' };
    case 'broadcastHistory':
      return { text: 'Posted, updated and cleared broadcasts show here, newest first.' };
    case 'teamCatalog':
      return admin
        ? { title: 'Your team catalog is empty', text: 'Add templates from the IBM Cloud catalog tab so teammates can start projects from them.', actionLabel: 'Browse IBM Cloud catalog' }
        : { title: 'Your team catalog is empty', text: 'Ask an Admin to add templates. You can still import a project you already have.', actionLabel: 'Import a project' };
    case 'catalogNoMatch':
      if (ctx.mode === 'one-click') return { text: 'No one click deploy templates here. Choose All to see templates that need inputs.' };
      if (ctx.mode === 'free') return { text: 'No free templates here. Choose All to see paid ones too.' };
      return { text: q ? `No templates match “${q}”. Try a shorter search or another filter.` : 'Nothing else to show here.' };
    case 'teamSkills':
      return admin
        ? { title: 'Your team has no skills yet', text: 'Add one with + Add skill, or start from a starter skill. Turned-on skills guide Ask and connected agents.', actionLabel: 'Browse starter skills' }
        : { text: 'Your team has no skills yet. Admins add them, and turned-on skills guide Ask and connected agents.' };
    case 'starterSkills':
      return { text: 'This build ships no starter skills. Add your own with + Add skill.' };
    case 'mcpKeys':
      return {
        text: admin
          ? 'No active keys. Generate a prompt above to create one; keys stay here until they expire or are revoked.'
          : 'You have no active keys. Generate a prompt above to create one; it stays here until it expires or you revoke it.'
      };
    case 'apps':
      if (ctx.mode === 'pin') return { text: 'No apps on your Home yet. Open Apps and turn on Show on my Home for the ones you use.', actionLabel: 'Open Apps' };
      return admin
        ? { text: 'No apps set up yet. Add IBM Cloud or custom apps in Manage apps and they show here for everyone.', actionLabel: 'Manage apps' }
        : { text: 'Your Admins choose the team’s apps. They show here once an Admin adds them.' };
    case 'customApps':
      if (q) return { text: `No apps match “${q}”.` };
      return admin
        ? { text: 'No custom apps yet. Add your team’s own tools (any https:// link) and choose who sees them.', actionLabel: 'Add custom app' }
        : { text: 'No custom apps yet. Tools your Admins add show here.' };
    case 'appsNoMatch':
      return { text: q ? `No apps match “${q}”. Try another word or filter.` : 'No apps in this filter.' };
    case 'shortcuts':
      return admin
        ? { text: 'No shortcuts yet. Add links your team opens often with Edit Shortcuts.' }
        : { text: 'No shortcuts yet. Links your Admins add show here.' };
    case 'teamSearch':
      return { text: q ? `No one matches “${q}”. Search by name, email or role.` : 'No team members yet. People in the Users and Admins access groups show here.' };
    case 'connectedAgents':
      return { text: 'No coding agents connected yet. An agent shows here once it uses an MCP key.' };
    case 'sandboxes':
      return { text: 'No projects are on a self-destruct timer. Pick a timer when starting a project from the team catalog; its countdown shows in status pulse.' };
    case 'statusFeeds':
      return { text: 'No custom apps yet. Add one in Manage apps with a status URL to feed the status pulse.' };
    case 'repoHistory':
      return { text: q ? `No commits touch ${q}/ yet. Changes synced to the repo show here.` : 'No commits yet. Changes synced to the repo show here.' };
    case 'outputs':
      return { text: q ? 'No outputs match your search.' : 'No outputs exported yet. They show here after the project deploys.' };
    default:
      return { text: '' };
  }
}

/** Every key the app uses; the guard test renders each one for Admins and members. */
export const EMPTY_STATE_KEYS = [
  'projects', 'notes', 'status', 'activity', 'agentRequestsPending', 'agentActions', 'broadcastHistory', 'teamCatalog',
  'catalogNoMatch', 'teamSkills', 'starterSkills', 'mcpKeys', 'apps', 'customApps', 'appsNoMatch', 'shortcuts',
  'teamSearch', 'connectedAgents', 'sandboxes', 'statusFeeds', 'repoHistory', 'outputs'
];
