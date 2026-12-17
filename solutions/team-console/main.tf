module "team_console_core" {
  source = "../../modules/team-console-core"

  prefix                          = var.prefix
  team_name                       = var.team_name
  region                          = var.region
  admin_emails                    = var.admin_emails
  existing_resource_group_name    = var.existing_resource_group_name
  resource_group_mode             = var.resource_group_mode
  resource_tags                   = var.resource_tags
  app_image_reference             = var.app_image_reference
  enable_watsonx_ai               = var.enable_watsonx_ai
  watsonx_ai_model_id             = var.watsonx_ai_model_id
  auto_reuse_lite_instances       = var.auto_reuse_lite_instances
  existing_cos_instance_crn       = var.existing_cos_instance_crn
  existing_appid_instance_crn     = var.existing_appid_instance_crn
  existing_watsonx_ai_project_id  = var.existing_watsonx_ai_project_id
  existing_watsonx_ai_runtime_crn = var.existing_watsonx_ai_runtime_crn
  signin_method                   = var.signin_method
  owner_signin                    = var.owner_signin
  sso_display_name                = var.sso_display_name
  sso_idp_metadata_xml            = var.sso_idp_metadata_xml
  sso_idp_entity_id               = var.sso_idp_entity_id
  sso_idp_sign_in_url             = var.sso_idp_sign_in_url
  sso_idp_signing_certificate     = var.sso_idp_signing_certificate
  cbr_enforcement_mode            = var.cbr_enforcement_mode
  enable_invites                  = var.enable_invites
  team_repo                       = var.team_repo
  team_repo_branch                = var.team_repo_branch
  team_repo_path                  = var.team_repo_path
  github_token                    = var.github_token
  repo_sync_mode                  = var.repo_sync_mode
  allowed_admin_ips               = var.allowed_admin_ips
  project_environment             = var.project_environment
  project_id                      = var.project_id
  provider_visibility             = var.provider_visibility
  workplane_config                = var.workplane_config
  fleet_policy                    = var.fleet_policy
  team_notes                      = var.team_notes
  team_catalog                    = var.team_catalog
  team_skills                     = var.team_skills
  show_sample_data                = var.show_sample_data
  enable_project_discovery        = var.enable_project_discovery
  create_projects                 = var.create_projects
  one_click_deploy_profile        = var.one_click_deploy_profile
  deploy_allowed_resource_groups  = var.deploy_allowed_resource_groups
  mcp_user_tokens_enabled         = var.mcp_user_tokens_enabled
  ephemeral_teardown_mode         = var.ephemeral_teardown_mode
  workplane_plan                  = var.workplane_plan
  create_service_instance         = var.create_service_instance
  orchestrate_instance_crn        = var.orchestrate_instance_crn

  console_keep_warm          = var.console_keep_warm
  rotate_bootstrap_token     = var.rotate_bootstrap_token
  renew_ai_project           = var.renew_ai_project
  rotate_repo_webhook_secret = var.rotate_repo_webhook_secret
  auto_register_orchestrate  = var.auto_register_orchestrate
  orchestrate_write_access   = var.orchestrate_write_access
  ai_provider                = var.ai_provider
  ai_fallback_to_watsonx     = var.ai_fallback_to_watsonx
  llm_base_url               = var.llm_base_url
  llm_model                  = var.llm_model
  llm_api_key_secret_crn     = var.llm_api_key_secret_crn
  llm_api_key                = var.llm_api_key

  # Outbound notifications: direct Slack/Teams webhooks and optional Event Notifications.
  slack_webhook_url                       = var.slack_webhook_url
  teams_webhook_url                       = var.teams_webhook_url
  event_notifications_mode                = var.event_notifications_mode
  event_notifications_instance_crn        = var.event_notifications_instance_crn
  event_notifications_manage_destinations = var.event_notifications_manage_destinations
}

# Plan warnings for what one click deploys need from the account; both are outputs too. They live here, not in the
# module, so `terraform test` can expect them.
check "projects_authorizations" {
  assert {
    condition     = module.team_console_core.projects_authorizations_note == ""
    error_message = module.team_console_core.projects_authorizations_note
  }
}

check "deploy_lite_instances" {
  assert {
    condition     = module.team_console_core.deploy_lite_note == ""
    error_message = module.team_console_core.deploy_lite_note
  }
}
