# DevSecOps pipelines add-on (paid)

> **This add-on costs money.** Enterprise Vibes Clubhouse itself stays \$0, but while this add-on is deployed IBM bills your account for the services it uses: roughly **\$40 to \$420 a month** for one owner (details below). It is optional and off by default, offered on the **Carbon** and **Internal Tools** flavors only, never on Quickstart. Undeploy it to stop the charges.

## What you get

IBM's own **DevSecOps Application Lifecycle Management** deployable architecture (flavor *Deploy to Code Engine*), set up for the repository you name: your Vibes site, or an app you built next to it.

- **Every push is built and checked.** The CI toolchain builds your repository's `Dockerfile` and scans the code, its dependencies and the image for vulnerabilities, leaked secrets and code issues. It then deploys a test copy to its own Code Engine project.
- **Releases come with evidence.** The CD toolchain promotes a passing build to a production Code Engine project. It records a change request and keeps the evidence in an Object Storage bucket.
- **What's running keeps being checked.** The CC (continuous compliance) toolchain re-scans on a schedule and opens issues for new findings.

The pipelines deploy your repository as its own Code Engine app, next to the Clubhouse; they don't publish into the Clubhouse studio. To publish the same repository to the Clubhouse as well, keep using **Connect a repo** ([deploy-from-repo.md](deploy-from-repo.md)).

## What it costs

Prices are IBM's public US list prices from the IBM Cloud Global Catalog, checked on 2026-12-11. The cost estimate in IBM Cloud Projects is the current word for your account.

| Service | Plan | What it costs | Why it's there |
| --- | --- | --- | --- |
| Continuous Delivery | Professional | **\$38.10 per authorized user a month**; no separate pipeline-minute charge | Runs the three toolchains. The free Lite plan allows 500 pipeline steps a month per resource group and suspends the service past that; DevSecOps pipelines use 30 to 60 steps a run, so Lite runs out within days |
| Secrets Manager | Standard | **\$324 an instance a month**, plus about \$0.22 a secret | Holds the pipeline's API key, Git token and signing key. The architecture uses an **existing** instance; if you already pay for one, only the secrets are extra. A free 30-day trial plan exists (one per account) |
| Cloud Object Storage | Standard | About \$0.03 a GB a month, plus requests | Evidence bucket; a few GB costs cents |
| Container Registry | Standard | First 0.5 GB stored and 5 GB pulled a month free; then \$0.10 a GB stored, \$0.086 a GB pulled | Your built images |
| Code Engine | Pay-as-you-go | Free up to 100,000 vCPU-seconds, 200,000 GB-seconds and 100,000 requests a month | CI and CD test apps (0.25 vCPU, 0.5 GB, scale to zero) |
| Key Protect (optional) | Standard | \$1.09 a key version a month; no free keys since 2025 | Only if you encrypt the bucket or Secrets Manager with your own keys |
| Event Notifications (optional) | Standard | About \$1.08 per million events | Only if you turn on pipeline notifications |
| Security and Compliance Center (optional, off by default) | Standard | Billed per evaluation; we could not read the unit price without signing in | Only if you set `scc_enable_scc = true` on IBM's configuration |

**Estimate for one owner running 20 to 60 pipeline runs a month:**

- **About \$40 to \$45 a month** if you already have a Secrets Manager instance: Continuous Delivery Professional, plus a few secrets, storage and registry.
- **About \$365 to \$370 a month** with a new Secrets Manager Standard instance for this alone.
- **About \$370 to \$415 a month, plus Security and Compliance Center evaluations**, with Key Protect, Event Notifications and SCC turned on.

These figures assume:

- one Continuous Delivery authorized user (a Git bot token can count as a second);
- small images and small apps that stay inside Code Engine's free tier;
- no discounts or credits.

Code Risk Analyzer, one of the scanners, is scheduled by IBM to be discontinued on 12 February 2027.

## Before you start

