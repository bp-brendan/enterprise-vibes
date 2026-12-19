# Enterprise Vibes Clubhouse

**Your own private vibe-coding studio and website host, in your IBM Cloud account, at \$0 a month on free plans.**

Drop in an `.html` file or a `.zip` of a static site, edit it with a live preview (with the built-in AI assistant, or with your own coding agent from one Agent Connect prompt), deploy from a repo on every push, and share it with an expiring link. Every save is versioned, and you can export everything at any time.

*An independent product by Quo Vadimus. Not affiliated with or endorsed by IBM. IBM, IBM Cloud, watsonx and Carbon are trademarks of IBM.*

[![Architecture diagram](reference-architectures/enterprise-vibes-architecture.svg)](reference-architectures/enterprise-vibes-architecture.md)

---

## What you get

- **A studio only you can sign in to, with your passkey** (Face ID, Touch ID, security key or device PIN). No password. Upload, edit, preview at phone, tablet or desktop widths, and publish with one save. The studio itself works on phones and tablets.
  <sub>IBM Cloud Code Engine · passkeys checked by the studio itself · IBM Cloud App ID if you need company SSO</sub>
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

- **Tools your colleagues sign in to, without ever seeing your studio.** Invite people in the studio's **⋮ → People** panel: you get a one-time link, good for 7 days, to copy and send. They open it and create a passkey. Removing someone ends their access within 30 seconds.
- **Saved data with rules you set.** Pages save items into collections through a small API on the site (`_data/`), with a ready-made browser client. Choose per collection: only you, colleagues read, colleagues write their own, submit-only (a form nobody else can read), or public read.
- **Two tools to start from:** a request form with your review table, and a team tracker with an inline status.
- **Pages that stay consistent and work on phones.** Carbon in enforce mode refuses a save that breaks the design or layout rules.
- **Backups that include the data,** in the same **Export ZIP**.

Still \$0 on free plans: the data lives in IBM Cloudant Lite (1 GB), and signing in with passkeys uses no extra service. IBM may delete Lite instances after 30 days without activity, so export often. Owner guide, including building tools with IBM Bob or Claude Code: [docs/internal-tools.md](docs/internal-tools.md).

<sub>A third catalog flavor of the same Terraform: `share_mode = "users"`, `colleague_access = "invite"`, `enable_vibes_data = true`, Carbon `enforce`. Each can also be turned on in the other flavors.</sub>

---

## Before you deploy

- **A Pay-As-You-Go (or Subscription) IBM Cloud account.** Code Engine is not available on Lite or trial accounts. Everything this deploys uses free plans by default.
- **Account administrator, or these IAM roles:** Administrator on Cloud Object Storage, watsonx.ai Runtime (`pm-20`) and IAM Identity; Administrator on Context-Based Restrictions (not needed with `enable_cbr = false`); Administrator and Manager on Cloudant when Vibes Data is on (the Internal Tools flavor); Manager on Cloud Object Storage; Editor on watsonx.ai Studio; Editor + Manager on Code Engine; Viewer on the resource group (Editor on Resource group management if the deployment creates its own group). Administrator and Manager on App ID are needed only with `signin_method = "app-id"`, or to remove an App ID instance an earlier version created. The authoritative list is `iam_permissions` in [`ibm_catalog.json`](ibm_catalog.json).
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

