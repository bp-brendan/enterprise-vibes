// "What members can and can't do": the summary in Manage team, built from the current settings (key limits, allowed
// resource groups, the sandbox limit, Ask allowance) rather than fixed text. Pure, so tests run it in Node.

const fmt = (n) => Number(n).toLocaleString('en-US');
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "a, b and c" */
function listText(items) {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** Where team catalog deploys may go: the allowed groups (first is the default), else Workplane's own group. */
export function allowedGroupsText(me = {}) {
  const allowed = (me?.deployResourceGroups?.allowed || []).filter(Boolean);
  if (allowed.length > 1) return `the allowed resource groups (${listText(allowed)}; ${allowed[0]} by default)`;
  if (allowed.length === 1) return `the ${allowed[0]} resource group`;
  if (me?.resourceGroupName) return `the ${me.resourceGroupName} resource group`;
  return 'Workplane\'s resource group';
}

/**
 * The summary: `{ members: { can, cant }, admins }`, each a list of sentences.
 * `me` is GET /api/me, `config` GET /api/config (both already loaded by the page).
 */
export function memberCapabilities({ me = {}, config = {} } = {}) {
  const groups = allowedGroupsText(me);
  const sandboxes = Number.parseInt(config?.ephemeral?.maxActivePerUser, 10);
  const aiOn = config?.aiEnabled !== false && me?.watsonxEnabled !== false;
  const perPerson = Number.isInteger(config?.aiMonthlyTokensPerPerson) ? config.aiMonthlyTokensPerPerson : me?.aiMonthlyTokensPerPersonDefault;
  const keysOn = me?.mcpUserTokensEnabled !== false;
  const keyLimit = me?.limits?.memberKeys || 2;
  const signins = me?.limits?.oauthSigninsPerPerson || 5;
  const teamKeys = me?.limits?.mcpActiveKeys || 25;
  const writes = config?.agents?.writeEnabled === true;

  const can = [
    `Start and deploy templates the team catalog approves, into ${groups}.`,
    'Open their projects in IBM Cloud Projects to view configurations, outputs and logs.',
    sandboxes > 0 ? `Keep up to ${plural(sandboxes, 'project')} on a self-destruct timer at once.` : 'Keep projects on a self-destruct timer, with no per-person limit.',
    aiOn ? (perPerson > 0 ? `Use Ask up to ${fmt(perPerson)} tokens a month, and ask an Admin for more.` : 'Use Ask within the team\'s monthly allowance.') : null,
    keysOn ? `Create up to ${plural(keyLimit, 'personal agent key')} (7 or 30 days) and connect up to ${plural(signins, 'agent')}.` : null
  ].filter(Boolean);

  const cant = [
    'Create, edit, validate, approve, deploy or delete projects directly in IBM Cloud Projects: Workplane does that for them.',
    `Deploy outside ${groups}, or start templates with no team resource group input: they set up account-level things (resource groups, network rules or IAM), so an Admin deploys them with their own access.`,
    'Deploy a project someone else started: only its owner or an Admin can.',
    'Deploy projects with more than one configuration.',
    'Change team settings, apps or the catalog, or invite and remove people.',
    aiOn ? null : 'Use Ask: an Admin has turned it off.',
    keysOn ? null : 'Create personal agent keys: an Admin has turned them off.'
  ].filter(Boolean);

  const admins = [
    'Start templates with no team resource group input as drafts (without Workplane\'s deploy profile) and deploy them in IBM Cloud Projects with their own access, and choose any allowed group.',
    'Change settings in Customize, the team catalog and the allowed resource groups.',
    me?.invitesEnabled === false ? 'Add and remove people (invites into the account are off).' : 'Invite people into the account and add or remove them.',
    'Deploy projects with more than one configuration in IBM Cloud Projects.',
    `Make team agent keys (up to 90 days; ${fmt(teamKeys)} active keys and sign-ins per Workplane)${writes ? ' and write keys for agent actions' : ''}.`
  ];

  return { members: { can, cant }, admins };
}
