# Workplane: owner and developer guide

Workplane is your team's home page for IBM Cloud work, and it gives every teammate's AI coding agent (IBM Bob, Claude, Cursor and others) the same view of that work. Home shows the apps you use (with role filters), your projects with their outputs and architecture diagrams, team notes and a status pulse of what needs attention. **Work with AI** gives any coding agent the Agent Kit, your team skills and a shared, read-only MCP server from one setup prompt. An AI assistant answers questions about your apps, projects and team catalog. You can keep the configuration as code in a GitHub repo, with history and rollback: everyday edits sync in the background, and catalog, skill and project changes go through pull requests. It runs in your own IBM Cloud account on free plans, and links out to `cloud.ibm.com` rather than replacing it.

*An independent product by Quo Vadimus. Not affiliated with or endorsed by IBM. IBM, IBM Cloud, watsonx and Carbon are trademarks of IBM.* Support: [support.md](support.md).

## What your team gets

| Area | What it does |
| --- | --- |
| **AI agents** | Every teammate's coding agent connects to the team's read-only MCP server, follows shared team skills, and can download an Agent Kit. See [Connect your AI coding agents](#connect-your-ai-coding-agents). |
| **Apps** | Tiles that open IBM Cloud consoles in a new tab, each with a colour icon. Admins set each app to **Included** (on everyone's Home), **Available** (each person can pin it) or **Excluded**. Drag tiles to reorder them: a line shows exactly where a tile will land. Filter chips (Developer, AI & data, Infrastructure & ops and more) narrow the apps panel by use case. Manage Apps has two tabs: **IBM Cloud apps** and **Custom apps**, where Admins add, edit (name, `https://` link, icon, description, visibility), reorder and remove the team's own tools. Phones show two tiles a row; more than two rows scroll sideways in pages at every width. A new team starts with every app **Available** and none Included: the Admin's Home shows use-case sets (App development, Data & AI, Platform & infrastructure, Security & compliance, FinOps, Account admin, Partner & ISV), and clicking one includes its apps for everyone, with Undo; members see an empty state until then. A team's existing choices are never changed. |
| **Projects** | Your IBM Cloud Projects with their status and outputs. Copy any output from the card. Choose which outputs show on a card in the project's outputs panel. Start a new project from the team catalog. |
| **Team catalog picker** | Admins search every public IBM Cloud deployable architecture live, starting from a Recommended set grouped by role. Each result shows a cost badge ("$0 on free plans" only when the catalog says so, "Cost: see estimate" when that version publishes one) and **IBM-verified** when the catalog marks it, and the architecture diagram shows before you add it. With a linked repo, adding is a governed change (a pull request by default). |
| **Team catalog import** | When an Admin adds an architecture, they pick one variation (a small picker shows each one's "Best for" line and tags when there are several), and its tile, "<Template> — <Variation>", shows up at once as **Adding…** with the step it's on (finding the version, copying it, reading its inputs) while Workplane copies that variation into your private team catalog in IBM Cloud, then **Ready ✓**. The **Team catalog** tab shows a spinner meanwhile, a check when it's done, and a warning that stays until you look when an import failed. Deploys from the team catalog use that private copy. If an import fails, the entry stays with the reason and **Retry**. Entries added before this change show **Finish import**. The ⋯ menu says where it came from ("From IBM Cloud catalog: <offering> v<version>", or Community registry) and links to the original. See [Team catalog import](#team-catalog-import). |
| **Status pulse** | What needs attention: failed deploys and drift across your projects, plus one quiet **In progress** row below them for what's running ([Deploy progress](#deploy-progress)), plus IBM Cloud status notices from the last 14 days. Each notice is matched to what your team uses (your projects' deployed resources and their regions, Workplane itself, your apps, and platform services such as IAM) and shows what it affects, for example "Affects dev-sandbox-vpc · us-south"; unrelated notices collapse into one **N other IBM Cloud notices** link that shows them all. An active IBM Cloud incident that touches IAM, Object Storage, App ID, Projects, Code Engine or the catalog (global or in your region) leads the pulse and shows as one IBM Cloud notice at the top of the page, separate from team broadcasts: it can be shrunk but not dismissed while it lasts. |

**When IBM Cloud is down.** If an action fails because IAM, Projects, the catalog, Object Storage or App ID isn't answering (a 5xx, a timeout or no connection), Workplane says so plainly, for example "IBM Cloud sign-in (IAM) isn't responding right now, so Workplane can't reach your projects. This is on IBM Cloud's side; try again in a few minutes.", with an **IBM Cloud status ↗** link. Reads are retried once first. Admins also see the IBM Cloud status code and transaction ID to quote to IBM support.

**Fast, steady IBM Cloud calls.** Workplane reads IBM Cloud through one shared client: answers are cached per endpoint (the public catalog for 15 minutes, your private catalog for 2, projects and tags for 1, the status feed for 5) and refreshed in the background while the last answer is shown; identical requests share one call; busy (429) and unavailable (502, 503, 504) answers are retried up to 3 times, waiting as long as IBM Cloud asks. Writes are never retried, and your own changes (a deploy, a catalog addition) clear the cached reads they affect. Access checks (IAM) are never cached. Admins can see the cache and retry counters at `/api/admin/ibm-client`.

**Staying signed in when IAM is down.** Workplane checks each person's access group membership on every request. If IAM can't answer (a 5xx, a timeout or no connection), people who were verified in the last 15 minutes keep that role instead of being signed out, and the IBM Cloud notice says "IAM unavailable — using your role from 14:32 UTC". A cached role never raises anyone's role, and anyone not verified in the last 15 minutes is still signed out. A clear answer from IAM still applies at once: someone removed from the access groups, or a 403 from IAM, loses access straight away. Destructive Admin actions (sign everyone out, roll back Activity or the repo, change or remove a member, remove a team catalog template or skill) need a fresh IAM check, so they're refused with the outage message until IAM answers again.
| **Broadcast banners** | Admins post one message at the very top of everyone's Home: **Info**, **Warning** or **Red Alert**, with an optional runbook link. See [broadcast banners](#broadcast-banners). |
| **Team notes** | One shared, editable note on Home for releases, sandboxes and reminders. |
| **Ask Workplane** | When an Admin has Ask on, an AI assistant (IBM Granite on watsonx.ai Lite) that knows your projects, outputs, notes and skills. Each person has a monthly allowance, shown as a meter under Ask. See [AI allowance](#ai-allowance). |
| **Team** | Invite people with two fields, Email (a typeahead over your IBM Cloud account's users, or **New user: <email>** to invite someone new) and Group (Users or Admins); **Browse account users** lists everyone in the account to add as User or Admin. Each member card shows the role with its change (Make user / Make admin) at the top right. Roles are IBM Cloud access groups, so access stays governed in IAM. With invites off, Admins can still add people who are already in the account. |
| **Shortcuts and branding** | Quick links to everyday console pages (by default Resource list, Projects, Access groups, Support cases and Catalog), the console's title and logo (preset or your own), and the sign-in page's look. In Edit Shortcuts, paste any `cloud.ibm.com` link: the label comes from the page (`/iam/groups` becomes Access groups) and account-specific query parameters are removed. Or pick a common page from the list. |
| **Icon packs** | Customize → Style → **Icons** gives the whole team one icon pack: **Carbon** (default), **Lucide**, **Phosphor** (regular weight) or **Tabler**. Switching re-skins custom app icons, the icon picker and the action and navigation icons at once, with no re-picking; IBM Cloud product tiles, logos and the AI label keep their Carbon icons, and Carbon draws any icon a pack has no match for. Only the chosen pack is downloaded (a small self-hosted subset), and the first page already arrives in it. Setting: `brand.iconPack` in console.json, the team repo and `fleet_policy` (default and lock). Licences: `team-console-app/public/icons/NOTICE.md`. |

### If validation fails with "could not download repo"

IBM Cloud downloads Workplane's Terraform from GitHub each time it validates. If that connection drops, validation stops before it checks anything, and the job log says `could not download repo`. Your settings and access aren't the cause and nothing was created: wait a minute, then select **Validate** again on the same configuration. You don't need to delete it or start a new project. If it keeps failing, check [GitHub's status](https://www.githubstatus.com).

### Open Workplane after you deploy

1. When the deploy finishes in IBM Cloud Projects, the configuration shows its next steps with an **Open Workplane** link (the `next_step_primary_url` output) and an **Open the Team Catalog** link. If you don't see them, open the configuration's **Outputs**: `workplane_url` is the address to bookmark and share with your team, and `next_steps_text` repeats these steps.
2. **First visit:** your sign-in link is on an IBM Cloud page, because Projects hides it and can't show it. Open the `launch_link_page` output, choose **Show** next to the value, copy the link, open it and create your passkey (Face ID, Touch ID, security key or device PIN). You're then signed in as Admin. It works once and expires 7 days after it was issued.
3. **Later visits:** sign in at `workplane_url` with your passkey. Add a second device too, so losing one doesn't lock you out. Only people in the Workplane `Users` or `Admins` access group get in; invite teammates from the **Team** panel and send each one their invite link.
4. **Can't sign in, or lost every device with your passkey?** Set the hidden input `rotate_bootstrap_token` to any new value (for example today's date), deploy, then open the `launch_link_page` output, choose **Show** and open the new link. This works at any time, even if the old link was used or expired; settings, notes and team members stay as they are. Don't clear the input afterwards: that issues a new link too.

### Sign-in methods

The hidden input `signin_method` decides how your team signs in. Who gets in is the same either way: the IBM Cloud access groups decide, on every request.

| `signin_method` | Your team signs in with | Cost |
| --- | --- | --- |
| `passkey` (default) | A passkey: Face ID, Touch ID, security key or device PIN. Workplane checks it itself | Nothing extra |
| `app-id` (preset in the Company SSO edition) | IBM Cloud App ID: company SSO (SAML), Google, or email and password | IBM bills App ID separately and it may not be free: check IBM's current App ID price |

Any `sso_idp_*` input, or your own App ID instance in `existing_appid_instance_crn`, also means App ID. To switch to company SSO, set `sso_idp_metadata_xml` and deploy.

**With passkeys:**
- **Invite links:** an Admin creates one for a teammate's email, copies it and sends it. It works once, for 7 days; a new one replaces it. The link only lets them create a passkey. Their access still comes from the access groups. It's only for someone who has no passkey yet, and it stops working when the Admin who made it stops being an Admin or removes the passkey they made it with.
- **Who can sign in, at a glance:** **Manage team → Sign-in** lists everyone in the access groups and `admin_emails` with their state: a passkey (how many, last used), an invite link waiting (until when), or not enrolled. **Create invite links for everyone without a passkey** makes one link each under the same rules (a recent sign-in, one per person, replacing a waiting one), and **Copy all invite links** copies them, one person a line, for you to send. Each row has Invite link and Reset sign-in too.
- **Your look on the sign-in page:** the sign-in page and the pages around it (launch link, signed in, timed out) use your **Customize** theme in light and dark, following the device's setting, your three fonts, logo, name and footnote. If a custom color would leave text below WCAG AA contrast on a button or the header, the sign-in page adjusts it there.
- **Limits:** from one address, passkey sign-in and the launch link each allow 30 requests a minute and invite links 60 (about 15 sign-ins or 20 new passkeys); sign-in and invite links also stop at 600 a minute in all for each Workplane instance. Then `429` with `Retry-After`. The launch link has no overall ceiling, so a flood can't keep you from your way back in, and signed-in people aren't affected.
- **A teammate lost their device:** an Admin chooses **Reset sign-in** in Manage team, then creates a new invite link. The reset removes their passkeys, ends their sessions and the invite links they made, and revokes their agent keys unless the Admin unticks that. A teammate who still has another device can remove the lost one in their own profile instead.
- **You see what an Admin did to your sign-in:** a notice on Home, and a list in your profile under **Your passkeys**, name the Admin who reset it or whose invite link added a passkey. Admins see both in Activity too.
- **Someone leaves the team:** removing them takes their passkeys and invite links away. If they were removed in IBM Cloud itself, they're kept out at once, and their passkeys go when IBM Cloud has said so twice, at least 5 minutes apart, as they try to get in. So one wrong answer costs nobody their passkeys. Adding them again needs a new invite link.
- **An Admin leaves or loses the role:** whoever opens an invite link first becomes the person it's for, so an Admin could have used links they made for others. When you remove an Admin or make them a user, Manage team lists everyone who got in through their links (and through those people's links) and resets their sign-in too, agent keys included. Untick only the people you know opened the link themselves. You then vouch for them: if you lose the role later, they're listed again. You can't vouch when your own way in goes back to the same Admin; reset them too, or ask another Admin. If IBM Cloud refuses the change, nobody is reset.
- **An Admin lost the role in IBM Cloud itself:** Workplane resets nobody on its own. It notices when that Admin next uses Workplane, or within about an hour of use by anyone. Home then tells the other Admins how many people got in through that Admin's links, and **Check them** opens Manage team to choose whose sign-in to reset. A notification goes to your chat channels too, without names.
- **An invite link waits for the team:** it only works once that person is in the `Users` or `Admins` access group. Someone new to the IBM Cloud account accepts IBM Cloud's email invitation first, then opens the link, within its 7 days.
- **The last Admin lost every device:** use a new launch link (step 4 above).
- **Your address changed:** a passkey belongs to the exact address it was made at. If `workplane_url` changes, for example because you deployed again in another region, open a new launch link. For each teammate, choose **Reset sign-in** and send a new invite link. Sign in at `workplane_url`, not through a custom domain of your own.

**Updating a Workplane that signs in with App ID:** if you keep the default, **the update deletes the App ID instance this deployment created**, with its users, passwords and Google setup. You open the new `workplane_launch_url`, then send teammates invite links. To keep App ID, set `signin_method = "app-id"` in the same edit, before you deploy. Company SSO set in the inputs and your own App ID instance stay without doing anything. Any change of method, in either direction, issues a new launch link.


### What a fresh deploy looks like

A new console shows only what's really in your account: no sample projects, notes or status items. Empty areas say so plainly instead of showing made-up examples; create a project from the team catalog or write the first Team Note to fill them.

The console's look (colors, title and an uploaded logo) is in the page as it's served, so it never flashes the default look before the team's.

### Demo mode

To show Workplane to someone, an Admin turns on **Customize → Content & layout → Demo mode** (or the deployment's `show_sample_data` input sets the starting value). Home then fills with marked sample content for everyone: sample projects with their status pulse alerts, team notes (only while the team has none), an Info broadcast banner (only while none is posted) and Activity entries. Demo mode never touches real IBM Cloud resources or real settings: nothing is created, deployed, stored or synced to the team repo, and turning it off removes all sample content at once. The Platform Team can lock it with `fleet_policy` (`sampleData`).

### AI allowance

watsonx.ai Lite gives the account 300,000 tokens a month. Workplane shares them fairly:
- **Per person:** each teammate can use up to 30,000 tokens a month by default. Admins change this in the console's settings (config key `aiMonthlyTokensPerPerson`); `0` means no per-person cap.
- **Team-wide stop:** the AI model stops for everyone when the team reaches 300,000 tokens in the month, so the Lite plan is never exceeded. It starts again the next month.
- **Answers that use no tokens:** Workplane answers plain questions about what it holds by itself, such as "Which projects failed?". They use none of the allowance and still work when it's used up or the AI model can't be reached. [Which ones](#cards-in-ask-and-on-home).
- **Meter:** a meter under Ask shows how much of your own allowance you've used this month.
- **What the allowance buys:** next to the allowance in Customize → AI, Admins see "≈ X questions or Y skill runs per person per month", updated as they type. It prices the prompt Ask really sends today (shared workspace context, team notes, the skill's own SKILL.md, each step of a step-by-step skill) plus the reply cap (400 tokens; 1,200 for "More detail"), so it grows with your workspace; it counts only questions that go to the AI model. Once the team has asked some this month it says "based on your team's last N questions" and moves toward what was actually used. *How this is worked out* lists a plain question's cost and the heaviest skills. Admins only (`GET /api/ai/estimates`, refreshed every 5 minutes; no emails).

Agents connected over MCP don't use the allowance: MCP tools read team context and never call watsonx.ai.

### External AI for Ask

watsonx.ai Lite is the default and stays the $0 choice. To send Ask to another model, set these hidden inputs in your Projects configuration (every flavor), then **Validate** and **Deploy**:

| Input | Default | What it does |
| --- | --- | --- |
| `ai_provider` | `watsonx` | `watsonx` or `openai_compatible` (an OpenAI-compatible chat completions endpoint). fleet key `assistant.provider` |
| `ai_fallback_to_watsonx` | `true` | When the external provider fails, answer with watsonx.ai (when it's set up); `false` shows Ask's no-AI answers. fleet key `assistant.fallbackToWatsonx` |
| `llm_base_url` | `""` | https base URL, without `/chat/completions` |
| `llm_model` | `""` | The model name the provider expects |
| `llm_api_key` | `""` | **Default.** The provider key, stored as a Code Engine secret (free), like `github_token`. Use a key scoped to this use and set a spend cap with the provider. If `llm_api_key_secret_crn` is also set, Secrets Manager wins and this key is not used |
| `llm_api_key_secret_crn` | `""` | Optional: use IBM Cloud Secrets Manager instead (central rotation; paid after trial). A secret holding the key (arbitrary secret `payload`, or an `api_key` field). Workplane reads it at runtime with its trusted profile, which gets SecretsReader on that one secret only (the policy exists only when this is set). Rotate in Secrets Manager, no redeploy. Takes precedence over `llm_api_key` when both are set |

What stays the same: the allowance, the per-person caps, the meter (from the provider's `usage` token counts, or an estimate when it sends none), the estimates and the no-AI fallbacks. The provider bills you directly. The key is never logged, never sent to the browser, MCP or AI context, and only goes to `llm_base_url`. **Customize → AI** shows the active provider, model, key source and when the key was last set, read-only; the watsonx.ai model list there is also the fallback model.

### The AI project behind Ask

Every watsonx.ai call runs in a watsonx.ai project. The deploy makes one (`<prefix>-<id>-watsonx`) and Workplane looks after it. **Customize → AI → Team AI assistant → AI project** shows Admins whether it's there, opens it in watsonx, and deletes it. An undeploy tries to delete it too, but [it can stay](undeploy.md#the-ai-project); it costs nothing by itself. **Add me as an Admin** adds the signed-in Admin to it in watsonx; removing someone from Workplane doesn't remove them there. If the project was deleted, Ask says so: change the hidden input `renew_ai_project` to any new value and deploy to get a new one. [If Workplane can't delete it](undeploy.md#delete-an-ai-project-the-studio-cant-delete), an Admin of the project can.

### Ask about a file

Paste a log, drop a file onto the Ask box, or use the paperclip: up to 3 text files a question (`.log .txt .tf .tfvars .json .yaml .yml .md .csv`, 200 KB each). A long paste becomes an attachment on its own ("Pasted text.txt"). Each file shows as a chip with its size and a remove button.

- **Secrets are masked before the model sees anything:** IBM Cloud, GitHub, AWS, OpenAI and Slack keys, Workplane and Clubhouse keys, bearer tokens and JWTs, passwords and keys in `key=value`, `key: value` and JSON, private key blocks and passwords in connection strings (patterns aligned with detect-secrets). Ask tells you, e.g. "Masked 2 secrets".
- **Long files are trimmed:** the first and last lines, every error or warning line with two lines of context, and for Terraform plans the summary and each changed resource. Ask says "Trimmed deploy.log to 300 of 5,000 lines".
- **Token check before sending:** chips show each file's estimated tokens and the question's total against what you have left this month; a question that wouldn't fit is refused before any model call. Works with watsonx.ai and an external provider. With Ask off, attachments are refused (they need AI).
- **Never stored:** files are read in memory for that one request. They aren't written to the bucket, the repo, Activity, the audit log or the logs, and aren't sent again with later questions; the monthly usage record keeps only a count and total size.
- **Off switch:** Customize → AI → *Let people attach text files*, `assistant.attachments` in console.json, or `fleet_policy` (which can also lock it). On by default. MCP is unaffected.

### Mention things with @

Type **@** in the Ask box for a list of what Workplane already has loaded: **Projects**, their **Outputs** (never sensitive ones), **Apps**, **People**, **Shortcuts** and **Team catalog** items, five per group, recent and most-used first. Nothing is looked up while you type. Skills stay under **/**.

- **Enter or click** adds a mention: an `@name` token in your question and a chip under the box. Its safe details go to the assistant with that one question; the server looks each one up in what you can see (members never get hidden apps or Admin-only shortcuts) and describes people by name and role only, never by email.
- **Each row's button** acts without adding a mention: **Details** (project), **Copy** (output, with "Copied <name>" next to the box), **Open** (app, shortcut, catalog item) or **View** (person). Tab or Right arrow reaches it; Shift+Tab or Left arrow goes back.
- **Chips:** in the box, a chip opens a small menu with its action and **Remove** (long-press on touch); in a sent question, clicking a chip runs its action. A mention is one unit in the text: Backspace after it selects it, a second Backspace removes it, arrows jump over it, and editing over it removes it whole.

### Cards in Ask and on Home

Ask a question about your projects, deploys, changes, notices, timers, templates or AI allowance, and the answer can come with a live card: a list, a table, a chart or one number. Workplane fills in every figure from what you're allowed to see. Anything else, such as what a project costs, is answered in words.

- **Without AI, at once and with no tokens:** Workplane picks the card itself when the whole question is one it knows, such as "Which projects failed in us-south?". That covers:
  - how your projects are doing, and which or how many failed, need attention or are healthy, in one region too
  - deploys in progress that were started in Workplane
  - what changed, which timers are ending, the team catalog and its updates, and the AI allowance left
  - who owns a project you name, and its outputs, in words
- **With AI:** every other question goes to the AI model, including one that asks for more ("which projects failed and why?"), mentions someone with `@`, comes with a file, or only makes sense after what was said before ("what happened?"). The model may propose a card. Workplane checks it, drops a region you didn't mention and fills in the figures. This uses tokens from your allowance.

- **Change it:** "only us-south" or "as a chart" changes the card on screen.
- **Keep it:** **Add to my Home** puts it under Ask on your Home as a chip, such as "3 failed deploys". Select the chip to see the whole card. Admins can also choose **Add to everyone's Home**.
- **Choose cards** (`/choose-cards`) pins cards and adds your own, with or without AI. Admins also switch cards on or off there.
- **`/make-a-card`** drafts a card from plain words and shows a preview. Nothing is saved until you choose to.

When part of the data can't be read, a card says **Unknown**, never that all is well. An Admin can mark a card for Admins only; members don't see it or its name. With a [team repo](#configuration-as-code-github), each card is a file, `cards/<name>.json`.

### Keyboard and skills in Ask

- Press **/** anywhere outside a text field (with no panel open) to jump to the Ask box and pick a team skill; the page scrolls only when the box is off screen (instantly under reduced motion).
- A skill button runs the skill at once. A skill that needs input first (rough notes for *Format a team note*, or required `inputs:` in its SKILL.md) opens Ask with its question; your next message, or an attached file, runs it.
- If Workplane can't be reached, Ask retries once quietly, then shows "Couldn't reach Workplane. Check your connection and try again." with **Retry**. IBM Cloud errors keep their own message, and Admins can open the details.

watsonx Orchestrate's AI gateway isn't offered as a provider: its public API reference documents bearer tokens from a user's IAM API key, not trusted profiles, and its chat completion response has no token counts, so Workplane couldn't call it without a stored key or meter it.

## Choose a variation

All three cost $0 on free plans, in a **Pay-As-You-Go (or Subscription) account**: they run on Code Engine, which [IBM doesn't offer on Lite or trial accounts](https://cloud.ibm.com/docs/codeengine?topic=codeengine-fun-tutorial).

| Variation | What it sets up |
| --- | --- |
| **Quickstart** (`quickstart`) | Everything above: a scale-to-zero Code Engine app, passkey sign-in, `Users` and `Admins` access groups (named after the team with a short unique suffix, such as `Workplane - Users (a1b2)`, so one account can hold more than one console), a team catalog, reused Lite Object Storage and watsonx.ai instances, and a context-based restriction so only your Code Engine project, Schematics and optional admin IPs can reach the console's storage (`cbr_enforcement_mode = "enabled"`; set `disabled` if the deployer lacks the account-level role). |
| **Company SSO and Network Guardrails** (`sso-cbr`) | Everything in Quickstart, plus company sign-in (SAML 2.0) through App ID (`signin_method` preset to `app-id`). IBM bills App ID separately and it may not be free: check IBM's current App ID price. The instance exists even before you add your identity provider. |
| **Demo (sample content, 24-hour self-destruct)** (`demo`) | Everything in Quickstart, ready to show in a borrowed or used account: Demo mode on, the two [starter templates](#starter-templates) in the team catalog (One click deploy, self-destruct allowed), the network rule off (borrowed accounts often lack the role), teardown on with a 24-hour default timer, 72 hours at most and no Never, and an optional `orchestrate_instance_crn`. `console_keep_warm` stays off ($0), so open Workplane a minute before a live Orchestrate demo. Script: [demo-script.md](demo-script.md). |

### Resource groups

| Variation | Default (`resource_group_mode`) |
| --- | --- |
| Quickstart | `default`: the account's default resource group. |
| Company SSO and Network Guardrails, Demo | `dedicated`: a new `<prefix>-workplane-<id>` group. |

The Users and Admins access groups, the trusted profile's Projects access and the projects people start from the team catalog are all scoped to that group. To use a group you already have, set `existing_resource_group_name`; it wins over the mode. If the account allows only one group, `dedicated` falls back to the default group and the `resource_group_note` output (and a plan warning) says so.

Existing deployments never move. Workplane looks for a group this configuration already made (`<prefix>-<id>-rg` from earlier versions, or `<prefix>-workplane-<id>`) and keeps using it whatever the mode, under its old name. So upgrading a Quickstart configuration that has its own group changes nothing, and a dedicated group is opt-in for existing configurations: a Quickstart configuration on the default group moves only if someone sets `resource_group_mode = "dedicated"`. Moving a running Workplane between groups replaces its resources, so export the team repo (or Customize settings) first.

## Connect your AI coding agents

**Work with AI** has three tabs: **Skills** (Team | Starter inside), **Connect** and **Access (N)**.

**Connect** asks "How do you want to connect?" and offers every way in one picker, in two groups:

- **Sign in (recommended):** Claude Code (copy `claude mcp add --transport http workplane <console URL>/mcp`), Cursor (**Add to Cursor**, Cursor's MCP install link `cursor://anysphere.cursor-deeplink/mcp/install?name=workplane&config=<base64 of {"url": "<console URL>/mcp"}>`), VS Code (**Add to VS Code**, `vscode:mcp/install?<URL-encoded {"name":"workplane","type":"http","url":"<console URL>/mcp"}>`), IBM Bob (a copyable `.bob/mcp.json` with server `workplane`, `type: streamable-http` and the URL, no key: save it as `.bob/mcp.json` in your project) and any other MCP client (copy the URL, Streamable HTTP).
- **Use a key:** watsonx Orchestrate (guided steps and a key made at once, see [below](#watsonx-orchestrate)), CI / scripts and a client that can't sign in (a key made at once, with the `WORKPLANE_MCP_TOKEN` note). Write access shows inline only where an Admin's policy allows it.

Sign in when your agent asks: the agent opens your browser, you sign in to Workplane as usual (passkey, App ID or company SSO) and approve it on a consent screen that names the app, where it will send you back, and what it asks for: `mcp:read`, plus `mcp:write` only when an Admin turned on [agent actions](#agent-actions-governed-writes) and you may create write keys. There's no key to copy or store. While Connect is open it checks every 3 seconds, for up to 10 minutes, for a new sign-in or key use by you: "Waiting for your agent…" turns into "Connected ✓ <client>, just now" with **See it in Access**. The **Agent Kit** (skills and docs as files) is a small download under the picker.

**Keys made for you.** A key way creates its key at once with safe defaults: read-only, 7 days, named after the client and the date (for example "watsonx Orchestrate · 14 Dec 2026"). It's shown once with **Copy**; there's no separate Create step. At a key limit, Workplane offers to replace your oldest unused key (`POST /api/mcp-tokens` with `replaceOldestUnused: true`; the error says which key, `code: "key_cap"`), and the replacement is audited.

**Access (N)** lists everything that can reach Workplane over MCP in one list: signed-in agents and keys together. Each row shows the client, a **Signed in** or **Key** badge, the owner, read-only or write, last active and expiry, with **Revoke** (and **Regenerate** for keys). Filters: **Everyone / Mine** (Admins) and **All / Signed-in agents / Keys**. Admins see the policy at the top (agent sign-in, member keys, agent writes) with a link to Customize → AI. **Manage team → Connected agents** shows the count and links here rather than repeating the controls. Old deep links (`connect`, `connected`, `keys`, `tokens`) open the matching tab. In `DEMO_MODE` Connect previews the sign-in path.

How it works (MCP authorization, spec 2025-06-18): `/mcp` answers `401` with `WWW-Authenticate: Bearer resource_metadata="<console URL>/.well-known/oauth-protected-resource"`; the Protected Resource Metadata names Workplane as its authorization server (`/.well-known/oauth-authorization-server`). Clients register themselves (RFC 7591 dynamic client registration; public clients only, redirect URIs on loopback `http://127.0.0.1`, `localhost` or `[::1]`, any port, `https`, or an RFC 8252 private-use scheme: reverse-DNS such as `com.example.agent:/callback`, or the allowlisted `cursor://` and `vscode://` (`vscode-insiders://`) that Cursor and Visual Studio Code use; never `javascript:`, `data:`, `file:` or a bare scheme without a dot; redirect URIs must match exactly, except a loopback port), then use the authorization code flow with PKCE (`S256` only) and a `resource` bound to this Workplane's `/mcp`. Access tokens are opaque and last an hour; refresh tokens rotate on every use, and reusing an old one revokes the sign-in. Both are stored as SHA-256 hashes with the MCP keys, so each sign-in shows in **Work with AI → Access** (badge Signed in) with **Revoke**, counts toward the 25 active keys (up to 5 sign-ins per person; connecting the same app again replaces its earlier sign-in), stops when its owner leaves the team, and is audited. A sign-in lasts up to `mcp.oauthMaxSessionDays` (default 30, at most 7 with write access); then the agent signs in again. Registration and token requests are rate-limited. The consent page names where the code goes ("the cursor app on this computer"). Connect has one picker with each way's one action; clients show by product name with a Carbon icon in Access and Activity, mapped from MCP `clientInfo.name`, the OAuth `client_name` or the key label. Vendor logos aren't shown: none of the vendors' brand guidelines allows that use without approval (see `team-console-app/public/icons/NOTICE.md`).

**Static keys (Connect → Use a key).** For watsonx Orchestrate, CI jobs and agents without OAuth. The key is shown once and copied on its own (**Copy key — store it as WORKPLANE_MCP_TOKEN**); the setup prompt, `AGENTS.md`, the curl lines and the Agent Kit's `mcp.json` refer to `${WORKPLANE_MCP_TOKEN}` and never hold the key. Where to keep it: `export WORKPLANE_MCP_TOKEN=tc_mcp_…` in your shell profile or a git-ignored `.env`; Claude Code expands `"Authorization": "Bearer ${WORKPLANE_MCP_TOKEN}"` in `.mcp.json`; Cursor (`.cursor/mcp.json`) and IBM Bob (`.bob/mcp.json`) use `${env:WORKPLANE_MCP_TOKEN}`. watsonx Orchestrate is the exception: it keeps the raw key in its own encrypted connection field.

1. **Create a key** in **Work with AI → Connect → Use a key**. MCP tokens (`tc_mcp_…`) are read-only (unless an Admin turned on [agent actions](#agent-actions-governed-writes) and you choose a write key) and only a SHA-256 hash is stored. Admins create keys that last 7, 30 or 90 days. With `mcp_user_tokens_enabled` on (the default; Admins can switch it in Customize → AI), every signed-in member can also create up to 2 personal keys of 7 or 30 days, see and revoke only their own, and loses them automatically when removed from the team. At most 25 keys are active at once; the Team panel lists connected agents with their last use. Lost a key? Keys are stored hashed, so they can't be shown again: **Regenerate** on a key (Work with AI → Access) issues a replacement with the same name, access and expiry choice, revokes the old key and shows the new key once. Put it in `WORKPLANE_MCP_TOKEN` (the prompt doesn't change); any agent using the old key stops working until then. OAuth sign-ins have no Regenerate: revoke them, or sign in again from the agent. Members can regenerate only their own keys; write keys still need agent actions on. Both the revoke and the new key appear in Activity.
2. **Download the Agent Kit,** or copy the MCP config. The kit (`team-console-agent-kit.zip`) contains:
   - `AGENTS.md`: a personalised guide with your team notes and guardrails;
   - `DESIGN.md`: the console's design tokens;
   - `WORKSPACE.md`: a snapshot of projects, outputs and status, made when you download it;
   - `mcp.json` (server `workplane`, header `Authorization: Bearer ${WORKPLANE_MCP_TOKEN}`);
   - every enabled team skill under `skills/`.
3. **Point your agent at** `POST <console URL>/mcp` with `Authorization: Bearer ${WORKPLANE_MCP_TOKEN}` (`"type": "streamable-http"`).

A token (static key or OAuth access token) can only call `/mcp`, `/api/docs/*`, `/api/agent-kit.zip` and `/api/skills/bundle.zip`. Every other route returns `403`, and browsers on other origins are refused. Keys and sign-ins are read-only by default: agents read the team's context and change nothing. A write key can make governed changes only when an Admin turns on [agent actions](#agent-actions-governed-writes), and only within its owner's permissions and each action's Allowed / Needs approval / Off rule. What an agent reads follows its owner, over `/mcp` and on the REST agent routes alike (`/api/docs/*`, the Agent Kit and the skills bundle): a member's key or sign-in gets the member view of `team://config`, `list_team_apps_and_shortcuts` and the docs (no excluded apps, Admin-only shortcuts, Admin-only skills or Admin settings), an Admin's key also sees Admin settings, and the shared deploy-time Orchestrate key gets the member view. No answer carries a secret, and with **projects** out of scope, `get_urgent_status`, `team://status` and `team://config` leave out project alerts, names and pinned outputs. Links in `team://docs/*` use the Workplane's own URL (`PUBLIC_BASE_URL`, else the address the request came in on).

**Admin controls** (Customize → AI, each one can be set or locked by the Platform Team's `fleet_policy`):

- **Let coding agents sign in with OAuth** (`mcp.oauthEnabled`, on by default) and **Sign-in lasts (days)** (`mcp.oauthMaxSessionDays`, 1 to 90, default 30). Off, the OAuth metadata and endpoints answer `404`, `/mcp`'s `401` no longer points at them, and existing sign-ins stop working at once; static keys are unaffected. Members can sign in only while member self-service keys (`mcp.userTokens`) are on.
- **Turn on the Workplane MCP server** (`mcp.enabled`, on by default). Off, `/mcp` answers `503` with `{"error": "The Workplane MCP server is turned off…", "code": "mcp_disabled"}`.
- **What agents may read** (`mcp.scope.projects`, `mcp.scope.notes`, `mcp.scope.skills`, `mcp.scope.diagrams`, all on by default). A scope that's off drops its tools and resources from `tools/list` and `resources/list`, a direct call says an Admin turned it off, and `AGENTS.md` and `WORKSPACE.md` served over MCP leave it out. Diagrams off removes every `diagrams` field from projects and the catalog.
- **Model for Ask** (`assistant.model`): one of the watsonx.ai models the deployment allows (the supported list plus the deployment's `watsonx_ai_model_id`). It's read-only when the Platform Team locked it.

**Protocol.** Streamable HTTP, stateless: `POST /mcp` carries every request; `GET` answers `405` (no server-initiated stream) and `DELETE` ends the session with `204`. `initialize` agrees on MCP `2025-11-25`, `2025-06-18`, `2025-03-26` or `2024-11-05` (the client's version when supported, otherwise the newest) and returns an `Mcp-Session-Id` header; later requests may send it and `MCP-Protocol-Version` (an unsupported version gets `400`). Replies are JSON with a `Content-Length`, or one `text/event-stream` message when the client accepts only SSE; notifications get `202` with an empty body. The key can also arrive as `X-API-Key`. Tested against the official Python SDK (`mcp` 1.8 to 2.3, which watsonx Orchestrate's client is built on), including the 2.x `auto` mode that first probes `server/discover` at protocol `2026-07-28`: that probe gets `400` listing the supported versions, and the SDK falls back to `initialize` straight away. Each `/mcp` request writes one log line (method, JSON-RPC methods, status, time, whether the reply finished, `Accept`, protocol version, client name; never the key or body), so a stalled client can be traced in the Code Engine logs.

**Agent calls in Activity.** Every `tools/call` is logged with the tool, the key's owner and name, the client name, and Orchestrate's `traceparent`, `agent_id` and `tenant_id` headers when sent. Everyone sees them in **Activity**, in the same list as people's changes (see [Activity for everyone](#activity-for-everyone)): an agent's write actions are ordinary rows with the Agent badge and "via <agent> for <owner>", and its read-only calls fold into one row per agent per hour ("Claude Code read 12 items", expandable to each call). A filter switches between All, People and Agents. Calls are stored apart from Admin changes (last 500 calls, 30 days), so busy agents never push changes out of Activity.

### Activity for everyone

Activity is open to every member, not just Admins (`GET /api/activity`). Members see the team's work: projects and deploys, notes, skills, catalog, broadcasts, apps and shortcuts, and agent actions and connections with their label, owner, access, client, expiry and last use. Hidden from members: other people's key prefixes (`tc_mcp_…`; owners and Admins still see them), sign-in and session events, Admin internals (fleet policy, deployment inputs, AI allowance requests) and rollback (Undo stays with Admins). Admins can restrict Activity to Admins with **Show Activity to everyone** in **Customize → Content & layout → Activity**, or the Platform Team with the fleet key `activity.adminsOnly` (default off).

**Choose what members see.** Under that switch, **What members see** lists the types of activity, all ticked by default: Projects and deploys; Apps, shortcuts and look; Team notes and broadcasts; Skills and AI; Team catalog; People and access; Agent activity; and Repo and other settings. Untick one to hide it from members (`activity.hiddenTypes` in `console.json`, for example `["people", "agents"]`; the Platform Team can set and lock it with the fleet key of the same name).

- It only hides. What members never see stays hidden whatever is ticked, and Admins still see everything.
- People always see their own actions, including what their own agents did.
- A change that fits two types shows only when both do: a project an agent started needs Projects and deploys, and Agent activity. Repo syncs, rollbacks and failed imports are Repo and other settings plus whatever they name, such as the skill whose file failed. Changes Workplane can't place, such as a commit someone wrote on GitHub, are hidden as soon as any type is.
- It applies wherever members read Activity: the panel (which says that some types are hidden), **Catch me up** and its count of changes since the last visit, Ask, and `WORKSPACE.md`.
- **Members' agents read what the member sees.** Over MCP, `get_recent_activity` and the docs follow the same types and the member's own actions, without emails or key prefixes and within the Admin's MCP scope; with Activity for Admins only, they answer that it's unavailable. Keys owned by an Admin read the team-wide changes as before. Keys with no owner (the one made for watsonx Orchestrate at deploy, and the shared `MCP_API_TOKEN`) also keep the team-wide changes they always read, minus the types hidden from members; the Admins only switch doesn't change them.

### watsonx Orchestrate

Add Workplane to your watsonx Orchestrate agents as a remote MCP server. Orchestrate uses a static key, which you paste into Orchestrate's own connection field:

1. In Workplane, open **Work with AI → Connect** and pick **watsonx Orchestrate**: a 7-day read-only key is made at once and shown with the URL and three short steps. With agent actions on, **Use a write key instead** makes a 7-day write key that acts for you, within your own permissions and each action's Allowed / Needs approval / Off rule; with agent actions off the option is disabled and says why. Copy the URL and the key, then **Test connection**: Workplane calls its own `/mcp` the way Orchestrate does (`initialize`, then `tools/list`) and shows the latency and tool count.
2. In Orchestrate, open **Manage → Connections → Add new connection**: name `workplane`, type **Bearer Token**, Team credentials, the key for Draft and Live.
3. Open your agent → **Toolset → Add tool → MCP server → Add MCP server → Remote MCP server**: the URL, transport **Streamable HTTP**, connection `workplane`; import all tools.

With the ADK instead: `orchestrate toolkits add --kind mcp --name workplane --description "Workplane (read-only)" --url <console URL>/mcp --transport streamable_http --tools "*" --app-id workplane`.

Orchestrate gives a server 30 seconds to list its tools. Workplane scales to zero, so a cold start can take 10–30 seconds: run **Test connection** just before importing, or set `console_keep_warm` (paid, see below). Every deploy also wakes Workplane once. The MCP switch, scopes and fleet policy apply to Orchestrate like any agent.

**Registered for you at deploy (optional).** With `orchestrate_instance_crn` set and `auto_register_orchestrate = true` (the default in the Demo flavor; off in Quickstart and sso-cbr), the deploy does steps 2 and 3 for you, after waking Workplane (best effort: it uses the same API calls as IBM's watsonx Orchestrate ADK and may change while the MCP gateway is in preview):

- Terraform generates a dedicated read-only key and passes it to Workplane in the Code Engine secret. Workplane stores only its hash, as the MCP key **watsonx Orchestrate (deploy)** (90 days). It shows in the MCP keys list, can be revoked, and **Regenerate prompt** works (paste the new key into the connection's Draft and Live credentials). Each release update rotates it and revokes the previous one; a key you revoked is never brought back.
- `modules/team-console-core/scripts/orchestrate-register.sh` replays the ADK's calls against `https://api.<region>.watson-orchestrate.cloud.ibm.com/instances/<instance id>/v1/orchestrate` (region and id from the CRN): it creates or updates the connection `workplane` (Team credentials, Bearer token, the key for Draft and Live) and replaces the remote MCP toolkit `workplane` (Streamable HTTP, `<console URL>/mcp`, all tools).
- It authenticates as the deployer (a fresh IAM token from `IC_API_KEY` in Schematics, otherwise the plan's token), so Workplane's own trusted profile gets no Orchestrate role. The deployer needs a service role that can manage connections and tools on that instance (Manager, or the instance's admin).
- Orchestrate's MCP gateway is a preview feature. A failed registration never fails the deploy: the log shows `watsonx Orchestrate registration: failed (<step>: HTTP <code>)` and these guided steps. The `orchestrate_registration_status` output says whether it was attempted.

**Guided fallback:** create a key in Workplane (step 1), then in Orchestrate open **Manage → Connections**, add or open `workplane`, set **Draft** and **Live** to **Team credentials**, type **Bearer token**, and paste the key. Then add the server under **AI gateway → MCP servers** or your agent's **Toolset → Add tool → MCP server → Remote MCP server** (URL, Streamable HTTP, connection `workplane`). If Orchestrate says **"error fetching credentials"** (a known preview issue), the connection's Live environment has no Team credentials: set them as above and import again. After deleting the toolkit, re-adding it under the same name can return `409 Gateway name already exists` for a few minutes; wait and retry.

**The deploy key stays read-only and lasts 365 days.** Manage team → Connected agents shows when it expires and warns a month ahead; a release update issues a fresh key and registers it again, or **Regenerate prompt** in MCP keys and paste the new key into the Orchestrate connection.

**With write access (optional).** `orchestrate_write_access = true` (default false, hidden in every flavor; fleet key `orchestrate.writeAccess`) doesn't give the deploy key write access. Instead Connected agents asks an Admin to create a 7-day write key in **Connect your agent → watsonx Orchestrate** and paste it into the Orchestrate connection; it acts for that person, governed and audited. Why not rotate a deploy write key automatically? Workplane would have to update Orchestrate's stored credential itself, which needs an Orchestrate role on Workplane's own trusted profile. The deploy uses the deployer's access instead and Workplane's identity gets no Orchestrate role, so a short-lived write key that Workplane can't rotate would silently stop after 7 days. A read-only deploy key plus a person-created write key is the safer choice. A deploy write key from release 2.6 is downgraded to read-only at the next start.

Optional inputs: `orchestrate_instance_crn` makes the watsonx Orchestrate app tile (when its link is unchanged) open Orchestrate in your instance's region, and **Open Orchestrate** go to your instance's IBM Cloud page. Workplane never creates the instance; it changes it only when `auto_register_orchestrate` is on. `console_keep_warm` keeps one instance running (leaves the Code Engine free tier: roughly US$20–25 a month at list price; default off).

**IBM product tiles open the product, in your region.** The watsonx tiles go straight to each product's web app on the regional host for the deployment's `region` (unchanged tiles only; a link an Admin edited is kept): watsonx.ai `https://<host>/wx/home?context=wx` and watsonx.governance `https://<host>/wx/home`, where `<host>` is `dataplatform.cloud.ibm.com` (Dallas), `eu-de.` / `eu-gb.` / `jp-tok.dataplatform.cloud.ibm.com` or `au-syd.` / `ca-tor.dai.cloud.ibm.com`; watsonx Orchestrate `https://<region>.watson-orchestrate.cloud.ibm.com/` (the instance's region when `orchestrate_instance_crn` is set); watsonx.data `https://<region>.lakehouse.cloud.ibm.com/`. A region a product doesn't run in uses its Dallas (`us-south`) host. watsonx Code Assistant is used from IDE extensions and has no documented web app, so its tile opens its IBM Cloud docs. Resolution lives in `team-console-app/src/appLinks.js`.

### MCP tools

| Tool | Use it to |
| --- | --- |
| `list_projects_and_exports` | List the team's projects with region, status, config count, owner (display name) and key outputs (and `expiresAt` for projects on a self-destruct timer) |
| `get_project_outputs` | Read every output of one project, by ID or name |
| `get_project_resources` | See what one project deployed: each configuration's state, last deploy result and when it last changed, needs-attention items and resources (type, name, CRN, region, status) |
| `get_project_architecture` | Get a project's live architecture: resources in function lanes, what depends on what, drift and incident flags, a Mermaid flowchart, a text alternative and the team's diagram style. Never includes attribute values. Off when an Admin turns off architecture diagrams for MCP |
| `get_recent_activity` | Read recent team changes, newest first (`limit`, `since`): deploys, config edits, repo syncs, broadcasts, skill and notes changes; no emails. A member's key reads what that member sees in [Activity](#activity-for-everyone) |
| `get_ibm_cloud_status` | Read IBM Cloud incidents, degradations and maintenance, with the ones that may affect your projects first (cached; `ageSeconds` says how old) |
| `list_team_catalog` | List the team catalog offerings and curated IBM deployable architectures, each with `source` (`ibm`, `community` or `custom`) and `oneClick` (deploys with zero inputs). With `includeCostEstimates`, up to 20 templates also get a short summary of the publisher's cost estimate |
| `list_team_apps_and_shortcuts` | List the team's apps and shortcuts |
| `list_team_skills` / `get_team_skill` | List team skills, or read one skill's instructions |
| `get_team_notes` | Read the shared team notes |
| `get_urgent_status` | Read the status pulse: urgent, needs attention, and healthy, plus the Admin's broadcast banner when it's shared with AI and IBM Cloud notices matched to the services and regions your team uses (`ibmCloud.notices`, each with `matched: true/false` and what it affects; `otherCount` for the rest) |
| `get_team_repo` | See the linked GitHub repo, branch, folder, sync mode, last applied commit and pull requests waiting for review |
| `list_config_history` | List recent commits to the configuration folder |

### Agent actions (governed writes)

Off by default. An Admin turns them on in **Customize → AI → Agent actions** (`agents.writeEnabled`), then sets each action to **Allowed**, **Needs approval** or **Off**. **All agents read-only** (`agents.readOnly`) is the kill switch. Every value is a console.json setting in the `ai` category (an everyday edit) and can be defaulted or locked with `fleet_policy` (`agents.writeEnabled`, `agents.readOnly`, `agents.actions.<action>`).

- **Write keys.** In **Work with AI → Connect**, once actions are on, a person can create a write key (key type *Write*): it lasts 1 or 7 days, is owned by that person and labelled per agent, at most 2 per person, and shows a **Write** tag in the key list (revocable like any key). Read-only keys are unchanged. Neither kind can call `/api/*`.
- **Never more than the owner.** Each tool calls the same server function as the matching UI action, as the key's owner with the role they have now (a demoted Admin's key loses Admin actions at once; a removed member's key stops). Notes follow `notesMode`, pins and notes follow repo governance, broadcasts need an Admin-owned key. Write tools appear in `tools/list` only when the key may use them. Each key may make 6 writes a minute and 60 an hour.
- **Approval queue.** *Needs approval* returns `pending_approval` with a `requestId`. Admins see the request in status pulse and in **agent requests** (also opened from Customize), and approve or deny it there; approving applies it as the owner through the same code path, under the rules in force at that moment: if agent actions, the action itself or the owner's Admin role were turned off since the agent asked, Approve is refused with the reason and the request keeps waiting until the action is back on or someone denies it. The owner sees their agent's requests in status pulse; the agent checks with `get_agent_request`. A request expires after 7 days or when the key (or sign-in) that asked expires, whichever is sooner, and at once when that key is revoked or replaced; the queue and `get_agent_request` say which (`expiredReason`, `statusMessage`).
- **Audit and undo.** Every agent action is in Activity with an **Agent** badge (person, agent label, client, `traceparent`, Orchestrate `agent_id`/`tenant_id`, approver) and a record of before and after. **Undo** (in agent requests; Admins or the key owner) reverses notes, pins, broadcasts, app order and timer extensions, if nothing changed since.
- **Every UI write is mapped.** A test fails when a mutating `/api` route is neither the UI side of an agent tool nor in the explicit people-only list (`src/agentActions.js`).

| Tool | Does | Default |
| --- | --- | --- |
| `extend_self_destruct` | Extend a project's timer by 24 hours (project owner or Admin) | Needs approval |
| `start_project_from_team_catalog` | Start a project from a team catalog template, timer policy applied | Needs approval |
| `add_team_note` | Append Markdown to team notes | Needs approval |
| `propose_skill` | Propose a team skill: always a pull request with a repo, otherwise an Admin approves | Needs approval |
| `pin_project_output` | Pin or unpin a project output | Allowed |
| `reorder_apps` | Reorder the owner's own Apps grid | Allowed |
| `post_broadcast` / `clear_broadcast` | Post or clear the broadcast banner (Admin-owned keys only) | Off |
| `get_agent_request` | Check a request this key created | Always (write keys) |

**One picture for people and agents.** Ask, team skills, `AGENTS.md`, `WORKSPACE.md` and the MCP tools read the same workspace context: apps and shortcuts, projects with deployed resources and last deploys, status pulse, IBM Cloud status (marked with its cache age), recent team changes, the team catalog (with One click), team notes, team skills, broadcasts shared with AI, fleet policy locks and the config repo. Each section is capped to stay within the watsonx.ai Lite allowance, a skill gets only the sections its `## Uses` list names (for example "deployed resources", "IBM Cloud status", "recent team changes"), and anything Workplane can't reach shows as "unavailable" rather than guessed. Sensitive outputs stay masked, emails and tokens never appear, members and MCP tokens see only team-wide Activity entries, and the MCP scope switches apply to all of it.

**MCP resources:**
- `team://docs/AGENTS.md`, `team://docs/DESIGN.md` and `team://docs/WORKSPACE.md`;
- `team://config`, `team://projects`, `team://status` (live status pulse) and `team://notes`;
- `team://skills/<name>`, one skill's instructions.

**MCP prompts:** every enabled team skill that members can see (Admin-only skills excepted) is also a prompt in `prompts/list` and `prompts/get`, named after the skill and described by its `description`, so clients such as watsonx Orchestrate can offer it directly. Arguments come from the skill's optional `inputs:` frontmatter (`name`, `description`, `required`), plus `step` (run one step of a step-by-step skill) and an optional free-text `request`. `prompts/get` returns the same text agents read from `get_team_skill`, with the inputs filled in and a note for any area an Admin turned off for MCP; with `mcp.scope.skills` off there are no prompts.

**Also available:**
- a public discovery file at `GET <console URL>/.well-known/llms.txt`;
- the skills on their own at `GET /api/skills/bundle.zip`.

### Team skills

Shared `SKILL.md` instructions that every agent on the team follows. Admins manage them in **Work with AI → Skills**, which has two views, like the team catalog:

- **Team skills**: the team's own skills (from Workplane or the team repo). Turn each on or off, set its button text, read its frontmatter and instructions, and, with a repo connected, **Edit in GitHub**.
- **Starter skills**: the read-only templates that ship with Workplane (`default-skills/`). **+ Add to team** copies one into team skills (a governed change, so a pull request when the repo requires one), **Copy SKILL.md** copies it, and **Add in GitHub** opens a new file in the repo.

A new deploy starts with the starter skills in team skills, including two that work without AI:

- **Catch me up** (`catch-me-up`): a short brief of what changed since your last visit. Workplane keeps when each person last caught up; loading the page doesn't move it, only dismissing the "changes since your last visit" nudge, reading a brief, or a few minutes of active use. With Ask off or out of allowance it shows the plain list of changes from Activity, at no cost (members see team changes only, never Admin-only entries).
- **Format a team note** (`format-team-note`): tidies rough notes into a dated team notes entry with **Save to team notes**. Saving follows notes governance: it saves at once, or opens a pull request when the repo requires one for notes. With Ask unavailable it does a plain tidy-up (bullets, spacing, a dated heading, an **Actions** list for lines such as `action:` or `todo:`, secrets removed), at no cost.

**Step-by-step skills.** A skill that describes a sequence lists its steps in its frontmatter, and Ask runs it as a flow: one short answer per step with a **Step 2 of 4** indicator, **Back**, **Next** (named for the next step), **Copy**, and the step's own **Open in IBM Cloud** or Workplane link. Steps already shown are kept, so going back costs nothing; the flow lives in the chat and **New chat** ends it. Without AI, each step shows its own instructions at no cost (a step with `fallback: event_list` shows the change list). Agents get the same steps over MCP as a numbered `## Steps` section, and `list_team_skills` lists each skill's step titles. Connect a coding agent, Catch me up, Deploy our first project and Onboard a teammate ship as flows.

```yaml
steps:
  - title: Copy the setup prompt
    prompt: Open Work with AI and copy the setup prompt for your agent.
    open: work-with-ai          # or mcp-tokens, new-project, notes
  - title: Check the outputs
    prompt: Open the project in IBM Cloud Projects and copy the app URL.
    link: https://cloud.ibm.com/projects
    link_label: Open IBM Cloud Projects
```

Each step needs a `title` (60 characters) and a `prompt` (600; write it as an instruction the person can follow, Ask tailors it to the workspace); `instructions` overrides the no-AI text. A skill has 2 to 8 steps.

**Skill order.** Admins drag skills, or use **Move up** and **Move down**, in **Work with AI → Skills**. The order is the team's default everywhere: Ask's buttons, the `/` menu and MCP's `list_team_skills`. It saves at once and syncs to the team repo as `skillOrder` in `console.json`; the Platform Team can lock it with `fleet_policy` (`skillOrder`). In the skill editor, **Save skill** and **Cancel** sit under the editor and **Delete skill** at the far right asks for a second click.

Every skill answers in the same shape, so replies are quick to scan and easy to paste: a **bold headline**, at most three short sections (bullets, or a small table for projects and outputs), then numbered **Next steps**. The $0 fallbacks and demo replies use it too; the catch-me-up list adds a **Needs action** section for a broadcast or red and yellow status pulse items. Ask renders the Markdown (headings, lists, tables, code, links) without running any HTML, and **Copy as Markdown** copies a skill reply as-is.

#### Write a skill that answers well

The starter skills follow one layout that small models such as IBM Granite follow reliably. Copy it for your own skills:

```markdown
# <Title>

Purpose: <one line: what the answer gives the person>.

## Uses
- <workspace data the skill reads> (MCP `<tool>`)

## Output template
(a fenced Markdown block: bold headline, up to 3 ### sections, ### Next steps)

## Rules
- <4 to 10 short, imperative lines: copy names exactly, never invent IDs or URLs,
  write "Not in your workspace." when data is missing, stay under 150 words>

## Example
(one filled-in answer, in a fenced Markdown block)
```

When Ask runs a skill, it sends the workspace sections the skill mentions (projects, team catalog, repo, shortcuts) and a short format instruction, and leaves other skills' text out. Keep a skill under about 2,500 characters so the workspace still fits; Ask's brief answers stop at 400 tokens, and **More detail** keeps the template and adds a few bullets.

Optional frontmatter keys shape how Workplane shows a skill. Agents never see them: they're removed when a skill is served over MCP.

| Key | Values | Effect |
| --- | --- | --- |
| `button_label` | text, up to 40 characters | Button text in Ask (an Admin's button text in Workplane wins) |
| `show_in_chat_box` | `true` (default) or `false` | Show a button for the skill in Ask |
| `visibility` | `all` (default) or `admin` | `admin` hides the skill from members, from their Ask and from MCP |
| `starter` | `true` or `false` | Marks a skill that came from the starter set |
| `fallback_mode` | `hide` (default), `event_list` or `raw_cleanup` | What the skill does when Ask is off or out of allowance: hide its button, list recent changes, or tidy the text without AI |
| `home_card` | text | Reserved for a later release; accepted and ignored |
| `steps` | a list of steps (see above) | Runs the skill one step at a time in Ask; served to agents as a `## Steps` section |

## Configuration as code (GitHub)

Link a GitHub repo and the Workplane configuration lives in a folder there. Your team gets:
- **one place for AI context:** team notes and team skills sync with the repo, so agents and people read the same files;
- **instant everyday edits, reviewed governed changes:** apps, look, notes and pins save at once and reach the repo in the background, while team catalog, team skill content and rollbacks go through pull requests (your team picks the list);
- **Team catalog offerings listed in code:** the private team catalog follows `catalog.json`;
- **a full audit trail:** every change is a commit with an author;
- **rollback through version control:** restore any earlier version from **Customize → Repo**;
- **redeploy from code:** a new deployment pointed at the same repo comes up with the same setup.

### What's in the folder

The folder is `workplane/` by default. [`examples/workplane-repo/workplane/`](../examples/workplane-repo/workplane/) is a complete sample.

| File | What it holds |
| --- | --- |
| `console.json` | Title, brand (logo and colours), the apps with their visibility (`included`, `available`, `excluded`), order and optional use-case `categories` (`developer`, `ai-data`, `infra-ops`, `security`, `finops`, `admin`, `partner`), shortcuts, `aiMonthlyTokensPerPerson`, status pulse preferences (`ciAlerts`, `repoAlerts`), `pinnedOutputs`, `projectRepos` (project name or ID → `owner/name`) and an optional `governance` section (`prRequiredFor`) |
| `notes.md` | Team notes; the first `#` heading is the title |
| `skills/<name>/SKILL.md` | One folder per team skill, with `name`, `description` and `enabled` in the frontmatter (`enabled: false` keeps it as a template), plus the optional UI keys in [team skills](#team-skills) |
| `cards/<name>.json` | One file per [card](#cards-in-ask-and-on-home); `"enabled": false` switches it off. A folder that never had any leaves Workplane's cards alone |
| `catalog.json` | `offerings`: team catalog offerings, each `{ name, label, source, version, flavors?, repo?, ephemeral? }`. `ibmArchitectures`: IBM Cloud deployable architectures added from the console, each `{ id, name, label?, catalogId?, offeringId?, version?, team? }` (`team`: `defaults`, `hidden`, `locked`, `note`, `oneClick`). `prune`: see below |
| `README.md` | Written on export; explains the folder |

The files never hold secrets, tokens, member emails, AI usage or anyone's personal preferences. Team membership stays in the IAM access groups. Uploaded logos stay in the console; use an `https://` image URL to keep a logo in the repo.

Every read is validated against a schema (`team-console-app/src/repo/schemas.js`):
- every URL in `console.json` must be `https://`;
- each file can be at most 256 KB, and `skills/` can hold at most 200 files;
- catalog `source` URLs must be `https://` tarballs on `github.com` (`/archive/…` or `/releases/download/…`), on `codeload.github.com`, or on IBM Cloud (Object Storage or `*.cloud.ibm.com`).

If anything fails, Workplane applies nothing and keeps the last good configuration. The errors show in **Customize → Repo** and as a yellow item in the status pulse.

### Team catalog import

Adding an IBM Cloud catalog or community registry architecture to the team catalog makes it a real private offering, deployable and visible in the IBM Cloud console. No repo is needed.

- **One variation at a time.** **Add to team catalog** adds one variation (flavor). When a template has several, a small single-choice picker lists each with a short "Best for …" line (from the flavor's catalog description, or a curated line for our own products) and One click deploy / Free tags; the variation you were viewing, else the one click one, is preselected, and variations already added show **In team catalog ✓**. Each variation is its own tile, "<Template> — <Variation>", with its own team settings and **Update available**; **Add another variation** adds more later. Every variation of a template shares one private offering, each imported as its own flavor, and removing a tile keeps the offering while another variation still uses it. Multi-flavor entries added before this stay as they are (nothing is split or lost) and list the variations they include; remove one and re-add variations if you prefer separate tiles.
- **Background import.** Workplane imports the chosen version from the same source package the public version uses (its `tgz_url`), one call per flavor, with each flavor's working directory, through Catalog Management's public API: `POST /catalogs/{catalog_id}/import/offerings` for a new offering and `POST /catalogs/{catalog_id}/offerings/{offering_id}/version` for each more flavor or version. It reads the source with `GET /catalogs/{catalog_id}/offerings/{offering_id}`. Job state is saved on the team catalog entry, so a restart picks up where it left off, and a version already in the private offering is never imported twice.
- **Team settings** (⋯ → **Team settings**, Admins): input defaults, inputs hidden from members or locked, a team note, One click deploy (Automatic, On or Off) and the self-destruct timer. They're saved in Workplane at once and used for every deploy. Defaults and hidden inputs are then synced into the private version's configuration with `PUT /catalogs/{catalog_id}/offerings/{offering_id}` (the indicator shows **Synced to IBM Cloud**). Locks and the note stay in Workplane. Taking a setting off puts IBM Cloud's original value back. A sync IBM Cloud refuses is retried later.
- **Upstream updates.** Every 6 hours Workplane checks for a newer public version and shows **Update available: v…** on the tile. Admins review the change notices and an inputs diff (new, removed and changed defaults), then **Pull in** the version (team settings are kept, and the current version keeps deploying until the new one is ready) or **Stay on** the current version. Nothing changes on its own.
- **Governance.** Team settings and version updates are catalog changes: with a linked repo they open a pull request when your governance requires one (`catalog.json` stores `catalogId`, `offeringId`, `version` and `team` per architecture). Without a repo they're recorded in Activity, as are Retry and Finish import.
- **Where templates come from.** Workplane copies only from IBM's public catalog and the Community catalog. A curated template that isn't in the public catalog (Enterprise Vibes Clubhouse, for one) is looked up by name in the Community catalog. From there only ready versions (consumable or validated, not deprecated) are imported or offered as **Update available**. To use a template from a private catalog, an Admin adds it directly to the team catalog in Catalog Management.
- The trusted profile already has the Catalog Management Editor role it needs. Without a team catalog (a local run) entries stay Workplane-only, as before.

**Team catalog sync.** After each apply, Workplane imports any new offering or version from `catalog.json` into the deployment's private team catalog. It uses its own trusted profile, which already has `globalcatalog-collection` Editor. The sync only adds by default. To remove offerings that are no longer listed, set `"prune": true`; architectures added from the console's catalog picker are kept.

### What can be deployed

Workplane deploys through IBM Cloud Projects, so it starts **Terraform deployable architectures** only. Anything else in your private catalog is still listed, labeled with its type, with **Open in IBM Cloud catalog** instead of **Deploy**: deployable architecture stacks, Terraform modules and software, Helm charts, operators, virtual server images, and products whose type Catalog Management doesn't say. Stacks don't show in the IBM Cloud catalog and Community tabs, and an import of anything else is refused.

- **Version:** for each variation (flavor), Workplane uses the newest version that is **validated** or **consumable** and not deprecated. Drafts and prereleases are skipped. Its inputs, diagram and deployed version all come from that one version. With no ready version, the tile says why and has no Deploy.
- **Templates Workplane imports itself** are drafts in Catalog Management and deploy without validating them there: an entry added from the catalog picker at the version and variations it imported, and a `catalog.json` offering at exactly the version and `flavors` the file declares.
- **Same name:** if an entry has nothing imported (its import failed or never finished) and the private catalog has a ready offering with that name, the offering is shown instead, with the entry's team settings.
- **On the server too:** starting a project (the form, **Deploy** or the MCP tool) is refused with the reason, before a project is created. Agents see `productType`, `deployable` and `deployReason` in `list_team_catalog`.
- **Existing projects** keep deploying whatever happens to their version or to `catalog.json` later. **Deploy** is refused only when the project uses another type of product.
- **In the IBM Cloud console,** the private team catalog shows only the products added to it. Its filter leaves out IBM Cloud's public products (`catalog_filters.include_all = false`).

### Connect a repo

1. **Create a fine-grained GitHub token** for the one repo, with **Contents: read and write** and **Pull requests: read and write**. Skip this for a public repo you only want to read.
2. **Set the hidden inputs** in the project configuration in IBM Cloud Projects, then **Validate** and **Deploy**:

   | Input | Default | What it does |
   | --- | --- | --- |
   | `team_repo` | `""` | The repo, as `owner/name` |
   | `team_repo_branch` | `"main"` | The branch Workplane reads |
   | `team_repo_path` | `"workplane"` | The folder in the repo |
   | `github_token` | `""` | The token. It's sensitive, kept in the Code Engine secret, and never sent to the browser or logged |
   | `repo_sync_mode` | `"pull-request"` | `pull-request` (governed changes by pull request), `direct` (no pull requests) or `read-only`. See [Sync modes](#sync-modes) |

3. **Add the webhook.** In the repo: **Settings → Webhooks → Add webhook**:
   - **Payload URL:** the `repo_webhook_url` output (`<console URL>/hooks/github`);
   - **Content type:** `application/json`;
   - **Secret:** the `repo_webhook_secret` output (Projects hides it and can't show it: open the deployment's Code Engine project → **Secrets and configmaps** → the secret ending in `-secrets`, and choose **Show** next to `REPO_WEBHOOK_SECRET`); <!-- pragma: allowlist secret -->
   - **Events:** *Let me select individual events* → **Pushes** and **Pull requests**.

   Workplane checks each delivery's `X-Hub-Signature-256` signature with a constant-time compare. The `repo_next_steps` output repeats these steps, and **Customize → Repo → Webhook** shows them as a checklist with copy buttons.

   A push is answered `202` at once and imported in the background. The Webhook section shows the last delivery and its outcome (*importing*, *imported*, *already up to date*, *ignored*, *rejected* or *failed* with the reason), stored in the config bucket so it survives restarts and scale to zero. **Test delivery** sends a ping signed with the current secret to the payload URL and, when the `github_token` can read webhooks (fine-grained *Webhooks: read*, or `admin:repo_hook` for a classic token), finds the GitHub webhook pointing at Workplane, flags a wrong content type, missing events or no secret, and lists its last 5 deliveries (GitHub's documented `GET /repos/{owner}/{repo}/hooks` and `…/hooks/{id}/deliveries`).

   **Rotating the secret:** increase `rotate_repo_webhook_secret` by 1 (0 → 1 → 2 …) in the project configuration, then **Validate** and **Deploy**. The `repo_webhook_secret` output becomes the new secret, which works at once; the previous one stays valid for 7 days (`REPO_WEBHOOK_SECRET_PREVIOUS` until `REPO_WEBHOOK_SECRET_PREVIOUS_UNTIL`). Paste the new value into the GitHub webhook within that window; deliveries still signed with the old secret are flagged in the Webhook section. Only ever increase the number. <!-- pragma: allowlist secret -->
4. **Export, if the folder is empty.** Open **Customize → Repo** and click **Export current console to repo**. That opens one pull request with every file; merge it. Until the folder has been exported, edits stay in the console.

Admins can also link or change the repo, branch, folder and mode in **Customize → Repo** at runtime; that's stored in the config bucket. The token can only come from the `github_token` deploy input, so no secret is ever typed into the UI. The Repo card shows whether a token is configured and whether it can read and write the repo.

### When Workplane reads the repo

- on every start;
- when a push to the branch reaches the webhook;
- when an Admin clicks **Sync now**.

Each apply records the commit SHA, author, message and time.

### Two kinds of edits: everyday and governed

Your team decides which changes need review. Everything else saves at once.

**Everyday edits save instantly.** They save in Workplane at once, show **Saved · syncing to repo**, and about 15 seconds after the last edit Workplane commits them straight to the branch as `Workplane: sync <areas> (by <name>)`. A burst of edits becomes one commit, credited to whoever made the latest one. Everyday edits are:

| Category | What it covers |
| --- | --- |
| `look` | Title, logo, colours and status pulse preferences |
| `apps` | App visibility, order and custom apps |
| `shortcuts` | Shortcuts |
| `ai` | The AI switch, assistant name and icon, and the monthly allowance |
| `notes` | Team notes |
| `pins` | Pinned outputs and `projectRepos` links |
| `skills-toggle` | Turning a team skill on or off |
| `cards-toggle` | Turning a card on or off, and the chips on everyone's Home |

The background commit writes only the fields that changed in Workplane, onto the repo's current `console.json`, `notes.md` and `SKILL.md` files, so edits made on GitHub at the same time are kept.

**Governed changes open a pull request** on a branch `workplane/<change>-<id>`, titled `Workplane: <what> (by <name>)`. The section shows **Pending review: PR #N**, and Workplane keeps the current configuration until the PR merges and the webhook arrives. By default these are:

| Category | What it covers |
| --- | --- |
| `catalog` | Adding or removing team catalog offerings or IBM Cloud architectures, and `prune` |
| `skills-content` | Creating, editing or deleting a team skill |
| `cards-content` | Creating, editing or deleting a card |
| `rollback` | Restoring the whole folder to an earlier commit |
| `project-config` | Project deploys and configuration-input changes that Workplane makes (reserved for an upcoming feature) |

**Choose your own list** with an optional `governance` section in `console.json`. To require pull requests for app changes too:

```json
"governance": { "prRequiredFor": ["catalog", "skills-content", "cards-content", "rollback", "project-config", "apps"] }
```

Any category above can go in the list. **Customize → Repo** shows the list in force, read-only; change it in `console.json`. When `notes` or `pins` is governed, only Admins can change them (their change opens the pull request); members see a short reason.

**Who edits team notes.** **Customize → Content & layout → Team notes editing**: *Everyone can edit* (default) or *Admins edit, members read* (`notesMode`: `everyone` or `admins` in `console.json`, lockable with `fleet_policy`). With Admins only, members see team notes read only and the server refuses their edits.

### Sync modes

| Mode | What it means |
| --- | --- |
| `pull-request` (default) | Governed changes open pull requests and everyday edits commit in the background. A `governance` section in `console.json` replaces the default list. |
| `direct` | No pull requests: every change commits straight to the branch (everyday edits in the background, the rest at once). A `governance` section in `console.json` still applies when present. |
| `read-only` | Repo-managed sections can't be edited in Workplane; they show **Managed in repo** and link to the folder. Team notes and pins still save in Workplane, but nothing reaches the repo. Without a token, any mode behaves as `read-only`. |

Repo-managed sections are console settings, apps, shortcuts, team notes, team skills and the team catalog. The sign-in page look, uploaded images and each person's own app choices stay in the console.

Workplane skips the background sync in `read-only` mode, without a token that can push, and while the folder is waiting for its first export; the edit still saves in Workplane. If a sync fails (for example, GitHub is down), the edit stays saved, **Customize → Repo** shows why, a quiet grey item appears in the status pulse, and the next edit tries again.

### When the repo and Workplane both change

Workplane remembers the values it last synced with the repo. On import, a value you changed in Workplane since then is kept, and the next background commit writes it to the repo. Every value you didn't touch follows the repo, so editing `console.json`, `notes.md` or a skill's `enabled` flag on GitHub updates a running Workplane. Governed categories always follow the repo. Empty team notes or no pinned outputs (a redeploy or restore) are always filled from the repo.

### Audit and roll back

**Customize → Repo → History** lists the last 20 commits that touched the folder, with author, date, message and a link. Each earlier commit has **Roll back to this version**:
- when `rollback` is governed (the default), it opens a pull request that restores the folder exactly as it was at that commit;
- otherwise (for example in `direct` mode) it commits that restore and applies it.

**Activity → Roll back** follows the same rule: when `rollback` is governed it opens a pull request with the restored settings and notes, and nothing changes until it merges.

Workplane also records every repo event in **Activity** (the Repo tab links there). Activity lists every apply, failed apply, export, background sync of notes and pins, and rollback, with the commit SHA and who did it.

### Redeploy or move a Workplane from the repo

Deploy a new Workplane with the same `team_repo`, `team_repo_branch` and `team_repo_path`. On first boot it imports the whole folder, so you get the same apps, notes, skills and team catalog offerings. Add the people to the new access groups; membership is never stored in the repo. Then point the webhook at the new `repo_webhook_url` and secret. This is the way to recreate a Workplane, or to move one to another account or region.

### Projects and repos

Give a project a repo in `console.json` (`"projectRepos": { "<project name or ID>": "owner/name" }`). Catalog offerings can carry a `repo` field too. The project card then shows the repo's latest release tag and the CI status of its default branch, from the GitHub Actions API. Results are cached for 2 minutes. A failing CI run adds a yellow item to the status pulse unless `statusPulse.ciAlerts` is `false`.

### Agents and the repo

The Agent Kit's `AGENTS.md` and `/.well-known/llms.txt` name the repo and say that changes go through pull requests. The `get_team_repo` and `list_config_history` MCP tools are read-only. Read-only keys can't write anything, to Workplane or to GitHub; write keys only take the governed [agent actions](#agent-actions-governed-writes), and an agent's skill proposal always opens a pull request.

## Starter templates

Two thin, commented reference architectures live in [`starter-templates/`](../starter-templates/), each a catalog-importable Terraform module with its own `ibm_catalog.json`. Every input has a default, so both deploy in one click, and both carry the `workplane:ephemeral_ready` tag.

- **$0 Serverless AI starter** (`serverless-ai-starter`): a scale-to-zero Code Engine app, its own Object Storage bucket and watsonx.ai Runtime Lite, reached through a trusted profile scoped to just those two.
- **Regulated squad microservice** (`regulated-microservice`): a private-endpoint Code Engine service, a bucket guarded by a context-based restriction, a least-privilege trusted profile, and `workplane:layer:app`, `workplane:layer:data` and `workplane:layer:security` tags plus `squad:` and `data:` tags.

Both reuse the account's Lite instances when they exist and set `force_delete = true` on their bucket, so undeploy and the self-destruct timer finish cleanly. The demo variation adds them for you; any team can add them through `team_catalog` or the repo's `catalog.json` (see [the README](../starter-templates/README.md)). A catalog.json offering may set `"ephemeral": true` to allow the timer, the same as the `workplane:ephemeral_ready` tag.

## One click deploy templates

Both catalog views tag templates **one click deploy** when a flavor deploys with zero inputs: every required input in the offering version's configuration has a default or prefilled value (`__NOT_SET__` doesn't count). The tag shows only with that evidence, so public catalog search results without configuration data never get it. A **one click deploy** filter pill comes first on both catalog tabs and is the default when the panel opens (All when no template deploys in one click). Every template tile shows one tag row in the same order: one click deploy, flavor (such as Quickstart), cost, IBM-verified and self-destruct timer. Picking a template hides the tabs and filters; **Back** brings them back.

The template's settings show as a read-only summary (label, value, help text) so most people change nothing and press **Start project**. Only required inputs with no default are editable up front, marked **Required**. **Edit settings** opens the rest, each with the right control: a switch for true/false, a number field, a list for inputs with options, a JSON editor that checks its syntax, and a masked field for passwords and secure values (never prefilled or shown). Inputs the catalog sets read-only are locked, marked **Set by your catalog**, and the server refuses changes to them. Hidden inputs sit under **Advanced**, for Admins only. Each changed input shows **Default** to restore it. Only inputs changed from the catalog's defaults are sent to IBM Cloud Projects, so Catalog Management stays the source of defaults; secret values pass straight through and are never stored, logged or shown to AI or MCP. Defaults are kept in full up to 8 KB (a larger one is left to the catalog and labelled), and every input is shown. One click deploy uses the same input model. Agents see `oneClick` and `oneClickFlavors` on every item from `list_team_catalog`.

**What Deploy does.** On a one click deploy tile, **Deploy** (after a small confirm) creates the project and its configuration, then Workplane drives it through IBM Cloud Projects' public API: **validate** (`POST …/configs/{id}/validate`), **approve** once validation passes (`…/approve`, with a comment naming the one click deploy) and **deploy** (`…/deploy`). The project tile and its details panel show each stage (Validating → Approving → Deploying → Deployed) and refresh on their own; a failure shows one plain sentence with IBM Cloud's reason and what to do next, beside **Deploy again** and a link to the project in IBM Cloud. The transaction ID and Schematics job ID that support asks for are under **Details**. If IBM Cloud refuses the start itself, the reason sits next to the Deploy button you pressed; when the template can't be added to the new project, Workplane removes the empty project so the same name works again. Workplane polls the configuration with backoff (10 to 60 seconds, through the shared IBM Cloud client's retries and limits), keeps its progress in the store so a restart carries on, stays awake by itself while the deploy runs (so it finishes with every Workplane page closed, then the app scales to zero as usual; at most two hours per deploy, after which it carries on with the next visit), stops and says so when it can't read the deploy's state ten times in a row, and records each stage in Activity.

<a id="deploy-progress"></a>**Deploy progress.** You see the same facts on the project's tile, in its details and in **Start a project**, wherever you look from:

- **Before you deploy,** the template's tile and the confirm say what the catalog record proves about the exact version (**Validated by the publisher** for versions Workplane copied, **Validated in your account** when that happened after the version was added to your team catalog, or **Not validated yet**; nothing when the record doesn't show it) and the expected time. That's how long this version took your team before, validation included (the middle value when there are several). Until then it's the publisher's own figure from the catalog, which covers the deploy only, so the text says that validation comes first. With neither, no time is shown.
- **After Deploy,** the panel stays open and the confirm becomes the progress: **Validate → Approve → Deploy → Done**, the time so far and about how long is left, or "taking longer than usual" once it runs over. You can close it, reload or look from another device: the times come from Workplane's server. Opening **Start a project** again shows running deploys at the top, to everyone who can see the project.
- **When it ends,** you see what's ready, the outputs that aren't secret and **Open project**; or the plain reason, the step that failed, **Deploy again** if you may deploy it, and the transaction ID under **Details**.
- **Motion means working.** One small spinner marks everything that's under way (creating, validating, approving, deploying, undeploying, adding a template). It stands still when the page is offline or IBM Cloud stops answering (the time then reads **Waiting for updates**), and with your system's reduced motion setting.
- **Status pulse** has one **In progress** row below failures, drift, approvals and timers, for example "web-dev is validating, about 4 min left" or "3 deploys in progress", which opens to the list. It includes undeploys and, for Admins, templates being added. It never counts as needing attention, in the pulse, Ask or `get_urgent_status`. Whoever started a deploy sees that it's deployed for a few minutes.

**Deploy authorization.** IBM Cloud Projects needs an authentication method (a trusted profile or an API key) on a configuration before it can validate and deploy it, and Workplane's own trusted profile is not one. The deployable architecture creates a separate **one click deploy profile** for this (free; input `one_click_deploy_profile`, on by default in the Quickstart and SSO + CBR flavors and off in the Demo flavor) and gives the app its ID as `PROJECT_DEPLOY_TRUSTED_PROFILE_ID`. It follows IBM's documented model ([Using trusted profiles to authorize a project to deploy](https://cloud.ibm.com/docs/secure-enterprise?topic=secure-enterprise-tp-project)):

- **Trust:** the profile trusts IBM Cloud Projects only for the projects Workplane creates, one CRN at a time. When Workplane creates a project for a template, it first adds that project's CRN to the profile's trust (IAM Identity API, `POST /v1/profiles/{id}/identities/crn`), then creates the configuration with `authorizations: { method: "trusted_profile", trusted_profile_id }`. IAM answers `409` when one profile is updated several times in quick succession, so Workplane waits a few seconds and tries again. It has no users and no compute link. Workplane's own profile gets Editor on this one profile only, to add projects to its trust.
- **Access:** the profile is a member of its own **Deploys** access group, whose policies also apply to the service ID IBM Cloud makes from the profile. That service ID is kept; its API key is new for each operation:
  - `iam-identity` Service ID creator, User API key creator and Administrator, IBM's documented minimum for that service ID and its keys (account-wide, because the service ID doesn't exist before the first deploy);
  - `iam-groups` Administrator on the Deploys group only (IBM Cloud Projects adds the service ID there);
  - Viewer on Workplane's resource group (and each [allowed group](#allowed-resource-groups)), and Administrator and Manager on the services in it (including the Schematics workspace IBM Cloud Projects runs). Administrator here is scoped to the services in those groups, never the account: it lets a template create service-to-service authorizations and access policies between services inside the group.
  - `globalcatalog-collection` Viewer on the team catalog only, so IBM Cloud Projects can read the template but a deploy can't change the templates your Admins approved. IBM keeps draft versions for catalog editors, so Workplane makes each version it imports a **pre-release** in your private catalog (`POST /versions/{version}/prerelease-publish`). That shares nothing: if the product is shared outside your account, Workplane leaves the draft alone and an Admin decides. For a version you added yourself, choose **Ready to share** in Catalog Management, which makes it available to everyone with access to the catalog.
- **What it can create:** resources of any IAM-enabled service **in the allowed resource groups**, and service-to-service authorizations between them, and nothing outside them. **Templates that create resource groups, account-level IAM policies or access groups, or context-based restriction (CBR) rules will likely fail** with this profile unless the Platform Team widens the Deploys access group; even a template labelled **Deploys to your group** can need account-level rights (the roles on its **Permissions** tab in the catalog). Templates that can leave their CBR rule out (an `enable_cbr` input, as Enterprise Vibes Clubhouse has) deploy with it **off**: Workplane sends `enable_cbr = false` whenever it deploys with the profile, says so in the confirm, the template settings (**Set by Workplane**) and Activity, and refuses `true`. **Deploy** and **Deploy again** check it too, for Admins as well: a configuration that uses the deploy profile and doesn't have `enable_cbr` explicitly `false` (created by an earlier Workplane, or changed in IBM Cloud Projects) is refused before anything runs. Workplane doesn't change the value itself; an Admin sets `enable_cbr` to `false` in the configuration's inputs in IBM Cloud Projects and saves, then someone chooses **Deploy** in Workplane again. To add the rule later, an Admin sets it to true in IBM Cloud Projects and deploys there with their own access instead of the deploy profile. Any other such failure shows IBM Cloud's reason on the tile and says what to widen. To allow them, an Admin adds policies to the Deploys access group (output `deploy_access_group_id`) in IBM Cloud IAM, or deploys the template in IBM Cloud Projects with their own access.
- **Narrower than IBM's documented model, pending live proof:** IBM's guide gives the access group the IAM Access Groups Service Administrator role on every group; Workplane scopes it to the Deploys group only (IBM Cloud Projects adds its service ID there). We expect that to be enough and will widen it if a live deploy shows otherwise.
- **Free Lite instances elsewhere in the account:** IBM Cloud allows one Lite instance per service per account, and templates such as Enterprise Vibes Clubhouse look for the existing one and reuse it. They look with the deploy profile's access, so they see only instances in the allowed resource groups. If yours are in another group, the deploy tries to create a second one and fails. Workplane's own deployment checks this: the `deploy_lite_note` output (and a plan warning) names the instances and their group. Add that group to `deploy_allowed_resource_groups` to allow it. That is a real widening: deploys can then manage everything in that group, so it's your Platform Team's choice and never automatic.
- **IBM Cloud Projects' own one-time setup:** before any project in the account can validate, the Projects service needs [authorizations](https://cloud.ibm.com/docs/secure-enterprise?topic=secure-enterprise-access-project#user-create-role) to use Schematics (Manager and Administrator), resource groups (Viewer), Catalog Management (Viewer) and Secrets Manager (Viewer and SecretsReader). IBM adds them by itself when someone with enough access creates a project. If you deployed Workplane from the catalog, that has already happened. If not, and Workplane creates the account's first project, they're missing and validation fails. The `projects_authorizations_note` output (and a plan warning) says so, and the failed deploy explains it: an account administrator creates any project once at [cloud.ibm.com/projects](https://cloud.ibm.com/projects), then you choose **Deploy again**. Workplane doesn't create them: IAM refuses a duplicate of one that exists, and undeploying Workplane would remove them for every other project in the account.
- **Where it all lives:** the project and its Schematics workspaces are in Workplane's resource group, in the region you pick when IBM Cloud Projects is offered there (Dallas, Washington, London, Frankfurt, Toronto). For another region (Tokyo, Sydney) the project record is kept in Dallas and the template still gets the region you picked.
- **What a deploy could still reach:** a template runs with everything this profile has, so approve templates as carefully as you'd review code. Two things matter most. The account-wide IAM role below. And Administrator and Manager on the services in Workplane's own resource group, which includes Workplane itself: its config bucket (settings, Activity, hashed agent keys), its Code Engine project and secrets, and its App ID. IAM has no "everything except" rule, so the bucket can't be carved out. If your team can't accept that, set `one_click_deploy_profile = false`: Workplane then has no deploy profile, and an Admin gives each configuration its own authorization in IBM Cloud Projects. Network rules (CBR) don't change this, because the deploy runs with access it was given.
- **Other teams' workspaces:** Workplane's own profile has Schematics Manager on every workspace in its resource group. In Quickstart that's the account's Default group, which other teams may use too. Workplane only touches its own projects, but to rule it out, give Workplane its own group (`resource_group_mode = "dedicated"` on a new deployment).
- **What reaches past the resource group:** the `iam-identity` Administrator role IBM's model requires is account-wide. A deploy that uses the profile can manage every service ID, API key and trusted profile in the account, for example create an API key for a more privileged service ID or add trust to another profile. Treat it as account-level IAM access.
- **Who can deploy with it:** IBM doesn't document a role needed to pick a trusted profile on a configuration, so anyone who can deploy a configuration in a project Workplane created can use the profile. That is Workplane's own trusted profile (Projects Editor) and Admins (Projects Administrator). Members are Projects **Viewers**: they can see projects in IBM Cloud Projects but not deploy them there, so they deploy only through Workplane, under the team's rules. Anyone an account administrator gives Projects Editor on Workplane's resource group outside Workplane could also use it. To remove it entirely, set `one_click_deploy_profile = false`.
- **Trust housekeeping:** Workplane never deletes projects. When the self-destruct timer has undeployed everything and tags a project torn down, the teardown job takes its CRN off the profile's trust (`DELETE /v1/profiles/{id}/identities/crn/{crn}`); **Deploy** adds it back if someone deploys it again. IBM documents no limit on the identities one trusted profile can trust (its documented IAM limits are 2,000 trusted profiles per account and 20 dynamic rules per profile), and pruning keeps the list to projects that may still deploy. Others stay until someone removes them in IBM Cloud IAM (**Trusted profiles** → the deploy profile → **Trust relationship**); a deleted project's CRN can't assume the profile, and where self-destruct timers are on, the teardown job takes it off the list, as long as Workplane added it and IBM Cloud says the project doesn't exist. If adding a project to the trust fails, the project is still created and its tile says so (with IAM's reason and transaction ID); **Deploy** tries again.
- **Outputs:** Workplane shows an output only when IBM Cloud Projects marks it not sensitive or, when IBM doesn't say, when the template declares it so. Names such as `*_launch_url`, `*password*`, `*secret*`, `*token*` and `*api_key*`, and links with a token in them, stay hidden whatever the template says. This covers tiles, the project panel, Ask and MCP; pins store names only. IBM Cloud Projects hides sensitive ones too, and can't show them.
- **Signing in to what you deployed:** some templates make a one-time sign-in link. Enterprise Vibes Clubhouse does, as its `studio_launch_url` output, and without an owner whoever opens it first becomes the owner. So when a template has an `admin_email` input that nobody set, Workplane fills it with the email of the person who starts the project (for an agent request, the person the agent works for). The confirm shows **Owner**, and **Change settings** lets them choose someone else unless an Admin locked or hid the input. Only that exact input is filled. **Deploy** on an older draft fills it too, before its first deploy, with the project's recorded owner, so an Admin who deploys a member's draft doesn't become its owner. Workplane shows that address first and you can change it. If the template has a secret input, Workplane leaves the draft as it is and says so, because IBM Cloud never returns secrets and one that's set could be lost. After the deploy, the project panel tells the person who started it, and Admins, how to sign in: for Clubhouse, where to find the one-time link that creates the owner's passkey, or with App ID, Google or the set-your-password email. Teammates don't see that note, and nobody sees the link in Workplane. If no owner could be set, the note says to open the one-time link yourself, soon.
- **The owner's email is personal:** it goes to the project's configuration in IBM Cloud, where people with access to the project can read it. Workplane keeps it out of outputs, failure reasons, Ask, MCP, diagrams, the repo and its logs.
- **Account-wide IAM Identity role, for every team catalog template:** a template an Admin adds to the team catalog deploys with this profile, so it runs with the account-wide IAM Identity Administrator role above. The Admin add-template flow says so, and that deploys run with access to Workplane's own data and to account access settings: only add templates you trust.
- **Admins-only templates don't use it.** A template with no team resource group input (it creates its own group, uses the account's Default group or sets up account-level things) is created as a draft **without** the deploy profile: the Admin sees **Finish in IBM Cloud Projects: deploy with your own access** with a link, and Workplane still tracks its status, Activity and diagram. Members can't start these templates. An optional "Admin deploy profile" (off by default) for them is a possible later addition and isn't implemented.

With `one_click_deploy_profile = false` (or before a deployment has this release) the first stage stops: the tile says **Deploy failed** at Validate, with IBM Cloud's reason and how to finish (an Admin sets Workplane's deploy profile on this configuration in IBM Cloud Projects, then the project's owner or an Admin chooses **Deploy again** in Workplane). Without the profile, members can't deploy from Workplane at all. Don't hand-edit Code Engine settings: Projects reports drift and the next deploy reverts them. A failed tile clears by itself once IBM Cloud Projects shows the configuration validating, deploying or deployed.

The server refuses Deploy for a template the team catalog doesn't mark one click deploy, and the team's catalog, self-destruct and per-person limits apply as for any new project. The confirm says, in one line, where it goes: "Workplane deploys this to <group> under your team's rules", plus the self-destruct time when set. **Configure & launch** → **Start project** still creates a **draft**: its owner or an Admin chooses **Deploy** on the project (its status details, or right after creating it; nobody else sees the button), and Workplane runs the same validate → approve → deploy (`POST /api/projects/{id}/deploy`; people only, never an agent key). For a member, Workplane first reads the configuration once from IBM Cloud Projects and deploys only when it uses Workplane's deploy profile (never someone else's authorization) and its resource group inputs name a group the Admins allow now; templates with no team resource group input stay Admins only. Two clicks at once start one deploy. The same **Deploy again** retries a failed deploy. Projects with more than one configuration are deployed by an Admin in IBM Cloud Projects. In demo mode the stages are simulated (a project named with "fail" fails validation).

## Creating projects

IBM Cloud checks the permission to create a project against the whole account. Access to one resource group isn't enough, which IBM's guide to [creating a project](https://cloud.ibm.com/docs/secure-enterprise?topic=secure-enterprise-setup-project) doesn't mention; we found it in a live deployment. So with `create_projects` (on by default) the deployment gives Workplane one narrow piece of account-wide access:

- **The role:** an [IAM custom role](https://cloud.ibm.com/docs/account?topic=account-custom-roles) for the Projects service, **Workplane Project Creator**, with two actions. `resource-controller.instance.create` creates projects. `project.compliance.retrieve-zones` reads compliance zones, and is only there because IAM wants at least one action the service defines. It can't read, change, deploy or delete existing projects. Validating, approving and deploying use Workplane's access to its own resource group.
- **Who has it:** an access group, **<team name> - Project creators**, with Workplane's trusted profile as its only member. Anyone you add to the group could create projects too.
- **One role per account:** IAM refuses two roles with the same actions. A second Workplane finds the first one's role by what it can do, whatever its name, and uses it. Destroying a Workplane removes its access group and leaves the role. When no Workplane is left, an Admin can delete it under **Manage → Access (IAM) → Roles**.

**What the deploying identity needs:** Administrator on **IBM Cloud Projects** for the whole account, to give the role, and Administrator on the **Role management** account service if the role doesn't exist yet. Without them the deployment still succeeds, and the `project_creation_note` output has the commands an account administrator runs once:

```sh
ibmcloud iam role-create WorkplaneProjectCreator --display-name "Workplane Project Creator" --service-name project --actions project.compliance.retrieve-zones,resource-controller.instance.create
ibmcloud iam access-group-policy-create "<team name> - Project creators (<suffix>)" --roles "Workplane Project Creator" --service-name project
```

Nothing needs deploying again after that. Skip the first command if the account has the role.

**Without it** (not set up yet, or `create_projects = false`), **Deploy** says what to do: an Admin creates an empty project with that exact name in Workplane's resource group in [IBM Cloud Projects](https://cloud.ibm.com/projects), then **Deploy** again, and Workplane uses it. It does so only when it's certain: the same name, its own resource group, and no configuration in it. If the template then can't be added, the project stays.

**The role is shared, so a change to it reaches every Workplane.** Adding an action widens what all of them can do in the whole account, and a deployment made before the change keeps using the role. New deployments don't: they use only a role with exactly these two actions, and the output says when the shared one was changed.

**A role you made by hand** with the same two actions is found and used as it is. After the update, delete the policy you gave Workplane's trusted profile yourself; the access group has taken over by then. You can change the role's display name in IAM at any time, because access refers to its ID.

## Allowed resource groups

Projects people start from the team catalog deploy only into resource groups your Admins allow. By default that is Workplane's own group.

- **Filled and locked.** When someone starts a project (**Deploy**, **Configure & launch** or the MCP tool `start_project_from_team_catalog`), Workplane fills the template's resource group inputs with an allowed group: `existing_resource_group_name`, `resource_group`, `resource_group_name` and any input the catalog marks as a resource group picker (`custom_config.type = "resource_group"`). Inputs that take the group's ID (`resource_group_id`, `existing_resource_group_id`, or a picker with the `rg_id` identifier) get the allowed group's ID. It also sets `use_existing_resource_group` to true where the template has it. The field reads **Deploys go to <group>, set by your Admins** (a read-only line when there's one group, with a **Why?** link to *What members can and can't do*). When Admins allow more than one group, it becomes a picker and the first group is the default.
- **Refused on the server.** Any other group, from the form, the API or an agent, is refused with a clear message before Workplane calls IBM Cloud Projects. The template's own default (often `Default`) is replaced too.
- **Labels on every team catalog tile, from real inputs only.** Workplane classifies a template from its real inputs: the Catalog Management version's configuration once its import into the team catalog is done, or the team catalog offering's own. A template with a resource group input it can fill shows **Deploys to your group**. A template without one shows **No team resource group input · Admins only**: it creates its own group, uses the account's Default group or sets up account-level things. Members can't start those (the tile says **Admins only** with a **Why?** link, and the server returns 403); Admins start them as drafts without the deploy profile and finish them in IBM Cloud Projects. Each label has a small info icon toggletip with the one-line reason.
- **Checked at start while inputs are unknown.** While an import is pending or failed, in a local run, or for a curated template's placeholder inputs, members aren't locked out. The tile says **Checking resource group…** while the import runs and shows no resource group label otherwise (a failed import shows its error instead). When someone starts it, Workplane reads the template's configuration from the public Catalog Management API (the team catalog copy when there is one), then fills and checks the group as above. If it can't read it, members are refused with "try again" (it fails closed) and Admins get a warning. Reads are cached for 15 minutes, so the tile then shows the real label. A `resource_group_name` described as the name of a group to create counts only alongside `use_existing_resource_group`. Workplane doesn't read Terraform code.
- **Fails closed without a group.** If Workplane doesn't know its resource group's name (`RESOURCE_GROUP_NAME` unset, outside demo mode), members can't start or deploy templates and Admins get a warning.
- **What the deploy profile reaches.** See **What it can create** under [One click deploy templates](#one-click-deploy-templates): templates that create resource groups, account-level IAM policies or CBR rules will likely fail unless the Deploys access group is widened, and "Deploys to your group" templates can still need account-level rights.
- **More than one group.** The Platform Team lists other existing groups in the deployable architecture input `deploy_allowed_resource_groups` (default empty: Workplane's group only; at most 4). Each listed group gets the same two policies in the Deploys access group as Workplane's own group: Viewer on the group, plus Administrator and Manager on the services in it (scoped to that group). That way IAM and the setting match. The extra groups and their IDs reach the app only with the deploy profile on, and Workplane's own group (by name, the Default group or the group it created) is never counted twice; a fleet_policy default can't add more than 4. Admins then tick the groups deploys may use in **Customize → Projects & deploys → Deploys: resource groups** (setting `deploy.allowedResourceGroups`; empty means Workplane's group only). Customize refuses a group the deploy profile can't reach. The setting is a fleet_policy key, so a Platform Team can set or lock it. A fleet_policy default for it also grants IAM, just like the input. In the team repo it lives in `console.json` as `deploy.allowedResourceGroups` and is a governed `project-config` change.
- **What agents see.** `list_team_catalog` items carry `deployTarget` (`your-group`, `own-group` or `checking`), `deployTargetLabel` and `allowedResourceGroups`. `start_project_from_team_catalog` takes an optional `resource_group`. It is checked before any approval request is made.

## Self-destruct timer

Sandboxes that clean up after themselves, opt-in at every step:

1. **The Platform Team turns teardown on** with the hidden input `ephemeral_teardown_mode`: `off` (default, nothing is offered), `warn-only` (timers and warnings, nothing is removed) or `on`.
2. **An Admin allows the timer per template**: **Allow self-destruct timer** on an IBM Cloud architecture in the team catalog (`ephemeral: true` in the repo's `catalog.json`, governed like any catalog change), `ephemeral: true` on a `catalog.json` offering, or the Private Catalog offering tag `workplane:ephemeral_ready`.
3. **Whoever starts a project from that template picks** *self-destruct timer*: 24 hours, 72 hours, 7 days, a custom number of hours, or Never when the team allows it.

The timer lives only in IBM Cloud tags on the project, so there's no separate database: `workplane-expires-at:<UTC time, e.g. 2026-12-14T10:00Z>` and `workplane-owner:<opaque hash>` (an HMAC of the member's sign-in, never the email).

- **Limits** (Customize → Projects & deploys → Self-destruct timer, each lockable through `fleet_policy`): default timer (72 hours), longest timer (168 hours; longer choices are capped), whether Never is allowed (on; turn it off here or lock it off with `fleet_policy`) and projects on a timer per person (3, counted by [project owner](#project-owners); 0 = no limit). The policy wins over what people pick. Before anyone picks, the start panel shows the team default, the longest timer, whether Never is allowed and how many of their sandboxes are in use ("2 of 3 sandboxes in use"), each marked *Set by your Admin* or *Locked by Platform Team*; Never shows disabled when it isn't allowed, a custom value over the longest timer is capped with a note, and **Create project** is disabled at the sandbox limit (unless Never is chosen and allowed).
- **Home** project tiles show a live countdown, such as "Self-destructs in 1d 4h 12m", computed in the browser from the expiry (no polling). It ticks once a minute, every second in the final hour, and pauses while the tab is hidden. Under 2 hours it turns amber with an "Under 2 hours" cue (announced once to screen readers), under 15 minutes red, and "Torn down" afterwards.
- **Status pulse** warns 2 hours ahead: "Self-destructs in 1h 40m — Extend +24h". The project's owner or an Admin can extend; an extension never goes past the longest timer from now, so the button says how much it adds ("Extend +6h") or **At team maximum** when it can't add any. It also flags resources that may not delete cleanly (`ibm_kms_key`, `ibm_is_vpc`, `ibm_cr_namespace`, `ibm_cos_bucket` without `force_delete`, read from the Schematics workspace state), and shows **Teardown failed** with the project link and the IBM transaction ID when an undeploy fails.
- **Teardown** (`on`): an hourly Code Engine job from the same image (`APP_ROLE=teardown`, same trusted profile) finds projects whose `workplane-expires-at` has passed, undeploys each configuration through IBM Cloud Projects (not a raw Schematics destroy), and tags the project `workplane-torn-down:<time>` once nothing is deployed, then takes it off the one click deploy profile's trust. The project itself is kept. **When anything is uncertain, it waits: it never undeploys and never says torn down.**
  - It reads the timer again right before each undeploy, so **Extend** counts until the last moment. A timer or configuration it can't read means wait for the next pass.
  - It asks for each undeploy once. `workplane-teardown-asked:…` remembers when, and which deploy and undeploy ran last, so a later pass can tell a new one from an old one.
  - A failed undeploy, or no result an hour later, is tagged `workplane-teardown-failed:<time>` for an Admin. So is a project someone deployed again in IBM Cloud Projects after its timer ran out: Workplane leaves it running. **Extend** keeps it on a new timer; removing the tag makes the next pass try once more. Status pulse also reports a project that's still waiting three hours after its timer ran out.
  - **Deploy** in Workplane on a project whose timer ran out starts a new one, with the team's default length, and shows when it ends first. If IBM Cloud can't change the timer, nothing is deployed.
  - Projects without the expiry tag are never touched, nor is anything outside Workplane's own resource group. A project an Admin added from another group shows no countdown, also when it carries a timer tag; its details say why.
- **What it adds to your account** (only when the mode isn't `off`): the job and its hourly cron subscription (Schematics access in the Workplane resource group is always there, for creating projects and live architecture). Undeploying and tagging use the Editor role Workplane already has on its projects. The provider has no cron subscription resource, so the deploy creates it with the IBM Cloud CLI when it can and otherwise prints the one command to run: `ibmcloud ce subscription cron create --name <prefix>-teardown-hourly --destination-type job --destination <prefix>-teardown --schedule '7 * * * *'`. Event Notifications aren't used.

## Preview a template

Before anyone deploys, see what a template sets up and roughly what it costs. In **Start a project**, choose **⋯ → Preview diagram and cost** on a template, or open **Diagram and cost** on its start form. Admins have it on the IBM Cloud catalog and Community tabs too. Pick a variation where there are several: the preview is always for that variation, at exactly the version that would deploy (the team catalog's version, or the newest one that **Add to team catalog** would import). A team template that holds several variations says which one its button starts, and the start form names and previews that one.

- **Publisher's diagram:** the picture the publisher made, marked **From the publisher**, with its caption and description. Select it for the full viewer: zoom, pan, minimap, full screen and download (the original file, or a PNG when your browser can make one), as with project diagrams; closing it returns you to the same place in the panel. Some templates have several; switch between them. It's a picture, so its parts can't be selected. Your browser loads it straight from the publisher's site (usually GitHub), without saying which page asked; if it's missing or your network blocks that site, Workplane says so and links the original. It is always shown on white and as an image only, so nothing inside the file can run.
- **What you'll get:** the publisher's cost estimate drawn in your [diagram style](#live-architecture), one box per service with its plan and monthly cost. Select a service for its cost parts. There are no lines, because an estimate doesn't say how services connect. Without a published estimate, only the publisher's diagram shows.

**Read the estimate as a rough guide.** It's made by the publisher for one set of inputs, in one region, on the date shown. It's an estimate, not a quote. The total adds up only fixed monthly prices:

| It says | It means |
| --- | --- |
| **$655.38/mo** | A fixed monthly price for that plan or size |
| **by usage** | Billed by what you use, so not in the total |
| **no price** | The estimate has no price: the item may be free, or cost money the estimate doesn't know about (IBM's newest database plans, for example) |
| **No fixed monthly price listed** | Nothing in the estimate has a fixed price. That isn't the same as free |

Workplane reads the estimate from the version's public catalog entry (`solution_info.cost_estimate`), checks its size and every number, and keeps it for 15 minutes. If your team catalog's copy has none, it uses the published estimate of the same version and variation, never another version's. For a quote, use the [IBM Cloud cost estimator](https://cloud.ibm.com/estimator).

## Live architecture

See what a project actually deployed, as a diagram that follows IBM's [technical diagram guidance](https://www.ibm.com/design/language/infographics/technical-diagrams/design/). Open it from the project's details panel (the tile's **Details** link, or the project's Status pulse item), where the Architecture section shows a preview that opens the full viewer. Members and Admins both see it. Each project links to its own diagram inside Workplane (`#architecture=<project id>`); Workplane never writes anything to the IBM Cloud project for it.

- **What it shows:** each resource in a group named for what it does (Networking, Compute, Storage, AI, Integration, Other), with security and observability in groups underneath. Product names (Code Engine, Object Storage) appear on the resources, never on the groups. Parts of a resource fold into it with a **+N** tab (security group and ACL rules, load balancer listeners, pools and members, address prefixes and routing tables, Code Engine secrets, config maps and builds, App ID settings, DNS and CIS records, Secrets Manager groups and secrets, Key Protect key rings and keys, Event Streams topics, Cloudant databases, gateway connections, cluster add-ons and worker pools, toolchain tools); select the resource to list them. IAM policies and members fold into their access group, trusted profile or service ID; the rest, with credentials and Terraform helpers, collapse into one dashed **Access and policies** group so the flow stays readable. A large lane wraps into more columns, and security and observability resources sit under the columns of what uses them.
- **How it's drawn:** everything on an 8px grid; outlined nodes with a 24px generic Carbon icon for each service (your team's icon pack redraws the ones it maps), the name in IBM Plex Sans 14 semibold and what it is ("Subnet", "Load balancer", "Code Engine job") in 14 regular; several instances show two offset outlines and "×N". Each instance of a module called with `for_each` or `count` is its own node, and nodes that would read the same get a qualifier (the module instance, module or type) in the picture and the text description, which also lists each resource's Terraform type, module and instance count and flags resources connected to nothing. Connectors are orthogonal with square elbows, parallel tracks 16px apart, and the filled arrow points to the dependency: a solid line for depends on, a heavier line where a workload or log route reads or writes a store or stream, and a dashed line for access an IAM policy grants. A line implied by others (A → B → C makes A → C redundant) isn't drawn. Lines into the same resource share one trunk and merge at a junction dot (dots appear only where lines share an end), so nothing is drawn as parallel lines side by side, and unrelated lines never share a route. A legend always lists the line styles, outlines, badges and groups in use. White canvas and Gray 10 groups in light themes, Gray 100 and Gray 90 in dark.
- **Where it comes from:** the latest Terraform state of each configuration's Schematics workspace (Workplane only reads it, at the workspace's own regional endpoint). Workplane keeps only each resource's type, name, module, ID or CRN, region, dependencies and status. Attribute values, outputs and sensitive attributes are dropped as the state is read and never stored or shown. When the state can't be read, the diagram uses the IBM Cloud Projects resource list instead, without dependency lines, and says so.
- **Up to date:** Workplane checks again after each deploy and on **Refresh**. Unchanged state (the same serial) reuses the cached diagram, but notices are never cached: every view rebuilds them from the project's state and IBM Cloud status.
- **Notices:** one list per project (deploy failed, drift, other attention events, a self-destruct timer in its last two hours with **Extend**, IBM Cloud incidents affecting it), each with a stable ID and the resources it's about. The project details panel shows them first, above its actions; the diagram's **Drift** and **Incident** badges, the **Status pulse** items (one per notice; the timer and IBM Cloud incidents keep their own items with the same ID) and the Home tile's status pill (the most severe notice, "+N" for the rest; none when healthy) all come from the same list, so they show the same notices, wording and severity.

## Project owners

Each project's details show who owns it: **Started by** the person who started it from Workplane, or **Created by** the person who created it in the IBM Cloud console (or before it was imported), in the **Owner** row of its details.

- **Started from Workplane:** recorded when the project is created (older projects: the opaque `workplane-owner` timer tag matched to a team member).
- **Created in IBM Cloud or imported:** IBM Cloud Resource Controller's `created_by` for the project instance (the Projects API doesn't return a creator), matched to a team member, or else to an account user through IBM Cloud user management.
- **Nobody to name** (a service ID, someone who has left the account, automation): no owner is shown. Lookups are cached in Workplane's store (an unresolved one is retried after a day); at most 8 run per page load.
- **Admins change the owner** in project details (**Change owner**, a picker of team members). The change is recorded in Activity.
- **What owning means:** the owner (or an Admin) can extend the project's self-destruct timer, and the project counts toward the owner's sandbox limit. Agents act as their key's owner under the same rule.
- **Privacy:** the browser and MCP get the owner's display name only (`owner` and `ownerSource` in `list_projects_and_exports`), never an email or IAM ID.
- **Find your way around:** drag or scroll to pan, pinch or Ctrl + scroll to zoom, or use **−**, **+**, **Fit** and **1:1** (reset) on the navigator at the bottom right, above the minimap that shows where you are. The panel header holds the viewer actions, just left of Close: **Refresh**, **Open in IBM Cloud**, **Full screen** (the whole window) and **Download ▾**; the diagram fills the rest of the panel. Above about 40 resources the viewer opens on the **Overview** (one box per service, or **By module**); select a box to expand it in place, and **Collapse this group** in the details panel closes it again; **Full diagram** shows everything. Click a resource (or Tab to it and press Enter) to see its type, name, group, region and status, any **Drift** or **Incident** badge, what it depends on and what uses it (select those to jump; its own connectors stay strong while the others fade), and **Open in IBM Cloud ↗**; Escape clears. On phones the details panel is a bottom sheet.
- **Connections:** a third view, beside Full diagram and Overview, of what's set up to connect to what. Each line needs a setting that names the other side: an app setting, a secret tied to its credentials, a DNS record, a load balancer target. Select a resource to read the reason for each of its lines. It starts with **Apps and data**; **Everything** adds logs, network paths, permissions and shared keys. Lines that join always lead to the same resource.
  - **It shows the setup, not traffic.** A connection made only in an app's code, inside a Kubernetes workload or between two configurations of one project doesn't appear, and when a setting could mean two resources no line is drawn. Credentials count when the state says which service they're for: a Code Engine service access secret, or a secret or binding with the same `for_each` key as the service's key. Credentials copied into an ordinary secret leave only a dependency, so they don't appear. **No connection found** lists the apps, data and AI resources it can't place.
  - **Private:** Workplane compares setting values on the server to find the match, and never shows, stores or sends them. A setting Terraform marks as sensitive isn't read.
  - The view appears when the project's Terraform state has at least one connection.
- **Colour says what a resource does:** each group has one colour for its outline, the bar and icon beside its name, its light fill and its resources' icon blocks, as in IBM's published diagrams: networking cyan, compute green, storage (databases included) blue, AI purple, observability teal, integration dark purple, security black (white in dark) and everything else gray. IBM's own diagrams often draw security in red; here red, orange and yellow are kept for status, and magenta isn't offered because it looks like red. A box with only a side bar is a closed group, and an expanded one is drawn as a container in its lane. Connectors stay neutral, the legend names every colour, line and badge in use, and the High contrast theme (or the system's contrast setting) uses stronger colours and 2px outlines. The viewer and preview match the page as it's shown, light or dark, and change with it while open; downloads and snapshots are always the light version.
- **Status never relies on colour:** failed, drifted and incident-affected resources carry a word (Failed, Replace, Drift, Incident) as well as a colour, and failed ones a dashed outline.
- **Accessible:** resources are named, focusable buttons, and a visually hidden text description lists every group, resource and dependency.
- **Downloads:** **Download ▾ → For IBM Cloud catalog (SVG)** saves `<project>-architecture.svg` ready for Catalog Management → your offering → Architecture (upload it there yourself): a light diagram on a solid White background, IBM Plex Sans embedded, an accessible title and description, no scripts or external references, at most 1584 px wide and under 1 MB (checked before it saves). A wide diagram is redrawn with each group as a band across fewer columns so it fits at 12 px text; if even that would shrink its text under 12 px, Workplane says so and offers **Download the overview** (one box per service in each group, instances added up) or the full diagram anyway. The same menu also has SVG, PNG (2×), Mermaid, JSON and the text description.
- **Snapshots:** after each deploy Workplane sees, it keeps an SVG and JSON snapshot in its own bucket (the last 10 per project). Admins download them from the viewer's **Admin** section, which also links each configuration's Schematics workspace.

**Diagram style is a team skill.** The starter skill `carbon-diagram-style` holds the rules above (with the guidance link) and a small `diagram-style` block the viewer reads: lane order, the lower groups, group names (`name.AI: AI and machine learning`), type overrides (`type.ibm_cr_*: Integration`), `corners: square` or `rounded` (8px elbows), one Carbon swatch per group for light and dark (`color.Networking: Cyan 50, Cyan 30`; light takes steps 50–80 or Black, dark 30–50 or White), and colour tokens for the rest in light (`token.edge: #525252`) and dark (`dark.edge: #a8a8a8`). `token.lane` and `token.rail` (`dark.lane`, `dark.rail`) replace the light group fills when you change them. Edit it like any team skill (or through a pull request when the repo governs skills). Workplane refuses group names that are product or brand names, red, magenta, orange or yellow as a group colour (or any swatch that looks too much like a status colour), colours that fail contrast (3:1 for outlines and lines, 4.5:1 for text), a grid other than 8px, icons other than 24px, non-orthogonal connectors and turning the legend off; it keeps the Carbon value for just that setting and tells Admins in the viewer. Turn the skill off and the built-in Carbon defaults apply. Agents get the same rules over MCP.

## Notifications

Admins send what the team should hear about to the chat it already uses: **Customize → Notifications**.

**Events.** Approvals (an agent request waiting, approved or denied), self-destruct timers (the 2-hour warning, extended, torn down, teardown failed), project notices (deploy failed, drift, an IBM Cloud incident matched to a project) and the team (a Red Alert broadcast, a member invited or removed, an Admin role taken away outside Workplane). Each message is a one-line summary and an **Open in Workplane** link (`#project=<id>`, `#agent-requests`); it never carries secrets or email addresses. The link needs the deployment's public URL.

**Channels.**

- **Slack** incoming webhook (`https://hooks.slack.com/services/…`) and **Microsoft Teams** Workflows webhook (Teams → channel → Workflows → *Send webhook alerts to a channel*; hosts `*.logic.azure.com` or `*.api.powerplatform.com`). This is the recommended $0 path: no IBM Cloud service needed. Office 365 Connector URLs (`webhook.office.com`) were retired by Microsoft in May 2026 and are refused with that advice. Teams gets an Adaptive Card 1.5 in the `{"type":"message","attachments":[…]}` envelope (well under the 28 KB limit); `202 Accepted` counts as delivered.
- **Signed webhook** to any public https endpoint. Each POST has `X-Workplane-Timestamp`, `X-Workplane-Signature: sha256=<HMAC-SHA256 of "<timestamp>.<body>" with your secret>`, `X-Workplane-Event` and `X-Workplane-Delivery`. Receivers should recompute the signature, compare in constant time and reject timestamps more than **5 minutes** old (replay window). The URL must be https with no credentials; Workplane resolves the host and refuses loopback, private (RFC 1918), CGNAT, link-local, the metadata address and their IPv6 equivalents, pins the connection to the checked address, never follows redirects, and caps time (10 s) and size.
- **Event Notifications** (optional, for teams that want central routing): see below.

Set Slack and Teams at deploy with the sensitive inputs `slack_webhook_url` and `teams_webhook_url`, or in Customize. A URL saved in Customize wins; **Remove** falls back to the deploy input. URLs and the signing secret are write-only: after a save the page shows only "Set up", where it came from and a masked hint. **Send test** posts a test message and shows the result.

**Routing.** A grid of events × channels (defaults: approvals waiting, timer warnings, failed teardowns and deploys, incidents and Red Alerts go to every channel that is set up). It saves like any Customize setting (`notifications` in console.json, synced to the team repo; URLs never are). Fleet keys: `notifications.enabled`, `notifications.routes`, and the deploy-time `notifications.manageDestinations`.

**Delivery.** A background queue: each event is sent once (deduplicated by event id), at most 20 a minute per channel and four a second, retried with exponential backoff on network errors, `429` (honouring `Retry-After`) and `5xx`; other `4xx` answers aren't retried. A channel whose last delivery failed shows in the Status pulse for Admins and opens Customize → Notifications; **Recent deliveries** lists the last 20 sends with status only. Timer, deploy, drift and incident notices come from the same Status pulse people see, checked at most every 5 minutes while Workplane is awake (when someone opens it, and on a timer). With scale to zero, a notice can wait until the next visit; `console_keep_warm` keeps checking around the clock. Demo mode never sends.

### Event Notifications (optional)

`event_notifications_mode`: `off` (Quickstart default), `auto` (Company SSO and Demo default: use an active Event Notifications instance in the deployment's region, else create a Lite one) or `existing` (`event_notifications_instance_crn`, same region). Workplane registers itself as an **API source** (`workplane-<name>`) and publishes each event as a CloudEvent (`type` `workplane.<event>`, `data.group` the event group). It creates **no topics up front**.

- On an instance it **adopted**, the trusted profile gets only **Event Notification Publisher** (send notifications). Route Workplane's events in Event Notifications yourself: Customize shows the source ID and event types to filter on.
- On an instance it **created**, or when the Platform Team sets `event_notifications_manage_destinations` (or fleet key `notifications.manageDestinations`), it gets **Manager** on that one instance, and Customize can add and remove destinations (Slack, Teams, webhook; the URL goes to Event Notifications) and creates one topic per event group (`workplane-approvals`, …) only when a route to Event Notifications is turned on.
- Everything Workplane creates there is named `workplane-…`, and it only ever lists or changes those. It never deletes an instance it adopted; undeploying removes only its source and policy.
- Lite plan limits (IBM Cloud docs): 10 topics, 2 filters per topic, 5 destinations, 10 subscriptions, 20 outbound webhooks (Slack included); custom email and SMS destinations need the Standard plan, so Workplane adds no email destination.

## Broadcast banners

When something is on fire, Admins tell the whole team at once: Admin view → **Broadcast banner →**.

- **Severity:** *Info* (each person can dismiss it; it comes back if an Admin edits it), *Warning* (people can shrink it to a slim strip) or *Red Alert* (can't be dismissed). The banner sits at the very top of Home, above Ask.
- **What it says:** up to 280 characters, an optional https runbook link, who posted it and when.
- **How long:** 1 hour, 4 hours, end of day, 24 hours, a custom time (up to 30 days) or until cleared. An open-ended banner gets an Admin-only "Still needed?" nudge after 72 hours, with **Keep it** and **Clear it**.
- **Share with AI & MCP** (on by default for Warning and Red Alert): Ask leads with the banner, and the MCP tool `get_urgent_status` returns it as `broadcast`.
- **Saved at once.** Banners are kept in Workplane's own storage, never through the team repo or a pull request, so they can't wait on review. Each post, edit, keep and clear is in Activity with who did it.
- **Off switch:** **Allow broadcast banners** in the same drawer, or `broadcasts.enabled` in console.json or in `fleet_policy` (which can also lock it).

## Limits and guardrails

Workplane runs on free IBM Cloud plans and inside your IAM rules, so it relies on a few limits. Each is explained before anyone hits it: Workplane checks first wherever a public API makes that cheap (key caps, the Ask allowance, sandboxes, allowed resource groups), and otherwise turns IBM Cloud's answer into what happened, why and what to do, never a raw error (`src/platformLimits.js`, one helper for every path: deploy and start project, team catalog import, notifications setup, Ask, key creation and MCP). Admins still see IBM Cloud's status and transaction ID next to the message. Members find the same rules, from the team's current settings, in **Manage team → What members can and can't do**.

| Limit | Set by | What Workplane does |
| --- | --- | --- |
| One Lite instance per service per account (watsonx.ai, Object Storage, Event Notifications) | IBM Cloud | Reuses the account's Lite instances. A template that tries to create a second one fails in IBM Cloud; Workplane says the account already has its free instance and to reuse it. |
| watsonx.ai Lite: 300,000 tokens a month for the account | IBM Cloud | Meters Ask per person and for the team and stops before the cap. If other apps in the account use the allowance up first, Ask says so and when it resets. |
| Ask allowance per person each month | Your Admins | Checked before every Ask; the meter under Ask shows what's left and members can ask for more. |
| Event Notifications Lite: 10 topics, 5 destinations, 10 subscriptions, 20 outbound webhooks | IBM Cloud | Creates one topic per event group only when routed, and only workplane- destinations. At a cap it says which one and to remove an unused destination or move to Standard. |
| Members are Viewer in IBM Cloud Projects; only Workplane and Admins create, validate, approve and deploy | Your Admins (access groups) | Members start and deploy approved team catalog templates through Workplane, which acts as its own trusted profile. |
| The one click deploy profile reaches Workplane's resource group (plus groups the Platform Team adds); templates that create resource groups, account-level IAM or CBR rules need more | Your Admins | Refuses other groups before IBM Cloud; an access failure says an Admin can widen the Deploys access group or deploy it with their own access. |
| Allowed resource groups for deploys; templates with no team resource group input are Admins only | Your Admins | Checked from the template's real inputs before the project is created (read at start while unknown), and again on Deploy; members see only allowed groups. Admins-only templates are drafts an Admin finishes in IBM Cloud Projects. |
| Projects with more than one configuration | Workplane | Admins deploy them in IBM Cloud Projects; Workplane shows the link. |
| Projects on a self-destruct timer per person (default 3) | Your Admins | Shows "2 of 3 sandboxes in use" and disables Create at the limit. |
| IBM Cloud Projects and Schematics quotas and rate limits | IBM Cloud | Retries with backoff and honours Retry-After; at a quota it says to remove an unused project or ask an Admin. |
| Code Engine free tier: Workplane scales to zero when idle | IBM Cloud | The first request after a quiet spell takes 10-30 seconds; MCP clients should retry. console_keep_warm (paid) keeps one instance running. |
| 25 active MCP keys and agent sign-ins per Workplane | Workplane | Checked before a key is made; offers to replace your oldest unused key, else an Admin revokes one. |
| 2 personal keys per member (7 or 30 days), 5 agent sign-ins per person | Your Admins (on or off) | Checked before a key is made; off means members ask an Admin. |

Workplane can't check these ahead, so it explains them when IBM Cloud answers: whether the account already has a Lite instance (that needs account-wide Resource Controller access Workplane doesn't have), account quotas in Projects and Schematics, and Event Notifications plan caps (the plan isn't readable through the Event Notifications API).

## What Workplane can do in your account

The console runs as its own identity (an IBM Cloud trusted profile), not as you. That identity can only:
- **manage its two team access groups** (`Users` and `Admins`), adding and removing members;
- **invite people into the account**, only when invites are on (the default);
- **manage its own App ID instance**, only when `signin_method` is `app-id`, for sign-in options and the sign-in page's look;
- **see, deploy, tag and undeploy projects in its resource group**, which takes Viewer on the group itself as well as Projects Editor (and, with `enable_project_discovery = true`, see every project in the account read-only, as suggestions for Admins);
- **create projects** anywhere in the account, which IBM Cloud doesn't let it limit to a group ([Creating projects](#creating-projects); off with `create_projects = false`). Whatever its access allows, Workplane lists only projects in its own resource group and the ones an Admin added;
- **use Schematics in its resource group** (Editor and Manager, which IBM documents for creating projects; they cover every workspace in the group). Workplane's code only reads workspace state, for live architecture diagrams and the self-destruct timer (it keeps only resource types, names and dependencies, never values);
- **read and write its own config bucket** (settings, notes and skills);
- **use watsonx.ai** for Ask;
- **manage the team catalog** it created;
- **read and write items in its own Code Engine project** (Writer; Code Engine IAM is per project), so notification webhook URLs saved in Customize land in its notify secret and apply at once.
- **add the projects it creates to the one click deploy profile's trust** (Editor on that one profile, when `one_click_deploy_profile` is on), so IBM Cloud Projects can deploy them; that profile's own access is described under **Deploy authorization** in [One click deploy templates](#one-click-deploy-templates).

With `llm_api_key_secret_crn` set, it can also **read that one Secrets Manager secret** (the AI provider key for Ask).

With `event_notifications_mode` on, it can **publish notifications to that one Event Notifications instance** (Event Notification Publisher), or manage its own `workplane-` destinations and topics there (Manager) when it created the instance or the Platform Team allows it.

When you link a GitHub repo, the console also uses the `github_token` you give it. That token should reach only that one repo, and every GitHub call goes to `api.github.com`.

It can't change other access groups, other buckets, other projects or anything else in the account.

### What members and Admins get in IBM Cloud

The two access groups give people only what they need outside Workplane:
- **Users:** Viewer on the resource group; Viewer on projects in it (they start, deploy and retry projects through Workplane); Viewer on the team catalog, their own access group and the Code Engine project; Viewer and Writer on watsonx.ai.
- **Admins:** everything Users have, plus Administrator on projects in the resource group, the team catalog and both team groups; Editor and Administrator on the Code Engine project and watsonx.ai.

Neither group can read the config bucket: settings, Activity, the audit log, MCP keys and OAuth grants are reached only through the app. Members are view-only in IBM Cloud Projects: they can open a project and read its configurations, outputs and logs, but can't create, edit, validate, approve, deploy or delete projects there. Workplane's own trusted profile does that for them (Projects Viewer and Editor in the resource group), under the team's catalog, timer and per-person rules, and records it in Activity. Admins keep Projects Administrator and can still work in the IBM Cloud console.

### Switch invites off

If you don't want the console inviting people into your IBM Cloud account, open the project configuration in IBM Cloud Projects, set `enable_invites = false` in the hidden inputs, then **Validate** and **Deploy**. After that:
- the console's `user-management` access drops from Editor to Viewer, so it can look up people already in the account but can't invite anyone;
- Admins can still add people who are already in the account as Users or Admins;
- to bring in someone new, invite them through `cloud.ibm.com` (**Manage → Access (IAM) → Users**) first, then add them in the console.

Set it back to `true` and deploy again to turn invites on.

## Security

Reviewing Workplane's access? [Who can do what, from spin up to spin down](access-lifecycle.md) follows every identity through a deploy and its removal, with the exact roles, the switches that narrow them and what to check afterwards.

- **Sign-in sessions last 12 hours.** After that, people sign in again. **Log out** ends only your own session (it needs a signed-in, same-origin request, so another site can't sign anyone out). Admins also have **Sign everyone out** (profile menu), which ends every session and is recorded in Activity.
- **One-time launch link:** `workplane_launch_url` works once, for 7 days after it was issued. Opening it doesn't use it up, so link scanners and chat previews can't use it up. The server checks the age against its own clock, and a missing or invalid issue time counts as expired. A redeploy doesn't extend it; `rotate_bootstrap_token` issues a new one, and so does clearing that input once it was set, or changing `signin_method`. A new link doesn't end sessions the old one started: if a link may have been stolen, also choose **Sign everyone out** in the profile menu.
- **Fail-closed sign-in:** every `/api/*` route needs a session whose email is in the team's `Users` or `Admins` access group. Anyone else gets `403`, and requests that aren't signed in get `401`. Without a users access group (`USERS_ACCESS_GROUP_ID` empty) sign-in is closed, except for Admins listed in `admin_emails`, instead of letting everyone in as a Member.
- **Admins stay in charge:** the last Admin can't be demoted or removed, nobody can remove themselves, and with passkeys only Admins who have a passkey count. Admins set by the deployment's `admin_emails` input can't be demoted in Workplane (change `admin_emails` instead).
- **In Workplane, projects start only from the team catalog**, for Admins too, and members can't go around it: they are view-only in IBM Cloud Projects (see [What members and Admins get](#what-members-and-admins-get-in-ibm-cloud) and **Governed deploys** below). On a template that allows the self-destruct timer, the team's timer policy always applies (no choice means the default timer; Never only when allowed). Every project creation is recorded in Activity with who, the template, the flavor and the timer.
- **Governed deploys:** members request a deploy and Workplane runs it under your team's rules, so nobody skips the guardrails.
  - **One door, with rules:** a project starts only from the team catalog and deploys only through Workplane (Deploy, Deploy again), with the team's catalog, self-destruct timer and per-person limits applied; only a project's owner or an Admin can deploy it.
  - **A full record:** every project start and deploy, each stage (validating, approving, deploying, deployed or failed) and who asked are in Activity.
  - **Members hold no deploy rights in IBM Cloud:** they are Projects Viewers, so a stolen member login can look at projects but not change or deploy them, and can't use the one click deploy profile from the IBM Cloud console.
  - **The powerful access is used by one tested app identity:** Workplane's own trusted profile (Projects Editor in its resource group) runs each validate, approve and deploy, and IBM Cloud Projects deploys with the one click deploy profile.
  - **Caveats:** Workplane's trusted profile and Admin accounts still hold that access (Admins keep Projects Administrator and can use the profile from the IBM Cloud console), so protect Admin accounts accordingly. It covers only Workplane's projects in its resource group; people with Projects roles elsewhere in the account are outside it.
- **Activity** keeps the latest 200 Admin entries and, separately, the latest 200 member entries, so member activity never pushes Admin actions out. It records Customize, notes, skills, catalog and sign-in page edits, team member invites, removals and role changes, team profile photos, project creation and rollbacks.
- **No stored cloud keys:** the app swaps its Code Engine compute-resource token for short-lived IAM tokens through a trusted profile. The profile's access:
  - `iam-groups` Editor on the two team groups only;
  - `project` Viewer and Editor on the resource group, to fill, validate, approve, deploy and undeploy projects for the team (Viewer on every project with `enable_project_discovery`; and with `create_projects`, a custom role for the whole account that can only create projects);
  - Viewer on the resource group itself, without which IBM Cloud Projects refuses to create a project in it;
  - `schematics` Editor, Manager and Reader on the resource group (IBM's documented access for creating projects, and to read workspace state);
  - `globalcatalog-collection` Editor, for the team catalog;
  - `cloud-object-storage` Writer on the config bucket only;
  - `codeengine` Writer on its own Code Engine project;
  - watsonx.ai (`pm-20`) Viewer and Writer;
  - App ID Manager, only when `signin_method` is `app-id`;
  - `user-management` Editor, to invite people into the account (Viewer when `enable_invites = false`);
  - `iam-identity` Editor on the one click deploy profile only (to add each new project to its trust), when `one_click_deploy_profile` is on;
  - optional: `secrets-manager` SecretsReader on the one `llm_api_key_secret_crn` secret, and `event-notifications` Publisher (or Manager) on its Event Notifications instance.
- **Read-only agent tokens**, as described above.
- **Configuration as code:** the GitHub token and webhook secret live in the Code Engine secret and never reach the browser or the logs. The webhook is HMAC-checked. Export, sync, rollback and relinking are Admin-only. Nothing secret or personal is ever written to the repo.
- **`https://` only** for every custom app and shortcut URL. The default apps and shortcuts are in `team-console-app/config/default-links.json`; set `DEFAULT_LINKS_URL` to load them from elsewhere at boot.
- **Demo mode is local only:** the app refuses to start with `DEMO_MODE=true` inside Code Engine.
- **IBM Cloud errors:** when a call to watsonx.ai, IAM, User Management, Projects, Catalog Management or App ID fails, Workplane keeps the service's HTTP status and IBM's transaction and request IDs. Admins see them in the error (`"upstream": {"service", "status", "transactionId", "requestId"}` in the API, and after the message in the UI) to quote to IBM support; they're also in the logs. Members get a short "IBM Cloud didn't answer as expected" message instead.

## What it costs

$0 on free plans for a typical team:
- **Passkey sign-in** (the default) needs no extra service, whatever the size of your team.
- **App ID**, for company SSO, Google or passwords: IBM bills App ID separately and it may not be free: check IBM's current App ID price. The Company SSO edition uses it. Company SSO (SAML) sign-ins cost nothing extra on top.
- watsonx.ai Lite, Object Storage Lite and the Code Engine free tier stop or scale to zero rather than bill; see [AI allowance](#ai-allowance).
- `console_keep_warm` (off by default) is the one input that leaves the free tier: one always-on Workplane instance, roughly US$20–25 a month.

Check App ID's current price on IBM's catalog page: <https://cloud.ibm.com/catalog/services/app-id>.

### Workplane subscription (coming soon, not available yet)

Workplane is also being registered as an IBM Cloud service (`workplane`) so a subscription shows on your IBM Cloud bill:
**Free** costs nothing, one per account, and **Standard** covers each additional Workplane at a monthly price:

| Standard Workplanes in the account | Price each, per month |
| --- | --- |
| 1 to 5 | US$149 |
| 6 to 15 | US$119 |
| 16 and up | US$89 |

Each price applies only to the Workplanes in its range. The first month is prorated by the days left in it, counting the
day you create the Workplane (UTC). Every month after that is charged in full, however short the use. IBM hasn't confirmed
the billing metric or the tiers yet, so this can still change before launch.
Workplane never reports usage itself: billing is based only on the service instance existing.

Until the service is in the catalog nothing changes, and the catalog doesn't offer the two Terraform variables kept for
it: `create_service_instance` (default `false`) will create the subscription, and `workplane_plan` (`free` by default,
or `standard`) will pick the plan. Leave them unset for now: turned on before the service is live, the deploy fails.
With `free`, a deploy will stop early if the account already has a free Workplane: set `workplane_plan = standard`. The service
broker that bills Standard lives in [`teamspace-broker/`](../teamspace-broker/README.md). It follows IBM's service
framework: Bearer CRN broker authentication, the enable/disable lifecycle (no new month is
charged while an account is suspended or an instance awaits reclamation), a configurable list of locations and optional IBM Cloud SSO on the
dashboard.

**Stopping billing.** Undeploying Workplane (`terraform destroy`, or undeploying its configuration in IBM Cloud
Projects, including a self-destruct undeploy) deletes the `workplane` service instance, and no later month is charged.
The month you delete it in is still charged (a first month at its prorated price); nothing is refunded for the days left.
To avoid another month, delete it before the 1st, 00:00 UTC. (One created less than an hour before you delete it isn't
charged for a second month.) A Workplane deleted and created again in the same month is
two Workplanes, each with its own charge. Restoring one during IBM's reclamation period doesn't charge the same month
twice, but months after the restore are charged. See the broker's [runbook](../teamspace-broker/RUNBOOK.md).

## Run it locally

```bash
cd team-console-app
DEMO_MODE=true npm start     # http://localhost:8080 with sample team data
DEMO_MODE=true DEMO_REPO=true npm start   # adds a built-in practice repo for Customize → Repo
npm test
```

## Change settings

Change settings through the project configuration in IBM Cloud Projects (open the hidden inputs, then **Validate** and **Deploy**), not by editing resources in the console. Projects reports manual edits as drift and the next deploy reverts them.

### Updating to a new version

A catalog **Update** runs the image of the new version: `app_image_reference` is empty by default and the image follows the release (`team-console:v<version>`, from `modules/team-console-core/release.tf`). A workspace that still stores an older official tag (from versions before 2.6.1) is upgraded too; you can also clear that value in the workspace variables. Set `app_image_reference` only to override deliberately, such as a digest (`…/team-console@sha256:…`) or your own registry. The sign-in page look you set in **Customize** is kept: Terraform sets it only when it creates it. Check the running release at `<console>/healthz` (`version`).

Deployed with Terraform 1.12? [Upgrade the workspace's Terraform version](support.md#upgrade-terraform-on-existing-deployments-before-29-january-2027) before 29 January 2027, for Workplane and for projects on a self-destruct timer.

Works with OpenTofu: the Terraform in `solutions/` and `modules/` is checked in CI with OpenTofu 1.10 and 1.13 (`tofu init`, `validate` and `fmt -check`; [CI](ci.md#opentofu)). IBM Cloud Projects and Schematics still run Terraform 1.14.9. The watsonx.ai module is not in the OpenTofu registry yet, so with `tofu` fetch it from its GitHub release tag by the same version (`git::https://github.com/terraform-ibm-modules/terraform-ibm-watsonx-ai.git?ref=v<version>`). The same pinned providers resolve on registry.opentofu.org. Don't reuse the committed `.terraform.lock.hcl` files with `tofu`: they name registry.terraform.io.

**Going back to 2.8.5 or earlier with a team repo:** first remove `cards`, any `"cards"` under `homeLayout`, and any `cards-…` under `governance.prRequiredFor` from `console.json`, and any skill with `fallback_mode: card_form` (such as `skills/make-a-card/`). Those versions refuse the whole folder otherwise. `cards/` can stay: they ignore it.

### Fleet policy: settings the Platform Team sets or locks

A Platform Team running many Workplanes can set Admin settings for all of them with the `fleet_policy` input (JSON). Empty, the default, changes nothing.

```json
{
  "defaults": { "assistant.enabled": true, "aiMonthlyTokensPerPerson": 20000, "sampleData": false },
  "locked": ["aiMonthlyTokensPerPerson"]
}
```

- **Keys** are console.json paths and use the same schema as the team repo (`workplane_config` takes the same settings in console.json shape). Every Admin setting is a key: look (title, logo, theme, colors, fonts, icon pack), Home layout, apps and shortcuts, the AI assistant, MCP, agent actions, the self-destruct timer, notes and broadcasts. One key is applied by Terraform at deploy time: `orchestrate.autoRegister` replaces the `auto_register_orchestrate` input. The full list is in the table below; a CI test (`test/fleet-parity.test.js`) fails when a new console.json setting isn't a fleet key, or is missing from this table or the input descriptions.
- **Not fleet keys:** per-project data (`pinnedOutputs`, `projectRepos`) and `governance.prRequiredFor`, which lives only in the team repo.
- **Themes and colors.** Setting `brand.theme` applies the theme's full light and dark colors. Locking it also locks the colors, so Admins can't tweak them; set `brand.tokens` too to fix particular colors on top of the theme.
- **defaults** apply when the policy changes, like `workplane_config`; Admins can change them afterwards. With a team repo connected the repo stays the source of truth for defaults.
- **locked** keys need a default. They always win: Customize shows them disabled with a **Locked by Platform Team** tag, the API answers `403` with the reason, and a repo import or pull request can't change them.
- An invalid policy changes nothing and says why in Activity. Applies and changes are recorded there as *fleet-policy*.
- Agents read the effective policy, read-only, as `fleetPolicy` in the MCP resource `team://config`.

**Every fleet_policy key**

<!-- fleet-settings:begin (generated by team-console-app/scripts/fleet-docs.js) -->
| Key | Setting | Type | Default | Lockable |
| --- | --- | --- | --- | --- |
| `title` | Console title | string | `"Workplane"` | yes |
| `brand.icon` | Logo | `team` / `grid` / `compass` / `shield` / `spark` / `custom` | `"team"` | yes |
| `brand.customIconUrl` | Custom logo URL | https URL or empty | none | yes |
| `brand.theme` | Theme | `carbon-white` / `carbon-g10` / `carbon-g90` / `carbon-g100` / `high-contrast` / `ocean` / `forest` / `dusk` / `sand` | `"carbon-white"` | yes |
| `brand.tokens` | Colors | object | the theme’s colors | yes |
| `brand.iconPack` | Icon pack | `carbon` / `lucide` / `phosphor` / `tabler` | `"carbon"` | yes |
| `brand.fonts.text` | Text font | `plex-sans` / `plex-serif` / `inter` / `source-sans-3` / `atkinson` | `"plex-sans"` | yes |
| `brand.fonts.headings` | Headings font | `plex-sans` / `plex-serif` / `inter` / `source-sans-3` / `atkinson` | `"plex-sans"` | yes |
| `brand.fonts.code` | Code font | `plex-mono` / `jetbrains-mono` | `"plex-mono"` | yes |
| `assistant.name` | Assistant name | string | `"Workplane"` | yes |
| `assistant.subtitle` | Ask subtitle | string | `"How can I help your team today?"` | yes |
| `assistant.icon` | Assistant icon | `spark` / `bot` / `brain` / `orbit` / `compass` / `custom` | `"spark"` | yes |
| `assistant.customIconUrl` | Custom assistant icon URL | https URL or empty | none | yes |
| `homeLayout.order` | Home section order | array | `["ask","cards","glance","apps","projects","shortcuts"]` | yes |
| `homeLayout.hidden` | Hidden Home sections | array | none | yes |
| `apps` | Apps | array | bundled set | yes |
| `shortcuts` | Shortcuts | array | bundled set | yes |
| `skillLabels` | Skill button labels | object | starter labels | yes |
| `assistant.enabled` | AI assistant | boolean | `true` | yes |
| `aiMonthlyTokensPerPerson` | AI tokens per person | integer 0–10000000 | `30000` | yes |
| `aiAllowanceRequests` | AI allowance requests | boolean | `true` | yes |
| `notesMode` | Team notes editing | `everyone` / `admins` | `"everyone"` | yes |
| `sampleData` | Demo mode | boolean | `false` | yes |
| `skillOrder` | Team skill order | array | none | yes |
| `statusPulse.ciAlerts` | Status pulse CI alerts | boolean | `true` | yes |
| `statusPulse.repoAlerts` | Status pulse repo alerts | boolean | `true` | yes |
| `broadcasts.enabled` | Broadcast banners | boolean | `true` | yes |
| `activity.adminsOnly` | Activity: Admins only | boolean | `false` | yes |
| `activity.hiddenTypes` | Activity: types hidden from members | array | none | yes |
| `cards.enabled` | Cards | boolean | `true` | yes |
| `cards.teamPins` | Chips on everyone’s Home | array | none | yes |
| `assistant.model` | Ask model | string (model id) | deployment default | yes |
| `assistant.attachments` | Ask attachments | boolean | `true` | yes |
| `mcp.enabled` | MCP server | boolean | `true` | yes |
| `mcp.userTokens` | MCP: member self-service keys | boolean | `true` | yes |
| `mcp.oauthEnabled` | MCP: OAuth sign-in for agents | boolean | `true` | yes |
| `mcp.oauthMaxSessionDays` | MCP: OAuth sign-in length (days) | integer 1–90 | none | yes |
| `mcp.scope.projects` | MCP: projects and outputs | boolean | `true` | yes |
| `mcp.scope.notes` | MCP: team notes | boolean | `true` | yes |
| `mcp.scope.skills` | MCP: team skills | boolean | `true` | yes |
| `mcp.scope.diagrams` | MCP: architecture diagrams | boolean | `true` | yes |
| `ephemeral.defaultTtlHours` | Self-destruct timer: default | integer 1–2160 | `72` | yes |
| `ephemeral.maxTtlHours` | Self-destruct timer: maximum | integer 1–2160 | `168` | yes |
| `ephemeral.allowNever` | Self-destruct timer: allow Never | boolean | `true` | yes |
| `ephemeral.maxActivePerUser` | Self-destruct timer: sandboxes per person | integer 0–100 | `3` | yes |
| `deploy.allowedResourceGroups` | Deploys: allowed resource groups | array | none | yes |
| `notifications.enabled` | Notifications | boolean | `true` | yes |
| `notifications.routes` | Notifications: routing | object | `{"approval.pending":["slack","teams","webhook","en"],"approval.approved":[],"approval.denied":[],"selfDestruct.warning":["slack","teams","webhook","en"],"selfDestruct.extended":[],"selfDestruct.tornDown":[],"selfDestruct.failed":["slack","teams","webhook","en"],"project.deployFailed":["slack","teams","webhook","en"],"project.drift":[],"project.incident":["slack","teams","webhook","en"],"team.redAlert":["slack","teams","webhook","en"],"team.memberInvited":[],"team.memberRemoved":[],"team.adminDemoted":["slack","teams","webhook","en"]}` | yes |
| `agents.writeEnabled` | Agent actions | boolean | `false` | yes |
| `agents.readOnly` | All agents read-only | boolean | `false` | yes |
| `agents.actions.extend_self_destruct` | Agent action: Extend a self-destruct timer | `allowed` / `approval` / `off` | `"approval"` | yes |
| `agents.actions.start_project_from_team_catalog` | Agent action: Start a project from the team catalog | `allowed` / `approval` / `off` | `"approval"` | yes |
| `agents.actions.add_team_note` | Agent action: Add to team notes | `allowed` / `approval` / `off` | `"approval"` | yes |
| `agents.actions.propose_skill` | Agent action: Propose a team skill (always reviewed) | `allowed` / `approval` / `off` | `"approval"` | yes |
| `agents.actions.pin_project_output` | Agent action: Pin or unpin a project output | `allowed` / `approval` / `off` | `"allowed"` | yes |
| `agents.actions.reorder_apps` | Agent action: Reorder the owner's own apps | `allowed` / `approval` / `off` | `"allowed"` | yes |
| `agents.actions.post_broadcast` | Agent action: Post a broadcast banner (Admin-owned keys only) | `allowed` / `approval` / `off` | `"off"` | yes |
| `agents.actions.clear_broadcast` | Agent action: Clear the broadcast banner (Admin-owned keys only) | `allowed` / `approval` / `off` | `"off"` | yes |
| `orchestrate.autoRegister` | watsonx Orchestrate auto-register | boolean | `auto_register_orchestrate` input | yes |
| `orchestrate.writeAccess` | watsonx Orchestrate write access (Admin creates the write key) | boolean | `orchestrate_write_access` input | yes |
| `assistant.provider` | Ask AI provider | `watsonx` / `openai_compatible` | `ai_provider` input | yes |
| `assistant.fallbackToWatsonx` | Ask: fall back to watsonx.ai when the external provider fails | boolean | `ai_fallback_to_watsonx` input | yes |
| `notifications.manageDestinations` | Notifications: manage Event Notifications destinations (Manager role on that instance) | boolean | `event_notifications_manage_destinations` input | yes |
<!-- fleet-settings:end -->

**Example: a customized fleet.** Every Workplane gets the company look and a fixed AI budget, members can't mint their own MCP keys, agents need approval to start projects, and watsonx Orchestrate registration is on everywhere. Teams can still change the title, apps and everything not locked.

```json
{
  "defaults": {
    "brand.theme": "ocean",
    "brand.fonts.text": "atkinson",
    "brand.fonts.headings": "plex-sans",
    "brand.fonts.code": "jetbrains-mono",
    "homeLayout.order": ["ask", "apps", "projects", "glance", "shortcuts"],
    "assistant.enabled": true,
    "aiMonthlyTokensPerPerson": 20000,
    "mcp.userTokens": false,
    "agents.writeEnabled": true,
    "agents.actions.start_project_from_team_catalog": "approval",
    "ephemeral.maxTtlHours": 72,
    "notesMode": "admins",
    "orchestrate.autoRegister": true
  },
  "locked": ["brand.theme", "aiMonthlyTokensPerPerson", "mcp.userTokens", "agents.actions.start_project_from_team_catalog", "ephemeral.maxTtlHours", "orchestrate.autoRegister"]
}
```


## Views and accessibility

Admins switch between **Admin view** and **User view** from the header switcher; User view shows Workplane exactly as members see it (the switcher's description says so; nothing is added to Home). The switcher keeps the same width in both views, so the header never moves.

Workplane targets WCAG 2.2 AA plus 7:1 body text, 44 px targets, a thick focus ring and reduced motion: see [Accessibility](accessibility.md). Your system's reduce motion setting turns animations off; **Profile → Accessibility → Keep notifications until dismissed** keeps every message until you close it, on that device. **About Workplane** (Profile, or the footer) shows the version, the independence statement, third-party licences and support contacts.
