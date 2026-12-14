# Access group membership is additive: Terraform seeds the deployer and admin_emails but never removes a member
# added another way (a Teamspace invite). ibm_iam_access_group_members reads back every member of its group, so a
# person invited later shows up in state; the first run stands in for that by seeding an extra address, and the
# next plan, whose config no longer names it, must keep it.

# The first run applies against mocks: give the resources it chains together realistic IDs, and skip the
# provisioners that would call IBM Cloud.
override_resource {
  target = module.team_console_core.terraform_data.console_warmup
}
override_resource {
  target = module.team_console_core.ibm_resource_instance.cos[0]
  values = { id = "crn:v1:bluemix:public:cloud-object-storage:global:a/0123456789abcdef0123456789abcdef:01234567-89ab-cdef-0123-456789abcdef::", crn = "crn:v1:bluemix:public:cloud-object-storage:global:a/0123456789abcdef0123456789abcdef:01234567-89ab-cdef-0123-456789abcdef::", guid = "01234567-89ab-cdef-0123-456789abcdef" }
}
override_resource {
  target = module.team_console_core.ibm_code_engine_project.this
  values = { id = "01234567-89ab-cdef-0123-456789abcdef", project_id = "01234567-89ab-cdef-0123-456789abcdef" }
}

override_data {
  target = module.team_console_core.data.ibm_iam_users.seed[0]
  values = {
    users = [
      { user_id = "owner@example.com", email = "owner@example.com", iam_id = "IBMid-000000TEST" },
      { user_id = "invited@example.com", email = "invited@example.com", iam_id = "IBMid-000000INVT" },
      { user_id = "later@example.com", email = "later@example.com", iam_id = "IBMid-000000LATR" },
    ]
  }
}

run "seed_with_an_extra_member" {
  command = apply

  providers = {
    ibm     = ibm
    random  = random
    restapi = restapi
    time    = time
    http    = http
  }

  variables {
    admin_emails      = ["invited@example.com"]
    enable_watsonx_ai = false
  }

  override_resource {
    target = module.team_console_core.terraform_data.seed_members[0]
  }
}

run "update_keeps_members_terraform_did_not_name" {
  command = plan

  providers = {
    ibm     = ibm
    random  = random
    restapi = restapi
    time    = time
    http    = http
  }

  variables {
    admin_emails      = []
    enable_watsonx_ai = false
  }

  assert {
    condition     = contains(module.team_console_core.access_group_members.admins, "invited@example.com")
    error_message = "The update would remove a member of the Admins group that Terraform did not seed this time."
  }
  assert {
    condition     = contains(module.team_console_core.access_group_members.users, "invited@example.com")
    error_message = "The update would remove a member of the Users group that Terraform did not seed this time."
  }
}

run "new_seed_is_added" {
  command = plan

  providers = {
    ibm     = ibm
    random  = random
    restapi = restapi
    time    = time
    http    = http
  }

  variables {
    admin_emails      = ["invited@example.com", "later@example.com"]
    enable_watsonx_ai = false
  }

  assert {
    condition     = contains(module.team_console_core.access_group_members.seed_added, "IBMid-000000LATR")
    error_message = "A newly seeded Admin is not added to the access groups."
  }
}
