# Team Console: owner and developer guide

Team Console gives your team one home page for its IBM Cloud work: the apps you use, your projects and their outputs, what needs attention right now, shared notes, and an AI assistant. It also gives every teammate's AI coding agent (IBM Bob, Claude, Cursor and others) the same team context through a shared MCP server and Team Skills. It runs in your own IBM Cloud account on free plans, and links out to `cloud.ibm.com` rather than replacing it.

## What your team gets

| Area | What it does |
| --- | --- |
| **Apps** | Tiles that open IBM Cloud consoles in a new tab, each with a colour icon. Admins set each app to **Included** (on everyone's Home), **Available** (each person can pin it) or **Excluded**. Drag tiles to reorder them: a line shows exactly where a tile will land. |
| **Projects** | Your IBM Cloud Projects with their status and outputs. Copy any output from the card. Choose which outputs show on a card in the project's outputs panel. Start a new project from the Team Catalog. |
| **Status Pulse** | What needs attention: failed deploys and drift across your projects, plus IBM Cloud status notices from the last 14 days. |
| **Team Notes** | One shared, editable note on Home for releases, sandboxes and reminders. |
| **Ask Team Console** | An AI assistant (IBM Granite on watsonx.ai Lite) that knows your projects, outputs, notes and skills. |
| **Team** | Invite people by email and set them as User or Admin. Roles are IBM Cloud access groups, so access stays governed in IAM. |
| **Shortcuts and branding** | Quick links, the console's title and logo (preset or your own), and the sign-in page's look. |

## Choose a variation

Both cost $0 on free plans.

| Variation | What it sets up |
| --- | --- |
| **Quickstart** (`quickstart`) | Everything above: a scale-to-zero Code Engine app, App ID sign-in, `Users` and `Admins` access groups, a Team Catalog, and reused Lite Object Storage and watsonx.ai instances. |
| **Company SSO and Network Guardrails** (`sso-cbr`) | Everything in Quickstart, plus company sign-in (SAML 2.0) and context-based restrictions turned on (`cbr_enforcement_mode = "enabled"`), so only your Code Engine project, Schematics and optional admin IPs can reach the console's storage. |

## Connect your AI coding agents

Admins open **Connect AI** in the header.

1. **Create a token.** MCP tokens (`tc_mcp_…`) are read-only. Each one lasts 7, 30 or 90 days and can be revoked, with up to 10 active at a time. Only a SHA-256 hash is stored.
2. **Download the Agent Kit,** or copy the MCP config. The kit (`team-console-agent-kit.zip`) contains:
   - `AGENTS.md`: a personalised guide with your Team Notes and guardrails;
   - `DESIGN.md`: the console's design tokens;
   - `WORKSPACE.md`: a live snapshot of projects, outputs and status;
   - `mcp.json`;
   - every enabled Team Skill under `skills/`.
3. **Point your agent at** `POST <console URL>/mcp` with `Authorization: Bearer <token>` (`"type": "streamable-http"`).

A token can only call `/mcp`, `/api/docs/*`, `/api/agent-kit.zip` and `/api/skills/bundle.zip`. Every other route returns `403`, and browsers on other origins are refused. Agents can read the team's context but can't change anything.

### MCP tools

| Tool | Use it to |
| --- | --- |
| `list_projects_and_exports` | List the team's projects with region, status, config count and key outputs |
| `get_project_outputs` | Read every output of one project, by ID or name |
| `list_team_catalog` | List the Team Catalog offerings and curated IBM deployable architectures |
| `list_team_apps_and_shortcuts` | List the team's apps and shortcuts |
| `list_team_skills` / `get_team_skill` | List Team Skills, or read one skill's instructions |
| `get_team_notes` | Read the shared Team Notes |
| `get_urgent_status` | Read the Status Pulse: urgent, needs attention, and healthy |

**MCP resources:**
- `team://docs/AGENTS.md`, `team://docs/DESIGN.md` and `team://docs/WORKSPACE.md`;
- `team://config`, `team://projects` and `team://notes`;
- `team://skills/<name>`, one skill's instructions.

**Also available:**
- a public discovery file at `GET <console URL>/.well-known/llms.txt`;
- the skills on their own at `GET /api/skills/bundle.zip`.

### Team Skills

Shared `SKILL.md` instructions that every agent on the team follows. The console starts with four skills:
- `team-da-architect`
- `project-export-lookup`
- `pr-and-release-check`
- `onboard-teammate`

## Security

- **Fail-closed sign-in:** every `/api/*` route needs a session whose email is in the team's `Users` or `Admins` access group. Anyone else gets `403`, and requests that aren't signed in get `401`.
- **No stored cloud keys:** the app swaps its Code Engine compute-resource token for short-lived IAM tokens through a trusted profile. The profile's access:
  - `iam-groups` Editor on the two team groups only;
  - `project` Viewer and Editor on the resource group;
  - `globalcatalog-collection` Editor, for the Team Catalog;
  - `cloud-object-storage` Writer on the config bucket only;
  - watsonx.ai (`pm-20`) Viewer and Writer;
  - App ID Manager;
  - `user-management` Editor, to invite people into the account.
- **Read-only agent tokens**, as described above.
- **`https://` only** for every custom app and shortcut URL. The default apps and shortcuts are in `team-console-app/config/default-links.json`; set `DEFAULT_LINKS_URL` to load them from elsewhere at boot.
- **Demo mode is local only:** the app refuses to start with `DEMO_MODE=true` inside Code Engine.

## Run it locally

```bash
cd team-console-app
DEMO_MODE=true npm start     # http://localhost:8080 with sample team data
npm test
```

## Change settings

Change settings through the project configuration in IBM Cloud Projects (open the hidden inputs, then **Validate** and **Deploy**), not by editing resources in the console. Projects reports manual edits as drift and the next deploy reverts them.
