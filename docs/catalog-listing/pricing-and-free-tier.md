# Pricing & Free-Tier Breakdown — Enterprise Vibes

Enterprise Vibes is designed to run at **\$0.00/month** for single-user workloads while demonstrating production IBM Cloud security and AI integrations.

> **Important Account Prerequisite:** IBM Cloud **Code Engine** and **IBM Cloud Projects / Catalog** require a **Pay-As-You-Go** (or Subscription) IBM Cloud account. A **Lite-only** account cannot provision Code Engine. As long as usage remains within each service's monthly Always-Free or Lite allowance below, your monthly bill is **\$0.00**.

---

## Monthly Service Allowance Matrix

| IBM Cloud Service | Plan Used | Monthly Free Allowance | Overage / Beyond-Free Behavior |
| :--- | :--- | :--- | :--- |
| **IBM Cloud Code Engine** | Standard (Always-Free Tier) | **100,000 vCPU-s**, **200,000 GB-s**, **100,000 HTTP requests** per month; scales to `0` when idle (`$0` idle cost) | Pay-as-you-go per-second above threshold (`~$0.00003431`/vCPU-s, `~$0.00000356`/GB-s, `~$0.538`/1M req) |
| **IBM Cloud Object Storage** | `lite` | **25 GB/month** storage; 1 Lite instance per account | Capped at Lite limits (or reuse an existing Standard COS instance via `existing_cos_instance_crn`) |
| **IBM watsonx.ai Runtime (`pm-20`)** | `lite` | **300,000 tokens/month**, **20 CUH/month**, **2 req/sec** (resets 1st of month) | Requests rejected once monthly Lite cap is reached; Studio enforces a built-in token meter guard |
| **IBM watsonx.ai Studio (`data-science-experience`)** | `free-v1` | Free single-user project workspace | Capped at free-tier limits |
| **IBM Cloud App ID** | `graduated-tier` | **1,000 monthly auth events & 1,000 users** free | \$0 within free threshold; single-user usage is typically < 30 events/month |
| **IAM & Trusted Profiles** | Core Platform | Unlimited, always **\$0** | \$0 |
| **Context-Based Restrictions (CBR)** | Core Platform | Unlimited zones & rules, always **\$0** | \$0 |
| **Container Registry + Vulnerability Advisor** *(Optional)* | `lite` | **500 MB** image storage, **5 GB** pull traffic/month + automatic CVE scans | Push blocked above 500 MB unless upgraded or old images deleted |

---

## Why Key Protect & Security Compliance Center Are Excluded

- **IBM Key Protect** eliminated free key versions and bills per active key version (~`\$1.00–\$1.26`/key-version/month).
- **IBM Cloud Security & Compliance Center** operates on paid consumption tiers.
- To preserve a strict **\$0/month** Quickstart variation, Enterprise Vibes relies on platform-free **IAM Trusted Profiles**, **Context-Based Restrictions**, **App ID Graduated Tier** (free first 1,000 events/users/mo), and optional **ICR Lite Vulnerability Advisor**. (You can add a `standard` flavor later with Key Protect envelope encryption if targeting paid enterprise accounts.)

---

## Handling the "1 Lite Instance Per Account" Rule

IBM Cloud limits accounts to **one `lite` instance** each of Cloud Object Storage, App ID, watsonx.ai Runtime, and watsonx.ai Studio. If a customer already has one provisioned, the hidden inputs in `ibm_catalog.json` let them pass:
- `existing_cos_instance_crn`
- `existing_appid_instance_crn`
- `existing_watsonx_ai_project_id` + `existing_watsonx_ai_runtime_crn`
- Or set `enable_watsonx_ai = false` to deploy without watsonx.ai.
