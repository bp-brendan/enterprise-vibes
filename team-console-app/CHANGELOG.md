# Teamspace changelog

Teamspace (formerly Team Console) has its own release line, separate from Enterprise Vibes Clubhouse: tags are `tc-vX.Y.Z`, and each one publishes `ghcr.io/bp-brendan/enterprise-vibes/team-console:vX.Y.Z`. Releases before v2.2.4 used plain `v2.2.x` tags in the shared repository.

## Unreleased

- **Plain words when IBM Cloud is down.** When IAM, Projects, the catalog, Object Storage or App ID fails with a 5xx, a timeout or no connection, Teamspace says so ("IBM Cloud sign-in (IAM) isn't responding right now, so Teamspace can't reach your projects. This is on IBM Cloud's side; try again in a few minutes.") with an IBM Cloud status link, instead of a generic error. Everyone sees the message; Admins also get the upstream status and transaction ID. Reads (and the IAM token exchange) get a timeout and one retry first. Wraps the da-kit IAM client from `src/outage.js`; da-kit files are unchanged.
- **IBM Cloud incident notice.** An active incident in the IBM Cloud status feed that touches IAM, Object Storage, App ID, Projects, Code Engine or the catalog (global or in this region) shows one shared notice at the top ("IBM Cloud is having trouble with IAM — some actions may fail"), separate from team broadcasts: it can shrink but not be dismissed. It also leads Status pulse.
- **Regenerate prompt.** Each key in Work with AI → Connect your agent → MCP keys has **Regenerate prompt**: keys are hashed, so it issues a replacement with the same name, access and expiry choice (member, Admin and write-key rules apply), revokes the old key and shows the new prompt once with a Copy button. Two-click confirm: "This replaces the key. Any agent using the old key stops working until you paste the new prompt into it." Both events are in Activity.

## v2.6.1

**In short:** catalog updates now really upgrade the console, and they keep your sign-in page look.

- **The image follows the version.** `app_image_reference` now defaults to empty, and the console runs `team-console:v<release>` from the version baked into the release (`modules/team-console-core/release.tf`). Before, a catalog Update kept the workspace's stored image (for example `team-console:v2.5.1`), so the console kept running the old release. A stored older official tag is now treated as a stale default and replaced; any other value (another registry, a digest, a newer tag) is still used as a deliberate override. To run an older official image on purpose, pin it by digest.
- **Updates keep the sign-in page look.** Terraform sets the App ID sign-in page header colour, tab title and footnote only when it creates them (`lifecycle.ignore_changes`); after that Customize → sign-in page owns them. Existing deployments see no change in the plan for these.
- **`/healthz` reports `version`**, so you can check which release a console runs.
- **CI:** `ci/validate_catalog.py` fails on a pinned image default in `ibm_catalog.json` or Terraform, and when `release.tf`, this changelog and `package.json` disagree.

## v2.6.0

**In short:** a new **Demo** flavor for sellers and TechZone ($0, 24-hour self-destruct by default) with two starter templates; **watsonx Orchestrate** can connect to Teamspace's MCP server with a guided setup and connection test; agents can make **governed changes** (off by default, per-action Allowed / Needs approval / Off, full audit and Undo); Admins get a **Community** tab in Start a project; sso-cbr and Demo deploy into their **own resource group**; security fixes for log out, sign-in without a users group and project creation; and a consistent, accessible UI (shared components, empty states, two-click confirms, drag handles).

### Highlights

- **Drag dots** on tiles appear at the top right on hover; badges in that corner slide left to make room.

- **Community templates.** Start a project has a **Community** tab for Admins (Team catalog | IBM Cloud catalog | Community | Import existing) listing the deployable architectures in IBM Cloud's community registry (public Catalog Management catalog `7a4d68b4-…`, cached 15 minutes, last good list kept during an outage). Same tiles, filters and empty state as the IBM Cloud catalog; **Add to team catalog** takes the same governed path. Items added from it keep a **Community** tag (`"source": "community"` in `catalog.json`). Members still see only Team catalog | Import existing, and `GET /api/catalog/community-das` returns 403 for them. Projects still start only from team catalog items.
- **MCP:** `list_team_catalog` items carry `source` (`ibm`, `community` or `custom`).

