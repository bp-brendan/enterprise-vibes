# One click deploy's trusted profile (one_click_deploy_profile, on by default): IBM's documented Projects model
# (IAM Identity creator roles for the temporary service ID, the profile's own access group) plus deploy access to
# the Workplane resource group only. Nothing else is account-wide, and turning the input off creates none of it.

run "deploy_profile_least_privilege" {
  command = plan

  providers = {
    ibm     = ibm
    random  = random
    restapi = restapi
    time    = time
    http    = http
  }

  variables {
    enable_watsonx_ai            = false
    existing_resource_group_name = "team-rg"
  }

  assert {
    condition     = length(module.team_console_core.deploy_access_policies) == 5
    error_message = "The Deploys access group gets exactly five policies: IAM Identity, its own group, the resource group, the services in it and the team catalog."
  }
  assert {
    condition     = toset(one([for p in module.team_console_core.deploy_access_policies : p.roles if p.service == "globalcatalog-collection"])) == toset(["Viewer"])
    error_message = "The deploy profile reads the team catalog and must not be able to change approved templates: Viewer only."
  }
  assert {
    condition     = toset(one([for p in module.team_console_core.deploy_access_policies : p.roles if p.service == "iam-identity"])) == toset(["Service ID creator", "User API key creator", "Administrator"])
    error_message = "IAM Identity gets IBM's documented roles for the temporary service ID and API key, and no more."
  }
  assert {
    condition     = alltrue([for p in module.team_console_core.deploy_access_policies : p.resource_group_id == "0123456789abcdef0123456789abcdef" if p.service == "all-services"]) # pragma: allowlist secret
    error_message = "Deploy access must be scoped to the Workplane resource group."
  }
  assert {
    condition     = alltrue([for p in module.team_console_core.deploy_access_policies : p.resource_group_id != null && p.resource_group_id != "" if contains(p.roles, "Administrator") && !contains(["iam-identity", "iam-groups"], p.service)])
    error_message = "Administrator on services is scoped to the Workplane resource group only, never account-wide."
  }
  assert {
    condition     = toset(one([for p in module.team_console_core.deploy_access_policies : p.roles if p.service == "all-services"])) == toset(["Administrator", "Manager"])
    error_message = "Services in the group get Administrator and Manager (service-to-service authorizations inside the group), nothing more."
  }
}

run "deploy_profile_opt_out" {
  command = plan

  providers = {
    ibm     = ibm
    random  = random
    restapi = restapi
    time    = time
    http    = http
  }

  variables {
    enable_watsonx_ai        = false
    one_click_deploy_profile = false
  }

  assert {
    condition     = length(module.team_console_core.deploy_access_policies) == 0 && module.team_console_core.deploy_trusted_profile_id == null
    error_message = "one_click_deploy_profile = false must create no deploy profile, access group or policies."
  }
}

# deploy_allowed_resource_groups: each extra group gets the same two resource-group-scoped policies, nothing wider.
run "deploy_profile_allowed_groups" {
  command = plan

  providers = {
    ibm     = ibm
    random  = random
    restapi = restapi
    time    = time
    http    = http
  }

  variables {
    enable_watsonx_ai              = false
    existing_resource_group_name   = "team-rg"
    deploy_allowed_resource_groups = ["team-rg", "sandbox-rg", "sandbox-rg"]
  }

  assert {
    condition     = length(module.team_console_core.deploy_access_policies) == 7
    error_message = "One extra group (Workplane's own and duplicates skipped) adds exactly two policies: Viewer on the group and Administrator and Manager on its services."
  }
  assert {
    condition     = alltrue([for p in module.team_console_core.deploy_access_policies : p.resource_group_id != null && p.resource_group_id != "" if contains(p.roles, "Administrator") && !contains(["iam-identity", "iam-groups"], p.service)])
    error_message = "Administrator on services in an allowed group is scoped to that group, never account-wide."
  }
  assert {
    condition     = join(",", module.team_console_core.deploy_allowed_resource_groups) == "sandbox-rg"
    error_message = "The app gets the extra group, without Workplane's own."
  }
}

