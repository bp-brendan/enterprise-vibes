variable "ibmcloud_api_key" {
  type        = string
  description = "IBM Cloud API key used to deploy resources. Optional when deploying via IBM Cloud Projects authentication or IC_API_KEY."
  default     = null
  sensitive   = true
}

variable "prefix" {
  type        = string
  description = "Short prefix applied to provisioned Workplane resources (a unique 4-character suffix is appended automatically)."
  default     = "teamcon"

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{0,14}[a-z0-9]$", var.prefix)) && !can(regex("--", var.prefix))
    error_message = "prefix must begin with a lowercase letter, contain only lowercase letters, digits, or single hyphens '-', and be 2-16 characters long."
  }
}

variable "team_name" {
  type        = string
  description = "Display name of the team workspace (used for the console header, Private Catalog label, and Users/Admins IAM Access Groups)."
  default     = "Workplane"

  validation {
    condition     = length(trimspace(var.team_name)) >= 2 && length(trimspace(var.team_name)) <= 48
    error_message = "team_name must be 2 to 48 characters."
  }
}

variable "region" {
  type        = string
  description = "IBM Cloud region for regional resources (Code Engine, COS bucket, watsonx.ai Lite and, when used, App ID)."
  default     = "us-south"

  validation {
    condition     = contains(["us-south", "eu-de", "eu-gb", "jp-tok", "au-syd"], var.region)
    error_message = "region must be one of: us-south, eu-de, eu-gb, jp-tok, au-syd."
  }
}

variable "admin_emails" {
  type        = list(string)
  description = "Optional list of Admin email addresses seeded into both Users and Admins IAM Access Groups (the deploying IAM user email is added automatically when available)."
  default     = []
}

variable "existing_resource_group_name" {
  type        = string
  description = "Optional existing IBM Cloud Resource Group name. Leave null to auto-create a dedicated resource group."
  default     = null
}

variable "resource_group_mode" {
  type        = string
  description = "Where Workplane puts its resources when existing_resource_group_name is empty: \"dedicated\" (default) creates <prefix>-workplane-<id> and scopes the Users and Admins access groups and Team Catalog projects to it; \"default\" uses the account's default resource group. A deployment that already has its own group keeps it in either mode, so upgrades never move it. On a Lite account (one resource group allowed) \"dedicated\" falls back to the default group and says so in resource_group_note."
  default     = "dedicated"
  nullable    = false

  validation {
    condition     = contains(["dedicated", "default"], var.resource_group_mode)
    error_message = "resource_group_mode must be \"dedicated\" or \"default\"."
  }
}

variable "resource_tags" {
  type        = list(string)
  description = "IBM Cloud resource tags applied to provisioned resources."
  default     = ["app:team-console", "managed-by:ibm-cloud-projects"]
}

variable "app_image_reference" {
  type        = string
  description = "Advanced override for the Workplane container image. Leave empty (default) so the image always follows this release (team-console:v<release version>), including after catalog updates. An older official release tag is ignored as a stale catalog default; to run an older image on purpose, pin it by digest."
  default     = ""
}

variable "enable_watsonx_ai" {
  type        = bool
  description = "Provision or reuse IBM watsonx.ai (Lite Runtime + Free Studio, 300k tokens/month) for Team Assistant."
  default     = true
}

variable "watsonx_ai_model_id" {
  type        = string
  description = "Default watsonx.ai chat model for Team Assistant."
  default     = "ibm/granite-4-h-small"
}

variable "auto_reuse_lite_instances" {
  type        = bool
  description = "When true (default), automatically detects and reuses existing active Lite COS and watsonx.ai instances in the account."
  default     = true
}

variable "existing_cos_instance_crn" {
  type        = string
  description = "Optional CRN of an existing Cloud Object Storage instance."
  default     = null
}

variable "existing_appid_instance_crn" {
  type        = string
  description = "Optional CRN of an existing App ID instance. Sign-in then uses App ID, whatever signin_method says."
  default     = null
}

variable "existing_watsonx_ai_project_id" {
  type        = string
  description = "Optional existing watsonx.ai project ID to reuse instead of creating a new one."
  default     = null
}

variable "existing_watsonx_ai_runtime_crn" {
  type        = string
  description = "Optional CRN of an existing Lite watsonx.ai Runtime instance (use with existing_watsonx_ai_project_id)."
  default     = null
}

