# ISV Public Catalog Publishing Runbook — Enterprise Vibes

Follow these steps to take **Enterprise Vibes** from this repository to a published **IBM Cloud Public Catalog** Deployable Architecture via **Partner Center**.

---

## 1. Prerequisites

- **IBM Cloud Pay-As-You-Go or Subscription Account** registered with **IBM PartnerWorld / Partner Plus**.
- **IAM Permissions:** Administrator/Editor on **Catalog Management**, Manager on **Schematics**, Editor on **IBM Cloud Projects**, and Partner Center product editor access.
1. Push this repository (`https://github.com/bp-brendan/enterprise-vibes`) and confirm GitHub Actions builds and pushes the hardened `node:22-alpine` image to `ghcr.io/bp-brendan/enterprise-vibes:latest`.
2. Verify in GitHub Packages that `enterprise-vibes` container visibility is set to **Public** so IBM Cloud Code Engine pulls the image without registry credentials.

---

## 2. Onboard & Validate in a Private Catalog

1. In the IBM Cloud Console, go to **Manage → Catalogs → Private catalogs** and create or select your ISV staging catalog.
2. Click **Add → Deployable architecture → Terraform**.
3. Enter your repository tarball URL from a GitHub Release (e.g., `https://github.com/bp-brendan/enterprise-vibes/archive/refs/tags/v1.1.0.tar.gz`).
4. IBM Cloud reads `ibm_catalog.json` automatically, populating:
   - The `quickstart` flavor (`solutions/quickstart`)
   - The Carbon SVG diagram (`reference-architectures/enterprise-vibes-architecture.svg`)
   - All 24 variables—with **16 advanced inputs hidden (`"hidden": true`)** and smart defaults prefilled (`region = us-south`, `prefix = evibes`, `project_environment = production`, `public_hosted_site = true`, `enable_watsonx_ai = true`) for **one-click deployment through IBM Cloud Projects**.
5. Run **Validate** inside the Private Catalog version tab (or run `tests/pr_test.go` via Schematics) and confirm deploy + verify + destroy passes cleanly.

---

## 3. Submit to Partner Center & Publish Globally

1. Open **Partner Center → My products → Create product** (or import from your Private Catalog).
2. Copy metadata, descriptions, categories, and support/privacy statements from [`partner-center-listing.md`](partner-center-listing.md).
3. Link your validated Private Catalog Deployable Architecture version under **Software / Deployable architecture**.
4. Review the **Onboarding checklist**:
   - Confirm architecture diagram renders clearly in the Catalog preview.
   - Confirm pricing/free-tier notes from [`pricing-and-free-tier.md`](pricing-and-free-tier.md) are documented.
   - Confirm security posture details from [`security-and-compliance.md`](security-and-compliance.md) are attached if requested during IBM security review.
5. Click **Request approval**. Once IBM Cloud approves the submission, click **Publish to catalog** to go live in the **IBM Cloud Public Catalog**.

---

## 4. Verifying One-Click IBM Cloud Projects Experience

After publishing to your Private or Public Catalog:
1. Click **Add to project** on the **Enterprise Vibes** catalog tile.
2. In Project **Authentication**, attach an IAM **Trusted Profile** (reserved `{ "key": "ibmcloud_api_key" }` injects temporary credentials automatically — no manual API key entry).
3. Verify the clean **Configuration** form (`Deployment Region`, auto-generated `Deployment Prefix`, `Environment`, `Public Shareable Site`, `Enable watsonx.ai Granite`, `Owner Email`, and the syntax-highlighted `Starter HTML / CSS` `code_editor`) while 16 advanced fields remain hidden and optional composable dependencies (`COS`, `Cloud Logs`, `Workload Protection`) are toggled off by default.
4. Click **Validate** (Schematics plan + `\$0/mo` cost estimate) → **Deploy**, then open `studio_launch_url` and `project_console_url`.
