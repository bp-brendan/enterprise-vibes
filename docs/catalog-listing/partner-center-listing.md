# Catalog listing copy: Enterprise Vibes Clubhouse

Text for the Partner Center listing and the catalog tile. Keep it in step with `ibm_catalog.json`.

---

## Product basics

- **Display name (`label`):** Enterprise Vibes Clubhouse
- **Programmatic name (`name`):** `enterprise-vibes`
- **Provider (`provider_name`):** currently "Enterprise Vibes Clubhouse". Partner Center may require the registered company name; check before submitting.
- **Kind:** Deployable architecture (`solution`), flavors **Quickstart**, **Carbon** and **Internal Tools**
- **Icon:** [`assets/enterprise-vibes-icon.png`](../../assets/enterprise-vibes-icon.png) (128×128 PNG, the master; `offering_icon_url` points here). An SVG redraw for in-app use is [`assets/enterprise-vibes-icon.svg`](../../assets/enterprise-vibes-icon.svg).
- **Pricing:** Free. Runs on free plans in the customer's Pay-As-You-Go account by default.
- **Categories:** Developer Tools · AI / Machine Learning · Web & Application Hosting · Security & Identity
- **Keywords:** vibe coding, static hosting, share links, code engine, watsonx.ai, granite, carbon design system, ibm-bob, mcp, ai-agent, free-tier

---

## Short description (tile)

> Your own website studio and host in IBM Cloud, \$0 on free plans. Build with AI or any MCP agent, deploy from a repo, share a link.

The live long description and five features are in `ibm_catalog.json` (product `enterprise-vibes`); Partner Center's product copy matches them.

## Long description

**Enterprise Vibes Clubhouse** gives you a private studio for building small websites, and a place to host and share them, inside your own IBM Cloud account on free plans.

Add it to a project, click **Validate** and **Deploy**: every input is prefilled, so there is nothing to fill in. A few minutes later, open your studio with a one-time launch link.

### What you get

1. **Drop in a site and change it live.** Upload an `.html` file or a `.zip`, then ask the AI for changes next to a live preview. Each change is published when you apply it. The last 15 versions are kept for one-click restore, and **Export ZIP** downloads everything.
2. **Share without going public.** Create links that expire after 1 to 90 days and revoke them any time. A **Revibe** link also shows the source and offers a download so others can remix. Prefer a public site? Switch one setting.
3. **An AI assistant that shows its work.** Ask IBM Granite (watsonx.ai, 300,000 free tokens a month) for a change, and it goes live with a line-by-line diff and an **Undo**. Prefer to check first? Turn off automatic apply and review each change before it's published.
4. **Optional Carbon mode.** Starter pages and a design check on every save, so pages follow IBM's Carbon Design System.
5. **Bring your coding agent.** IBM Bob, Claude Code, Cursor and other MCP clients can edit, upload and roll back files with a revocable token you create in the studio.
6. **Locked to you.** One owner, who signs in with a passkey (Face ID, Touch ID, security key or device PIN), no self sign-up, and no stored cloud API keys: the apps use short-lived IBM Cloud identities. Your pages run on a separate web address that can't use your studio session.

7. **New in v2.4: strict scripts and warm starts.** An optional strict script policy keeps hosted pages to their own script files, and an optional keep-warm site skips the slow first visit after idle.

### Before you deploy

- A **Pay-As-You-Go** or Subscription IBM Cloud account, and account admin rights or the IAM roles listed on the **Permissions** tab.
- A free Lite slot for Cloud Object Storage and for watsonx.ai, or existing Lite instances (reused automatically).
- **Deployments in one account share Lite instances.** Undeploying the deployment that created an instance deletes everything in it, including other deployments' sites and data. Export first, and undeploy that one last.
- watsonx.ai setup turns on an account-wide watsonx setting (`force_account_scope`, resources limited to your own account). It stays on after you undeploy.
- **IBM deletes Lite instances after 30 days without development activity.** Back up with **Export ZIP**; uploading the ZIP restores your site.
- The first page load after idle takes 10–20 seconds while the apps start.

### Under the hood

Two IBM Cloud Code Engine apps (studio and site, scale to zero) · Cloud Object Storage Lite · passkey sign-in built into the studio (App ID optional, for company SSO) · watsonx.ai Runtime Lite and Studio free plan · IAM Trusted Profiles · a Context-Based Restrictions rule that lets only the apps, Projects and IPs you allow reach the site bucket · managed with IBM Cloud Projects.

---

## Flavor descriptions

- **Quickstart (\$0 personal studio):** Everything above with `share_mode = link`.
- **Carbon:** The Quickstart with Carbon mode on (`design_system = carbon`, checks in report mode). Adds Carbon templates, Carbon-aware AI edits and a design report on each save.
- **Internal Tools Studio (\$0):** Build small internal tools your team signs in to use: request forms, trackers and dashboards that save data. Invite colleagues with a one-time link you send them; they sign in with a passkey and never see the studio. Tools save data through Vibes Data with per-collection rules, stored in IBM Cloudant Lite (1 GB, free). Carbon in enforce mode keeps every tool consistent and phone-friendly. IBM may delete Lite instances after 30 days without activity; the studio's Export ZIP backs up the pages and the data. Presets `share_mode = users`, `colleague_access = invite`, `enable_vibes_data = true`, `design_system = carbon`, `design_enforcement = enforce`.

---

## Support and privacy

- **Support:** the services you run (Code Engine, Cloud Object Storage, watsonx.ai, and App ID if you choose it) are covered by your IBM Cloud agreement and their own SLAs. The Enterprise Vibes Clubhouse app is open source and supported on a best-effort basis through [GitHub Issues](https://github.com/bp-brendan/enterprise-vibes/issues). There is no separate SLA for the app.
- **Your data:** site files, versions and token counts are stored in a bucket in your account and chosen region (`us-south`, `eu-de`, `eu-gb`, `jp-tok` or `au-syd`). AI prompts go to watsonx.ai in your account. The app sends no telemetry to the publisher. The container image is downloaded from GitHub Container Registry at deploy and scale-up time.

---

## Copy-paste note for a manager or security reviewer

> I'd like to run **Enterprise Vibes Clubhouse** in our IBM Cloud account. Short version:
> - **Cost:** free plans only by default; IBM Cloud Projects shows a \$0 estimate before deploy. We'd only pay if we went past the Code Engine free allowance, or chose App ID sign-in (from January 1, 2027 IBM charges US\$100 a month per App ID instance (graduated tier)). It runs in our own IBM Cloud account on free plans.
> - **Access:** one owner (me), signing in with a passkey; no passwords and no self sign-up. Pages run on a separate address that can't use the studio session. No cloud API keys are stored; the apps use short-lived IBM Cloud identities with access to one bucket.
> - **What leaves the account:** the app has no telemetry. The container image is pulled from GitHub Container Registry (we can pin it by digest).
> - **Limits to know:** a personal tool, not certified for any compliance framework. Lite storage can be deleted after 30 days of no development activity, so I'll keep ZIP backups.
> - **Support:** IBM services under our existing IBM Cloud terms; the app itself is open source with community support.
> - **Exit:** tear down from IBM Cloud Projects at any time. Check first whether other deployments share its Lite instances. An account-wide watsonx setting stays on afterwards.
