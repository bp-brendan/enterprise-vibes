# IBM Cloud Projects passes the API key (or a trusted profile) through ibmcloud_api_key; locally, IC_API_KEY works too.
provider "ibm" {
  ibmcloud_api_key = var.ibmcloud_api_key
  region           = var.region
}
