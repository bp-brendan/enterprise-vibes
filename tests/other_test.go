// Live IBM Cloud tests that deploy solutions/quickstart directly (local Terraform and Schematics), next to the
// IBM Cloud Projects tests in pr_test.go. Run them on demand only (.github/workflows/deploy-tests.yml).
//
// These tests create real resources and need TF_VAR_ibmcloud_api_key (or IC_API_KEY) for a Pay-As-You-Go
// account. They are skipped when no key is set, so `go vet ./...` and `go test ./...` are safe in CI.
//
// The tests are deliberately NOT parallel: each account holds only one Lite Cloud Object Storage instance
// and one Lite watsonx.ai Runtime. With auto_reuse_lite_instances (the default) a deployment reuses an
// existing Lite instance, but two deployments creating one at the same time would still collide.
// Run them one at a time (go test -p 1 -parallel 1).
package test

import (
	"fmt"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/terraform-ibm-modules/ibmcloud-terratest-wrapper/testhelper"
	"github.com/terraform-ibm-modules/ibmcloud-terratest-wrapper/testschematic"
)

const (
	quickstartSolutionDir = "solutions/quickstart"
	testRegion            = "us-south"

	// Keep in sync with "terraform_version" in ibm_catalog.json.
	terraformVersion = "terraform_v1.14.9"
	starterHTML      = "<style>body{font-family:sans-serif}</style><h1>Terratest Live Check</h1>"
)

// Files uploaded to the Schematics workspace (paths relative to the repository root).
var tarIncludePatterns = []string{
	quickstartSolutionDir + "/*.tf",
	quickstartSolutionDir + "/logo.png",
	"modules/saml-sso/*.tf", // local module used by the quickstart (../../modules/saml-sso)
	"modules/watsonx-project/*.tf",
	"modules/watsonx-project/scripts/*.sh",
	"modules/watsonx-project/cleanup/*.tf",
	"modules/watsonx-project/cleanup/scripts/*.sh",
}

func skipWithoutAPIKey(t *testing.T) {
	t.Helper()
	if os.Getenv("TF_VAR_ibmcloud_api_key") == "" && os.Getenv("IC_API_KEY") == "" {
		t.Skip("Skipping live IBM Cloud test: TF_VAR_ibmcloud_api_key / IC_API_KEY is not set")
	}
}

// Prefixes must keep "<prefix>-<6 random chars>" within the 16-character prefix limit.
func setupOptions(t *testing.T, prefix string) *testhelper.TestOptions {
	options := testhelper.TestOptionsDefault(&testhelper.TestOptions{
		Testing:      t,
		TerraformDir: quickstartSolutionDir,
		Prefix:       prefix,
		Region:       testRegion,
		IgnoreUpdates: testhelper.Exemptions{
			List: []string{},
		},
	})

	options.TerraformVars = map[string]interface{}{
		"prefix":               options.Prefix,
		"region":               options.Region,
		"enable_watsonx_ai":    false, // keep the consistency test fast; watsonx.ai is covered by the Schematics test
		"share_mode":           "link",
		"cbr_enforcement_mode": "report",
		"initial_html":         starterHTML,
	}

	options.PostApplyHook = func(o *testhelper.TestOptions) error {
		checkDeployment(t, o.LastTestTerraformOutputs)
		return nil
	}

	return options
}

func setupSchematicOptions(t *testing.T, prefix string, enableWatsonx bool) *testschematic.TestSchematicOptions {
	options := testschematic.TestSchematicOptionsDefault(&testschematic.TestSchematicOptions{
		Testing:                t,
		Prefix:                 prefix,
		Region:                 testRegion,
		TemplateFolder:         quickstartSolutionDir,
		TarIncludePatterns:     tarIncludePatterns,
		TerraformVersion:       terraformVersion,
		DeleteWorkspaceOnFail:  false,
		WaitJobCompleteMinutes: 60,
	})

	options.TerraformVars = []testschematic.TestSchematicTerraformVar{
		{Name: "ibmcloud_api_key", Value: options.RequiredEnvironmentVars["TF_VAR_ibmcloud_api_key"], DataType: "string", Secure: true},
		{Name: "prefix", Value: options.Prefix, DataType: "string"},
		{Name: "region", Value: options.Region, DataType: "string"},
		{Name: "enable_watsonx_ai", Value: enableWatsonx, DataType: "bool"},
		{Name: "share_mode", Value: "link", DataType: "string"},
		{Name: "cbr_enforcement_mode", Value: "report", DataType: "string"},
		{Name: "initial_html", Value: starterHTML, DataType: "string"},
	}

	options.PostApplyHook = func(o *testschematic.TestSchematicOptions) error {
		// Upgrade tests call this hook after the base (previous release) apply too; the v1 outputs do not
		// include site_origin_url, so only check the full v2 contract on the final apply.
		if o.IsUpgradeTest && o.LastTestTerraformOutputs["site_origin_url"] == nil {
			return nil
		}
		checkDeployment(t, o.LastTestTerraformOutputs)
		return nil
	}

	return options
}

