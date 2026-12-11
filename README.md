# Enterprise Vibes Clubhouse

**Your own private vibe-coding studio and website host, in your IBM Cloud account, at \$0 a month on free plans.**

Drop in an `.html` file or a `.zip` of a static site, edit it with a live preview (by hand or with an AI assistant), and share it with an expiring link. Every save is versioned, and you can export everything at any time.

[![Architecture diagram](reference-architectures/enterprise-vibes-architecture.svg)](reference-architectures/enterprise-vibes-architecture.md)

---

## What you get

- **A studio only you can sign in to.** Upload, edit, preview on desktop or mobile widths, and publish with one save.
  <sub>IBM Cloud Code Engine · IBM Cloud App ID (sign-up turned off, one owner)</sub>
- **Share without going public.** By default your site is reachable only through links you create. Each link expires (1, 7, 30 or 90 days) and can be revoked. A *Revibe* link also lets people read the source and download a copy to remix. See the [sharing guide](docs/sharing.md).
  <sub>A second Code Engine app serves your pages on their own web address, apart from the studio</sub>
- **An AI assistant that shows its changes.** Ask for an edit, then review a line-by-line diff (+/−) before you click **Apply & Deploy** or **Reject**. A meter shows how much of the free monthly allowance you have used.
  <sub>IBM watsonx.ai Granite models (Lite plan, 300,000 tokens a month)</sub>
- **Undo and backups.** The last 15 versions are kept for one-click restore. **Export HTML** / **Export ZIP** download your site at any time.
  <sub>IBM Cloud Object Storage (Lite)</sub>
- **Optional Carbon mode.** Build pages with IBM's Carbon Design System and get a design check on every save. See the [Carbon guide](docs/carbon.md).
- **Works with coding agents.** IBM Bob, Claude Code, Cursor and other MCP clients can read, write, upload and roll back files once you create an agent token in the studio. See [`AGENTS.md`](AGENTS.md).
  <sub>Streamable HTTP MCP at `/api/mcp`, 14 tools</sub>
- **No stored cloud API keys.** Each app gets a short-lived identity from IBM Cloud instead of a key. The studio can write only its own bucket; the site app can only read it.
  <sub>IAM Trusted Profiles · bucket-scoped access</sub>

---

## Before you deploy

- **A Pay-As-You-Go (or Subscription) IBM Cloud account.** Code Engine is not available on Lite or trial accounts. Everything this deploys uses free plans by default.
- **Account administrator, or these IAM roles:** Administrator on Cloud Object Storage, watsonx.ai Runtime (`pm-20`), App ID, IAM Identity and Context-Based Restrictions; Manager on Cloud Object Storage and App ID; Editor on watsonx.ai Studio; Editor + Manager on Code Engine; Viewer on the resource group (Editor on Resource group management if the deployment creates its own group). The authoritative list is `iam_permissions` in [`ibm_catalog.json`](ibm_catalog.json).
- **One free Lite slot each for Cloud Object Storage and watsonx.ai.** IBM allows one Lite instance of each per account. If you already have them, they are found and reused automatically (a new bucket and project are added; your instances are not changed).
- **First load after idle takes 10–20 seconds.** Both apps scale to zero when nobody is using them, which is what keeps them free.

> [!WARNING]
> **IBM deletes Lite service instances after 30 days without development activity**, and your site files go with the storage instance. Back up regularly: click **Export ZIP** in the studio, and use **Versions** for rollbacks. Uploading an exported ZIP again restores the whole site. If you need storage that is never reclaimed, set the hidden input `cos_plan = "standard"` (pay-as-you-go, a few cents a month at this size).

---

## Deploy

1. Find **Enterprise Vibes Clubhouse** in the IBM Cloud catalog and click **Add to project** (IBM Cloud Projects).
2. Choose the **Quickstart** flavor (or **Carbon** for Carbon mode). Every input is hidden and prefilled, so there is nothing to type. To change something, such as the region (default `us-south`), open the configuration's advanced or hidden inputs in Projects.
3. Click **Validate**. Projects runs a Terraform plan and shows the cost estimate (\$0 with the defaults).
4. Click **Deploy**. It takes several minutes.

Prefer Terraform? See [`solutions/quickstart/README.md`](solutions/quickstart/README.md) and run `terraform apply` in `solutions/quickstart` with an API key.

---

## After you deploy

1. **Open your studio.** In Projects, click **Open your studio** (the `next_step_primary_url` output). The `next_steps_text` output repeats these steps.
2. **First visit: use the one-time launch link.** The `studio_launch_url` output is marked sensitive, so Projects hides its value. Find it in the configuration's outputs and use the reveal control to show it (the exact control varies by console version; you need access to the project). Open it and click **Continue to studio**. The button is there so link scanners in chat or email tools cannot use up the link. It works once.
3. **Set up sign-in if asked.** If no owner email was known at deploy time (common when Projects deploys with a trusted profile), the studio shows **Set up sign-in**. Enter your email; the studio creates your App ID user and shows a password **once**. Save it.
4. **Later visits:** go to `studio_url` and sign in with App ID using `admin_email` and the sensitive `admin_initial_password` output (or the password from step 3). Sessions last 12 hours; **Sign Out** ends every open session.

### Lost the launch link and the password?

Be aware of what can and cannot be recovered:

