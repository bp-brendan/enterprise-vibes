# Enterprise Vibes Clubhouse

**A \$0/month personal vibe-coding studio and static web host on IBM Cloud — deploy in one click, drop in your HTML or ZIP, and go live.**

Drag and drop a standalone `.html` file or multi-file `.zip` static bundle into a Carbon-styled Web Studio, preview it live in a sandboxed iframe, iterate using an in-browser code editor or **IBM watsonx.ai** (Granite foundation models), publish instantly to a shareable `/site/` URL, roll back through version snapshots, and export your updated `.html` or `.zip` anytime.

[![Architecture Diagram](reference-architectures/enterprise-vibes-architecture.svg)](reference-architectures/enterprise-vibes-architecture.md)

---

## Key Capabilities

- **Drag-and-Drop Hosting & Live Preview:** Upload a single `.html` file or a multi-file `.zip` bundle (`.html`, `.css`, `.js`, `.svg`, images, fonts) with zip-slip path traversal protection and strict extension/size checks.
- **In-Browser Vibe Coding with watsonx.ai:** Built-in AI assistant powered by IBM **watsonx.ai** (`/ml/v1/text/chat`, default `ibm/granite-3-3-8b-instruct`) with diff review (Apply / Reject) and a live **300,000 tokens/month** Lite-tier budget meter.
- **Instant Live URL + One-Click Export:** Edit code live, publish to `/site/`, browse/restore up to 15 version snapshots in Cloud Object Storage, and export as single `.html` or `.zip`.
- **Automatic Single-User Access:** Terraform decodes the deploying user's IBM Cloud IAM token (with optional `admin_email` override), provisions **IBM Cloud App ID (`graduated-tier`, 1,000 free events/mo)** with public sign-up disabled, creates the deployer's user account, and outputs a **one-time magic launch URL** (`studio_launch_url`) for immediate access.
- **Manager-Friendly Zero-Procurement Defaults:** Runs entirely inside your own IBM Cloud account at **\$0/month** on Always-Free/Lite plans under your existing IBM Cloud terms & SLAs (Financial Services–aligned IAM Trusted Profiles, CBR, and zero third-party npm packages, with zero telemetry leaving your account). See the copy-paste Slack summary in [Catalog Overview & Listing Copy](docs/catalog-listing/partner-center-listing.md).
- **AI Agent Guidance & Direct MCP Publishing:** Ships [`AGENTS.md`](AGENTS.md), native **IBM Bob** support ([`.bob/skills/`](.bob/skills/enterprise-vibes-clubhouse/SKILL.md) + [`.bob/mcp.json.example`](.bob/mcp.json.example)), a public deployment-aware `/llms.txt` (`agent_guide_url` output), one-click personalized exports inside Studio → **Agent Connect**, and opt-in revocable Bearer tokens (`ev_agent_...`) for Streamable HTTP MCP (`mcp_endpoint_url`, `POST /api/mcp`).
- **Enterprise-Grade Free Security Showcase:**
  - **IAM Trusted Profiles (Compute Resource Identity):** Zero hardcoded IBM Cloud API keys — Code Engine exchanges a mounted short-lived CR token for scoped IAM tokens to talk to COS and watsonx.ai.
  - **Context-Based Restrictions (CBR):** Network zone (`serviceRef = codeengine` + optional admin IPs) and CBR rule protecting Cloud Object Storage (`report` mode by default, switchable to `enabled`).
  - **App ID Single-User Lockdown + Sandboxed Preview:** OIDC Authorization Code + PKCE flow on `/studio`, plus `<iframe sandbox="allow-scripts allow-forms">` and isolated CSP headers on `/site/` to prevent vibe-coded HTML from accessing studio credentials.
  - **Zero-Dependency Node.js 22 Runtime:** No external npm packages — zero third-party npm CVEs and a minimal non-root (`UID 1000`) Alpine container image, optionally built via Code Engine + **IBM Cloud Container Registry (`lite`) Vulnerability Advisor**.

---

## \$0/Month IBM Cloud Stack

> **Account prerequisite:** Deploy on an IBM Cloud **Pay-As-You-Go** account (required by IBM Cloud Code Engine and Catalog/Projects), while keeping all provisioned services on Always-Free / Lite plans.

| Layer | IBM Cloud Service | Plan / Free Allowance |
| :--- | :--- | :--- |
| **Compute & Hosting** | **IBM Cloud Code Engine** | Always-Free: 100,000 vCPU-s, 200,000 GB-s, 100,000 HTTP req/mo; scales to zero |
| **Storage & Snapshots** | **IBM Cloud Object Storage** | `lite` (25 GB/mo) or reuse existing via `existing_cos_instance_crn` |
| **Vibe Coding AI** | **IBM watsonx.ai** (Runtime + Studio) | `lite` (`pm-20`) + `free-v1` (Studio): 300,000 tokens/mo, 20 CUH/mo, 2 req/s |
| **Authentication** | **IBM Cloud App ID** | `lite` (1,000 auth events/mo) or reuse existing via `existing_appid_instance_crn` |
| **Zero-Secret Identity** | **IAM Trusted Profiles** | Core IAM — Free |
| **Network Guardrails** | **Context-Based Restrictions (CBR)** | Core Platform — Free |
| **Image Scanning (Optional)** | **Container Registry + Vulnerability Advisor** | `lite` (500 MB storage, 5 GB pull/mo) when `enable_build_from_source = true` |