- A **Pay-As-You-Go or Subscription** account where you can create the services above.
- A repository with a `Dockerfile` at its root. For a static Vibes site (for example an **Export ZIP** unpacked into a repo), two lines are enough:

  ```dockerfile
  FROM nginxinc/nginx-unprivileged:alpine
  COPY . /usr/share/nginx/html
  ```

  It listens on 8080, the port the pipelines expect.
- A **Secrets Manager** instance and an **Object Storage bucket** for evidence. If you have neither, IBM's *DevSecOps Solution For Apps* stack in the catalog creates them along with the toolchains.
- A **Container Registry namespace** name that is free in your region.

## Turn it on

1. In IBM Cloud Projects, open your Clubhouse configuration (Carbon or Internal Tools) and go to its **add-ons**. Turn on **DevSecOps pipelines (paid)**. Your Clubhouse prefix and region are filled in. Or deploy *Enterprise Vibes Clubhouse: DevSecOps pipelines (paid)* on its own from the catalog.
2. Fill in the add-on's two required inputs:
   - **Repository to build and deploy** (`app_repo_url`), for example `https://github.com/you/my-vibes-site`. The branch defaults to `main`.
   - **Container Registry namespace** (`registry_namespace`).
3. Open the **DevSecOps Application Lifecycle Management** configuration that the add-on brings in, and fill in IBM's required inputs: the Secrets Manager name, region, resource group and secret group (`sm_*`), and the evidence bucket (`cos_bucket_name`, `cos_endpoint`, `cos_api_key_secret_name`). Its own guide explains every input: <https://cloud.ibm.com/docs/devsecops-alm>.
4. **Validate**, check the cost estimate, then **Deploy**. When GitHub asks, authorize IBM Continuous Delivery to read the repository.
5. Open the `next_step_primary_url` output (the CI toolchain) and run its manual trigger once, or push to your branch.

The add-on adds two Code Engine projects (`<prefix>-vibes-ci` and `<prefix>-vibes-cd`) on top of the Clubhouse's one. Your account allows 20.

## Turn it off

Undeploy the add-on in Projects; that stops the charges for everything it created. If you added it from the Clubhouse, undeploy it **before** the Clubhouse deployment. A Secrets Manager instance or bucket that existed before is left alone. Delete it yourself if nothing else uses it.

Deleted Code Engine projects stay restorable for 7 days and count toward the 20-project quota meanwhile. To free the slots at once, run `ibmcloud resource reclamations`, then `ibmcloud resource reclamation-delete <id>` for each project.

## Sources

- IBM Cloud Global Catalog pricing API, `https://globalcatalog.cloud.ibm.com/api/v1/<plan or deployment>/pricing`: Continuous Delivery Professional (`fbb42a0c-ccbe-1bbc-21fe-01268f26952f`), Secrets Manager Standard (`7713c3a8-3be8-4a9a-81bb-ee822fcaac3d`), Key Protect (`eedd3585-90c6-4c8f-be3d-062069e99fc3:us-south`), Event Notifications Standard (`79abfa41-d235-4f66-b7c0-bd9454b7765d`), Cloud Object Storage Standard (`744bfc56-d12c-4866-88d5-dac9139e0e5d`), Container Registry (`public.bluemix.container.registry.standard`), Code Engine (`814fb158-af9c-4d3c-a06b-c7da42392845`).
- Continuous Delivery plan limits: <https://cloud.ibm.com/docs/ContinuousDelivery?topic=ContinuousDelivery-limitations_usage>
- Secrets Manager pricing and trial: <https://cloud.ibm.com/docs/secrets-manager?topic=secrets-manager-pricing>
- Key Protect pricing: <https://cloud.ibm.com/docs/key-protect?topic=key-protect-pricing-plan>
- Container Registry quotas: <https://cloud.ibm.com/docs/Registry?topic=Registry-registry_overview>
- Code Engine pricing: <https://cloud.ibm.com/docs/codeengine?topic=codeengine-pricing>
- IBM's architecture: <https://github.com/terraform-ibm-modules/terraform-ibm-devsecops-alm> and <https://cloud.ibm.com/docs/devsecops-alm>
