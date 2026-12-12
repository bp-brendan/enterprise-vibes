# Team Console: IBM Cloud deployable architecture

Team Console gives your team one home page for its IBM Cloud work, and gives every teammate's AI coding agent the same team context:
- **Apps:** tiles for the IBM Cloud consoles your team uses.
- **Projects:** each project with its outputs.
- **What needs attention:** failed deploys, drift and IBM Cloud status notices.
- **Team Notes:** one shared note.
- **AI assistant:** answers questions about the team's projects and notes.
- **Shared MCP server, Agent Kit and Team Skills:** for IBM Bob, Claude, Cursor and other agents.

It costs $0 a month on free plans.

The app runs as its own trusted profile, limited to its two team access groups, its App ID, its config bucket, projects in its resource group, the Team Catalog, watsonx.ai and inviting people into the account. Set `enable_invites = false` to drop the invite permission (Admins can then add only people already in the account).

Set `team_repo` (plus `github_token` to save changes) to keep the Teamspace configuration as code in a GitHub repo folder; see [Configuration as code (GitHub)](../../docs/team-console.md#configuration-as-code-github).

## Variations ($0)

1. **Quickstart** (default):
   - a scale-to-zero Code Engine app;
   - App ID sign-in (inside the `graduated-tier` free allowance);
   - `Users` and `Admins` access groups;
   - a Team Catalog;
   - reused Lite Object Storage and watsonx.ai instances;
   - a trusted profile, so no cloud keys are stored.
2. **Company SSO and Network Guardrails:** Quickstart plus company sign-in (SAML 2.0) and context-based restrictions turned on for the console's storage.

The [owner and developer guide](../../docs/team-console.md) covers:
- every feature;
- the MCP tools and read-only agent tokens;
- the IAM roles;
- the default links file;
- a local preview with `DEMO_MODE=true`.
