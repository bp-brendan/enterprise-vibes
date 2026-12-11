output "sp_metadata" {
  description = "App ID's SAML service provider metadata XML. Upload it to your identity provider (or copy its entity ID and ACS URL from it). This is the source of truth; sp_entity_id and acs_url are derived."
  value       = data.ibm_appid_idp_saml_metadata.sp.metadata
}

output "sp_entity_id" {
  description = "Derived: App ID's service provider entity ID (audience) for this tenant. Check it against sp_metadata."
  value       = local.sp_entity_id
}

output "acs_url" {
  description = "Derived: App ID's assertion consumer service (reply) URL for this tenant. Check it against sp_metadata."
  value       = local.acs_url
}

output "idp_entity_id" {
  description = "The identity provider entity ID App ID trusts (explicit input, or read from the metadata)."
  value       = local.entity_id
}

output "idp_sign_in_url" {
  description = "The identity provider sign-in URL App ID sends people to (explicit input, or read from the metadata)."
  value       = local.sign_in_url
}

output "display_name" {
  description = "Name of the company sign-in button on the App ID sign-in page."
  value       = trimspace(var.display_name)
}
