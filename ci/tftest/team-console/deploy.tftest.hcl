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
    condition     = length(module.team_console_core.deploy_access_policies) == 4
    error_message = "The Deploys access group gets exactly four policies: IAM Identity, its own group, the resource group and the services in it."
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
    condition     = alltrue([for p in module.team_console_core.deploy_access_policies : !contains(p.roles, "Administrator") if !contains(["iam-identity", "iam-groups"], p.service)])
    error_message = "Deploy access in the resource group stops at Editor and Manager; teams widen it for templates that need more."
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
    condition     = length(module.team_console_core.deploy_access_policies) == 6
    error_message = "One extra group (Workplane's own and duplicates skipped) adds exactly two policies: Viewer on the group and Editor and Manager on its services."
  }
  assert {
    condition     = alltrue([for p in module.team_console_core.deploy_access_policies : !contains(p.roles, "Administrator") if !contains(["iam-identity", "iam-groups"], p.service)])
    error_message = "Deploy access in an allowed group stops at Editor and Manager."
  }
}
