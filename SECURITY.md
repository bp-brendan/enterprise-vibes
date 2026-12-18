# Security

This covers both products in this repository: **Enterprise Vibes Clubhouse** (`app/`, `solutions/quickstart/`) and **Workplane** (`team-console-app/`, `solutions/team-console/`).

## What you get

- **Everything runs in your own IBM Cloud account.** Your pages, data, settings and sign-ins stay in services you own (Code Engine, Cloud Object Storage, Cloudant when Vibes Data is on, and App ID when you choose it). Nothing is sent to us.
- **Passkeys instead of passwords, by default.** People sign in with a passkey (Face ID, Touch ID, security key or device PIN). The app stores the passkey's public key, never a password, a fingerprint or a face. A passkey works only on the app's own address, so a look-alike page can't use it. Launch and invite links work once, for 7 days; their secret sits after the `#` in the address, which browsers don't send to servers, so it stays out of request logs.
- **No telemetry.** Neither app phones home, collects usage analytics or loads third-party trackers.
- **No stored IBM Cloud API keys.** Each Code Engine app exchanges its compute-resource token for its own IAM Trusted Profile, scoped to what it needs (for example, the Clubhouse site app can only read its bucket, and writes only to its Vibes Data database when that is on). It can read all of that bucket, so also the owner's and colleagues' email addresses, passkeys' public keys and the hashes of invite links: nothing that signs anyone in ([details](docs/catalog-listing/security-and-compliance.md#passkeys-default)).
- **Workplane sessions fail closed.** Sign-in needs the team's users access group (only `admin_emails` Admins get in without one), **Log out** ends only your own session and only from Workplane's own pages, and **Sign everyone out** is an audited Admin action.
- **Data stays in the region you choose.** Every resource is created in the `region` input of your deployment; change it through IBM Cloud Projects.

For Workplane, [Who can do what, from spin up to spin down](docs/access-lifecycle.md) lists every identity a deploy uses, what it reaches and what is left afterwards.

## Secrets that are stored

A few values must exist at runtime. Terraform generates or receives them and keeps them in a **Code Engine secret**, never in a plain environment variable or in the repo:

| Secret | Product | Purpose |
| --- | --- | --- |
| Session secret | Both | Signs session cookies and short-lived state. In Clubhouse also the source of the key that encrypts a watched repo's webhook secret. Only the studio app has it, never the site app |
| One-time launch token | Both | The first sign-in and recovery (`rotate_bootstrap_token` issues a new one) |
| App ID client secret (only with `signin_method = "app-id"`) | Both | Sign-in through App ID |
| GitHub token (optional) | Workplane | Fine-grained token for `team_repo` only (Contents and Pull requests). This is the one deliberate exception to "no stored keys": GitHub has no IBM Trusted Profile equivalent. Leave it empty and Workplane only reads a public repo. |
| AI provider key (optional) | Workplane | Only with `ai_provider = "openai_compatible"`. Default: the `llm_api_key` input, stored as a Code Engine secret (free); a second documented exception, like the GitHub token. Optional, stricter alternative: a Secrets Manager secret (`llm_api_key_secret_crn`; central rotation, paid after trial), which Workplane reads at runtime with its trusted profile (SecretsReader on that one secret) so nothing is stored in Code Engine. If both are set, Secrets Manager wins. Use a key scoped to this use and set a spend cap with the provider. The key is never logged, sent to the browser, MCP or AI context, and only sent to `llm_base_url`. |
| Webhook HMAC secret (optional) | Both | Verifies GitHub webhook calls (`X-Hub-Signature-256`) |
| Notification webhooks (optional) | Workplane | Slack and Microsoft Teams Workflows URLs (`slack_webhook_url`, `teams_webhook_url`: the app's Code Engine secret) and the signed-webhook URL and HMAC secret saved in Customize → Notifications (a separate `<prefix>-notify` Code Engine secret, read and written through the Code Engine API with the trusted profile, which has Writer on this deployment's Code Engine project only; locally, AES-256-GCM encrypted at rest). Write-only: never returned to the browser after a save, never logged and never in AI context, MCP or the team repo. Outbound webhooks are https only, with private, loopback, link-local and metadata addresses refused and no redirects. |

## Access tokens

| Token | Product | Created by | Lifetime | Storage |
| --- | --- | --- | --- | --- |
| `ev_agent_…` | Clubhouse | Owner, Agent Connect | 7, 30 or 90 days; up to 5 active | SHA-256 hash only; revocable |
| `ev_deploy_…` | Clubhouse | Owner, Connect a repo | 30 to 365 days; up to 5 active; upload and version list only | SHA-256 hash only; revocable |
| `tc_mcp_…` | Workplane | Admins and members, Connect your agent | 7, 30 or 90 days (write keys 1 or 7); up to 25 active; read-only unless agent actions are on | SHA-256 hash only; revocable; never in prompts or the Agent Kit (they refer to `${WORKPLANE_MCP_TOKEN}`) |
| `tc_oat_…` / `tc_ort_…` | Workplane | MCP OAuth sign-in (consent after Workplane sign-in) | access 1 hour; refresh rotates on each use, sign-in up to 30 days (`mcp.oauthMaxSessionDays`; 7 with write) | SHA-256 hash only; bound to this Workplane's `/mcp`; refresh reuse revokes the sign-in; revocable, counted with the keys |

Workplane's MCP OAuth (authorization code + PKCE `S256` only, dynamic registration of public clients with loopback or https redirect URIs) checks the redirect URI before it redirects anywhere, binds the consent form to the signed-in session with an HMAC-signed, 10-minute request and refuses cross-origin posts, sends sign-in back only to the consent page, uses one-time 2-minute codes (a replayed code revokes what it issued), rate-limits registration and token requests, and never logs codes, verifiers or tokens. MCP keys and OAuth tokens are refused on `/api/*`.

Each token is shown once when created. None of them can mint other tokens, manage sharing or users, or spend the watsonx.ai allowance.

## Reporting a vulnerability

Please report privately through **GitHub private security advisories** on [bp-brendan/enterprise-vibes](https://github.com/bp-brendan/enterprise-vibes/security/advisories/new), or email **support@brendanfitzpatrick.club** with "Security" in the subject. Do not open a public issue. Include the affected version (image tag), steps to reproduce and impact. We aim to acknowledge within 5 working days and will credit you in the advisory unless you prefer otherwise.

For product support and the boundary with IBM Cloud Support, see [docs/support.md](docs/support.md).

Supported versions: the latest release of each product (`vX.Y.Z` for Clubhouse, `tc-vX.Y.Z` for Workplane).