Works with OpenTofu: the Terraform in `solutions/` and `modules/` is checked in CI with OpenTofu 1.10 and 1.13 (`tofu init`, `validate` and `fmt -check`; [CI](docs/ci.md#opentofu)). IBM Cloud Projects and Schematics still run Terraform 1.14.9. The watsonx.ai module is not in the OpenTofu registry yet, so with `tofu` fetch it from its GitHub release tag by the same version (`git::https://github.com/terraform-ibm-modules/terraform-ibm-watsonx-ai.git?ref=v<version>`). The same pinned providers resolve on registry.opentofu.org. Don't reuse the committed `.terraform.lock.hcl` files with `tofu`: they name registry.terraform.io.

---

## After you deploy

1. **Open your studio.** When the deploy finishes, IBM Cloud Projects shows the configuration's next steps with an **Open your studio** link (the `next_step_primary_url` output). If you don't see it, open the configuration's **Outputs** and use `studio_url`; `site_url` is your hosted site. The `next_steps_text` output repeats these steps. (`hosted_site_url` still works as a deprecated alias of `site_url`.)
2. **First visit: use the one-time launch link.** IBM Cloud Projects hides the link (the sensitive `studio_launch_url` output) and can't show it. Open the `launch_link_page` output instead: it's the IBM Cloud page of the Code Engine secret that holds the link (you need access to that Code Engine project). Choose **Show** next to the value, copy the link, open it and **create your passkey**: that makes you the owner and signs you in. Opening the page doesn't use up the link, so link scanners and a cancelled prompt can't either; saving the passkey does. It expires 7 days after it was issued. Whoever uses it first becomes the owner, so don't share it. Came back later? [Get a new one](#lost-your-passkey-or-the-launch-link).
3. **Add a second device.** In the studio, **⋮ → Your Passkeys** adds another phone, computer or security key (up to 10). Then losing one device doesn't lock you out. Passkeys kept in a password manager, such as iCloud Keychain or Google Password Manager, are on your other devices already.
4. **Later visits:** go to `studio_url` (bookmark it) and sign in with your passkey. Studio sessions last 12 hours; **Sign Out** ends every studio session, on every device. Signing in to your hosted tools (Internal Tools) is separate: that sign-in lasts up to 8 hours on the site address and Sign Out doesn't end it.

### Sign-in options

You choose how people sign in with the hidden input `signin_method`:

| `signin_method` | People sign in with | Cost |
| --- | --- | --- |
| `passkey` (default) | A passkey: Face ID, Touch ID, security key or device PIN | Nothing extra; the studio checks it itself |
| `app-id` | IBM Cloud App ID: company SSO (SAML), Google, or email and password | IBM bills App ID separately and it may not be free: check IBM's current App ID price. |

- **App ID is also used when you ask for something only it can do:** any `sso_idp_*` input for company SSO, or your own instance in `existing_appid_instance_crn`, whatever `signin_method` says.
- **Changing the method issues a new `studio_launch_url`,** so a change never locks you out. After the deploy, get it from `launch_link_page`. Colleagues you invited need a new link from **⋮ → People**.
- **Too many tries:** from one address, passkey sign-in and the launch link each allow 30 requests a minute and invite links 60, then the studio answers `429` with `Retry-After`. Signed-in people aren't affected, and the launch link is never held up by others' tries.
- **Your own address (custom domain):** a passkey belongs to the exact address it was made at, and this deployment sets passkeys up for `studio_url`. Open the studio there. If that address ever changes (another region, or a new Code Engine project), old passkeys stop working: [get a new launch link](#lost-your-passkey-or-the-launch-link) and create a new one, and send colleagues new invite links.

#### Updating a deployment that uses App ID

Versions before passkeys always signed you in with App ID. **If you update and keep the default, the deploy deletes the App ID instance this deployment created**, with its users, passwords and Google or company SSO setup, and you create a passkey with the new `studio_launch_url`. Your site, versions and saved data stay.

- **To keep App ID,** set `signin_method = "app-id"` in the same edit, before you deploy the update. Nothing about your App ID instance, password or launch link then changes.
- **Company SSO set with the `sso_idp_*` inputs, or your own App ID instance** (`existing_appid_instance_crn`): App ID stays without doing anything.
- **Company SSO set with the separate add-on:** set `signin_method = "app-id"` first. Your main deployment can't see the add-on, and would otherwise remove the App ID instance it needs.

#### With App ID: Google, or email and password

With `signin_method = "app-id"`, the hidden input `owner_signin` sets what the owner can use:

| `owner_signin` | You sign in with | Set-your-password email |
| --- | --- | --- |
| `both` (default) | Google, or your email and password | Sent after deploy, and on request from the sign-in page |
| `google` | Google | Not sent. **Forgot password?** on the App ID sign-in page still works as a fallback |
| `password` | Your email and password | Sent after deploy, and on request from the sign-in page |

- **The first visit is the same:** open the launch link (from `launch_link_page`) and click **Continue to studio**. If no owner email was known at deploy time (common when Projects deploys with a trusted profile), the studio then shows **Set up sign-in**: enter your email, and it creates your App ID user and shows a password **once**. Save it.
- **Only the owner gets in, whichever way.** A Google sign-in must carry the owner's email (`admin_email`), verified by Google. Facebook and anonymous sign-in are always refused, even on an App ID instance that allows them. Company sign-in (SAML) is accepted only while you have it turned on (below).
- **IBM's shared Google credentials.** Out of the box, Google sign-in uses App ID's shared development credentials: the Google consent screen names IBM rather than your studio, and App ID allows **20 Google sign-ins a day** per instance. For a single owner that is usually fine.
- **Your own Google client.** In the Google Cloud console, create an OAuth client ID (type *Web application*) and add the `google_oauth_redirect_uri` output as an authorized redirect URI. Then set the hidden inputs `google_client_id` and `google_client_secret` (both, or neither) and deploy.
- **The set-your-password email** comes from App ID's email service (the deploy log prints the sender App ID uses; check spam), says "Set your Enterprise Vibes Clubhouse password" (invited colleagues get the same email), and its link works once and expires (the email says when). The deploy sends it once, when your sign-in is created. For a new one, use the sign-in page button (at most one every 2 minutes, 5 a day), or set `resend_owner_password_email` to any new value and deploy.
- **Optional email code (MFA).** Set `owner_mfa = true` to have password sign-ins also ask for a 6-digit code sent to your email. Google sign-ins rely on Google's own 2-Step Verification. App ID bills MFA as advanced security events, on top of its instance price.
- **Google and the email template are only set on App ID instances this deployment manages** (new instances, or `manage_existing_appid_settings = true`). On a reused instance left alone, Google works only if you turn it on in App ID yourself.

### Company sign-in (SAML SSO)

Sign in with your company account (Okta, Microsoft Entra ID, Google Workspace, ADFS and other SAML 2.0 identity providers). It's off by default, and it uses App ID. IBM bills App ID separately and it may not be free: check IBM's current App ID price. Two ways to turn it on, using the same Terraform module:

- **Edit your deployment:** paste your identity provider's metadata XML into the input `sso_idp_metadata_xml` (hidden in Quickstart) (optionally `sso_display_name` for the button name), deploy, and give your IT team the `sso_sp_metadata` output. Sign-in switches to App ID by itself, with a new `studio_launch_url` for you. Clear the input and deploy to turn it off; with the default `signin_method`, that goes back to passkeys and removes the App ID instance this deployment created.
- **Add the "Company SSO (SAML)" add-on** as a second configuration in the same project. Set `signin_method = "app-id"` on your Clubhouse deployment and deploy it first: the add-on reads the App ID instance from its `appid_tenant_id` and `appid_region` outputs, which are empty with passkeys. Undeploy the add-on before the main deployment.

Company sign-in never widens access: the studio still admits only you, and Internal Tools only the colleagues you invited. The studio checks App ID every minute and refuses SAML sign-ins whenever it can't confirm SSO is on. Guide: [docs/sso.md](docs/sso.md).

<a id="lost-the-launch-link-and-the-password"></a>

### Lost your passkey or the launch link?

You can always get back in: anyone who can edit and deploy the configuration in IBM Cloud Projects can issue a new launch link.

- **Lost one device?** Sign in on another device that has a passkey, then remove the lost one in **⋮ → Your Passkeys**. Its sessions end too.
- **Lost every device with a passkey,** or the launch link was used or expired before you made one: in Projects, set the hidden input `rotate_bootstrap_token` to any new value (for example today's date), validate and deploy, then open the `launch_link_page` output, choose **Show**, open the new link and create a new passkey. It works once, for 7 days. Your site stays as it is. Then remove the old passkeys in **⋮ → Your Passkeys**. Don't clear the input afterwards: that issues a new link too.
- **An unused launch link** still works for 7 days after it was issued: open `launch_link_page` again and choose **Show**.
- **Think someone else used or copied your launch link?** A new link stops the old one, but not a passkey or session it already made. Get a new link, open it, remove every passkey you don't recognise in **⋮ → Your Passkeys**, and choose **Sign Out**, which ends every studio session on every device.
- **A colleague lost their device, or their invite link expired:** **⋮ → People → New link** gives you a new one-time link to send them. It replaces the last one.
- **Your site content is never tied to sign-in.** It stays in the bucket, and any exported ZIP can be uploaded to a fresh deployment.

#### Nobody can sign in, and a new launch link doesn't work either

The studio keeps passkeys and invites in one object in its bucket, `_meta/passkeys.json`. If that object is damaged (for example, edited by hand), the studio refuses everyone, launch links included, and says storage is temporarily unavailable. That's on purpose: a damaged list can't show who is allowed in or which links were already used.

First rule out an outage: check IBM Cloud status, and wait a few minutes. If it isn't one, someone with access to the storage fixes the object, usually an account admin:

1. In IBM Cloud, open **Resource list → Storage**, the Object Storage instance, then the bucket named in the `cos_bucket_name` output. If the console refuses you, the network rule is doing its job: add your IP address to the hidden input `allowed_admin_ips` and deploy, and take it out afterwards.
2. Download `_meta/passkeys.json` and keep that copy.
3. **Have a good copy?** Upload it under the same name. Everyone's passkeys work again. Bucket versioning isn't turned on by this deployment, so there is a good copy only if you kept one.
4. **No good copy?** Start clean. First change `rotate_bootstrap_token` and deploy, because deleting the object also deletes the record of used launch links, and an old link less than 7 days old could then work again. Then delete that one object. **Every passkey and every invite link is gone**, yours and your colleagues'.
5. Open the new launch link (from `launch_link_page`) right away and create your passkey. Then send each colleague a new link from **⋮ → People**.

#### With App ID

With `signin_method = "app-id"`, a new launch link (above) always gets you in too. Also:

- **No password yet, or forgot it:** on the studio sign-in page, use **Email me a link to set my password** (or **Forgot password?** on the App ID sign-in page). App ID emails a link to the owner address (from IBM's sender, so check spam). There is no password to look up: the one App ID's user is created with is random and never shown.
- **No email arrives:** sign in with Google using the owner's address, if it has a Google account and `owner_signin` allows it. Otherwise get a new launch link to get in now (the session lasts 12 hours), and set the hidden input `admin_email` to a different address, one that can receive email or sign in with Google, and deploy. Then use **Email me a link to set my password** or Google with the new address. It replaces an owner set up in the studio too.
- **Sign-in was never set up** (the studio says "Sign-in not set up yet"): get a new launch link and finish **Set up sign-in**. Afterwards, set `owner_claim_window_open = false` and deploy to remove the studio's App ID user-creation access.
- **You signed in with the generated password (`admin_initial_password`, up to v2.5.0):** it still works after you update, but the output is gone. Set your own password with **Email me a link to set my password**; that also stops the old one. To stop the old one without setting your own, change the hidden input `rotate_admin_password` and deploy, then sign in with Google or by email link.
- **Upgraded from v1 where the owner was `owner@enterprise-vibes.local`:** that App ID user is kept. Get a new launch link, then in **Set up sign-in** enter your real email (a new App ID user and password are created). Enter `owner@enterprise-vibes.local` only if you know its password, because that address can't receive email.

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
| Your sign-in (and invited colleagues) | Built into the studio (passkeys) | No service, no charge |
| Company SSO, Google or passwords (only with `signin_method = "app-id"`) | App ID | `graduated-tier`. IBM bills App ID separately and it may not be free: check IBM's current App ID price |
| Saved data for tools (Vibes Data, off unless enabled) | Cloudant | `lite`: 1 GB; 20 reads, 10 writes and 5 queries a second |
| No stored keys, network rule | IAM Trusted Profiles, Context-Based Restrictions | Platform features, no charge |

---

## How it's protected, plainly

- **Your pages can't use your studio session.** They are served by a separate app on a separate web address that never gets your studio cookie, has no studio API and can only read your site files. It holds only the key that signs share links, not the one that signs your sign-in. With Internal Tools on, that address also has its own sign-in (a site-only cookie) and the `/_data` API, which can write to this deployment's Cloudant database under your collection rules.
- **Only you can sign in to the studio.** A passkey can be created only with your one-time launch link, or by you within 10 minutes of signing in. The studio stores its public key, never a password or anything from your device, and it works only on the studio's own address, so a look-alike page can't use it. With `signin_method = "app-id"`, self sign-up and Facebook sign-in are off, the sign-in response is checked (signature, issuer, audience, expiry, nonce) and it must match the owner email.
- **Colleagues reach only your tools.** With invites on, an invited colleague's sign-in gives them a cookie for the site address only, through a one-minute, single-use ticket tied to their browser. It never works on the studio, and your studio sign-in never works on the site. Saved data goes through per-collection rules on the server; a page can't set who owns an item.
- **Uploads are checked.** Static file types only, at most 100 files and 15 MB unpacked per ZIP, 20 MB per upload request. Paths that try to escape the site folder are rejected.
- **Network rule is on.** A Context-Based Restrictions rule lets only the apps, IBM Cloud Projects and the IPs in `allowed_admin_ips` reach the bucket. Set `cbr_enforcement_mode = "report"` to log without blocking. With `enable_cbr = false` there is no rule, and access to the bucket is limited by IAM alone.
- **The app image comes from GitHub Container Registry** (`ghcr.io/bp-brendan/enterprise-vibes:v2.6.3`), so Code Engine downloads it from outside your account. The app itself sends no telemetry; your files, prompts and versions stay in your account's bucket and watsonx.ai project. For production, pin the image by digest.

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
