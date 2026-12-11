# Team Console — Owner & Developer Guide

Team Console gives your team a shared, AI-ready IBM Cloud launchpad on a **$0/month Lite-first footprint**.

## Free ($0) Flavors

| Flavor | What it sets up | Cost |
| --- | --- | --- |
| **Quickstart (`quickstart`)** | Private Team Catalog, dual `Users` / `Admins` IAM Access Groups, Code Engine scale-to-zero app, COS Lite (auto-reused), watsonx.ai Lite (auto-reused), App ID Graduated Tier, zero-secret Trusted Profile | **$0** on free plans |
| **Company SSO & Network Guardrails (`sso-cbr`)** | Everything in Quickstart, plus surfaced SAML 2.0 Company SSO inputs and `cbr_enforcement_mode = "enabled"` (restricting the COS bucket to Code Engine, Schematics, and optional admin IPs over direct COS endpoints) | **$0** on free plans |

> Paid upgrades (Standard and Enterprise/Regulated tiers) are intentionally omitted in this initial release so every flavor validates and deploys at **$0**.

## Roles & IAM Access Group Mapping

Team Console maps its two UI roles directly to two additive IAM Access Groups:

- **`${team_name} - Users`**: Launch approved Apps, view & edit shared **Team Notes**, view **Urgent Status Pulse**, inspect/copy/pin project outputs, launch new projects from Team Catalog, and chat with **Team Assistant**.
- **`${team_name} - Admins`**: Everything in `Users`, plus Admin-only Shortcuts, Apps & Shortcuts layout editing, **Settings** (title, icon, Light/Dark CSS tokens, **Team Skills** CRUD), and team membership management (`Promote`, `Demote`, `Remove`, `Add`).

## Local Preview (`DEMO_MODE=true`)

Run the zero-dependency Node.js 22 app locally with mocked IBM Cloud APIs, role toggling (`Admin` ↔ `User`), and `Alerts` / `All Green` status pulse switching:

```bash
cd team-console-app
DEMO_MODE=true npm start
```

Open `http://localhost:8080`. Run tests with `cd team-console-app && npm test`.

## Shared Team MCP & Team Skills

- **MCP endpoint**: `POST <console_url>/mcp` (Streamable HTTP JSON-RPC 2.0)
- **Discovery file**: `GET <console_url>/.well-known/llms.txt`
- **Skills ZIP bundle**: `GET <console_url>/api/skills/bundle.zip`

Starter skills seeded on first boot (`team-console-app/default-skills/`):
- `team-da-architect`
- `project-export-lookup`
- `pr-and-release-check`
- `onboard-teammate`
