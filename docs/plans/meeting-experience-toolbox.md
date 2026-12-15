# Meeting Experience Toolbox for Managers: plan

Status: draft plan, 2026-12-11. Nothing is built yet.

## What the manager gets

One click in the IBM Cloud catalog deploys a private toolbox into their own account for $0 a month. They build **the team**, which is an IBM Cloud access group the toolbox creates and manages: only its members can open the toolbox. They save subsets as **crews** (such as "Design crew" or "On-call") and run meeting tools with the whole team or any crew. Teammates sign in once and join meetings with a link or QR code. The manager can also open a single timer, poll or board to anyone with the link.

## Core ideas

- **Meeting session:** a crew, an agenda and the tools. Everyone joins once; the manager pushes a tool to every screen ("Now: Poll"). A session ends when the manager ends it, or after 12 hours.
- **The access group is the guest list:** only members of the toolbox's own IBM Cloud access group can open its pages (team, session, tools). Adding someone to the group lets them in; removing them locks them out on their next request.
- **Roles and delegation, all time-limited:**

  | Role | Who | Can |
  |---|---|---|
  | Owner | The manager (permanent) | Everything: the group, crews, settings, Slack, delegation, deleting data |
  | Host | A teammate the owner delegates to, for one session, a series (such as "Thursday retro") or a time window (such as "Mon 9:00 to Fri 17:00 while I'm away") | Run the session: push tools, spin, reveal, end, open public links for that session, see its results. Can't change the group, settings or Slack, or delegate further, unless the owner ticks "can pass it on" |
  | Co-host | A teammate helping a host | The same as Host, but can't end the session or open public links |
  | Member | Anyone in the access group | Join sessions and use the tools they're shown |

  - **Each grant has a start, an end and a scope:** this session, this series, all sessions, or "act as manager" for a window. It can be revoked at any time. The app enforces the end time on every request, so no clean-up job is needed. The owner and the delegate see a countdown ("Host until Fri 17:00").
  - **Handover:** "Make host" from the participant list hands control mid-meeting; "Take back" returns it at once.
  - **Audit trail:** every grant, revoke and action taken under a delegated role is logged with who and when, visible to the owner.

- **Sharing with timed access:** the owner or a host can share a session, a crew, a single tool (timer, board, poll, grid) or its results:
  - **With named members:** for example, give a peer manager view access to this retro's results for 7 days.
  - **With a link:** view, vote or draw. Expiry choices are end of session, 1 h, 24 h, 7 d or a custom date. Optionally it requires sign-in (members only) or is public.
  - **Guest pass:** temporary access for someone who isn't in the group, such as a visiting stakeholder, limited to one session and an end time. It's a link, not group membership, so it ends cleanly.
  - **Temporary group membership:** IBM Cloud access groups have no expiry on membership. If the owner adds someone "until a date", the app removes them at that time (checked on sign-in and by a daily Code Engine cron job, which costs almost nothing) and records it in the audit trail.
  - **One "Shared" page** lists every active share, grant and guest pass, with its expiry and a revoke button.

- **Ephemeral links:** random, revocable, expiring, and off by default. The manager can turn on "anyone with the link" per session or per tool, for example a timer on a meeting-room screen or a poll for a guest. Search engines are told not to index them. Viewers see only that session's public view.
- **Tracked by default, anonymous where it makes sense:** tracking is on by default because it's free (see "Tracking and storage"). Anonymous is a per-activity switch, offered only where hiding names changes the answer:

  | Anonymous option | Default | Why |
  |---|---|---|
  | Quick poll, free-text answers | Named | Anonymous helps on sensitive questions |
  | Fist-to-five / confidence vote | Named | Anonymous helps when people won't admit low confidence. The reveal stays simultaneous either way |
  | Planning poker | Named | Names help discuss the outliers; anonymous is optional for new teams |
  | 2x2 mood / energy grid and mood trends | **Anonymous** | The tool is designed to be anonymous (one dot per person); named is optional |
  | Retro notes and parking lot (later) | Named | Anonymous is optional for retros |
  | Whiteboard cursors and notes | Named | Anonymous optional, for brainstorms |
  | Not offered | Named | Attendance, picker, popcorn, standup order, sub-teams, decisions, actions, delegation and audit are about who did what, so anonymity doesn't apply |

  - **When anonymous is on:** no user ID is stored with the answer, even in the database. One vote per person is enforced with a separate one-way token that can't be traced back. Groups under 3 show as "3 or fewer". Trends for anonymous activities are only ever team-level.
  - **Visibility:** the switch shows on the participant's screen ("Anonymous: your name isn't recorded") so people know before they answer.
  - **Locked once answering starts:** it can't be turned off mid-activity, which would expose earlier answers.
