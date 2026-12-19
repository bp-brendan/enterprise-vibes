# Security design: Enterprise Vibes Clubhouse

What protects your studio and the pages you host, in plain terms first and with the mechanism underneath. This describes a carefully configured **personal tool**. It is not certified, has not been assessed against IBM Cloud for Financial Services or any other framework, and comes with no security SLA beyond those of the IBM Cloud services it uses.

Reviewing Workplane instead? See [its access guide](../access-lifecycle.md).

---

## 1. Your pages can't act as you

**What you get:** a script in a page you host or share can't read your studio session or call the studio API.

- Pages are served by a separate **site** Code Engine app on its own origin (`site_origin_url`). It never receives the studio cookie, has no studio API, and its trusted profile can only **read** the site bucket. By default it accepts only `GET`/`HEAD` and has no sign-in. Internal Tools adds a separate site sign-in (its own cookie) and the `/_data` API, which can write to this deployment's Cloudant database (section 10).
- The studio previews pages from that site origin inside `<iframe sandbox>`. When running locally without a site origin, pages are served from the studio with a CSP `sandbox` (opaque origin) instead.
- Studio pages send `X-Frame-Options: DENY` and a strict CSP (`script-src 'self'`, no inline scripts). Hosted files get `X-Content-Type-Options: nosniff` and a MIME type from an extension allow-list.
- Shared pages send `Referrer-Policy: no-referrer` and `X-Robots-Tag: noindex, nofollow`.

## 2. Only the owner can sign in

**What you get:** one owner who signs in with a passkey (Face ID, Touch ID, security key or device PIN), no passwords, no self sign-up, and a sign-in that fails closed.

### Passkeys (default)

- **Creating one needs proof.** Only the one-time launch link (owner), a one-time invite link (a colleague, for the tools only) or a passkey sign-in less than 10 minutes old (a second device) can add a passkey. Knowing an email address is never enough.
- **Checked on the server, every time:** a fresh single-use challenge, the exact studio address, the signature, and that the device unlocked itself (face, finger or PIN). A passkey belongs to the studio's exact address, so it can't be used on a look-alike page.
- **What is stored:** the public key, its name and when it was used, in the site bucket (`_meta/passkeys.json`). Never a password, biometric or private key. Invite and launch links are stored only as SHA-256 hashes.
- **Links stay out of request logs.** The secret is after the `#` in the link, which browsers don't send to the server. Opening a link doesn't use it up; saving the passkey does, in one step, so two people can't both use it.
- **Ends where it should.** Every change checks the owner's session again as it is saved, and only once the whole request has arrived. Removing a passkey ends the sessions and invite links made with it.
- **The site app can read this list.** Its trusted profile can read the whole site bucket, `_meta/` included: public keys, the owner's and colleagues' email addresses, and SHA-256 hashes of links, agent tokens and deploy keys. None of those lets anyone sign in, and it can't write to the bucket. The one secret kept there, a watched repo's webhook secret, is encrypted with a key the site app doesn't have (section 8). The site app never serves `_meta/` to visitors.
- **Fails closed.** If the passkey list can't be read or is damaged, everyone is refused, launch links included. How an account admin recovers: [README](../../README.md#nobody-can-sign-in-and-a-new-launch-link-doesnt-work-either).
- **No App ID resource, access policy or setting exists in this mode.**

### App ID (`signin_method = "app-id"`, company SSO, or an existing App ID instance)

- App ID (`graduated-tier`) with owner sign-in by Google and/or Cloud Directory email and password (`owner_signin`, default both): self sign-up off, Facebook sign-in off, themed login page, optional email MFA (`owner_mfa`). The studio accepts only Cloud Directory or Google tokens carrying the owner's email (Google's must not be unverified). The unauthenticated set-password button takes no address and only emails the owner, rate-limited; it relies on the studio's App ID `Writer` policy (dropped with `owner_signin = "google"`).
- **Company SSO (SAML, optional, off by default).** A SAML token (`amr` contains `saml`) is accepted only while App ID's SAML provider is active, which the studio reads from `GET /config/idps/saml` with its trusted profile (cached 60 s; any read failure refuses SAML sign-ins), and only with an email that matches the owner (or, for Internal Tools, the invite list). `email_verified` is not required for SAML because the company identity provider asserts the email; Facebook, anonymous, IBMid and custom tokens stay refused. See [sso.md](../sso.md).
- OIDC Authorization Code + PKCE. State, PKCE verifier and nonce live in a short-lived, signed, browser-bound cookie, so a sign-in started in another browser is rejected.
- The `id_token` is verified: RS256 signature against App ID's published keys, issuer, audience, expiry, issued-at time and nonce. Its email must match the owner email (timing-safe compare). An email App ID reports as unverified is accepted only for that exact owner email signing in through Cloud Directory (`amr` contains `cloud_directory`), because users created through the management API can be unverified; unverified emails from any other provider are refused.
- **Fail-closed owner:** the owner is `ADMIN_EMAIL` or, if empty, the email claimed once in the studio. While no owner is set, App ID sign-in is refused.

