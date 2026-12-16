# Least privilege for the two team access groups. Members and Admins work through the app, whose trusted profile
# alone reads and writes the config bucket (settings, the audit log, MCP keys, OAuth grants), so neither group may
# get a bucket policy. Members are view-only in IBM Cloud Projects (Viewer): Workplane's own trusted profile creates,
# validates, approves and deploys, so members can't deploy (or use the one click deploy profile) from the IBM Cloud
# console. Admins keep Administrator, which includes Editor.

run "access_groups_least_privilege" {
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
    condition     = !contains([for p in module.team_console_core.access_group_policies.users : p.service], "cloud-object-storage")
    error_message = "The Users access group must not get a policy on the config bucket."
  }
  assert {
    condition     = !contains([for p in module.team_console_core.access_group_policies.admins : p.service], "cloud-object-storage")
    error_message = "The Admins access group must not get a policy on the config bucket."
  }
  assert {
    condition     = alltrue([for p in module.team_console_core.access_group_policies.users : !contains(p.roles, "Administrator") && !contains(p.roles, "Manager")])
    error_message = "The Users access group must not get Administrator or Manager on any service."
  }
  assert {
    condition     = toset(one([for p in module.team_console_core.access_group_policies.users : p.roles if p.service == "project"])) == toset(["Viewer"])
    error_message = "Members get Projects Viewer only: Workplane deploys for them, so they can't deploy from the IBM Cloud console."
  }
  assert {
    condition     = toset(one([for p in module.team_console_core.access_group_policies.admins : p.roles if p.service == "project"])) == toset(["Administrator"])
    error_message = "Admins keep Projects Administrator (Editor and more) so they can still deploy and fix configurations in IBM Cloud Projects."
  }
  assert {
    condition     = contains(module.team_console_core.console_project_roles, "Editor")
    error_message = "Workplane's own trusted profile needs Projects Editor to validate, approve and deploy."
  }
  assert {
    condition     = length(module.team_console_core.console_project_create_policies) == 0
    error_message = "Workplane gets no account-wide Projects role unless project_create_role is set."
  }
  # IBM documents Viewer on the resource group itself for creating a project.
  assert {
    condition     = module.team_console_core.console_resource_group_policy.resource_type == "resource-group" && module.team_console_core.console_resource_group_policy.resource == "0123456789abcdef0123456789abcdef" && toset(module.team_console_core.console_resource_group_policy.roles) == toset(["Viewer"]) # pragma: allowlist secret
    error_message = "Workplane's own trusted profile needs Viewer (and no more) on its resource group itself to create projects in it."
  }
  assert {
    condition     = toset(module.team_console_core.console_resource_group_policy.schematics) == toset(["Reader", "Editor", "Manager"])
    error_message = "IBM documents Schematics Editor and Manager for creating projects; Reader reads their state."
  }
}

# The opt-in: IBM Cloud checks creating a project against the whole account. One policy, the named role only, Projects only.
run "project_create_role_is_opt_in" {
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
    project_create_role          = "Workplane Project Creator"
  }

  assert {
    condition     = length(module.team_console_core.console_project_create_policies) == 1 && toset(one(module.team_console_core.console_project_create_policies).roles) == toset(["Workplane Project Creator"]) && one(module.team_console_core.console_project_create_policies).service == "project"
    error_message = "project_create_role gives the console profile that one role on Projects, and nothing else."
  }
  assert {
    condition     = contains(module.team_console_core.console_project_roles, "Editor")
    error_message = "The group-scoped Editor stays: it does everything after the create."
  }
}

run "project_create_role_refuses_administrator" {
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
    project_create_role          = "Administrator"
  }

  expect_failures = [var.project_create_role]
}
