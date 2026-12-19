# Open Workplane: IBM Cloud Projects shows next_steps_text and the next_step_* links as the deployment's
# "Next steps" (the output names terraform-ibm-modules DAs use).
output "workplane_url" {
  description = "Open Workplane: your team's home page. Bookmark it and share it with your team. First visit: open the launch_link_page output instead, choose Show and open the link, where you create your passkey (Face ID, Touch ID, security key or device PIN) and sign in as Admin. After that, sign in here with your passkey, or through App ID when signin_method is app-id; only people in the Workplane Users or Admins access group get in."
  value       = module.team_console_core.workplane_url
}

output "workplane_launch_url" {
  description = "Sensitive. One-time link for the first Admin: open it to create your passkey and sign in (with signin_method = app-id it signs you in once, without a password). IBM Cloud Projects can't show it: open the launch_link_page output and choose Show. It works once and expires 7 days after it was issued; after that, sign in at workplane_url. A change of sign-in method issues a new one. No Admin can sign in? Set rotate_bootstrap_token to a new value and deploy for a fresh link."
  value       = module.team_console_core.workplane_launch_url
  sensitive   = true
}

output "launch_link_page" {
  description = "First visit: open this IBM Cloud console page and choose Show next to the value. It is the one-time launch link for the first Admin: open it to create your passkey and sign in. Needs access to this deployment's Code Engine project."
  value       = module.team_console_core.launch_link_page
}

output "next_steps_text" {
  description = "Short next step shown in IBM Cloud Projects. The full guide is the getting_started output."
  value       = module.team_console_core.signin_method == "app-id" ? "Open Workplane. First visit, within 7 days: open the launch_link_page output, choose Show next to the value, and open that link to sign in once as Admin (later, rotate_bootstrap_token issues a new one). More in the getting_started output." : "Open Workplane. First visit, within 7 days: open the launch_link_page output, choose Show next to the value, then open that link and create your passkey (Face ID, Touch ID, security key or device PIN). Later, rotate_bootstrap_token issues a new link. More in the getting_started output."
}

output "getting_started" {
  description = "Full first-run guide. The short version is next_steps_text."
  value = join("\n", compact([
    "Your Workplane is ready.",
    "1. First visit: open ${module.team_console_core.launch_link_page} in IBM Cloud, choose Show next to the value, and open the link it shows. Don't share it. ${module.team_console_core.signin_method == "app-id" ? "It signs you in once as Admin, without a password, and expires after 7 days." : "Create your passkey there (Face ID, Touch ID, security key or device PIN); you are then signed in as Admin. The link works once, for 7 days."} Can't get in later? Change the hidden input rotate_bootstrap_token to any new value and deploy for a new link.",
    "2. Bookmark Workplane (the Open Workplane button, or the workplane_url output): ${module.team_console_core.workplane_url}",
    module.team_console_core.signin_method == "app-id" ? "3. Later visits: sign in there with App ID (company SSO when set up, Google, or email and password), using your IBM Cloud email. Only people in the Workplane Users or Admins access group get in; invite teammates from Workplane's Team panel. IBM bills App ID separately and it may not be free: check IBM's current App ID price." : "3. Later visits: sign in there with your passkey, and add a second one on another device. For each teammate, create an invite link in Workplane's Team panel and send it yourself (one-time, good for 7 days; no email goes out). Only people in the Workplane Users or Admins access group get in.",
    "4. The first request after a quiet spell can take 10-30 seconds while Workplane wakes up.",
    module.team_console_core.watsonx_project_note,
  ]))
}

output "next_step_primary_label" {
  description = "Primary next-step button label."
  value       = "Open Workplane"
}

output "next_step_primary_url" {
  description = "Primary next-step URL: Workplane (same as workplane_url)."
  value       = module.team_console_core.workplane_url
}

output "next_step_secondary_label" {
  description = "Secondary next-step button label."
  value       = "Open the Team Catalog"
}

output "next_step_secondary_url" {
  description = "Secondary next-step URL: the private Team Catalog in the IBM Cloud console."
  value       = module.team_console_core.team_catalog_url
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
  description = "IAM Access Group ID for Workplane Users."
  value       = module.team_console_core.users_access_group_id
}

output "admins_access_group_id" {
  description = "IAM Access Group ID for Workplane Admins."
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
  description = "ID of the Resource Group hosting Workplane resources."
  value       = module.team_console_core.resource_group_id
}

output "resource_group_note" {
  description = "Which resource group Workplane uses and why."
  value       = module.team_console_core.resource_group_note
}

output "projects_authorizations_note" {
  description = "Empty when IBM Cloud Projects is set up in this account; otherwise the one-time step an account administrator takes before projects can deploy."
  value       = module.team_console_core.projects_authorizations_note
}

output "project_creation_note" {
  description = "Empty when Workplane can create projects. Otherwise why not, and the commands an account administrator runs to turn it on."
  value       = module.team_console_core.project_creation_note
}

output "deploy_lite_note" {
  description = "Empty unless the account's free Lite instances are in a resource group one click deploys can't reach; then which ones, and how to allow it."
  value       = module.team_console_core.deploy_lite_note
}

output "cos_bucket_name" {
  description = "Cloud Object Storage bucket holding console configuration, Team Notes, and Team Skills."
  value       = module.team_console_core.cos_bucket_name
}

output "signin_method" {
  description = "How people sign in to Workplane: passkey or app-id. It is app-id when signin_method says so, when a Company SSO input is set, or when an existing App ID instance is reused."
  value       = module.team_console_core.signin_method
}

output "appid_tenant_id" {
  description = "App ID tenant GUID for Workplane authentication (empty with passkeys)."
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
  description = "Active Context-Based Restrictions (CBR) enforcement mode on the Workplane COS bucket."
  value       = module.team_console_core.cbr_enforcement_mode
}

output "repo_webhook_url" {
  description = "GitHub webhook URL for configuration as code (POST, application/json, push and pull request events)."
  value       = module.team_console_core.repo_webhook_url
}

output "repo_webhook_secret" {
  description = "Secret to enter in the GitHub webhook so Workplane can verify each delivery. After a rotation (rotate_repo_webhook_secret) this is the new secret; the previous one keeps working for 7 days."
  value       = module.team_console_core.repo_webhook_secret
  sensitive   = true
}

output "repo_next_steps" {
  description = "How to finish linking the GitHub repo that holds the Workplane configuration."
  value       = module.team_console_core.repo_next_steps
}

output "orchestrate_registration_status" {
  description = "watsonx Orchestrate deploy-time registration (auto_register_orchestrate): off, or attempted (the deploy log has the result)."
  value       = module.team_console_core.orchestrate_registration_status
}

output "orchestrate_guided_steps_url" {
  description = "Guided steps to add Workplane to watsonx Orchestrate by hand (fallback when registration fails)."
  value       = module.team_console_core.orchestrate_guided_steps_url
}

output "deploy_trusted_profile_id" {
  description = "Trusted profile IBM Cloud Projects deploys one click deploy configurations with (null when one_click_deploy_profile = false)."
  value       = module.team_console_core.deploy_trusted_profile_id
}

output "deploy_access_group_id" {
  description = "Access group with the one click deploy profile's access: resources in the Workplane resource group, plus account-wide IAM Identity roles IBM's model requires. Add policies here for templates that need more."
  value       = module.team_console_core.deploy_access_group_id
}
