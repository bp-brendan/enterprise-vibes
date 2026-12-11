# Enterprise Vibes Clubhouse: guidance for AI agents

> For IBM Bob, Claude Code, Cursor, Codex CLI, Gemini CLI, Antigravity and other MCP-capable agents.

Enterprise Vibes Clubhouse is a single-owner studio and static website host that runs in the user's own IBM Cloud account on free plans. This repo holds the app (`app/`, zero-dependency Node.js 22), the Terraform deployable architecture (`solutions/quickstart/`) and the catalog manifest (`ibm_catalog.json`).

A live deployment gives you its own personalized guide: Studio → **Agent Connect** → *Download AGENTS.md*, or `GET /api/agent-guide`.

---

## 1. How a deployment is laid out

- **Two Code Engine apps from one image** (`ghcr.io/bp-brendan/enterprise-vibes:v2.0.0`):
  - **studio** (`APP_ROLE=studio`): `/studio`, `/api/*`, `/api/mcp`, sign-in, `/revibe/<token>`.
  - **site** (`APP_ROLE=site`): serves hosted pages only, on its **own origin**, with no cookies, no API and read-only bucket access.
- **Storage:** one Cloud Object Storage bucket: `live/*` (current site), `versions/*` (last 15 versions plus up to 10 pinned), `_meta/*` (state).
- **Sign-in:** App ID (`graduated-tier`, first 1,000 authentication events and 1,000 users free each month), locked to one owner email, plus a one-time launch link.
- **No stored cloud keys:** each app swaps a Code Engine compute-resource token for its own IAM Trusted Profile.
- **AI:** watsonx.ai Lite (300,000 tokens a month), owner only.

## 2. Change configuration through IBM Cloud Projects

- Every catalog input is **hidden and prefilled**. To change one (`share_mode`, `owner_signin`, `region`, `design_system`, `cbr_enforcement_mode`, `watsonx_ai_model_id`, `rotate_admin_password`, ...), open the project configuration's advanced or hidden inputs, then **Validate** and **Deploy**.
- Do not hand-edit Code Engine env vars, IAM policies, the bucket or App ID settings in the console. Projects reports them as drift and the next deploy reverts them.
- `public_hosted_site`, `enable_build_from_source`, `source_repo_url`, `source_repo_branch` and `icr_namespace` are deprecated and have no effect unless noted in [`CHANGELOG.md`](CHANGELOG.md).

## 3. Rules for site content

- **Static files only.** No server code, `.env` files or templates. `index.html` is the entry point and cannot be deleted. `/about` resolves `about.html` or `about/index.html`.
- **Allowed extensions:** `.html .htm .css .js .mjs .json .svg .png .jpg .jpeg .gif .webp .ico .txt .md .woff .woff2 .xml`.
- **Upload limits:** 20 MB per upload request (base64 JSON); per ZIP at most **100 files** and **15 MB** unpacked. Rejected: `..` paths, absolute paths, backslashes, dotfiles, symlinks, encrypted entries. A single wrapper folder (`dist/…`) is stripped.
- **Use relative links for your own files** (`styles.css`, `img/logo.png`). Shared pages live under `/s/<token>/`, so `/styles.css` breaks there. Exception: Carbon assets must be root-absolute (`/_carbon/<version>/…`).
- **Every write saves a version.** The last 15 are kept, plus up to 10 the owner pins; tell the user to **Export ZIP** (or pin a version) before big changes.
- **Never put** `ev_agent_…` tokens, share tokens, `BOOTSTRAP_TOKEN`, `SESSION_SECRET`, `APPID_CLIENT_SECRET` or IBM Cloud API keys in site files or commits.

## 4. Connecting over MCP

1. The owner opens the studio, clicks **Agent Connect** and creates an agent token (`ev_agent_…`; off by default, up to 5 active, expires in 7, 30 or 90 days, revocable).
2. Add the MCP config from Agent Connect (or [`.bob/mcp.json.example`](.bob/mcp.json.example)): `"type": "streamable-http"`, `POST <studio origin>/api/mcp`, header `Authorization: Bearer <token>`.
3. Browsers on other origins are refused; use the endpoint from a local agent or CLI.

### The 14 MCP tools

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

Carbon tools work in any mode; saves are only checked when `design_system = carbon`. In **enforce** mode a write with Carbon errors fails and nothing is saved: call `validate_carbon` first. See [docs/carbon.md](docs/carbon.md).

### REST equivalents (same Bearer token)

- `GET /api/site` · `PUT /api/site/file` `{ "path", "content", "summary" }` · `DELETE /api/site/file?path=…`
- `POST /api/site/upload` `{ "fileName", "dataBase64" }` · `GET /api/site/export?format=zip|html`
- `GET /api/site/versions` · `GET /api/site/versions/<versionId>` · `GET /api/site/versions/<versionId>/file?path=…` · `POST /api/site/versions/<versionId>/restore` `{ "path"? }` · `POST /api/site/versions/<versionId>/pin` `{ "pinned" }`
- `GET /api/posture` · `GET /api/agent-guide` · `GET /api/carbon/templates[/<name>]` · `POST /api/carbon/validate`

Write requests must send `Content-Type: application/json` (DELETE excepted).

## 5. What agent tokens cannot do

Owner-only (agent tokens get `403`): creating or revoking agent tokens, creating or revoking **share links** (`/api/share*`), owner setup (`/api/owner/claim`), and the watsonx.ai assistant (`POST /api/vibe`), so agents never spend the owner's token allowance. To share the site, ask the owner to use the studio's **Share** button.

## 6. Working on this repository

- App tests: `cd app && npm test` (Node.js 22, no `npm install`). Local run: `WATSONX_MOCK=true npm start`.
- Keep the app dependency-free. Keep `ibm_catalog.json` inputs in step with `solutions/quickstart/variables.tf` for every flavor (CI checks parity).
- Doc style: lead with what the user gets; IBM service names come second. The product name is "Enterprise Vibes Clubhouse".
