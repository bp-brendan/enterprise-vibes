# Enterprise Vibes Clubhouse: guidance for AI agents

> For IBM Bob, Claude Code, Cursor, Codex CLI, Gemini CLI, Antigravity and other MCP-capable agents.

Enterprise Vibes Clubhouse is a single-owner studio and static website host that runs in the user's own IBM Cloud account on free plans. This repo holds the app (`app/`, zero-dependency Node.js 22), the Terraform deployable architecture (`solutions/quickstart/`) and the catalog manifest (`ibm_catalog.json`).

A live deployment gives you its own personalized guide: Studio → **Work with AI** → **Agent Connect** → **Advanced** → *Download AGENTS.md*, or `GET /api/agent-guide`.

---

## 1. How a deployment is laid out

- **Two Code Engine apps from one image** (`ghcr.io/bp-brendan/enterprise-vibes:v2.6.0`):
  - **studio** (`APP_ROLE=studio`): `/studio`, `/api/*`, `/api/mcp`, sign-in, `/revibe/<token>`.
  - **site** (`APP_ROLE=site`): serves hosted pages on its **own origin**, with read-only bucket access, no studio cookie and no `/api`. With Internal Tools on (`share_mode = users`, `colleague_access = invite` or `enable_vibes_data`), it also has its own sign-in (`/_auth/*`, a site-only cookie) and, with Vibes Data, the `/_data` API with write access to this deployment's Cloudant database.
- **Storage:** one Cloud Object Storage bucket: `live/*` (current site), `versions/*` (last 15 versions plus up to 10 pinned), `_meta/*` (state).
- **Scale to zero:** both apps stop when idle. The first request after a quiet spell can take 10–30 seconds, or return `500` ("activator request timeout"), `502` or `503` while Code Engine wakes the app: retry with backoff for up to ~60 seconds before treating it as broken. The optional `site_keep_warm` input keeps one site instance running (leaves the free tier).
- **Sign-in:** passkeys checked by the studio itself (`signin_method = passkey`, the default), set up with a one-time launch link that expires after 7 days (`rotate_bootstrap_token` issues a new one). `signin_method = app-id`, any `sso_idp_*` input or an existing App ID instance uses App ID instead, for company SSO, Google or passwords. IBM bills App ID separately and it may not be free: check IBM's current App ID price.
- **No stored cloud keys:** each app swaps a Code Engine compute-resource token for its own IAM Trusted Profile.
- **AI:** watsonx.ai Lite (300,000 tokens a month), owner only.
- **Internal Tools (v2.1, optional; on in the `internal-tools` flavor):** invited colleagues sign in to the **site** (never the studio) when `share_mode = users` and `colleague_access = invite`; hosted pages save data through **Vibes Data** at `/_data/` on the site origin, stored in one Cloudant database (IAM only) when `enable_vibes_data = true`. Owner guide: [docs/internal-tools.md](docs/internal-tools.md).

## 2. Change configuration through IBM Cloud Projects

- Every catalog input is **prefilled**, and all are **hidden** except the five optional `sso_*` inputs in the Carbon and Internal Tools flavors. To change one (`share_mode`, `site_keep_warm`, `site_csp_mode`, `signin_method`, `owner_signin`, `sso_idp_metadata_xml`, `region`, `design_system`, `enable_vibes_data`, `colleague_access`, `enable_cbr`, `cbr_enforcement_mode`, `watsonx_ai_model_id`, `rotate_admin_password`, ...), open the project configuration's advanced or hidden inputs, then **Validate** and **Deploy**.
- Do not hand-edit Code Engine env vars, IAM policies, the bucket or App ID settings in the console. Projects reports them as drift and the next deploy reverts them.
- `public_hosted_site`, `enable_build_from_source`, `source_repo_url`, `source_repo_branch` and `icr_namespace` are deprecated and have no effect unless noted in [`CHANGELOG.md`](CHANGELOG.md).

## 3. Rules for site content

