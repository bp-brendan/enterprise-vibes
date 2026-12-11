terraform {
  required_version = ">= 1.9.0"

  # The calling root module pins exact provider versions (solutions/quickstart and solutions/saml-sso both
  # use IBM-Cloud/ibm 2.11.0). ibm_appid_idp_saml and ibm_appid_idp_saml_metadata exist in 2.x.
  required_providers {
    ibm = {
      source  = "IBM-Cloud/ibm"
      version = ">= 2.11.0, < 3.0.0"
    }
  }
}
