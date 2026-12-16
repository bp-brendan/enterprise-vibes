/**
 * Deep links an Admin needs most, straight to the right page in the IBM Cloud console. Built only from IDs Workplane
 * already has; a link whose ID is missing points at the list page instead.
 */
export function buildAdminLinks(config = {}) {
  const enc = encodeURIComponent;
  const links = [
    {
      group: 'People and access',
      items: [
        { label: 'Invite people to the account', url: 'https://cloud.ibm.com/iam/users', hint: 'Then add them to Workplane Users' },
        { label: 'Workplane Users access group', url: config.usersAccessGroupId ? `https://cloud.ibm.com/iam/groups/${enc(config.usersAccessGroupId)}` : 'https://cloud.ibm.com/iam/groups' },
        { label: 'Workplane Admins access group', url: config.adminsAccessGroupId ? `https://cloud.ibm.com/iam/groups/${enc(config.adminsAccessGroupId)}` : 'https://cloud.ibm.com/iam/groups' },
        { label: 'Workplane trusted profile', url: config.trustedProfileId ? `https://cloud.ibm.com/iam/trusted-profiles/${enc(config.trustedProfileId)}` : 'https://cloud.ibm.com/iam/trusted-profiles', hint: 'What Workplane itself can reach' },
        { label: 'Network rules (context-based restrictions)', url: 'https://cloud.ibm.com/context-based-restrictions/rules' }
      ]
    },
    {
      group: 'Templates and projects',
      items: [
        { label: 'Team catalog: add your templates', url: config.teamCatalogId ? `https://cloud.ibm.com/content-mgmt/catalogs/${enc(config.teamCatalogId)}` : 'https://cloud.ibm.com/content-mgmt/catalogs', hint: 'Add product, versions and sharing' },
        { label: 'All private catalogs', url: 'https://cloud.ibm.com/content-mgmt/catalogs' },
        { label: 'Projects', url: 'https://cloud.ibm.com/projects' },
        { label: 'Resource groups', url: 'https://cloud.ibm.com/account/resource-groups' }
      ]
    },
    {
      group: 'Cost and AI',
      items: [
        { label: 'Usage and costs', url: 'https://cloud.ibm.com/billing/usage' },
        { label: 'Spending notifications', url: 'https://cloud.ibm.com/billing/spending-notifications', hint: 'Get an email before costs grow' },
        ...(config.watsonxProjectId
          ? [{ label: 'watsonx.ai project (Ask Workplane)', url: `https://dataplatform.cloud.ibm.com/projects/${enc(config.watsonxProjectId)}?context=wx` }]
          : config.watsonxProjectName
            ? [{ label: 'watsonx.ai project (Ask Workplane)', url: `${config.watsonxProjectsUi || 'https://dataplatform.cloud.ibm.com'}/projects?context=wx`, hint: config.watsonxProjectName }]
            : [])
      ]
    }
  ];
  return links.map((g) => ({ ...g, items: g.items.filter((i) => /^https:\/\//.test(i.url)) }));
}
