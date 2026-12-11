provider "ibm" {
  ibmcloud_api_key = var.ibmcloud_api_key
  region           = var.region
  visibility       = var.provider_visibility
}

# Configured here (not in this module's own resources) because the watsonx.ai module's
# configure_project submodule inherits this provider configuration for its restapi_object calls.
provider "restapi" {
  uri                  = "https:"
  write_returns_object = true
  headers = {
    Authorization = local.deployer_iam_token
    Content-Type  = "application/json"
  }
}
