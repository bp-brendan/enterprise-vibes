# Enterprise Vibes Clubhouse

**Your own private vibe-coding studio and website host, in your IBM Cloud account, at \$0 a month on free plans.**

Drop in an `.html` file or a `.zip` of a static site, edit it with a live preview (with the built-in AI assistant, or with your own coding agent from one Agent Connect prompt), deploy from a repo on every push, and share it with an expiring link. Every save is versioned, and you can export everything at any time.

*An independent product by Best Practice. Not affiliated with or endorsed by IBM. IBM, IBM Cloud, watsonx and Carbon are trademarks of IBM.*

[![Architecture diagram](reference-architectures/enterprise-vibes-architecture.svg)](reference-architectures/enterprise-vibes-architecture.md)

---

## What you get

- **A studio only you can sign in to.** Upload, edit, preview at phone, tablet or desktop widths, and publish with one save. The studio itself works on phones and tablets.
  <sub>IBM Cloud Code Engine · IBM Cloud App ID (sign-up turned off, one owner)</sub>
- **Share without going public.** By default your site is reachable only through links you create. Each link expires (1, 7, 30 or 90 days) and can be revoked. A *Revibe* link also lets people read the source and download a copy to remix. See the [sharing guide](docs/sharing.md).
  <sub>A second Code Engine app serves your pages on their own web address, apart from the studio</sub>
- **An AI assistant that shows its changes.** Ask for an edit and it goes live with a line-by-line diff (+/−) and an **Undo**. Turn off **Apply changes automatically** to review each diff first and choose **Apply & Deploy** or **Reject**. A change to the menu, header or footer that your pages share is asked for once and goes to every page in one save. A meter shows how much of the free monthly allowance you have used.
  <sub>IBM watsonx.ai Granite models (Lite plan, 300,000 tokens a month)</sub>
- **Undo and backups.** The last 15 versions are kept for one-click restore. **Export HTML** / **Export ZIP** download your site at any time.
  <sub>IBM Cloud Object Storage (Lite)</sub>
- **Optional Carbon mode.** Build pages with IBM's Carbon Design System and get a design check on every save. See the [Carbon guide](docs/carbon.md).
- **Works with coding agents.** IBM Bob, Claude Code, Cursor and other MCP clients can read, write, upload and roll back files once you create an agent token in the studio. See [`AGENTS.md`](AGENTS.md).
  <sub>Streamable HTTP MCP at `/api/mcp`, 14 tools (17 with Vibes Data)</sub>
- **Deploy from a repo.** Push to GitHub (or GitLab, Bitbucket, any CI) and the site updates, with each deploy saved as a snapshot named after the commit. Private repos use a ready-made GitHub Actions workflow and a deploy key that can only upload; public repos can skip CI and use a webhook. See [Deploy from a repo](docs/deploy-from-repo.md).
  <sub>Studio → ⋮ → Upload → Connect a repo · deploy keys hashed in the bucket · 1 deploy a minute per key, 30 a day</sub>
- **No stored cloud API keys.** Each app gets a short-lived identity from IBM Cloud instead of a key. The studio can write only its own bucket; the site app can only read it.
  <sub>IAM Trusted Profiles · bucket-scoped access</sub>

---

## Internal tools for your team

**Build the small tools your team keeps asking for, and let colleagues use them by signing in.** Pick the **Internal Tools Studio** flavor and you get:

- **Tools your colleagues sign in to, without ever seeing your studio.** Invite people by email in the studio's **⋮ → People** panel; App ID emails them a link to set a password. Removing someone ends their access within 30 seconds.
- **Saved data with rules you set.** Pages save items into collections through a small API on the site (`_data/`), with a ready-made browser client. Choose per collection: only you, colleagues read, colleagues write their own, submit-only (a form nobody else can read), or public read.
- **Two tools to start from:** a request form with your review table, and a team tracker with an inline status.
- **Pages that stay consistent and work on phones.** Carbon in enforce mode refuses a save that breaks the design or layout rules.
- **Backups that include the data,** in the same **Export ZIP**.

