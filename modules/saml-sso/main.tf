# =============================================================================
# Company SSO (SAML 2.0) for an Enterprise Vibes Clubhouse App ID instance
# =============================================================================
# The IBM provider has no metadata import, so the identity provider's metadata XML is read here with regular
# expressions (Terraform has no XML parser). Explicit idp_* inputs always win over parsed values.

locals {
  metadata = trimspace(var.idp_metadata_xml)

  # entityID of the first EntityDescriptor.
  parsed_entity_id = try(regex("<(?:[A-Za-z0-9_]+:)?EntityDescriptor\\b[^>]*?\\bentityID\\s*=\\s*[\"']([^\"']+)[\"']", local.metadata)[0], "")

  # SingleSignOnService elements (attributes may come in any order). HTTP-Redirect is preferred, then HTTP-POST.
  sso_service_tags = regexall("<(?:[A-Za-z0-9_]+:)?SingleSignOnService\\b[^>]*>", local.metadata)
  sso_services = [
    for tag in local.sso_service_tags : {
      binding  = try(regex("\\bBinding\\s*=\\s*[\"']([^\"']+)[\"']", tag)[0], "")
      location = try(regex("\\bLocation\\s*=\\s*[\"']([^\"']+)[\"']", tag)[0], "")
    }
  ]
  redirect_locations = [for s in local.sso_services : s.location if endswith(s.binding, ":HTTP-Redirect") && s.location != ""]
  post_locations     = [for s in local.sso_services : s.location if endswith(s.binding, ":HTTP-POST") && s.location != ""]
  parsed_sign_in_url = length(local.redirect_locations) > 0 ? local.redirect_locations[0] : (length(local.post_locations) > 0 ? local.post_locations[0] : "")

  # Signing certificates: X509Certificate values in KeyDescriptor elements whose use is "signing" or unset
  # (encryption-only keys are skipped). App ID takes a primary and an optional secondary certificate.
  key_descriptors = regexall("(?s)<(?:[A-Za-z0-9_]+:)?KeyDescriptor\\b([^>]*)>(.*?)</(?:[A-Za-z0-9_]+:)?KeyDescriptor>", local.metadata)
  parsed_cert_bodies = distinct(flatten([
    for kd in local.key_descriptors : [
      for c in regexall("(?s)<(?:[A-Za-z0-9_]+:)?X509Certificate\\b[^>]*>(.*?)</(?:[A-Za-z0-9_]+:)?X509Certificate>", kd[1]) : replace(c[0], "/\\s+/", "")
    ] if !can(regex("\\buse\\s*=\\s*[\"']encryption[\"']", kd[0]))
  ]))

  explicit_cert_body = replace(replace(var.idp_signing_certificate, "/-----(BEGIN|END) CERTIFICATE-----/", ""), "/\\s+/", "")
  cert_bodies        = local.explicit_cert_body != "" ? [local.explicit_cert_body] : slice(local.parsed_cert_bodies, 0, min(2, length(local.parsed_cert_bodies)))
  # PEM: base64 body wrapped at 64 characters between the standard header and footer.
  certificates = [for b in local.cert_bodies : "-----BEGIN CERTIFICATE-----\n${join("\n", regexall(".{1,64}", b))}\n-----END CERTIFICATE-----"]

  entity_id   = trimspace(var.idp_entity_id) != "" ? trimspace(var.idp_entity_id) : local.parsed_entity_id
  sign_in_url = trimspace(var.idp_sign_in_url) != "" ? trimspace(var.idp_sign_in_url) : local.parsed_sign_in_url

  # Derived from App ID's documented URL patterns. App ID's SP metadata (sp_metadata output) is the source of truth.
  sp_entity_id = "urn:ibm:cloud:services:appid:${var.appid_tenant_id}"
  acs_url      = "https://${var.region}.appid.cloud.ibm.com/saml2/v1/${var.appid_tenant_id}/login-acs"
}

# Destroying this resource (removing the module, or clearing the SSO inputs) sets the SAML identity provider
# back to App ID's defaults with is_active = false, so the company sign-in button disappears.
resource "ibm_appid_idp_saml" "company" {
  tenant_id = var.appid_tenant_id
  is_active = true

  config {
    entity_id        = local.entity_id
    sign_in_url      = local.sign_in_url
    certificates     = local.certificates
    display_name     = trimspace(var.display_name)
    encrypt_response = false
    sign_request     = var.sign_request
    include_scoping  = false

    dynamic "authn_context" {
      for_each = length(var.authn_context_class) > 0 ? [1] : []
      content {
        class      = var.authn_context_class
        comparison = var.authn_context_comparison
      }
    }
  }

  lifecycle {
    precondition {
      condition     = local.entity_id != ""
      error_message = "No identity provider entity ID: idp_metadata_xml has no EntityDescriptor entityID attribute and idp_entity_id is empty. Paste the full metadata XML or set idp_entity_id."
    }
    precondition {
      condition     = can(regex("^https://", local.sign_in_url))
      error_message = "No https sign-in URL: idp_metadata_xml has no SingleSignOnService with an HTTP-Redirect or HTTP-POST binding and an https Location, and idp_sign_in_url is empty. Set idp_sign_in_url to your identity provider's SAML single sign-on URL."
    }
    precondition {
      condition     = length(local.certificates) > 0
      error_message = "No signing certificate: idp_metadata_xml has no signing X509Certificate and idp_signing_certificate is empty. Set idp_signing_certificate to your identity provider's signing certificate (PEM)."
    }
    precondition {
      condition     = alltrue([for b in local.cert_bodies : length(b) % 4 == 0 && can(regex("^[A-Za-z0-9+/]+={0,2}$", b))])
      error_message = "A signing certificate is not valid base64. Paste the certificate exactly as your identity provider shows it (PEM)."
    }
  }
}

# App ID's service provider metadata for this tenant (GET /management/v4/<tenant>/config/saml_metadata), read
# through the provider with the deployer's credentials (App ID Writer or higher). Read after the identity
# provider is saved so it reflects the current configuration.
data "ibm_appid_idp_saml_metadata" "sp" {
  tenant_id  = var.appid_tenant_id
  depends_on = [ibm_appid_idp_saml.company]
}
