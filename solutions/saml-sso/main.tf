# Company SSO (SAML) for an existing Enterprise Vibes Clubhouse deployment: a thin wrapper around the shared
# module that the main deployable architecture also uses (its sso_* inputs). Use one or the other, never both:
# both would manage the same App ID SAML setting.
#
# Undeploy this configuration BEFORE undeploying the main Enterprise Vibes Clubhouse deployment: its destroy
# turns the App ID SAML provider off, which needs the App ID instance to still exist.
check "idp_given" {
  assert {
    condition     = trimspace(var.idp_metadata_xml) != "" || trimspace(var.idp_entity_id) != ""
    error_message = "Set idp_metadata_xml (your identity provider's SAML metadata XML), or idp_entity_id with idp_sign_in_url and idp_signing_certificate."
  }
}

module "saml_sso" {
  source = "../../modules/saml-sso"

  appid_tenant_id         = trimspace(var.appid_tenant_id)
  region                  = var.region
  display_name            = trimspace(var.display_name) != "" ? trimspace(var.display_name) : "Company SSO"
  idp_metadata_xml        = var.idp_metadata_xml
  idp_entity_id           = var.idp_entity_id
  idp_sign_in_url         = var.idp_sign_in_url
  idp_signing_certificate = var.idp_signing_certificate
  authn_context_class     = var.authn_context_class
  sign_request            = var.sign_request
}