Still \$0 on free plans: the data lives in IBM Cloudant Lite (1 GB), and App ID's first 1,000 sign-in events and 1,000 users a month are free. IBM may delete Lite instances after 30 days without activity, so export often. Owner guide, including building tools with IBM Bob or Claude Code: [docs/internal-tools.md](docs/internal-tools.md).

<sub>A third catalog flavor of the same Terraform: `share_mode = "users"`, `colleague_access = "invite"`, `enable_vibes_data = true`, Carbon `enforce`. Each can also be turned on in the other flavors.</sub>

---

## Before you deploy

- **A Pay-As-You-Go (or Subscription) IBM Cloud account.** Code Engine is not available on Lite or trial accounts. Everything this deploys uses free plans by default.
- **Account administrator, or these IAM roles:** Administrator on Cloud Object Storage, watsonx.ai Runtime (`pm-20`), App ID and IAM Identity; Administrator on Context-Based Restrictions (not needed with `enable_cbr = false`); Administrator and Manager on Cloudant when Vibes Data is on (the Internal Tools flavor); Manager on Cloud Object Storage and App ID; Editor on watsonx.ai Studio; Editor + Manager on Code Engine; Viewer on the resource group (Editor on Resource group management if the deployment creates its own group). The authoritative list is `iam_permissions` in [`ibm_catalog.json`](ibm_catalog.json).
- **One free Lite slot each for Cloud Object Storage and watsonx.ai.** IBM allows one Lite instance of each per account. If you already have them, they are found and reused automatically (a new bucket and project are added; your instances are not changed). Cloudant works the same way when Vibes Data is on.
- **watsonx.ai setup changes one account-wide setting.** It turns on `force_account_scope` for your account in watsonx, which limits watsonx resources to your own account, and registers the deploying user in watsonx. Both stay after you undeploy. Set `enable_watsonx_ai = false` to leave watsonx alone.
- **First load after idle takes 10–20 seconds.** Both apps scale to zero when nobody is using them, which is what keeps them free.

> [!WARNING]
> **IBM deletes Lite service instances after 30 days without development activity**, and your site files go with the storage instance. Back up regularly: choose **⋮ → Export → ZIP** in the studio, and use **⋮ → History** for rollbacks. Uploading an exported ZIP again restores the whole site. If you need storage that is never reclaimed, set the hidden input `cos_plan = "standard"` (pay-as-you-go, a few cents a month at this size).

> [!WARNING]
> **Deployments in one account share Lite instances, and undeploying can delete another deployment's data.** The second deployment puts its bucket, AI project and database inside the instances the first one created. Undeploying the first deletes those instances **with everything in them**, including the other deployments' sites, versions and saved data. Before you undeploy, check what else uses the instances, export every site, and undeploy the deployment that created them last. See [Undeploy](docs/undeploy.md).

---

## Deploy

1. Find **Enterprise Vibes Clubhouse** in the IBM Cloud catalog and click **Add to project** (IBM Cloud Projects).
2. Choose the **Quickstart** flavor (or **Carbon** for Carbon mode). Every input is prefilled, so there is nothing to type. Quickstart hides them all; Carbon and Internal Tools show only the five optional company sign-in inputs (`sso_*`), which you can leave empty. To change something else, such as the region (default `us-south`), open the configuration's advanced or hidden inputs in Projects.
3. Click **Validate**. Projects runs a Terraform plan and shows the cost estimate (\$0 with the defaults).
4. Click **Deploy**. It takes several minutes.

Prefer Terraform? See [`solutions/quickstart/README.md`](solutions/quickstart/README.md) and run `terraform apply` in `solutions/quickstart` with an API key.

---

## After you deploy