- **An unused launch link** is still in the `studio_launch_url` output; reveal it again.
- **Launch link already used, and sign-in was never set up** (the studio says "Sign-in not set up yet", for example because the launch-link session expired before you finished **Set up sign-in**, or after upgrading a v1 deployment that Projects deployed with a trusted profile or service ID): in Projects, set the hidden input `rotate_bootstrap_token` to any new value (for example today's date), validate and deploy, then reveal the new `studio_launch_url`. The studio accepts the new link once, even though the old one was used, and you can finish **Set up sign-in**. Afterwards, set `owner_claim_window_open = false` and deploy to remove the studio's App ID user-creation access.
- **Upgraded from v1 where the owner was `owner@enterprise-vibes.local`:** that App ID user is kept. Use `rotate_bootstrap_token` as above, then in **Set up sign-in** either enter your real email (a new App ID user and password are created) or enter `owner@enterprise-vibes.local` to keep signing in with it and the `admin_initial_password` output.
- **Forgot the password:** on the App ID sign-in page, use **Forgot password?**. App ID emails a reset link to the owner address (from IBM's sender, so check spam).
- **No email arrives, and the owner was set at deploy time** (`admin_email` output not empty): in Projects, set the hidden input `rotate_admin_password` to any new value (for example today's date), validate and deploy, then read the new `admin_initial_password` output.
- **No email arrives, and you claimed sign-in in the studio:** Terraform does not manage that user, so rotating does not help. In the App ID console (your instance → Cloud Directory → Users), delete the owner user, then set the hidden input `admin_email` to your email and redeploy; this should create the user again with a new `admin_initial_password`.
- **Your site content is never tied to the password.** It stays in the bucket, and any exported ZIP can be uploaded to a fresh deployment.

---

## Sharing in one minute

| `share_mode` (hidden input) | Who can see the site |
| --- | --- |
| `link` (default for new deployments) | Only people with an unexpired link you create with **Share** |
| `public` | Anyone with the site address; links also work |
| `private` | Only you, in the studio preview; links are turned off |

A deployment upgraded from v1 keeps its v1 behaviour (public unless `public_hosted_site` was `false`) until you set `share_mode`. Use **relative** paths for your own files (`styles.css`, not `/styles.css`), because shared pages are served under `/s/<token>/`. Revoking a link takes up to 5 seconds. Full details: [docs/sharing.md](docs/sharing.md).

---

## What it costs

\$0 with the defaults, as long as you stay inside the free allowances. Summary below; details and sources in [pricing-and-free-tier.md](docs/catalog-listing/pricing-and-free-tier.md).

| What you get | IBM Cloud service | Plan and free allowance |
| :--- | :--- | :--- |
| Studio and site apps | Code Engine | Free tier: 100,000 vCPU-seconds, 200,000 GB-seconds and 100,000 HTTP requests per month; scale to zero |
| Site files and 15 versions | Cloud Object Storage | `lite`, 25 GB |
| AI assistant | watsonx.ai Runtime + Studio | `lite` (300,000 tokens a month) + `free-v1` |
| Owner sign-in | App ID | `graduated-tier`: first 1,000 authentication events and 1,000 authorized users free each month |
| No stored keys, network rule | IAM Trusted Profiles, Context-Based Restrictions | Platform features, no charge |

---

## How it's protected, plainly

- **Your pages can't use your studio session.** They are served by a separate app on a separate web address that has no cookies, no API and read-only storage access. It holds only the key that signs share links, not the one that signs your sign-in.
- **Only you can sign in.** Self sign-up and social sign-in are off. The sign-in response is checked (signature, issuer, audience, expiry, nonce) and must match the owner email; if no owner is known, App ID sign-in is refused until you set one up.
- **Uploads are checked.** Static file types only, at most 100 files and 15 MB unpacked per ZIP, 20 MB per upload request. Paths that try to escape the site folder are rejected.
- **Network rule starts in report-only mode.** A Context-Based Restrictions rule on the bucket logs what it would block but blocks nothing until you set `cbr_enforcement_mode = "enabled"`.
- **The app image comes from GitHub Container Registry** (`ghcr.io/bp-brendan/enterprise-vibes:v2.0.0`), so Code Engine downloads it from outside your account. The app itself sends no telemetry; your files, prompts and versions stay in your account's bucket and watsonx.ai project. For production, pin the image by digest.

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
ibm_catalog.json          IBM Cloud catalog manifest (quickstart and carbon flavors)
app/                      Zero-dependency Node.js 22 studio and site app (one image, two roles)
solutions/quickstart/     Terraform deployable architecture
reference-architectures/  Architecture diagram and flows
docs/                     Sharing and Carbon guides, catalog listing, pricing, security, publishing runbook
tests/                    Live deployment tests (Go, terratest)
```

## Guides

- [Sharing your site](docs/sharing.md)
- [Carbon mode](docs/carbon.md)
- [Architecture and flows](reference-architectures/enterprise-vibes-architecture.md)
- [Pricing and free tier](docs/catalog-listing/pricing-and-free-tier.md)
- [Security design](docs/catalog-listing/security-and-compliance.md)
- [Catalog listing copy](docs/catalog-listing/partner-center-listing.md)
- [Publishing runbook (maintainers)](docs/catalog-listing/isv-publishing-runbook.md)
- [Changelog](CHANGELOG.md)
