# The launch link across deploys: an ordinary redeploy keeps the link and its 7 days; rotate_bootstrap_token issues a new
# link with a new issue time. The random and time providers are the real ones (they need no credentials), so a replaced
# value is unknown at plan time and an assertion that reads it fails.

provider "random" {
  alias = "real"
}
provider "time" {
  alias = "real"
}

override_resource {
  target = module.team_console_core.time_sleep.iam_propagation
}
override_resource {
  target = module.team_console_core.ibm_resource_instance.cos[0]
  values = { id = "crn:v1:bluemix:public:cloud-object-storage:global:a/0123456789abcdef0123456789abcdef:01234567-89ab-cdef-0123-456789abcdef::", crn = "crn:v1:bluemix:public:cloud-object-storage:global:a/0123456789abcdef0123456789abcdef:01234567-89ab-cdef-0123-456789abcdef::", guid = "01234567-89ab-cdef-0123-456789abcdef" }
}
override_resource {
  target = module.team_console_core.ibm_code_engine_project.this
  values = { id = "01234567-89ab-cdef-0123-456789abcdef", project_id = "01234567-89ab-cdef-0123-456789abcdef" }
}
override_resource {
  target = module.team_console_core.ibm_code_engine_app.console
  values = { endpoint = "https://workplane.example" }
}

variables {
  enable_watsonx_ai = false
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
    condition     = timecmp(module.team_console_core.launch_link_issued_at, "2026-01-01T00:00:00Z") > 0
    error_message = "Workplane needs the launch token's issue time, or it refuses the link."
  }
  # IBM Cloud Projects can't show a sensitive output: this page is the only way to the link in the console.
  assert {
    condition     = can(regex("^https://cloud[.]ibm[.]com/containers/serverless/project/[a-z-]+/01234567-89ab-cdef-0123-456789abcdef/config/secret/[a-z0-9-]+-launch-link$", output.launch_link_page))
    error_message = "launch_link_page must open the Code Engine secret that holds the launch link."
  }
}

run "redeploy_keeps_the_link" {
  command = plan

  providers = {
    ibm     = ibm
    http    = http
    restapi = restapi
    random  = random.real
    time    = time.real
  }

  assert {
    condition     = output.workplane_launch_url == run.deploy.workplane_launch_url
    error_message = "An ordinary redeploy must keep the launch link."
  }
  assert {
    condition     = timecmp(module.team_console_core.launch_link_issued_at, "2026-01-01T00:00:00Z") > 0
    error_message = "An ordinary redeploy must not restart the launch link's 7 days."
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
    condition     = output.workplane_launch_url != run.deploy.workplane_launch_url
    error_message = "rotate_bootstrap_token must issue a new launch link."
  }
}