### Sessions, either way

- Sessions: HMAC-signed, `HttpOnly`, `SameSite=Lax`, `Secure` cookie, 12-hour lifetime. **Sign Out** bumps a stored session epoch, which invalidates every outstanding **studio** session cookie, not just the current one. It doesn't end a hosted-tool sign-in on the site address, which lasts up to 8 hours.

## 3. The one-time launch link

- Terraform creates a 40-character random `BOOTSTRAP_TOKEN` in a Code Engine secret and the sensitive `studio_launch_url` output. The full link is also in a Code Engine secret of its own (`<prefix>-launch-link`), so the owner can read it in the console: anyone with access to that Code Engine project can too. No app reads that secret.
- With passkeys, opening the link shows **Create your passkey**, and only saving the passkey uses up the link. With App ID, it shows a **Continue to studio** button, and only the button's `POST` (same-origin checked) does. Link-preview bots and email scanners can't burn it either way.
- The token is checked with a timing-safe compare and marked used in the bucket (as a SHA-256 hash, never the token), so it can't be replayed across restarts or replicas.
- **It expires 7 days after it was issued**, so a link nobody used doesn't stay valid. Terraform records the issue time with the token (`time_static.bootstrap_issued`) and the app checks it against the server's clock; nothing in the request can extend it. A missing or invalid time counts as expired. On deployments made before this existed, the 7 days start at the upgrade.
- Setting `rotate_bootstrap_token` in Projects generates a new token with its own 7 days. Because the marker records which token used the link, the new token works once; the old one stays invalid. Only someone who can change and deploy the Projects configuration can do this, and such a person can already change `admin_email`. It is also the way back in for an owner who can't sign in. Clearing the input after it was set also issues a new link, and so does changing the sign-in method.
- A new link doesn't end sessions the old one started (up to 12 hours). If a link may have been stolen, also end every session: **Sign Out** in the studio, or **Sign everyone out** (Admins, profile menu) in Workplane.
- Workplane's `workplane_launch_url` works the same way: one use, 7 days, and its own `rotate_bootstrap_token`. It is for an Admin.
- **No password in the outputs.** With passkeys there is no password. App ID needs a password to create the owner's user, so Terraform generates a random one and never prints or outputs it; like every generated secret it is in the Terraform state. The owner signs in with Google or sets their own password, which a redeploy leaves alone. `rotate_admin_password` replaces the current password with another random one nobody can see.

## 4. First-run owner claim (App ID only)

With passkeys, whoever opens the launch link first and saves a passkey is the owner; the email is only a label, needed for Internal Tools. With App ID, when Projects deploys with a trusted profile or service ID, there is no email to use. Then:

- After the launch link, the studio offers **Set up sign-in**. The signed-in owner enters an email once; a lock makes the claim one-time and race-free.
- The studio creates the App ID Cloud Directory user and shows a generated 20-character password once.
- Only in this case does the studio's trusted profile get App ID `Writer` on its own instance (the lowest role that can create users). Terraform cannot see when the claim has happened, so the policy stays until `admin_email` is set at deploy time or the owner sets `owner_claim_window_open = false` after claiming (recommended). Once an owner exists the studio refuses further claims regardless.

## 5. No stored cloud API keys

