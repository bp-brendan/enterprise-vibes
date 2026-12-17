# Who can do what, from spin up to spin down

When someone presses **Deploy** in Workplane, several identities take turns. This page says which one acts at each step, what it can reach, and what is left afterwards. The first half is in plain words. The exact roles are in the [appendix](#appendix-the-exact-roles).

Workplane links here from **Work with AI → Access** and the Team panel (**How access works**), always to the page of the version you run. This one describes Workplane 2.8.5. Earlier versions don't have the project-creating role, and from 2.8.5 on the deploy profile also stops trusting projects that were deleted.

**The short version**

- People sign in to Workplane. They never get a cloud key from it, and members can't deploy in IBM Cloud themselves.
- Workplane runs as its own identity with no stored cloud key. It creates the project and presses the buttons, but it doesn't create the resources.
- IBM Cloud Projects creates the resources, with a separate deploy identity and an API key that lasts for that one operation.
- Two things reach further than people expect: a deploy can **manage identities in the whole account**, and it can **reach Workplane's own data**. [What reaches past the resource group](#what-reaches-past-the-resource-group) covers both, and how to switch them off.

## The picture

<img src="../reference-architectures/workplane-access-lifecycle.svg" width="480" alt="Who acts at each step, from spin up to spin down. The same steps are written out below the picture.">

<details>
<summary>The picture in words</summary>

**Spin up**

1. A person signs in and picks a template the Admins approved.
2. Workplane checks the team's rules and creates the project. This permission covers the whole account, but only for creating.
3. Workplane adds that one project to the deploy profile's trust.
4. Workplane adds the template, then asks IBM Cloud Projects to validate, approve and deploy it.
5. IBM Cloud Projects uses the deploy profile, which gives it a service ID with a new API key.
6. The service ID creates the resources in the allowed resource group. It can also manage identities in the whole account. The key ends with the operation.

**Running**

7. The deployed app runs as whatever identity its template gives it. The deploy profile still trusts the project.

**Spin down**

8. Workplane's self-destruct timer, or an Admin in IBM Cloud Projects, asks for the undeploy.
9. The service ID, with another new key, removes the resources.
10. After a self-destruct, Workplane takes the project off the deploy profile's trust.

The project record stays.

</details>

## Who's who

| Who | What it is | Think of it as |
| --- | --- | --- |
| **Members and Admins** | People in two IAM access groups, Users and Admins | Members ask, Admins decide what may be asked for |
| **Workplane's profile** | The [trusted profile](https://cloud.ibm.com/docs/iam?topic=iam-create-trusted-profile) the app runs as. Only its own Code Engine app and teardown job can use it | The person at the desk: fills in forms, doesn't build |
| **The deploy profile** | A second trusted profile, for IBM Cloud Projects only. It has no users and trusts projects one by one. Its access comes from an access group called **Deploys** | The contractor's badge, valid only for listed jobs |
| **The service ID and its key** | What IBM Cloud Projects makes from the deploy profile to do the work. [IBM's guide](https://cloud.ibm.com/docs/secure-enterprise?topic=secure-enterprise-tp-project) says the service ID has the same permissions as the profile, and each deployment gets a fresh API key that exists only for that operation | The contractor on site, with a key that stops working at the end of the day |
| **The deployed app** | Whatever the template created. It may have an identity of its own | The new tenant |

**The key is temporary; the service ID isn't.** IBM creates it when the profile is first used, keeps it, and makes it again if someone deletes it. Its name starts with `iam-Profile` and ends with `platform-project-access`. Expect to see it in **Manage → Access (IAM) → Service IDs** between deploys.

## Who can deploy what

**Through Workplane, only what's in the team catalog.** The server checks every request again, whatever the page or an agent sent:

- The template and variation must be in the team catalog. Anything else is refused, and so is one with no version that's ready to deploy.
- IBM Cloud gets the catalog's own identifiers for the template and its version, never ones from the request.
- It goes to a resource group your Admins allow. Any other is refused. Members can't start a template that doesn't let Workplane choose the group.
- Settings an Admin or the catalog locked can't be changed. A request that tries is refused.
- Only the project's owner or an Admin can deploy it, or deploy it again.

**That isn't the only way in.** Two kinds of access sit outside these checks:

- **The team catalog is also a private catalog in IBM Cloud.** Anyone with Editor there can add or change templates in the IBM Cloud console, and they show up in Workplane without a Workplane Admin approving them. Workplane gives that access to its Admins and its own profile only. Someone with Editor on every catalog in the account has it too.
- **Access people get elsewhere in IBM Cloud still applies.** Workplane gives members Viewer on IBM Cloud Projects, but it can't take away what another access group gives them. A member who has Projects Editor from somewhere else can deploy in IBM Cloud directly, without Workplane's rules.

To find both, look in **Manage → Access (IAM)** for anyone with Editor or higher on Catalog Management or IBM Cloud Projects, for the whole account or Workplane's resource group.

## Spin up

1. **Sign in.** The person signs in with a passkey (or through App ID, when `signin_method` is `app-id`). Workplane checks that their email is in the Users or Admins group, and refuses everyone else.
2. **Check.** Workplane applies the team's rules on the server: the template, the resource group, the locked settings, the timer and the per-person limit ([Who can deploy what](#who-can-deploy-what)).
3. **Create the project.** Workplane's profile creates an empty project in its own resource group. IBM Cloud checks this permission against the whole account, so it's the one project permission that isn't limited to the group.
4. **Trust that one project.** Workplane adds the project's CRN, its unique ID in IBM Cloud, to the deploy profile's trust. Other projects still can't use the profile.
5. **Add the template.** Workplane adds the approved version from the team catalog and names the deploy profile as the identity to deploy with.
6. **Validate, approve, deploy.** Workplane asks IBM Cloud Projects for each step in turn. **Workplane gives the approval itself once validation passes; nobody reviews each deploy.** The human decision is earlier, when an Admin adds the template to the team catalog.
7. **Create the resources.** IBM Cloud Projects takes on the deploy profile, gets the service ID and a new key, and runs the template's Terraform in IBM Cloud Schematics.
8. **The app gets its own identity.** Many templates create a trusted profile for what they deploy, as Enterprise Vibes Clubhouse does. That depends on the template, so check it when you review one. The deploy key isn't passed on.

## While it runs

- The operation's key is gone. The service ID, the deploy profile and the trust in this project remain, ready for **Deploy again** or an undeploy.
- Workplane reads the project's state, outputs and Terraform state to show them. Values that look secret stay hidden.
- Members stay view-only in IBM Cloud Projects. The project's owner or an Admin can deploy again from Workplane.
- Anyone with Editor or higher on IBM Cloud Projects in Workplane's resource group can deploy in that project, and so use the deploy profile. Out of the box that is Workplane and its Admins.

## Spin down

There are two ways, and the same deploy identity does the removing in both.

**The self-destruct timer** (`ephemeral_teardown_mode = "on"`, off by default)

1. An hourly job, running as Workplane's profile, finds projects whose time is up. It looks only in Workplane's own resource group, and only at projects with a timer.
2. It asks IBM Cloud Projects to undeploy. The service ID gets a new key and removes the resources.
3. When IBM Cloud confirms that nothing is left, the job marks the project as torn down and takes it off the deploy profile's trust. If anything is unclear it waits, and it reports a failed undeploy to Admins.

**A person** opens the project in IBM Cloud Projects and undeploys it there. Workplane has no undeploy button. Unless the project also has a timer that runs out later, nothing takes it off the trust, so remove it yourself if it won't be used again: **Manage → Access (IAM) → Trusted profiles**, the deploy profile, **Trust relationship**.

**What stays.** The project record stays, with its history, until someone deletes it. Deleting is different from undeploying: [by default IBM Cloud also destroys what the project deployed](https://cloud.ibm.com/docs/secure-enterprise?topic=secure-enterprise-delete-project), and with that setting off the resources keep running and keep costing money. Where the timer job runs (mode `on`), it also takes projects deleted in IBM Cloud off the trust, if Workplane added them.

**Removing Workplane itself** removes both profiles, its access groups and their policies. Two things stay, because they aren't Workplane's alone to delete: the shared **Workplane Project Creator** role, and possibly the service ID IBM made for the deploy profile. Its access goes with the Deploys group. Delete both when no Workplane is left.

## What each one can't do

| Who | Can't |
| --- | --- |
| **Members** | Create, change, deploy or undeploy anything in IBM Cloud Projects. Read Workplane's storage. |
| **Admins** | Read Workplane's storage directly. Manage other access groups or the account, unless they have that access from elsewhere. |
| **Workplane's profile** | Change or deploy projects outside its resource group, read other buckets, or manage access groups other than its own two. |
| **The deploy profile** | Be used by a person, or by a project nobody added to its trust. Change the templates in the team catalog. Create resources outside the allowed resource groups with the access it's given. |
| **The service ID and key** | Anything the deploy profile can't. The key can't be used after its operation. |

**Two links to know about**

- Workplane's profile can edit the deploy profile, because that's how it adds projects to the trust. Whoever took over Workplane's profile could use that to reach the deploy profile's access too, so protect both alike.
- Admins hold Administrator on Workplane's Code Engine project, the team catalog and both team groups, so they can also give others access there. Keep the Admins group small.

## What reaches past the resource group

| What | Who has it | Why | To avoid it |
| --- | --- | --- | --- |
| **IAM Identity: Administrator, Service ID creator and User API key creator** | The deploy profile, so every deploy | [IBM requires it](https://cloud.ibm.com/docs/secure-enterprise?topic=secure-enterprise-tp-project) to make the service ID and its keys. A deploy with it can manage every service ID, API key and trusted profile in the account, including ones with more access than it has. | `one_click_deploy_profile = false` |
| **Create projects** (custom role, new in 2.8.5) | Workplane's profile | IBM Cloud checks creating a project against the whole account. The role creates projects and reads compliance zones. It can't read, change, deploy or delete existing ones. | `create_projects = false` |
| **Invite people** (User Management: Editor) | Workplane's profile | So Admins can invite teammates who aren't in the account yet. | `enable_invites = false` (it can then only look people up) |
| **See every project** (Viewer) | Workplane's profile, only if you turn it on | Suggests existing projects for Admins to add. | Leave `enable_project_discovery` off, the default |

**A deploy can reach Workplane's own data.** The deploy profile manages every service in Workplane's resource group, and Workplane lives there too. A template could read or change its settings, Activity and secrets, and its sign-in. IAM can't say "everything in this group except these". So treat adding a template like approving code that runs with this access: only add templates you trust.

## One click deploy, or Admins finish it themselves?

Someone needs the power to create resources. `one_click_deploy_profile` decides who holds it.

| | **On** (default): the deploy profile | **Off**: Admins finish each one |
| --- | --- | --- |
| What happens | Members press **Deploy** and it runs to the end | Workplane creates a draft. An Admin opens it in IBM Cloud Projects and [gives it access to deploy with](https://cloud.ibm.com/docs/secure-enterprise?topic=secure-enterprise-authorize-project): their own API key, or a trusted profile they look after |
| Who holds the power | One identity that's always there and that no person can sign in as. It can manage identities in the whole account and reach Workplane's own data | Workplane has no deploy identity. Each deploy has whatever the Admin gave it, which can be narrower or wider |
| What you rely on | Admins adding only templates they trust | Admins checking each deploy, and looking after their keys. A key someone creates for themselves has all of their own access, and still works after the deploy |
| The cost in time | None per deploy | An Admin for every deploy |

**Leave it on** if your Admins review what goes into the team catalog and you want people to help themselves: most teams, and sandbox or development accounts.

**Turn it off** if the account also holds things a template must never reach, such as production or other teams' identities, or if your security team doesn't accept an account-wide identity role for automation.

**In between:** keep it on, and run Workplane in an account of its own for sandboxes. "The whole account" is then only that account.

## The switches that narrow it

Change these in Workplane's project in IBM Cloud Projects, then **Validate** and **Deploy**.

| Input | Default | What it changes |
| --- | --- | --- |
| `one_click_deploy_profile` | `true` (`false` in the Demo variation) | `false` removes the deploy profile and its account-wide access. Members can then no longer deploy from Workplane; see [the trade-off](#one-click-deploy-or-admins-finish-it-themselves). |
| `create_projects` | `true` | `false` removes the project-creating access. An Admin creates each empty project first, and Workplane takes it from there. |
| `deploy_allowed_resource_groups` | empty | Empty is the narrowest: deploys reach Workplane's group only. Every group you add gets the same full access for deploys. |
| `resource_group_mode` | `default` in Quickstart, `dedicated` in the others | `dedicated` gives a new Workplane its own group, so deploys can't reach what other teams keep in the account's Default group. It doesn't separate deploys from Workplane itself. |
| `enable_invites` | `true` | `false` stops Workplane inviting people into the account. |

## What to check

**In Workplane, Activity** shows who started a project, the template and the timer; each stage of a deploy, with IBM's job or transaction ID when it fails; timer extensions; changes of owner; and changes to the team catalog and to people's roles. The self-destruct job doesn't write to Activity: look for the torn down label on the project, the warnings in Status pulse and the job's log in Code Engine.

**In IBM Cloud**, audit events show what each identity really did. They're kept only if your account [routes them to a target](https://cloud.ibm.com/docs/atracker?topic=atracker-about), so set that up before you need them. IAM's are global events, which IBM sends to Frankfurt.

| To see | Look for |
| --- | --- |
| Projects created, approved, deployed, undeployed | [`project.project.create`, `project.config.approve`, `project.config.deploy`, `project.config.undeploy`](https://cloud.ibm.com/docs/secure-enterprise?topic=secure-enterprise-at_events) |
| Changes to either trusted profile, such as trust | [`iam-identity.account-profile.update`](https://cloud.ibm.com/docs/iam?topic=iam-at_events_iam) |
| Keys made, used and removed for a service ID | `iam-identity.serviceid-apikey.create`, `.login` and `.delete` |
| Someone or something joining the Deploys group | `iam-groups.member.add` |
| New or changed access | `iam-am.policy.create` and `iam-am.policy.update` |
| What Terraform ran | [`schematics.workspace-resources.create` and `.delete`](https://cloud.ibm.com/docs/schematics?topic=schematics-at_events) |

**Worth an alert:** a service ID key created when nobody was deploying; a new member in Deploys other than that service ID; a change to the deploy profile not made by Workplane; and any new policy on the Deploys group.

**Now and then:** read the deploy profile's trust list, and the members of the Deploys and Project creators groups. Project creators should hold one member, Workplane's profile.

## What it costs

Checked in December 2026 against IBM's public pages. Prices can change, so confirm them there.

| Part | What IBM publishes |
| --- | --- |
| Trusted profiles, service IDs, API keys, access groups | No plan or price: in IBM's public catalog, [IAM Identity](https://globalcatalog.cloud.ibm.com/api/v1/aeef0ce2-0e54-5e89-2bfd-99f455cd0a6e) and [IAM Access Groups](https://globalcatalog.cloud.ibm.com/api/v1/20a7cee2-44a8-4f8c-acf5-4521adbdcd1e) are platform services with no pricing plans. We found no IBM page that says outright that they're free. |
| IBM Cloud Projects | One plan, [listed as free](https://globalcatalog.cloud.ibm.com/api/v1/5e3a7a60-ecb1-11ec-ba3d-5596cf8703a4/plan) in IBM's public catalog |
| IBM Cloud Schematics | Workspaces are provided [at no cost](https://cloud.ibm.com/docs/schematics?topic=schematics-general-faq#charges). You pay for the resources the template creates. |
| The hourly self-destruct job | Code Engine usage, which has a [monthly free tier](https://cloud.ibm.com/docs/codeengine?topic=codeengine-pricing) |
| Audit events you keep | The target you send them to, such as Object Storage or Cloud Logs, on its own plan |
| **What you deploy** | **Each resource is billed on its own plan until it's removed.** A project that's finished with but not undeployed keeps costing. |

## Appendix: the exact roles

From `modules/team-console-core/main.tf`. "The group" is Workplane's resource group.

### People

| Access group | Roles |
| --- | --- |
| **Users** | Viewer on the group, and on IBM Cloud Projects in it. Viewer on the team catalog, on the Users group and on Workplane's Code Engine project. Viewer and Writer on the watsonx.ai instance. |
| **Admins** (who are also in Users) | Administrator on IBM Cloud Projects in the group, the team catalog, and the Users and Admins groups. Editor and Administrator on the Code Engine project and the watsonx.ai instance. |

### Workplane's profile

| Service | Roles | Scope |
| --- | --- | --- |
| IBM Cloud Projects | Viewer, Editor | The group |
| IBM Cloud Projects | Custom role **Workplane Project Creator**: `resource-controller.instance.create`, `project.compliance.retrieve-zones` | **Account**, through the Project creators access group, when `create_projects` is on |
| Resource group | Viewer | The group |
| Schematics | Reader, Editor, Manager | The group, which covers every workspace in it |
| Team catalog | Editor | That catalog |
| IAM Identity | Editor | The deploy profile only |
| IAM Access Groups | Editor | The Users and Admins groups only |
| User Management | Editor, or Viewer with `enable_invites = false` | **Account** |
| Object Storage | Writer | Workplane's own bucket |
| App ID, only with `signin_method = "app-id"` | Manager | Its own instance |
| Code Engine | Writer | Its own Code Engine project |
| watsonx.ai | Viewer, Writer | Its instance |
| Optional: Projects discovery, one Secrets Manager secret, Event Notifications | Viewer; SecretsReader; Event Notification Publisher or Manager | **Account** (read-only); that secret; that instance |

### The deploy profile, through the Deploys access group

| Service | Roles | Scope |
| --- | --- | --- |
| IAM Identity | Service ID creator, User API key creator, Administrator | **Account** |
| IAM Access Groups | Administrator | The Deploys group only. IBM's guide gives it every group. |
| Resource group | Viewer | The group, and each allowed group |
| All IAM-enabled services | Administrator, Manager | Resources in the group, and in each allowed group |
| Team catalog | Viewer | That catalog, so a deploy can't change the templates |

If you add policies to the Deploys group for a template that needs more, every deploy gets them.

More detail: [one click deploy](team-console.md#one-click-deploy-templates), [allowed resource groups](team-console.md#allowed-resource-groups), [self-destruct timer](team-console.md#self-destruct-timer) and [security](team-console.md#security) in the Workplane guide.

*An independent product by Best Practice. Not affiliated with or endorsed by IBM. IBM, IBM Cloud, watsonx and Carbon are trademarks of IBM.*