// TestRunQuickstartSolution: local Terraform apply + consistency (idempotency) plan.
func TestRunQuickstartSolution(t *testing.T) {
	skipWithoutAPIKey(t)

	options := setupOptions(t, "ev-con")
	output, err := options.RunTestConsistency()
	assert.Nil(t, err, "Quickstart DA consistency test should not error")
	assert.NotNil(t, output, "Expected a non-nil consistency plan")
}

// TestRunQuickstartSchematics: deploys the quickstart in a Schematics workspace (as IBM Cloud Projects does),
// including watsonx.ai, then checks outputs and /healthz on both apps.
func TestRunQuickstartSchematics(t *testing.T) {
	skipWithoutAPIKey(t)

	options := setupSchematicOptions(t, "ev-qs", true)
	err := options.RunSchematicTest()
	assert.Nil(t, err, "Quickstart Schematics test should not error")
}

// TestRunUpgradeQuickstart: applies the base branch (previous release), then plans this branch on the same
// workspace and fails on unexpected destroys/replacements.
func TestRunUpgradeQuickstart(t *testing.T) {
	skipWithoutAPIKey(t)

	options := setupSchematicOptions(t, "ev-upg", false)
	options.CheckApplyResultForUpgrade = true
	err := options.RunSchematicUpgradeTest()
	if !options.UpgradeTestSkipped {
		assert.Nil(t, err, "Quickstart upgrade test should not error")
	}
}

// checkDeployment asserts the v2 output contract and that both Code Engine apps answer /healthz.
func checkDeployment(t *testing.T, outputs map[string]interface{}) {
	t.Helper()
	require.NotNil(t, outputs, "Terraform outputs were not captured")

	studioURL := outputString(outputs, "studio_url")
	siteOrigin := outputString(outputs, "site_origin_url")
	require.NotEmpty(t, studioURL, "studio_url output missing")
	require.NotEmpty(t, siteOrigin, "site_origin_url output missing")
	assert.True(t, strings.HasSuffix(studioURL, "/studio"), "studio_url should end with /studio: %s", studioURL)

	studioOrigin := strings.TrimSuffix(studioURL, "/studio")
	assert.NotEqual(t, studioOrigin, siteOrigin, "site must be served from a separate origin")
	assert.Equal(t, studioURL, outputString(outputs, "next_step_primary_url"), "primary next step should open the studio")

	for _, origin := range []string{studioOrigin, siteOrigin} {
		assertHealthy(t, origin+"/healthz")
	}
}

// assertHealthy polls a URL until it returns 200. Apps scale to zero, so the first request may cold-start.
func assertHealthy(t *testing.T, url string) {
	t.Helper()
	client := &http.Client{Timeout: 30 * time.Second}
	var lastErr error
	for attempt := 1; attempt <= 10; attempt++ {
		resp, err := client.Get(url)
		if err == nil {
			_ = resp.Body.Close()
			if resp.StatusCode == http.StatusOK {
				return
			}
			lastErr = fmt.Errorf("HTTP %d", resp.StatusCode)
		} else {
			lastErr = err
		}
		time.Sleep(15 * time.Second)
	}
	assert.Failf(t, "health check failed", "%s did not return 200: %v", url, lastErr)
}

// outputString reads an output that may be stored as a raw value or as {"value": ...}.
func outputString(outputs map[string]interface{}, key string) string {
	raw, ok := outputs[key]
	if !ok || raw == nil {
		return ""
	}
	if m, isMap := raw.(map[string]interface{}); isMap {
		raw = m["value"]
	}
	if s, isString := raw.(string); isString {
		return s
	}
	return fmt.Sprint(raw)
}
