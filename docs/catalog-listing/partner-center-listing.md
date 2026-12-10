# Partner Center Catalog Listing Copy — Enterprise Vibes

Use these fields when onboarding **Enterprise Vibes** in **IBM Cloud Partner Center → My products**.

---

## Product Basics

- **Display Name (`label`):** `Enterprise Vibes`
- **Programmatic Name (`name`):** `enterprise-vibes`
- **Product Kind:** Deployable Architecture (`solution`)
- **Provider / Vendor Name:** `Enterprise Vibes` (replace with your registered IBM PartnerWorld company name before submitting)
- **Pricing Model:** Free (underlying IBM Cloud infrastructure uses Always-Free / Lite plans on a Pay-As-You-Go account)
- **Target Categories:**
  - Developer Tools
  - AI / Machine Learning
  - Web & Application Hosting
  - Security & Identity
- **Keywords / Tags:** `vibe coding`, `code engine`, `watsonx.ai`, `granite`, `static hosting`, `app id`, `trusted profiles`, `context-based restrictions`, `free-tier`

---

## Short Description (Catalog Card — max 150 chars)

> \$0/mo single-user vibe coding studio and static web host on Code Engine, COS Lite, App ID, and watsonx.ai.

---

## Long Description (Catalog Overview)

**Enterprise Vibes** is a one-click, \$0/month deployable architecture for IBM Cloud that gives an individual developer or builder an instant, security-hardened **drag-and-drop vibe coding studio** and **static web host**.

Deploy in minutes via **IBM Cloud Projects** using prefilled smart defaults—with zero hardcoded API keys and zero external npm runtime dependencies.

### What You Get Out of the Box

1. **Drag-and-Drop Static Hosting & Sandboxed Preview:** Drop a single `.html` file or a multi-file `.zip` static bundle into the Carbon-styled Studio UI. Preview changes inside a sandboxed `<iframe>`, edit files live, restore from up to 15 version snapshots stored in Cloud Object Storage, and export your `.html` or `.zip` bundle anytime.
2. **In-Browser Vibe Coding with IBM watsonx.ai:** Iteratively build and restyle pages using **IBM Granite** foundation models (`ibm/granite-3-3-8b-instruct`, `ibm/granite-4-h-small`) inside the **300,000 tokens/month** watsonx.ai Lite allowance, with a built-in monthly token meter and Apply/Reject diff staging.
3. **One-Click Single-User Access:** Terraform decodes the deploying user's IAM token, provisions **IBM Cloud App ID (`graduated-tier`, first 1,000 events/mo free)** with public sign-up disabled, creates only the deployer's account, and emits a sensitive one-time `studio_launch_url` for instant access.
4. **Zero-Secret IBM Cloud Security Showcase:**
   - **IAM Trusted Profiles (`cr_type = "CE"`, `component_type = "application"`):** Code Engine exchanges a short-lived compute resource token for scoped COS and watsonx.ai IAM tokens—no static API keys.
   - **Context-Based Restrictions (CBR):** Restricts Cloud Object Storage access to the deployed Code Engine project zone (and optional admin IPs).
   - **Zero-Dependency Container (`UID 1000`):** Minimal `node:22-alpine` runtime with no third-party npm packages, optionally built into Container Registry (`lite`) with automatic Vulnerability Advisor scanning.
5. **AI Agent Ready (`AGENTS.md`, `/llms.txt` & Direct MCP Publishing):** Includes cross-agent repository guidance (`AGENTS.md`), a live `agent_guide_url` (`/llms.txt`), a personalized `AGENTS.md` download in Studio → **Agent Connect**, and an opt-in HTTP MCP server (`mcp_endpoint_url` / `/api/mcp`) authenticated via revocable, SHA-256 hashed Bearer tokens.

---

## Key Highlights (Catalog Feature Bullets)

- **One-Click IBM Cloud Projects Management Plane:** Automatic Trusted Profile `ibmcloud_api_key` binding, `random_string` prefix generation, syntax-highlighted `initial_html` `code_editor`, `API_DATA_IS_SENSITIVE` Schematics hardening, 16 hidden advanced inputs with native `resource_group`/`platform_resource` pickers, and optional composable IBM Cloud Catalog add-ons.
- **AI Agent Guidance & Opt-In MCP Server:** Lets Cursor, Claude Code, Antigravity, Gemini CLI, and Codex inspect workspace files, push updates, and roll back snapshots safely using owner-minted, least-privilege revocable tokens.
- **Zero-Cost Monthly Footprint:** Runs inside Code Engine Always-Free, COS Lite (25 GB), App ID Graduated Tier (first 1,000 events/users free), watsonx.ai Lite (300k tokens), IAM Trusted Profiles, and CBR.
- **Instant Shareable Hosting + Export:** Serve your site at `/site/` (public or owner-only) and download standalone `.html` or `.zip` bundles with one click.

---

## Support & Privacy Statement (Partner Center Checklist)

- **Support Experience:** Community / ISV GitHub Issues & email support (`support@enterprise-vibes.example` — update with your ISV support URL/email and SLA hours).
- **Data Privacy & Residency:** All uploaded files, version snapshots, and usage metadata remain inside the customer's own IBM Cloud account and selected deployment region (`us-south`, `eu-de`, `eu-gb`, `jp-tok`, or `au-syd`). No telemetry or user code is transmitted outside the customer's IBM Cloud account.
