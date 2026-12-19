# Changelog

All notable changes to Enterprise Vibes Clubhouse. Versions follow [semantic versioning](https://semver.org/).

## v2.6.3

- **Your one-time sign-in link is easy to find.** IBM Cloud Projects hides sensitive outputs and can't show them, so nobody could read the launch link there. The new **`launch_link_page`** output opens the IBM Cloud page that holds it: choose **Show** next to the value, then open the link. The link still works once, for 7 days, and nothing else about sign-in changes. It needs access to the deployment's Code Engine project.

## v2.6.2

- **Now published by Quo Vadimus.** The sign-in pages, support details and docs name Quo Vadimus instead of Best Practice, and support and security reports go to **support@brendanfitzpatrick.club**. Nothing about how it works, or your data, changes.

## v2.6.1

- **Sign-in steps are limited per caller.** Launch links, invite links and passkey sign-in each allow about 15 tries a minute from one address, so an office behind one address is fine. After that the studio answers "Too many sign-in attempts just now. Wait a minute, then try again." (`429` with `Retry-After`). An overall ceiling, far above what one person does, catches callers that pretend to be many; the launch link, your way back in, is left out of it. Nobody already signed in is affected, and the log notes each refusal without the address.
- **Every page around sign-in has the studio's look,** as the App ID page did: the Clubhouse mark on Carbon Gray 100, with the independence statement. That includes "launch link not valid", "sign-in link expired" and the new "try again in a minute".

## v2.6.0

**Before you update: how do you sign in?** Passkeys are the new default, and a deploy with the default deletes the App ID instance this deployment created. Your site, versions and saved data stay.

- **To keep App ID** (Google, or email and password), set the hidden input `signin_method` to `app-id` in the same edit, before you deploy. Nothing about your sign-in then changes.
- **Company SSO from the separate "Company SSO (SAML)" add-on:** set `signin_method` to `app-id` first. Your main deployment can't see the add-on, and would remove the App ID instance it needs.
- **Company SSO set with the `sso_idp_*` inputs, or your own App ID instance:** App ID stays, with nothing to do.
- **To move to passkeys,** deploy, then open the new `studio_launch_url` and create your passkey. Colleagues you invited need a new link from **⋮ → People**.

**What's new**

- **Sign in with a passkey: Face ID, Touch ID, a security key or your device PIN.** The studio checks it itself, so App ID isn't needed any more. There's no password, and a passkey only works on your studio's own address, so a look-alike page can't use it. [Sign-in options](README.md#sign-in-options).
  - Add a second device in **⋮ → Your Passkeys**, so losing one doesn't lock you out. If you lose them all, [get a new launch link](README.md#lost-your-passkey-or-the-launch-link).
  - **Invite colleagues with a link.** Enter their email in **⋮ → People**, copy the link and send it. It works once, for 7 days, and they create their own passkey with it. No email goes out.
- **The network rule now blocks.** Only the apps, IBM Cloud Projects and the IPs in `allowed_admin_ips` reach your bucket, even with a valid key. Until now the default only logged what it would have blocked. Do you open the bucket in the IBM Cloud console, or run Terraform on your own computer? Add your IP first. To log without blocking, set `cbr_enforcement_mode` to `report`.
- **Signing out ends a session everywhere before it can change anything.** Every change is checked against the sign-outs on record at that moment, also one that was already on its way. Removing a passkey ends your other sessions and asks you to confirm it's you if you signed in more than 10 minutes ago.
- **A watched repo's webhook secret is kept encrypted,** so whoever can read the bucket can't publish to your site with it. The update does this for you, and the webhook in GitHub stays as it is. If the studio's own session secret ever changes, it asks you to connect the repo again.

## v2.5.3

- **Change the menu, header or footer on every page at once.** Ask "Add Pricing to the menu" and the AI builder lists the pages that would change. Choose **Change 5 pages** and they all change in one save, with one **Undo**; or change only the page you see. The AI gets just the menu, not five whole pages, so on our five-page test site it takes about 650 tokens instead of 18,800 (the studio's own estimate). Each page keeps what's its own: the marked current item, links that fit its folder, an extra line. A page without that part, or with a very different one, is left alone and named.
- **If someone saves while the AI works, their change stays.** The new menu is put into the pages as they are then. If the AI's answer isn't sound HTML, loses an embedded image or touches a script you didn't ask about, or if a page fails the Carbon check in `enforce` mode, nothing is changed. If a link or image would go that you didn't ask to remove, or if the AI adds an iframe, an object, an embed or an event handler such as `onclick`, you see the change before it's saved.
- **The AI builder follows the preview.** Click a link in the preview and your next message is about the page you now see. When the studio can't tell which page that is, or the page changes while you're writing, it asks. Your files, share links and public site are unchanged.
- **One stylesheet for the look of all pages.** A page the AI makes from the starter gets its colours, fonts and spacing in `styles.css`. When your pages share a stylesheet, "Make every page darker" changes that one file. When they each have a copy of the same styles, the AI builder offers to move them to one `styles.css` first; that uses no tokens, and your site isn't restructured unless you say so.
- **For agents and scripts:** `PUT /api/site/files` saves several files as one version, all of them or none, with the same optional `baseSha` check per file.
- **A save that is refused never touches your site, and one that breaks off gets finished.** Every save is now added as a new version first and then put live. If storage fails in between, the studio says so (`503`, `code: "saved_not_live"`) and puts the rest live on its next request; until then visitors may see old and new files side by side. Two saves at the same moment? The second one is refused with "try again".
- **An undeploy deletes the AI project too.** It did in every trial undeploy of this release. If watsonx ever refuses, as it did before v2.5.2, the project stays, the undeploy goes on, and its log says how to delete it. It also stays if it holds work of your own or another app uses it, and a project you supplied is never touched. Existing deployments get this with the update. [When it stays](docs/undeploy.md#the-ai-project).
- **An update no longer makes a second AI project.** The update to v2.5.2 may have added another watsonx.ai project with the same name. The deploy now keeps the project you have, and makes one only on a first deploy or when you ask for a new one with `renew_ai_project` after deleting the old one. Two projects with the same name in watsonx? Check which one **Security Posture → AI project** opens before you delete the other.
- **The AI builder just says what it changed.** No more "Here is a brief 1-sentence summary of the change:" in front.
- **A simpler header.** Every edition has the same two buttons: **Launch** (it was Open) and **Work with AI**, which holds the AI builder and Agent Connect. Everything else is in **⋮**: **History**, **People**, **Upload**, **Share**, **Export**, Security Posture and Sign Out. The studio opens with the AI builder beside your page.
- **No more code view.** You can't edit a file's code in the studio any more, so **Save & Deploy** and "unsaved changes" are gone too. Change your site with the AI builder, your own agent, an upload or a repo. Agents and the API still read and write files.
- **The AI builder works out which file to change.** It's the page you see, or the one you name ("on the about page"). If your message fits several files, it asks before anything goes to the AI. **Change another file instead** on an answer takes the change back and asks which file. With a single page you never see a file name. If all of a page's styles are in your own stylesheet, a request about looks changes that.
- **AI suggestions don't get lost.** Each one stays until you apply it, reject it or get a newer one for the same file, also after a failed save, a reload in the same tab or a new sign-in. Signing out clears them in every tab. The **Undo** link goes when you reload; **History** still has the earlier version.
- **The AI no longer overwrites newer work.** If an agent, a repo or another tab changed the file, the studio says what changed and you choose, before it asks the AI, applies or undoes. For agents and scripts, `PUT /api/site/file` takes an optional `baseSha` that does the same check. A save it refuses doesn't go live.
- **The studio says only what it knows about a save.** If the answer gets lost, it looks at your site first, and says so if it can't tell.
- **When the Carbon check refuses a change,** your next message takes the suggestion and its errors along, so "Fix the errors" works. For a menu, header or footer on several pages only "Fix the errors" does that; if the error is somewhere else on a page, the studio says where and uses no tokens.
- **Quick Vibes are pills by the message box,** on one line that scrolls sideways, so there's more room for the conversation.
- **AI tokens at a glance.** The AI builder shows how much of this month's free allowance is left. Click it for the exact numbers and the reset date.
- **Connect a repo** is the second tab in **Upload**.
- **Carbon check results are where you need them:** in the AI builder after an AI change, and in Upload after an upload or a new page.
- **Narrower panels.** Every panel has the same width in every edition, so you see more of your page.
- **The preview changes size smoothly.** Switching between full size, tablet and phone now animates in both directions and stays centred; full size used to jump.

## v2.5.2

- **Undeploying through IBM Cloud Projects works.** It failed on the watsonx.ai project ("Cannot delete the project due to failure retrieving active jobs and runtimes"): watsonx refused a check it makes before deleting, for a reason we don't know. The studio now looks after its AI project itself, and neither an update nor an undeploy depends on it.
- **Your AI project stays when you undeploy, unless you delete it first.** It costs nothing by itself. Open **⋯ → Security Posture → AI project → Delete AI project** before you undeploy. watsonx may refuse, as it did for the undeploy; then the studio says so and who can delete it, and you can undeploy all the same. [What stays behind](docs/undeploy.md#what-stays-behind).
- **The studio says what's wrong with its AI project.** If it was deleted or couldn't be made, the AI builder says so and what to do. To get a new one, change the new hidden input `renew_ai_project` to any new value and deploy. A deploy never fails because of the AI project.
- **You can join your AI project.** **Security Posture → AI project → Add me as an Admin** adds you, so you can open and delete the project in watsonx. It's offered once you've signed in with Google, company sign-in, or the owner email the deployment was set up with. If watsonx refuses, the studio shows another way in and who can do it.
- **Changed outputs:** `watsonx_ai_project_id` is now empty unless you gave an existing project. `watsonx_ai_project_name` is new.

**Updating an existing deployment**

- Your AI project, its ID and the assistant stay as they are. The studio goes on with the ID it had; Terraform only stops keeping track of the project.
- The update also makes the studio an Admin of that project, so it can add you or delete it when you ask. That works when the update is deployed with the same trusted profile, or by the same person, as the first deploy. Otherwise the assistant works as before, and **Security Posture** says [how to delete the project](docs/undeploy.md#delete-an-ai-project-the-studio-cant-delete).
- **Earlier Terraform state holds storage keys.** Until now Terraform saved watsonx's full description of your AI project, with its storage keys. The update takes it out of the current state, but earlier versions of the state in IBM Cloud Schematics may still have it, and anyone who can read that state can read the keys. IBM doesn't document how far these keys reach, so treat them as keys to the whole Object Storage instance, which can also hold your site and other deployments' data. [How to replace them](docs/undeploy.md#replace-the-storage-keys).

## v2.5.1

- **The catalog's product version matches the release.** Clubhouse and its two add-ons said 2.1.2, which IBM's *Add product* offered as the version when they were added to another catalog. CI now keeps them equal.
- **[Upgrading an existing workspace to Terraform 1.14](docs/support.md#upgrade-terraform-on-existing-deployments-before-29-january-2027)** has steps that work. The Schematics console can't change the version of a catalog workspace, and updating the catalog version doesn't either; the guide gives the commands to run in IBM Cloud Shell.
- **No password in the outputs.** The `admin_initial_password` output is gone. It showed a generated password that stayed valid, to anyone who could read the configuration's outputs. App ID still needs a password to create the owner's user, so one is generated and never shown. You get in with Google, the emailed set-your-password link, **Forgot password?**, or the launch link.
- **The launch link expires after 7 days.** `studio_launch_url` works once, within 7 days of being issued, checked against the server's clock. An expired link says what to do, or takes you in if you're already signed in. For a new one, change `rotate_bootstrap_token` to any new value and deploy: that works at any time, so you can't be locked out. Don't clear the input afterwards, which issues a new link too. A new link doesn't end sessions the old one started, so if a link may have been stolen, also choose **Sign Out**, which ends every studio session.
- **`rotate_admin_password` now only stops the current password.** It puts a new random password, which nobody can see, on the owner's App ID user, even if you had set your own. Clearing the input does the same. Use it to retire a password you no longer trust.
- **A redeploy doesn't undo your password because the App ID account changed.** A lock after failed sign-ins, a new display name or status, or turning the account off no longer counts as a change to the owner's user. New deployments also create that user with a lower-case email, so a difference in letter case can't cause one.

**Updating an existing deployment**

- Nothing is recreated or reset: your App ID user, the password you set, your site and an unused launch link all stay. The link's 7 days start at the update.
- **Still signing in with the generated password?** It keeps working, but you can't look it up after the update. Set your own with **Email me a link to set my password** on the sign-in page, which also stops the old one. No email? Use Google, or get a new launch link ([how](README.md#lost-the-launch-link-and-the-password)).
- **Never used it, or shared the outputs?** Set your own password, or change `rotate_admin_password` and deploy, so the old one stops working.
- If a script or another configuration reads `admin_initial_password`, remove that reference first.

## v2.5.0

**Deploying**

- **Terraform 1.14.** Every Clubhouse flavor, add-on and starter template now deploys with Terraform 1.14.9 instead of 1.12.2. IBM Cloud Schematics stops all jobs on Terraform 1.12, undeploy included, after 29 January 2027. **Existing deployments need a one-time workspace upgrade before then:** see [docs/support.md](docs/support.md#upgrade-terraform-on-existing-deployments-before-29-january-2027). CI now fails on a missing, mixed or retired Terraform version in the catalog.
- **The network rule is optional.** New hidden input `enable_cbr` (default `true`, so existing deployments are unchanged): `false` creates no Context-Based Restrictions zone or rule, for deployers without that account-level role, such as Workplane's one click deploy. The `cbr_rule_id` output is then empty and Security Posture says the rule is off.
- **Least privilege for watsonx.ai.** The studio's trusted profile gets **Viewer and Writer** on watsonx.ai Runtime instead of Viewer and Editor, the same as Workplane.
- **Internal Tools uses a current model.** The flavor preset the withdrawn `ibm/granite-3-3-8b-instruct`; it now uses `ibm/granite-4-h-small` like the others.
- **The DevSecOps add-on is no longer offered** on Carbon and Internal Tools until it is listed in the IBM Cloud catalog.
- **Undeploy guide and warnings.** [docs/undeploy.md](docs/undeploy.md) lists what goes and what stays. The README, the catalog listing and the `getting_started` output now warn that deployments in one account share Lite instances, so undeploying the one that created them deletes the others' data too, and that watsonx.ai setup turns on the account-wide `force_account_scope` setting, which stays on.

**Signing in**

- **An expired sign-in recovers by itself.** It restarts once, then shows a short page with a way back in. People signing in to a hosted tool return to that tool and page, not the owner's studio sign-in. Reloading a finished sign-in, a used launch link or a used tool ticket takes someone who is signed in straight in.
- **Colleagues' first password.** The set-password email is neutral (the owner and invited colleagues share one App ID template), and after setting a password colleagues go on to their tools instead of the studio.
- **An Object Storage outage no longer looks like being signed out.** The studio still refuses access, but says IBM Cloud isn't responding. The hosted site and sign-in pages show a friendly outage page, and Sign Out says when it couldn't end other sessions.
- **Fixed: a crafted return path** (`/.//host`) could send someone to another site after a hosted-tool sign-in.

**Agents and AI**

- **An agent's preview link can't change saved data.** The link an agent token gets opens every page and reads saved data, as `data_query` does, but can't add, change or delete items. It used to carry the owner's rights. An agent can still publish page JavaScript, which runs with the owner's data rights when the owner opens the page.
- **A used-up watsonx.ai allowance is reported as that**, not as a setup fault.

**Studio**

- **Header with reduced motion:** buttons no longer overlap while resizing between about 1080 and 1280 px.
- The **Starting point** menu has one arrow, and Security Posture no longer claims the Object Storage plan is always Lite.

**Docs and checks**

- Corrected what the docs say about the site app with Internal Tools on, the App ID Writer role, automatic apply of AI edits, what Sign Out ends, share links in Internal Tools, which inputs are hidden, and the Lite instance lookup. The README permissions include Cloudant.
- CI now fails on placeholder add-on IDs, unsupported watsonx.ai models, stale release links or image tags, and checks flavor feature titles against the naming rules.

## v2.4.4

- **Webhook deploys answer at once.** `POST /api/hooks/github` checks the signature and payload, replies `202` and deploys in the background, so GitHub no longer reports timeouts for large sites. The Code panel shows the outcome (deploying → deployed, or failed with the reason), stored in the bucket.
- **Duplicate deliveries are skipped.** A redelivered `X-GitHub-Delivery` id (last 50 kept) or a push of the commit that is already live or deploying gets `200` "already deployed" and uses no quota.

## v2.4.3

- **Accessibility.** The empty-site upload zone is no longer a button around a button (Choose file is the keyboard control); the Deploy shortcut hint has full contrast; Deploy's and the version list's Changes button names include their visible text. The browser smoke test fails on these again.
- **Projects next steps are short:** the highlighted next step in IBM Cloud Projects is one line; the full first-run guide moved to the new `getting_started` output.
- **Open your studio from Projects.** New `site_url` output for the hosted site (`hosted_site_url` stays as a deprecated alias with the same value). `studio_url`, `site_url` and `studio_launch_url` descriptions now say what to do first: open the sensitive launch link once (reveal it in the configuration's Outputs), then bookmark `studio_url` and sign in as the owner. Projects keeps showing the **Open your studio** next step from the `next_step_*` outputs; the catalog manifest's output descriptions match.

## v2.4.2

- **The image follows the version.** `app_image_reference` now defaults to empty and both apps run `enterprise-vibes:v<release>` from `solutions/quickstart/release.tf`, so a catalog Update no longer keeps a stored old image. A stored older official tag is treated as a stale default; other values (a digest, another registry) stay deliberate overrides.
- **Plain words when IBM Cloud is down.** When the studio's IAM token exchange or an Object Storage call fails with a 5xx, a timeout or no connection, the studio says so ("IBM Cloud sign-in (IAM) isn't responding right now, so the studio can't reach your site's storage. This is on IBM Cloud's side; try again in a few minutes.") with an IBM Cloud status link and the upstream status, instead of a generic error. Reads and the token exchange get a timeout and one retry first. Scale-to-zero wake-up errors are unchanged and still retried by the studio page.
- **Regenerate prompt.** Agent Connect → Active keys has **Regenerate prompt** per key: keys are hashed, so it issues a replacement with the same name and expiry choice, revokes the old key and shows the new prompt once ("New key created — paste this prompt into your agent again (the old key no longer works)."). The 5-key cap is unaffected. Both events are logged as `audit` lines.

## v2.4.1

- **Undeploy works on a used site.** The site bucket is created with `force_delete`, so destroying a deployment that holds files no longer fails with BucketNotEmpty. Export a ZIP first to keep the site.

## v2.4.0

- **Keep the site warm (optional):** new hidden input `site_keep_warm` (default `false`). When on, the hosted-site app keeps one instance running, so the first visit after idle no longer waits 10–30 seconds or sees a platform `500 activator request timeout`. It leaves the Code Engine free allowance (roughly US$10 a month at list prices); the studio still scales to zero.
- **Stricter script policy (optional):** new hidden input `site_csp_mode`: `relaxed` (default, unchanged) or `strict`, where hosted pages may run only their own script files (plus Carbon at `/_carbon/` and Vibes Data's `_data/client.js`): no inline scripts and no third-party script hosts. Posture reports `siteCspMode`; the agent guide warns agents in strict mode.
- **Waking up after idle:** the agent guide, IBM Bob skill, `llms.txt` and the MCP `initialize` instructions now say a first request can take 10–30 seconds or return `500`/`502`/`503`, and to retry with backoff for up to ~60 seconds. Studio reads retry platform wake-up errors on their own.

## v2.3.3

- **Preview shows modern builds:** the studio preview now allows same-origin for any preview on the site's own host, so Vite, Next and Astro builds (module scripts loaded with `crossorigin`) and pages that use `localStorage` no longer show a blank screen. The single-origin fallback stays fully sandboxed.
- **Download any file:** `GET /api/site/file?path=…` returns a live file's raw bytes, images and fonts included, so agents can back up and round-trip a site without the preview link. MCP `read_file` points to it for binary files.
- **Hashed assets are cached:** content-hashed files in `assets/`, `_next/static/` and `_astro/` are served with `max-age=31536000, immutable`; HTML and other files still revalidate on every visit.
- **Agent guide:** lists exactly what an agent token can and can't do, and tells agents that a `500` right after an idle spell means the app is waking up, so retry.

## v2.3.1

- **Studio header:** brand and preview controls on the left; Upload, Code, AI builder, Share & export, Open and ⋮ right-aligned, with **Save & Deploy** pinned at the far right. Icon-only controls are 44 px+ squares. As the window narrows, every action label drops to an icon at once, then the lowest-priority actions move into ⋮ (same icon, label and panel); Save & Deploy shortens to "Deploy", then an icon, and on phones the preview controls move into ⋮. The edition label moved from the header into ⋮. Drag to reorder now needs Alt (Option) held, so the grab cursor only shows then.
- **Agent Connect is one prompt:** pick a key name and expiry (30 days by default), click **Generate prompt** and paste it into your agent. The key appears once, inside the prompt. Keys are listed under *Active keys*; per-agent configs and AGENTS.md moved under *Advanced*.
- **Upload:** one line ("Drop an HTML file or a ZIP of your site."), **Choose file**, and **Working with AI?**, which opens Agent Connect. The starter page says the same.
- **Panels:** larger fields, labels above, consistent spacing and type scale; read-only values (such as the sharing mode) are plain text instead of outlined badges.
- **Preview:** fills the stage edge to edge while resizing, with no white flash.

## v2.3.0

Version 2.2.x tags belonged to Team Console before it got its own `tc-v` line, so Vibes moves from v2.1.2 to v2.3.0.


- **Studio: one header.** The preview toolbar is gone and the preview gets the full height. The header holds the preview sizes, **Reload** and a new **Screenshot** button (saves the preview, as shown, as a PNG; the browser asks to share the tab), then **Open** and **Save & Deploy**, then the panels: Upload, **Code** (Code | History | Connect a repo), AI builder (AI builder | Agent Connect), **Share & export** (share links, Revibe links and the ZIP or HTML export in one panel) and **People** (People | Data, each shown when it's on). The header still never wraps: labels turn into icons, then the rightmost panels move into ⋮. The saved drag order resets once. Status messages float over the preview and clear themselves.
- **Team Console** now has its own changelog ([team-console-app/CHANGELOG.md](team-console-app/CHANGELOG.md)) and release line (`tc-vX.Y.Z` tags).
- **Vibes listing:** a clearer short description.
- **Shared code:** `app/src/errors.js`, `mutex.js` and `iam.js` now come from the shared da-kit (v0.1.0), also used by Team Console and the Meeting Toolbox. CI fails if a kit file is edited by hand (`ci/check-da-kit.mjs`). No behaviour change for the studio.
- **DevSecOps pipelines add-on (paid, optional).** A new catalog product, `enterprise-vibes-devsecops`, deploys IBM's DevSecOps Application Lifecycle Management toolchains (Deploy to Code Engine) to build, scan and deploy your site or app repository. **It costs money** (roughly \$40 to \$420 a month; see [docs/devsecops-addon.md](docs/devsecops-addon.md)). The Carbon and Internal Tools flavors offer it as an optional add-on, off by default; Quickstart never does. Its offering ID in the main product is a placeholder until it is onboarded.
- **IBM-recommended checks.** Pre-commit hooks adapted from IBM's terraform-ibm-modules template (terraform fmt, validate, tflint and trivy; checkov; IBM detect-secrets with `.secrets.baseline`; YAML/JSON; shellcheck; hadolint; catalog validation) run on every pull request. The catalog parity check moved to `ci/validate_catalog.py`.
- **On-demand deploy tests.** `tests/` gains IBM Cloud Projects tests for every flavor (`testaddons`), run only from the manual *Deploy tests* workflow with the `IBMCLOUD_API_KEY` secret. The tests clear their soft-deleted Code Engine projects so the 20-project quota isn't used up.

## v2.1.2

A tidier studio.

- **Header:** the edition (Quickstart, Carbon or Internal Tools) sits next to the product name; the Carbon-mode and sharing badges are gone. Utilities read Upload, Connect a repo, AI builder, Agent Connect (and People); Code, History and Data always live in the ⋮ menu. The saved drag order resets once to the new default.
- **Preview toolbar:** Export, Share and Open turn into icons first; Save & Deploy keeps its label until even that doesn't fit.
- **AI builder:** no "watsonx.ai Live" tag; simpler, cheaper Quick Vibes (Bigger headline, Dark mode, Rounder buttons, Add a footer); a full-width Starting point picker; "Apply changes automatically" is a switch. When the month's free tokens are used up, the panel says so and offers **Connect an agent** (Agent Connect) or upgrading watsonx.ai.
- **Sign-in page:** no "IBM Cloud" brand.
- The app image default moves to `ghcr.io/bp-brendan/enterprise-vibes:v2.1.2`.

## v2.1.1

- **Livelier catalog listing.** The listing and the Quickstart, Carbon and Internal Tools descriptions now lead with what you can make and get, with fewer file types and acronyms. Product copy fits Partner Center's limits (130-character summary, 5 features).
- **Company SSO (SAML) add-on** now names the main Enterprise Vibes Clubhouse offering in its dependency, so it can be onboarded in Partner Center.
- The app image default moves to `ghcr.io/bp-brendan/enterprise-vibes:v2.1.1`. No app or Terraform changes.

## v2.1.0

Build small internal tools your team signs in to use, with saved data, and get pages (and a studio) that work on phones.

### Added

- **Internal Tools Studio flavor** (`internal-tools`, \$0 on Lite plans). The same Terraform with team sign-in, colleague invites, saved data and Carbon `enforce` preset. Owner guide: [docs/internal-tools.md](docs/internal-tools.md).
- **Invite colleagues by email** (`colleague_access = "invite"`). The studio's **People** panel invites, lists (Invited / Active, last sign-in), re-sends and removes colleagues. The studio creates their App ID Cloud Directory user and App ID emails them a set-password link. Removing someone ends their access within 30 seconds. Colleagues can use hosted tools but never the studio, its APIs, MCP, agent tokens or the AI assistant. App ID's first 1,000 sign-in events and 1,000 users a month are free.
- **Team sign-in sharing** (`share_mode = "users"`). The bare site address opens only for you and invited colleagues after signing in. Sign-in hands the browser from the studio to the site with a 60-second, single-use ticket bound to that browser; the site then sets its own cookie, which never works on the studio. Share links keep working. Sign-in needs a full tab; pages in frames offer **Open in a new tab**.
- **Vibes Data** (`enable_vibes_data = true`). Hosted pages save JSON items through `/_data/<collection>` on the site origin (relative URLs, so it also works under share links), with a zero-dependency browser client at `_data/client.js`. Per-collection rules: `private`, `users-read`, `users-write`, `submit-only`, `public-read`. The server sets `_owner`, `_created` and `_updated`; items are capped at 64 KB, collections at 50, requests are rate-limited per person, and queries are equality-only. Data is stored in one IBM Cloudant database (Lite: 1 GB; 20 reads, 10 writes and 5 queries a second), reached only with the apps' trusted profiles. The studio's **Data** panel manages rules, browses and deletes items, and exports or restores data.
- **Backups include data.** Export ZIP adds `_vibes/data.json`; uploading the ZIP restores the site and never publishes the backup; **Data → Restore** restores the data.
- **MCP data tools** (only when Vibes Data is on): `data_list_collections`, `data_query`, `data_put_rules`. Agent tokens can't set `public-read`.
- **Two Carbon templates on Vibes Data:** *Request form* (submit-only, with an owner review table) and *Team tracker* (users-write, with inline status). Creating one from the studio also creates its collection.
- **Responsive everywhere.** The studio, Revibe, sign-in and message pages work on phones and tablets (the studio switches to Editor / Preview / Assistant tabs), and the preview has phone, tablet and desktop widths. Saves are checked for a viewport tag and page-wide fixed widths over 480 px: errors in Carbon `enforce` mode, warnings in `report` mode and, new, report-only warnings without a design system. The watsonx.ai prompts in both modes, AGENTS.md, `llms.txt` and the IBM Bob skill now require responsive pages; Carbon templates keep wide tables scrolling inside their own box.
- **Deploy from a repo.** Push and your site updates, with each deploy saved as a snapshot named "Deployed from <repo>@<sha7> (<ref>)" (also shown in **Versions**). The studio's new **Connect a repo** panel (next to Agent Connect, works on phones):
  - **Deploy keys** (`ev_deploy_…`), a new token type for CI: owner-only, shown once, SHA-256 hashed, 30/90/180/365 days, at most 5 active, revocable. A deploy key can only `POST /api/site/upload` (a `.zip` or `.html` site, with optional `commit`, `ref` and `repo`) and `GET /api/site/versions`; everything else, MCP included, is `403`.
  - A ready-to-paste **GitHub Actions workflow** with the studio URL filled in (push to `main` and manual runs, SHA-pinned actions, optional build step and `OUTPUT_DIR`, Carbon errors as annotations), also shipped as [`examples/github-actions/deploy-to-clubhouse.yml`](examples/github-actions/deploy-to-clubhouse.yml), and a curl snippet for GitLab, Bitbucket and other CI.
  - **Watch a public GitHub repo** (optional, no CI): a webhook at `POST /api/hooks/github` (HMAC-SHA256 signature check) publishes each push to the chosen branch and subfolder, downloading that exact commit from `codeload.github.com`. Public repos only (checked at setup); no GitHub token is stored. The webhook secret is kept in `_meta/repo-watch.json` (it can't be hashed: HMAC needs it) and can be regenerated.
  - Limits: 1 deploy a minute per key, 30 a day per studio (`429` with `Retry-After`); 100 files and 15 MB per deploy. Errors are stable JSON with `errors[]`; in Carbon `enforce` mode a failing deploy returns `422` with one entry per violation and publishes nothing.
  - Guide: [docs/deploy-from-repo.md](docs/deploy-from-repo.md). AGENTS.md, `llms.txt` and the IBM Bob skill explain it.
- **Company sign-in (SAML SSO)**, off by default. Sign in with Okta, Microsoft Entra ID, Google Workspace, ADFS or any SAML 2.0 identity provider. Two ways, one shared module ([`modules/saml-sso`](modules/saml-sso/README.md)):
  - New hidden inputs `sso_idp_metadata_xml` (or `sso_idp_entity_id` + `sso_idp_sign_in_url` + `sso_idp_signing_certificate`) and `sso_display_name`. Clearing them removes SSO (the SAML provider is set back to inactive). Only on App ID instances this deployment manages.
  - A second catalog product, **Enterprise Vibes Clubhouse: Company SSO (SAML)** (`solutions/saml-sso`), deployed as a second configuration in the same project; it requires the main product at `>=2.1.0` and reads its `appid_tenant_id` and `appid_region` outputs.
  - The studio discovers SAML at runtime from App ID (`GET /config/idps/saml`, cached 60 s) and accepts a SAML sign-in only while it is active, with an email that is the owner's (or, for Internal Tools, an invited colleague's). If it can't read the setting, SAML sign-ins are refused. The sign-in page names the company button when SSO is on.
  - SAML sign-ins are ordinary App ID authentication events (1,000 free a month); SAML isn't an App ID advanced security feature. Guide: [docs/sso.md](docs/sso.md).
- New outputs `appid_tenant_id`, `appid_region` (always) and `sso_sp_metadata`, `sso_acs_url`, `sso_sp_entity_id` (empty while SSO is off).
- New hidden inputs: `enable_vibes_data` (default `false`), `colleague_access` (`none` | `invite`, default `none`), `cloudant_plan` (`lite` | `standard`, default `lite`), `existing_cloudant_instance_crn`; `share_mode` accepts `users`. New outputs: `data_api_url`, `vibes_data_database`.

### Changed

- `app_image_reference` defaults to `ghcr.io/bp-brendan/enterprise-vibes:v2.1.0`.
- In `enforce` mode, a Carbon page without a viewport tag (or with a fixed-width page frame) is now refused. All shipped templates already comply.
- Saves without a design system may now return a `designReport` with responsive warnings (`designSystem: "none"`); they are never blocked.
- `MCP_SERVER_VERSION` is 2.1.0.
- **Colleagues use the same sign-in options as you.** An invited colleague can sign in with any provider `owner_signin` allows (Google, or email and password), but only if their email is on the invite list; the studio itself stays owner-only. With `colleague_access = "invite"` the studio keeps App ID `Writer` even when `owner_signin = "google"`.

### Upgrade notes

- **Nothing changes unless you turn something on.** With the new inputs at their defaults, a v2.0.21 Quickstart or Carbon deployment plans no new resources and no environment changes (one exception: the App ID `Reader` policy below, only with `owner_signin = "google"`); only the app image moves to v2.1.0, and the new outputs appear. (Upgrading from an earlier v2.0.x release also brings the changes in the entries below.)
- **Carbon `enforce` users:** pages without `<meta name="viewport" content="width=device-width, initial-scale=1">` (or with `body`/`main`/container widths over 480 px) are refused on the next save. Add the tag before editing.
- **`owner_signin = "google"` deployments** with a known owner and no invites get one new IAM policy: App ID `Reader` for the studio, scoped to its instance, so it can check whether company SSO is on. Every other deployment already has App ID `Writer`, which includes it.
- **Company SSO add-on:** undeploy it before the main deployment; its undeploy needs the App ID instance.
- **Turning on Vibes Data** needs Cloudant **Administrator** and **Manager** for the deployer. If the account already has a Lite Cloudant instance, it is reused (a database is added). Back up with Export ZIP: IBM may delete Lite instances after 30 days without activity.
- **Turning on invites on an existing App ID instance** that this deployment doesn't manage: make sure Cloud Directory is on with password-reset emails enabled (the plan warns).
## v2.0.21

- **Preview actions match.** Export, Share, Open and Save & Deploy each have an icon and a label, and every button in the preview toolbar fills the row's full height, so its click area and hover do too. When the row runs out of room, the labels give way to icons (and the device sizes to their icons).

## v2.0.20

- **Header utilities stay on one row, at the top right.** In order: Upload, AI builder, Agent Connect, Code, History, then **⋮**. As the window narrows, the labels give way to icons, then the rightmost utilities move into **⋮**; the header no longer wraps onto two lines. Drag a utility to reorder it (or Alt+←/→); the order is remembered in this browser.
- **Panels sit beside the preview** on the same plane, at every width above phone size, instead of floating over it. All panels share one style (the AI builder loses its purple accent line).
- **"Get your own Clubhouse" is for visitors.** It now appears on Revibe pages, where people see someone else's site, with the catalog link and a ready-made message to send; it's no longer in the owner's ⋮ menu.

## v2.0.19

- **Agent Connect is a panel, and it opens instantly.** Pick your agent (IBM Bob, Claude Code, Cursor, Codex CLI, Gemini CLI, Antigravity or another) and the panel shows just what that agent needs: create an access key, the exact setup to paste (a command for Claude Code, a config file for the others), and the house rules (AGENTS.md, plus the IBM Bob skill for Bob). Access keys (agent tokens) are explained by what they're for: one per agent or computer, revoke any time, and they can only edit and publish the site.
- **Get your own Clubhouse.** A new item in the **⋮** menu points people to the IBM Cloud catalog, or gives them a ready-made message to send to whoever looks after AI or IBM Cloud (or to paste into their AI agent).
- **Calmer panels.** Every panel is the same width; switching between panels swaps the content in place instead of sliding; the open panel's button joins the panel visually; and panels no longer repeat their name under the button.

## v2.0.18

- **Tidier preview toolbar.** Export sits with Share, Open and Save & Deploy at the right; the device size buttons fill the toolbar's height; the "Enterprise Vibe Preview" heading is lighter.

## v2.0.17

- The preview has rounded, device-like corners at the tablet and phone sizes.

## v2.0.16

- **Smooth, true-to-size device previews.** Switching between Full, 768×1024 and 390×844 now animates size and zoom together. Tablet and phone sizes keep their real dimensions and zoom out evenly to fit the preview, so a page lays out exactly as it would on the device, and the zoom follows the window and panels as they open and close.

## v2.0.15

- **Fixed: a large empty space above the starter page's content** in tall previews (such as the 768×1024 size). The content now starts near the top instead of being centred in the frame.

## v2.0.14

- **Fixed: the sign-in page showed "Your logo here".** The logo is now uploaded after the sign-in page's title and footnote are saved, and the deploy reads it back from App ID (retrying if needed) before calling it done. Existing deployments upload it again on their next deploy.
- **A calmer studio.** It opens with every panel closed. **Share** sits in the preview toolbar left of **Open** (renamed from "Open site"); **Security Posture** and **Sign Out** move into a **⋮** menu at the far right of the header.

## v2.0.13

- The starter page's drop area now says **Drop vibes here**.

## v2.0.12

A preview-first studio, an AI box like the ones you already use, and real version history.

- **Preview-first layout.** The preview, now "Enterprise Vibe Preview", takes the whole width. **Upload**, **History**, **Code** and **AI builder** open as panels from the top-right corner, one at a time; on wide screens the preview makes room instead of being covered. The preview toolbar has device sizes (Full, 768×1024, 390×844), Reload and Export (HTML or ZIP) as icons, and Open site next to Save & Deploy. The file menu, the status badge and the "IBM Cloud" label are gone.
- **One AI box.** The prompt, a **+** for reference files (up to 5 text files the AI reads with your request), the model picker, dictation (the browser's own speech recognition, shown only where available, with a one-time note about where audio goes) and Send sit together. Enter sends; Shift+Enter adds a line. The microphone is allowed on studio pages only, never on hosted sites.
- **Fixed: big AI rewrites stopped with "stopped before finishing the file".** A reply cut off at the output limit is now continued (up to two more rounds, each counted against the monthly allowance) and joined, instead of being refused.
- **Version history.** Each version shows who made it (you, the AI and model, or an agent by its token name). **Pin** keeps a version beyond the last 15 (up to 10 pins). **Changes** compares a version with the one before it, file by file, and can restore a single file or the whole version. Agents can restore one file with `restore_version` and `path`; new REST endpoints read a version's files and pin versions.

## v2.0.11

The starter page is now the place to drop your site.

- **Drop, choose or paste straight onto the starter page.** In the studio preview, the starter page takes an `.html` file, a `.zip`, or a page together with its CSS, scripts and images, and publishes them. Pasting HTML code works too. While the site is still the starter, there is no "replace your whole site" warning. Visitors who open the starter page outside the studio see a plain "being set up" page.
- **Simpler starter page.** The service badges and the click-counter demo are gone. The page leads with your site, not with the IBM Cloud services behind it.
- **Studio uploads take several files at once** (drop, browse or paste). An `.html` or `.zip` sets up the site and the other files are added next to it. You can also paste files or HTML code anywhere in the studio outside a text field.

Existing deployments keep the site they have. To get the new starter page, use **Reset Starter**.

## v2.0.10

AI changes apply themselves, and a chatty model reply can no longer end up on your page.

- **Apply changes automatically** (on by default, in the AI panel). A finished change is saved and deployed straight away, with **Undo** in the conversation; every change is also a snapshot in Versions. Turn it off to review each change as a line diff first. Demo-mode edits and changes refused by the Carbon check are always shown for review.
- **Fixed: the model's explanation appeared on the page.** Granite sometimes writes a sentence, opens a code block and never closes it; the studio saved the whole reply. It now takes only the code, also when a reply starts with prose before a bare page.
- **Cut-off replies are refused.** If the model stops at its output limit, or a full HTML page loses its closing `</html>`, nothing is changed and the studio suggests a smaller request.

If an earlier AI change left text like "Here is the updated HTML file…" at the top of your page, restore the snapshot before it from **Versions**.

## v2.0.9

The AI assistant works again, and the studio puts your site first.

- **AI assistant fixed.** IBM withdrew Granite 3.3 8B, the old default, so watsonx.ai answered every request with 404. The default is now **Granite 4.0 H Small**, and the model menu offers Granite 4.0 H Small, Llama 3.3 70B (offered in every watsonx.ai region) and Mistral Small 3.1. If watsonx.ai ever answers 404 for a model, the studio asks its region which of these it offers, switches once to the best one and says which model answered. Existing deployments pick this up on upgrade with no input change.
- **Bigger preview.** The code editor is hidden until you press **Show code**, so the preview fills the centre. The studio remembers your choice, and clicking a Carbon check issue opens the code at that line.
- **No always-on file list.** Pick the file to edit (or to point the AI at) from the menu above the preview. Uploads show their files as a progress panel that closes itself a few seconds after the upload finishes.

## v2.0.8

Setting your password now happens on your studio's own page and ends at your studio's sign-in.

- **Studio set-password page.** The set-your-password email's link now opens `/auth/set-password` on your studio (App ID's `on_reset_password` action URL) instead of App ID's page, whose "password changed" screen had no way back. The studio checks App ID's one-time link, App ID enforces its password policy, and the page ends with **Sign in to your studio**. The user's App ID ID never reaches the browser; submissions are same-origin only and limited to 20 per 10 minutes. With `owner_signin = "google"` the page is off and App ID's own page is used.

## v2.0.7

The set-your-password email now takes you straight to your studio, and the sign-in page shows the Clubhouse logo again.

- **The email links to your studio.** App ID's "password changed" page has no way back to the app, so the email now ends with an "Open my studio" link and the studio address. The deploy sends it only once the studio is running.
- **The sign-in page logo is back.** App ID's firewall (Cloudflare) blocked v2.0.5's new logo file with HTTP 403; it is re-encoded so it passes, and CI now checks the logo against App ID's firewall. Existing deployments upload it on upgrade.
- The deploy log from v2.0.6 confirmed the AI assistant connects on the first try ("watsonx.ai project collaborator ready").

## v2.0.6

Deploys no longer stop when the sign-in page logo can't be uploaded.

- **The App ID sign-in logo upload never fails a deploy.** v2.0.5's validation stopped when App ID answered the logo upload with HTTP 403. The step now tries up to 5 times, logs App ID's answer, and on failure only warns; the sign-in page keeps App ID's default logo and sign-in is not affected. Deployments where the upload failed try again on upgrade.

## v2.0.5

Sign in to your studio with Google if you use Google for IBM Cloud, and set your own password from an email instead of copying a generated one.

- **Sign in with Google.** New hidden input `owner_signin`: `both` (default: Google or email and password), `google` or `password` (v2.0.4 behaviour). The studio accepts a Google sign-in only when it carries the owner's email and Google has not marked it unverified. Facebook, SAML and anonymous sign-ins are always refused, even where the App ID instance allows them.
- **Google uses IBM's shared development credentials** unless you set the new hidden inputs `google_client_id` and `google_client_secret` for your own Google OAuth client; register the new `google_oauth_redirect_uri` output with it. The shared credentials allow 20 Google sign-ins a day per App ID instance.
- **Set-your-password email.** The deploy emails the owner a link to set their password ("Set your password for your Enterprise Vibes Clubhouse studio") once, when the owner's sign-in is created, and the deploy log shows App ID's sender details. A failure only warns. Set the new hidden input `resend_owner_password_email` to any new value to send another.
- **"Email me a link to set my password"** on the sign-in page. It only ever emails the owner (it takes no address), at most once every 2 minutes and 5 times a day, and gives the same answer whether or not it sent.
- **Optional email MFA.** New hidden input `owner_mfa` (default `false`) asks password sign-ins for a 6-digit code sent by email. App ID bills MFA as advanced security events, outside the free allowance.
- `admin_initial_password` is now a fallback. `next_steps_text` says to check your email (and spam) or sign in with Google.
- GitHub sign-in and company single sign-on (SAML) are planned for a later release.

### Upgrade notes

- **Google sign-in turns on** with the default `owner_signin = "both"` on App ID instances this deployment manages (new instances, or `manage_existing_appid_settings = true`). Set `owner_signin = "password"` to keep v2.0.4's password-only sign-in. Deployments upgraded from v1 that leave Google/Facebook alone still leave them alone.
- **One set-your-password email on upgrade.** The first v2.0.5 deploy of an existing deployment with a known owner email sends the email once, because the step is new. Your current password keeps working until you use the link.
- **The studio keeps App ID `Writer` access** while `owner_signin` is `both` or `password`, because App ID's forgot-password API needs it. Before, it only had it during the first-run owner claim. `owner_signin = "google"` removes it once no claim is pending.
- `ibm_appid_idp_google.disabled` is now `ibm_appid_idp_google.owner` (a `moved` block keeps its state).

## v2.0.4

The one-time launch link works in real browsers.

- **Continue to studio** returned 403 in Chrome. The launch page is served with `Referrer-Policy: no-referrer`, so the browser sends `Origin: null` on its own same-origin form post, and the CSRF check rejected it. `Origin: null` is now accepted only when the browser also sends `Sec-Fetch-Site: same-origin`; sandboxed and cross-site requests are still refused.

## v2.0.3

The AI assistant is connected automatically on new deployments.

- The real cause of the watsonx.ai collaborator failure: the projects API identifies a trusted profile by its profile ID (`Profile-…`), not its IAM ID (`iam-Profile-…`). The deploy now sends the profile ID, which IBM accepts.
- Deployments where the step was skipped with a warning retry it automatically on the next deploy.

## v2.0.2

The AI assistant now gets connected on new deployments.

- A brand-new studio trusted profile can take several minutes to become visible to watsonx.ai, so adding it to the project failed with HTTP 400. The step now keeps retrying for up to about 12 minutes and shows IBM's response in the deploy log.
- If it still can't connect, the warning names the exact profile to add in watsonx.ai.

## v2.0.1

Deploys no longer fail when the studio can't be added to its new watsonx.ai project.

- The project-collaborator step retries for up to two minutes and logs IBM's response. If it still can't add the studio, the deploy finishes with a warning, and the AI assistant is the only thing affected.
- If watsonx.ai refuses a request because the studio isn't a project collaborator, the studio now says how to fix it.

## v2.0.0

Your pages now run on their own web address, sharing is private by default with expiring links, and sign-in is much harder to get around. There is an optional Carbon mode for IBM-style pages.

### Breaking changes

- **Hosted pages moved to a separate app and address.** A second Code Engine app (`<prefix>-site`) serves your pages from its own origin (`site_origin_url`). The old `<studio>/site/` URLs no longer serve pages directly: for the owner they redirect to a private preview, and in `public` mode to the new site address.
- **New deployments share link-only by default.** New input `share_mode`: `link` (only people with a link you create can see the site), `public` (anyone with the site address) or `private` (only you). It defaults to empty (`null`), which means `link` on a new deployment. In `link` and `private` mode the bare site address shows "Private site".
- **`public_hosted_site` is deprecated** and now defaults to empty. While `share_mode` is empty, a configuration that still sets it keeps its meaning (`true` → `public`, `false` → `private`), and a deployment upgraded from v1 that never set it keeps v1's default (`public`). Upgrading therefore never makes a public v1 site link-only by itself.
- **Root-absolute links break under share links.** Shared pages live under `/s/<token>/`, so `/styles.css` must become `styles.css`.
- **Build-from-source was removed.** `enable_build_from_source`, `source_repo_url`, `source_repo_branch` and `icr_namespace` are deprecated and have no effect. The image is `ghcr.io/bp-brendan/enterprise-vibes:v2.0.0`; there is no `:latest`.
- **The launch link needs a click.** Opening `studio_launch_url` shows a **Continue to studio** button; the link is used up only when you click it.
- **App ID sign-in fails closed.** If no owner email is known, App ID sign-in is refused until the owner is set up in the studio. A v1 deployment made with a trusted profile or service ID used the placeholder owner `owner@enterprise-vibes.local`; v2 no longer treats it as the owner, so after upgrading you claim sign-in once (see upgrade notes). The placeholder App ID user is kept, not deleted.

### Upgrade notes

1. **Back up first:** Export ZIP from the v1 studio.
2. **Sharing stays as it was.** A v1 site stays public (or private, if `public_hosted_site` was `false`) until you set `share_mode`. To switch to link-only sharing, set `share_mode = "link"` in the configuration's hidden inputs. (The configuration detects an upgrade from Terraform state, not from Projects' stored inputs, so this holds whether or not Projects stored v1's default.)
3. **Update bookmarks and links:** anything pointing at `<studio>/site/…` should use the new `hosted_site_url` (public mode) or a share link.
4. **Reused App ID instance?** Nothing to do. With the default (empty) `manage_existing_appid_settings`, an upgraded deployment keeps managing the Cloud Directory, redirect URL and theme settings v1 managed, so nothing is destroyed or reset; Google/Facebook sign-in, which v1 never touched, are left alone. Do **not** set it to `false` on an upgraded deployment: that removes those settings from Terraform, which resets them in App ID (Cloud Directory off, redirect URLs cleared) and breaks sign-in. The plan warns if you do.
5. **Deployed v1 with a trusted profile or service ID** (the `admin_email` output was `owner@enterprise-vibes.local`)? After the upgrade the studio has no owner and the v1 launch link is used up. Set the new hidden input `rotate_bootstrap_token` to any value (for example today's date) and deploy again (or in the same deploy), open the new `studio_launch_url`, and use **Set up sign-in**: enter your real email for a new App ID user, or `owner@enterprise-vibes.local` to keep the v1 user and `admin_initial_password`. Then set `owner_claim_window_open = false` and deploy.
6. **Second deployment in the same account?** It now reuses the first deployment's Lite Object Storage and watsonx.ai instances instead of failing on the Lite limit. Its bucket and watsonx.ai project then live in those instances, so destroying the first deployment deletes them.
7. Validate and deploy in IBM Cloud Projects. Your files and versions stay in the bucket. You may need to sign in again.

### Added

- **Share links:** Site links and **Revibe** links (a read-only Clubhouse page with the source of each file and a remix ZIP). Expiry of 1, 7, 30 or 90 days; up to 20 active; revoke in the studio (takes effect within 5 seconds).
- **First-run owner claim:** when no owner email was found at deploy time (trusted-profile or service-ID deploys), the studio asks for your email once and creates your App ID user (confirmed, so App ID sign-in works straight away).
- `rotate_bootstrap_token`: set to a new value to issue a fresh one-time `studio_launch_url` even after the old one was used (recovery when no owner is set up, or the launch-link session expired before you claimed sign-in). The studio records a hash of the token that used the link, so a new token re-arms it.
- `owner_claim_window_open` (default `true`): set `false` after claiming sign-in to remove the studio's App ID `Writer` policy, which otherwise stays while no owner email is known at deploy time.
- The studio seeds the starter site when it starts, and the site app shows "This site hasn't been published yet" instead of an error until it has.
- **Carbon mode:** `design_system` (`none` | `carbon`) and `design_enforcement` (`off` | `report` | `enforce`), a **Carbon** catalog flavor, four Carbon starter templates, a design check on every save, Carbon-aware AI edits with one automatic repair pass, and vendored Carbon Web Components at `/_carbon/<version>/`.
- **Five Carbon MCP tools** (`list_carbon_components`, `get_carbon_component`, `validate_carbon`, `list_carbon_templates`, `get_carbon_template`), for 14 tools in total.
- **Line diff** for AI proposals (lines added and removed, with context) before **Apply & Deploy** or **Reject**.
- **One-click deploy:** every catalog input is hidden and prefilled; `region` defaults to `us-south` and can be changed in the hidden inputs. Existing Lite Cloud Object Storage and watsonx.ai instances are found and reused (`auto_reuse_lite_instances`).
- **Next-step outputs:** `next_steps_text`, `next_step_primary_label` / `_url` (**Open your studio**) and `next_step_secondary_label` / `_url`. Also `site_origin_url` and `appid_callback_url`.
- `cos_plan` (`lite` or `standard`), `manage_existing_appid_settings`, `rotate_admin_password`.
- Lite auto-reuse records its decision on the first plan (`terraform_data.lite_reuse`), so later plans never flip it, and only this deployment's own instances are kept out of the lookup.

### Security

- `id_token` verification (signature, issuer, audience, expiry, issued-at, nonce) and owner email match.
- OIDC state, PKCE verifier and nonce kept in a signed, short-lived cookie bound to the browser.
- Launch-link confirmation page so scanners can't consume it.
- ZIP bomb protection: the size limit is enforced on actual inflated bytes while decompressing.
- CSRF protection: same-origin checks on cookie-authenticated writes, JSON-only bodies, cross-origin browsers blocked from `/api/mcp`.
- A write lock so concurrent saves don't lose files.
- Error hygiene: internal errors return a generic message; details go to logs.
- Sign Out now ends every session (session epoch).
- Separate trusted profiles: the studio gets COS `Writer` on its bucket only; the site gets `Content Reader` on the bucket only.
- Separate signing keys: share links are signed with a new `SHARE_SECRET`; `SESSION_SECRET` (owner sessions) is given to the studio only, so the public-facing site app cannot forge a sign-in. Share links are new in v2.0.0, so no existing link is affected.
- An unverified App ID email is accepted only for the exact owner email signing in through Cloud Directory (users created through the management API can be unverified); any other unverified sign-in is refused.
- If the site app cannot work out the studio's address, hosted pages can be framed only by themselves (any framing is allowed only in local development).
- The deployer's IAM token is marked sensitive wherever Terraform passes it on.
- CBR fixes: the zone includes Schematics so Projects can still manage the bucket, the rule is scoped to the bucket, and the apps use the direct COS endpoint when enforcing. The default stays report-only.
- Terraform providers pinned to exact versions; the image is pinned to `:v2.0.0` and can be pinned by digest.

### Docs

- New: [sharing guide](docs/sharing.md), [Carbon guide](docs/carbon.md), prerequisites and "After you deploy" in the README, and this changelog.
- Corrected: ZIP limits (the code has always allowed 100 files and 15 MB unpacked per ZIP; the docs said 200), App ID plan (`graduated-tier`), CBR described as report-only by default, image pulled from GHCR, no compliance or "bank-grade" claims, publishing via a Partner Center ISV listing.
