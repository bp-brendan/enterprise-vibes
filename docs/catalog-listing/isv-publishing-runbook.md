# Publishing runbook: Enterprise Vibes Clubhouse

`vX.Y.Z` below is the version you are publishing.

How a maintainer takes a release from this repo to a **Partner Center ISV listing** in the IBM Cloud catalog. (The Community Registry is not the release route.)

Order: GitHub release → public image → private catalog import and validation → `icat` check → Partner Center → IBM approval → publish.

---

## 0. Before you start

- An IBM Cloud **Pay-As-You-Go or Subscription** account enrolled as an IBM partner, with Partner Center access to create products.
- IAM in that account: Administrator/Editor on **Catalog Management**, Manager on **Schematics**, Editor on **Projects**, plus everything in `iam_permissions` of [`ibm_catalog.json`](../../ibm_catalog.json) (validation deploys the real stack).
- A free Lite slot for Cloud Object Storage and watsonx.ai in the validation account, or existing Lite instances (they are reused automatically).
- An IBM Cloud API key for the `icat` tool (step 4). Keep it out of the repo and shell history.
- `CHANGELOG.md`, `solutions/quickstart/release.tf`, `ibm_catalog.json` (`release_notes_url`) and the image tags in the docs all say **vX.Y.Z** (`python3 ci/validate_catalog.py` checks them). `app_image_reference` stays empty: the image follows `release.tf`.
- **Check `provider_name`** in `ibm_catalog.json`. It is currently the product name; Partner Center may require your registered company name. Change it before importing if so.

## 1. Tag the release and publish the image

1. Merge to `main` with CI green (app tests, manifest/Terraform parity for every flavor, SVG check, Terraform lint).
2. Create the GitHub release **`vX.Y.Z`** from `main`, with the CHANGELOG entry as the notes.
3. The release CI job builds the image and pushes **`ghcr.io/bp-brendan/enterprise-vibes:vX.Y.Z`**, and prints the image **digest** in the job summary. Copy the digest into the release notes so production users can pin `ghcr.io/bp-brendan/enterprise-vibes@sha256:<digest>`.
4. In GitHub → Packages → `enterprise-vibes` → Package settings, set visibility to **Public**. Code Engine pulls without registry credentials, so a private package makes every deploy fail.
5. Check it anonymously:

   ```bash
   docker logout ghcr.io
   docker pull ghcr.io/bp-brendan/enterprise-vibes:vX.Y.Z
   ```

## 2. Import into a private catalog

1. IBM Cloud console → **Manage → Catalogs → Private catalogs**: create or open a staging catalog.
2. **Add product → Deployable architecture**, source **Public repository**, and give the release tarball URL:
   `https://github.com/bp-brendan/enterprise-vibes/archive/refs/tags/vX.Y.Z.tar.gz`
3. Version `2.0.0`. Catalog Management reads `ibm_catalog.json` and creates **both flavors**:
   - **Quickstart** (`solutions/quickstart`)
   - **Carbon** (Quickstart with `design_system = "carbon"`)