variable "signin_method" {
  type        = string
  description = "How people sign in. 'passkey' (default): each person uses a passkey (Face ID, Touch ID, security key or device PIN), checked by Workplane itself, with no extra IBM Cloud service. 'app-id': IBM Cloud App ID, for company SSO (SAML), Google or email and password. From January 1, 2027 IBM charges US$100 a month per App ID instance (graduated tier). App ID is also used, whatever this says, when any sso_idp_* input is set or existing_appid_instance_crn is given. UPDATING a deployment that signs in with App ID: the default removes the App ID instance this deployment created, with its users, passwords and Google or company SSO setup; set 'app-id' before you deploy the update to keep it. Any change of method issues a new one-time workplane_launch_url, and teammates then need an invite link from an Admin. Who gets in is still decided by the IAM access groups."
  default     = "passkey"
  nullable    = false

  validation {
    condition     = contains(["passkey", "app-id"], var.signin_method)
    error_message = "signin_method must be one of: passkey, app-id."
  }
}

variable "owner_signin" {
  type        = string
  description = "Only used with signin_method = 'app-id'. App ID sign-in methods enabled: 'both' (Google + email/password), 'google', or 'password'."
  default     = "both"

  validation {
    condition     = contains(["password", "google", "both"], var.owner_signin)
    error_message = "owner_signin must be one of: password, google, both."
  }
}

variable "sso_display_name" {
  type        = string
  description = "Display name of the Company SSO (SAML 2.0) button shown on the sign-in screen."
  default     = "Company SSO"
  nullable    = false
}

variable "sso_idp_metadata_xml" {
  type        = string
  description = "Your identity provider's SAML 2.0 metadata XML document. Setting it turns on Company SSO, which uses App ID whatever signin_method says. Leave empty to disable Company SSO."
  default     = ""
  nullable    = false
}

variable "sso_idp_entity_id" {
  type        = string
  description = "Optional SAML identity provider entity ID (alternative or override to sso_idp_metadata_xml)."
  default     = ""
  nullable    = false
}

variable "sso_idp_sign_in_url" {
  type        = string
  description = "Optional SAML identity provider HTTPS single sign-on URL."
  default     = ""
  nullable    = false
}

variable "sso_idp_signing_certificate" {
  type        = string
  description = "Optional SAML identity provider PEM signing certificate."
  default     = ""
  nullable    = false
}

variable "team_repo" {
  type        = string
  description = "GitHub repo (\"owner/name\") that holds this Workplane's configuration as code. Leave empty to keep the configuration in the console only."
  default     = ""
  nullable    = false

  validation {
    condition     = var.team_repo == "" || can(regex("^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9._-]{1,100}$", var.team_repo))
    error_message = "team_repo must be empty or look like \"owner/name\"."
  }
}

variable "team_repo_branch" {
  type        = string
  description = "Branch of team_repo that Workplane reads its configuration from."
  default     = "main"
  nullable    = false
}

variable "team_repo_path" {
  type        = string
  description = "Folder in team_repo that holds the Workplane configuration (console.json, notes.md, skills/, catalog.json)."
  default     = "workplane"
  nullable    = false

  validation {
    condition     = can(regex("^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$", var.team_repo_path)) && !can(regex("(^|/)\\.\\.?(/|$)", var.team_repo_path))
    error_message = "team_repo_path must be a relative folder such as \"workplane\"."
  }
}

variable "github_token" {
  type        = string
  description = "Optional fine-grained GitHub token with Contents (read and write) and Pull requests (read and write) on team_repo only. Stored in the Code Engine secret, never in a plain environment variable. Without it Workplane can only read a public repo."
  default     = ""
  sensitive   = true
  nullable    = false
}

variable "repo_sync_mode" {
  type        = string
  description = "How console edits reach team_repo: 'pull-request' (default; Team Catalog, Team Skill content, rollback and project-config changes open a PR, everyday edits such as apps, look, notes and pins commit straight to the branch in the background), 'direct' (every change commits straight to the branch) or 'read-only' (edit on GitHub only). A governance.prRequiredFor list in the repo's console.json overrides the PR list."
  default     = "pull-request"

  validation {
    condition     = contains(["pull-request", "direct", "read-only"], var.repo_sync_mode)
    error_message = "repo_sync_mode must be one of: pull-request, direct, read-only."
  }
}

