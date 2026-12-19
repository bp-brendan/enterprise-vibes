# Open your studio: IBM Cloud Projects shows next_steps_text and the next_step_* links (below) as the
# deployment's "Next steps".
output "studio_url" {
  description = "Open your studio: where you build, upload and share your site. Bookmark it. First visit: open the launch_link_page output instead, choose Show and open the link, where you create your passkey (Face ID, Touch ID, security key or device PIN). After that, sign in here with your passkey, or through App ID when signin_method is app-id."
  value       = "${ibm_code_engine_app.studio.endpoint}/studio"
}

output "site_url" {
  description = "Your hosted site, on its own address. Opens for everyone when share_mode is 'public', and for signed-in people (you and invited colleagues) when it is 'users'; in 'link' or 'private' mode the bare address serves no pages, so create share links in the studio (More menu, then Share)."
  value       = "${trimsuffix(ibm_code_engine_app.site.endpoint, "/")}/"
}

output "site_origin_url" {
  description = "Origin of the separate site app that serves hosted pages (share links are <site_origin_url>/s/<token>/). It never sees Studio cookies."
  value       = trimsuffix(ibm_code_engine_app.site.endpoint, "/")
}

output "hosted_site_url" {
  description = "Deprecated: use site_url (same value). Kept so existing consumers keep working."
  value       = "${trimsuffix(ibm_code_engine_app.site.endpoint, "/")}/"
}

output "studio_launch_url" {
  description = "Sensitive. One-time link for your first visit: open it to create your passkey and sign in (with signin_method = app-id it signs you in once, without a password). IBM Cloud Projects can't show it: open the launch_link_page output and choose Show. After it is used, sign in at studio_url. It works once and expires 7 days after it was issued. A change of sign-in method issues a new one. Used, expired, or lost every device with your passkey? Set rotate_bootstrap_token to a new value and deploy for a fresh one."
  value       = local.launch_link
  sensitive   = true
}

output "launch_link_page" {
  description = "First visit: open this IBM Cloud console page and choose Show next to the value. It is your one-time launch link: open it to create your passkey and sign in. Needs access to this deployment's Code Engine project."
  value       = local.launch_link_page
}

output "signin_method" {
  description = "How people sign in to this deployment: passkey or app-id. It is app-id when signin_method says so, when a company SSO input is set, or when an existing App ID instance is reused."
  value       = local.signin_method
}

output "appid_callback_url" {
  description = "Only with App ID sign-in (empty with passkeys): App ID redirect (callback) URL of the Studio. Registered automatically unless an existing App ID instance is reused with manage_existing_appid_settings = false; then add it to the instance's web redirect URLs yourself."
  value       = local.use_appid ? "${ibm_code_engine_app.studio.endpoint}/auth/callback" : ""
}

output "google_oauth_redirect_uri" {
  description = "Only needed with App ID sign-in (empty with passkeys) and your own Google OAuth client (google_client_id / google_client_secret): add this URI to the client's Authorized redirect URIs in the Google Cloud console. It is App ID's Google callback for this instance."
  value       = !local.use_appid ? "" : coalesce(try(ibm_appid_idp_google.owner[0].redirect_url, ""), local.google_oauth_redirect_uri)
}

output "admin_email" {
  description = "Email of the studio's owner (empty when none was known at deploy time; the owner sets it up in the Studio)."
  value       = local.resolved_admin_email
}

output "code_engine_project_id" {
  description = "ID of the IBM Cloud Code Engine project."
  value       = ibm_code_engine_project.this.project_id
}

output "cos_bucket_name" {
  description = "Name of the Cloud Object Storage bucket storing live site assets and version snapshots."
  value       = ibm_cos_bucket.site.bucket_name
}

output "trusted_profile_id" {
  description = "IAM Trusted Profile ID linked to the Studio Code Engine app (add it to an existing watsonx.ai project as an Editor collaborator)."
  value       = ibm_iam_trusted_profile.studio.id
}

output "cbr_rule_id" {
  description = "Context-Based Restrictions (CBR) rule ID covering the site bucket (enforced unless cbr_enforcement_mode says otherwise). Empty when enable_cbr is false."
  value       = var.enable_cbr ? ibm_cbr_rule.cos_guard[0].id : ""
}

output "watsonx_ai_project_name" {
  description = "Name of the watsonx.ai project this deployment makes for the AI assistant (empty when it's off, or with an existing project)."
  value       = try(module.watsonx_project[0].name, "")
}

output "watsonx_ai_project_id" {
  description = "ID of the existing watsonx.ai project given in existing_watsonx_ai_project_id. Empty for the project this deployment makes: see watsonx_ai_project_name, and the studio's Security Posture for its address."
  value       = local.watsonx_project_id
}

