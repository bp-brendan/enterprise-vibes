# Team Console — Owner & Developer Guide

Team Console is an **installable native workspace layer** for an IBM Cloud account—built directly on native IAM Access Groups, Private Catalog, IBM Cloud Projects, Code Engine, Cloud Object Storage, App ID, and watsonx.ai—on a **$0/month Lite-first footprint**. Rather than replacing `cloud.ibm.com`, it gives each squad a single, governed team launchpad that links cleanly into native IBM Cloud consoles in new tabs.

## Free ($0) Flavors

| Flavor | What it sets up | Cost |
| --- | --- | --- |
| **Quickstart (`quickstart`)** | Private Team Catalog, dual `Users` / `Admins` IAM Access Groups, Code Engine scale-to-zero app, App ID (`graduated-tier` free tier) OIDC sign-in, COS Lite (auto-reused), watsonx.ai Lite (auto-reused), zero-secret Trusted Profile | **$0** on free plans |
| **Company SSO & Network Guardrails (`sso-cbr`)** | Everything in Quickstart, plus surfaced SAML 2.0 Company SSO inputs and `cbr_enforcement_mode = "enabled"` (restricting the COS bucket to Code Engine, Schematics, and optional admin IPs over direct COS endpoints) | **$0** on free plans |

> Paid upgrades are intentionally omitted so every flavor validates and deploys at **$0**.

## Security & Least-Privilege Architecture

- **Fail-closed authentication:** Every `/api/*` route requires an authenticated session whose email belongs to `${team_name} - Users` or `${team_name} - Admins`; non-members receive `403`, unauthenticated callers receive `401`.
- **Zero static API keys:** Code Engine exchanges its projected compute-resource token for short-lived IAM tokens via a scoped Trusted Profile (`iam-groups` Editor on the two team groups only, `project` Editor on the resource group, `globalcatalog-collection` Viewer, `cloud-object-storage` Writer on the config bucket, `pm-20` Writer/Viewer, `user-management` Viewer).
- **Scoped revocable MCP tokens:** Admins can mint and revoke `tc_mcp_*` read-only Bearer tokens (SHA-256 hashed at rest) restricted strictly to `POST /mcp` and `GET /api/skills/bundle.zip`.
- **Local Demo Guardrail:** `DEMO_MODE=true` is strictly for local development—Team Console refuses to start if `DEMO_MODE=true` is set while running in IBM Cloud Code Engine (`CE_APP` or `CE_SUBDOMAIN` present).
- **Externalized link manifest:** Default Apps, Recommended IBM SaaS quick picks, and Shortcuts live in `team-console-app/config/default-links.json` (optionally overridden at boot via `DEFAULT_LINKS_URL`), and all custom App/Shortcut URLs enforce `https://` only.

## Local Preview (`DEMO_MODE=true`)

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