# The account's default group is Workplane's own (resource_group_mode = default): listing it again adds no policies.
run "deploy_profile_default_group_not_duplicated" {
  command = plan

  providers = {
    ibm     = ibm
    random  = random
    restapi = restapi
    time    = time
    http    = http
  }

  override_data {
    target = module.team_console_core.data.ibm_resource_group.default[0]
    values = {
      id   = "0123456789abcdef0123456789abcdef" # pragma: allowlist secret
      name = "Default"
    }
  }

  variables {
    enable_watsonx_ai              = false
    resource_group_mode            = "default"
    deploy_allowed_resource_groups = ["default", "sandbox-rg"]
  }

  assert {
    condition     = join(",", module.team_console_core.deploy_allowed_resource_groups) == "sandbox-rg"
    error_message = "Workplane's own (default) group is never an extra group."
  }
  assert {
    condition     = length(module.team_console_core.deploy_access_policies) == 7
    error_message = "Only the one real extra group adds policies."
  }
}

# A fleet_policy default can't add more extra groups than the input allows (4).
run "deploy_profile_fleet_policy_cap" {
  command = plan

  providers = {
    ibm     = ibm
    random  = random
    restapi = restapi
    time    = time
    http    = http
  }

  variables {
    enable_watsonx_ai            = false
    existing_resource_group_name = "team-rg"
    fleet_policy                 = "{\"defaults\":{\"deploy.allowedResourceGroups\":[\"a-rg\",\"b-rg\",\"c-rg\",\"d-rg\",\"e-rg\",\"f-rg\"]}}"
  }

  assert {
    condition     = length(module.team_console_core.deploy_allowed_resource_groups) == 4
    error_message = "At most 4 extra groups, like deploy_allowed_resource_groups."
  }
}

# Without the deploy profile, no extra groups are looked up or sent to the app.
run "deploy_profile_off_no_extra_groups" {
  command = plan

  providers = {
    ibm     = ibm
    random  = random
    restapi = restapi
    time    = time
    http    = http
  }

  variables {
    enable_watsonx_ai              = false
    one_click_deploy_profile       = false
    existing_resource_group_name   = "team-rg"
    deploy_allowed_resource_groups = ["sandbox-rg"]
  }

  assert {
    condition     = length(module.team_console_core.deploy_allowed_resource_groups) == 0 && length(module.team_console_core.deploy_access_policies) == 0
    error_message = "one_click_deploy_profile = false: no extra groups, no lookups, nothing for the app."
  }
}

# IBM Cloud Projects' one-time service authorizations: none in the account (the mock lists no policies), so the plan warns.
run "projects_authorizations_missing" {
  command = plan

  providers = {
    ibm     = ibm
    random  = random
    restapi = restapi
    time    = time
    http    = http
  }

  variables {
    enable_watsonx_ai            = false
    existing_resource_group_name = "team-rg"
  }

  override_data {
    target = module.team_console_core.data.http.service_authorizations
    values = {
      status_code   = 200
      response_body = "{\"policies\":[{\"type\":\"authorization\",\"subjects\":[{\"attributes\":[{\"name\":\"serviceName\",\"value\":\"project\"}]}],\"resources\":[{\"attributes\":[{\"name\":\"serviceName\",\"value\":\"schematics\"}]}]}]}"
    }
  }

  expect_failures = [check.projects_authorizations]
}

# Lite instances outside the groups deploys reach: the plan says which, and how to allow it.
run "deploy_lite_outside" {
  command = plan

  providers = {
    ibm     = ibm
    random  = random
    restapi = restapi
    time    = time
    http    = http
  }

  variables {
    enable_watsonx_ai            = false
    existing_resource_group_name = "team-rg"
  }

  override_data {
    target = module.team_console_core.data.http.lite_instances
    values = {
      status_code   = 200
      response_body = "{\"resources\":[{\"name\":\"team-cos\",\"state\":\"active\",\"crn\":\"crn:v1:bluemix:public:cloud-object-storage:global:a/0123456789abcdef0123456789abcdef:11111111-1111-4111-8111-111111111111::\",\"resource_group_id\":\"another-group\"}]}" # pragma: allowlist secret
    }
  }

  expect_failures = [check.deploy_lite_instances]
}