See [Pricing & Free-Tier Breakdown](docs/catalog-listing/pricing-and-free-tier.md) for limits, overage rates, and 1-Lite-per-account handling.

---

## Repository Structure

```text
.
├── .bob/                                     # IBM Bob skill & Streamable HTTP .bob/mcp.json.example template
├── AGENTS.md                                 # Cross-agent guidance (IBM Bob, Antigravity, Cursor, Claude Code, Codex, Gemini CLI)
├── ibm_catalog.json                          # IBM Cloud Catalog Deployable Architecture manifest
├── app/                                      # Zero-dependency Node.js 22 Vibe Studio & site host
│   ├── Dockerfile                            # Hardened non-root (UID 1000) node:22-alpine image
│   ├── public/                               # Carbon 11 dark-shell Studio UI, Agent Connect modal & login page
│   ├── src/                                  # Auth (App ID + Bootstrap + Agent Tokens), IAM CR-token, COS, ZIP, watsonx.ai, MCP
│   └── test/                                 # Native node:test suite
├── solutions/quickstart/                     # Terraform Deployable Architecture (Quickstart $0 variation)
├── reference-architectures/                  # Carbon Design System SVG diagram & flow documentation
├── docs/catalog-listing/                     # Partner Center listing, pricing, security dossier, ISV runbook
├── tests/                                    # IBM Cloud Schematics/Catalog Go Terratest onboarding harness
└── .github/workflows/ci.yml                  # CI tests, manifest/SVG checks, Terraform lint, GHCR build
```

---

## Local Development Quickstart

Requirements: **Node.js >= 22** (no `npm install` needed — zero external dependencies).

```bash
cd app
npm test
WATSONX_MOCK=true npm start
```

Open `http://localhost:8080/studio` to drag-and-drop an `.html` or `.zip` file, test the live preview, try the mocked watsonx.ai assistant, and export.

---

## IBM Cloud Projects Management Plane (One-Click Deploy)

Enterprise Vibes uses **IBM Cloud Projects** as its management plane for Day-0 deployment, Schematics plan validation, **\$0/month** cost estimation, keyless Trusted Profile deployment auth, and daily drift detection:

- **Prefilled & smooth IBM Cloud Projects UX:**
  - `ibmcloud_api_key` uses IBM's reserved Project authentication binding (connect a **Trusted Profile** or Project Environment once — no manual API key pasting).
  - `prefix` uses `random_string` auto-generation (`evibes` + random suffix) and `initial_html` renders a native **HTML `code_editor`** right inside the deploy form.
  - Only **7 user-facing config fields** appear (plus `API_DATA_IS_SENSITIVE` protection in Schematics), while **16 advanced variables** (`provider_visibility`, `resource_group`, `platform_resource` CRN pickers, `cbr_enforcement_mode`) stay hidden with smart defaults.
  - Includes optional, off-by-default **composable stack dependencies** (`deploy-arch-ibm-cos`, `deploy-arch-ibm-cloud-logs`, `deploy-arch-ibm-scc-workload-protection`) for teams expanding beyond the \$0 Quickstart.
- **Day-2 visibility:** Every resource is tagged with `env:<project_environment>` (and `ibm-project:<project_id>` when supplied), and the Studio's **Security & Management Posture** modal displays your active IBM Cloud Project environment and console link.
- **Deploy via Terraform CLI (`>= 1.9.0`):**

1. Review variables in [`solutions/quickstart/terraform.tfvars.example`](solutions/quickstart/terraform.tfvars.example) and [`solutions/quickstart/README.md`](solutions/quickstart/README.md).
2. Deploy with Terraform (`>= 1.9.0`):

```bash
cd solutions/quickstart
cp terraform.tfvars.example terraform.tfvars
# Set ibmcloud_api_key (and optional existing_*_crn if you already have Lite instances)
terraform init
terraform apply
```

3. Open the `studio_launch_url` output (one-time magic login link) or sign into `studio_url` with `admin_email` and `admin_initial_password`:

```bash
terraform output -raw studio_launch_url
```

---

## Documentation & Guides

- [Architecture Diagram & Flows](reference-architectures/enterprise-vibes-architecture.md)
- [Catalog Overview & Listing Copy](docs/catalog-listing/partner-center-listing.md)
- [Pricing & Free-Tier Guide](docs/catalog-listing/pricing-and-free-tier.md)
- [Security Design & Guardrails](docs/catalog-listing/security-and-compliance.md)
- [Catalog Publishing Runbook](docs/catalog-listing/isv-publishing-runbook.md)