output "project_console_url" {
  description = "IBM Cloud Projects management plane console URL for Day-2 updates, cost estimates, and drift detection."
  value       = local.project_console_url
}

output "agent_guide_url" {
  description = "Public machine-readable AI agent discovery guide (llms.txt) for this Enterprise Vibes deployment."
  value       = "${ibm_code_engine_app.studio.endpoint}/llms.txt"
}

output "mcp_endpoint_url" {
  description = "Streamable HTTP MCP endpoint for direct IDE/CLI AI agent publishing (requires an opt-in owner-minted Agent Token)."
  value       = "${ibm_code_engine_app.studio.endpoint}/api/mcp"
}

output "design_mode" {
  description = "Design-system mode of the Studio: 'none', or 'carbon (report)' / 'carbon (enforce)' / 'carbon (off)' with the save-check setting."
  value       = var.design_system == "carbon" ? "carbon (${var.design_enforcement})" : "none"
}

# Post-deploy "next steps" outputs, shown by IBM Cloud Projects (same names as terraform-ibm-modules DAs).
output "next_steps_text" {
  description = "Short next step shown in IBM Cloud Projects. The full guide is the getting_started output."
  value       = local.use_appid ? "Open your studio. First visit, within 7 days: open the launch_link_page output, choose Show next to the value, and open that link to sign in once (later, rotate_bootstrap_token issues a new one). More in the getting_started output." : "Open your studio. First visit, within 7 days: open the launch_link_page output, choose Show next to the value, then open that link and create your passkey (Face ID, Touch ID, security key or device PIN). Later, rotate_bootstrap_token issues a new link. More in the getting_started output."
}

output "getting_started" {
  description = "Full first-run guide (sign-in, sharing, data, backups). The short version is next_steps_text."
  value = join("\n", compact([
    "Your Enterprise Vibes Clubhouse studio is ready.",
    "1. For your first visit, open ${local.launch_link_page} in IBM Cloud, choose Show next to the value, and open the link it shows. Don't share it. ${local.use_appid ? "It signs you in once without a password and expires after 7 days." : "Create your passkey there (Face ID, Touch ID, security key or device PIN). The link works once, for 7 days."} Can't get in later? Change the hidden input rotate_bootstrap_token to any new value and deploy for a new link.",
    "2. Bookmark your studio: ${ibm_code_engine_app.studio.endpoint}/studio",
    !local.use_appid ? "3. Later, sign in with your passkey. Add a second one on another device, so a lost device never locks you out." : local.owner_email_known ? (
      var.owner_signin == "google" ? "3. Later, sign in with Google as ${local.resolved_admin_email}." :
      var.owner_signin == "password" ? "3. Check your email (and spam) for a link to set your password, then sign in with ${local.resolved_admin_email} and that password." :
      "3. Check your email (and spam) for a link to set your password, or sign in with Google. Your studio sign-in is ${local.resolved_admin_email}."
    ) : "3. No owner email was found at deploy time, so after the launch link the studio asks for your email once and sets up your App ID sign-in. Later sign-ins use App ID with that email. After setting up sign-in, set owner_claim_window_open = false and deploy.",
    local.effective_share_mode == "users" ? "4. Sharing is 'users': your tools at ${trimsuffix(ibm_code_engine_app.site.endpoint, "/")}/ open only for people who sign in (you and the colleagues you invite). Share links from the studio's Share button still work for anyone who has one." : "4. Sharing is '${local.effective_share_mode}'. Hosted pages run on their own address (${trimsuffix(ibm_code_engine_app.site.endpoint, "/")}); create and revoke share links with the studio's Share button.",
    local.colleague_invite && !local.use_appid ? "Invite colleagues in the studio's People panel: each invite is a one-time link, good for 7 days, that you copy and send yourself (no email goes out). Your colleague opens it and creates a passkey. Colleagues can use your hosted tools but can never open the studio." : "",
    local.colleague_invite && local.use_appid ? "Invite colleagues in the studio's People panel: App ID emails each one a link to set a password (from IBM's sender, so ask them to check spam)${var.owner_signin == "password" ? "" : ", or they can sign in with Google using the invited address"}. Colleagues can use your hosted tools but can never open the studio." : "",
    local.data_enabled ? "Vibes Data is on: hosted pages save data with <script src=\"_data/client.js\"></script> (relative path). Create collections and their access rules in the studio's Data panel. Data lives in the Cloudant database ${local.cloudant_db_name}${var.cloudant_plan == "lite" ? " (Lite: 1 GB, about 10 writes and 20 reads a second; IBM may delete Lite instances after 30 days without activity)" : ""}; Export ZIP includes it as _vibes/data.json." : "",
    var.enable_watsonx_ai ? "5. The Vibe assistant uses watsonx.ai Granite (300,000 free tokens a month)." : "5. watsonx.ai is turned off (enable_watsonx_ai = false), so the Vibe assistant is unavailable.",
    local.data_enabled ? "6. Back up often: IBM may delete Lite services after 30 days without development activity. Export ZIP in the studio saves the site and your data; upload it again to restore the site, and use Data > Restore for the data. The Versions list covers site rollbacks." : "6. Back up often: IBM may delete Lite services after 30 days without development activity. Use Export ZIP in the studio (an exported ZIP can be uploaded again to restore) and the Versions list for rollbacks.",
    "Before you undeploy: deployments in one account share its free Lite instances. Undeploying the deployment that created an instance deletes everything in it, including other deployments' sites and data, so export first and undeploy that one last. ${try("${module.watsonx_project[0].undeploy_note} ", "")}${local.create_watsonx_ai ? "The account-wide watsonx setting force_account_scope, which watsonx.ai setup turned on, stays on. " : ""}See https://github.com/bp-brendan/enterprise-vibes/blob/main/docs/undeploy.md",
    local.use_appid ? "You sign in with App ID. IBM bills App ID separately and it may not be free: check IBM's current App ID price. Passkeys need no App ID: set signin_method = passkey, with no company SSO input and no existing App ID instance." : "",
    !local.use_appid || local.manage_appid_settings ? "" : "7. You reused an existing App ID instance without letting this deployment manage it: add ${ibm_code_engine_app.studio.endpoint}/auth/callback to that instance's web redirect URLs.",
    var.design_system == "carbon" ? "Carbon mode is on: the studio and connected agents build pages from IBM Carbon components, and every save is checked (${var.design_enforcement == "enforce" ? "pages with errors are refused" : var.design_enforcement == "off" ? "checks are turned off" : "problems are listed, saves still go through"})." : "",
    local.sso_enabled ? "Company SSO is on: give your identity provider the sso_sp_metadata output (App ID's service provider metadata), with NameID format emailAddress and signed assertions. Then the App ID sign-in page shows '${module.saml_sso[0].display_name}'. Only the emails your studio allows can get in. See docs/sso.md." : (local.sso_requested ? "Company SSO inputs are set but were not applied: this deployment does not manage the existing App ID instance (set manage_existing_appid_settings = true)." : ""),
  ]))
}

