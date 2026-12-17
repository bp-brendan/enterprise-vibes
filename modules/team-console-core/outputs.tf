output "workplane_url" {
  description = "URL of the deployed Workplane Code Engine application."
  value       = ibm_code_engine_app.console.endpoint
}

output "workplane_launch_url" {
  description = "One-time launch link for the first Admin: opens passkey setup (with App ID, signs the deployer in once). Works once, for 7 days after it was issued (rotate_bootstrap_token, or a change of sign-in method, issues a new one)."
  # With passkeys the token is in the fragment, which browsers never send, so it stays out of request logs.
  value     = local.use_appid ? "${ibm_code_engine_app.console.endpoint}/launch?token=${random_password.bootstrap_token.result}" : "${ibm_code_engine_app.console.endpoint}/auth/passkey#launch=${random_password.bootstrap_token.result}"
  sensitive = true
}

output "launch_link_issued_at" {
  description = "When the current launch link was issued, as the app is told it; the link works for 7 days from then (see ci/tftest/team-console/launch-link.tftest.hcl)."
  value       = one([for e in ibm_code_engine_app.console.run_env_variables : e.value if e.name == "BOOTSTRAP_TOKEN_ISSUED_AT"])
}

output "watsonx_project_note" {
  description = "What an undeploy does with the watsonx.ai project behind Ask (empty without one)."
  value       = try(module.watsonx_project[0].undeploy_note, "")
}

output "team_catalog_id" {
  description = "ID of the dedicated Private Team Catalog."
  value       = ibm_cm_catalog.team_catalog.id
}

output "team_catalog_includes_public_products" {
  description = "Whether the Private Team Catalog also shows every IBM Cloud public catalog product (always false)."
  value       = one(ibm_cm_catalog.team_catalog.catalog_filters[*].include_all)
}

output "team_catalog_url" {
  description = "Direct IBM Cloud Console URL to administer the Team Catalog."
  value       = "https://cloud.ibm.com/catalog#private_catalog?catalogId=${ibm_cm_catalog.team_catalog.id}"
}

output "users_access_group_id" {
  description = "IAM Access Group ID for Workplane Users."
  value       = ibm_iam_access_group.team_users.id
}

output "admins_access_group_id" {
  description = "IAM Access Group ID for Workplane Admins."
  value       = ibm_iam_access_group.team_admins.id
}

output "mcp_endpoint_url" {
  description = "Shared Team MCP Server endpoint (Streamable HTTP JSON-RPC)."
  value       = "${ibm_code_engine_app.console.endpoint}/mcp"
}

output "mcp_api_token" {
  description = "Bearer token used by external AI agents (IBM Bob, Claude, Cursor) to connect to the shared Team MCP Server."
  value       = random_password.mcp_api_token.result
  sensitive   = true
}

output "skills_bundle_url" {
  description = "Download URL for the Team Skills ZIP bundle (.bob/skills/)."
  value       = "${ibm_code_engine_app.console.endpoint}/api/skills/bundle.zip"
}

output "resource_group_id" {
  description = "ID of the IBM Cloud Resource Group hosting Workplane resources."
  value       = local.resource_group_id
}

output "resource_group_note" {
  description = "Which resource group Workplane uses and why."
  value       = local.resource_group_note
}

output "cos_bucket_name" {
  description = "Name of the Cloud Object Storage bucket persisting Workplane config, notes, and skills."
  value       = ibm_cos_bucket.config.bucket_name
}

output "signin_method" {
  description = "How people sign in to Workplane: passkey or app-id. It is app-id when signin_method says so, when a Company SSO input is set, or when an existing App ID instance is reused."
  value       = local.signin_method
}

output "appid_tenant_id" {
  description = "App ID tenant GUID used for Workplane authentication (empty with passkeys)."
  value       = local.appid_guid
}

output "appid_footprint" {
  description = "What App ID adds to this deployment: resource counts, the trusted profile's App ID policy and the app's App ID settings. Everything is empty with passkeys (see ci/tftest/team-console/signin-method.tftest.hcl)."
  value = {
    instances = length(ibm_resource_instance.appid)
    policies  = length(ibm_iam_trusted_profile_policy.console_appid)
    saml      = length(module.saml_sso)
    settings = sum([for r in [
      ibm_appid_application.console, ibm_appid_idp_cloud_directory.team, ibm_appid_idp_google.team, ibm_appid_idp_facebook.disabled,
      ibm_appid_redirect_urls.console, ibm_appid_theme_color.console, ibm_appid_theme_text.console,
    ] : length(r)])
    app_env = sort([for e in ibm_code_engine_app.console.run_env_variables : e.name if startswith(e.name, "APPID_") || e.name == "OWNER_SIGNIN"])
    method  = one([for e in ibm_code_engine_app.console.run_env_variables : e.value if e.name == "SIGNIN_METHOD"])
  }
}

