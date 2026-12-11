// IBM Cloud Projects tests, one per catalog flavor (quickstart, carbon, internal-tools).
//
// Each test does what the catalog does when someone deploys the offering: ibmcloud-terratest-wrapper's testaddons
// package imports this branch of ibm_catalog.json into a temporary private catalog, creates a temporary IBM Cloud
// project, adds the flavor as a configuration (hidden inputs can be set over the API), validates, deploys, then
// undeploys and deletes the project and the catalog. The optional, paid DevSecOps add-on is explicitly turned off.
//
// They create real resources and need TF_VAR_ibmcloud_api_key for a Pay-As-You-Go account. Without it they are
// skipped, so `go vet ./...` and `go test ./...` are safe anywhere. They run only on demand, from the
// "Deploy tests" workflow (.github/workflows/deploy-tests.yml), never on pull requests or pushes.
//
// The branch must be pushed: the catalog imports it from GitHub. Run them one at a time (go test -p 1
// -parallel 1): each account holds one Lite Cloud Object Storage, watsonx.ai Runtime and Cloudant instance.
package test

import (
	"os"
	"testing"

	"github.com/IBM/go-sdk-core/v5/core"
	"github.com/stretchr/testify/assert"
	"github.com/terraform-ibm-modules/ibmcloud-terratest-wrapper/cloudinfo"
	"github.com/terraform-ibm-modules/ibmcloud-terratest-wrapper/testaddons"
)

const (
	offeringName       = "enterprise-vibes"
	devsecopsAddonName = "enterprise-vibes-devsecops"
)

func skipWithoutProjectsAPIKey(t *testing.T) {
	t.Helper()
	if os.Getenv("TF_VAR_ibmcloud_api_key") == "" {
		t.Skip("Skipping live IBM Cloud Projects test: TF_VAR_ibmcloud_api_key is not set")
	}
}

// setupProjectsOptions builds a Projects test for one flavor. Prefixes stay short: the wrapper appends
// "-<6 random chars>" and the prefix input allows at most 16 characters.
func setupProjectsOptions(t *testing.T, prefix string, flavor string, inputs map[string]interface{}) *testaddons.TestAddonOptions {
	options := testaddons.TestAddonsOptionsDefault(&testaddons.TestAddonOptions{
		Testing:       t,
		Prefix:        prefix,
		ResourceGroup: "Default",
		QuietMode:     true,
		// The whole run (deploy + undeploy) must finish well inside the workflow's timeout.
		DeployTimeoutMinutes: 120,
	})

	merged := map[string]interface{}{
		"prefix":               options.Prefix,
		"region":               testRegion,
		"share_mode":           "link",
		"cbr_enforcement_mode": "report",
		"initial_html":         starterHTML,
	}
	for k, v := range inputs {
		merged[k] = v
	}

	options.AddonConfig = cloudinfo.NewAddonConfigTerraform(options.Prefix, offeringName, flavor, merged)
	// Never deploy the paid DevSecOps add-on from these tests (it is off by default; this makes it explicit).
	if flavor != "quickstart" {
		options.AddonConfig.Dependencies = []cloudinfo.AddonConfig{
			{
				OfferingName:   devsecopsAddonName,
				OfferingFlavor: "code-engine",
				Enabled:        core.BoolPtr(false),
			},
		}
	}
	return options
}

// TestRunQuickstartProjects deploys the Quickstart flavor ($0 defaults) through IBM Cloud Projects.
func TestRunQuickstartProjects(t *testing.T) {
	skipWithoutProjectsAPIKey(t)

	options := setupProjectsOptions(t, "ev-pqs", "quickstart", nil)
	err := options.RunAddonTest()
	assert.NoError(t, err, "Quickstart flavor should deploy and undeploy through IBM Cloud Projects")
}

// TestRunCarbonProjects deploys the Carbon flavor through IBM Cloud Projects, without the DevSecOps add-on.
func TestRunCarbonProjects(t *testing.T) {
	skipWithoutProjectsAPIKey(t)

	options := setupProjectsOptions(t, "ev-pcb", "carbon", map[string]interface{}{
		"design_system": "carbon",
	})
	err := options.RunAddonTest()
	assert.NoError(t, err, "Carbon flavor should deploy and undeploy through IBM Cloud Projects")
}

// TestRunInternalToolsProjects deploys the Internal Tools flavor (team sign-in, invites, Vibes Data on Cloudant
// Lite) through IBM Cloud Projects, without the DevSecOps add-on.
func TestRunInternalToolsProjects(t *testing.T) {
	skipWithoutProjectsAPIKey(t)

	options := setupProjectsOptions(t, "ev-pit", "internal-tools", map[string]interface{}{
		"share_mode": "users",
	})
	err := options.RunAddonTest()
	assert.NoError(t, err, "Internal Tools flavor should deploy and undeploy through IBM Cloud Projects")
}