variable "cbr_enforcement_mode" {
  type        = string
  description = "Context-Based Restrictions (CBR) rule enforcement mode on the Workplane COS bucket: 'enabled' (default: blocks access from outside Code Engine, Schematics and allowed_admin_ips), 'report' (logs only) or 'disabled' (no zone or rule, for a deployer without the account-level Context-Based Restrictions Administrator role)."
  default     = "enabled"

  validation {
    condition     = contains(["disabled", "report", "enabled"], var.cbr_enforcement_mode)
    error_message = "cbr_enforcement_mode must be one of: disabled, report, enabled."
  }
}

variable "enable_invites" {
  type        = bool
  description = "When true (default), Admins can invite people into the IBM Cloud account from Workplane. When false, the console can only add people already in the account, and its user-management access drops from Editor to Viewer."
  default     = true
}

variable "allowed_admin_ips" {
  type        = list(string)
  description = "Optional IPv4 addresses, CIDR subnets, or IP ranges allowed in the CBR zone alongside Code Engine and Schematics."
  default     = []
}

variable "project_environment" {
  type        = string
  description = "IBM Cloud Projects environment label applied to resource tags."
  default     = "production"

  validation {
    condition     = contains(["development", "staging", "production"], var.project_environment)
    error_message = "project_environment must be one of: development, staging, production."
  }
}

variable "project_id" {
  type        = string
  description = "Optional IBM Cloud Project ID managing this deployment."
  default     = null
}

variable "provider_visibility" {
  type        = string
  description = "IBM Cloud provider API endpoint visibility ('public' or 'private')."
  default     = "public"

  validation {
    condition     = contains(["public", "private"], var.provider_visibility)
    error_message = "provider_visibility must be one of: public, private."
  }
}

variable "workplane_config" {
  type        = string
  description = "Optional Workplane settings as JSON, in the same shape as the team repo's console.json (title, brand with theme, fonts and colors, assistant, aiMonthlyTokensPerPerson, apps, shortcuts, statusPulse, homeLayout, skillLabels, notesMode, mcp, agents, ephemeral, broadcasts, skillOrder, sampleData). Only the keys you set are applied. Applied when this value changes; a redeploy with the same value keeps Admins' edits."
  default     = ""
  nullable    = false

  validation {
    condition     = var.workplane_config == "" || can(keys(jsondecode(var.workplane_config)))
    error_message = "workplane_config must be a JSON object, such as {\"title\": \"Platform team\"}."
  }
}

variable "fleet_policy" {
  type        = string
  description = "Optional Platform Team policy for Admin settings, as JSON: {\"defaults\": {...}, \"locked\": [...]}. Keys are console.json paths: title, brand.icon, brand.customIconUrl, brand.theme, brand.tokens, brand.iconPack, brand.fonts.text, brand.fonts.headings, brand.fonts.code, assistant.name, assistant.subtitle, assistant.icon, assistant.customIconUrl, homeLayout.order, homeLayout.hidden, apps, shortcuts, skillLabels, assistant.enabled, aiMonthlyTokensPerPerson, aiAllowanceRequests, notesMode, sampleData, skillOrder, statusPulse.ciAlerts, statusPulse.repoAlerts, broadcasts.enabled, activity.adminsOnly, activity.hiddenTypes, cards.enabled, cards.teamPins, assistant.model, assistant.attachments, mcp.enabled, mcp.userTokens, mcp.oauthEnabled, mcp.oauthMaxSessionDays, mcp.scope.projects, mcp.scope.notes, mcp.scope.skills, mcp.scope.diagrams, ephemeral.defaultTtlHours, ephemeral.maxTtlHours, ephemeral.allowNever, ephemeral.maxActivePerUser, deploy.allowedResourceGroups, notifications.enabled, notifications.routes, agents.writeEnabled, agents.readOnly, agents.actions.extend_self_destruct, agents.actions.start_project_from_team_catalog, agents.actions.add_team_note, agents.actions.propose_skill, agents.actions.pin_project_output, agents.actions.reorder_apps, agents.actions.post_broadcast, agents.actions.clear_broadcast, orchestrate.autoRegister, orchestrate.writeAccess, assistant.provider, assistant.fallbackToWatsonx, notifications.manageDestinations. The orchestrate.autoRegister, orchestrate.writeAccess, assistant.provider, assistant.fallbackToWatsonx and notifications.manageDestinations keys are applied at deploy and replace auto_register_orchestrate, orchestrate_write_access, ai_provider, ai_fallback_to_watsonx and event_notifications_manage_destinations. Defaults are applied when this value changes; locked keys need a default and can't be changed in Workplane, its API or the team repo. Empty (the default) changes nothing."
  default     = ""
  nullable    = false

  validation {
    condition     = var.fleet_policy == "" || can(keys(jsondecode(var.fleet_policy)))
    error_message = "fleet_policy must be a JSON object, such as {\"defaults\": {\"assistant.enabled\": false}, \"locked\": [\"assistant.enabled\"]}."
  }

  validation {
    condition     = var.fleet_policy == "" || alltrue([for k in try(keys(jsondecode(var.fleet_policy)), []) : contains(["defaults", "locked"], k)])
    error_message = "fleet_policy takes only \"defaults\" and \"locked\"."
  }
}