output "sso_sp_entity_id" {
  description = "App ID SAML service provider entity ID (empty when Company SSO is disabled)."
  value       = local.sso_enabled ? module.saml_sso[0].sp_entity_id : ""
}

output "sso_acs_url" {
  description = "App ID SAML assertion consumer service URL (empty when Company SSO is disabled)."
  value       = local.sso_enabled ? module.saml_sso[0].acs_url : ""
}

output "sso_sp_metadata" {
  description = "App ID SAML service provider metadata XML (empty when Company SSO is disabled)."
  value       = local.sso_enabled ? module.saml_sso[0].sp_metadata : ""
}

output "cbr_enforcement_mode" {
  description = "Active Context-Based Restrictions (CBR) enforcement mode for the Workplane COS bucket."
  value       = var.cbr_enforcement_mode
}

output "repo_webhook_url" {
  description = "GitHub webhook URL for configuration as code (POST, application/json, push and pull request events)."
  value       = local.repo_webhook_url
}

output "repo_webhook_secret" {
  description = "Secret to enter in the GitHub webhook so Workplane can verify each delivery. After a rotation (rotate_repo_webhook_secret) this is the new secret; the previous one keeps working for 7 days."
  value       = local.repo_webhook_secret
  sensitive   = true
}

output "repo_next_steps" {
  description = "How to finish linking the GitHub repo that holds the Workplane configuration."
  value = var.team_repo == "" ? "No repo linked. To keep Workplane configuration as code, redeploy with team_repo (and github_token to save changes), or link a repo in Settings > Repo." : join(" ", [
    "In github.com/${var.team_repo}: Settings > Webhooks > Add webhook.",
    "Payload URL: ${local.repo_webhook_url}. Content type: application/json.",
    "Secret: the repo_webhook_secret output. Events: pushes and pull requests.",
    "Then open Workplane > Settings > Repo; if ${var.team_repo_path}/ is empty, click Export current console to repo.",
  ])
}

output "orchestrate_registration_status" {
  description = "watsonx Orchestrate deploy-time registration (auto_register_orchestrate). The result of each attempt is the \"watsonx Orchestrate registration:\" line in the deploy log; Workplane's MCP keys list shows when Orchestrate first used the \"watsonx Orchestrate (deploy)\" key."
  value = (
    !local.orchestrate_auto_register ? "off" :
    var.orchestrate_instance_crn == "" ? "off: set orchestrate_instance_crn to register Workplane in watsonx Orchestrate" :
    "attempted: see the \"watsonx Orchestrate registration:\" line in the deploy log (toolkit \"workplane\", ${ibm_code_engine_app.console.endpoint}/mcp)"
  )
}

output "orchestrate_guided_steps_url" {
  description = "Guided steps to add Workplane to watsonx Orchestrate by hand (also the fallback when deploy-time registration fails)."
  value       = local.orchestrate_guided_steps
}

output "access_group_members" {
  description = "IBMids in the Users and Admins access groups as Terraform last saw them, and the IAM IDs it adds as seeds. Terraform only adds members; it never removes one (see ci/tftest/team-console/members.tftest.hcl)."
  value = {
    users      = try(ibm_iam_access_group_members.seed_users[0].ibm_ids, [])
    admins     = try(ibm_iam_access_group_members.seed_admins[0].ibm_ids, [])
    seed_added = try(terraform_data.seed_members[0].triggers_replace.iam_ids, [])
  }
}

output "access_group_policies" {
  description = "Service and roles of each policy the Users and Admins access groups get (\"resource-group\" for the resource group itself). Neither group gets the config bucket (see ci/tftest/team-console/access.tftest.hcl)."
  value = {
    users = [
      for p in concat([
        ibm_iam_access_group_policy.users_rg,
        ibm_iam_access_group_policy.users_catalog,
        ibm_iam_access_group_policy.users_projects,
        ibm_iam_access_group_policy.users_iam_groups,
        ibm_iam_access_group_policy.users_codeengine,
      ], ibm_iam_access_group_policy.users_watsonx) : { service = coalesce(try(p.resources[0].service, null), "resource-group"), roles = p.roles }
    ]
    admins = [
      for p in concat([
        ibm_iam_access_group_policy.admins_catalog,
        ibm_iam_access_group_policy.admins_projects,
        ibm_iam_access_group_policy.admins_iam_groups_users,
        ibm_iam_access_group_policy.admins_iam_groups_admins,
        ibm_iam_access_group_policy.admins_codeengine,
      ], ibm_iam_access_group_policy.admins_watsonx) : { service = coalesce(try(p.resources[0].service, null), "resource-group"), roles = p.roles }
    ]
  }
}

