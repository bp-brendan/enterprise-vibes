# IBM Cloud Catalog Listing Copy — Enterprise Vibes Clubhouse

Catalog listing text tailored directly for individual developers, makers, and vibe coders launching **Enterprise Vibes Clubhouse** inside their own IBM Cloud account.

---

## Product Basics

- **Display Name (`label`):** `Enterprise Vibes Clubhouse`
- **Programmatic Name (`name`):** `enterprise-vibes`
- **Product Kind:** Deployable Architecture (`solution`)
- **Product Icon (`offering_icon_url`):** [`assets/enterprise-vibes-icon.svg`](../../assets/enterprise-vibes-icon.svg) (`32×32` square SVG, `viewBox="0 0 32 32"`, 2px Carbon grid padding, expanded integer paths, transparent background)
- **Pricing:** Free (uses Always-Free & Lite plans on a Pay-As-You-Go IBM Cloud account)
- **Categories:**
  - Developer Tools
  - AI / Machine Learning
  - Web & Application Hosting
  - Security & Identity
- **Keywords / Tags:** `vibe coding`, `static hosting`, `code engine`, `watsonx.ai`, `granite`, `ibm-bob`, `project-bob`, `mcp`, `ai-agent`, `free-tier`

---

## Short Description (Catalog Card)

> \$0/mo personal vibe coding studio & static host on IBM Cloud—drop HTML/ZIP, code with watsonx.ai, or publish directly from IBM Bob.

---

## Long Description (Catalog Overview)

**Enterprise Vibes Clubhouse** gives you a free, private vibe-coding studio and instant static website host right inside your own IBM Cloud account.

Click **Add to project**, keep the smart defaults (or paste starter HTML/CSS right in the form), and deploy in a few minutes at **\$0/month** on Always-Free and Lite tiers—with zero API keys stored in environment variables and zero external npm dependencies.

### What You Get Out of the Box

1. **Drag, Drop, Edit, and Go Live Immediately:** Drop a standalone `.html` file or multi-file `.zip` bundle into your Studio, edit HTML/CSS/JS side-by-side with a live sandboxed preview, publish straight to `/site/`, roll back across up to 15 snapshots stored in Cloud Object Storage, or export your `.html` / `.zip` anytime.
2. **Free Built-In AI Vibe Coding (`watsonx.ai`):** Ask **IBM Granite** (`ibm/granite-3-3-8b-instruct` or `ibm/granite-4-h-small`) to generate or restyle your active file right inside the **300,000 free tokens/month** Lite allowance, review diffs with Apply/Reject, and track usage on a live meter.
3. **Connect IBM Bob, Cursor, Claude Code, Antigravity, or Codex:** Open **Agent Connect** in the Studio to download a pre-filled `AGENTS.md`, **IBM Bob** skill (`.bob/skills/enterprise-vibes-clubhouse/SKILL.md`), and Streamable HTTP `.bob/mcp.json` (`type: "streamable-http"`), inspect `/llms.txt`, and optionally mint a one-click revocable token so agents can read, edit, upload, and roll back files directly via `/api/mcp`.
4. **Locked Just to You (Pre-Themed App ID + Instant Launch Link):** Deploy detects your IBM Cloud email automatically, pre-themes **App ID** to match the Clubhouse dark shell (`#161616` header, custom copy, and `320×320` PNG icon) with public signup disabled, and outputs a sensitive one-time `studio_launch_url` so you land straight in your workspace on first visit.
5. **Best-Practice Cloud Security Without the Setup Tax:** Uses **IAM Trusted Profiles (`cr_type = "CE"`)** instead of static API keys, **Context-Based Restrictions (CBR)** around your storage bucket, and a non-root (`UID 1000`), zero-dependency Node.js 22 container.

---

## Key Highlights

- **Built for One-Click IBM Cloud Projects Launch:** 16 advanced knobs are tucked out of the way, a unique prefix auto-generates for you, a native HTML editor lets you seed your page at deploy time, and your Project estimates **\$0/month** before provisioning.
- **IBM Bob Native Ready:** Ships a repo skill (`.bob/skills/enterprise-vibes-clubhouse/SKILL.md`), `.bob/mcp.json.example`, and one-click Streamable HTTP MCP downloads inside Studio → **Agent Connect**.
- **Stay at \$0/Month:** Runs on Code Engine Always-Free (scales to `0` when idle), Cloud Object Storage Lite (25 GB), App ID Graduated Tier (first 1,000 auth events & users free), watsonx.ai Lite (300k tokens/mo), IAM Trusted Profiles, and CBR.
- **Keep Everything You Build:** One-click HTML and ZIP export anytime, plus public or private `/site/` hosting.

---

## Support & Privacy

- **How Support & SLAs Work:** Everything you run sits on your own IBM Cloud account—Code Engine, Cloud Object Storage, App ID, and watsonx.ai follow your existing IBM Cloud terms and SLAs. The open-source Studio container is community-supported via [GitHub Issues](https://github.com/bp-brendan/enterprise-vibes/issues) with zero extra fees or vendor contracts.
- **Your Code Stays in Your Account:** Every uploaded file, snapshot, and AI prompt stays inside your own IBM Cloud account and chosen region (`us-south`, `eu-de`, `eu-gb`, `jp-tok`, or `au-syd`). Zero telemetry or user data leaves your account.

---

## Need a Quick OK from Your Manager or InfoSec? (Copy-Paste for Slack)

> Hey [Manager/Team] — I want to spin up **Enterprise Vibes Clubhouse** in our IBM Cloud sandbox using IBM Cloud Projects. Quick TL;DR:
> - **\$0 cost & no procurement:** Runs strictly on Always-Free / Lite tiers inside our existing IBM Cloud account (`$0/mo` cost estimate, scales to zero when idle) — no PO, no new vendor, no SaaS signup.
> - **Bank-grade guardrails, nothing leaves our account:** Uses keyless IAM Trusted Profiles (no static API keys stored), a CBR network fence around the bucket, single-user App ID lock tied to my company email, zero third-party npm packages, and optional hashed MCP tokens (disabled by default) — aligned with IBM Cloud Financial Services security controls.
> - **IBM Bob & agent-ready:** Works with **IBM Bob** (`.bob/mcp.json` + `.bob/skills`), Antigravity, Cursor, Claude Code, and watsonx.ai Lite (300k free tokens/mo), with optional hashed MCP tokens disabled by default until enabled in the Studio.
> - **Clear SLA & support boundary:** Underlying infra (Code Engine, COS, App ID, watsonx.ai) stays under our existing IBM Cloud platform terms/SLAs; the thin Studio UI is open-source / GitHub-supported.
> - **1-click teardown:** Managed via IBM Cloud Projects so we can check drift or tear down cleanly anytime.
