---
name: enterprise-vibes-clubhouse
description: Build, publish, validate (Carbon), preview and roll back static sites in a live Enterprise Vibes Clubhouse studio on IBM Cloud over Streamable HTTP MCP or REST.
---

# Enterprise Vibes Clubhouse: IBM Bob skill (v2.0.0)

Use this skill to edit a live Enterprise Vibes Clubhouse site from IBM Bob, or to prepare a static bundle for one.

## 1. Connect

1. The owner signs in to the studio (`/studio`), opens **Agent Connect** and creates an agent token (`ev_agent_…`; 7, 30 or 90 days; revocable).
2. Download `.bob/mcp.json` from Agent Connect, or copy `.bob/mcp.json.example` to `.bob/mcp.json` and fill in the studio host and token. Transport: `"type": "streamable-http"`, endpoint `POST https://<studio host>/api/mcp`.
3. Never commit `.bob/mcp.json` with a real token. Add it to `.gitignore` (this repo does not ignore it for you).

## 2. Tools (14)

| Tool | Purpose |
| --- | --- |
| `list_files`, `read_file` | Inspect the live site (`read_file` defaults to `index.html`) |
| `write_file` | Create or update a text file; every write is a new version |
| `delete_file` | Remove a file (not `index.html`) |
| `upload_bundle` | Base64 `.html` or `.zip` (replaces the whole site) or one asset |
| `list_versions`, `restore_version` | The last 15 versions plus pinned ones; restore by `versionId`, or one file with `path` |
| `get_posture` | Share mode, Carbon mode, CBR mode, storage, watsonx.ai usage |
| `list_carbon_components`, `get_carbon_component` | Carbon components and their rules |
| `validate_carbon` | Check HTML with the rules used on save |
| `list_carbon_templates`, `get_carbon_template` | Valid Carbon starter pages |
| `get_agent_guide` | This deployment's AGENTS.md and MCP config |

## 3. Workflow

1. `get_posture` first: note `shareMode`, `designSystem` and `designEnforcement`.
2. `list_files` / `read_file`, then make small, focused writes with a clear `summary`.
3. Before a large rewrite or upload, ask the user to **Export ZIP** in the studio: only 15 versions are kept.
4. If `designSystem` is `carbon`: start from `get_carbon_template`, run `validate_carbon` until `errors` is 0, then `write_file`. In `enforce` mode a write with errors fails and saves nothing.

## 4. Site rules

- Static files only: `.html .htm .css .js .mjs .json .svg .png .jpg .jpeg .gif .webp .ico .txt .md .woff .woff2 .xml`. No server code or `.env`.
- Limits: 20 MB per upload request; per ZIP at most 100 files and 15 MB unpacked. No `..`, absolute paths, backslashes, dotfiles or symlinks.
- **Use relative paths** for the site's own files (`styles.css`, not `/styles.css`): shared pages are served under `/s/<token>/`. Carbon assets are the exception and must be root-absolute: `/_carbon/<version>/carbon.css` and `/_carbon/<version>/carbon.js` (`type="module"`).
- `cds-button type="submit"` doesn't submit its form by itself; add a click handler that calls `form.requestSubmit()`.

## 5. Sharing and limits of an agent token

- Agent tokens **cannot** create or revoke share links, manage tokens, claim ownership, or use the studio's watsonx.ai assistant (`403`). To share, ask the owner to click **Share** in the studio and choose a **Site link** or a **Revibe link** (read-only source + remix ZIP), with an expiry of 1–90 days.
- Never place tokens, share links you were given, or IBM Cloud credentials in site files or commits.
- Infrastructure settings (share mode, Carbon mode, region, CBR) are hidden inputs in IBM Cloud Projects; the owner changes them there, then validates and deploys. Don't suggest console edits.