output "console_project_roles" {
  description = "IBM Cloud Projects roles of Workplane's own trusted profile in its resource group. It creates, validates, approves and deploys projects for members, who are Viewers (see ci/tftest/team-console/access.tftest.hcl)."
  value       = ibm_iam_trusted_profile_policy.console_projects.roles
}

output "project_creation_note" {
  description = "Empty when Workplane can create projects. Otherwise why not, and the commands an account administrator runs to turn it on."
  value       = local.project_creation_note
}

output "project_creators" {
  description = "The access group that lets Workplane create projects, its members, the custom role's actions and the account's existing role with them, if any (see ci/tftest/team-console/access.tftest.hcl). Null with create_projects = false."
  value = var.create_projects ? {
    group_name    = ibm_iam_access_group.project_creators[0].name
    actions       = local.project_creator_actions
    existing_role = try(local.project_creator_role.display_name, "")
    commands      = local.project_creation_commands
    changed       = local.project_creator_changed
  } : null
}

output "console_resource_group_policy" {
  description = "Roles of Workplane's own trusted profile on its resource group itself and on Schematics in it: what IBM Cloud requires, with Projects Editor, to create a project (see ci/tftest/team-console/access.tftest.hcl)."
  value = {
    resource_type = ibm_iam_trusted_profile_policy.console_resource_group.resources[0].resource_type
    resource      = ibm_iam_trusted_profile_policy.console_resource_group.resources[0].resource
    roles         = ibm_iam_trusted_profile_policy.console_resource_group.roles
    schematics    = ibm_iam_trusted_profile_policy.teardown_schematics.roles
  }
}

output "projects_authorizations_note" {
  description = "Empty when IBM Cloud Projects has its one-time service authorizations in this account (or they can't be read); otherwise what's missing and how an account administrator adds them."
  value       = local.projects_authorizations_note
}

output "deploy_lite_note" {
  description = "Empty unless the account's free Lite instances are in a resource group one click deploys can't reach; then which ones, and how to allow it."
  value       = local.deploy_lite_note
}

output "deploy_trusted_profile_id" {
  description = "Trusted profile IBM Cloud Projects deploys one click deploy configurations with (null when one_click_deploy_profile = false). The app gets it as PROJECT_DEPLOY_TRUSTED_PROFILE_ID."
  value       = try(ibm_iam_trusted_profile.deploy[0].id, null)
}

output "deploy_allowed_resource_groups" {
  description = "Other resource groups team catalog deploys may use besides Workplane's own (deploy_allowed_resource_groups plus any fleet_policy default, Workplane's own group left out, at most 4). Empty when one_click_deploy_profile = false: the app gets them as DEPLOY_ALLOWED_RESOURCE_GROUPS only with the deploy profile."
  value       = var.one_click_deploy_profile ? local.deploy_extra_resource_groups : []
}

output "deploy_access_group_id" {
  description = "IAM Access Group whose policies IBM Cloud Projects uses for one click deploys (null when one_click_deploy_profile = false). Its resource access is the Workplane resource group plus any deploy_allowed_resource_groups (Administrator and Manager on the services in them, scoped to those groups); its IAM Identity roles are account-wide. Add policies here for templates that need more."
  value       = try(ibm_iam_access_group.deploy[0].id, null)
}

output "deploy_access_policies" {
  description = "Service, roles and scope of each policy in the Deploys access group (empty when one_click_deploy_profile = false); see ci/tftest/team-console/deploy.tftest.hcl."
  value = [
    for p in concat(ibm_iam_access_group_policy.deploy_identity, ibm_iam_access_group_policy.deploy_group, ibm_iam_access_group_policy.deploy_resource_group, ibm_iam_access_group_policy.deploy_services, ibm_iam_access_group_policy.deploy_catalog, values(ibm_iam_access_group_policy.deploy_extra_resource_group), values(ibm_iam_access_group_policy.deploy_extra_services)) : {
      service           = coalesce(try(p.resources[0].service, null), try(p.resources[0].resource_type, null), "all-services")
      roles             = p.roles
      resource_group_id = try(p.resources[0].resource_group_id, null)
      resource          = try(p.resources[0].resource, null)
    }
  ]
}
