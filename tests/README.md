# Live deployment tests

`pr_test.go` deploys the quickstart deployable architecture into a real IBM Cloud account with [`ibmcloud-terratest-wrapper`](https://github.com/terraform-ibm-modules/ibmcloud-terratest-wrapper):

| Test | What it does |
| --- | --- |
| `TestRunQuickstartSolution` | Local `terraform apply`, then a consistency plan that must show no changes. watsonx.ai off for speed. |
| `TestRunQuickstartSchematics` | Same deploy in a Schematics workspace (what IBM Cloud Projects runs), watsonx.ai on. |
| `TestRunUpgradeQuickstart` | Applies the base branch (previous release) in Schematics, then plans/applies this branch and fails on unexpected destroys. |

The tests deploy the Quickstart defaults only; the Carbon flavor (`design_system = "carbon"`) is covered by the app unit tests (`app/test/carbon.test.js`) and by catalog validation, not by a live test.

After each apply the tests check the `studio_url`, `site_origin_url` and `next_step_primary_url` outputs, that the site runs on a separate origin, and that `/healthz` returns 200 on both Code Engine apps (with retries for scale-from-zero cold starts).

## Running

```bash
export TF_VAR_ibmcloud_api_key="<api key for a Pay-As-You-Go test account>"
cd tests
go mod tidy                       # generates go.sum (not committed yet)
go test -v -p 1 -parallel 1 -timeout 180m ./...
```

Without an API key every test is skipped, so `go vet ./...` / `go test ./...` are safe in CI (the CI `go-vet` job runs `go mod tidy && go vet ./...` only).

## Lite instance limits: run tests one at a time

Each account holds only **one Lite Cloud Object Storage instance** and **one Lite watsonx.ai Runtime**. The tests are not marked `t.Parallel()`; keep `-p 1 -parallel 1`. With `auto_reuse_lite_instances` (default `true`) a deployment reuses an existing Lite instance in the account instead of failing, but two deployments that both need to create one at the same moment would still collide. Use a dedicated test account where possible, and remember that IBM may delete Lite instances after 30 days without activity.

Prefixes are short (`ev-con`, `ev-qs`, `ev-upg`) because the wrapper appends a 6-character suffix and the `prefix` input allows at most 16 characters.