variable "team_notes" {
  type        = string
  description = "Optional Team Notes in Markdown (the first # heading is the title). Applied when this value changes."
  default     = ""
  nullable    = false
}

variable "team_catalog" {
  type        = string
  description = "Optional Team Catalog as JSON, in the same shape as the team repo's catalog.json (offerings and ibmArchitectures). Applied when this value changes."
  default     = ""
  nullable    = false

  validation {
    condition     = var.team_catalog == "" || can(keys(jsondecode(var.team_catalog)))
    error_message = "team_catalog must be a JSON object with offerings and/or ibmArchitectures."
  }
}

variable "team_skills" {
  type        = string
  description = "Optional Team Skills as JSON: an object of skill name to SKILL.md text, such as {\"release-checklist\": \"---\\nname: release-checklist\\n...\"}. Added to the team's skills (same name replaces). Applied when this value changes."
  default     = ""
  nullable    = false

  validation {
    condition     = var.team_skills == "" || (can(keys(jsondecode(var.team_skills))) && alltrue([for k in try(keys(jsondecode(var.team_skills)), []) : can(regex("^[a-z0-9][a-z0-9-]{0,62}$", k))]))
    error_message = "team_skills must be a JSON object whose names are lowercase letters, numbers and hyphens, such as \"release-checklist\"."
  }
}

variable "show_sample_data" {
  type        = bool
  description = "Demo mode: fill Home with marked sample projects, Team Notes, a broadcast banner, status and activity, for trying Workplane or demos. Never touches real IBM Cloud resources or real settings; turning it off removes all sample content. Admins can also switch it in Customize unless fleet_policy locks sampleData. Applied when this value changes."
  default     = false
  nullable    = false
}

variable "enable_project_discovery" {
  type        = bool
  description = "Let Workplane see every project in the account (read-only Viewer on Projects) so Admins get one-click suggestions of projects to add. Off by default: Workplane then sees only its own resource group and projects shared with it."
  default     = false
  nullable    = false
}

variable "create_projects" {
  type        = bool
  description = "Let Workplane create IBM Cloud projects, so one click deploy works from start to finish. IBM Cloud checks the permission to create a project against the whole account, so this gives Workplane's trusted profile an IAM custom role, Workplane Project Creator, for the Projects service in the account. The role can create projects and read compliance zones, nothing else, and every Workplane in the account shares it. The deploying identity needs Administrator on Role management (only if the role doesn't exist yet) and on IBM Cloud Projects for the whole account. Without them the deployment still succeeds, and the project_creation_note output says how an administrator turns it on. Set false and Workplane gets no account-wide Projects role: an Admin creates each empty project and Workplane takes it from there. Free."
  default     = true
  nullable    = false
}

variable "one_click_deploy_profile" {
  type        = bool
  description = "Create the trusted profile IBM Cloud Projects deploys one click deploy templates with, so Deploy runs end to end (validate, approve, deploy). It trusts only the projects Workplane creates and creates resources only in the Workplane resource group (add policies to its Deploys access group for templates that need more), but the IAM Identity Administrator role IBM requires is account-wide: a deploy with it can manage the account's service IDs, API keys and trusted profiles, but only Workplane (under the team's rules) and Admins can deploy with it: members are view-only in IBM Cloud Projects. Free. Set false to leave deploy authentication to each configuration in IBM Cloud Projects."
  default     = true
  nullable    = false
}

