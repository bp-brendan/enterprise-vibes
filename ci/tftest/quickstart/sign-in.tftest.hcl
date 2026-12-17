# Sign-in across deploys: an ordinary redeploy keeps the owner's App ID user and password, the launch link and its issue
# time; each rotate input changes only its own. The random and time providers are the real ones (they need no
# credentials), so a replaced value is unknown at plan time and an assertion that reads it fails.

provider "random" {
  alias = "real"
}
provider "time" {
  alias = "real"
}

# The first run applies against mocks: realistic IDs where the configuration splits them. An existing App ID instance and
# Google-only sign-in leave out the steps that call App ID with curl (overrides don't skip provisioners).
override_resource {
  target = ibm_resource_instance.cos[0]
  values = { id = "crn:v1:bluemix:public:cloud-object-storage:global:a/0123456789abcdef0123456789abcdef:01234567-89ab-cdef-0123-456789abcdef::", crn = "crn:v1:bluemix:public:cloud-object-storage:global:a/0123456789abcdef0123456789abcdef:01234567-89ab-cdef-0123-456789abcdef::" }
}
override_resource {
  target = ibm_code_engine_project.this
  values = { id = "01234567-89ab-cdef-0123-456789abcdef", project_id = "01234567-89ab-cdef-0123-456789abcdef" }
}
override_resource {
  target = ibm_code_engine_app.studio
  values = { endpoint = "https://studio.workplane.example" }
}
override_resource {
  target = ibm_code_engine_app.site
  values = { endpoint = "https://site.workplane.example" }
}

variables {
  enable_watsonx_ai           = false
  owner_signin                = "google"
  existing_appid_instance_crn = "crn:v1:bluemix:public:appid:us-south:a/0123456789abcdef0123456789abcdef:01234567-89ab-cdef-0123-456789abcdef::"
}

run "deploy" {
  command = apply

  providers = {
    ibm     = ibm
    http    = http
    restapi = restapi
    random  = random.real
    time    = time.real
  }

  assert {
    condition     = ibm_appid_cloud_directory_user.owner[0].password == random_password.admin_password[0].result
    error_message = "The owner's App ID user is created with the generated password."
  }
  assert {
    condition     = one([for e in ibm_code_engine_app.studio.run_env_variables : e.value if e.name == "BOOTSTRAP_TOKEN_ISSUED_AT"]) == time_static.bootstrap_issued.rfc3339
    error_message = "The studio needs the launch token's issue time, or it refuses the link."
  }
  assert {
    condition     = time_static.bootstrap_issued.triggers.token_sha256 == sha256(random_password.bootstrap_token.result)
    error_message = "The issue time must be tied to the launch token."
  }
}

run "redeploy_changes_nothing" {
  command = plan

  providers = {
    ibm     = ibm
    http    = http
    restapi = restapi
    random  = random.real
    time    = time.real
  }

  assert {
    condition     = output.studio_launch_url == run.deploy.studio_launch_url
    error_message = "An ordinary redeploy must keep the launch link."
  }
  assert {
    condition     = timecmp(time_static.bootstrap_issued.rfc3339, "2026-01-01T00:00:00Z") > 0
    error_message = "An ordinary redeploy must not restart the launch link's 7 days."
  }
  assert {
    condition     = ibm_appid_cloud_directory_user.owner[0].password == random_password.admin_password[0].result && length(random_password.admin_password[0].result) == 20
    error_message = "An ordinary redeploy must not reset the owner's password."
  }
}

run "new_launch_link" {
  command = apply

  providers = {
    ibm     = ibm
    http    = http
    restapi = restapi
    random  = random.real
    time    = time.real
  }

  variables {
    rotate_bootstrap_token = "2026-12-15"
  }

  assert {
    condition     = output.studio_launch_url != run.deploy.studio_launch_url
    error_message = "rotate_bootstrap_token must issue a new launch link."
  }
  assert {
    condition     = time_static.bootstrap_issued.triggers.token_sha256 == sha256(random_password.bootstrap_token.result)
    error_message = "A new launch token needs a new issue time."
  }
}

run "new_launch_link_keeps_the_password" {
  command = plan

  providers = {
    ibm     = ibm
    http    = http
    restapi = restapi
    random  = random.real
    time    = time.real
  }

  variables {
    rotate_bootstrap_token = "2026-12-16"
  }

  assert {
    condition     = ibm_appid_cloud_directory_user.owner[0].password == random_password.admin_password[0].result && length(random_password.admin_password[0].result) == 20
    error_message = "A new launch link must not reset the owner's password."
  }
}

# A new owner email is an intended change. New deployments use it in lower case, whichever case App ID keeps.
run "owner_email_in_lower_case" {
  command = plan

  providers = {
    ibm     = ibm
    http    = http
    restapi = restapi
    random  = random.real
    time    = time.real
  }

  variables {
    rotate_bootstrap_token = "2026-12-15"
    admin_email            = "New.Owner@Example.com"
  }

  assert {
    condition     = ibm_appid_cloud_directory_user.owner[0].user_name == "new.owner@example.com" && one(ibm_appid_cloud_directory_user.owner[0].email).value == "new.owner@example.com"
    error_message = "A new deployment must create the owner's App ID user in lower case, or App ID's own spelling could look like a change and reset the password."
  }
}
