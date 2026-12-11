# Changelog

All notable changes to Enterprise Vibes Clubhouse. Versions follow [semantic versioning](https://semver.org/).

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

- **Nothing changes unless you turn something on.** With the new inputs at their defaults, a v2.0.6 Quickstart or Carbon deployment plans no new resources and no environment changes (one exception: the App ID `Reader` policy below, only with `owner_signin = "google"`); only the app image moves to v2.1.0, and the new outputs appear. (Upgrading straight from v2.0.4 or earlier also brings the v2.0.5 and v2.0.6 changes below.)
- **Carbon `enforce` users:** pages without `<meta name="viewport" content="width=device-width, initial-scale=1">` (or with `body`/`main`/container widths over 480 px) are refused on the next save. Add the tag before editing.
- **`owner_signin = "google"` deployments** with a known owner and no invites get one new IAM policy: App ID `Reader` for the studio, scoped to its instance, so it can check whether company SSO is on. Every other deployment already has App ID `Writer`, which includes it.
- **Company SSO add-on:** undeploy it before the main deployment; its undeploy needs the App ID instance.
- **Turning on Vibes Data** needs Cloudant **Administrator** and **Manager** for the deployer. If the account already has a Lite Cloudant instance, it is reused (a database is added). Back up with Export ZIP: IBM may delete Lite instances after 30 days without activity.
- **Turning on invites on an existing App ID instance** that this deployment doesn't manage: make sure Cloud Directory is on with password-reset emails enabled (the plan warns).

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
