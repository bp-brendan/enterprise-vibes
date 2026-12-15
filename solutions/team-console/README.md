# Workplane: IBM Cloud deployable architecture

Workplane gives your team one home page for its IBM Cloud work, and gives every teammate's AI coding agent the same team context:
- **Apps:** tiles for the IBM Cloud consoles your team uses.
- **Projects:** each project with its outputs.
- **What needs attention:** failed deploys, drift and IBM Cloud status notices.
- **Team Notes:** one shared note.
- **AI assistant:** answers questions about the team's projects and notes.
- **Shared MCP server, Agent Kit and Team Skills:** for IBM Bob, Claude, Cursor and other agents.

It costs $0 a month on free plans. You need a **Pay-As-You-Go (or Subscription)** IBM Cloud account, because Code Engine isn't available on Lite or trial accounts.

The app runs as its own trusted profile, limited to its two team access groups, its App ID, its config bucket, its own Code Engine project's secrets, projects (create, validate, approve, deploy, undeploy) and their Schematics workspaces in its resource group, the Team Catalog, watsonx.ai and inviting people into the account, plus optionally one Secrets Manager secret and Event Notifications. Members are view-only in IBM Cloud Projects (Viewer in the resource group): Workplane's trusted profile creates, validates, approves and deploys for them under the team's rules, and Admins keep Administrator. Neither access group can read the config bucket. Full list: [docs/team-console.md](../../docs/team-console.md#what-workplane-can-do-in-your-account). Set `enable_invites = false` to drop the invite permission (Admins can then add only people already in the account).

Set `team_repo` (plus `github_token` to save changes) to keep the Workplane configuration as code in a GitHub repo folder; see [Configuration as code (GitHub)](../../docs/team-console.md#configuration-as-code-github).

## Variations ($0)

1. **Quickstart** (default):
   - a scale-to-zero Code Engine app;
   - App ID sign-in (inside the `graduated-tier` free allowance);
   - `Users` and `Admins` access groups;
   - a Team Catalog;
   - reused Lite Object Storage and watsonx.ai instances;
   - a trusted profile, so no cloud keys are stored.
2. **Company SSO and Network Guardrails:** Quickstart plus company sign-in (SAML 2.0) and context-based restrictions turned on for the console's storage.

## After you deploy

1. When the deploy finishes, IBM Cloud Projects shows the configuration's next steps with an **Open Workplane** link (`next_step_primary_url`). If you don't see it, open the configuration's **Outputs** and use `workplane_url`.
2. First visit: reveal the sensitive `workplane_launch_url` output in the same Outputs list and open it. It signs the deployer in once as Admin, without a password, and expires 7 days after it was issued.
3. Later visits: sign in at `workplane_url` with your IBM Cloud email (Google, or email and password). Only members of the Workplane `Users` or `Admins` access group get in.
4. Can't sign in? Set the hidden input `rotate_bootstrap_token` to any new value (for example today's date), deploy, and open the new `workplane_launch_url`. Don't clear it afterwards: that issues a new link too. If a link may have been stolen, also choose **Sign everyone out** in the profile menu, because a new link doesn't end sessions the old one started.


The [owner and developer guide](../../docs/team-console.md) covers:
- every feature;
- the MCP tools and read-only agent tokens;
- the IAM roles;
- the default links file;
- a local preview with `DEMO_MODE=true`.
