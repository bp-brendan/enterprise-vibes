# Publishing runbook: Enterprise Vibes Clubhouse v2.1.0

How a maintainer takes a release from this repo to a **Partner Center ISV listing** in the IBM Cloud catalog. (The Community Registry is not the release route.)

Order: GitHub release → public image → private catalog import and validation → `icat` check → Partner Center → IBM approval → publish.

---

## 0. Before you start

- An IBM Cloud **Pay-As-You-Go or Subscription** account enrolled as an IBM partner, with Partner Center access to create products.
- IAM in that account: Administrator/Editor on **Catalog Management**, Manager on **Schematics**, Editor on **Projects**, plus everything in `iam_permissions` of [`ibm_catalog.json`](../../ibm_catalog.json) (validation deploys the real stack).
- A free Lite slot for Cloud Object Storage and watsonx.ai in the validation account, or existing Lite instances (they are reused automatically).
- An IBM Cloud API key for the `icat` tool (step 4). Keep it out of the repo and shell history.
- `CHANGELOG.md`, `ibm_catalog.json` (`version`, `release_notes_url`) and `app_image_reference` all say **v2.1.0**.
- **Check `provider_name`** in `ibm_catalog.json`. It is currently the product name; Partner Center may require your registered company name. Change it before importing if so.

## 1. Tag the release and publish the image

1. Merge to `main` with CI green (app tests, manifest/Terraform parity for every flavor, SVG check, Terraform lint).
2. Create the GitHub release **`v2.1.0`** from `main`, with the CHANGELOG entry as the notes.
3. The release CI job builds the image and pushes **`ghcr.io/bp-brendan/enterprise-vibes:v2.1.0`**, and prints the image **digest** in the job summary. Copy the digest into the release notes so production users can pin `ghcr.io/bp-brendan/enterprise-vibes@sha256:<digest>`.
4. In GitHub → Packages → `enterprise-vibes` → Package settings, set visibility to **Public**. Code Engine pulls without registry credentials, so a private package makes every deploy fail.
5. Check it anonymously:

   ```bash
   docker logout ghcr.io
   docker pull ghcr.io/bp-brendan/enterprise-vibes:v2.1.0
   ```

## 2. Import into a private catalog

1. IBM Cloud console → **Manage → Catalogs → Private catalogs**: create or open a staging catalog.
2. **Add product → Deployable architecture**, source **Public repository**, and give the release tarball URL:
   `https://github.com/bp-brendan/enterprise-vibes/archive/refs/tags/v2.1.0.tar.gz`
3. Version `2.0.0`. Catalog Management reads `ibm_catalog.json` and creates **both flavors**:
   - **Quickstart** (`solutions/quickstart`)
   - **Carbon** (Quickstart with `design_system = "carbon"`)
4. For each flavor, check the configuration tab:
   - **Zero visible inputs** other than the reserved `ibmcloud_api_key` (supplied by the project's authentication, not typed). Everything else is hidden and prefilled; `region` defaults to `us-south`.
   - Outputs include `next_steps_text`, `next_step_primary_url`, and the sensitive `studio_launch_url` and `admin_initial_password`.
   - The architecture diagram and IAM permissions render.

## 3. Validate both flavors

For **each** flavor:

1. **Validate** (Catalog Management deploys it into a project or Schematics workspace in the validation account).
2. Confirm the cost estimate shows **\$0** with defaults.
3. After apply, open `next_step_primary_url`, reveal `studio_launch_url`, click **Continue to studio**, and check:
   - upload a ZIP, save, view **Versions**, **Export ZIP**;
   - **Share** → create a Site link and a Revibe link, open both in a private window, revoke one and confirm it stops within ~5 s;
   - Carbon flavor only: **New page from Carbon template**, save, see the Carbon check panel.
4. Destroy (or let validation clean up) so the Lite slots are freed for the other flavor.

Optional: run the live tests in [`tests/`](../../tests/README.md) (`go test -p 1 -parallel 1`), one at a time because of the one-Lite-per-account limit.

## 4. Run the catalog validator (`icat`)

Use IBM's [ibm_catalog_validator_tool](https://github.com/terraform-ibm-modules/ibm_catalog_validator_tool). It needs an IBM Cloud API key in `IBMCLOUD_API_KEY`. From a checkout of the release tag:

```bash
git clone --depth 1 https://github.com/terraform-ibm-modules/ibm_catalog_validator_tool.git /path/to/icat
python3 -m venv /path/to/icat-venv && /path/to/icat-venv/bin/pip install -e /path/to/icat
export IBMCLOUD_API_KEY=...        # do not commit or log it
/path/to/icat-venv/bin/icat init ibm_catalog.json
/path/to/icat-venv/bin/icat validate ibm_catalog.json
```

CI runs the same commands in the optional `icat` job when the `ICAT_IBMCLOUD_API_KEY` secret is set (it does not fail the build). Check the tool's README if its flags have changed. Fix every error before going to Partner Center; read the warnings too.

## 5. Partner Center

1. **Partner Center → My products → Add product**, type **Deployable architecture**.
2. Fill the listing from [`partner-center-listing.md`](partner-center-listing.md): name, short and long description, categories, keywords, support and privacy statements.
3. Link the **validated** private catalog version (both flavors).
4. Pricing: **Free** (the architecture adds no charge; services run on the customer's account and free plans by default). Attach [`pricing-and-free-tier.md`](pricing-and-free-tier.md).
5. Attach [`security-and-compliance.md`](security-and-compliance.md) for IBM's review. Don't claim certifications or Financial Services validation; the product has none.
6. Complete the onboarding checklist and click **Request approval**.

## 6. IBM approval and publish

IBM reviews the listing, the validation results and the security answers, and may ask for changes. When it is approved, click **Publish** to make it visible in the public catalog. Then:

- Install it once from the public catalog with a fresh account or project and repeat the step 3 checks.
- Delete validation deployments, staging projects and any local build output.

## Updating a published version

Never move the `v2.1.0` tag or overwrite the image tag. Ship fixes as a new tag (for example `v2.1.1`), update `app_image_reference`, `version` and `release_notes_url`, then repeat steps 1–6 for the new version.