- **Demo flavor for sellers and TechZone (`demo`, $0).** Demo mode on, the two starter templates in the team catalog (One click deploy, self-destruct allowed), teardown on with a 24-hour default timer, 72 hours at most and Never off, a visible `orchestrate_instance_crn`, and `console_keep_warm` off with its cost explained. Same five feature titles as the other flavors for the catalog's Compare view. Script: `docs/demo-script.md`.
- **Starter templates** in `starter-templates/`: **$0 Serverless AI starter** (Code Engine, Object Storage, watsonx.ai Lite, scoped trusted profile) and **Regulated squad microservice** (private endpoint, CBR-guarded bucket, least-privilege profile, `teamspace:layer:*` tags). Each is catalog-importable with its own `ibm_catalog.json`, reuses Lite instances, and sets `force_delete = true` on its bucket. `starter-vX.Y.Z` tags publish them as release tarballs; `ci/validate_catalog.py` checks their input parity.
- **`ephemeral: true` on catalog.json offerings** allows the self-destruct timer for that offering, like the `teamspace:ephemeral_ready` tag.
- **Per-team resource groups.** New hidden input `resource_group_mode`: `dedicated` (sso-cbr and demo default; Terraform default) creates `<prefix>-teamspace-<id>`, `default` (Quickstart) uses the account's default group. A configuration that already has its own group keeps it under its old name in either mode, so upgrades never move a Teamspace. On a Lite account `dedicated` falls back to the default group with a plan warning and the new `resource_group_note` output.
- **Dirty-account hardening.** A 30-second IAM propagation wait before the first warm-up, and a plain-English check that the deployment has at least one Admin.
- **UI components.** Repeated controls now come from one module, `public/components.js` (listed in DESIGN.md → Components): collapsible section, disclosure, toggle button, tabs, confirm button, scroll fade, filter chips, empty/error/loading states, lock badge, switch field, action row, notice, key row, tile, card and section headers, drag handle/sortable, toast and the drawer shell. Tests fail if a copy is hand-rolled in `app.js`.
- **Customize sections are built one way.** The Broadcast and Webhook tabs used a second, retrofitted kind of collapsible section; every tab now uses the same one, all collapsed when a tab opens.
- **Tabs everywhere are accessible.** Start a project, Customize and Manage apps tabs now have `role=tab`, `aria-selected` and arrow keys, like the Work with AI switcher.
- **Empty states.** Every widget that can be empty (projects, team notes, status pulse, activity, agent requests, broadcast history, team catalog, catalog filters, skills, MCP keys, apps, shortcuts, team search, connected agents, self-destruct timers) says in one sentence how content appears, worded for Admins or members. The team catalog no longer tells members to add templates.
- **Two-click confirm** for Revoke key, Remove member, Remove custom app and Sign everyone out (they were one click or a browser dialog); an armed button now disarms after 4 seconds, on Esc or when focus moves.
- **Scroll fades** at the top and bottom of status pulse, team notes, chat and drawers, and at the sides of tab and chip rows, only toward hidden content (no left fade at the start).
- **Header buttons** on Home (Edit, Show all IBM Cloud notices, Manage apps, Start a project, Edit shortcuts) share one size and style, with a 44 px touch area.
- **Drag handles.** Everything you can reorder shows the six-dot handle on hover and focus (always on touch), labelled "Reorder <name>".
- **App starter sets** can be combined and added in one go with Undo, and Admins find them in Manage apps too.
- **Members start projects from the team catalog or import one;** the IBM Cloud catalog tab is Admin-only and `GET /api/catalog/public-das` returns 403 for members.
- **Copy:** feature names are lowercase in running text (team notes, team catalog, status pulse, team skills…), with a lint test.