- **Script policy:** with `site_csp_mode = strict` (default `relaxed`), hosted pages may load scripts only from their own origin (their `.js` files, `/_carbon/…`, `_data/client.js`): no inline `<script>`, no `onclick=` attributes, no CDN scripts.
- **Static files only.** No server code, `.env` files or templates. `index.html` is the entry point and cannot be deleted. `/about` resolves `about.html` or `about/index.html`.
- **Allowed extensions:** `.html .htm .css .js .mjs .json .svg .png .jpg .jpeg .gif .webp .ico .txt .md .woff .woff2 .xml`.
- **Upload limits:** 20 MB per upload request (base64 JSON); per ZIP at most **100 files** and **15 MB** unpacked. Rejected: `..` paths, absolute paths, backslashes, dotfiles, symlinks, encrypted entries. A single wrapper folder (`dist/…`) is stripped.
- **Same header, menu and footer on every page, one `styles.css`.** Keep their markup the same on all pages, marking the current page with `aria-current="page"`. The studio's AI builder finds those shared parts and changes them on all pages with one small request (`app/public/shared-parts.js`); a page whose part differs too much is left alone.
- **Use relative links for your own files** (`styles.css`, `img/logo.png`). Shared pages live under `/s/<token>/`, so `/styles.css` breaks there. Exception: Carbon assets must be root-absolute (`/_carbon/<version>/…`).
- **Every write saves a version.** The last 15 are kept, plus up to 10 the owner pins; tell the user to **Export ZIP** (or pin a version) before big changes.
- **Make every page responsive** (phone 360 px, tablet 768 px, desktop): include `<meta name="viewport" content="width=device-width, initial-scale=1">`, use fluid grid/flexbox layouts that stack on narrow screens, never give `body`, `main` or page containers a fixed width over 480 px, let wide tables scroll inside their own container, and keep touch targets at least 44 px. Saves flag a missing viewport or a fixed-width frame (errors in Carbon enforce mode, warnings otherwise).
- **Saved data (Vibes Data):** load `<script src="_data/client.js"></script>` with a relative path and use `vibesData.list/get/create/update/remove`; render items with `textContent`, never `innerHTML`. A collection needs a rule first (`data_put_rules`): `private`, `users-read`, `users-write`, `submit-only` or `public-read`. The server sets `_id`, `_owner`, `_created`, `_updated`; items are at most 64 KB; queries are equality-only on top-level fields. `_vibes/` is reserved for data backups and never published.
- **Never put** `ev_agent_…` tokens, share tokens, `BOOTSTRAP_TOKEN`, `SESSION_SECRET`, `APPID_CLIENT_SECRET` or IBM Cloud API keys in site files or commits.

## 4. Connecting over MCP

1. The owner opens the studio, opens **Work with AI** → **Agent Connect** (or **⋮** → **Upload** → *Working with AI?*) and clicks **Generate prompt**. That creates an agent token (`ev_agent_…`; off by default, up to 5 active, expires in 7, 30 (default) or 90 days, revocable under *Active keys*, where **Regenerate prompt** replaces a key and shows a new prompt) and shows it once, inside a ready-to-paste prompt for the agent.
2. Paste the prompt into your agent, or add the MCP config yourself from Agent Connect → **Advanced** (or [`.bob/mcp.json.example`](.bob/mcp.json.example)): `"type": "streamable-http"`, `POST <studio origin>/api/mcp`, header `Authorization: Bearer <token>`.
3. Browsers on other origins are refused; use the endpoint from a local agent or CLI.

### The 14 MCP tools (17 with Vibes Data)

| Tool | Use it to |
| --- | --- |
| `list_files` | List workspace files with sizes and editable flags |
| `read_file` | Read a text file (default `index.html`) |
| `write_file` | Create or update a text file; saves a snapshot |
| `delete_file` | Remove a file other than `index.html` |
| `upload_bundle` | Upload base64 `.html` (replaces site), `.zip` (replaces site) or a single asset |
| `list_versions` / `restore_version` | List versions (last 15 plus pinned) / restore one by `versionId`, or one file with `path` |
| `get_posture` | Read sign-in, share mode, CBR mode, storage, Carbon mode and watsonx.ai usage |
| `list_carbon_components` / `get_carbon_component` | Browse the vendored Carbon components and their rules |
| `validate_carbon` | Check HTML against the same Carbon rules used on save |
| `list_carbon_templates` / `get_carbon_template` | Get valid Carbon starter pages |
| `get_agent_guide` | Fetch this deployment's guide and MCP config |
| `data_list_collections` | Vibes Data only: list collections and their rules |
| `data_query` | Vibes Data only: read items (equality `where`, sort `_created`/`_updated`, `limit` ≤ 100, `bookmark`) |
| `data_put_rules` | Vibes Data only: create a collection or change its rule (not `public-read`) |

