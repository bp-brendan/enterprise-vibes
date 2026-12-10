# Catalog Onboarding & Validation Tests

`pr_test.go` provides an IBM Cloud Schematics / Terratest validation harness matching the `terraform-ibm-modules/ibmcloud-terratest-wrapper` convention used during Private & Public Catalog onboarding.

## Running Against a Live Pay-As-You-Go Account

```bash
export TF_VAR_ibmcloud_api_key="<your-ibm-cloud-api-key>"
cd tests
go mod tidy
go test -v -timeout 30m ./...
```

> **Note:** `TestRunQuickstartSolution` sets `enable_watsonx_ai = false` by default in automated CI so parallel runs do not collide with the 1-Lite-instance-per-account limit. Override `enable_watsonx_ai = true` (or supply `existing_watsonx_ai_project_id`) when validating full watsonx.ai provisioning on a clean account.