- **Other privacy rules:** picker and talk-time history is for the owner and hosts only. Data is kept 90 days by default. Nothing leaves the account except what the manager chooses to post to Slack.

## v1 tools

| Tool | Highlights |
|---|---|
| Picker wheel | Fairness weighting (people picked less recently are more likely), remove-after-pick, undo, skip absent people, a reduced-motion shuffle, Space to spin |
| Timer | Presets and custom time; fullscreen with the screen kept awake; green, amber and red cues that don't rely on colour alone; a shared live link synced to the server's end time; optional chime |
| Quick poll | Multiple choice, free text or a 1–5 scale; named by default, anonymous optional; per-person or shared links; live results for the host, then Reveal; a table always shown with charts |
| Whiteboard (ephemeral) | Sticky notes, pen, shapes, text, pan and zoom, PNG export, live cursors; expires after 1 h to 7 d and is then deleted |
| **Quick sub-team maker** | Pairs, groups of N or N groups; leftovers spread, joined into one bigger group, kept as a smaller group, or the manager fills in; avoids repeat pairings; keep-together and keep-apart rules; lock a group; drag or "Move to…"; group names; a share link that shows each person their own group; one-tap breakout timer; post to Slack |
| Agenda time-boxer | A list of topics with minute allocations. Press Start and a progress bar fills for the current topic, shifting from green to amber to red, with a subtle chime when it's time to move on. Shows how far over or under each topic ran, and drives the shared timer |
| "Popcorn" tracker | A grid of team (or crew) names. Whoever speaks taps their own name to dim it and passes to someone still lit. No more "wait, who hasn't gone yet?". Reset for the next round; on the shared link, each person can dim their own name |
| Fist-to-five / confidence vote | Everyone privately picks 0–5 fingers (or thumbs up, sideways or down). Results stay hidden until everyone has voted or the host reveals, then show all at once to prevent anchoring. Lows can be flagged for a follow-up talk |
| Planning poker | Card decks (Fibonacci, T-shirt sizes, or custom), with an "Estimating: <story>" prompt. Hidden picks, a simultaneous reveal, then the spread with high and low flagged, and Re-vote. Uses the same reveal engine as fist-to-five |
| 2x2 mood / energy grid | A shared canvas with two axes (Energy vs. Workload by default; the axes can be renamed). Everyone taps once to drop a dot or emoji (anonymous by default), and the room's temperature shows within 15 seconds. Optional trend over sessions |
| Action items | Owner and due date; open items carry over to the next session |
| Standup order | Uses the same fairness engine as the picker and sub-team maker |
| Decision log and parking lot | Parked topics become an action or the next agenda item |

**Later (v1.1 and v2):**
- Retro board with hidden notes and dot votes
- Speaking queue with a talk-time meter
- Meeting cost clock, based on a blended rate and never individual salaries
- Icebreaker deck
- Kudos wall

## Slack that works in governed workspaces

Every tool works fully without Slack. Slack support comes in three levels, and the manager picks theirs in Settings ("What can you install?"):

| Level | Needs | Gives |
|---|---|---|
| 0 | Nothing | A **Copy for Slack** button on every tool (Slack formatting plus links), and good link previews from Open Graph tags (no names or results in them) |
| 1 | Workflow Builder "starts from a webhook" (paid Slack plans) | Results and links post automatically to a channel, with no custom app. The manager pastes in the trigger URL |
| 2 | A small Slack app installed from a prefilled manifest, approved by an admin if required | Slash commands (`/pick`, `/timer 5m`, `/poll`, `/board`), voting by button in Slack, poll links by DM, team import from a channel |

- **Level 2 scopes:** only `commands`, `chat:write`, `im:write` and `users:read`. Channel import, which needs `channels:read` and `groups:read`, is a separate opt-in manifest.
- **What it never does:** no reading of message history, no Events API, no user tokens.
- **Admin approval:** the toolbox writes the request for the admin and serves a one-page `/security` summary.
- **Slash command names:** suffixed per deployment, so two managers in one workspace don't clash.
- **Incoming webhooks:** skipped. They need the same approval as a Slack app but give less.

