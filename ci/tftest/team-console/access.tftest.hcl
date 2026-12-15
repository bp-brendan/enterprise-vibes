# Least privilege for the two team access groups. Members and Admins work through the app, whose trusted profile
# alone reads and writes the config bucket (settings, the audit log, MCP keys, OAuth grants), so neither group may
# get a bucket policy. Members keep Projects Editor (needed to approve and deploy the drafts Workplane creates) but
# never Administrator.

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
    enable_watsonx_ai = false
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
    condition     = toset(one([for p in module.team_console_core.access_group_policies.users : p.roles if p.service == "project"])) == toset(["Viewer", "Editor"])
    error_message = "Members need Projects Viewer and Editor (to deploy the drafts Workplane creates), and no more."
  }
}
