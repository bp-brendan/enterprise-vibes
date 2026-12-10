# Security Design & Guardrails — Enterprise Vibes Clubhouse

How **Enterprise Vibes Clubhouse** locks your personal vibe-coding studio to you alone and demonstrates real-world, zero-secret IBM Cloud security patterns at **\$0/month**.

---

## 1. Zero-Secret Workload Identity (IAM Trusted Profiles)

- **Mechanism:** `ibm_code_engine_app.studio` enables `run_compute_resource_token_enabled = true`.
- Code Engine automatically mounts a short-lived signed JWT at `/var/run/secrets/codeengine.cloud.ibm.com/compute-resource-token/token`.
- `app/src/iam.js` exchanges that token with `https://iam.cloud.ibm.com/identity/token` using `grant_type=urn:ibm:params:oauth:grant-type:cr-token` and `profile_id = TRUSTED_PROFILE_ID`.
- The linked Trusted Profile (`ibm_iam_trusted_profile_link` with `cr_type = "CE"` and `component_type = "application"`) holds least-privilege policies scoped strictly to:
  - `cloud-object-storage`: `Content Reader`, `Object Writer` on the single provisioned COS instance (least-privilege bucket object listing, reading, writing, and deletion — no bucket create/delete).
  - `pm-20` (watsonx.ai Runtime): `Viewer`, `Editor` on the single provisioned runtime instance.
- **Result:** Zero static IBM Cloud API keys are stored in Code Engine secrets or environment variables.

---

## 2. Automatic Single-User Authentication (Pre-Themed App ID + One-Time Magic Launch)

- Terraform decodes the deploying caller's IAM token (`data.ibm_iam_auth_token.deployer`) to extract their email address (overridable via `admin_email`).
- `ibm_appid_idp_cloud_directory` sets `signup_enabled = false` so arbitrary internet users **cannot** register accounts.
- `ibm_appid_theme_color` (`header_color = "#161616"`), `ibm_appid_theme_text`, and `terraform_data.appid_theme_logo` (`320×320` PNG uploaded via `/management/v4/{tenantId}/config/ui/media?mediaType=logo`) pre-theme the App ID login UI to match Enterprise Vibes Clubhouse automatically.
- Terraform creates only **one** `CONFIRMED` App ID user (`ibm_appid_cloud_directory_user`) and registers `${endpoint}/auth/callback` for **OIDC Authorization Code + PKCE**.
- For frictionless first launch, Terraform creates a high-entropy 40-character `BOOTSTRAP_TOKEN` stored inside a Code Engine Secret (`ibm_code_engine_secret`) and outputs a sensitive `studio_launch_url`.
- Visiting `/auth/bootstrap?token=...`:
  1. Verifies the token with `crypto.timingSafeEqual`.
  2. Persists `{ consumed: true }` to `_meta/bootstrap.json` in Cloud Object Storage so the link **cannot be replayed** across container restarts or multiple replicas.
  3. Issues an HMAC-SHA256 signed, `HttpOnly; SameSite=Lax; Secure` session cookie (`ev_session`).

---

## 3. Network Guardrails (Context-Based Restrictions)

- `ibm_cbr_zone.code_engine_and_admin` creates a network zone containing a `serviceRef` pointing to the deployed Code Engine project (`service_name = "codeengine"`, `service_instance = project_id`), plus any optional `allowed_admin_ips`.
- `ibm_cbr_rule.cos_guard` scopes access to the target `cloud-object-storage` instance.
- Default `cbr_enforcement_mode = "report"` lets users inspect CBR telemetry safely before switching to `"enabled"` (hard block).

---

## 4. Application, Container & Upload Hardening

- **Zero External npm Dependencies:** `app/package.json` has zero runtime dependencies — eliminating third-party npm supply-chain CVEs and keeping `node:22-alpine` Vulnerability Advisor scans clean.
- **Non-Root Container Execution:** `Dockerfile` runs as `USER 1000` and Terraform sets `run_as_user = 1000`.
- **Zip-Slip & Payload Validation (`app/src/zip.js`):** Rejects `..` traversal, leading `/`, Windows backslashes, dotfiles, symlinks, encrypted entries, >100 files, >15 MB uncompressed payloads, and non-web file extensions.
- **XSS & Origin Isolation:**
  - `/studio` sends `X-Frame-Options: DENY` and a strict CSP (`script-src 'self'`, zero inline scripts).
  - Studio previews user HTML inside `<iframe sandbox="allow-scripts allow-forms">` (omitting `allow-same-origin` so previewed scripts cannot read Studio cookies or call Studio APIs).
  - `/site/*` sends `X-Content-Type-Options: nosniff` and an isolated site CSP.
- **Server-Side AI Proxy:** All watsonx.ai calls execute server-side in `app/src/watsonx.js` using the Trusted Profile token and enforce the monthly `300,000` token Lite cap.

---

## 5. Opt-In AI Agent Tokens & MCP Least Privilege

- **Disabled by Default:** Fresh deployments have `0` active agent tokens. External API/MCP authentication via Bearer tokens activates only when the authenticated owner explicitly mints a token inside **Studio → Agent Connect**.
- **Hashed Storage & Expiry:** Plaintext `ev_agent_...` tokens are displayed once on creation and stored solely as **SHA-256 digests** (`_meta/agent-tokens.json` in COS), verified with `crypto.timingSafeEqual`, capped at **5 active tokens**, time-limited (7, 30, or 90 days), and revocable in one click.
- **Strict Privilege Separation:** Bearer agent tokens can inspect/edit/upload/restore hosted static site files and read security posture (`/api/site*`, `/api/agent-guide`, `/api/posture`, `POST /api/mcp`), but receive `403 Forbidden` on token management (`/api/agent/tokens*`) and watsonx.ai quota consumption (`POST /api/vibe`).
