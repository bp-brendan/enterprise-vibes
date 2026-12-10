# Enterprise Vibes — Quickstart Deployable Architecture

Provisions the full **\$0/month** Enterprise Vibes single-user vibe-coding studio and static web host on IBM Cloud using Always-Free and Lite service plans.

## What Gets Provisioned

1. **IBM Cloud Code Engine Project & App** (`scale_min_instances = 0`, non-root `UID 1000`, `run_compute_resource_token_enabled = true`).
2. **IBM Cloud Object Storage (`lite`)** + regional `smart` tier bucket (or reuses `existing_cos_instance_crn`).
3. **IBM watsonx.ai (`pm-20` `lite` + Studio `free-v1`)** via `terraform-ibm-modules/watsonx-ai/ibm` (300,000 tokens/month free; optional via `enable_watsonx_ai`).
4. **IBM Cloud App ID (`lite`)** with Cloud Directory (`signup_enabled = false`) and one auto-provisioned user matching the deployer's IAM token email.
5. **IAM Trusted Profile (`cr_type = "CE"`)** granting scoped COS and watsonx.ai access with zero static API keys.
6. **Context-Based Restrictions (CBR)** network zone (`serviceRef = codeengine`) and rule protecting COS (`report` mode by default).

## One-Click Deploy via IBM Cloud Projects

In `ibm_catalog.json`, 14 advanced inputs are prefilled with smart defaults and marked `"hidden": true` so deploying through **IBM Cloud Projects** requires **zero mandatory typing** — simply review defaults (`region = us-south`, `prefix = evibes`) and click **Deploy**.

After deployment finishes, open the sensitive `studio_launch_url` output for immediate one-click access, or sign into `studio_url` using `admin_email` and `admin_initial_password`.