Before shipping, check these against Slack's live docs:
- which plans include Workflow Builder webhook triggers, and whether runs are billed;
- trigger rate limits;
- the admin setting names;
- the free plan's limit of 10 apps.

## Tracking and storage ($0 by default, every level optional)

The manager picks a level in Settings → Tracking and can change it at any time. The default is **Standard**.

| Level | Where it lives | What's kept | Cost |
|---|---|---|---|
| **Off** (meetings only) | Settings, roles, grants and crews go in one small Code Engine config map in the toolbox's own project. Live meeting state stays in memory | Nothing after a session ends, except the audit trail of grants, which is also in the config map and capped | $0, no database |
| **Standard** (default, on from the first deploy) | A Cloudant Lite database, reusing the account's free Lite instance if there is one | Everything below, kept 90 days by default (from 30 days to "forever") | $0 within Lite's 1 GB and 20 reads, 10 writes and 5 queries a second |
| **Archive add-on** | A separate optional add-on, like the SSO add-on, that creates a free Object Storage Lite bucket (5 GB) | Monthly snapshots plus anything older than the retention window, as JSON and CSV the manager can download or open in a spreadsheet | $0 within Lite |

**What Standard tracks**, each item with its own on/off switch:
- attendance per session
- picker and popcorn order
- sub-teams and pairings, which feed repeat avoidance
- poll, fist-to-five and planning-poker results
- 2x2 grid and mood trends (anonymous by default, so team-level only)
- agenda over/under per topic
- decisions, action items and the parking lot
- the audit trail of roles, shares and invites

**How it's shown:**
- A **Trends** page: attendance, how often each crew meets, estimate spread, mood over time, and actions opened against closed.
- **Export all**, available at every level.
- **Delete all**, which wipes the database and, if the add-on is on, the archive bucket.

**How it's set up:**
- **Code Engine config map (Off mode):** the trusted profile gets Writer on its own Code Engine project only. Small writes, no restarts.
- **Cloudant:** always created by Terraform. It's free, and switching to Off simply stops writing to it.
- **Archive bucket:** created only when the add-on is deployed. A monthly Code Engine cron job writes the snapshot and costs nearly nothing.

**Free-tier caveats:**
- IBM can delete idle Lite instances after 30 days without activity. The listing says so, and Export, plus the Archive add-on's monthly snapshots, are the backup.
- If an account already uses its one Cloudant Lite instance for something else, the toolbox adds its own database there instead of creating a second instance. This is the same reuse rule as Vibes.

**If it ever outgrows Lite** (unlikely for one team: a year of weekly meetings for 20 people is a few MB), the upgrade is changing the Cloudant plan in Projects. Nothing in the app changes.

## Architecture (reuses Enterprise Vibes Clubhouse)

- **One Code Engine app** at 0.25 vCPU / 0.5 GB, scaling from 0 to 1 instance, with a 600 s request timeout. An open live connection keeps it awake during a meeting. A "waking up" splash covers the 2–6 s cold start. The free allowance is about 110 connected hours a month, or about 220 at 0.125 vCPU.
  - Slack's level 2 needs a reply within 3 seconds, so a cold start can make the first command fail. Either warn about this or offer an "always on" option, which is not free.
