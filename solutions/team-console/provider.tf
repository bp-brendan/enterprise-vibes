data "ibm_iam_auth_token" "deployer" {}

provider "ibm" {
  ibmcloud_api_key = var.ibmcloud_api_key
  region           = var.region
  visibility       = var.provider_visibility
}

provider "restapi" {
  uri                  = "https:"
  write_returns_object = true
  headers = {
    Authorization = sensitive(data.ibm_iam_auth_token.deployer.iam_access_token)
    Content-Type  = "application/json"
  }
}
