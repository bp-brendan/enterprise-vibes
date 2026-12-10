# Enterprise Vibes Clubhouse — AI Agent Guidance (`AGENTS.md`)

> Compatible with **IBM Bob (Project Bob)**, Antigravity, Cursor, Claude Code, Codex CLI, Gemini CLI, and watsonx Code Assistant.

Enterprise Vibes Clubhouse is a **\$0/month**, single-user vibe-coding studio and static web host deployed on IBM Cloud and managed through **IBM Cloud Projects**.

---

## 1. Architecture & Free-Tier Stack

- **Management Plane:** IBM Cloud Projects (inputs, Schematics validation, \$0 cost estimate, drift detection).
- **Compute:** IBM Cloud Code Engine (`scale_min_instances = 0`, non-root UID 1000, zero-dep Node.js 22 container).
- **Storage:** IBM Cloud Object Storage (COS) Lite bucket storing live site objects (`live/*`), 15 rolling snapshots (`versions/*`), and workspace metadata (`_meta/*`).
- **Auth:** IBM Cloud App ID (`graduated-tier`, 1,000 free auth events & users/month; public signup disabled; locked to the single deployer email) + one-time bootstrap launch URL.
- **IAM & Network Security:** Code Engine Compute Resource Token exchanged for an **IAM Trusted Profile** (`cr_type = "CE"`, `component_type = "application"`) — zero static cloud API keys — plus Context-Based Restrictions (CBR) scoping COS access.
- **In-Browser AI:** IBM watsonx.ai Lite (`pm-20`, 300,000 free tokens/month via Granite models).

---

## 2. Management Plane Rule (Day-2 Changes)

- **Always manage infrastructure and deployment configuration through IBM Cloud Projects** (`project_console_url` output): change configuration inputs (e.g., `initial_html`, `cbr_enforcement_mode`, `public_hosted_site`, `watsonx_ai_model_id`), validate, and deploy.
- **Do not** hand-edit Code Engine environment variables, IAM policies, COS buckets, or App ID settings in the IBM Cloud console; out-of-band changes trigger drift detection and can break IAM Trusted Profile or CBR bindings.

---

## 3. Static Site & Bundle Rules

- **Entry point:** `index.html` is required as the root entry file (`/` under `/site/`). Clean URLs without an extension automatically resolve `<path>.html` if present.
- **No server-side runtime:** Hosted files under `/site/*` are strictly static web assets. Do not generate Node/Python backends, `.env` files, or server-side templates inside the site workspace.
- **Allowed file extensions:** `.html`, `.htm`, `.css`, `.js`, `.mjs`, `.json`, `.svg`, `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.ico`, `.txt`, `.md`, `.woff`, `.woff2`, `.xml`.
- **Upload & ZIP safety limits:**
  - Maximum upload payload: **20 MB** base64 JSON request.
  - Maximum extracted ZIP files: **200 files** (zip-slip `..` paths, backslashes, and symlinks are rejected).
  - If every entry in a ZIP shares a single top-level directory (e.g., `dist/index.html`, `dist/app.css`), that wrapper folder is stripped automatically so `index.html` lands at the site root.
- **History:** Up to **15** snapshots are retained automatically for instant one-click rollback.
- **CSP isolation:** `/site/*` renders with isolated CSP headers so hosted pages never share studio session privileges with `/studio` or `/api/*`.

---

## 4. Live Discovery & Direct Publishing (MCP + REST API)

Once Enterprise Vibes is deployed, use the outputs from IBM Cloud Projects:

| Output | Purpose |
| --- | --- |
| `agent_guide_url` (`GET /llms.txt`) | Public machine-readable summary of live URLs, capabilities, and static rules (no secrets). |
| `mcp_endpoint_url` (`POST /api/mcp`) | Streamable HTTP MCP (JSON-RPC 2.0) server exposing direct workspace tools. |
| `studio_url` | Carbon Studio web UI (`Agent Connect` button inside header). |
| `hosted_site_url` | Live hosted site (`/site/`). |

### Enabling Direct Agent Publishing (Opt-In)
1. Open the Enterprise Vibes Studio (`studio_url`) and click **Agent Connect** in the top bar.
2. Download or copy your deployment-specific `AGENTS.md` (served by `GET /api/agent-guide`).
3. *(Optional, off by default)* Under **Revocable Agent Tokens**, generate a short-lived Bearer token (`ev_agent_...`).
4. Paste the one-click MCP JSON snippet from **Agent Connect** into `.bob/mcp.json` (IBM Bob) or your IDE/CLI MCP settings (also included as `.bob/skills/enterprise-vibes-clubhouse/SKILL.md`):
   - Transport: `"type": "streamable-http"`
   - Endpoint: `POST <STUDIO_ORIGIN>/api/mcp`
   - Header: `Authorization: Bearer <YOUR_AGENT_TOKEN>`

### Available MCP Tools
- `list_files` — inspect current files in the live workspace.
- `read_file` — read the text contents of a workspace file (defaults to `index.html`).
- `write_file` — create or update a file and automatically save a snapshot.
- `delete_file` — remove a non-entry file (`index.html` cannot be deleted).
- `upload_bundle` — upload base64 `.html`, `.zip`, or individual static assets.
- `list_versions` — list up to 15 rollback snapshots.
- `restore_version` — restore a previous snapshot by `versionId`.
- `get_posture` — inspect IAM, CBR, storage, management plane, and watsonx token usage.
- `get_agent_guide` — fetch the personalized `AGENTS.md` guide and MCP config JSON.

### Direct REST Endpoints (Alternative to MCP)
All routes below accept `Authorization: Bearer <YOUR_AGENT_TOKEN>`:
- `GET /api/site` — list manifest + editable file contents
- `PUT /api/site/file` — JSON `{ "path": "index.html", "content": "...", "summary": "..." }`
- `DELETE /api/site/file?path=...`
- `POST /api/site/upload` — JSON `{ "fileName": "site.zip", "dataBase64": "..." }`
- `GET /api/site/versions` & `POST /api/site/versions/:versionId/restore`
- `GET /api/posture` & `GET /api/agent-guide`

---

## 5. Security Guardrails for Agents

- **Agent tokens are disabled by default** (`0` active tokens at deploy time), SHA-256 hashed at rest in COS (`_meta/agent-tokens.json`), capped at **5 active tokens**, and revocable in one click.
- **Least privilege:** Bearer agent tokens **cannot** mint/revoke tokens (`/api/agent/tokens*` returns `403`) and **cannot** spend the owner's free 300k/month watsonx.ai token budget (`POST /api/vibe` returns `403`).
- **Never commit or echo** `ev_agent_...` tokens, `BOOTSTRAP_TOKEN`, `SESSION_SECRET`, `APPID_CLIENT_SECRET`, or IBM Cloud API keys into hosted site files (`index.html`, JS bundles, CSS, or git commits).