4. For each flavor, check the configuration tab:
   - **No inputs to fill in.** Quickstart shows none other than the reserved `ibmcloud_api_key` (supplied by the project's authentication, not typed); Carbon and Internal Tools also show the five optional `sso_*` inputs, empty. Everything else is hidden and prefilled; `region` defaults to `us-south`.
   - Outputs include `next_steps_text`, `next_step_primary_label` (**Open your studio**), `next_step_primary_url`, `studio_url`, `site_url`, and the sensitive `studio_launch_url` (no password output). Workplane flavors show `next_steps_text`, **Open Workplane** (`next_step_primary_url`), `workplane_url` and the sensitive `workplane_launch_url`. Projects shows the `next_step*` outputs as the deployment's next steps (the same output names terraform-ibm-modules DAs use); `hosted_site_url` remains as a deprecated alias (Clubhouse).
   - The architecture diagram and IAM permissions render.

## 3. Validate both flavors

For **each** flavor:

1. **Validate** (Catalog Management deploys it into a project or Schematics workspace in the validation account).
2. Confirm the cost estimate shows **\$0** with defaults.
3. After apply, open the `launch_link_page` output, choose **Show**, open the link it shows, click **Continue to studio**, and check:
   - **⋮ → Upload** a ZIP, make a change with the AI builder, view **⋮ → History**, **⋮ → Export → ZIP**;
   - **⋮ → Share** → create a Site link and a Revibe link, open both in a private window, revoke one and confirm it stops within ~5 s;
   - Carbon flavor only: **⋮ → Upload → New page from Carbon template**, see the Carbon check result.
4. Destroy (or let validation clean up) so the Lite slots are freed for the other flavor.

Optional: run the live tests in [`tests/`](../../tests/README.md) (`go test -p 1 -parallel 1`), one at a time because of the one-Lite-per-account limit.

## 4. Run the catalog validator (`icat`)

Use IBM's catalog validator (`icat`). Its source repository isn't publicly reachable, so work from the copy IBM gives you during partner onboarding, unpacked at `/path/to/icat`. It needs an IBM Cloud API key in `IBMCLOUD_API_KEY`. From a checkout of the release tag:

```bash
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

### 5b. Second product: Company SSO (SAML)

`ibm_catalog.json` has a second product, `enterprise-vibes-saml-sso` (flavor `saml`, `solutions/saml-sso`), with `dependency_version_2: true` and a **required** dependency on the main product. Its dependency block holds placeholders you must fill in **after** the main product exists in Partner Center:

| Field in `products[1].flavors[0].dependencies[0]` | Placeholder | Replace with |
| --- | --- | --- |
| `catalog_id` | `TODO-PARTNER-CENTER-CATALOG-ID` | The Catalog Management catalog ID that holds the main offering (Catalog Management → the product overview shows "Catalog ID"; not the Partner Center product address) |
| `id` | `TODO-PARTNER-CENTER-OFFERING-ID` | The offering ID of the main Enterprise Vibes Clubhouse product |

`name` (`enterprise-vibes`), `version` (`>=2.1.0`), `flavors` (`quickstart`, `carbon`, `internal-tools`) and `input_mapping` (`appid_tenant_id` → `appid_tenant_id`, `appid_region` → `region`) are already set. The CI parity check covers both products.

1. Onboard and validate the main product first (steps 2–5), so its offering ID exists.
2. Replace the two placeholders, commit, and tag a new release (never re-point an existing tag), or onboard the add-on from a commit that has the IDs.
3. In the staging private catalog, add the add-on as its own deployable architecture from the same tarball; set `signin_method = "app-id"` on the main configuration and deploy it (with passkeys there is no App ID instance, and the add-on's plan stops with a message that says so); then check that the dependency resolves and that `appid_tenant_id` and `region` are filled from it.
4. Validate it in the same project as a validated main deployment, with a test identity provider's metadata (any SAML IdP sandbox). Confirm the sign-in page shows the button and that a non-owner email is refused. Then undeploy the add-on **before** the main deployment.
5. Create its own Partner Center listing (pricing **Free**), linking the validated version.

### 5c. Third product: DevSecOps pipelines (paid add-on)

`ibm_catalog.json` has a third product, `enterprise-vibes-devsecops` (flavor `code-engine`, `solutions/devsecops-addon`). It has a **required** dependency on IBM's `deploy-arch-ibm-devsecops-alm` (flavor `devsecopsce`; catalog `1082e7d2-5e2f-0a11-a3bc-f88a8e1931fc`, offering `e1c16cac-7ea8-413f-a819-67e3a3251e44-global`, read from Catalog Management's public API on 2026-12-11). No Clubhouse flavor offers it until it is listed: `ci/validate_catalog.py` refuses placeholder offering IDs, and never allows it on Quickstart.

The add-on doesn't depend on the main product, so onboard it first, then offer it:

1. Import the add-on from the release tarball into the staging catalog and validate it with a test repository that has a `Dockerfile`, an existing Secrets Manager instance and an evidence bucket. Validation creates paid services: undeploy as soon as it passes.
2. Add it to `dependencies` (with `dependency_version_2: true`) of the main product's `carbon` and `internal-tools` flavors, using its real offering ID, `optional: true` and `on_by_default: false`; map `prefix` and `region`. Add both flavors to `PAID_ADDONS` in `ci/validate_catalog.py`, and turn it off explicitly in `tests/pr_test.go`.
3. Import and validate the main product's new version. In Projects, check that Carbon and Internal Tools show the add-on as optional and off, that Quickstart shows no add-on, and that the cost estimate stays \$0 with it off.
4. Partner Center pricing for the add-on: **Free** (the wrapper has no fee), with the listing text saying plainly that the IBM services it deploys are paid. Attach [`../devsecops-addon.md`](../devsecops-addon.md).

## 6. IBM approval and publish

IBM reviews the listing, the validation results and the security answers, and may ask for changes. When it is approved, click **Publish** to make it visible in the public catalog. Then:

- Install it once from the public catalog with a fresh account or project and repeat the step 3 checks.
- Delete validation deployments, staging projects and any local build output.

## Updating a published version

Never move a release tag or overwrite an image tag. Ship fixes as a new tag, update `release.tf`, `CHANGELOG.md`, `release_notes_url` and the image tags in the docs, then repeat steps 1–6 for the new version.
