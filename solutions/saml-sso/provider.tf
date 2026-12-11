# The App ID management calls go to https://<region>.appid.cloud.ibm.com, so region must be the App ID
# instance's region (the Enterprise Vibes Clubhouse appid_region output, mapped in by the catalog dependency).
provider "ibm" {
  ibmcloud_api_key = var.ibmcloud_api_key
  region           = var.region
  visibility       = var.provider_visibility
}
