---
name: enterprise-vibes-clubhouse
description: Build, publish, preview, and roll back static web sites on IBM Cloud Enterprise Vibes Clubhouse via Streamable HTTP MCP or REST.
---

# Enterprise Vibes Clubhouse — IBM Bob Skill

Use this skill when working with a local static web bundle or connecting IBM Bob directly to a live **Enterprise Vibes Clubhouse** workspace on IBM Cloud.

## 1. Connecting IBM Bob via `.bob/mcp.json`
1. Sign into the live Clubhouse **Studio** (`/studio`) as the deploying owner and click **Agent Connect**.
2. Generate a short-lived Bearer token (`ev_agent_...`).
3. Download `.bob/mcp.json` from **Agent Connect** (or copy `.bob/mcp.json.example` to `.bob/mcp.json` and fill in your live `/api/mcp` URL + Bearer token) using `"type": "streamable-http"`.

## 2. Live MCP Tools (`/api/mcp`)
- `list_files` — inspect current live workspace files and sizes.
- `read_file` — read an editable text file (`index.html` by default).
- `write_file` — create or update a static file and save a snapshot immediately.
- `delete_file` — delete a non-entry file (`index.html` cannot be removed).
- `upload_bundle` — upload base64 `.html`, `.zip`, or individual static assets.
- `list_versions` — view up to 15 rollback snapshots.
- `restore_version` — restore a prior snapshot by `versionId`.
- `get_posture` — inspect IBM Cloud Projects environment, COS bucket, Trusted Profile, CBR mode, and watsonx.ai token meter.
- `get_agent_guide` — fetch the live deployment's personalized `AGENTS.md` and `.bob/mcp.json` config.

## 3. Static Bundle & Security Rules
- Always keep `index.html` at the site root; allowed extensions: `.html`, `.htm`, `.css`, `.js`, `.mjs`, `.json`, `.svg`, `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.ico`, `.txt`, `.md`, `.woff`, `.woff2`, `.xml`.
- Strictly client-side/static files only (max **20 MB** upload JSON, max **200 files** per ZIP). No Node/Python backends or `.env` files inside the hosted site.
- Never embed `ev_agent_...` Bearer tokens or IBM Cloud credentials inside HTML/JS/CSS or git commits.
- Apply infrastructure/config changes through **IBM Cloud Projects** (`project_console_url`), not manual console edits.
