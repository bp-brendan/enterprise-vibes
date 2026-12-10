# Pricing & Free-Tier Breakdown — Enterprise Vibes Clubhouse

Enterprise Vibes Clubhouse is built so solo developers and vibe coders can run it at **\$0.00/month** while exploring real IBM Cloud security and AI integrations.

> **Account Requirement:** IBM Cloud **Code Engine** and **IBM Cloud Projects** require a **Pay-As-You-Go** (or Subscription) IBM Cloud account—Lite-only accounts cannot launch Code Engine. As long as your personal usage stays inside the monthly Always-Free / Lite allowances below, your monthly cost stays **\$0.00**.

---

## Monthly Free-Tier Allowance Matrix

| IBM Cloud Service | Plan Used | Monthly Free Allowance | Beyond-Free Behavior |
| :--- | :--- | :--- | :--- |
| **IBM Cloud Code Engine** | Standard (Always-Free Tier) | **100,000 vCPU-s**, **200,000 GB-s**, **100,000 HTTP requests** per month; scales to `0` when idle (`$0` idle cost) | Pay-as-you-go per-second above threshold (`~$0.00003431`/vCPU-s, `~$0.00000356`/GB-s, `~$0.538`/1M req) |
| **IBM Cloud Object Storage** | `lite` | **25 GB/month** storage (plenty for static sites & 15 snapshots) | Capped at Lite limits (or reuse an existing COS instance via `existing_cos_instance_crn`) |
| **IBM watsonx.ai Runtime (`pm-20`)** | `lite` | **300,000 tokens/month**, **20 CUH/month**, **2 req/sec** (resets 1st of month) | Requests stop at the Lite limit; Studio tracks usage with a live progress bar |
| **IBM watsonx.ai Studio (`data-science-experience`)** | `free-v1` | Free personal project workspace | Capped at free-tier limits |
| **IBM Cloud App ID** | `graduated-tier` | **1,000 monthly auth events & 1,000 users** free | \$0 within threshold; a single-user studio typically uses < 30 logins/month |
| **IAM & Trusted Profiles** | Core Platform | Unlimited, always **\$0** | \$0 |
| **Context-Based Restrictions (CBR)** | Core Platform | Unlimited zones & rules, always **\$0** | \$0 |
| **Container Registry + Vulnerability Advisor** *(Optional)* | `lite` | **500 MB** image storage, **5 GB** pull traffic/month + automatic CVE scans | Disabled by default (uses public GHCR image); opt in via `enable_build_from_source` |

---

## Why Paid Services Are Left Out by Default

- **No Key Protect fee:** Key Protect bills per active key version (~`\$1.00–\$1.26`/month), so Quickstart avoids it and uses zero-cost **IAM Trusted Profiles** + **App ID Graduated Tier** + **CBR**.
- **Optional paid add-ons stay OFF by default:** Composable Cloud Logs and Workload Protection catalog links exist if you ever want them later, but stay disabled so your default launch stays **\$0**.

---

## Quick Manager / Budget Sign-Off Summary

- **No PO or new vendor:** Runs right on your existing IBM Cloud account—there is no third-party license fee or SaaS subscription.
- **\$0/month default:** Code Engine scales to `0` at idle, App ID includes 1,000 free auth events/mo, COS Lite includes 25 GB, and watsonx.ai Lite caps at 300k free tokens/mo.
- **Same platform terms:** All underlying cloud resources stay inside your account under your existing IBM Cloud agreement and SLAs, with zero external telemetry.

---

## Already Have a Lite Service in Your Account?

IBM Cloud allows **one `lite` instance** per account of Cloud Object Storage, App ID, watsonx.ai Runtime, and watsonx.ai Studio. If you already created one for another project, you can reuse it directly by setting:
- `existing_cos_instance_crn`
- `existing_appid_instance_crn`
- `existing_watsonx_ai_project_id` + `existing_watsonx_ai_runtime_crn`
- Or set `enable_watsonx_ai = false` to deploy without watsonx.ai and still use drag-and-drop hosting + external MCP agents.
