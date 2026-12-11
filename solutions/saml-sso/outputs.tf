output "sp_metadata" {
  description = "App ID's SAML service provider metadata XML. Give it to your identity provider (IT team). This is the source of truth for the entity ID and reply URL."
  value       = module.saml_sso.sp_metadata
}

output "sp_entity_id" {
  description = "Derived: App ID's service provider entity ID (audience). Check it against sp_metadata."
  value       = module.saml_sso.sp_entity_id
}

output "acs_url" {
  description = "Derived: App ID's assertion consumer service (reply) URL. Check it against sp_metadata."
  value       = module.saml_sso.acs_url
}

output "idp_entity_id" {
  description = "The identity provider entity ID App ID now trusts."
  value       = module.saml_sso.idp_entity_id
}

output "idp_sign_in_url" {
  description = "The identity provider sign-in URL App ID sends people to."
  value       = module.saml_sso.idp_sign_in_url
}

output "next_steps_text" {
  description = "Plain-English next steps after deploy."
  value = join("\n", [
    "Company SSO is set up in App ID.",
    "1. Give your identity provider (IT team) the sp_metadata output. It must send NameID in emailAddress format, sign assertions with RSA-SHA256, not encrypt them, and include the name and email attributes.",
    "2. Open your studio's sign-in page: it now shows '${module.saml_sso.display_name}'. The studio checks App ID within a minute.",
    "3. Only the studio owner (and, with Internal Tools, invited colleagues) can get in, whichever sign-in they use.",
    "4. To remove company SSO, undeploy this configuration. Undeploy it before the main Enterprise Vibes Clubhouse deployment.",
  ])
}
