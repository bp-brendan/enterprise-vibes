# Live deployment tests

These tests deploy Enterprise Vibes Clubhouse into a real IBM Cloud account with IBM's [`ibmcloud-terratest-wrapper`](https://github.com/terraform-ibm-modules/ibmcloud-terratest-wrapper), the same library the terraform-ibm-modules (TIM) projects use. **They run only on demand**, never on pull requests or pushes, because every run creates real resources.

## The tests

`pr_test.go`: one IBM Cloud Projects test per catalog flavor, using the wrapper's `testaddons` package. Each test does what the catalog does when someone deploys the offering. It:

1. imports this branch's `ibm_catalog.json` into a temporary private catalog;
2. creates a temporary project and adds the flavor as a configuration (hidden inputs are set over the API);
3. validates and deploys it;
4. undeploys it and deletes the project and the catalog.

The paid DevSecOps add-on is explicitly turned off.

| Test | Flavor | Notes |
| --- | --- | --- |
| `TestRunQuickstartProjects` | `quickstart` | \$0 defaults |
| `TestRunCarbonProjects` | `carbon` | `design_system = "carbon"` |
| `TestRunInternalToolsProjects` | `internal-tools` | `share_mode = "users"`, Vibes Data on Cloudant Lite |

`testprojects`, the wrapper's other Projects package, is for *stacks* (`stack_definition.json`). This offering is a deployable architecture with flavors, which is what `testaddons` handles.

`other_test.go` holds the older tests. They deploy `solutions/quickstart` directly, without Projects:

| Test | What it does |
| --- | --- |
| `TestRunQuickstartSolution` | Local `terraform apply`, then a consistency plan that must show no changes (watsonx.ai off). |
| `TestRunQuickstartSchematics` | The same deploy in a Schematics workspace, watsonx.ai on. It checks `studio_url`, `site_origin_url` and `/healthz` on both apps. |
| `TestRunUpgradeQuickstart` | Applies the base branch in Schematics, then this branch. It fails on unexpected destroys. |

Without an API key every test is skipped, so `go vet ./...` and `go test ./...` are safe anywhere. CI's `go-vet` job runs only `go mod tidy && go vet ./...`.

## Run them from GitHub (recommended)

1. **Add the API key once.** Create an API key for a Pay-As-You-Go **test** account, ideally a dedicated one: IBM Cloud → Manage → Access (IAM) → API keys → Create. Then in GitHub open the repository's **Settings → Secrets and variables → Actions → New repository secret**, name it `IBMCLOUD_API_KEY` and paste the key. Never put the key in a file, commit, issue or log. The key needs the `iam_permissions` listed in `ibm_catalog.json`, plus Editor on Projects and Catalog Management (to create the temporary project and catalog).
2. **Push the branch.** Projects imports it from GitHub.
3. Open **Actions → Deploy tests (on demand) → Run workflow**, then choose the branch, the flavor (`quickstart`, `carbon`, `internal-tools` or `all`) and whether to add the direct Terraform and Schematics tests.

Tests run one at a time: each account holds one Lite Object Storage, watsonx.ai Runtime and Cloudant instance. With `auto_reuse_lite_instances` (the default) a deployment reuses an existing Lite instance.

## Run them locally

```bash
export TF_VAR_ibmcloud_api_key="<api key for a Pay-As-You-Go test account>"
cd tests
go test -v -count=1 -p 1 -parallel 1 -timeout 330m -run '^TestRunQuickstartProjects$' ./...
```

## What a run leaves behind: Code Engine projects

Every deployment creates a real Code Engine project, and teardown deletes it. Code Engine **soft-deletes** projects: for 7 days a deleted project stays a restorable reclamation and **still counts toward the account's limit of 20 Code Engine projects**. A few runs a day can fill the quota, and then new deployments fail.

The workflow's last step clears them on every run, including failed ones. It runs [`ci/clear-code-engine-reclamations.sh`](../ci/clear-code-engine-reclamations.sh), which permanently deletes soft-deleted Code Engine projects whose names start with a test prefix (`ev-pqs-`, `ev-pcb-`, `ev-pit-`, `ev-qs-`, `ev-con-`, `ev-upg-`). To clear them by hand:

```bash
IBMCLOUD_API_KEY=... DRY_RUN=1 ci/clear-code-engine-reclamations.sh   # list
IBMCLOUD_API_KEY=... ci/clear-code-engine-reclamations.sh             # delete
# or with the IBM Cloud CLI:
ibmcloud resource reclamations                      # find the reclamation ID
ibmcloud resource reclamation-delete <reclamation-id>
```

If a run is cancelled mid-deploy, check **Projects** for a leftover `addon-ev-…` project and **Catalog Management** for a leftover `addon-test-catalog-ev-…` catalog. Delete the project with "destroy resources" selected.

## Known limits

- **Carbon and Internal Tools need the DevSecOps add-on's offering ID.** Those flavors list the add-on as an optional dependency, and until it is onboarded its `id` is a placeholder (`TODO-DEVSECOPS-ADDON-OFFERING-ID`). The catalog may refuse the import or fail to resolve the dependency tree until the real ID is in `ibm_catalog.json`; see [the runbook](../docs/catalog-listing/isv-publishing-runbook.md). The Quickstart test is not affected.
- The Projects tests check that deploy and undeploy succeed. The Schematics test also checks outputs and `/healthz`.
- Prefixes are short because the wrapper appends `-<6 random characters>` and the `prefix` input allows at most 16 characters.
