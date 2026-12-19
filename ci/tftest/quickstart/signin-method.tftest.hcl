# signin_method: passkeys by default, with nothing of App ID; app-id creates what earlier releases did; company SSO and an
# existing App ID instance mean app-id; a change of method issues a new launch link. The random and time providers are the
# real ones where a run compares tokens, so a replaced value is unknown at plan time.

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

run "passkey_by_default" {
  command = plan

  # The one Internal Tools needs, and settings that only matter with App ID.
  variables {
    colleague_access = "invite"
    share_mode       = "users"
    owner_mfa        = true
  }

  assert {
    condition     = alltrue([for app in [ibm_code_engine_app.studio, ibm_code_engine_app.site] : one([for e in app.run_env_variables : e.value if e.name == "SIGNIN_METHOD"]) == "passkey"])
    error_message = "Both apps need SIGNIN_METHOD = passkey."
  }
  assert {
    condition = (
      length(ibm_resource_instance.appid) + length(ibm_appid_application.studio) + length(ibm_appid_idp_cloud_directory.single_user)
      + length(ibm_appid_idp_google.owner) + length(ibm_appid_idp_facebook.disabled) + length(ibm_appid_cloud_directory_user.owner)
      + length(ibm_appid_cloud_directory_template.reset_password) + length(ibm_appid_action_url.reset_password)
      + length(ibm_appid_mfa.owner) + length(ibm_appid_mfa_channel.owner) + length(ibm_appid_redirect_urls.studio)
      + length(data.ibm_appid_redirect_urls.existing) + length(ibm_appid_theme_color.clubhouse) + length(ibm_appid_theme_text.clubhouse)
      + length(terraform_data.appid_theme_logo) + length(terraform_data.owner_password_email) + length(random_password.admin_password)
      + length(ibm_iam_trusted_profile_policy.appid_owner_claim) + length(ibm_iam_trusted_profile_policy.appid_read) + length(module.saml_sso)
    ) == 0
    error_message = "Passkey sign-in must create no App ID resource or policy, and make no App ID call."
  }
  assert {
    condition = length([
      for e in concat(tolist(ibm_code_engine_app.studio.run_env_variables), tolist(ibm_code_engine_app.site.run_env_variables)) : e.name
      if startswith(e.name, "APPID_") || e.name == "OWNER_SIGNIN"
    ]) == 0 && !contains(nonsensitive(keys(ibm_code_engine_secret.app_secrets.data)), "APPID_CLIENT_SECRET")
    error_message = "Passkey sign-in must give the apps no App ID setting or secret."
  }
  assert {
    condition     = output.signin_method == "passkey" && output.appid_tenant_id == "" && output.appid_region == "" && output.appid_callback_url == "" && output.google_oauth_redirect_uri == ""
    error_message = "With passkeys the App ID outputs are empty."
  }
}

run "app_id" {
  command = plan

  variables {
    signin_method = "app-id"
    owner_mfa     = true
  }

  assert {
    condition     = alltrue([for app in [ibm_code_engine_app.studio, ibm_code_engine_app.site] : one([for e in app.run_env_variables : e.value if e.name == "SIGNIN_METHOD"]) == "app-id"])
    error_message = "Both apps need SIGNIN_METHOD = app-id."
  }
  assert {
    condition = alltrue([for r in [
      ibm_resource_instance.appid, ibm_appid_application.studio, ibm_appid_idp_cloud_directory.single_user, ibm_appid_idp_google.owner,
      ibm_appid_idp_facebook.disabled, ibm_appid_cloud_directory_user.owner, ibm_appid_cloud_directory_template.reset_password,
      ibm_appid_action_url.reset_password, ibm_appid_mfa.owner, ibm_appid_mfa_channel.owner, ibm_appid_redirect_urls.studio,
      ibm_appid_theme_color.clubhouse, ibm_appid_theme_text.clubhouse, terraform_data.appid_theme_logo,
      terraform_data.owner_password_email, random_password.admin_password, ibm_iam_trusted_profile_policy.appid_owner_claim,
    ] : length(r) == 1])
    error_message = "app-id must create every App ID resource it did before."
  }
  assert {
    condition = toset([for e in ibm_code_engine_app.studio.run_env_variables : e.name if startswith(e.name, "APPID_") || e.name == "OWNER_SIGNIN"]) == toset([
      "APPID_OAUTH_SERVER_URL", "APPID_CLIENT_ID", "APPID_CLIENT_SECRET", "APPID_MANAGEMENT_URL", "APPID_TENANT_ID", "OWNER_SIGNIN"
    ])
    error_message = "app-id must give the studio every App ID setting it did before."
  }
  assert {
    condition     = random_password.bootstrap_token.keepers == null && one([for e in ibm_code_engine_app.studio.run_env_variables : e.value if e.name == "BOOTSTRAP_TOKEN_ROTATED"]) == "false"
    error_message = "A deployment that stays on app-id must keep its launch token: no new keepers."
  }
}