- Both apps set `run_compute_resource_token_enabled`. Code Engine mounts a short-lived token that the app exchanges at IAM (`grant_type=urn:ibm:params:oauth:grant-type:cr-token`) for its own trusted profile (`cr_type = "CE"`, `component_type = "application"`).
- **Studio profile:** COS `Writer` on **the site bucket only** (list, read, write, delete objects; no bucket create or delete), watsonx.ai Runtime `Viewer` + `Writer` on its instance (inference only), and, only with App ID sign-in, App ID `Writer` on its own instance while it is needed (first-run claim, set-your-password email unless `owner_signin = "google"`, colleague invites), otherwise App ID `Reader` (to check whether company SSO is on).
- **Site profile:** COS `Content Reader` on the site bucket only (all of it, `_meta/` included; see [Passkeys](#passkeys-default)), plus Cloudant `Writer` on this deployment's database when Vibes Data is on.
- Secrets that do exist (`SESSION_SECRET`, `SHARE_SECRET`, `BOOTSTRAP_TOKEN`, and with App ID its client secret) are in a Code Engine secret, never in outputs except the sensitive launch URL.

## 6. Network rule (on by default)

- A Context-Based Restrictions zone lists the Code Engine project, Schematics (so Projects can still manage the bucket) and any `allowed_admin_ips`. A rule applies to the site bucket.
- **Default `cbr_enforcement_mode = "enabled"`: access from outside the zone is blocked, even with a valid IAM key,** and the apps use the COS direct endpoint.
- `report` logs what would be blocked and blocks nothing. To open the bucket in the console or run Terraform from your own computer, add your IP to `allowed_admin_ips`.
- With `enable_cbr = false` (for a deployer without a Context-Based Restrictions role, such as Workplane's one click deploy) there is no zone and no rule, so IAM alone limits access to the bucket. The Security Posture panel says so.

## 7. Requests and uploads

- **CSRF:** every cookie-authenticated write must be same-origin (`Origin`, or `Sec-Fetch-Site`) and send `Content-Type: application/json`. Browsers on other origins can't call `/api/mcp` at all. Agent Bearer tokens are exempt from the same-origin check because they carry no ambient credentials.
- **Write lock:** within an app instance, writes to the site, versions, share links and tokens are serialized, so overlapping saves don't lose files. (The studio can scale to two instances; the one-time launch link additionally uses a conditional write in the bucket.)
- **ZIP limits:** at most 100 files, 15 MB total actually inflated (checked while decompressing, so a ZIP bomb stops early), 20 MB per request. Rejected: `..`, absolute paths, backslashes, dotfiles, symlinks, encrypted entries and non-web extensions.
- **Error hygiene:** internal errors return a generic message; details go to the app log only.
- **Share tokens:** HMAC-signed with `SHARE_SECRET` (a separate key from the `SESSION_SECRET` that signs owner sessions; the site app only ever receives `SHARE_SECRET`), carry their own expiry, checked against the stored link list (revocation applies within 5 seconds), and turned off entirely in `private` mode.

## 8. Agent tokens and deploy keys

- Off by default (0 tokens at deploy). The owner creates them in **Work with AI → Agent Connect**: shown once, stored only as SHA-256 hashes in `_meta/agent-tokens.json`, at most 5 active, 7/30/90-day expiry, revocable.
- Agent tokens can read and edit site files, upload, restore versions, read posture and use the Carbon tools. They get `403` on token management, share links, owner claim, and the watsonx.ai assistant. With Vibes Data on they read items (`data_query`, or the preview link they are given) and set collection rules other than `public-read`; they can't add, change or delete items themselves. An agent can still publish page JavaScript, which runs with the owner's data rights when the owner opens the page.
- **Deploy keys** (`ev_deploy_…`, for CI; see [Deploy from a repo](../deploy-from-repo.md)) are a separate type: off by default, created and revoked only by the owner in the studio, shown once, stored as SHA-256 hashes in `_meta/deploy-keys.json`, at most 5 active, 30/90/180/365-day expiry. They can only `POST /api/site/upload` (a whole `.zip` or `.html` site) and `GET /api/site/versions`; every other route, including MCP, returns `403`. Deploys are rate-limited (1 a minute per key, 30 a day per studio) and go through the same path rules, snapshots and Carbon gate as any upload.
- **Public-repo webhook** (optional): `POST /api/hooks/github` accepts only requests whose `X-Hub-Signature-256` matches the webhook secret (HMAC-SHA256, timing-safe). The secret is kept in `_meta/repo-watch.json` in the private bucket, encrypted with AES-256-GCM. The key is derived (HKDF, with a label of its own) from the session secret, which only the studio app is given; the owner can rotate the webhook secret at any time. Only `push` events to the configured branch deploy, and the studio downloads the pushed commit by SHA. The tarball is unpacked by a built-in reader with size, file-count and path checks (no traversal, absolute paths or links).

## 9. Supply chain and what leaves your account

- The app has **zero npm dependencies** and runs as non-root UID 1000 on a digest-pinned `node:22-alpine` base. Terraform providers are pinned to exact versions.
- **The image is pulled from GitHub Container Registry** (`ghcr.io/bp-brendan/enterprise-vibes:v2.6.3`), outside your account. Tags can in principle be re-pointed, so for production set `app_image_reference` to the digest printed in the release notes. Build-from-source was removed in v2.0.0.
- **Watching a public GitHub repo** (only if you set it up) makes the studio call GitHub without credentials: `api.github.com` once at setup to confirm the repo is public, and `codeload.github.com` to download each pushed commit. No GitHub token is stored.
- **The app sends no telemetry.** Site files, versions, prompts and token counts stay in your bucket; AI prompts go to the watsonx.ai service in your account and region. Visitors' browsers fetch only what your pages link to.

## 10. Internal Tools: colleagues and saved data (optional)

**What you get:** colleagues can use your hosted tools without ever getting studio access, and saved data follows the rules you set.

- **Separate sign-in for the site.** A colleague's sign-in ends in a site-only cookie (`ev_site_user`: `HttpOnly`, `SameSite=Lax`, host-only, 8 hours), signed with the share key the site app holds, with its own purpose label. The site app still never holds `SESSION_SECRET`, so it can't create studio sessions; the studio ignores the site cookie and the site ignores the studio cookie.
- **Ticket hand-off.** After sign-in the studio issues a ticket that names the person and role, expires after 60 seconds, is single-use, and is bound to the browser that started the sign-in (a hash of a nonce kept in a site cookie), so a leaked ticket URL can't be replayed elsewhere. Return paths are same-site only.
- **Fail-closed allow-list.** Only the owner and emails on the invite list (`_meta/users.json`) get a ticket; an unreadable list admits only the owner. Every request re-checks the list (cached at most 30 seconds), so removed colleagues lose access within 30 seconds. With passkeys, a removed colleague's passkey signs nobody in. With App ID, colleague accounts created by the studio may be unverified; they are accepted only through Cloud Directory, because the colleague set their password from the email App ID sent.
- **Colleagues never reach the studio.** Studio sign-in still requires the owner; `/api/*`, MCP, agent tokens, People and Data APIs and `/api/vibe` all need the owner's studio session or the owner's agent token.
- **Data rules on the server.** Every `/_data` request goes through one rules check (`private`, `users-read`, `users-write`, `submit-only`, `public-read`). The server sets `_owner`, `_created` and `_updated`; people change or delete only their own items unless the rule allows otherwise; unknown collections don't exist. Requests must be same-origin JSON; queries are built from a whitelisted subset (equality on top-level fields, one sort field, limit ≤ 100), so no client JSON reaches Cloudant's query language. Items are capped at 64 KB, collections at 50, and each person's requests are rate-limited.
- **IAM only.** The Cloudant instance has no legacy credentials. Both trusted profiles get **Writer** on this deployment's database only (document read/write, no index or database management).
- **Backups stay private.** `_vibes/data.json` in an Export ZIP is never published as a site file when the ZIP is uploaded, and the Revibe bundle never includes data.

## 11. Account-wide effects

- watsonx.ai setup (IBM's `terraform-ibm-modules/watsonx-ai` module) turns on `force_account_scope` in the account's watsonx settings, which limits watsonx resources to your own account, and registers the deploying user in watsonx. Both stay after you undeploy. `enable_watsonx_ai = false` skips them.
- Deployments in one account share Lite instances; undeploying the one that created them deletes the others' data too. See [Undeploy](../undeploy.md).

## 12. Your responsibilities

- Keep backups (**Export ZIP**): IBM deletes Lite instances after 30 days without development activity.
- Treat share links like passwords while they are active; revoke ones you no longer need.
- Don't put secrets in site files; they are served to anyone who can open the page.
- Pin the image by digest for anything beyond personal use.
