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
| Your sign-in, and invited colleagues' (passkeys) | Built into the studio | None | Free: no extra service | Nothing to exceed |
| Company SSO, Google or passwords (only with `signin_method = "app-id"`, an `sso_idp_*` input or your own App ID instance) | App ID | `graduated-tier` | Until December 31, 2026: first 1,000 authentication events and first 1,000 authorized users each month | From January 1, 2027 IBM charges US\$100 a month per App ID instance (graduated tier). Advanced security events (MFA, runtime activity, advanced password policy) cost extra; this deployment turns MFA on only with `owner_mfa = true` |
| Saved data for your tools (only with `enable_vibes_data = true`, on by default in the Internal Tools flavor) | Cloudant | `lite` | 1 GB of data; throughput fixed at 20 reads, 10 writes and 5 global queries per second; documents up to 1 MB (the studio caps them at 64 KB) | Lite does not bill: past 1 GB writes are refused, and past the throughput limits requests get "too many requests" (the tools show "slow down"). `cloudant_plan = "standard"` is paid, provisioned throughput |
| No stored keys, network rule | IAM Trusted Profiles, Context-Based Restrictions | Platform features | No charge | No charge |

**Why passkeys are the default:** From January 1, 2027 IBM charges US\$100 a month per App ID instance (graduated tier). A passkey (Face ID, Touch ID, security key or device PIN) needs no service at all, so a studio stays at \$0. App ID is there for what needs it: company SSO, Google and passwords.

**Inviting colleagues (Internal Tools):** costs nothing with passkeys, up to the studio's limit of 200 people.

**Company sign-in (SAML SSO):** needs App ID. From January 1, 2027 IBM charges US\$100 a month per App ID instance (graduated tier). IBM's App ID pricing lists its paid advanced security features as MFA, runtime activity tracking and password policy management; SAML is not among them.

**How far Cloudant Lite goes:** 1 GB holds hundreds of thousands of small form submissions or tracker items. The fixed throughput (10 writes a second for the whole database) suits a team-sized tool; a busy form used by hundreds of people at the same minute will see "slow down" errors. The studio also limits each person to 30 writes and 120 reads a minute.

**Rough sense of scale:** at the app sizes used (studio 0.25 vCPU / 0.5 GB, site 0.125 vCPU / 0.25 GB), the monthly Code Engine allowance covers many hours of active use. Idle time costs nothing because both apps scale to zero.

## Things that are not free, and stay off

- **Key Protect** and other paid security services are not used. Secrets live in a Code Engine secret; apps authenticate with trusted profiles instead of keys.
- **Logging and monitoring add-ons** are not included. If you add them to your account yourself, they bill on their own plans.
- **Container Registry** is not used; the image comes from GitHub Container Registry.
- **DevSecOps pipelines add-on (paid, not offered yet).** A separate product in this repository; no Clubhouse flavor includes or offers it until it is listed. It deploys IBM's DevSecOps Application Lifecycle Management toolchains, which use Continuous Delivery Professional, Secrets Manager, an evidence bucket, Container Registry and Code Engine: roughly \$40 to \$420 a month. See [devsecops-addon.md](../devsecops-addon.md).

## One Lite instance per account

IBM allows **one Lite instance per account** of Cloud Object Storage, watsonx.ai Runtime and Cloudant (and one free watsonx.ai Studio). If you already have them:

- **Automatic (default):** `auto_reuse_lite_instances = true` finds them and adds a bucket, a project, or (with Vibes Data) a Cloudant database. The deployment that reuses an instance never changes or deletes it. The deployment that **created** it does delete it on undeploy, with everything other deployments keep in it; see [Undeploy](../undeploy.md).
- **Explicit:** set `existing_cos_instance_crn`, `existing_watsonx_ai_runtime_crn` + `existing_watsonx_ai_project_id`, `existing_cloudant_instance_crn`, or `existing_appid_instance_crn` in the configuration's hidden inputs.
- **Skip AI:** `enable_watsonx_ai = false` still gives you hosting, sharing, versions and agent access.

## Lite instances can be deleted

**IBM deletes Lite service instances after 30 days without development activity.** That includes the storage instance holding your site and, with Vibes Data, the Cloudant instance holding your tools' data. Use **Export ZIP** in the studio regularly: it contains the site and, when Vibes Data is on, a `_vibes/data.json` backup of every collection. Uploading the ZIP restores the site; **Data → Restore** in the studio restores the data from the same ZIP. For storage that is never reclaimed, use `cos_plan = "standard"` and `cloudant_plan = "standard"`.

## Summary for a budget owner

- It runs in your own IBM Cloud account on free plans, and the IBM Cloud services it uses stay under your existing IBM Cloud terms.
- \$0 estimated with defaults (including the Internal Tools flavor); the only way to be billed is to exceed the Code Engine free allowance, to choose App ID sign-in, or to choose a paid plan or add-on. Lite plans (Object Storage, Cloudant, watsonx.ai) stop at their limits instead of billing.
- Tear down any time from IBM Cloud Projects.

## Sources

- App ID price from January 1, 2027: IBM's notice to App ID customers.
- Code Engine free tier: <https://www.ibm.com/products/code-engine> and <https://cloud.ibm.com/codeengine/overview#pricing>
- App ID plans: <https://cloud.ibm.com/catalog/services/app-id>
- Lite plan deletion after 30 days without development activity: <https://www.ibm.com/cloud/free>
- watsonx.ai Runtime plans: <https://cloud.ibm.com/catalog/services/watsonx-ai-runtime>
- Cloud Object Storage plans: <https://cloud.ibm.com/objectstorage/create>
- Cloudant Lite limits (1 GB; 20 reads/s, 10 writes/s, 5 global queries/s; 1 MB documents): IBM Cloud Global Catalog, service `cloudantnosqldb`, plan `cloudant-lite` (entry updated 2026-12-09): <https://globalcatalog.cloud.ibm.com/api/v1/cloudant/plan> and <https://cloud.ibm.com/catalog/services/cloudant>