run "sso_sign_in_url_means_app_id" {
  command = plan

  variables {
    sso_idp_sign_in_url = "https://idp.workplane.example/sso"
  }

  assert {
    condition     = output.signin_method == "app-id" && length(ibm_resource_instance.appid) == 1
    error_message = "Any sso_idp_* input must switch sign-in to App ID."
  }
}

run "sso_certificate_means_app_id" {
  command = plan

  variables {
    sso_idp_signing_certificate = "AAAA"
  }

  assert {
    condition     = output.signin_method == "app-id" && length(ibm_resource_instance.appid) == 1
    error_message = "Any sso_idp_* input must switch sign-in to App ID."
  }
}

run "sso_button_name_alone_changes_nothing" {
  command = plan

  variables {
    sso_display_name = "Acme SSO"
  }

  assert {
    condition     = output.signin_method == "passkey" && length(ibm_resource_instance.appid) == 0
    error_message = "The button's name alone is no request for company SSO, and must not create a paid App ID instance."
  }
}

run "company_sso_means_app_id" {
  command = plan

  variables {
    signin_method               = "passkey"
    sso_idp_entity_id           = "https://idp.workplane.example"
    sso_idp_sign_in_url         = "https://idp.workplane.example/sso"
    sso_idp_signing_certificate = "MIIB${join("", [for i in range(60) : "AAAA"])}"
  }

  assert {
    condition     = output.signin_method == "app-id" && length(module.saml_sso) == 1 && length(ibm_resource_instance.appid) == 1
    error_message = "Company SSO must use App ID, whatever signin_method says."
  }
}

