variable "ibmcloud_api_key" {
  type        = string
  description = "IBM Cloud API key used to deploy resources. Optional when deploying via IBM Cloud Projects authentication or IC_API_KEY."
  default     = null
  sensitive   = true
}

variable "prefix" {
  type        = string
  description = "Short prefix applied to provisioned Enterprise Vibes resources (a unique 4-character suffix is appended automatically to prevent naming collisions)."
  default     = "evibes"

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{0,14}[a-z0-9]$", var.prefix)) && !can(regex("--", var.prefix))
    error_message = "prefix must begin with a lowercase letter, contain only lowercase letters, digits, or single hyphens '-', and be 2-16 characters long."
  }
}

variable "region" {
  type        = string
  description = "IBM Cloud region for every regional resource (Code Engine, the COS bucket, watsonx.ai and, when used, App ID). Limited to regions offering Code Engine, App ID and watsonx.ai Lite. IBM Cloud has no per-user or per-project default region that Terraform or the catalog can read, so this defaults to us-south."
  default     = "us-south"

  validation {
    condition     = contains(["us-south", "eu-de", "eu-gb", "jp-tok", "au-syd"], var.region)
    error_message = "region must be one of: us-south, eu-de, eu-gb, jp-tok, au-syd."
  }
}

variable "admin_email" {
  type        = string
  description = "Email of the single Studio owner. Leave blank to use the email in the deploying IAM token. If there is none (service ID or trusted profile authentication), open the one-time studio_launch_url and set up sign-in with your email in the Studio. With signin_method = 'app-id' this is also the owner's App ID user."
  default     = null

  validation {
    condition     = var.admin_email == null || trimspace(coalesce(var.admin_email, " ")) == "" || can(regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", trimspace(coalesce(var.admin_email, " "))))
    error_message = "admin_email must be a valid email address (or left blank to auto-detect it from your IAM token)."
  }
}

variable "signin_method" {
  type        = string
  description = "How people sign in. 'passkey' (default): each person uses a passkey (Face ID, Touch ID, security key or device PIN), checked by the studio itself, with no extra IBM Cloud service. 'app-id': IBM Cloud App ID, for company SSO (SAML), Google or email and password. IBM bills App ID separately and it may not be free: check IBM's current App ID price. App ID is also used, whatever this says, when any sso_idp_* input is set or existing_appid_instance_crn is given. UPDATING a deployment that signs in with App ID: the default removes the App ID instance this deployment created, with its users, passwords and Google or company SSO setup; set 'app-id' before you deploy the update to keep it. Any change of method issues a new one-time studio_launch_url, and invited colleagues need a new invite."
  default     = "passkey"
  nullable    = false

  validation {
    condition     = contains(["passkey", "app-id"], var.signin_method)
    error_message = "signin_method must be one of: passkey, app-id."
  }
}

variable "share_mode" {
  type        = string
  description = "How the hosted site can be shared. 'link': only people holding an unexpired share link you create in the Studio can open it. 'public': the bare site URL is open to anyone, and share links also work. 'private': only you, through the Studio preview; share links are disabled. 'users': the bare site URL is open only to people who sign in: you and the colleagues you invite (needs colleague_access = 'invite'); share links also work. Leave null (the default) for the effective default: 'link' on a new deployment; on a deployment upgraded from v1, the deprecated public_hosted_site value ('public' when it was true or left at its v1 default, 'private' when false)."
  default     = null

  validation {
    condition     = var.share_mode == null || contains(["public", "link", "private", "users"], coalesce(var.share_mode, "link"))
    error_message = "share_mode must be one of: public, link, private, users."
  }
}

variable "public_hosted_site" {
  type        = bool
  description = "Deprecated since v2.0.0, use share_mode. Only used while share_mode is null: true means 'public' and false means 'private'. Leave null (the default) on new deployments. Kept so v1 configurations that stored it keep their sharing behaviour after upgrading."
  default     = null
}

variable "design_system" {
  type        = string
  description = "Design system the Studio holds generated UIs to. 'none' (default): no design system. 'carbon': the Vibe assistant and agents generate IBM Carbon Design System pages, Carbon assets are served from the Studio, and every save is checked against Carbon usage rules (see design_enforcement)."
  default     = "none"

  validation {
    condition     = contains(["none", "carbon"], var.design_system)
    error_message = "design_system must be one of: none, carbon."
  }
}

variable "site_keep_warm" {
  type        = bool
  description = "Keep one instance of the hosted-site app running so the first visit after idle never waits 10-30 seconds (or sees a 500/502/503) while Code Engine wakes it from zero. Default false: the site scales to zero and stays inside the Code Engine free allowance. true bills one always-on 0.125 vCPU / 0.25 GB instance, about 324,000 vCPU-seconds and 648,000 GB-seconds a month, above the free allowance (100,000 vCPU-seconds and 200,000 GB-seconds a month), roughly US$10 a month at list prices. The studio still scales to zero."
  default     = false
}

variable "site_csp_mode" {
  type        = string
  description = "Content-Security-Policy for hosted pages. 'relaxed' (default): inline scripts and scripts from any https: host are allowed, so pasted CDN snippets work. 'strict': scripts only from the site's own origin (your .js files, Carbon at /_carbon/, Vibes Data at _data/client.js); no inline <script>, inline event handlers or third-party script hosts."
  default     = "relaxed"

  validation {
    condition     = contains(["relaxed", "strict"], var.site_csp_mode)
    error_message = "site_csp_mode must be one of: relaxed, strict."
  }
}

variable "design_enforcement" {
  type        = string
  description = "What happens when a saved page breaks the design system's rules (only used when design_system is 'carbon'). 'report' (default): the save goes through and the problems are listed. 'enforce': saves with errors are refused. 'off': no checks."
  default     = "report"

  validation {
    condition     = contains(["off", "report", "enforce"], var.design_enforcement)
    error_message = "design_enforcement must be one of: off, report, enforce."
  }
}

variable "enable_watsonx_ai" {
  type        = bool
  description = "Provision or bind IBM watsonx.ai (Lite Runtime + Free Studio, 300k tokens/month) for in-browser Granite vibe coding."
  default     = true
}

variable "initial_html" {
  type        = string
  description = "Optional HTML or HTML+CSS snippet to host and preview immediately on first load. Leave blank to start with the Enterprise Vibes starter template."
  default     = null
}

variable "existing_resource_group_name" {
  type        = string
  description = "Optional existing IBM Cloud Resource Group name. Leave null to auto-create a dedicated resource group."
  default     = null
}

variable "resource_tags" {
  type        = list(string)
  description = "IBM Cloud resource tags applied to provisioned instances."
  default     = ["app:enterprise-vibes", "managed-by:ibm-cloud-projects"]
}

variable "app_image_reference" {
  type        = string
  description = "Advanced override for the container image of both apps (studio and site). Leave empty (default) so the image always follows this release (enterprise-vibes:v<release version>), including after catalog updates. An older official release tag is ignored as a stale catalog default. For production you may pin by digest (ghcr.io/bp-brendan/enterprise-vibes@sha256:...), which the release CI job prints. Avoid mutable tags such as :main."
  default     = ""
}

variable "enable_build_from_source" {
  type        = bool
  description = "Deprecated, no effect. Build-from-source was removed in v2.0.0; set app_image_reference instead. Kept for upgrade compatibility."
  default     = false
}

variable "source_repo_url" {
  type        = string
  description = "Deprecated, no effect. Build-from-source was removed in v2.0.0. Kept for upgrade compatibility."
  default     = "https://github.com/bp-brendan/enterprise-vibes"
}

variable "source_repo_branch" {
  type        = string
  description = "Deprecated, no effect. Build-from-source was removed in v2.0.0. Kept for upgrade compatibility."
  default     = "main"
}

variable "icr_namespace" {
  type        = string
  description = "Deprecated, no effect. Build-from-source was removed in v2.0.0. Kept for upgrade compatibility."
  default     = null
}

variable "watsonx_ai_model_id" {
  type        = string
  description = "Default watsonx.ai chat model for the AI assistant. If the region no longer offers it, the studio switches to the best supported model it does offer."
  default     = "ibm/granite-4-h-small"
}

variable "auto_reuse_lite_instances" {
  type        = bool
  description = "When true (default), an existing active Lite Cloud Object Storage instance, Lite watsonx.ai Runtime, free watsonx.ai Studio and (with enable_vibes_data) Lite Cloudant instance in the account are detected at plan time and reused (a bucket, project or database is added; this deployment never changes or deletes a reused instance, but undeploying the deployment that created it deletes everything in it), so a deploy does not fail on the one-Lite-instance-per-account limit. Explicit existing_* inputs always win. Set false to always create new instances. The choice is recorded on the first deploy; do not switch it off on a deployment that reuses an instance (Terraform would replace its bucket with a new one in a new instance)."
  default     = true
}

variable "cos_plan" {
  type        = string
  description = "Plan for a newly created Cloud Object Storage instance: 'lite' (default, free; IBM may delete Lite instances after 30 days without development activity) or 'standard' (pay-as-you-go, a few cents a month at this size, never reclaimed). Ignored when an existing instance is reused."
  default     = "lite"

  validation {
    condition     = contains(["lite", "standard"], var.cos_plan)
    error_message = "cos_plan must be one of: lite, standard."
  }
}

variable "existing_cos_instance_crn" {
  type        = string
  description = "Already have a Lite Cloud Object Storage instance? Paste its CRN. Each account gets one free Lite COS instance, so reuse it instead of creating a second one. A new bucket is created inside it."
  default     = null
}

variable "enable_vibes_data" {
  type        = bool
  description = "Vibes Data: let hosted pages save and read JSON data (forms, trackers, simple internal tools) through the site's own /_data API, with per-collection access rules set in the Studio. Adds one IBM Cloudant database (Lite plan by default: free, 1 GB) reached only with the apps' trusted profiles (no Cloudant passwords). Studio Export ZIP backups include the data. Default false."
  default     = false
}

variable "colleague_access" {
  type        = string
  description = "Who besides you can sign in to USE the hosted tools (never the Studio). 'none' (default): only you. 'invite': you invite colleagues by email address in the Studio's People panel. With passkeys, each invite is a one-time link, good for 7 days, that you copy and send; the colleague opens it and creates a passkey. With signin_method = 'app-id', App ID emails them a link to set a password, and the Studio's trusted profile keeps an App ID Writer access policy to create and remove those users. Combine with share_mode = 'users'."
  default     = "none"

  validation {
    condition     = contains(["none", "invite"], var.colleague_access)
    error_message = "colleague_access must be one of: none, invite."
  }
}

variable "cloudant_plan" {
  type        = string
  description = "Plan for a newly created IBM Cloudant instance (only when enable_vibes_data is true): 'lite' (default, free: 1 GB, 20 reads, 10 writes and 5 global queries a second; IBM may delete Lite instances after 30 days without activity) or 'standard' (paid, provisioned throughput). Ignored when an existing instance is reused."
  default     = "lite"

  validation {
    condition     = contains(["lite", "standard"], var.cloudant_plan)
    error_message = "cloudant_plan must be one of: lite, standard."
  }
}

variable "existing_cloudant_instance_crn" {
  type        = string
  description = "Only used when enable_vibes_data is true. Already have an IBM Cloudant instance (each account gets one free Lite instance)? Paste its CRN. A new database is added to it; the instance itself is never changed or deleted. When empty and auto_reuse_lite_instances is true, an active Lite instance in the account is found and reused automatically."
  default     = null
}

variable "existing_appid_instance_crn" {
  type        = string
  description = "Already have an App ID instance? Paste its CRN; sign-in then uses App ID, whatever signin_method says. A new application and owner user are added to it. Its tenant-wide settings (Cloud Directory, Google/Facebook sign-in, login theme, redirect URLs) are left alone unless manage_existing_appid_settings is true. When they are left alone, add the appid_callback_url output to App ID > Manage authentication > Authentication settings > Web redirect URLs yourself after deploy, and make sure Cloud Directory is enabled with self sign-up turned off."
  default     = null
}

variable "manage_existing_appid_settings" {
  type        = bool
  description = "Only used with existing_appid_instance_crn. true: this deployment takes over the instance's tenant-wide settings: Cloud Directory is set to sign-in only (no self sign-up) with the studio's set-your-password email, Google sign-in follows owner_signin, Facebook sign-in is turned off, owner_mfa applies, the login page is themed, and this Studio's callback is merged into the redirect URL list. Destroying the deployment then resets those settings to App ID defaults (Cloud Directory off, redirect URL list cleared). null (default): false on a new deployment; on a deployment upgraded from v1 (which always managed them) the Cloud Directory, theme and redirect URL settings stay managed and Google/Facebook are left alone, so upgrading never resets the tenant. WARNING: setting false on a deployment upgraded from v1 removes those settings from Terraform, which resets them to App ID defaults on the next deploy and breaks sign-in."
  default     = null
}

variable "existing_watsonx_ai_project_id" {
  type        = string
  description = "Already have a watsonx.ai project? Paste its project ID to reuse it instead of creating a new one. Manual step: in watsonx.ai open the project > Manage > Access control > Add collaborators > Access groups/Service IDs/Trusted profiles and add the trusted_profile_id output with the Editor role, otherwise the Studio's Granite calls are refused."
  default     = null
}

variable "existing_watsonx_ai_runtime_crn" {
  type        = string
  description = "Already have a Lite watsonx.ai Runtime (pm-20) instance? Paste its CRN (use together with existing_watsonx_ai_project_id). Each account gets one free Lite Runtime instance."
  default     = null
}

variable "enable_cbr" {
  type        = bool
  description = "Create the Context-Based Restrictions (CBR) network zone and the rule on the site bucket. Both are account-level, so the deployer needs the Context-Based Restrictions Administrator role. Set false to deploy without that role: there is then no network rule, and cbr_enforcement_mode and allowed_admin_ips have no effect. Setting it to false on an existing deployment removes its zone and rule."
  default     = true
}

variable "cbr_enforcement_mode" {
  type        = string
  description = "Context-Based Restrictions (CBR) rule mode for the site bucket: 'enabled' (default: blocks access from outside Code Engine, Schematics and allowed_admin_ips; the apps use the COS direct endpoint), 'report' (logs what would be blocked, blocks nothing), or 'disabled'. Running Terraform on your own computer? Put its IP in allowed_admin_ips first."
  default     = "enabled"

  validation {
    condition     = contains(["report", "enabled", "disabled"], var.cbr_enforcement_mode)
    error_message = "cbr_enforcement_mode must be one of: report, enabled, disabled."
  }
}

variable "allowed_admin_ips" {
  type        = list(string)
  description = "Optional IPv4 addresses, CIDR subnets or ranges (e.g. '203.0.113.10', '203.0.113.0/24' or '203.0.113.0-203.0.113.255') allowed in the CBR zone alongside Code Engine and Schematics."
  default     = []
}

variable "rotate_bootstrap_token" {
  type        = string
  description = "Change this to any new value (for example today's date) to issue a new one-time studio_launch_url on the next deploy, even if the old link was used or expired. The new link works once, for 7 days. Use it whenever you can't sign in, for example when you lost every device with your passkey. Leave null to keep the current link. Don't clear it afterwards: that issues a new link too."
  default     = null
}

variable "owner_claim_window_open" {
  type        = bool
  description = "Only used with signin_method = 'app-id', when no owner email is known at deploy time. true (default): the Studio's trusted profile holds an App ID Writer policy so the first-run owner claim can create your App ID user. Set false after you have claimed sign-in to remove that policy."
  default     = true
}

variable "rotate_admin_password" {
  type        = string
  description = "Only used with signin_method = 'app-id'. Change this to any new value (for example today's date) to replace the password on the owner's App ID user with a new random one that nobody can see, on the next deploy. It stops any password in use, including one you set yourself and the generated one that versions up to v2.5.0 showed as an output. Afterwards sign in with Google, or set a new password from the emailed link. Leave null to keep the current password. Don't clear it afterwards: that replaces the password again."
  default     = null
}

variable "owner_signin" {
  type        = string
  description = "Only used with signin_method = 'app-id': how you sign in to your studio with App ID. 'both' (default): Google (if you use Google for IBM Cloud) or your email and password. 'google': Google only is offered and no set-your-password email is sent; Forgot password? on the App ID sign-in page still works as a fallback. 'password': email and password only, Google stays off. Google is turned on only on App ID instances this deployment manages (new instances, or manage_existing_appid_settings = true); without google_client_id it uses IBM's shared development credentials, limited to 20 Google sign-ins a day."
  default     = "both"

  validation {
    condition     = contains(["password", "google", "both"], var.owner_signin)
    error_message = "owner_signin must be one of: password, google, both."
  }
}

variable "google_client_id" {
  type        = string
  description = "Optional, only with signin_method = 'app-id'. Client ID of your own Google OAuth client (Google Cloud console > APIs & Services > Credentials > OAuth client ID, type Web application), used instead of IBM's shared development credentials. Register the google_oauth_redirect_uri output as an authorized redirect URI. Set together with google_client_secret. Leave null to use IBM's credentials."
  default     = null
  sensitive   = true
}

variable "google_client_secret" {
  type        = string
  description = "Optional. Client secret of your own Google OAuth client. Set together with google_client_id."
  default     = null
  sensitive   = true

  validation {
    condition     = (trimspace(coalesce(var.google_client_id, " ")) == "") == (trimspace(coalesce(var.google_client_secret, " ")) == "")
    error_message = "Set google_client_id and google_client_secret together, or leave both empty to use IBM's shared development credentials."
  }
}

variable "owner_mfa" {
  type        = bool
  description = "Only used with signin_method = 'app-id'. true: password sign-ins also ask for a 6-digit code sent to your email (App ID Cloud Directory multifactor authentication, email channel). Google sign-ins are not affected (use Google's own 2-Step Verification). Only applied to App ID instances this deployment manages. Note: App ID bills MFA as advanced security events, on top of its instance price. Default false."
  default     = false
}

variable "resend_owner_password_email" {
  type        = string
  description = "Only used with signin_method = 'app-id'. Change this to any new value (for example today's date) to email the owner a new set-your-password link on the next deploy. The first email is sent automatically when the owner's App ID user is created. Not used when owner_signin is 'google'. Leave null otherwise."
  default     = null
}

# Company SSO (SAML 2.0), optional. All empty by default: the deploy stays one-click and adds nothing. Setting any
# sso_idp_* input makes sign-in use App ID (local.signin_method). Set the
# identity provider's metadata XML (or its entity ID, sign-in URL and signing certificate) to add a company
# sign-in button to App ID; clear them to remove it. Only applied to App ID instances this deployment manages.
# The same settings are also available as a separate catalog product (solutions/saml-sso); use one or the other.
variable "sso_display_name" {
  type        = string
  description = "Name of the company sign-in button on the App ID sign-in page, for example \"Acme SSO\". Empty uses \"Company SSO\". Only used when SSO is on."
  default     = ""
  nullable    = false
}

variable "sso_idp_metadata_xml" {
  type        = string
  description = "Turns on company SSO, which needs App ID, so sign-in switches to App ID whatever signin_method says (IBM bills App ID separately and it may not be free: check IBM's current App ID price). Paste your identity provider's SAML 2.0 metadata XML (the whole document, not its URL). The entity ID, sign-in URL and signing certificates are read from it. Empty (default): SSO off. Clearing it (and sso_idp_entity_id) turns SSO off again. See docs/sso.md."
  default     = ""
  nullable    = false
}

variable "sso_idp_entity_id" {
  type        = string
  description = "Alternative to sso_idp_metadata_xml (or an override): your identity provider's entity ID (issuer). Setting it turns on company SSO; then also set sso_idp_sign_in_url and sso_idp_signing_certificate."
  default     = ""
  nullable    = false
}

variable "sso_idp_sign_in_url" {
  type        = string
  description = "Your identity provider's SAML single sign-on URL (https). Overrides the one in sso_idp_metadata_xml."
  default     = ""
  nullable    = false
}

variable "sso_idp_signing_certificate" {
  type        = string
  description = "Your identity provider's signing certificate (PEM). Overrides the certificates in sso_idp_metadata_xml."
  default     = ""
  nullable    = false
}

variable "project_environment" {
  type        = string
  description = "IBM Cloud Projects target environment label applied to resource tags and the Studio management posture view."
  default     = "production"

  validation {
    condition     = contains(["development", "staging", "production"], var.project_environment)
    error_message = "project_environment must be one of: development, staging, production."
  }
}

variable "project_id" {
  type        = string
  description = "Optional IBM Cloud Project ID managing this deployment (enables project resource tagging and direct Project console link in the Studio UI)."
  default     = null
}

variable "provider_visibility" {
  type        = string
  description = "IBM Cloud provider API endpoint visibility used by IBM Cloud Projects / Schematics."
  default     = "public"

  validation {
    condition     = contains(["public", "private"], var.provider_visibility)
    error_message = "provider_visibility must be one of: public, private."
  }
}

variable "renew_ai_project" {
  type        = string
  description = "Change this to any new value (for example today's date) to have the next deploy make a new watsonx.ai project for the AI assistant, after the old one was deleted or couldn't be made. With the project in place it changes nothing."
  default     = ""
  nullable    = false
}