variable "deploy_allowed_resource_groups" {
  type        = list(string)
  description = "Other resource groups, by name, that team catalog deploys may go to besides Workplane's own (at most 4). Empty (default): Workplane's group only. Workplane fills and locks every template's resource group input with an allowed group and refuses any other; Admins pick from these groups in Customize (deploy.allowedResourceGroups). With one_click_deploy_profile, each group listed also gets the Deploys access group's Viewer on the group and Administrator and Manager on the services in it, so IAM and the setting match. Each group must already exist. Free."
  default     = []
  nullable    = false

  validation {
    condition     = length(var.deploy_allowed_resource_groups) <= 4 && alltrue([for g in var.deploy_allowed_resource_groups : can(regex("^[A-Za-z0-9][A-Za-z0-9 _-]{0,39}$", trimspace(g)))])
    error_message = "List at most 4 resource group names (letters, digits, spaces, hyphens and underscores, up to 40 characters each)."
  }
}

variable "mcp_user_tokens_enabled" {
  type        = bool
  description = "When true (default), all signed-in team members can generate up to 2 personal read-only MCP keys (7 or 30 days) for their own coding agents. Admins can also toggle this in Customize → AI."
  default     = true
  nullable    = false
}

variable "orchestrate_instance_crn" {
  type        = string
  description = "Optional CRN of a watsonx Orchestrate instance your team uses. When set, the watsonx Orchestrate app tile opens that instance and Connect your agent → watsonx Orchestrate links straight to it. Workplane never creates the instance; add Workplane as a remote MCP server with the guided steps, or set auto_register_orchestrate. Empty (the default) changes nothing."
  default     = ""
  nullable    = false

  validation {
    condition     = var.orchestrate_instance_crn == "" || can(regex("^crn:v1:[a-z0-9-]+:[a-z]+:watsonx-orchestrate:[a-z0-9-]*:a/[0-9a-f]{32}:[0-9a-f-]{36}::$", var.orchestrate_instance_crn))
    error_message = "orchestrate_instance_crn must be a watsonx Orchestrate instance CRN, such as crn:v1:bluemix:public:watsonx-orchestrate:us-south:a/<account id>:<instance id>::."
  }
}

variable "auto_register_orchestrate" {
  type        = bool
  description = "When true and orchestrate_instance_crn is set, the deploy registers Workplane in that watsonx Orchestrate instance as the remote MCP server \"workplane\" (Streamable HTTP, <console>/mcp) with a dedicated read-only MCP key labelled \"watsonx Orchestrate (deploy)\" (stored hashed, revocable, rotated on each release update). Uses the deployer's IAM token, which needs access to the instance. Best effort: it uses the same API calls as IBM's watsonx Orchestrate ADK and may change while the MCP gateway is in preview. A failed registration never fails the deploy; follow the guided steps instead. Default false (true in the Demo flavor)."
  default     = false
  nullable    = false
}

variable "orchestrate_write_access" {
  type        = bool
  description = "When true (with auto_register_orchestrate), Workplane asks an Admin to create a 7-day write key for watsonx Orchestrate in Connect your agent → watsonx Orchestrate (it acts for that person, governed and audited). The deploy key \"watsonx Orchestrate (deploy)\" itself always stays read-only and lasts 365 days (a release update issues a fresh one): Workplane can't update Orchestrate's stored credential, so it never issues a short-lived write key it couldn't rotate. fleet_policy's orchestrate.writeAccess replaces this input. Default false."
  default     = false
  nullable    = false
}

variable "rotate_bootstrap_token" {
  type        = string
  description = "Change this to any new value (for example today's date) to issue a new one-time workplane_launch_url on the next deploy, even if the old link was used or expired. The new link works once, for 7 days. Use it when no Admin can sign in. Leave null to keep the current link. Don't clear it afterwards: that issues a new link too."
  default     = null
}

variable "rotate_repo_webhook_secret" {
  type        = number
  description = "Increase by 1 (0 → 1 → 2 …) to rotate the GitHub webhook secret on the next deploy. The new value is the repo_webhook_secret output; the previous secret keeps working for 7 days (overlap) so you can update the webhook in GitHub without missed deliveries. Default 0 (never rotated). Only ever increase it."
  default     = 0
  nullable    = false
  validation {
    condition     = var.rotate_repo_webhook_secret >= 0 && floor(var.rotate_repo_webhook_secret) == var.rotate_repo_webhook_secret
    error_message = "rotate_repo_webhook_secret must be a whole number, 0 or more."
  }
}

