# Open Teamspace: IBM Cloud Projects shows next_steps_text and the next_step_* links as the deployment's
# "Next steps" (the output names terraform-ibm-modules DAs use).
output "teamspace_url" {
  description = "Open Teamspace: your team's home page. Bookmark it and share it with your team. First visit: open the sensitive teamspace_launch_url output instead, which signs you in once as Admin. After that, sign in here with your IBM Cloud email (Google, or email and password); only people in the Teamspace Users or Admins access group get in."
  value       = module.team_console_core.console_url
}

output "teamspace_launch_url" {
  description = "Sensitive. One-time link that signs the deployer in as Admin on the first visit, without a password. In IBM Cloud Projects, open the configuration's Outputs and reveal it. After it is used, sign in at teamspace_url."
  value       = module.team_console_core.console_launch_url
  sensitive   = true
}

output "next_steps_text" {
  description = "Short next step shown in IBM Cloud Projects. The full guide is the getting_started output."
  value       = "Open Teamspace. First visit: use the sensitive teamspace_launch_url output to sign in once as Admin. More in the getting_started output."
}

output "getting_started" {
  description = "Full first-run guide. The short version is next_steps_text."
  value = join("\n", [
    "Your Teamspace is ready.",
    "1. First visit: reveal the sensitive teamspace_launch_url output (Outputs list) and open it. It signs you in once as Admin, without a password.",
    "2. Bookmark Teamspace (the Open Teamspace button, or the teamspace_url output): ${module.team_console_core.console_url}",
    "3. Later visits: sign in there with your IBM Cloud email (Google, or email and password). Only people in the Teamspace Users or Admins access group get in; invite teammates from Teamspace's Team panel.",
    "4. The first request after a quiet spell can take 10-30 seconds while Teamspace wakes up.",
  ])
}

output "next_step_primary_label" {
  description = "Primary next-step button label."
  value       = "Open Teamspace"
}

output "next_step_primary_url" {
  description = "Primary next-step URL: Teamspace (same as teamspace_url)."
  value       = module.team_console_core.console_url
}

output "next_step_secondary_label" {
  description = "Secondary next-step button label."
  value       = "Open the Team Catalog"
}

output "next_step_secondary_url" {
  description = "Secondary next-step URL: the private Team Catalog in the IBM Cloud console."
  value       = module.team_console_core.team_catalog_url
}

output "console_url" {
  description = "Deprecated: use teamspace_url (same value). Kept so existing consumers keep working."
  value       = module.team_console_core.console_url
}

output "console_launch_url" {
  description = "Deprecated: use teamspace_launch_url (same value). Kept so existing consumers keep working."
  value       = module.team_console_core.console_launch_url
  sensitive   = true
}

output "team_catalog_id" {
  description = "ID of the dedicated Private Team Catalog."
  value       = module.team_console_core.team_catalog_id
}

output "team_catalog_url" {
  description = "Direct IBM Cloud Console URL for administering the Team Catalog."
  value       = module.team_console_core.team_catalog_url
}

output "users_access_group_id" {
  description = "IAM Access Group ID for Teamspace Users."
  value       = module.team_console_core.users_access_group_id
}

output "admins_access_group_id" {
  description = "IAM Access Group ID for Teamspace Admins."
  value       = module.team_console_core.admins_access_group_id
}

output "mcp_endpoint_url" {
  description = "Shared Team MCP Server endpoint (Streamable HTTP)."
  value       = module.team_console_core.mcp_endpoint_url
}

output "mcp_api_token" {
  description = "Bearer token for external AI agents connecting to the shared Team MCP Server."
  value       = module.team_console_core.mcp_api_token
  sensitive   = true
}

output "skills_bundle_url" {
  description = "Download URL for the Team Skills ZIP bundle (.bob/skills/)."
  value       = module.team_console_core.skills_bundle_url
}

output "resource_group_id" {
  description = "ID of the Resource Group hosting Teamspace resources."
  value       = module.team_console_core.resource_group_id
}

output "resource_group_note" {
  description = "Which resource group Teamspace uses and why (for example, the default group on a Lite account)."
  value       = module.team_console_core.resource_group_note
}

output "cos_bucket_name" {
  description = "Cloud Object Storage bucket holding console configuration, Team Notes, and Team Skills."
  value       = module.team_console_core.cos_bucket_name
}

output "appid_tenant_id" {
  description = "App ID tenant GUID for Teamspace authentication."
  value       = module.team_console_core.appid_tenant_id
}

output "sso_sp_entity_id" {
  description = "App ID SAML service provider entity ID (empty when Company SSO is disabled)."
  value       = module.team_console_core.sso_sp_entity_id
}

output "sso_acs_url" {
  description = "App ID SAML assertion consumer service URL (empty when Company SSO is disabled)."
  value       = module.team_console_core.sso_acs_url
}

output "sso_sp_metadata" {
  description = "App ID SAML service provider metadata XML (empty when Company SSO is disabled)."
  value       = module.team_console_core.sso_sp_metadata
}

output "cbr_enforcement_mode" {
  description = "Active Context-Based Restrictions (CBR) enforcement mode on the Teamspace COS bucket."
  value       = module.team_console_core.cbr_enforcement_mode
}

output "repo_webhook_url" {
  description = "GitHub webhook URL for configuration as code (POST, application/json, push and pull request events)."
  value       = module.team_console_core.repo_webhook_url
}

output "repo_webhook_secret" {
  description = "Secret to enter in the GitHub webhook so Teamspace can verify each delivery. After a rotation (rotate_repo_webhook_secret) this is the new secret; the previous one keeps working for 7 days."
  value       = module.team_console_core.repo_webhook_secret
  sensitive   = true
}

output "repo_next_steps" {
  description = "How to finish linking the GitHub repo that holds the Teamspace configuration."
  value       = module.team_console_core.repo_next_steps
}

output "orchestrate_registration_status" {
  description = "watsonx Orchestrate deploy-time registration (auto_register_orchestrate): off, or attempted (the deploy log has the result)."
  value       = module.team_console_core.orchestrate_registration_status
}

output "orchestrate_guided_steps_url" {
  description = "Guided steps to add Teamspace to watsonx Orchestrate by hand (fallback when registration fails)."
  value       = module.team_console_core.orchestrate_guided_steps_url
}
