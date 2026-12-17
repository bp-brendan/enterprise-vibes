# signin_method: passkeys by default, with nothing of App ID; app-id creates what earlier releases did; company SSO and an
# existing App ID instance mean app-id; the Company SSO edition is preset to app-id; a change of method issues a new launch
# link. Every run names its mocks: a provider only a child module declares would otherwise be the real one, and call IBM
# Cloud. The random and time providers are the real ones where a run compares tokens.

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

run "passkey_by_default" {
  command = plan

  providers = {
    ibm     = ibm
    http    = http
    restapi = restapi
    random  = random
    time    = time
  }

  assert {
    condition     = module.team_console_core.appid_footprint.instances + module.team_console_core.appid_footprint.settings + module.team_console_core.appid_footprint.policies + module.team_console_core.appid_footprint.saml == 0 && length(module.team_console_core.appid_footprint.app_env) == 0 && module.team_console_core.appid_footprint.method == "passkey"
    error_message = "Passkey sign-in must create no App ID resource or policy, and give the app no App ID setting."
  }
  assert {
    condition     = output.signin_method == "passkey" && output.appid_tenant_id == ""
    error_message = "Passkeys are the default, with no App ID tenant."
  }
}

run "app_id" {
  command = plan

  providers = {
    ibm     = ibm
    http    = http
    restapi = restapi
    random  = random
    time    = time
  }

  variables {
    signin_method = "app-id"
  }

  assert {
    condition     = module.team_console_core.appid_footprint.instances == 1 && module.team_console_core.appid_footprint.settings == 7 && module.team_console_core.appid_footprint.policies == 1 && module.team_console_core.appid_footprint.method == "app-id"
    error_message = "app-id must create every App ID resource it did before."
  }
  assert {
    condition     = join(",", module.team_console_core.appid_footprint.app_env) == "APPID_CLIENT_ID,APPID_CLIENT_SECRET,APPID_MANAGEMENT_URL,APPID_OAUTH_SERVER_URL,APPID_TENANT_ID,OWNER_SIGNIN"
    error_message = "app-id must give the app every App ID setting it did before."
  }
}

run "sso_sign_in_url_means_app_id" {
  command = plan

  providers = {
    ibm     = ibm
    http    = http
    restapi = restapi
    random  = random
    time    = time
  }

  variables {
    sso_idp_sign_in_url = "https://idp.workplane.example/sso"
  }

  assert {
    condition     = output.signin_method == "app-id" && module.team_console_core.appid_footprint.instances == 1
    error_message = "Any sso_idp_* input must switch sign-in to App ID."
  }
}

run "company_sso_means_app_id" {
  command = plan

  providers = {
    ibm     = ibm
    http    = http
    restapi = restapi
    random  = random
    time    = time
  }

  variables {
    signin_method               = "passkey"
    sso_idp_entity_id           = "https://idp.workplane.example"
    sso_idp_sign_in_url         = "https://idp.workplane.example/sso"
    sso_idp_signing_certificate = "MIIB${join("", [for i in range(60) : "AAAA"])}"
  }

  assert {
    condition     = output.signin_method == "app-id" && module.team_console_core.appid_footprint.instances == 1 && module.team_console_core.appid_footprint.saml == 1
    error_message = "Company SSO must use App ID, whatever signin_method says."
  }
}

# From here on, one deployment that changes its method.
run "deployed_with_app_id" {
  command = apply

  providers = {
    ibm     = ibm
    http    = http
    restapi = restapi
    random  = random.real
    time    = time.real
  }

  variables {
    existing_appid_instance_crn = "crn:v1:bluemix:public:appid:us-south:a/0123456789abcdef0123456789abcdef:01234567-89ab-cdef-0123-456789abcdef::"
  }

  assert {
    condition     = output.signin_method == "app-id" && module.team_console_core.appid_footprint.instances == 0 && module.team_console_core.appid_footprint.policies == 1
    error_message = "An existing App ID instance means app-id, without creating another."
  }
  assert {
    condition     = strcontains(output.workplane_launch_url, "/launch?token=")
    error_message = "app-id keeps its launch URL."
  }
}

run "update_to_passkeys_issues_a_new_link" {
  command = apply

  providers = {
    ibm     = ibm
    http    = http
    restapi = restapi
    random  = random.real
    time    = time.real
  }

  assert {
    condition     = module.team_console_core.appid_footprint.instances + module.team_console_core.appid_footprint.settings + module.team_console_core.appid_footprint.policies + module.team_console_core.appid_footprint.saml == 0 && length(module.team_console_core.appid_footprint.app_env) == 0 && module.team_console_core.appid_footprint.method == "passkey"
    error_message = "Passkey sign-in must create no App ID resource or policy, and give the app no App ID setting."
  }
  assert {
    condition     = startswith(output.workplane_launch_url, "https://workplane.example/auth/passkey#launch=")
    error_message = "With passkeys the launch token must be in the URL's fragment, which never reaches a request log."
  }
  assert {
    condition     = split("launch=", output.workplane_launch_url)[1] != split("token=", run.deployed_with_app_id.workplane_launch_url)[1]
    error_message = "A change of sign-in method must replace the launch token, or the Admins could be locked out."
  }
}

run "passkey_redeploy_keeps_the_link" {
  command = plan

  providers = {
    ibm     = ibm
    http    = http
    restapi = restapi
    random  = random.real
    time    = time.real
  }

  assert {
    condition     = output.workplane_launch_url == run.update_to_passkeys_issues_a_new_link.workplane_launch_url
    error_message = "An ordinary redeploy must keep the launch link."
  }
}

run "back_to_app_id_issues_a_new_link" {
  command = apply

  providers = {
    ibm     = ibm
    http    = http
    restapi = restapi
    random  = random.real
    time    = time.real
  }

  variables {
    existing_appid_instance_crn = "crn:v1:bluemix:public:appid:us-south:a/0123456789abcdef0123456789abcdef:01234567-89ab-cdef-0123-456789abcdef::"
  }

  assert {
    condition     = split("token=", output.workplane_launch_url)[1] != split("launch=", run.update_to_passkeys_issues_a_new_link.workplane_launch_url)[1]
    error_message = "Going back to app-id must replace the launch token too."
  }
}

run "unknown_method" {
  command = plan

  providers = {
    ibm     = ibm
    http    = http
    restapi = restapi
    random  = random
    time    = time
  }

  variables {
    signin_method = "password"
  }

  expect_failures = [var.signin_method]
}