# From here on, one deployment that changes its method. Its App ID instance is an existing one and sign-in is Google only,
# which leaves out the steps that call App ID with curl.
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
    enable_watsonx_ai           = false
    owner_signin                = "google"
    existing_appid_instance_crn = "crn:v1:bluemix:public:appid:us-south:a/0123456789abcdef0123456789abcdef:01234567-89ab-cdef-0123-456789abcdef::"
  }

  # IBM Cloud Projects can't show a sensitive output: this page is the only way to the link in the console.
  assert {
    condition     = endswith(output.launch_link_page, "/01234567-89ab-cdef-0123-456789abcdef/config/secret/${ibm_code_engine_secret.launch_link.name}") && ibm_code_engine_secret.launch_link.data["LAUNCH_LINK"] == output.studio_launch_url
    error_message = "launch_link_page must open the Code Engine secret that holds the launch link."
  }
  assert {
    condition     = output.signin_method == "app-id" && length(ibm_resource_instance.appid) == 0 && length(ibm_appid_application.studio) == 1
    error_message = "An existing App ID instance means app-id, without creating another."
  }
  assert {
    condition     = strcontains(output.studio_launch_url, "/auth/bootstrap?token=")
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

  variables {
    enable_watsonx_ai = false
    owner_signin      = "google"
  }

  assert {
    condition     = output.studio_launch_url == "https://studio.workplane.example/auth/passkey#launch=${random_password.bootstrap_token.result}"
    error_message = "With passkeys the launch token must be in the URL's fragment, which never reaches a request log."
  }
  assert {
    condition     = random_password.bootstrap_token.result != split("token=", run.deployed_with_app_id.studio_launch_url)[1]
    error_message = "A change of sign-in method must replace the launch token, or the owner could be locked out."
  }
  assert {
    condition     = one([for e in ibm_code_engine_app.studio.run_env_variables : e.value if e.name == "BOOTSTRAP_TOKEN_ROTATED"]) == "true"
    error_message = "The studio must know the token was replaced, or an old used-link marker could block the new link."
  }
  assert {
    condition     = time_static.bootstrap_issued.triggers.token_sha256 == sha256(random_password.bootstrap_token.result)
    error_message = "A new launch token needs a new issue time."
  }
  assert {
    condition = (
      length(ibm_resource_instance.appid) + length(ibm_appid_application.studio) + length(ibm_appid_idp_cloud_directory.single_user)
      + length(ibm_appid_idp_google.owner) + length(ibm_appid_idp_facebook.disabled) + length(ibm_appid_cloud_directory_user.owner)
      + length(ibm_appid_cloud_directory_template.reset_password) + length(ibm_appid_action_url.reset_password)
      + length(ibm_appid_mfa.owner) + length(ibm_appid_mfa_channel.owner) + length(ibm_appid_redirect_urls.studio)
      + length(data.ibm_appid_redirect_urls.existing) + length(ibm_appid_theme_color.clubhouse) + length(ibm_appid_theme_text.clubhouse)
      + length(terraform_data.appid_theme_logo) + length(terraform_data.owner_password_email) + length(random_password.admin_password)
      + length(ibm_iam_trusted_profile_policy.appid_owner_claim) + length(ibm_iam_trusted_profile_policy.appid_read) + length(module.saml_sso)
    ) == 0
    error_message = "Passkey sign-in must create no App ID resource or policy, and make no App ID call."
  }
  assert {
    condition = length([
      for e in concat(tolist(ibm_code_engine_app.studio.run_env_variables), tolist(ibm_code_engine_app.site.run_env_variables)) : e.name
      if startswith(e.name, "APPID_") || e.name == "OWNER_SIGNIN"
    ]) == 0 && !contains(nonsensitive(keys(ibm_code_engine_secret.app_secrets.data)), "APPID_CLIENT_SECRET")
    error_message = "Passkey sign-in must give the apps no App ID setting or secret."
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

  variables {
    enable_watsonx_ai = false
    owner_signin      = "google"
  }

  assert {
    condition     = output.studio_launch_url == run.update_to_passkeys_issues_a_new_link.studio_launch_url
    error_message = "An ordinary redeploy must keep the launch link."
  }
}

run "rotating_with_passkeys_issues_a_new_link" {
  command = apply

  providers = {
    ibm     = ibm
    http    = http
    restapi = restapi
    random  = random.real
    time    = time.real
  }

  variables {
    enable_watsonx_ai      = false
    owner_signin           = "google"
    rotate_bootstrap_token = "2026-12-17"
  }

  assert {
    condition     = output.studio_launch_url != run.update_to_passkeys_issues_a_new_link.studio_launch_url
    error_message = "rotate_bootstrap_token must issue a new launch link with passkeys too."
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
    enable_watsonx_ai           = false
    owner_signin                = "google"
    rotate_bootstrap_token      = "2026-12-17"
    existing_appid_instance_crn = "crn:v1:bluemix:public:appid:us-south:a/0123456789abcdef0123456789abcdef:01234567-89ab-cdef-0123-456789abcdef::"
  }

  assert {
    condition     = split("token=", output.studio_launch_url)[1] != split("launch=", run.rotating_with_passkeys_issues_a_new_link.studio_launch_url)[1]
    error_message = "Going back to app-id must replace the launch token too."
  }
}

run "unknown_method" {
  command = plan

  variables {
    signin_method = "password"
  }

  expect_failures = [var.signin_method]
}