variable "console_keep_warm" {
  type        = bool
  description = "When true, keeps one Workplane instance running so agents such as watsonx Orchestrate never wait for a cold start (Orchestrate gives an MCP server 30 seconds to answer). This leaves the Code Engine free tier: one always-on 0.25 vCPU / 0.5 GB instance costs roughly US$20–25 a month at list price. Default false (scale to zero, no charge)."
  default     = false
  nullable    = false
}

variable "ephemeral_teardown_mode" {
  type        = string
  description = "Self-destruct timer teardown: \"off\" (default; no template offers a timer), \"warn-only\" (timers and warnings, nothing is removed) or \"on\" (an hourly Code Engine job undeploys the configurations of projects whose self-destruct timer ran out, through IBM Cloud Projects, and tags them torn down; the projects are kept). Only projects tagged workplane-expires-at are ever touched. When not off, Workplane also gets the job, its cron subscription and Schematics Reader in its resource group (to flag resources that may not delete cleanly)."
  default     = "off"
  nullable    = false

  validation {
    condition     = contains(["off", "warn-only", "on"], var.ephemeral_teardown_mode)
    error_message = "ephemeral_teardown_mode must be \"off\", \"warn-only\" or \"on\"."
  }
}

variable "workplane_plan" {
  type        = string
  description = "Workplane subscription plan: \"free\" (default; one per IBM Cloud account) or \"standard\" (charged monthly per additional Workplane; planned US$149, less from the 6th, first month prorated; IBM has not confirmed the tiers or proration). Used only when create_service_instance is true (coming soon; not offered in the catalog yet)."
  default     = "free"
  nullable    = false

  validation {
    condition     = contains(["free", "standard"], var.workplane_plan)
    error_message = "workplane_plan must be \"free\" or \"standard\"."
  }
}

variable "create_service_instance" {
  type        = bool
  description = "Create the Workplane subscription (an IBM Cloud service instance of \"workplane\" on workplane_plan). Coming soon: off by default and left out of ibm_catalog.json until the Workplane service and its broker are live; turning it on before then fails the deploy."
  default     = false
  nullable    = false
}

variable "ai_provider" {
  type        = string
  description = "Where Ask sends questions: \"watsonx\" (default; watsonx.ai Lite, $0) or \"openai_compatible\" (an OpenAI-compatible chat completions endpoint: llm_base_url, llm_model and a key from llm_api_key_secret_crn or llm_api_key). Usage from the provider's token counts still counts against the AI allowance; provider charges are billed by that provider. fleet_policy's assistant.provider replaces this input."
  default     = "watsonx"
  nullable    = false

  validation {
    condition     = contains(["watsonx", "openai_compatible"], var.ai_provider)
    error_message = "ai_provider must be \"watsonx\" or \"openai_compatible\"."
  }
}

variable "ai_fallback_to_watsonx" {
  type        = bool
  description = "With ai_provider = \"openai_compatible\": when the external provider fails, answer with watsonx.ai instead (when watsonx.ai is set up). False shows Ask's no-AI answers. fleet_policy's assistant.fallbackToWatsonx replaces this input. Default true."
  default     = true
  nullable    = false
}

variable "llm_base_url" {
  type        = string
  description = "With ai_provider = \"openai_compatible\": the https base URL of the chat completions API, without /chat/completions (for example https://api.example.com/v1)."
  default     = ""
  nullable    = false

  validation {
    condition     = var.llm_base_url == "" || can(regex("^https://[^/?#@\\s]+(/[^?#\\s]*)?$", var.llm_base_url))
    error_message = "llm_base_url must be an https URL such as https://api.example.com/v1."
  }
}

variable "llm_model" {
  type        = string
  description = "With ai_provider = \"openai_compatible\": the model name the provider expects."
  default     = ""
  nullable    = false
}

variable "llm_api_key" {
  type        = string
  description = "The provider key for ai_provider = \"openai_compatible\" (stored as a Code Engine secret — free; never a plain environment variable, never sent to the browser, MCP or logs). The default, documented path. Use a key scoped to this one use and set a spend cap with the provider. If llm_api_key_secret_crn is also set, Secrets Manager wins and this key is not used."
  default     = ""
  sensitive   = true
  nullable    = false
}