Carbon tools work in any mode; saves are only checked when `design_system = carbon`. In **enforce** mode a write with Carbon errors fails and nothing is saved: call `validate_carbon` first. See [docs/carbon.md](docs/carbon.md).

### REST equivalents (same Bearer token)

- `GET /api/site` · `GET /api/site/file?path=…` (raw bytes, any file type) · `PUT /api/site/file` `{ "path", "content", "summary", "baseSha"? }` (optional `baseSha`, the `X-Content-SHA256` of the file you read: the save fails with `409` and `code: "file_changed"` if it changed since; `null` means there was no such file) · `DELETE /api/site/file?path=…`
- `PUT /api/site/files` `{ "files": [{ "path", "content", "baseSha"? }], "summary" }`: up to 100 files as one version, all or none; `content: null` deletes a file. Use it when one change touches several pages. (Any save may answer `503` with `code: "saved_not_live"`: the new version is saved and the studio puts the rest of it live on its next request, so don't send it again)
- `POST /api/site/upload` `{ "fileName", "dataBase64" }` · `GET /api/site/export?format=zip|html`
- `GET /api/site/versions` · `GET /api/site/versions/<versionId>` · `GET /api/site/versions/<versionId>/file?path=…` · `POST /api/site/versions/<versionId>/restore` `{ "path"? }` · `POST /api/site/versions/<versionId>/pin` `{ "pinned" }`
- `GET /api/posture` · `GET /api/agent-guide` · `GET /api/carbon/templates[/<name>]` · `POST /api/carbon/validate`

Write requests must send `Content-Type: application/json` (DELETE excepted).

## 5. What agent tokens cannot do

Owner-only (agent tokens get `403`): creating or revoking agent tokens or deploy keys, connecting a repo, creating or revoking **share links** (`/api/share*`), owner setup (`/api/owner/claim`), inviting or removing colleagues (`/api/users*`), the studio Data panel API (`/api/data*`, including restore), setting a collection to `public-read`, and the watsonx.ai assistant (`POST /api/vibe`), so agents never spend the owner's token allowance. The preview URL an agent token gets (`siteUrl` in `GET /api/site` and MCP) opens every page and reads saved data, but can't add, change or delete items. An agent can still publish page JavaScript, which runs with the owner's data rights when the owner opens the page. To share the site, ask the owner to use **⋮ → Share** in the studio.

Invited colleagues never get studio credentials: they can't reach the studio, `/api/*`, MCP or agent tokens at all; they only use hosted pages and `/_data` under the collection rules.

## 6. Deploy from a repo

To publish on every push, the owner opens Studio → **⋮** → **Upload** → **Connect a repo** ([docs/deploy-from-repo.md](docs/deploy-from-repo.md)):

- **Deploy keys** (`ev_deploy_…`, a separate token type): owner-created, SHA-256 hashed, 30/90/180/365 days, at most 5 active, revocable. They may only `POST /api/site/upload` (`.zip` or `.html`, with optional `commit`, `ref`, `repo`) and `GET /api/site/versions`; every other route, MCP included, is `403`. Snapshots read "Deployed from <repo>@<sha7> (<ref>)".
- **GitHub Actions workflow** generated by the studio (also [`examples/github-actions/deploy-to-clubhouse.yml`](examples/github-actions/deploy-to-clubhouse.yml)), plus a curl snippet for other CI. Private repos use this.
- **Watch a public GitHub repo:** a webhook at `POST /api/hooks/github` (HMAC-checked) publishes the pushed commit, pinned by SHA, from `codeload.github.com`.
- Each deploy replaces the whole site. Limits: 1 deploy a minute per key, 30 a day per studio (`429` + `Retry-After`). Errors are JSON with `errors[]`; in Carbon `enforce` mode a failing deploy is `422` and publishes nothing.
- If a site is deployed from a repo, edit the repo and push: a live edit is overwritten by the next deploy.

## 7. Working on this repository

- App tests: `cd app && npm test` (Node.js 22, no `npm install`). Local run: `WATSONX_MOCK=true npm start`.
- CI (free GitHub-hosted runners, per-area PR filters, nightly full run) and how to run each check locally: [docs/ci.md](docs/ci.md).
- Checks: `pre-commit run --all-files` (IBM terraform-ibm-modules hooks; needs terraform, tflint, trivy, hadolint, shellcheck) and `python3 ci/validate_catalog.py`. Live deploy tests in `tests/` run only from the manual *Deploy tests* workflow.
- The DevSecOps add-on is paid and not listed yet, so no flavor offers it. Once it is listed, add it only as an optional, off-by-default dependency of Carbon and Internal Tools, never Quickstart (`ci/validate_catalog.py` enforces this, and refuses placeholder offering IDs).
- Keep the app dependency-free. Keep `ibm_catalog.json` inputs in step with `solutions/quickstart/variables.tf` for every flavor (CI checks parity).
- Doc style: lead with what the user gets; IBM service names come second. The product name is "Enterprise Vibes Clubhouse".

## Compliance and Partner Center guardrails

Check every PR, doc, UI string and catalog change against these. `python3 ci/check_compliance.py` (run in CI) enforces the mechanical ones.

- Use only publicly documented IBM Cloud APIs, Terraform providers and public Carbon resources. Flag anything undocumented, internal or taken from IBM SDK source but not in public docs.
- No internal IBM terminology, codenames, unreleased roadmap, internal URLs (w3 intranet, IBM GitHub Enterprise or Box, `*.test.cloud.ibm.com`) or `@ibm.com` addresses anywhere, git config included.
- Position both products as independent layers that extend IBM Cloud (Projects, Private Catalogs, IAM Trusted Profiles) and watsonx, never as a replacement or fix for the console, Projects or Catalog. Use IBM trademarks accurately and only as integration targets. Keep the independence statement ("An independent product by Best Practice. Not affiliated with or endorsed by IBM. …") in the README, guides, catalog long descriptions and sign-in page.
- Catalog display names (product and flavor labels, feature titles): at most 60 characters; no "IBM Cloud", no company name, no former names ("Team Console"), no pricing (`$`, "paid"). Pricing lives in descriptions and Partner Center plans.
- Support and security contacts are role-based (`hello@madewithbestpractice.com`), never personal emails or phone numbers. Keep the support boundary in [docs/support.md](docs/support.md): we support the apps, DAs and broker; IBM Cloud services go to IBM Cloud Support with the transaction ID Workplane shows Admins.
- Demo and test data use fictional names and `workplane.example`-style domains. Internal working notes stay out of git.

## 8. Workplane, formerly Teamspace (sibling deployable architecture)

This repo also holds **Workplane**: a team home page for IBM Cloud work with a shared, read-only MCP server and team skills. App: `team-console-app/` (zero-dependency Node.js 22). Terraform: `solutions/team-console/` and `modules/team-console-core/`. Catalog product: `team-console` (flavors `quickstart` and `sso-cbr`). Guide: [docs/team-console.md](docs/team-console.md).

- Releases: Workplane has its own line. Tag `tc-vX.Y.Z` (CI publishes `team-console:vX.Y.Z`) and update `team-console-app/CHANGELOG.md`; plain `vX.Y.Z` tags release Enterprise Vibes Clubhouse only.
- Every release also sets the product `version` in `ibm_catalog.json` (the add-ons follow Clubhouse's); `ci/validate_catalog.py` checks it against `release.tf`.
- Calls to IBM Cloud Projects, IAM trust and Schematics are tested against `team-console-app/test/fakes/ibmCloud.js`, which enforces the documented rules (required fields, names not IDs, roles, states). Check a new call against IBM's API reference and add its rules there.
- Tests: `cd team-console-app && npm test`. Local preview: `DEMO_MODE=true npm start` (refused inside Code Engine).
- MCP: `POST <console>/mcp`. Coding agents sign in with MCP OAuth (`src/oauth.js`: Protected Resource and Authorization Server Metadata, dynamic client registration, code + PKCE S256, consent after Workplane sign-in, 1-hour access and rotating refresh tokens stored hashed with the MCP keys; fleet keys `mcp.oauthEnabled`, `mcp.oauthMaxSessionDays`). Static `tc_mcp_…` keys (Work with AI → Connect your agent → Advanced / Orchestrate / CI: Admins 7/30/90 days, members up to 2 personal keys of 7/30 days when `mcp_user_tokens_enabled`; team skills are in Work with AI → Skills) are for watsonx Orchestrate and CI; prompts and the Agent Kit refer to `${WORKPLANE_MCP_TOKEN}` and never embed a key. Read-only unless agent actions are on; at most 25 active keys and sign-ins. Tokens may only call `/mcp`, `/api/docs/*`, `/api/agent-kit.zip` and `/api/skills/bundle.zip`. The deploy-time Orchestrate key is always read-only (365 days, re-issued by release updates); `orchestrate_write_access` only asks an Admin to create a 7-day write key in Connect your agent, because Workplane can't rotate Orchestrate's stored credential. OAuth redirect URIs: loopback http, https, or RFC 8252 private-use schemes (reverse-DNS, or allowlisted `cursor`, `vscode`, `vscode-insiders`). Agent clients map to product names and Carbon icons in `public/agentClients.js`; no vendor marks (review in `public/icons/NOTICE.md`).
- Tools: `list_projects_and_exports`, `get_project_outputs`, `get_project_resources`, `get_project_architecture`, `get_recent_activity`, `get_ibm_cloud_status`, `list_team_catalog`, `list_team_apps_and_shortcuts`, `list_team_skills`, `get_team_skill`, `get_team_notes`, `get_urgent_status`, `get_team_repo`, `list_config_history`. Governed write tools (write keys only, off by default; `src/agentActions.js`): `extend_self_destruct`, `start_project_from_team_catalog`, `add_team_note`, `propose_skill`, `pin_project_output`, `reorder_apps`, `post_broadcast`, `clear_broadcast`, `get_agent_request`; each calls the same server function as its UI route, as the key's owner, under the per-action policy (Allowed, Needs approval, Off), and every new mutating `/api` route must be mapped to a tool or listed in `PEOPLE_ONLY` (a test enforces it). Prompts: every enabled, member-visible team skill (`prompts/list`, `prompts/get`; arguments from `inputs:`, `step`, `request`). Resources: `team://docs/AGENTS.md`, `team://docs/DESIGN.md`, `team://docs/WORKSPACE.md`, `team://config`, `team://projects`, `team://status`, `team://notes`, `team://skills/<name>`.
- Configuration as code (`team-console-app/src/repo/`): with `team_repo` set, the console imports `<team_repo_path>/` (default `workplane/`: `console.json`, `notes.md`, `skills/<name>/SKILL.md`, `catalog.json`) on start, on the HMAC-checked `POST /hooks/github` and on Sync now. Console edits come in two tiers, decided per category. Everyday edits (`look`, `apps`, `shortcuts`, `ai`, `notes`, `pins`, `skills-toggle`) save at once and a debounced background sync (`scheduleBackgroundSync`) commits only the changed fields onto the repo's current files. Governed changes (default `catalog`, `skills-content`, `rollback`, `project-config`) open a `workplane/…` pull request through `proposeChange`, or `governedChange({ kind, ... })` for non-console changes such as project config. An optional `governance.prRequiredFor` in `console.json` sets the list; otherwise `repo_sync_mode = pull-request` uses the default list, `direct` an empty one, and `read-only` locks repo-managed sections. Imports keep a console value changed since the last-synced snapshot (repo state `synced`) and apply every untouched one. Validate repo files with `src/repo/schemas.js`; a sample folder lives in [`examples/workplane-repo/workplane/`](examples/workplane-repo/workplane/). To change a linked deployment, open a PR to that folder rather than editing the console. Never write secrets, tokens or member emails to the folder. GitHub calls go only to `api.github.com`, and the token comes only from the `github_token` input (Code Engine secret). Tests use the in-memory fake in `src/repo/fakeGithub.js`.
- MCP transport: streamable HTTP, stateless, POST only; `initialize` negotiates `2025-11-25`/`2025-06-18`/`2025-03-26`/`2024-11-05`, returns `Mcp-Session-Id`, SSE reply for SSE-only `Accept`, key as Bearer or `X-API-Key`. Each `tools/call` goes to a separate MCP audit log (`store.appendMcpAudit`, 500 calls/30 days; Activity → Agent calls). watsonx Orchestrate setup is guided only (Connect your agent → watsonx Orchestrate, `POST /api/mcp/test-connection`); optional inputs `orchestrate_instance_crn` (tile deep link) and `console_keep_warm` (paid, default false). Helpers: `src/orchestrate.js`.
- Look and feel lives in **Customize** (one logo and one accent colour shared by the console and the App ID sign-in page; Style also has nine themes from `public/themes.js`, each WCAG AA-tested in light and dark, three self-hosted font roles, and one team icon pack (`brand.iconPack`: Carbon default, Lucide, Phosphor, Tabler; `public/iconPacks.js`, subsets generated by `scripts/build-icon-packs.js` from the neutral-name table `scripts/iconPackMap.js`, Carbon fallback, IBM product tiles stay Carbon); tabs: Look, AI assistant (switch and allowance), Repo and Webhook).
- Live architecture (`src/architecture.js`, `public/architectureLayout.js`, `public/architecture.js`): Terraform state from each configuration's Schematics workspace (or the Projects resource list), reduced by `sanitizeState` to type, name, module, id/CRN, region, dependencies and status; one curated type → function-lane table; one renderer for the viewer, snapshots and exports. Lanes are named by function, never product. Style comes from the `carbon-diagram-style` skill's `diagram-style` block (built-in Carbon defaults when it's off). Color: one Carbon swatch per lane (`palette`, `color.<Lane>: <light>, <dark>` in the block) for outline, bar, Color 10/90 fill and icon block; red, magenta, orange and yellow are never group colors (status only); text Black or White; `contrast: 'high'` for High contrast; the legend lists every color drawn. `GET /api/projects/:id/architecture` (members; Admins also get workspaces, serials, snapshots), MCP `get_project_architecture` (needs `mcp.scope.projects` and `mcp.scope.diagrams`). Layout and routing follow IBM's technical diagram guidance (8px grid, orthogonal connectors bundled on one trunk per target, legend); `toCatalogSvg`/`catalogSvgProblems` make and check the IBM Cloud catalog export. Workplane never writes to IBM Cloud projects for diagrams: each project links to its own diagram inside Workplane.
- Template previews (`catalogService.templatePreview`, `src/costEstimate.js`, `public/costEstimate.js`, `public/templatePreview.js`; viewers share `public/diagramStage.js`): the publisher's diagrams (third-party files: only ever an `<img>`, never inlined, fetched or proxied) and the published cost estimate, for the chosen variation at exactly the version that deploys. Estimate data is untrusted; a raw `0` there means free, unknown plan or usage, so never show it as free or $0.
- AI context: `src/context.js` builds the shared workspace picture (apps with Included/Available/Excluded, projects with pinned outputs and deployable-architecture diagrams, team catalog, skills, notes, repo) for the Ask prompt, AGENTS.md/WORKSPACE.md and MCP. Personal pins appear only in session docs and chat, never over MCP. Ask answers are brief (400-token limit; "More detail" resends with 1,200).
- App icons are Carbon icons (Apache-2.0) tinted per app. Don't vendor IBM's coloured app icons or product logos without IBM's permission.
- Notifications (`src/notifications.js`, Customize → Notifications): events routed to Slack/Teams Workflows webhooks, a signed webhook (`src/safeWebhook.js`: SSRF guard, HMAC) and optional Event Notifications (`src/eventNotifications.js`: publish as an API source; manage only `workplane-` objects, only with Manager). Webhook URLs live in the notify Code Engine secret (`src/notifySecrets.js`) and are never returned, logged or sent to AI, MCP or the repo.
- Activity for members (`src/activityView.js`): every place a member, or a member's agent, reads Activity goes through `memberActivity`/`memberEntries`. `activity.hiddenTypes` only narrows that view, by the types in `public/activityTypes.js`: give new Activity wording or settings a type there (`test/activity-types.test.js` checks).
- Fleet policy: every console.json setting is a `fleet_policy` key (`ADMIN_SETTINGS` in `src/repo/schemas.js`) unless `FLEET_EXCLUDED_PATHS` says why; `test/fleet-parity.test.js` also checks the Terraform and catalog descriptions and the docs table (`node team-console-app/scripts/fleet-docs.js --write`).
- Never put `tc_mcp_…` tokens, session secrets or IBM Cloud API keys in files or commits.
