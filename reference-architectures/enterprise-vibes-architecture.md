# Enterprise Vibes Clubhouse — Reference Architecture

![Enterprise Vibes Clubhouse IBM Cloud Architecture](enterprise-vibes-architecture.svg)

## Carbon Design System Alignment

This diagram follows the **IBM Design Language** and **Carbon Design System** technical architecture guidelines:

- **Typography:** `IBM Plex Sans` for titles, labels, and descriptions; `IBM Plex Mono` for endpoints, bucket paths, and identifiers.
- **Neutral Layering:** Outer white `#ffffff` canvas, Carbon Gray 10 `#f4f4f4` platform containers, `#ffffff` service cards, and Gray 30 `#c6c6c6` / Gray 20 `#e0e0e0` structural hairlines.
- **Semantic IBM Cloud Accents:**
  - **Blue 60 (`#0f62fe`)** — Management Plane (IBM Cloud Projects), Compute (Code Engine), and User Browser.
  - **Red 60 (`#da1e28`)** — Security, Identity & Governance (App ID, IAM Trusted Profiles, Context-Based Restrictions).
  - **Teal 60 (`#007d79`)** — Data Persistence & Static Delivery (Cloud Object Storage & `/site/*`).
  - **Purple 60 (`#8a3ffc`)** — Foundation AI (IBM watsonx.ai Runtime + Studio).

---

## IBM Cloud Projects as the Management Plane

**IBM Cloud Projects** serves as the single control plane for Day-0 deployment and Day-2 operations:

- **Smart Defaults & Hidden Complexity:** `ibm_catalog.json` pre-populates `region`, `prefix`, `project_environment`, `public_hosted_site`, and `enable_watsonx_ai`, exposes an optional `initial_html` box, and hides 16 advanced parameters (`"hidden": true`).
- **Schematics Validation & Cost Estimate:** Before provisioning, IBM Cloud Projects runs a Terraform plan check and presents the **\$0/month** resource cost breakdown.
- **Keyless Project Auth:** Supports authenticating the Project configuration with an IAM Trusted Profile (including cross-account spoke deployments) and configurable `provider_visibility`.
- **Governance Tags & Drift Detection:** Every provisioned resource is tagged with `env:<project_environment>` and optional `ibm-project:<project_id>` for daily drift detection and zero-downtime Day-2 updates.

---

## Numbered Architecture Flows

1. **One-Click Deploy (`IBM Cloud Projects`):** The operator adds Enterprise Vibes from the catalog to a Project, optionally pastes HTML/CSS into `initial_html`, and clicks **Validate → Deploy**.
2. **Provisioning (`Schematics`):** Projects executes `solutions/quickstart`, validates inputs, provisions the \$0 stack, and outputs `studio_launch_url` and `project_console_url`.
3. **Studio Editing & Bundle Upload (`/studio`, `/api/site/*`):** The deploying user opens the Carbon-styled Vibe Studio via `studio_launch_url` (or App ID OIDC), sees their `initial_html` (or starter page) immediately, drags/drops `.html` or `.zip` bundles, edits live, previews in `<iframe sandbox="allow-scripts allow-forms">`, and exports `.html` or `.zip`.
4. **Hosted Static Delivery (`/site/*`):** Visitors load the live hosted site with strict `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, and validated MIME types.
5. **Single-User OIDC & Zero-Secret IAM (`App ID Graduated Tier` + `Trusted Profile`):** App ID (free for the first 1,000 events & 1,000 users/month) locks `/studio` to the single deploying user (`signup_enabled = false`), while Code Engine exchanges its mounted Compute Resource Token at `https://iam.cloud.ibm.com/identity/token` for scoped COS and watsonx.ai bearer tokens.
6. **Versioned Persistence (`COS Lite` + `CBR`):** Live files (`live/*`), up to 15 rollback snapshots (`versions/*`), bootstrap state, and token usage are stored in Cloud Object Storage protected by a Context-Based Restrictions rule (`serviceRef = codeengine`).
7. **In-Browser Vibe Coding (`watsonx.ai Lite`):** Studio prompts proxy server-side to `POST https://{region}.ml.cloud.ibm.com/ml/v1/text/chat?version=2025-02-11` with Granite models inside the **300,000 tokens/month** Lite allowance.
