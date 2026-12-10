package test

import (
	"os"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/terraform-ibm-modules/ibmcloud-terratest-wrapper/testhelper"
)

const quickstartSolutionDir = "solutions/quickstart"

func setupOptions(t *testing.T, prefix string) *testhelper.TestOptions {
	options := testhelper.TestOptionsDefault(&testhelper.TestOptions{
		Testing:      t,
		TerraformDir: quickstartSolutionDir,
		Prefix:       prefix,
		Region:       "us-south",
		IgnoreUpdates: testhelper.Exemptions{
			List: []string{},
		},
	})

	options.TerraformVars = map[string]interface{}{
		"prefix":               options.Prefix,
		"region":               options.Region,
		"enable_watsonx_ai":    false, // Avoid 1-Lite-per-account conflict in shared CI test accounts
		"public_hosted_site":   true,
		"cbr_enforcement_mode": "report",
		"initial_html":         "<style>body{font-family:sans-serif}</style><h1>Terratest Live Check</h1>",
	}

	return options
}

func TestRunQuickstartSolution(t *testing.T) {
	t.Parallel()

	if os.Getenv("TF_VAR_ibmcloud_api_key") == "" && os.Getenv("IC_API_KEY") == "" {
		t.Skip("Skipping live IBM Cloud Terratest: TF_VAR_ibmcloud_api_key / IC_API_KEY is not set")
	}

	options := setupOptions(t, "evibes-test")
	output, err := options.RunTestConsistency()
	assert.Nil(t, err, "Quickstart DA consistency test should not error")
	assert.NotNil(t, output, "Expected non-nil Terraform outputs")
}