variable "llm_api_key_secret_crn" {
  type        = string
  description = "Optional: use IBM Cloud Secrets Manager instead (central rotation; paid after trial). The CRN of a Secrets Manager secret (arbitrary secret payload, or an IAM credentials or key-value secret's api_key) holding the provider key for ai_provider = \"openai_compatible\". Workplane reads it at runtime with its trusted profile, which gets SecretsReader on that one secret only (created only when this is set). Rotate the key in Secrets Manager; no redeploy needed. When set, it takes precedence over llm_api_key."
  default     = ""
  nullable    = false

  validation {
    condition     = var.llm_api_key_secret_crn == "" || can(regex("^crn:v1:[a-z0-9-]+:[a-z]+:secrets-manager:[a-z0-9-]+:a/[0-9a-f]{32}:[0-9a-f-]{36}:secret:[0-9a-f-]{36}$", var.llm_api_key_secret_crn))
    error_message = "llm_api_key_secret_crn must be a Secrets Manager secret CRN, such as crn:v1:bluemix:public:secrets-manager:us-south:a/<account id>:<instance id>:secret:<secret id>."
  }
}

variable "slack_webhook_url" {
  type        = string
  description = "Optional Slack incoming webhook URL (https://hooks.slack.com/services/...) for Workplane notifications: approvals, self-destruct timers, project notices and Red Alerts. Kept in the Code Engine secret and never shown again. Admins can also set or replace it in Customize → Notifications. Empty (the default) sends nothing to Slack."
  default     = ""
  sensitive   = true
  nullable    = false

  validation {
    condition     = var.slack_webhook_url == "" || can(regex("^https://hooks\\.slack\\.com/(services|workflows|triggers)/", var.slack_webhook_url))
    error_message = "slack_webhook_url must be a Slack incoming webhook URL starting with https://hooks.slack.com/services/."
  }
}

variable "teams_webhook_url" {
  type        = string
  description = "Optional Microsoft Teams Workflows webhook URL (from the Teams template \"Send webhook alerts to a channel\") for Workplane notifications. Office 365 Connector URLs were retired and are refused. Kept in the Code Engine secret and never shown again. Admins can also set it in Customize → Notifications. Empty (the default) sends nothing to Teams."
  default     = ""
  sensitive   = true
  nullable    = false

  validation {
    condition     = var.teams_webhook_url == "" || can(regex("^https://[A-Za-z0-9.-]+\\.(logic\\.azure\\.com|api\\.powerplatform\\.com)(:443)?/", var.teams_webhook_url))
    error_message = "teams_webhook_url must be a Teams Workflows webhook URL on logic.azure.com or api.powerplatform.com."
  }
}

variable "event_notifications_mode" {
  type        = string
  description = "Optional IBM Cloud Event Notifications for central routing of Workplane notifications. off: none (direct Slack/Teams webhooks are the $0 path). auto: use an Event Notifications instance already in the account, else create a Lite one. existing: use event_notifications_instance_crn. Workplane registers itself as an API source (workplane-<name>) and gets only the Event Notification Publisher role on an instance it didn't create. It creates no topics up front and never deletes an instance it adopted."
  default     = "off"
  nullable    = false

  validation {
    condition     = contains(["off", "auto", "existing"], var.event_notifications_mode)
    error_message = "event_notifications_mode must be off, auto or existing."
  }
}

variable "event_notifications_instance_crn" {
  type        = string
  description = "CRN of the Event Notifications instance to use when event_notifications_mode is existing (or to pick one in auto mode). Workplane never deletes it."
  default     = ""
  nullable    = false

  validation {
    condition     = var.event_notifications_instance_crn == "" || can(regex("^crn:v1:[a-z0-9-]+:[a-z]+:event-notifications:[a-z0-9-]+:a/[0-9a-f]{32}:[0-9a-f-]{36}::$", var.event_notifications_instance_crn))
    error_message = "event_notifications_instance_crn must be an Event Notifications instance CRN, such as crn:v1:bluemix:public:event-notifications:us-south:a/<account id>:<instance id>::."
  }
}

variable "event_notifications_manage_destinations" {
  type        = bool
  description = "Platform Team switch: let Admins manage workplane- destinations and topics on the Event Notifications instance from Customize → Notifications. Grants Workplane's trusted profile the Manager role on that one instance (Publisher otherwise). fleet_policy notifications.manageDestinations replaces this input. Default false."
  default     = false
  nullable    = false
}

variable "renew_ai_project" {
  type        = string
  description = "Change this to any new value (for example today's date) to have the next deploy make a new watsonx.ai project for the AI assistant, after the old one was deleted or couldn't be made. With the project in place it changes nothing."
  default     = ""
  nullable    = false
}
