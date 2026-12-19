data "ibm_iam_auth_token" "deployer" {}

locals {
  # Settings from the DA inputs, as one base64 JSON value. Workplane applies it at startup when it changes.
  workplane_da_config = base64encode(jsonencode({
    console = merge(var.workplane_config == "" ? {} : jsondecode(var.workplane_config), { sampleData = var.show_sample_data })
    notes   = var.team_notes
    catalog = var.team_catalog == "" ? null : jsondecode(var.team_catalog)
    skills  = var.team_skills == "" ? {} : jsondecode(var.team_skills)
  }))

  name_prefix      = "${var.prefix}-${random_string.suffix.result}"
  console_app_name = "${local.name_prefix}-console"
  clean_team_name  = trimspace(var.team_name)

  # watsonx Orchestrate deploy-time registration (auto_register_orchestrate): only with an instance CRN.
  # CRN: crn:v1:<cname>:<ctype>:watsonx-orchestrate:<region>:a/<account>:<instance guid>::
  # fleet_policy may set it ("orchestrate.autoRegister" in defaults); the Platform Team's value replaces the input.
  fleet_policy_defaults     = try(jsondecode(var.fleet_policy).defaults, {})
  orchestrate_auto_register = tobool(lookup(local.fleet_policy_defaults, "orchestrate.autoRegister", var.auto_register_orchestrate))
  orchestrate_register      = local.orchestrate_auto_register && var.orchestrate_instance_crn != ""
  orchestrate_write_access  = tobool(lookup(local.fleet_policy_defaults, "orchestrate.writeAccess", var.orchestrate_write_access))
  orchestrate_crn_parts     = split(":", var.orchestrate_instance_crn)
  orchestrate_region        = length(local.orchestrate_crn_parts) > 7 ? local.orchestrate_crn_parts[5] : ""
  orchestrate_instance_guid = length(local.orchestrate_crn_parts) > 7 ? local.orchestrate_crn_parts[7] : ""
  orchestrate_api_base      = "https://api.${local.orchestrate_region}.watson-orchestrate.cloud.ibm.com/instances/${local.orchestrate_instance_guid}"
  orchestrate_mcp_key       = local.orchestrate_register ? sensitive("tc_mcp_${random_password.orchestrate_mcp_key[0].result}") : ""
  orchestrate_guided_steps  = "https://github.com/bp-brendan/enterprise-vibes/blob/main/docs/team-console.md#watsonx-orchestrate"

  # External AI for Ask: fleet_policy "assistant.provider" / "assistant.fallbackToWatsonx" replace the inputs.
  # Secret CRN: crn:v1:<cname>:<ctype>:secrets-manager:<region>:a/<account>:<instance guid>:secret:<secret id>
  ai_provider            = tostring(lookup(local.fleet_policy_defaults, "assistant.provider", var.ai_provider))
  ai_fallback_to_watsonx = tobool(lookup(local.fleet_policy_defaults, "assistant.fallbackToWatsonx", var.ai_fallback_to_watsonx))
  llm_external           = local.ai_provider == "openai_compatible"
  llm_api_key_set        = local.llm_external && nonsensitive(trimspace(var.llm_api_key) != "")
  llm_secret_parts       = split(":", var.llm_api_key_secret_crn)
  llm_secret_set         = local.llm_external && length(local.llm_secret_parts) == 10

  # Whether a GitHub token was given (the token itself stays sensitive; only this flag is not).
  github_token_set = nonsensitive(trimspace(var.github_token) != "")
  repo_webhook_url = "${ibm_code_engine_app.console.endpoint}/hooks/github"

  # Decode deploying IAM access token JWT payload to infer email & account_id automatically.
  jwt_parts       = split(".", data.ibm_iam_auth_token.deployer.iam_access_token)
  jwt_payload_b64 = length(local.jwt_parts) > 1 ? local.jwt_parts[1] : ""
  jwt_pad_len     = (4 - length(local.jwt_payload_b64) % 4) % 4
  jwt_b64_std     = replace(replace("${local.jwt_payload_b64}${substr("===", 0, local.jwt_pad_len)}", "-", "+"), "_", "/")
  jwt_claims      = jsondecode(local.jwt_payload_b64 != "" ? base64decode(local.jwt_b64_std) : "{}")

  deployer_email      = try(trimspace(local.jwt_claims["email"]), "")
  deployer_account_id = try(local.jwt_claims["account"]["bss"], "")
  deployer_iam_token  = sensitive(data.ibm_iam_auth_token.deployer.iam_access_token)

  seed_admin_emails = distinct(compact(concat(
    [for e in var.admin_emails : lower(trimspace(e))],
    local.deployer_email != "" ? [lower(local.deployer_email)] : []
  )))

  # Resource group: an existing one by name, else this configuration's own group (made earlier, or now when
  # resource_group_mode = "dedicated"), else the account's default group ("default", or Lite accounts).
  use_existing_rg          = var.existing_resource_group_name != null && try(trimspace(var.existing_resource_group_name), "") != ""
  account_resource_groups  = local.use_existing_rg ? [] : try(jsondecode(data.http.resource_groups[0].response_body).resources, [])
  own_resource_group_names = [for g in local.account_resource_groups : g.name if can(regex("^${var.prefix}-([a-z0-9]{4}-rg|workplane-[a-z0-9]{4})$", g.name))]
  account_type             = upper(try(jsondecode(data.http.account[0].response_body).entity.type, jsondecode(data.http.account[0].response_body).type, ""))
  rg_lite_fallback         = !local.use_existing_rg && var.resource_group_mode == "dedicated" && length(local.own_resource_group_names) == 0 && local.account_type == "LITE"
  create_rg                = !local.use_existing_rg && (length(local.own_resource_group_names) > 0 || (var.resource_group_mode == "dedicated" && !local.rg_lite_fallback))

  resource_group_id = (
    local.use_existing_rg ? data.ibm_resource_group.existing[0].id : (local.create_rg ? ibm_resource_group.new[0].id : data.ibm_resource_group.default[0].id)
  )

  # Workplane's own group by name (the app fills templates' resource group inputs with it) and the other groups team
  # catalog deploys may use: deploy_allowed_resource_groups plus any fleet_policy "deploy.allowedResourceGroups"
  # default, without Workplane's own group when it is named by input (for_each keys must be known at plan).
  resource_group_name = (
    local.use_existing_rg ? data.ibm_resource_group.existing[0].name : (local.create_rg ? ibm_resource_group.new[0].name : data.ibm_resource_group.default[0].name)
  )
  # Workplane's own group is never an "extra" one, whichever way it was chosen: by name (existing_resource_group_name),
  # the account's default group (resource_group_mode = default, or a Lite account), or the group Workplane creates
  # (its names follow own_resource_group_names' pattern; the random suffix isn't known at plan, so match the pattern).
  deploy_extra_candidates = distinct([
    for g in concat(var.deploy_allowed_resource_groups, try(tolist(local.fleet_policy_defaults["deploy.allowedResourceGroups"]), [])) : trimspace(g)
    if trimspace(g) != "" &&
    lower(trimspace(g)) != lower(try(trimspace(var.existing_resource_group_name), "")) &&
    !(!local.use_existing_rg && !local.create_rg && lower(trimspace(g)) == lower(try(data.ibm_resource_group.default[0].name, "default"))) &&
    !(local.create_rg && can(regex("^${var.prefix}-([a-z0-9]{4}-rg|workplane-[a-z0-9]{4})$", trimspace(g))))
  ])
  # At most 4 extra groups, like the input (a fleet_policy default can't add more than the input allows).
  deploy_extra_resource_groups = slice(local.deploy_extra_candidates, 0, min(4, length(local.deploy_extra_candidates)))

  resource_group_note = (
    local.use_existing_rg ? "Workplane uses the existing resource group ${try(trimspace(var.existing_resource_group_name), "")}." :
    local.rg_lite_fallback ? "This is a Lite account, which allows only one resource group, so Workplane uses the default resource group. Code Engine, which Workplane runs on, needs a Pay-As-You-Go (or Subscription) account: upgrade it first, then set resource_group_mode = dedicated to give Workplane its own group." :
    local.create_rg ? "Workplane has its own resource group; the Users and Admins access groups and Team Catalog projects are scoped to it." :
    "Workplane uses the account's default resource group (resource_group_mode = default)."
  )

  # Cloud Object Storage resolution: explicit CRN > auto-detected Lite > create new Lite
  explicit_cos_crn    = var.existing_cos_instance_crn != null ? trimspace(var.existing_cos_instance_crn) : ""
  create_cos_instance = local.explicit_cos_crn == "" && local.auto_cos_crn == null
  cos_crn             = local.explicit_cos_crn != "" ? local.explicit_cos_crn : (local.auto_cos_crn != null ? local.auto_cos_crn : ibm_resource_instance.cos[0].id)
  cos_guid            = split(":", local.cos_crn)[7]
  cos_public_endpoint = "https://s3.${var.region}.cloud-object-storage.appdomain.cloud"
  cos_direct_endpoint = "https://s3.direct.${var.region}.cloud-object-storage.appdomain.cloud"
  cos_endpoint        = var.cbr_enforcement_mode == "enabled" ? local.cos_direct_endpoint : local.cos_public_endpoint

  # Sign-in method (signin_method). Company SSO and a reused App ID instance only work with App ID, so either one means
  # app-id. With passkeys nothing below touches App ID: no instance, no policy, no API call, no setting for the app.
  # sso_display_name is only a label (it has a default) and doesn't count.
  sso_inputs_set = anytrue([
    for v in [var.sso_idp_metadata_xml, var.sso_idp_entity_id, var.sso_idp_sign_in_url, var.sso_idp_signing_certificate] : trimspace(v) != ""
  ])
  existing_appid_crn = var.existing_appid_instance_crn != null ? trimspace(var.existing_appid_instance_crn) : ""
  signin_method      = var.signin_method == "app-id" || local.sso_inputs_set || local.existing_appid_crn != "" ? "app-id" : "passkey"
  use_appid          = local.signin_method == "app-id"
  # What the launch link's token is tied to, besides rotate_bootstrap_token: a change of sign-in method issues a new link,
  # so it never locks the Admins out. Unchanged (null) for app-id, so deployments that stay on App ID keep their link.
  bootstrap_keepers = merge(
    local.use_appid ? {} : { signin_method = local.signin_method },
    var.rotate_bootstrap_token == null ? {} : { rotation = var.rotate_bootstrap_token }
  )

  # The one-time launch link, and the IBM Cloud console page that shows it (launch_link_page).
  # With passkeys the token is in the fragment, which browsers never send, so it stays out of request logs.
  launch_link      = local.use_appid ? "${ibm_code_engine_app.console.endpoint}/launch?token=${random_password.bootstrap_token.result}" : "${ibm_code_engine_app.console.endpoint}/auth/passkey#launch=${random_password.bootstrap_token.result}"
  launch_link_page = "https://cloud.ibm.com/containers/serverless/project/${var.region}/${ibm_code_engine_project.this.project_id}/config/secret/${ibm_code_engine_secret.launch_link.name}"

  # App ID resolution (signin_method = app-id only; empty with passkeys)
  create_appid_instance = local.use_appid && local.existing_appid_crn == ""
  appid_guid            = !local.use_appid ? "" : (local.create_appid_instance ? ibm_resource_instance.appid[0].guid : split(":", local.existing_appid_crn)[7])
  appid_region          = !local.use_appid ? "" : (local.create_appid_instance ? var.region : split(":", local.existing_appid_crn)[5])
  appid_management_url  = !local.use_appid ? "" : "https://${local.appid_region}.appid.cloud.ibm.com/management/v4/${local.appid_guid}"
  google_signin_enabled = var.owner_signin != "password"

  # Company SSO (SAML 2.0)
  sso_requested = trimspace(var.sso_idp_metadata_xml) != "" || trimspace(var.sso_idp_entity_id) != ""
  sso_enabled   = local.sso_requested && local.create_appid_instance

  # watsonx.ai resolution
  create_watsonx_ai       = var.enable_watsonx_ai && (var.existing_watsonx_ai_project_id == null || trimspace(coalesce(var.existing_watsonx_ai_project_id, " ")) == "")
  explicit_wx_runtime_crn = var.existing_watsonx_ai_runtime_crn != null ? trimspace(var.existing_watsonx_ai_runtime_crn) : ""
  module_wx_runtime_crn   = local.explicit_wx_runtime_crn != "" ? local.explicit_wx_runtime_crn : local.auto_wx_runtime_crn
  module_wx_studio_crn    = local.auto_wx_studio_crn
  # Only an existing project's ID is known here. The app finds one this deployment made by its name.
  watsonx_project_id    = var.enable_watsonx_ai && !local.create_watsonx_ai ? var.existing_watsonx_ai_project_id : ""
  watsonx_project_name  = "${local.name_prefix}-watsonx"
  watsonx_runtime_guid  = var.enable_watsonx_ai ? (local.create_watsonx_ai ? module.watsonx_ai[0].watsonx_ai_runtime_guid : (local.explicit_wx_runtime_crn != "" ? split(":", local.explicit_wx_runtime_crn)[7] : "")) : ""
  watsonx_runtime_bound = var.enable_watsonx_ai && (local.create_watsonx_ai || local.explicit_wx_runtime_crn != "")

  # The project ID from before the app looked after its project; "" otherwise (terraform_data.watsonx_project_member in main.tf).
  watsonx_known_project_id = try(tostring(terraform_data.watsonx_project_member[0].triggers_replace.project_id), "")

  watsonx_url = "https://${var.region}.ml.cloud.ibm.com"

  dataplatform_api_map = {
    "us-south" = "https://api.dataplatform.cloud.ibm.com"
    "eu-gb"    = "https://api.eu-gb.dataplatform.cloud.ibm.com"
    "eu-de"    = "https://api.eu-de.dataplatform.cloud.ibm.com"
    "jp-tok"   = "https://api.jp-tok.dataplatform.cloud.ibm.com"
    "au-syd"   = "https://api.au-syd.dai.cloud.ibm.com"
  }
  dataplatform_api = local.dataplatform_api_map[var.region]
  dataplatform_ui = {
    "us-south" = "https://dataplatform.cloud.ibm.com"
    "eu-gb"    = "https://eu-gb.dataplatform.cloud.ibm.com"
    "eu-de"    = "https://eu-de.dataplatform.cloud.ibm.com"
    "jp-tok"   = "https://jp-tok.dataplatform.cloud.ibm.com"
    "au-syd"   = "https://au-syd.dai.cloud.ibm.com"
  }[var.region]

  lite_plan_ids = {
    cos        = "2fdf0c08-2d32-4f46-84b5-32e0c92fffd8" # cloud-object-storage "lite"
    wx_runtime = "3f6acf43-ede8-413a-ac69-f8af3bb0cbfe" # pm-20 "lite"
    wx_studio  = "9536fed9-cf90-4acb-aebf-521f5b2d19fe" # data-science-experience "free-v1"
  }
  resource_controller_api = var.provider_visibility == "private" ? "https://private.resource-controller.cloud.ibm.com" : "https://resource-controller.cloud.ibm.com"
  lite_lookups = var.auto_reuse_lite_instances ? merge(
    local.explicit_cos_crn == "" ? { cos = local.lite_plan_ids.cos } : {},
    local.create_watsonx_ai && local.explicit_wx_runtime_crn == "" ? { wx_runtime = local.lite_plan_ids.wx_runtime } : {},
    local.create_watsonx_ai ? { wx_studio = local.lite_plan_ids.wx_studio } : {}
  ) : {}
  lite_candidates = {
    for k in keys(local.lite_plan_ids) : k => [
      for r in try(jsondecode(data.http.lite_instances[k].response_body).resources, []) : r
      if try(r.state, "") == "active" && (k == "cos" || try(r.region_id, "") == var.region)
    ]
  }
  auto_cos_crn        = try(terraform_data.lite_reuse["cos"].input, "") != "" ? terraform_data.lite_reuse["cos"].input : null
  auto_wx_runtime_crn = try(terraform_data.lite_reuse["wx_runtime"].input, "") != "" ? terraform_data.lite_reuse["wx_runtime"].input : null
  auto_wx_studio_crn  = try(terraform_data.lite_reuse["wx_studio"].input, "") != "" ? terraform_data.lite_reuse["wx_studio"].input : null

  # IBM's one-time authorizations for IBM Cloud Projects (data.http.service_authorizations), and which the deployer can't
  # see. An unreadable list counts as nothing missing: the app explains a validation that fails for this reason.
  iam_api                      = var.provider_visibility == "private" ? "https://private.iam.cloud.ibm.com" : "https://iam.cloud.ibm.com"
  service_authorizations       = try(data.http.service_authorizations[0].status_code == 200 ? jsondecode(data.http.service_authorizations[0].response_body).policies : null, null)
  projects_authorizations_need = { schematics = "Schematics", resource-group = "resource groups", globalcatalog-collection = "Catalog Management" }
  projects_authorizations_have = flatten([
    for p in coalesce(local.service_authorizations, []) : [
      for r in try(p.resources, []) : [for a in try(r.attributes, []) : a.value if contains(["serviceName", "resourceType"], a.name)]
    ] if anytrue(flatten([for s in try(p.subjects, []) : [for a in try(s.attributes, []) : a.name == "serviceName" && a.value == "project"]]))
  ])
  projects_authorizations_missing = local.service_authorizations == null ? [] : [for k, label in local.projects_authorizations_need : label if !contains(local.projects_authorizations_have, k)]
  projects_authorizations_note = length(local.projects_authorizations_missing) == 0 ? "" : join(" ", [
    "IBM Cloud Projects may not be set up in this account yet: the deploying identity can't see its authorizations for ${join(", ", local.projects_authorizations_missing)}, and projects can't validate or deploy without them.",
    "Once, as the account owner or an administrator, create any project at https://cloud.ibm.com/projects (IBM Cloud adds the authorizations; you can delete the project again).",
  ])

  # Creating projects (main.tf, "Creating projects"): the custom role, found by what it can do and not by its name, and
  # whether the deployment's group has it.
  project_creator_id      = "WorkplaneProjectCreator"
  project_creator_name    = "Workplane Project Creator"
  project_creator_actions = ["project.compliance.retrieve-zones", "resource-controller.instance.create"]
  project_creator_role = try([
    for r in jsondecode(data.http.project_roles[0].response_body).custom_roles : { crn = r.crn, display_name = r.display_name }
    if r.service_name == "project" && toset(r.actions) == toset(local.project_creator_actions)
  ][0], null)
  # The role by its name, when someone changed what it can do: the actions it has now. "" when it's as it should be or there
  # is none. Another role with the right actions is used all the same.
  project_creator_changed = local.project_creator_role != null ? "" : try(join(", ", [
    for r in jsondecode(data.http.project_roles[0].response_body).custom_roles : r.actions if r.service_name == "project" && r.name == local.project_creator_id
  ][0]), "")
  project_creation_before = try(length(jsondecode(data.http.project_creators_before[0].response_body).policies) > 0, false)
  project_creation_ready  = try(length(jsondecode(data.http.project_creators_after[0].response_body).policies) > 0, false)
  project_creation_commands = !var.create_projects ? "" : local.project_creator_changed != "" ? "set the role's actions back to exactly ${join(" and ", local.project_creator_actions)} in Manage > Access (IAM) > Roles (every Workplane in the account uses it), then deploy Workplane again" : join(" && ", concat(
    local.project_creator_role != null ? [] : ["ibmcloud iam role-create ${local.project_creator_id} --display-name \"${local.project_creator_name}\" --service-name project --actions ${join(",", local.project_creator_actions)}"],
    ["ibmcloud iam access-group-policy-create \"${ibm_iam_access_group.project_creators[0].name}\" --roles \"${try(local.project_creator_role.display_name, local.project_creator_name)}\" --service-name project"]
  ))
  project_creation_note = !var.create_projects ? "Off (create_projects = false): an Admin creates each empty project in IBM Cloud Projects, and Workplane takes it from there." : local.project_creation_ready ? "" : join(" ", [
    local.project_creator_changed != "" ? "Workplane can't create projects: the account's shared role ${local.project_creator_name} was changed and holds other actions now (${local.project_creator_changed})." : "Workplane can't create projects yet: the deploying identity couldn't set up the access, which IBM Cloud checks against the whole account.",
    local.project_creator_changed != "" ? "An account administrator can ${local.project_creation_commands}." : "An account administrator (Administrator on Role management and on IBM Cloud Projects) runs this once, with nothing to redeploy: ${local.project_creation_commands}",
    "Until then, an Admin creates each empty project in IBM Cloud Projects, and Workplane takes it from there.",
  ])

  # Lite instances Workplane found in the account (one per service per account) outside the groups deploys reach. Templates
  # that reuse them, such as Enterprise Vibes Clubhouse, look with the deploy profile's access and wouldn't see them.
  deploy_group_ids = concat([local.resource_group_id], [for g in data.ibm_resource_group.deploy_allowed : g.id])
  lite_outside = var.one_click_deploy_profile ? distinct(flatten([
    for k, list in local.lite_candidates : [for r in list : { name = try(r.name, k), group = try(r.resource_group_id, "") } if try(r.resource_group_id, "") != "" && !contains(local.deploy_group_ids, try(r.resource_group_id, ""))]
  ])) : []
  deploy_lite_note = length(local.lite_outside) == 0 ? "" : join(" ", [
    "Templates that reuse the account's free Lite instances can't see ${join(", ", [for i in local.lite_outside : i.name])}: one click deploys reach only Workplane's resource group and deploy_allowed_resource_groups.",
    "IBM Cloud allows one Lite instance per service, so such a deploy fails. To allow it, add the instances' resource group (${join(", ", distinct([for i in local.lite_outside : try([for g in local.account_resource_groups : g.name if g.id == i.group][0], i.group)]))}) to deploy_allowed_resource_groups; deploys can then manage everything in that group.",
  ])

  effective_tags = distinct(concat(
    var.resource_tags,
    ["env:${var.project_environment}"],
    var.project_id != null && trimspace(var.project_id) != "" ? ["ibm-project:${trimspace(var.project_id)}"] : []
  ))
}