- **Work with AI: one content switcher.** Team skills, Starter skills and Connect your agent are three peer options of one switcher at the top of the panel (arrow keys, Home and End move between them; 44 px targets); **+ Add skill** sits at its right only in the skills views. MCP keys now live inside Connect your agent (its option shows the key count). Links to the skills or MCP tokens views still land in the right place.
- **Governed agent actions (off by default).** Admins turn on agent writes in Customize → AI → Agent actions and set each action to Allowed, Needs approval or Off (`agents.*` in console.json, lockable with `fleet_policy`), with an **All agents read-only** kill switch. New write keys (1 or 7 days, owned by a person, at most 2 each, rate-limited, **Write** tag in MCP tokens) unlock MCP tools that call the same server functions as the UI, as the owner with their current role: `extend_self_destruct`, `start_project_from_team_catalog`, `add_team_note`, `propose_skill` (always a pull request or an Admin's approval), `pin_project_output`, `reorder_apps`, `post_broadcast`/`clear_broadcast` (Admin-owned keys) and `get_agent_request`. *Needs approval* queues a request (Status Pulse item, **Agent requests** panel, approve/deny, 7-day expiry, owner sees the outcome). Activity shows an **Agent** badge with label, client and trace ids; notes, pins, broadcasts, app order and timer extensions have one-click **Undo**. A test requires every mutating `/api` route to map to an agent tool or the explicit people-only list. Read-only keys are unchanged and no MCP key can call `/api/*`.
- **Notes card:** no second "Team Notes" heading inside the card; a note's title shows only when it says something the card heading doesn't.

- **watsonx Orchestrate.** Work with AI → Connect your agent → **watsonx Orchestrate** creates a 30-day key, shows the MCP URL and the exact Orchestrate steps, and **Test connection** calls Teamspace's own `/mcp` as Orchestrate does (`initialize`, `tools/list`) and shows latency and tool count.
- **MCP compatibility.** `initialize` negotiates MCP `2025-11-25`, `2025-06-18`, `2025-03-26` or `2024-11-05` (was fixed at `2024-11-05`), returns `Mcp-Session-Id`, checks `MCP-Protocol-Version` (`400` when unsupported), answers SSE-only clients with one `text/event-stream` message, and accepts the key as `X-API-Key`. Still stateless, POST only, bearer keys only.
- **Agent calls in Activity.** Each MCP `tools/call` is audited (tool, key owner and name, client, `traceparent`, Orchestrate `agent_id`/`tenant_id`) in its own log (500 calls, 30 days), shown to Admins under **Activity → Agent calls** with a filter by agent.
- **New optional inputs (both flavors, hidden):** `orchestrate_instance_crn` (the Orchestrate app tile and **Open Orchestrate** go to your instance; setup stays guided, Teamspace registers nothing) and `console_keep_warm` (one always-on instance; leaves the free tier, roughly US$20–25 a month; default false). Every deploy now wakes Teamspace once via `/healthz`.

### Security

- **Log out ends only your session.** `POST /auth/logout` used to need no sign-in and ended every session in the Teamspace. It now needs a valid session and a same-origin request (`Origin`, `Sec-Fetch-Site`), and puts only that session on a short denylist. Admins get a separate, audited **Sign everyone out** (`POST /api/sessions/sign-out-all`).
- **Sign-in fails closed without a users access group.** With `USERS_ACCESS_GROUP_ID` empty outside demo mode, sign-in is refused with a clear message (Admins in `admin_emails` and the launch link's Admin still get in) instead of making everyone a Member.
- **Projects start only from the Team Catalog**, for Admins too: `POST /api/projects` checks the offering, catalog and flavor against the Team Catalog and sends only the catalog's own identifiers to IBM Cloud. The IBM Cloud Catalog tab launches only templates already in the Team Catalog. On a timer-eligible template the policy always applies: no choice gets the team default and Never needs `allowNever`. Every creation is audited (who, template, flavor, timer).
- **Activity rollback follows governance.** When `rollback` is governed, **Roll back** opens a pull request with the restored settings and notes instead of applying it.
- **Notes and pins follow the same rule.** When either is governed, only Admins can change it (the change opens a pull request). New **Team Notes editing** setting (`notesMode`: *Everyone can edit*, the default, or *Admins edit, members read*), enforced on the server, lockable with `fleet_policy`; members see Team Notes read only with a short reason.
- **Fuller audit trail.** Activity now records team member invites, removals and role changes, team profile photos, sign-in page edits and every project creation. `PUT /api/login-ui` goes through the normal edit path (snapshot, Activity, repo sync or pull request). Admin and member entries are capped separately (200 each), so member activity never pushes Admin actions out.
- **Last-Admin guard.** Demoting or removing the last Admin (counting `admin_emails` Admins) is refused with `409`, and demoting an `admin_emails` Admin returns `409` "Set by the deployment's admin_emails input" (the Team panel disables Demote for them).

### Skills, Demo mode and Start a project

- **Step-by-step skills.** Skills that describe a sequence run as flows in Ask: optional `steps:` in SKILL.md frontmatter (title, prompt, optional `instructions`, `link` + `link_label`, `open`, `fallback: event_list`). Each step renders its own short answer with **Step N of M**, **Back**, **Next**, **Copy** and the step's links; fetched steps are kept per chat. `POST /api/chat` takes `step` and returns `step`. Without AI each step shows its instructions at $0. MCP serves the steps as a `## Steps` section and `list_team_skills` lists step titles. Connect a coding agent, Catch me up, Deploy our first project and Onboard a teammate are now flows.
- **Demo mode.** Customize → Content & layout's sample-data switch is now a labelled **Demo mode** switch (also in the view menu): sample projects, Team Notes (while the team has none), an Info broadcast (while none is posted), Status Pulse alerts and Activity, all marked, built on read and never stored or synced. Off removes them all. `show_sample_data` still sets the starting value; `fleet_policy` can lock `sampleData`.
- **Skill order.** Admins reorder Team skills (drag, or Move up and Move down); the order (`skillOrder` in console.json, an everyday edit) is the team default for Ask buttons, the `/` menu and MCP. Lockable with `fleet_policy` `skillOrder`.
- **Skills panel.** Team skills, Starter skills and **+ Add skill** share one row (Add skill wraps under the tabs on phones). The editor has **Save skill** and **Cancel** at the left and **Delete skill** at the far right with a second-click confirm, on its own line on phones.
- **Fixed: Customize sections collapse again.** Every Customize tab (Style, Content & layout, Broadcast, AI, Repo, Webhook) opens with all its sections collapsed, so you see the list first; a save keeps the ones you opened, and a deep link opens just the section it names.
- **Expandable bars.** Every collapsible bar (the skills guide, Customize sections, Advanced, Audit log, a skill run in chat) is one 44 px button with `aria-expanded`, so the whole bar toggles.
- **No flash of the default look.** `index.html` is served with the team's design tokens inline, its title in the header and an uploaded logo as mark and favicon; built-in logo glyphs hold their place until the page draws them. Token values are re-checked before they're inlined; `index.html` stays `no-cache`.
- **Start a project: change as little as possible.** Template settings show as a read-only summary; only required inputs without a default are editable up front. **Edit settings** opens type-aware controls (switch, number, select, JSON with a syntax check, masked secrets) with help text; read-only inputs are locked (**Set by your catalog**); hidden inputs are under **Advanced** for Admins. **Create project** is now **Start project**.
- **Catalog input fidelity.** One normalized input model (`normalizeCatalogInput`) for the form, the stored Team Catalog and One click deploy: type, description, options, read-only, sensitive. Secure inputs never keep or echo a value. Defaults keep their type and full value up to 8 KB (flagged beyond), and the 32-input cap is gone (200). Project creation sends only inputs changed from the catalog defaults, typed and checked, and refuses read-only changes.
- **Admin apps start Available.** In new teams, Security & Compliance and IBM Cloudability join Billing, IAM, support and account pages as Available rather than Included (default-links 1.5.0). Existing teams keep their choices.

- **Start a project.** Template tiles have the same shape and padding: title, a two-line description, then one tag row in a fixed order (One click deploy, flavor such as Quickstart, cost, IBM-verified, Self-destruct timer) in Carbon tag style. **One click deploy** is the first filter and the default when the panel opens (All when no template qualifies). Picking a template hides the tabs and filters; **Back** brings them back. The word "offerings" is gone from this flow.
- **"One click" is now "One click deploy"** everywhere people see it (tags, filters, empty states, tooltips, docs and the catalog listing). The `oneClick` and `oneClickFlavors` fields are unchanged.
- **Restore default.** Each input of a Team Catalog template (text, number, list, toggle, JSON or multi-line), the target region and the timer show **Default** while the value differs from its default (compared trimmed, numbers and JSON normalized); it puts the default back. Read-only and locked inputs get none.
- **Self-destruct policy up front.** Before anyone picks a timer, the start panel shows the team default, the longest timer, whether Never is allowed and "N of M sandboxes in use", each marked *Set by your Admin* or *Locked by Platform Team*. Never shows disabled when not allowed, a custom value over the maximum is capped with a note, and **Create project** is disabled at the sandbox limit. Status Pulse's Extend says what it adds under the cap ("Extend +6h") or **At team maximum**. `GET /api/catalog` adds `selfDestruct.locked` and, for the signed-in person, `selfDestruct.usage` (a count only). The server still enforces every limit, and a refusal shows its own message.
- **Header.** Activity and Customize sit right after the view switcher, so switching to Regular view removes them without leaving empty slots, and Team, Work with AI and the avatar never move.
- **Panels open at the top.** Every panel, and every tab switch inside one, starts scrolled to the top.
- **Fixed: empty colored box at the top of the project panel.** The project's status list collapsed to a few pixels (a flex child with its own scroller); it now shows in full, and no panel section can shrink like that.
- **Apps on phones and tablets.** Phones show two tiles a row; from 601 px there are at least three a row, more as the width allows, and tiles are wider than tall up to 1100 px instead of large blocks. Past three rows, Apps scroll sideways in pages that read left to right and snap into place, with the next page peeking in at the edge.
- **No clipped tiles.** The Apps scroller keeps an 8 px margin round the tiles, so a tile's hover lift, shadow and focus ring are never cut off.
- **Quieter edge fades.** Sideways rows (Apps, Projects, Shortcuts, filter chips, Ask suggestions) fade an edge only while more content hides that way, with a narrow, faint fade; a row that fits shows none.
- **Status Pulse.** Once the list scrolls, notices fade softly as they pass under the card's header.
- **Shortcuts without duplicates.** The default Shortcuts are now Resource list, Projects, Access groups, Support cases and Catalog. Billing, IAM, Account, Enterprise, Context-based restrictions and Support center are App tiles, so those shortcuts are retired from saved configs when the team never changed them; shortcuts a team added or edited stay. (Schematics workspaces isn't a default: `/schematics/workspaces` opens the same page as the Schematics app.)
- **Easy console shortcuts.** In Edit Shortcuts, paste a `cloud.ibm.com` (or `*.cloud.ibm.com`) link and Teamspace labels it from the path (`/iam/groups` → Access groups) and strips account and tracking parameters, or add a common page from a one-click list.
- **Manage Apps tabs.** **IBM Cloud apps** and **Custom apps**. In Custom apps, Admins add, edit (name, `https://` link, icon, description, visibility, status feed), reorder and remove the team's own apps; members pin Available ones. Editing is off when the team repo is in read-only sync.
- **Manage team.** **Add or invite member** sits to the right of the filter (44 px tall), and stacks under it on 360 px phones.
- **AI sees what Teamspace sees.** One shared context (`src/context.js`) now feeds Ask, Team Skills, `AGENTS.md`/`WORKSPACE.md` and MCP with each project's configurations, last deploy result and time, attention items and deployed resources (type, name, CRN, region, status, from IBM Cloud Projects); recent team changes, newest first; IBM Cloud incidents, degradations and maintenance, cached with its age and with the ones that affect team projects ("affects prod-internal-radio, us-south") first; fleet policy locks and the One click flag in the Team Catalog. Sections are capped, skills get only those their `## Uses` names, unreachable sources say "unavailable", and emails and tokens are scrubbed.
- **New read-only MCP tools:** `get_project_resources`, `get_recent_activity` (`limit`, `since`) and `get_ibm_cloud_status`; `get_urgent_status` adds `ibmCloud` (notices that affect the team). They follow the MCP scope switches, and Activity over MCP shows only team-wide changes.
- **Starter skills use them:** what-needs-attention (resources, IBM Cloud status), catch-me-up (activity, IBM Cloud status), summarize-projects (resources, deploys) and pr-and-release-check (maintenance in release regions).
- **Team Skills answer in a structured, scannable shape.** Every starter skill is rewritten with a purpose line, the workspace data it uses, a fixed Markdown output template (bold headline, at most three sections, numbered Next steps; tables for projects, outputs and checklists), short grounding rules (copy names exactly, never invent resources, IDs or URLs, say "Not in your workspace.") and one worked example, each under 2,500 characters.
- **Skill runs get the right context.** Ask includes the workspace sections a skill talks about (for example the Team Catalog for `deploy-first-project`), sends a short format instruction in place of the general brevity rule, leaves other skills' bodies out, and on **More detail** keeps the template.
- **$0 fallbacks match.** The catch-me-up list now has a headline, **Needs action** (broadcast and red or yellow Status Pulse items), **What changed** (12 at most, then a count) and **Next steps**; the format-team-note tidy-up moves `action:`, `todo:` and `[ ]` lines into an **Actions** list. Demo replies use the same shape.
- **Chat rendering.** Ask renders Markdown tables (scrolling inside their own box) and fenced code blocks, still without innerHTML; skill replies have **Copy as Markdown**.

### Teamspace subscription (not active yet)

- **New hidden inputs `teamspace_plan` and `create_service_instance`.** With `create_service_instance = true` (default `false` until the Teamspace service is registered in the IBM Cloud catalog) the deploy creates an IBM Cloud service instance of `teamspace` on `teamspace_plan`: `lite` (default, free, one per account) or `standard` (US$49/month per Teamspace, billed hourly). With `lite`, the deploy fails fast if the account already has another active Lite Teamspace: "Your account already has a free Teamspace; set teamspace_plan = standard (US$49/month per Teamspace)".
- **Service broker.** `teamspace-broker/` is the Open Service Broker for that service, on the Cloudflare Workers free plan with D1: catalog, provision, plan change, deprovision, hourly `INSTANCE_HOURS` metering to IBM's Usage Metering API, daily reconciliation with Resource Controller and `/health` with alerts. Not deployed yet.

## v2.5.1

- **Undeploy works on a used Teamspace.** The config bucket sets `force_delete = true`, so destroying a deployment that holds Teamspace state no longer fails with `BucketNotEmpty`. Export or link a team repo to keep your configuration.

- **Member MCP keys.** With the new input `mcp_user_tokens_enabled` (on by default; Admins can switch it in Customize → AI), every signed-in member can create up to 2 personal read-only MCP keys (7 or 30 days), see and revoke only their own, and loses them when removed from the team. Admin keys keep 7/30/90 days; 25 keys at most are active. The Team panel lists connected agents with their client and last use.
- **Team Notes editor.** A card heading, an optional subhead, a formatting toolbar (heading, bold, italic, lists, code, link) and a character count; Escape cancels.
- **Activity rollback.** Console edits save a snapshot first, so an Admin can restore the settings and Team Notes from before any change in Activity (through the repo when one is linked).
- **Header.** Buttons are a quiet tint of the header color (12% toward its text color, a step further on hover) with text kept at 4.5:1 or better for any custom header color. Switching between Admin view and Regular view no longer moves anything: the view switcher is as wide as its longest label and admin-only buttons keep their slot. Labels shorten on tablets and phones.
- **Team panel.** The Admin blurb and its Customize box are gone; the Teamspace link is now a **Copy Teamspace link** button next to the IAM Users link at the bottom.
- **Accessibility.** Panels move focus to their close button, keep Tab inside, close on Escape and give focus back to the button that opened them. Small buttons get 44 px targets on touch screens, and the view menu options show a 2 px focus outline.
- **Home spacing.** One spacing token sets the gap between Home sections and between the Team Notes and Status Pulse cards, so they match at every width.
- **Cache busting.** `index.html` loads `app.js`, `styles.css` and `icons.js` with `?v=<content hash>`; versioned files are cached for a year, `index.html` revalidates on every load.
- **Copy matches behavior.** Status Pulse and Ask no longer say "live" (the IBM Cloud status feed is cached for 2 minutes), the project status popover attributes drift to IBM Cloud Projects, and the docs say **Work with AI** (not Connect AI) and describe member keys.
- **New app tiles** for Billing and usage, IAM, Catalog management, Account, Enterprise, Context-based restrictions, Resource list and Support, tagged Admin & account.
- Removed unused modal markup; the repo-sync debounce tests are deterministic (`flushBackgroundSync`).

## v2.5.0

- **Customize sections fold.** Each section title opens and closes it; picking a tab with no unsaved edits shows every section collapsed, and a refresh after saving keeps open sections open.
- **Info banners are always blue.** They used the brand accent, so a red accent made Info look like Red Alert; Info now uses Carbon's informational blue in light and dark themes.
- **One click templates.** Catalog templates whose flavor deploys with zero inputs (every required input has a default in the offering version's configuration) get a **One click** tag and a **One click** filter pill in both catalog views. MCP `list_team_catalog` returns `oneClick` and `oneClickFlavors`.
- **Self-destruct timer (opt-in).** With the new hidden input `ephemeral_teardown_mode` (`off` by default, `warn-only` or `on`), templates an Admin allows (**Allow self-destruct timer**, or the offering tag `teamspace:ephemeral_ready`) offer a timer when a project starts: 24h, 72h, 7d, custom or Never (if allowed). The timer is only IBM Cloud tags on the project (`teamspace-expires-at`, `teamspace-owner` as an opaque hash). Limits (default, longest, allow Never, per-person count) are Admin settings the fleet policy can lock. Home tiles show a live countdown; Status Pulse warns 2 hours ahead with **Extend +24h**, flags resources that may not delete cleanly and reports failed teardowns with the IBM transaction ID. In `on` mode an hourly Code Engine job undeploys expired projects' configurations through IBM Cloud Projects and tags them torn down; projects are kept, and projects without the expiry tag are never touched. `expiresAt` is in MCP project context.

## v2.4.1

- **Chat skill runs:** running a skill now shows its status while executing, puts the workspace-grounded output first, and keeps the full `SKILL.md` instructions collapsed behind an expandable **View skill** drawer toggle.
- **Clickable project outputs:** `https://` URLs and public endpoint hostnames in Project cards and the Project Outputs panel open safely in a new tab while keeping the quiet grey value styling (underlined only on hover).
- **Consistent Customize links:** unified all Admin settings deep-links (under **Admin tools** in the view menu, the Team panel header bar, the AI allowance popover/banner, and Chat out-of-tokens actions) around a consistent **Customize** / **Customize AI** pattern.
- **Work with AI panel polish:** renamed the top tabs to **Skills** and **Connect your agent**, placed a top **+ Add skill** button that expands an inline add/edit skill form in place, and streamlined skill cards with clean alignment and quiet metadata.
- **Broadcast sharing default:** **Share with AI & MCP** now defaults to checked for all broadcast severities.

## v2.4.0

- **Home layout.** Team Notes and Status Pulse cap their height and scroll inside; the logo link and other in-page links stop below the sticky header, so the first heading stays visible.
- **Upstream error details for Admins.** Failed calls to watsonx.ai, User Management, Projects, Catalog Management and App ID keep the IBM service's HTTP status and its transaction and request IDs (`src/upstream.js`: `upstreamError`, `errorPayload`; IAM token exchange errors follow once da-kit carries the change). Admins see them in the API error (`upstream`) and in the UI message, ready for an IBM support case; members get a quiet "try again" message.
- **MCP and Ask controls for Admins** (Customize → AI), all fleet-policy aware: an MCP on/off switch (off, `/mcp` answers `503` with a clear JSON message), MCP scope switches for projects, Team Notes, Team Skills and architecture diagrams (honored by tools, resources and the docs served over MCP), and a model picker for Ask among the deployment's allowed watsonx.ai models, read-only when locked. New `fleet_policy` and console.json keys: `assistant.model`, `mcp.enabled`, `mcp.scope.*`.
- **Starter skills vs Team skills.** Work with AI → Team Skills now splits like the Team Catalog: **Team skills** (the team's own, with on/off, button text, a read-only SKILL.md viewer and **Edit in GitHub** when a repo is connected) and **Starter skills** (the templates shipped in `default-skills/`, with **+ Add to team**, **Copy SKILL.md** and **Add in GitHub**). New optional SKILL.md frontmatter: `button_label`, `show_in_chat_box`, `visibility` (`all` or `admin`), `starter`, `fallback_mode` (`event_list`, `raw_cleanup` or `hide`) and `home_card` (reserved). Teamspace validates them, and MCP serves skills without them. `visibility: admin` skills are hidden from members and MCP.
- **Catch me up** (new starter skill, button in Ask): a brief of what changed since your last visit. The last-visit time is kept per person and moves only after you dismiss the nudge, read a brief, or use Teamspace for a few minutes, never on page load. With Ask off or out of allowance it lists the changes from Activity at no cost.
- **Format a team note** (new starter skill, button in Ask): rough notes in, a dated Team Notes entry out, with **Save to Team Notes** (saves now, or opens a pull request when notes are governed). Without Ask it does a plain tidy-up at no cost.

- **Broadcast banners.** Admins post one message at the very top of Home: Info (dismissible per person, back when edited), Warning (shrinks to a slim strip) or Red Alert (stays). Optional runbook link; expiry 1h, 4h, end of day, 24h, custom or until cleared, with an Admin-only nudge after 72 hours open-ended. Saved straight to Teamspace's storage, not through the repo, and every post, edit and clear is in Activity. **Share with AI & MCP** (default on for Warning and Red Alert) puts it first in Ask's context and in `get_urgent_status`. `broadcasts.enabled` turns them off (console.json, or locked through `fleet_policy`).
- **Fleet policy (Platform Teams).** A new optional `fleet_policy` input sets defaults for Admin settings and can lock them. Locked settings show as **Locked by Platform Team** in Customize, the API refuses changes with a clear `403`, and a repo import can't change them. One schema for Admin settings (`ADMIN_SETTINGS`, from console.json's schema) serves Customize, the repo, `teamspace_config` and the policy. Agents see the effective policy in `team://config`. Empty by default, so existing deploys are unchanged.
- **Configure Teamspace from the deployable architecture.** New optional inputs, `teamspace_config` (console.json), `team_notes` (Markdown), `team_catalog` (catalog.json) and `team_skills` (name → SKILL.md), use the team repo's file formats and its validator. They apply when they change: a redeploy with the same values keeps Admins' Customize edits. Invalid values change nothing and say why in Activity. With a team repo connected, the repo stays the source of truth and these are skipped.
- **Activity panel** (Admins, header): deployment settings, edits made in Teamspace (colors, apps, notes, skills, catalog, pins), repo applies, exports and rollbacks, with who made each change. A second tab, **IBM Cloud shortcuts**, deep-links to the access groups, trusted profile, network rules, the Team Catalog in Catalog Management, projects, resource groups, usage, spending notifications and the watsonx.ai project.
- **Team Catalog:** Admins get **Add your templates** and **Manage Team Catalog**, which open the Team Catalog in Catalog Management. The panel calls deployable architectures *templates*, and the IBM Cloud tab opens on a **Free** filter tab.
- **Fixed:** the Team Catalog console link went to a page that no longer exists; it now opens Catalog Management (saved shortcuts are updated too).
- **Shortcuts:** Admins drag shortcuts into place on the home page, and the order saves for everyone. Edit Shortcuts and the page layout list reorder by drag (handle) or the arrow buttons.
- **Save comes first:** Save sits bottom left in Edit Shortcuts and Team Notes, with other actions to its right.
- **Add a Team Skill** at the end of the "/" skill list, for those who can add skills (Admins).
- **Admin settings** now sits under Admin view in the view switcher, and next to the Admins count in the Team panel.
- **Import a project** says its limits up front: one project at a time, granted with your own IBM Cloud rights, visible to the whole team once imported, and how to undo it.
- **Project suggestions (opt-in):** with the DA's `enable_project_discovery` on, Teamspace gets read-only Viewer on Projects across the account. Admins then see "Projects you could add" in Import a project and add one in a click. Teammates still see only the team's projects: its resource group plus the ones an Admin added. Off by default.
- **Out of AI tokens:** when someone runs out, Ask offers **Ask an Admin for more** (one request a day, recorded in Activity). Admins see **Raise the allowance**, and at the team limit a link to watsonx.ai plans, billed by IBM Cloud. Admins can turn requests off in Customize → AI.
- **Sample projects:** an Admin switch (Customize → Content & layout) and a `show_sample_data` DA input show a few marked sample projects next to the real ones. Nothing is created in IBM Cloud.

- **Customize is simpler.** Tabs are **Style**, **Content & layout**, **AI**, **Repo** and **Webhook**. Style sets the header, button and accent colors from a short IBM palette (white text is chosen for dark colors), with a **#** swatch for a custom hex. The finer color and corner-radius controls are gone, so a Teamspace is hard to make unreadable.
- **More logos:** the logo picker adds 15 generic Carbon icons (no IBM product icons), on two rows that scroll sideways.
- **Fixed: broken favicons.** The tab icon is built with an SVG parser, so every logo shows up as a clean white glyph on the accent color.
- **A default sign-in logo:** a new deploy's sign-in page shows the Teamspace mark instead of App ID's "Your logo here", until an Admin picks a logo. The Customize preview shows the uploaded logo, or "Your logo" before one is uploaded.
- **Partner Center** uses the same partnership icon as the IBM Cloud console nav.
- **Loading skeletons** on the home page (notes, Status Pulse, apps, projects, shortcuts) and in panels that fetch (AI use, repo history, IBM Cloud DA search, architecture diagrams).
- **Sign-in preview** shows skeleton shapes in place of real fields.
- **Webhook tab** explains what the webhook does: pushes show up within seconds and merged PRs apply at once; without it, changes arrive on restart or with **Sync now**.
- **Import a project:** paste a link, ID or CRN of a project you can reach in IBM Cloud. Teamspace lists the access to grant (Users: Viewer, Editor; Admins: Administrator; Teamspace itself: Viewer, Editor), with the CLI commands and console links. **Check access** then adds it to everyone's project list.
- **App starter sets:** an empty Apps area offers Admins six sets matched to IBM client teams (App development, Data & AI, Platform & infrastructure, Security & compliance, FinOps & operations, Partner & ISV). Choosing one includes all its apps for the team.
- **Team Notes** start with editable example notes that say what the space is for. They live only in the page, so Ask and agents never treat them as facts.
- **AI token meter** is labeled **AI tokens**. Members see the color and the amount left; Admins still see You and Team.
- **Panels** fade in and move only a little, instead of flying in from the right.
- **Tabs and swatch rows** scroll sideways when they don't fit, instead of wrapping.
- **MCP tokens (N)** in Work with AI when there is more than one key.
- **Project panel** repeats that project's Status Pulse items, and anything else needing attention on it, at the top. Outputs are one list with pinned outputs first.
- **Teamspace link:** the Team panel shows this Teamspace's address as its host name, with **Copy link**.
- Spelling: colors, not colours.

- **Work with AI** replaces Connect AI in the header. Its tabs are **Team Skills**, **Connect** and **MCP tokens**.
- **Connect generates the prompt with a key in it:** Admins pick a key name and expiry and click **Generate prompt**. The new read-only key appears once, already inside the prompt, as in the Vibes studio's Agent Connect. Long prompts show their first lines and scroll; **Show full prompt** opens them up.
- **MCP tokens** lists active keys with Revoke, and only appears while there are keys.
- **Type / anywhere to run a Team Skill:** outside a text field, "/" jumps to the Ask box (or the open chat) with the skill type-ahead open.
- **Project tiles:** each pinned output shows its label in bold above a quieter value, so you can scan down the labels.

## v2.3.3

- **Run Team Skills from Ask.** The pills under Ask are now the team's enabled skills, each showing its button text over its `/command`; clicking one runs it. Admins set the button text per skill in Connect AI → Team Skills (`skillLabels` in `console.json`). Typing `/` opens a keyboard-navigable skill list; Enter, Tab or a click runs the chosen skill straight away, and `/skill-name` plus a request runs it too. The pill row scrolls sideways when it doesn't fit.
- **Dictation.** A mic in Ask and the chat composer dictates your question with the browser's speech recognition, as in the Vibes studio (shown only where the browser supports it; the first press explains that some browsers send audio to their own speech service).
- **Starter skills fit the account.** Five new starter skills replace the hard-coded prompts: What needs attention?, Summarize our projects, Deploy our first project, Set up this workspace and Connect IBM Bob / Claude. Each shows only when it fits (an empty workspace gets Deploy our first project, not What needs attention?). New deployments turn them on; existing ones keep their skills.
- **Admin view and Regular view.** The header chip is now a switcher: open it to see both views and swap between them. Regular view shows Teamspace as the team sees it; the choice is remembered in the browser. In demo mode the User view is a generic "Artificial User", not a team member.
- **Page layout.** Admins reorder the home page sections and hide any the team doesn't need in Customize → Look → Page layout (defaults unchanged; Restore default layout puts them back). The layout syncs to `console.json` as `homeLayout`.
- **Apps.** Tiles are closer to square with room for four lines of description, and a notice badge no longer moves the text, so a row keeps even baselines. The grid shows at most three rows and scrolls sideways, with Show all / Compact rows like Projects. Manage apps lists apps A to Z (for admins, Included first, then Available, then Excluded, with animated moves); the Included / Available / Excluded control is taller and colored by state; every app has an Open link.
- **AI usage meters** moved to small traffic lights at the top right of Ask (you; team for admins), with details in a popover.
- **Status Pulse.** Solid fills without outlines, real alerts for your projects and apps in place of preview alerts, "1 needs attention" / "2 need attention", tidier text, and "Show all IBM Cloud notices" at the top right of the card. Custom apps can give a status URL (simple `{"status":"ok|degraded|down","message":"…"}` JSON, Statuspage JSON or RSS) that feeds the Pulse; a failing endpoint shows as degraded or down. Ask, AGENTS.md, WORKSPACE.md and MCP (`get_urgent_status` and the new `team://status` resource) include the same status.
- **Smaller fixes:** the browser tab shows the Teamspace name, the favicon is the chosen logo, the Cloudability app opens `frontdoor.apptio.com`, and the team drawer is "Your team" for regular users ("Manage team" for admins).
- **Tests:** 127, up from 121.

## v2.3.0

- **Connect AI holds everything for agents.** Tabs for Connect (one setup prompt that downloads the Agent Kit, places the skills for IBM Bob or Claude Code and adds the MCP server), Team Skills and MCP tokens (both Admin only). Admins still see Connect AI when the AI assistant is off.
- **Customize replaces Console Settings.** One logo and one accent color now drive both the console and the App ID sign-in page, and every save keeps the two in step (existing setups keep the console's values, falling back to the old sign-in ones). The AI switch, allowance and Repo are under Customize.
- **Richer, smaller AI context.** The Ask assistant, AGENTS.md, WORKSPACE.md, the Agent Kit and MCP describe apps as Included, Available or Excluded, projects with pinned outputs, linked repos and CI, the Team Catalog and each deployable architecture's diagram (cached 15 minutes). Personal pins and Home order appear only for a signed-in person, never over MCP.
- **Shorter Ask answers.** Brief by default with a 400-token limit; a **More detail** chip asks again with a higher limit. Project, catalog and skill detail is sent only when the question needs it.
- **Configuration as code (GitHub).** Link a repo and the Teamspace configuration lives in a folder there (`teamspace/` by default): `console.json`, `notes.md`, `skills/<name>/SKILL.md` and `catalog.json`, plus a generated `README.md`. Every file is validated against a schema before anything is applied, and a bad push changes nothing: the last good configuration stays in place and the errors show in Customize → Workspace and the Status Pulse.
- **Two-tier sync, decided by your team.** Everyday edits (apps, shortcuts, look, AI settings, Team Notes, pins, `projectRepos` and skill switches) save at once, show "Saved · syncing to repo" and commit in the background, writing only the changed fields. Governed changes (Team Catalog, Team Skill content, rollback and project configuration) open a `teamspace/…` PR and show "Pending review: PR #N". Add `governance.prRequiredFor` to `console.json` to choose the list; Customize → Workspace → Repo shows it.
- **Filter apps by use case.** The apps panel has a scrolling row of chips (All, Developer, AI & data, Infrastructure & ops, Security & compliance, FinOps & billing, Admin & account, Partner & seller) that combines with search. Default apps are tagged in `default-links.json`, custom apps can pick categories, and `console.json` accepts `categories` on each app.
- **A better Team Catalog picker.** Live, paginated search over every public IBM Cloud deployable architecture (cached 15 minutes; the curated set when offline), a Recommended set of nine grouped by role chips and resolved at runtime, cost badges that say "$0 on free plans" only with catalog evidence, IBM-verified badges, and the architecture diagram before adding. Adding stays Admin-only and governed.
- **Imports don't undo your edits.** A value changed in Teamspace since the last sync is kept and written back; untouched values follow the repo, so editing notes or apps on GitHub updates a running Teamspace.
- **Sync modes.** `pull-request` (the default governed list), `direct` (no pull requests) or `read-only` ("Managed in repo"). New hidden inputs: `team_repo`, `team_repo_branch`, `team_repo_path`, `github_token` (sensitive, kept in the Code Engine secret) and `repo_sync_mode`. New outputs: `repo_webhook_url`, `repo_webhook_secret` and `repo_next_steps`.
- **Imports on start, on an HMAC-checked webhook (`POST /hooks/github`) and on Sync now,** so a new deployment with the same repo comes up with the same setup.
- **Audit and rollback.** Customize → Workspace lists the last 20 commits to the folder. Roll back to any of them, as a PR or a direct commit. The console's own audit log records every apply, export and rollback.
- **Team Catalog from `catalog.json`.** Offerings (https tarballs on GitHub or IBM Cloud) are imported into the private Team Catalog through the trusted profile. The sync only adds unless `"prune": true` is set.
- **Project repos.** Map a project to a repo with `projectRepos`, and its card shows the latest release and default-branch CI. Failing CI adds a yellow Status Pulse item.
- **Agents:** new read-only MCP tools `get_team_repo` and `list_config_history`. `AGENTS.md` and `llms.txt` say that changes go through pull requests.
- **Demo:** `DEMO_MODE=true DEMO_REPO=true` adds a built-in practice repo with a "Merge (demo)" button.
- **Tests:** 121, up from 69.
- **Team Console is now Teamspace.** Every name you see (console title, assistant, sign-in page, catalog tile, docs, Agent Kit and MCP server) says Teamspace. The default `team_name` is now "Teamspace". Internal names stay the same: the catalog product `team-console`, `tc_mcp_` tokens, `tc-v` tags, the `team-console` image and storage keys.
- **Existing deployments:** a title, assistant name or sign-in tab title still set to the old default "Team Console" becomes "Teamspace"; any name you chose is kept. If you never set `team_name`, the next deploy renames the two access groups in place, from `Team Console - Users (xxxx)` and `Team Console - Admins (xxxx)` to `Teamspace - Users (xxxx)` and `Teamspace - Admins (xxxx)`. Their IDs, members and policies don't change, and the IAM policy descriptions and Private Catalog label are updated too. To keep the old names, set `team_name = "Team Console"`.
- **Fix: destroy no longer fails on the watsonx.ai project.** The project is now deleted before the console's trusted profile, which is one of its collaborators. Before, the two could be deleted at the same time and watsonx.ai failed with "Error cleaning up project storage" (HTTP 400 from IAM), leaving the project and resource group behind. Found by catalog validation.

## v2.2.5

- **More than one Team Console per account.** The two access groups now end with a short unique suffix (for example `Team Console - Users (a1b2)`), so a second deployment no longer fails with "An access group with the name … already exists". Found by catalog validation.

## v2.2.4

- **Color app icons and cleaner tiles:** Carbon icons tinted per app, with no box around them.
- **Drag to reorder** shows a line where the item will land; the cursor stays normal until a drag starts.
- **Project cards** keep Copy only; choose which outputs a card shows in the project's outputs panel.
- **New default logo** (a team mark) replaces the 9-dot grid; anyone who chose a logo keeps it.
- **Docs and listing** describe the shared MCP server, read-only agent tokens, the Agent Kit and Team Skills, and now lead with shared context for AI agents. A plain "What Team Console can do in your account" section lists the app's permissions.
- **No sample data on a real deploy.** If IBM Cloud Projects, IAM or watsonx.ai can't be reached, the console says so with Retry instead of showing sample data. A fresh deploy shows helpful empty states.
- **AI allowance per person.** Each person gets 30,000 watsonx.ai tokens a month by default (Admins can change it; 0 means no cap), with a team-wide stop at 300,000 and a meter under Ask.
- **Optional invites.** Set `enable_invites = false` to only add people already in the account; the app's user-management access drops from Editor to Viewer.
- **Status Pulse** shows IBM Cloud notices for the team's regions and services, with "Show all IBM Cloud notices".
- **Shared code:** `errors.js`, `mutex.js` and `iam.js` come from the shared da-kit (v0.1.0); the IAM client gains start-up retry.
- **Tests:** 69, up from 17.

## v2.2.3

- Carbon icons across the UI and 35 apps, including Partner Center and IBM Cloud hubs.
- Status Pulse and app tiles read IBM Cloud status and external Statuspage feeds.
- One-step invites with automatic access group assignment, avatars and copy-email.
- Settings redesign: logo pickers, colors, Team Skills and MCP token explanations, sign-in page customisation, and adding IBM Cloud catalog DAs to the Team Catalog.

## v2.2.2

- UX polish, a dynamic Agent Kit, app visibility (Included, Available, Excluded) with drag to reorder, and the scoped `iam-groups` policy.

## v2.2.1

- Fail-closed IAM and OIDC sign-in, a guard that refuses demo mode in Code Engine, scoped revocable MCP tokens, the externalised `default-links.json`, and least-privilege trusted profile policies.

## v2.2.0

- First release: the Quickstart and Company SSO and Network Guardrails variations, both $0 on free plans.
