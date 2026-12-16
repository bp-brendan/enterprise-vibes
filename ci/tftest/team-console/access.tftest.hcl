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
    condition     = toset(module.team_console_core.project_creators.actions) == toset(["resource-controller.instance.create", "project.compliance.retrieve-zones"])
    error_message = "The account-wide role can create projects and read compliance zones, and nothing else."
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

# IAM refuses a second role with the same actions, so the account's own is used, whatever it's called.
run "project_creation_uses_the_role_that_exists" {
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
    target = module.team_console_core.data.http.project_roles
    values = {
      status_code   = 200
      response_body = "{\"custom_roles\":[{\"crn\":\"crn:v1:bluemix:public:iam::a/1::customRole:Wider\",\"display_name\":\"Wider\",\"service_name\":\"project\",\"actions\":[\"resource-controller.instance.create\",\"project.compliance.retrieve-zones\",\"project.config.delete\"]},{\"crn\":\"crn:v1:bluemix:public:iam::a/1::customRole:MadeByHand\",\"display_name\":\"Made by hand\",\"service_name\":\"project\",\"actions\":[\"resource-controller.instance.create\",\"project.compliance.retrieve-zones\"]}],\"service_roles\":[],\"system_roles\":[]}"
    }
  }

  assert {
    condition     = module.team_console_core.project_creators.existing_role == "Made by hand"
    error_message = "The role with exactly these actions is used; one that can do more isn't."
  }
}

# Someone gave the shared role more (or other) actions: it isn't used, and the output says that, not "deploy again".
run "project_creation_shared_role_changed" {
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
    target = module.team_console_core.data.http.project_roles
    values = {
      status_code   = 200
      response_body = "{\"custom_roles\":[{\"crn\":\"crn:v1:bluemix:public:iam::a/1::customRole:WorkplaneProjectCreator\",\"name\":\"WorkplaneProjectCreator\",\"display_name\":\"Workplane Project Creator\",\"service_name\":\"project\",\"actions\":[\"resource-controller.instance.create\",\"project.compliance.retrieve-zones\",\"project.config.delete\"]}]}"
    }
  }

  assert {
    condition     = module.team_console_core.project_creators.existing_role == "" && strcontains(module.team_console_core.project_creators.changed, "project.config.delete") && strcontains(module.team_console_core.project_creators.commands, "back to exactly")
    error_message = "A changed shared role is named with its actions and how to put it back, and isn't used."
  }
}

run "project_creation_off" {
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
    create_projects              = false
  }

  assert {
    condition     = module.team_console_core.project_creators == null && startswith(output.project_creation_note, "Off (create_projects = false)")
    error_message = "create_projects = false: no account-wide access, and the output says what that means."
  }
  assert {
    condition     = contains(module.team_console_core.console_project_roles, "Editor")
    error_message = "The group-scoped Editor stays: it does everything after the create."
  }
}
