# Team Console changelog

Team Console has its own release line, separate from Enterprise Vibes Clubhouse: tags are `tc-vX.Y.Z`, and each one publishes `ghcr.io/bp-brendan/enterprise-vibes/team-console:vX.Y.Z`. Releases before v2.2.4 used plain `v2.2.x` tags in the shared repository.

## v2.2.5

- **More than one Team Console per account.** The two access groups now end with a short unique suffix (for example `Team Console - Users (a1b2)`), so a second deployment no longer fails with "An access group with the name … already exists". Found by catalog validation.

## v2.2.4

- **Colour app icons and cleaner tiles:** Carbon icons tinted per app, with no box around them.
- **Drag to reorder** shows a line where the item will land; the cursor stays normal until a drag starts.
- **Project cards** keep Copy only; choose which outputs a card shows in the project's outputs panel.
- **New default logo** (a team mark) replaces the 9-dot grid; anyone who chose a logo keeps it.
- **Docs and listing** describe the shared MCP server, read-only agent tokens, the Agent Kit and Team Skills, and now lead with shared context for AI agents. A plain "What Team Console can do in your account" section lists the app's permissions.
- **No sample data on a real deploy.** If IBM Cloud Projects, IAM or watsonx.ai can't be reached, the console says so with Retry instead of showing sample data. A fresh deploy shows helpful empty states.
- **AI allowance per person.** Each person gets 30,000 watsonx.ai tokens a month by default (Admins can change it; 0 means no cap), with a team-wide stop at 300,000 and a meter under Ask.
- **Optional invites.** Set `enable_invites = false` to only add people already in the account; the app's user-management access drops from Editor to Viewer.
- **Status Pulse** shows IBM Cloud notices for the team's regions and services, with "Show all IBM Cloud notices".
- **Shared code:** `errors.js`, `mutex.js` and `iam.js` come from the shared da-kit (v0.1.0); the IAM client gains start-up retry.
- **Tests:** 69, up from 17.

## v2.2.3

- Carbon icons across the UI and 35 apps, including Partner Center and IBM Cloud hubs.
- Status Pulse and app tiles read IBM Cloud status and external Statuspage feeds.
- One-step invites with automatic access group assignment, avatars and copy-email.
- Settings redesign: logo pickers, colours, Team Skills and MCP token explanations, sign-in page customisation, and adding IBM Cloud catalog DAs to the Team Catalog.

## v2.2.2

- UX polish, a dynamic Agent Kit, app visibility (Included, Available, Excluded) with drag to reorder, and the scoped `iam-groups` policy.

## v2.2.1

- Fail-closed IAM and OIDC sign-in, a guard that refuses demo mode in Code Engine, scoped revocable MCP tokens, the externalised `default-links.json`, and least-privilege trusted profile policies.

## v2.2.0

- First release: the Quickstart and Company SSO and Network Guardrails variations, both $0 on free plans.
