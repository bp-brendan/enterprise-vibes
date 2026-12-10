# Enterprise Vibes — Reference Architecture

![Enterprise Vibes IBM Cloud Architecture](enterprise-vibes-architecture.svg)

## Carbon Design System Alignment

This diagram follows the **IBM Design Language** and **Carbon Design System** technical architecture guidelines:

- **Typography:** `IBM Plex Sans` for titles, labels, and descriptions; `IBM Plex Mono` for endpoints, bucket paths, and identifiers.
- **Neutral Layering:** Outer white `#ffffff` canvas, Carbon Gray 10 `#f4f4f4` platform containers, `#ffffff` service cards, and Gray 30 `#c6c6c6` / Gray 20 `#e0e0e0` structural hairlines.
- **Semantic IBM Cloud Accents:**
  - **Blue 60 (`#0f62fe`)** — Compute & Primary Studio Edge (Code Engine & User Browser).
  - **Red 60 (`#da1e28`)** — Security, Identity & Governance (App ID, IAM Trusted Profiles, Context-Based Restrictions).
  - **Teal 60 (`#007d79`)** — Data Persistence & Static Delivery (Cloud Object Storage & `/site/*`).
  - **Purple 60 (`#8a3ffc`)** — Foundation AI (IBM watsonx.ai Runtime + Studio).
- **Line Semantics:** Solid connectors denote synchronous HTTPS/REST data flows; dashed connectors denote IAM/OIDC control plane exchanges, CBR network enforcement, and optional components.

---

## Numbered Architecture Flows

1. **Studio Editing & Bundle Upload (`/studio`, `/api/site/*`):** The deploying user accesses the Carbon-styled Vibe Studio via the one-time `studio_launch_url` (or App ID OIDC sign-in), drags and drops a `.html` file or `.zip` static bundle, edits files live in the split-pane editor, previews inside a sandboxed `<iframe sandbox="allow-scripts allow-forms">`, and exports `.html` or `.zip`.
2. **Hosted Static Delivery (`/site/*`):** Public visitors (or authenticated users if `public_hosted_site = false`) load the live hosted application directly from Code Engine with strict `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, and validated MIME types.
3. **Single-User OIDC Authentication (`IBM Cloud App ID Lite`):** Unauthenticated `/studio` requests initiate an OIDC Authorization Code + PKCE handshake with IBM Cloud App ID. Cloud Directory self-signup is disabled (`signup_enabled = false`), and only the deploying user provisioned by Terraform is authorized.
4. **Zero-Secret IAM Trusted Profile Exchange (`cr_type = "CE"`):** Code Engine mounts a short-lived Compute Resource Token at `/var/run/secrets/codeengine.cloud.ibm.com/compute-resource-token/token`. The app exchanges this JWT at `https://iam.cloud.ibm.com/identity/token` for an IAM bearer token scoped to the `enterprise-vibes` Trusted Profile — eliminating long-lived IBM Cloud API keys.
5. **Versioned Persistence (`IBM Cloud Object Storage Lite`):** Active site files (`live/*`), up to 15 historical snapshots (`versions/*`), bootstrap consumption state (`_meta/bootstrap.json`), and monthly watsonx.ai token usage (`_meta/usage-YYYY-MM.json`) are stored in a regional COS bucket protected by a **Context-Based Restrictions (CBR)** rule allowing `serviceRef = codeengine` (plus optional `allowed_admin_ips`).
6. **In-Browser Vibe Coding (`IBM watsonx.ai Lite + Studio Free`):** Prompts from the Studio AI sidebar are forwarded server-side to `POST https://{region}.ml.cloud.ibm.com/ml/v1/text/chat?version=2025-02-11` using `ibm/granite-3-3-8b-instruct` (or selectable Granite models) within the **300,000 tokens/month** Lite allowance.