- **Cloudant Lite** is the main datastore (see "Tracking and storage" for the Off level and the Archive add-on), reusing the account's free instance with a new database. It holds crews, polls, votes, history, link records, role grants and Slack settings; the team itself is the IAM access group. Live state is kept in memory and saved to Cloudant every few seconds so it survives restarts. Votes are written in batches to stay under 10 writes a second. Object Storage is only used by the optional History Archive add-on; watsonx.ai isn't needed.
- **Sign-in and access:** App ID signs people in (email one-time code or Cloud Directory, with company SSO through SAML as an option, like Vibes' SSO add-on). After sign-in the app checks the email against the members of the toolbox's access group and refuses everyone else.
  - The member list is cached for 60 seconds and re-checked on every new session and live connection, so a removal takes effect within a minute.
  - The manager is a member and is also marked as owner. Owner, Host and Co-host roles and their time limits are stored in Cloudant and checked on every request (see "Roles and delegation").
  - Sessions last 12 hours to keep App ID sign-ins under its 1,000 free events a month. That covers about 45 people signing in on each of 22 meeting days; past that, App ID charges per event.
- **Live updates** use server-sent events (no dependency, reconnects on its own), with actions sent by POST.
  - The timer sends its end time once, and each screen counts down locally.
  - The whiteboard sends strokes in batches of at most one request a second per person drawing.
  - A small hand-written WebSocket server comes later, if whiteboard traffic threatens the free 100,000 requests a month.
- **Links** look like `mxt_` plus 128 random bits; only their hash is stored. Each link has a kind (view, vote, draw, join), an expiry and can be revoked. Ending a session invalidates all of its links within 5 seconds.
- **The team's own access group:** Terraform creates one access group for the toolbox and adds the deployer. The app's trusted profile gets Editor on that group only, scoped by its ID, plus Editor on `user-management` to invite people into the account and match members to sign-in emails. It can't read or change any other group. The group can also hold IAM policies later, for example if the toolbox ever exposes data to the team through IBM Cloud itself.
- **No stored cloud keys:** each app uses a Code Engine compute-resource token with its own trusted profile, the same as Vibes.

## Repo, catalog and release

- **A new repo**, plus a shared kit extracted from Vibes. The kit contains:
  - **App code:** auth/OIDC and sessions, owner claim, invites, the Cloudant store, IAM, the token module, errors and mutex.
  - **Terraform modules:** a Code Engine app with a trusted profile, Lite instance reuse, App ID owner sign-in, a Cloudant database and a CBR zone.
  - **How it's used:** the kit's JavaScript is copied into `app/src/kit/` and checked by CI, so the app still has zero dependencies.
- **Variation:** one, **Team Toolbox ($0)**, because the access group is now how everyone gets in, so a variation without it no longer makes sense. Two optional add-ons use the same pattern as the Vibes SSO add-on: **Company SSO (SAML)** and **History Archive** (an Object Storage Lite bucket).
  Slack is set up in the app, not in Terraform, because its secrets can't be prefilled.
- **Catalog inputs:** all hidden and prefilled, kept in step with `variables.tf`. The deploy outputs a one-time launch link.
- **Release** follows the Vibes playbook:
  - a new Partner Center ISV product, category **Application development**, with a short description under 130 characters and at most 5 features;
  - before validating, delete restorable Code Engine projects;
  - press Revalidate on every variation after the first;
  - confirm $0 on the usage page;
  - mention the Lite 30-day idle deletion in the listing, with export as the backup.

## Decisions (2026-12-11)

1. **Invites:** links, QR codes and Slack by default. No email sending in v1.
2. **Order:** build this **before** the radio DA. The kit extraction comes first.
3. **Access group:** the toolbox **creates and manages its own access group** (for example `<prefix>-team`) rather than reading the account's groups. Terraform creates the group. The trusted profile gets rights scoped to that one group, so it can list, add and remove members there and see nothing else. **The group also decides who can open the toolbox's pages** (see "Sign-in and access"). Teammates who already belong to the IBM Cloud account can be added from the app. People outside the account must first be invited to the account. **Decided: the toolbox invites them.** When the owner (or a host allowed to) adds an email that isn't in the account yet, the app invites it to the IBM Cloud account with **no access policies** and adds it straight to the toolbox group. IBM Cloud sends the invitation email, so we still send no email ourselves. Invited people show as "Invite pending" until they accept, then sign in normally. Removing someone takes them out of the group and, if the toolbox invited them and they have no other access in the account, removes them from the account too (shown to the owner first, never silent). Rights: the trusted profile gets `user-management` **Editor** (invite and remove users) instead of Viewer, which the listing and the security page must state plainly.
4. **Slack level 2 after idle:** accepted. The first slash command after the app has been asleep may fail. The bot's help text and the setup page say "if a command times out, try again in a few seconds". There's no paid always-on option.

## Suggested milestones

1. Extract the kit from Vibes and switch Vibes to use it, with no change for Vibes users.
2. Build the skeleton: Terraform (including the access group), sign-in gated by group membership, roles with timed delegation and the audit trail, roster and crews, sessions with live updates, timed shares and opt-in public links.
3. Add the picker wheel, popcorn tracker, timer, agenda time-boxer, sub-team maker and poll, with Slack level 0 copy.
4. Add the reveal engine (fist-to-five and planning poker), the 2x2 mood grid, the whiteboard, actions, standup order, decisions and parking lot.
5. Add Slack levels 1 and 2, and adding or removing members of the access group from the app.
6. Add the Trends page, export and delete, and the History Archive add-on.
7. Run catalog validation for the variation and both add-ons, then the Partner Center listing.
