# Enterprise Vibes Clubhouse — Quickstart Deployable Architecture

Launch your own **\$0/month** personal vibe-coding studio and static website host on IBM Cloud in one click—using Always-Free and Lite tiers only.

## What Gets Provisioned

1. **IBM Cloud Code Engine Project & App** (`scale_min_instances = 0`, non-root `UID 1000`, `run_compute_resource_token_enabled = true`).
2. **IBM Cloud Object Storage (`lite`)** + regional `smart` tier bucket (or reuses `existing_cos_instance_crn`).
3. **IBM watsonx.ai (`pm-20` `lite` + Studio `free-v1`)** via `terraform-ibm-modules/watsonx-ai/ibm` (300,000 tokens/month free; optional via `enable_watsonx_ai`).
4. **IBM Cloud App ID (`graduated-tier`, 1,000 free events/mo)** with Cloud Directory (`signup_enabled = false`) and one auto-provisioned user matching the deployer's IAM token email.
5. **IAM Trusted Profile (`cr_type = "CE"`, `component_type = "application"`)** granting scoped COS and watsonx.ai access with zero static API keys.
6. **Context-Based Restrictions (CBR)** network zone (`serviceRef = codeengine`) and rule protecting COS (`report` mode by default).

## IBM Cloud Projects Management Plane (One-Click Deploy & Day-2 Ops)

Enterprise Vibes is designed to be managed end-to-end through **IBM Cloud Projects** as its control and management plane:

- **Pre-Deploy Validation & Cost Estimate:** IBM Cloud Projects runs Schematics plan validation and displays the **\$0/month** cost breakdown before provisioning.
- **Keyless Project Auth:** Authenticate the Project configuration using an IAM Trusted Profile (or optional `ibmcloud_api_key`).
- **Smart Defaults & Clean Form:** `ibm_catalog.json` pre-populates defaults (`region = us-south`, `prefix = evibes`, `project_environment = production`, `public_hosted_site = true`, `enable_watsonx_ai = true`) and hides 16 advanced parameters (`"hidden": true`), plus an optional `initial_html` text box.
- **Drift Detection & Day-2 Lifecycle:** Provisioned resources carry `env:<project_environment>` and optional `ibm-project:<project_id>` tags for governance, daily drift checks, and seamless Day-2 configuration updates.
- **AI Agent Ready Out of the Box:** Outputs `agent_guide_url` (`/llms.txt`) and `mcp_endpoint_url` (`/api/mcp`), plus an **Agent Connect** modal in the Studio to download deployment-specific `AGENTS.md` context and mint optional revocable Bearer tokens for Cursor, Claude Code, Antigravity, Gemini CLI, or Codex.

After deployment finishes, open the sensitive `studio_launch_url` output for immediate one-click access, or sign into `studio_url` using `admin_email` and `admin_initial_password`.