1. **Open your studio.** When the deploy finishes, IBM Cloud Projects shows the configuration's next steps with an **Open your studio** link (the `next_step_primary_url` output). If you don't see it, open the configuration's **Outputs** and use `studio_url`; `site_url` is your hosted site. The `next_steps_text` output repeats these steps. (`hosted_site_url` still works as a deprecated alias of `site_url`.)
2. **First visit: use the one-time launch link.** The `studio_launch_url` output is marked sensitive, so Projects hides its value. Find it in the configuration's outputs and use the reveal control to show it (the exact control varies by console version; you need access to the project). Open it and click **Continue to studio**. The button is there so link scanners in chat or email tools cannot use up the link. It works once and expires 7 days after it was issued. Came back later? [Get a new one](#lost-the-launch-link-and-the-password).
3. **Set up sign-in if asked.** If no owner email was known at deploy time (common when Projects deploys with a trusted profile), the studio shows **Set up sign-in**. Enter your email; the studio creates your App ID user and shows a password **once**. Save it.
4. **Later visits:** go to `studio_url` (bookmark it) and sign in with Google if you use Google for IBM Cloud, or with your email and password. To set your password, use the link in the email you get after deploying (check spam), or **Email me a link to set my password** on the sign-in page. Studio sessions last 12 hours; **Sign Out** ends every studio session, on every device. Signing in to your hosted tools (Internal Tools) is separate: that sign-in lasts up to 8 hours on the site address and Sign Out doesn't end it.

### Sign-in options

You choose how you sign in with the hidden input `owner_signin`:

| `owner_signin` | You sign in with | Set-your-password email |
| --- | --- | --- |
| `both` (default) | Google, or your email and password | Sent after deploy, and on request from the sign-in page |
| `google` | Google | Not sent. **Forgot password?** on the App ID sign-in page still works as a fallback |
| `password` | Your email and password | Sent after deploy, and on request from the sign-in page |

- **Only the owner gets in, whichever way.** A Google sign-in must carry the owner's email (`admin_email`), verified by Google. Facebook and anonymous sign-in are always refused, even on an App ID instance that allows them. Company sign-in (SAML) is accepted only while you have it turned on (below).
- **IBM's shared Google credentials.** Out of the box, Google sign-in uses App ID's shared development credentials: the Google consent screen names IBM rather than your studio, and App ID allows **20 Google sign-ins a day** per instance. For a single owner that is usually fine.
- **Your own Google client.** In the Google Cloud console, create an OAuth client ID (type *Web application*) and add the `google_oauth_redirect_uri` output as an authorized redirect URI. Then set the hidden inputs `google_client_id` and `google_client_secret` (both, or neither) and deploy.
- **The set-your-password email** comes from App ID's email service (the deploy log prints the sender App ID uses; check spam), says "Set your Enterprise Vibes Clubhouse password" (invited colleagues get the same email), and its link works once and expires (the email says when). The deploy sends it once, when your sign-in is created. For a new one, use the sign-in page button (at most one every 2 minutes, 5 a day), or set `resend_owner_password_email` to any new value and deploy. No email? See [below](#lost-the-launch-link-and-the-password).
- **Optional email code (MFA).** Set `owner_mfa = true` to have password sign-ins also ask for a 6-digit code sent to your email. Google sign-ins rely on Google's own 2-Step Verification. App ID bills MFA as advanced security events, which are outside its free allowance.
- **Google and the email template are only set on App ID instances this deployment manages** (new instances, or `manage_existing_appid_settings = true`). On a reused instance left alone, Google works only if you turn it on in App ID yourself.
- **Coming later:** GitHub sign-in is planned; it is not in this release.

### Company sign-in (SAML SSO)

Sign in with your company account (Okta, Microsoft Entra ID, Google Workspace, ADFS and other SAML 2.0 identity providers). It's off by default and the one-click deploy is unchanged. Two ways to turn it on, using the same Terraform module:

- **Edit your deployment:** paste your identity provider's metadata XML into the input `sso_idp_metadata_xml` (hidden in Quickstart) (optionally `sso_display_name` for the button name), deploy, and give your IT team the `sso_sp_metadata` output. Clear the input and deploy to remove it.
- **Add the "Company SSO (SAML)" add-on** as a second configuration in the same project. It reads the App ID instance from your deployment's `appid_tenant_id` and `appid_region` outputs. Undeploy it before the main deployment.

Company sign-in never widens access: the studio still admits only you, and Internal Tools only the colleagues you invited. The studio checks App ID every minute and refuses SAML sign-ins whenever it can't confirm SSO is on. SAML sign-ins count toward App ID's 1,000 free authentication events a month; SAML is not one of App ID's paid advanced security features. Guide: [docs/sso.md](docs/sso.md).