output "next_step_primary_label" {
  description = "Primary next-step button label."
  value       = "Open your studio"
}

output "next_step_primary_url" {
  description = "Primary next-step URL (the studio)."
  value       = "${ibm_code_engine_app.studio.endpoint}/studio"
}

output "next_step_secondary_label" {
  description = "Secondary next-step button label."
  value       = local.effective_share_mode == "public" ? "Open your hosted site" : local.effective_share_mode == "users" ? "Open your team tools" : "Manage this deployment in IBM Cloud Projects"
}

output "next_step_secondary_url" {
  description = "Secondary next-step URL: the hosted site in 'public' or 'users' sharing mode (users sign in), otherwise IBM Cloud Projects."
  value       = contains(["public", "users"], local.effective_share_mode) ? "${trimsuffix(ibm_code_engine_app.site.endpoint, "/")}/" : local.project_console_url
}

output "data_api_url" {
  description = "Vibes Data API base on the site origin (empty when enable_vibes_data is false). Hosted pages call it with relative URLs (_data/<collection>) and load the browser client from _data/client.js."
  value       = local.data_enabled ? "${trimsuffix(ibm_code_engine_app.site.endpoint, "/")}/_data/" : ""
}

output "vibes_data_database" {
  description = "Name of the Cloudant database that holds Vibes Data (empty when enable_vibes_data is false)."
  value       = local.data_enabled ? local.cloudant_db_name : ""
}

output "appid_tenant_id" {
  description = "GUID (tenant ID) of the App ID instance that signs people in (empty with passkeys: set signin_method = app-id first). The Company SSO (SAML) product reads it."
  value       = local.appid_guid
}

output "appid_region" {
  description = "Region of the App ID instance (empty with passkeys). The Company SSO (SAML) product reads it."
  value       = local.appid_region
}

output "sso_sp_metadata" {
  description = "Company SSO: App ID's SAML service provider metadata XML to give your identity provider (empty when SSO is off)."
  value       = local.sso_enabled ? module.saml_sso[0].sp_metadata : ""
}

output "sso_acs_url" {
  description = "Company SSO: App ID's assertion consumer service (reply) URL, derived from App ID's URL pattern; sso_sp_metadata is the source of truth (empty when SSO is off)."
  value       = local.sso_enabled ? module.saml_sso[0].acs_url : ""
}

output "sso_sp_entity_id" {
  description = "Company SSO: App ID's service provider entity ID (audience), derived from App ID's URL pattern; sso_sp_metadata is the source of truth (empty when SSO is off)."
  value       = local.sso_enabled ? module.saml_sso[0].sp_entity_id : ""
}
