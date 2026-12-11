# Team Console: owner and developer guide

Team Console gives every teammate's AI coding agent (IBM Bob, Claude, Cursor and others) the same view of your team's work: your projects and their outputs, Team Notes and the practices your team follows. Agents read it through a shared, read-only MCP server, Team Skills and a downloadable Agent Kit. Your team also gets one home page for its IBM Cloud work: the apps you use, your projects, what needs attention right now, shared notes, and an AI assistant. It runs in your own IBM Cloud account on free plans, and links out to `cloud.ibm.com` rather than replacing it.

## What your team gets

| Area | What it does |
| --- | --- |
| **AI agents** | Every teammate's coding agent connects to the team's read-only MCP server, follows shared Team Skills, and can download an Agent Kit. See [Connect your AI coding agents](#connect-your-ai-coding-agents). |
| **Apps** | Tiles that open IBM Cloud consoles in a new tab, each with a colour icon. Admins set each app to **Included** (on everyone's Home), **Available** (each person can pin it) or **Excluded**. Drag tiles to reorder them: a line shows exactly where a tile will land. |
| **Projects** | Your IBM Cloud Projects with their status and outputs. Copy any output from the card. Choose which outputs show on a card in the project's outputs panel. Start a new project from the Team Catalog. |
| **Status Pulse** | What needs attention: failed deploys and drift across your projects, plus IBM Cloud status notices from the last 14 days. Notices are filtered to the regions and services your team uses; turn on **Show all** to see every notice. |
| **Team Notes** | One shared, editable note on Home for releases, sandboxes and reminders. |
| **Ask Team Console** | An AI assistant (IBM Granite on watsonx.ai Lite) that knows your projects, outputs, notes and skills. Each person has a monthly allowance, shown as a meter under Ask. See [AI allowance](#ai-allowance). |
| **Team** | Invite people by email and set them as User or Admin. Roles are IBM Cloud access groups, so access stays governed in IAM. With invites off, Admins can still add people who are already in the account. |
| **Shortcuts and branding** | Quick links, the console's title and logo (preset or your own), and the sign-in page's look. |

### What a fresh deploy looks like

A new console shows only what's really in your account: no sample projects, notes or status items. Empty areas say so plainly instead of showing made-up examples; create a project from the Team Catalog or write the first Team Note to fill them. Sample team data appears only in local demo mode (`DEMO_MODE=true`), which the app refuses inside Code Engine.

### AI allowance

watsonx.ai Lite gives the account 300,000 tokens a month. Team Console shares them fairly:
- **Per person:** each teammate can use up to 30,000 tokens a month by default. Admins change this in the console's settings (config key `aiMonthlyTokensPerPerson`); `0` means no per-person cap.
- **Team-wide stop:** Ask stops for everyone when the team reaches 300,000 tokens in the month, so the Lite plan is never exceeded. It starts again the next month.
- **Meter:** a meter under Ask shows how much of your own allowance you've used this month.

Agents connected over MCP don't use the allowance: MCP tools read team context and never call watsonx.ai.

## Choose a variation

Both cost $0 on free plans.

| Variation | What it sets up |
| --- | --- |
| **Quickstart** (`quickstart`) | Everything above: a scale-to-zero Code Engine app, App ID sign-in, `Users` and `Admins` access groups (named after the team with a short unique suffix, such as `Team Console - Users (a1b2)`, so one account can hold more than one console), a Team Catalog, and reused Lite Object Storage and watsonx.ai instances. |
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

## What Team Console can do in your account

The console runs as its own identity (an IBM Cloud trusted profile), not as you. That identity can only:
- **manage its two team access groups** (`Users` and `Admins`), adding and removing members;
- **invite people into the account**, only when invites are on (the default);
- **manage its own App ID instance**, for sign-in options and the sign-in page's look;
- **see and create projects in its resource group**;
- **read and write its own config bucket** (settings, notes and skills);
- **use watsonx.ai** for Ask;
- **manage the Team Catalog** it created.

It can't change other access groups, other buckets, other projects or anything else in the account.

### Switch invites off

If you don't want the console inviting people into your IBM Cloud account, open the project configuration in IBM Cloud Projects, set `enable_invites = false` in the hidden inputs, then **Validate** and **Deploy**. After that:
- the console's `user-management` access drops from Editor to Viewer, so it can look up people already in the account but can't invite anyone;
- Admins can still add people who are already in the account as Users or Admins;
- to bring in someone new, invite them through `cloud.ibm.com` (**Manage → Access (IAM) → Users**) first, then add them in the console.

Set it back to `true` and deploy again to turn invites on.

## Security

- **Sign-in sessions last 12 hours.** After that, people sign in again.
- **Fail-closed sign-in:** every `/api/*` route needs a session whose email is in the team's `Users` or `Admins` access group. Anyone else gets `403`, and requests that aren't signed in get `401`.
- **No stored cloud keys:** the app swaps its Code Engine compute-resource token for short-lived IAM tokens through a trusted profile. The profile's access:
  - `iam-groups` Editor on the two team groups only;
  - `project` Viewer and Editor on the resource group;
  - `globalcatalog-collection` Editor, for the Team Catalog;
  - `cloud-object-storage` Writer on the config bucket only;
  - watsonx.ai (`pm-20`) Viewer and Writer;
  - App ID Manager;
  - `user-management` Editor, to invite people into the account (Viewer when `enable_invites = false`).
- **Read-only agent tokens**, as described above.
- **`https://` only** for every custom app and shortcut URL. The default apps and shortcuts are in `team-console-app/config/default-links.json`; set `DEFAULT_LINKS_URL` to load them from elsewhere at boot.
- **Demo mode is local only:** the app refuses to start with `DEMO_MODE=true` inside Code Engine.

## What it costs

$0 on free plans for a typical team. The one allowance to watch is App ID sign-in:
- App ID (`graduated-tier`) gives the first **1,000 authentication events** and the first **1,000 authorized users** free each month. Every sign-in is an event.
- A console session lasts 12 hours, so most people sign in about once a working day. A team of 20 doing that uses roughly 440 events a month (20 × 22 working days), well inside the free 1,000.
- A team of about 46 or more signing in every working day passes 1,000; App ID then bills per event. Company SSO (SAML) sign-ins count the same way and cost nothing extra.
- watsonx.ai Lite, Object Storage Lite and the Code Engine free tier stop or scale to zero rather than bill; see [AI allowance](#ai-allowance).

Check current prices on IBM's App ID catalog page: <https://cloud.ibm.com/catalog/services/app-id>.

## Run it locally

```bash
cd team-console-app
DEMO_MODE=true npm start     # http://localhost:8080 with sample team data
npm test
```

## Change settings

Change settings through the project configuration in IBM Cloud Projects (open the hidden inputs, then **Validate** and **Deploy**), not by editing resources in the console. Projects reports manual edits as drift and the next deploy reverts them.
