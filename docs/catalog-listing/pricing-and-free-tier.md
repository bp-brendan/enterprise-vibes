# Pricing and free tier: Enterprise Vibes Clubhouse

**With the default inputs, everything this deploys runs on IBM Cloud free plans, so the expected cost is \$0** as long as your usage stays inside the free allowances below. Enterprise Vibes Clubhouse itself has no licence fee.

> **You need a Pay-As-You-Go (or Subscription) account.** Code Engine is not available on Lite or trial accounts. Pay-As-You-Go means you would be billed if you went past a free allowance or chose a paid plan, so the table below says what happens at each limit.

Allowances are from IBM's public pages at the time of writing (see Sources). IBM can change them; the cost estimate in IBM Cloud Projects before you deploy is the current word for your account.

---

## What each part costs

| What it does for you | IBM Cloud service | Plan | Free allowance | Past the allowance |
| :--- | :--- | :--- | :--- | :--- |
| Runs the studio and the site (two apps, scale to zero) | Code Engine | Pay-as-you-go with free tier | 100,000 vCPU-seconds, 200,000 GB-seconds and 100,000 HTTP requests **per month** (IBM's Code Engine page) | Billed per use at Code Engine rates |
| Stores your site and 15 versions | Cloud Object Storage | `lite` | 25 GB | Lite has no overage; it stops at its limits. `cos_plan = "standard"` is pay-as-you-go instead (cents a month at this size) |
| AI assistant | watsonx.ai Runtime | `lite` | 300,000 tokens a month (shown on the studio's meter) | Lite does not bill; requests stop until the allowance resets. The studio also stops at 300,000 |
| AI project | watsonx.ai Studio | `free-v1` | Free | Free plan limits apply |
| Owner sign-in | App ID | `graduated-tier` | First 1,000 authentication events and first 1,000 authorized users free **each month** (IBM's App ID catalog page) | Billed per event / user. Advanced security events (MFA, runtime activity, advanced password policy) always cost; this deployment doesn't turn them on |
| No stored keys, network rule | IAM Trusted Profiles, Context-Based Restrictions | Platform features | No charge | No charge |

**Why App ID isn't on Lite:** the deployment uses App ID's `graduated-tier`, which has the free monthly allowance above. A one-owner studio uses a tiny fraction of it.

**Rough sense of scale:** at the app sizes used (studio 0.25 vCPU / 0.5 GB, site 0.125 vCPU / 0.25 GB), the monthly Code Engine allowance covers many hours of active use. Idle time costs nothing because both apps scale to zero.

## Things that are not free, and stay off

- **Key Protect** and other paid security services are not used. Secrets live in a Code Engine secret; apps authenticate with trusted profiles instead of keys.
- **Logging and monitoring add-ons** are not included. If you add them to your account yourself, they bill on their own plans.
- **Container Registry** is not used; the image comes from GitHub Container Registry.

## One Lite instance per account

IBM allows **one Lite instance per account** of Cloud Object Storage and watsonx.ai Runtime (and one free watsonx.ai Studio). If you already have them:

- **Automatic (default):** `auto_reuse_lite_instances = true` finds them and adds a bucket and a project. Your instances are never changed or deleted.
- **Explicit:** set `existing_cos_instance_crn`, `existing_watsonx_ai_runtime_crn` + `existing_watsonx_ai_project_id`, or `existing_appid_instance_crn` in the configuration's hidden inputs.
- **Skip AI:** `enable_watsonx_ai = false` still gives you hosting, sharing, versions and agent access.

## Lite instances can be deleted

**IBM deletes Lite service instances after 30 days without development activity.** That includes the storage instance holding your site. Use **Export ZIP** in the studio regularly; uploading the ZIP restores the site. For storage that is never reclaimed, use `cos_plan = "standard"`.

## Summary for a budget owner

- No purchase order, no new vendor: it runs in your existing IBM Cloud account under your existing IBM Cloud terms.
- \$0 estimated with defaults; the only way to be billed is to exceed the Code Engine or App ID free allowances, or to choose a paid plan or add-on.
- Tear down any time from IBM Cloud Projects.

## Sources

- Code Engine free tier: <https://www.ibm.com/products/code-engine> and <https://cloud.ibm.com/codeengine/overview#pricing>
- App ID plans: <https://cloud.ibm.com/catalog/services/app-id>
- Lite plan deletion after 30 days without development activity: <https://www.ibm.com/cloud/free>
- watsonx.ai Runtime plans: <https://cloud.ibm.com/catalog/services/watsonx-ai-runtime>
- Cloud Object Storage plans: <https://cloud.ibm.com/objectstorage/create>
