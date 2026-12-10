# ISV Public Catalog Publishing Runbook — Enterprise Vibes

Follow these steps to take **Enterprise Vibes** from this repository to a published **IBM Cloud Public Catalog** Deployable Architecture via **Partner Center**.

---

## 1. Prerequisites

- **IBM Cloud Pay-As-You-Go or Subscription Account** registered with **IBM PartnerWorld / Partner Plus**.
- **IAM Permissions:** Administrator/Editor on **Catalog Management**, Manager on **Schematics**, Editor on **IBM Cloud Projects**, and Partner Center product editor access.
- **Public GitHub Release & Container Image:**
  - Push this repository to your GitHub org (e.g., `https://github.com/<your-org>/enterprise-vibes`).
  - Update URLs in `ibm_catalog.json` (`offering_docs_url`, `offering_icon_url`, `architecture.diagrams[].diagram.url`, `source_repo_url`, and `app_image_reference`) to match your GitHub/GHCR namespace.
  - Create a semantic version git tag (e.g., `v1.0.0`). The included `.github/workflows/ci.yml` automatically builds and pushes the hardened `node:22-alpine` image to `ghcr.io/<your-org>/enterprise-vibes:latest` and `:v1.0.0`.

---

## 2. Onboard & Validate in a Private Catalog

1. In the IBM Cloud Console, go to **Manage → Catalogs → Private catalogs** and create or select your ISV staging catalog.
2. Click **Add → Deployable architecture → Terraform**.
3. Enter your repository tarball URL from the `v1.0.0` GitHub Release (e.g., `https://github.com/<your-org>/enterprise-vibes/archive/refs/tags/v1.0.0.tar.gz`).
4. IBM Cloud reads `ibm_catalog.json` automatically, populating:
   - The `quickstart` flavor (`solutions/quickstart`)
   - The Carbon SVG diagram (`reference-architectures/enterprise-vibes-architecture.svg`)
   - All 20 variables—with **14 advanced inputs hidden (`"hidden": true`)** and smart defaults prefilled (`region = us-south`, `prefix = evibes`, `public_hosted_site = true`, `enable_watsonx_ai = true`) for **one-click deployment through IBM Cloud Projects**.
5. Run **Validate** inside the Private Catalog version tab (or run `tests/pr_test.go` via Schematics) and confirm deploy + verify + destroy passes cleanly.

---

## 3. Submit to Partner Center & Publish Globally

1. Open **Partner Center → My products → Create product** (or import from your Private Catalog).
2. Copy metadata, descriptions, categories, and support/privacy statements from [`partner-center-listing.md`](partner-center-listing.md).
3. Link your validated Private Catalog Deployable Architecture version (`1.0.0`) under **Software / Deployable architecture**.
4. Review the **Onboarding checklist**:
   - Confirm architecture diagram renders clearly in the Catalog preview.
   - Confirm pricing/free-tier notes from [`pricing-and-free-tier.md`](pricing-and-free-tier.md) are documented.
   - Confirm security posture details from [`security-and-compliance.md`](security-and-compliance.md) are attached if requested during IBM security review.
5. Click **Request approval**. Once IBM Cloud approves the submission, click **Publish to catalog** to go live in the **IBM Cloud Public Catalog**.

---

## 4. Verifying One-Click IBM Cloud Projects Experience

After publishing to your Private or Public Catalog:
1. Click **Add to project** on the **Enterprise Vibes** catalog tile.
2. Verify that only 7 clean inputs appear (all optional / prefilled with smart defaults: `ibmcloud_api_key`, `region`, `prefix`, `admin_email`, `public_hosted_site`, `enable_watsonx_ai`, and the optional `initial_html` HTML/CSS box).
3. Click **Validate** → **Deploy** without typing any configuration (or paste custom HTML/CSS into `initial_html` to see it live on first load).
4. Once deployment finishes, click the sensitive `studio_launch_url` output to open Enterprise Vibes immediately.