### Lost the launch link and the password?

You can always get back in: anyone who can edit and deploy the configuration in IBM Cloud Projects can issue a new launch link.

- **An unused launch link** is still in the `studio_launch_url` output for 7 days after it was issued; reveal it again.
- **Get a new launch link** when the old one was used or expired and you can't sign in: in Projects, set the hidden input `rotate_bootstrap_token` to any new value (for example today's date), validate and deploy, then reveal the new `studio_launch_url`. It works once, for 7 days. Your site and password stay as they are. Don't clear the input afterwards: that issues a new link too.
- **Think someone else used or copied your launch link?** A new link stops the old one, but not a session it already started. Get a new link, open it, and choose **Sign Out** in the studio: that ends every studio session, on every device.
- **No password yet, or forgot it:** on the studio sign-in page, use **Email me a link to set my password** (or **Forgot password?** on the App ID sign-in page). App ID emails a link to the owner address (from IBM's sender, so check spam). There is no password to look up: the one App ID's user is created with is random and never shown.
- **No email arrives:** sign in with Google using the owner's address, if it has a Google account and `owner_signin` allows it. Otherwise get a new launch link to get in now (the session lasts 12 hours), and set the hidden input `admin_email` to a different address, one that can receive email or sign in with Google, and deploy. Then use **Email me a link to set my password** or Google with the new address. It replaces an owner set up in the studio too.
- **Sign-in was never set up** (the studio says "Sign-in not set up yet", for example because no owner email was known at deploy time and the launch-link session ended before you finished **Set up sign-in**): get a new launch link and finish it. Afterwards, set `owner_claim_window_open = false` and deploy to remove the studio's App ID user-creation access.
- **You signed in with the generated password (`admin_initial_password`, up to v2.5.0):** it still works after you update, but the output is gone. Set your own password with **Email me a link to set my password**; that also stops the old one. To stop the old one without setting your own, change the hidden input `rotate_admin_password` and deploy, then sign in with Google or by email link.
- **Upgraded from v1 where the owner was `owner@enterprise-vibes.local`:** that App ID user is kept. Get a new launch link, then in **Set up sign-in** enter your real email (a new App ID user and password are created). Enter `owner@enterprise-vibes.local` only if you know its password, because that address can't receive email.
- **Your site content is never tied to the password.** It stays in the bucket, and any exported ZIP can be uploaded to a fresh deployment.

---

## Sharing in one minute

| `share_mode` (hidden input) | Who can see the site |
| --- | --- |
| `link` (default for new deployments) | Only people with an unexpired link you create with **⋮ → Share** |
| `public` | Anyone with the site address; links also work |
| `private` | Only you, in the studio preview; links are turned off |
| `users` (Internal Tools default) | You and the colleagues you invite, after signing in; links also work |

A deployment upgraded from v1 keeps its v1 behaviour (public unless `public_hosted_site` was `false`) until you set `share_mode`. Use **relative** paths for your own files (`styles.css`, not `/styles.css`), because shared pages are served under `/s/<token>/`. Revoking a link takes up to 5 seconds. Full details: [docs/sharing.md](docs/sharing.md).

---

## What it costs

\$0 with the defaults, as long as you stay inside the free allowances. Summary below; details and sources in [pricing-and-free-tier.md](docs/catalog-listing/pricing-and-free-tier.md).

| What you get | IBM Cloud service | Plan and free allowance |
| :--- | :--- | :--- |
| Studio and site apps | Code Engine | Free tier: 100,000 vCPU-seconds, 200,000 GB-seconds and 100,000 HTTP requests per month; scale to zero |
| Site files and 15 versions | Cloud Object Storage | `lite`, 25 GB |
| AI assistant | watsonx.ai Runtime + Studio | `lite` (300,000 tokens a month) + `free-v1` |
| Owner sign-in (and invited colleagues) | App ID | `graduated-tier`: first 1,000 authentication events and 1,000 authorized users free each month |
| Saved data for tools (Vibes Data, off unless enabled) | Cloudant | `lite`: 1 GB; 20 reads, 10 writes and 5 queries a second |
| No stored keys, network rule | IAM Trusted Profiles, Context-Based Restrictions | Platform features, no charge |

---

## How it's protected, plainly

- **Your pages can't use your studio session.** They are served by a separate app on a separate web address that never gets your studio cookie, has no studio API and can only read your site files. It holds only the key that signs share links, not the one that signs your sign-in. With Internal Tools on, that address also has its own sign-in (a site-only cookie) and the `/_data` API, which can write to this deployment's Cloudant database under your collection rules.
- **Only you can sign in to the studio.** Self sign-up and Facebook sign-in are off, and Google sign-in follows `owner_signin`. The sign-in response is checked (signature, issuer, audience, expiry, nonce), must come from Google or your email and password, and must match the owner email; if no owner is known, App ID sign-in is refused until you set one up. The set-your-password button never takes an address: it can only email the owner.
- **Colleagues reach only your tools.** With invites on, an invited colleague's sign-in gives them a cookie for the site address only, through a one-minute, single-use ticket tied to their browser. It never works on the studio, and your studio sign-in never works on the site. Saved data goes through per-collection rules on the server; a page can't set who owns an item.
- **Uploads are checked.** Static file types only, at most 100 files and 15 MB unpacked per ZIP, 20 MB per upload request. Paths that try to escape the site folder are rejected.
- **Network rule is on.** A Context-Based Restrictions rule lets only the apps, IBM Cloud Projects and the IPs in `allowed_admin_ips` reach the bucket. Set `cbr_enforcement_mode = "report"` to log without blocking. With `enable_cbr = false` there is no rule, and access to the bucket is limited by IAM alone.
- **The app image comes from GitHub Container Registry** (`ghcr.io/bp-brendan/enterprise-vibes:v2.5.3`), so Code Engine downloads it from outside your account. The app itself sends no telemetry; your files, prompts and versions stay in your account's bucket and watsonx.ai project. For production, pin the image by digest.

This is a well-configured personal tool, not a certified or compliance-attested service. Details: [security-and-compliance.md](docs/catalog-listing/security-and-compliance.md).

---

## Local development

Needs Node.js 22 or later; there are no npm dependencies to install.

```bash
cd app
npm test
WATSONX_MOCK=true npm start   # then open http://localhost:8080/studio
```

Locally the site is served from the same origin inside a sandbox; the separate site origin exists only when deployed.

---

## Repository layout

```text
.bob/                     IBM Bob skill and MCP config template
AGENTS.md                 Guidance for coding agents
CHANGELOG.md              Release notes
ibm_catalog.json          IBM Cloud catalog manifest (Vibes flavors, add-ons and Workplane)
app/                      Zero-dependency Node.js 22 studio and site app (one image, two roles)
solutions/quickstart/     Terraform deployable architecture
team-console-app/         Workplane app (team home page, shared MCP server, Team Skills)
solutions/team-console/   Workplane deployable architecture (modules/team-console-core)
reference-architectures/  Architecture diagram and flows
docs/                     Sharing, Carbon and internal-tools guides, catalog listing, pricing, security, publishing runbook
tests/                    Live deployment tests (Go, terratest)
```

## Guides

- [Sharing your site](docs/sharing.md)
- [Carbon mode](docs/carbon.md)
- [Internal tools for your team](docs/internal-tools.md)
- [Company sign-in (SAML SSO)](docs/sso.md)
- [Undeploy: what goes and what stays](docs/undeploy.md)
- [Workplane, a sibling deployable architecture](docs/team-console.md)
- [Architecture and flows](reference-architectures/enterprise-vibes-architecture.md)
- [Pricing and free tier](docs/catalog-listing/pricing-and-free-tier.md)
- [Security design](docs/catalog-listing/security-and-compliance.md)
- [Workplane access: who can do what, from spin up to spin down](docs/access-lifecycle.md)
- [Catalog listing copy](docs/catalog-listing/partner-center-listing.md)
- [Publishing runbook (maintainers)](docs/catalog-listing/isv-publishing-runbook.md)
- [Accessibility (WCAG 2.2 AA, selected AAA)](docs/accessibility.md)
- [Support and security contacts](docs/support.md)
- [Changelog](CHANGELOG.md)
