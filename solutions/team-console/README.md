# Workplane: IBM Cloud deployable architecture

Workplane gives your team one home page for its IBM Cloud work, and gives every teammate's AI coding agent the same team context:
- **Apps:** tiles for the IBM Cloud consoles your team uses.
- **Projects:** each project with its outputs.
- **What needs attention:** failed deploys, drift and IBM Cloud status notices.
- **Team Notes:** one shared note.
- **AI assistant:** answers questions about the team's projects and notes.
- **Shared MCP server, Agent Kit and Team Skills:** for IBM Bob, Claude, Cursor and other agents.

It costs $0 a month on free plans (company SSO is the exception, see below). You need a **Pay-As-You-Go (or Subscription)** IBM Cloud account, because Code Engine isn't available on Lite or trial accounts.

The app runs as its own trusted profile, limited to its two team access groups, its App ID instance if you use one, its config bucket, its own Code Engine project's secrets, projects (create, validate, approve, deploy, undeploy) and their Schematics workspaces in its resource group, the Team Catalog, watsonx.ai and inviting people into the account, plus optionally one Secrets Manager secret and Event Notifications. Members are view-only in IBM Cloud Projects (Viewer in the resource group): Workplane's trusted profile creates, validates, approves and deploys for them under the team's rules, and Admins keep Administrator. Neither access group can read the config bucket. Full list: [docs/team-console.md](../../docs/team-console.md#what-workplane-can-do-in-your-account). Set `enable_invites = false` to drop the invite permission (Admins can then add only people already in the account).

Set `team_repo` (plus `github_token` to save changes) to keep the Workplane configuration as code in a GitHub repo folder; see [Configuration as code (GitHub)](../../docs/team-console.md#configuration-as-code-github).

## Variations

1. **Quickstart** (default):
   - a scale-to-zero Code Engine app;
   - passkey sign-in (Face ID, Touch ID, security key or device PIN), with no extra service;
   - `Users` and `Admins` access groups;
   - a Team Catalog;
   - reused Lite Object Storage and watsonx.ai instances;
   - a trusted profile, so no cloud keys are stored.
2. **Company SSO and Network Guardrails:** Quickstart plus company sign-in (SAML 2.0) through App ID (`signin_method` is preset to `app-id`) and context-based restrictions turned on for the console's storage. IBM bills App ID separately and it may not be free: check IBM's current App ID price. The instance exists even before you add your identity provider.
3. **Demo:** Quickstart with sample content and a 24-hour self-destruct.

## After you deploy

1. When the deploy finishes, IBM Cloud Projects shows the configuration's next steps with an **Open Workplane** link (`next_step_primary_url`). If you don't see it, open the configuration's **Outputs** and use `workplane_url`.
2. First visit: reveal the sensitive `workplane_launch_url` output in the same Outputs list, open it and create your passkey. You're then signed in as Admin. It works once and expires 7 days after it was issued.
3. Later visits: sign in at `workplane_url` with your passkey. Teammates need an invite link from an Admin first: it works once, for 7 days, and you copy and send it yourself. Only members of the Workplane `Users` or `Admins` access group get in.
4. Can't sign in, or lost every device with your passkey? Set the hidden input `rotate_bootstrap_token` to any new value (for example today's date), deploy, and open the new `workplane_launch_url`. Don't clear it afterwards: that issues a new link too. If a link may have been stolen, also choose **Sign everyone out** in the profile menu, because a new link doesn't end sessions the old one started.

## Sign-in method

The hidden input `signin_method` is `passkey` by default. Set it to `app-id` for IBM Cloud App ID: company SSO, Google, or email and password. Any `sso_idp_*` input or `existing_appid_instance_crn` also means App ID. IBM bills App ID separately and it may not be free: check IBM's current App ID price.

**Updating a Workplane that signs in with App ID:** with the default, the update deletes the App ID instance it created, with its users and passwords. Set `signin_method = "app-id"` before you deploy the update to keep it. Any change of method issues a new `workplane_launch_url`. Details: [Sign-in methods](../../docs/team-console.md#sign-in-methods).


The [owner and developer guide](../../docs/team-console.md) covers:
- every feature;
- the MCP tools and read-only agent tokens;
- the IAM roles;
- the default links file;
- a local preview with `DEMO_MODE=true`.
