# Open your studio: IBM Cloud Projects shows next_steps_text and the next_step_* links (below) as the
# deployment's "Next steps".
output "studio_url" {
  description = "Open your studio: where you build, upload and share your site. Bookmark it. First visit: open the sensitive studio_launch_url output instead, which signs you in once without a password. After that, sign in here as the owner (admin_email, normally the deploying IBM Cloud user's email) with Google or your App ID password."
  value       = "${ibm_code_engine_app.studio.endpoint}/studio"
}

output "site_url" {
  description = "Your hosted site, on its own address. Opens for everyone when share_mode is 'public', and for signed-in people (you and invited colleagues) when it is 'users'; in 'link' or 'private' mode the bare address serves no pages, so create share links in the studio's Share & export panel."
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
  description = "Sensitive. One-time link that signs the deployer into the studio on the first visit, without a password. In IBM Cloud Projects, open the configuration's Outputs and reveal it; after it is used, sign in at studio_url. Set rotate_bootstrap_token to a new value and deploy to get a fresh one (for example to claim sign-in when no owner email is set up)."
  value       = "${ibm_code_engine_app.studio.endpoint}/auth/bootstrap?token=${random_password.bootstrap_token.result}"
  sensitive   = true
}

output "appid_callback_url" {
  description = "App ID redirect (callback) URL of the Studio. Registered automatically unless an existing App ID instance is reused with manage_existing_appid_settings = false; then add it to the instance's web redirect URLs yourself."
  value       = "${ibm_code_engine_app.studio.endpoint}/auth/callback"
}

output "google_oauth_redirect_uri" {
  description = "Only needed for your own Google OAuth client (google_client_id / google_client_secret): add this URI to the client's Authorized redirect URIs in the Google Cloud console. It is App ID's Google callback for this instance."
  value       = coalesce(try(ibm_appid_idp_google.owner[0].redirect_url, ""), local.google_oauth_redirect_uri)
}

output "admin_email" {
  description = "Owner email provisioned in App ID (empty when none was known at deploy time; the owner claims sign-in in the Studio)."
  value       = local.resolved_admin_email
}

output "admin_initial_password" {
  description = "Fallback only: the generated first password of the owner's App ID email-and-password sign-in. You normally don't need it: sign in with Google, or set your own password from the emailed link (or 'Email me a link to set my password' on the sign-in page). Stops working once you set a new password. Empty on a new deployment when no owner email was known at deploy time (the owner then claims sign-in in the Studio). On a deployment upgraded from v1 without a known email, this is the password of v1's owner@enterprise-vibes.local user. Change rotate_admin_password to generate a new one."
  value       = local.create_owner_user ? random_password.admin_password.result : ""
  sensitive   = true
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
  description = "Context-Based Restrictions (CBR) rule ID covering the site bucket (report-only unless cbr_enforcement_mode is 'enabled'). Empty when enable_cbr is false."
  value       = var.enable_cbr ? ibm_cbr_rule.cos_guard[0].id : ""
}

output "watsonx_ai_project_id" {
  description = "watsonx.ai project ID configured for in-browser Granite vibe coding (empty if disabled)."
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
  value       = "Open your studio. First visit: use the sensitive studio_launch_url output to sign in once. More in the getting_started output."
}

output "getting_started" {
  description = "Full first-run guide (sign-in, sharing, data, backups). The short version is next_steps_text."
  value = join("\n", compact([
    "Your Enterprise Vibes Clubhouse studio is ready.",
    "1. For your first visit, open the studio_launch_url output (marked sensitive: reveal it in the Outputs list). It signs you in once without a password.",
    "2. Bookmark your studio: ${ibm_code_engine_app.studio.endpoint}/studio",
    local.owner_email_known ? (
      var.owner_signin == "google" ? "3. Later, sign in with Google as ${local.resolved_admin_email}." :
      var.owner_signin == "password" ? "3. Check your email (and spam) for a link to set your password, then sign in with ${local.resolved_admin_email} and that password." :
      "3. Check your email (and spam) for a link to set your password, or sign in with Google. Your studio sign-in is ${local.resolved_admin_email}."
    ) : "3. No owner email was found at deploy time, so after the launch link the studio asks for your email once and sets up your App ID sign-in. Later sign-ins use App ID with that email. If the launch link is already used and sign-in is not set up, set rotate_bootstrap_token to a new value and deploy for a fresh link. After setting up sign-in, set owner_claim_window_open = false and deploy.",
    local.effective_share_mode == "users" ? "4. Sharing is 'users': your tools at ${trimsuffix(ibm_code_engine_app.site.endpoint, "/")}/ open only for people who sign in (you and the colleagues you invite). Share links from the studio's Share button still work for anyone who has one." : "4. Sharing is '${local.effective_share_mode}'. Hosted pages run on their own address (${trimsuffix(ibm_code_engine_app.site.endpoint, "/")}); create and revoke share links with the studio's Share button.",
    local.colleague_invite ? "Invite colleagues in the studio's People panel: App ID emails each one a link to set a password (from IBM's sender, so ask them to check spam)${var.owner_signin == "password" ? "" : ", or they can sign in with Google using the invited address"}. Colleagues can use your hosted tools but can never open the studio. App ID's first 1,000 sign-in events and 1,000 users a month are free." : "",
    local.data_enabled ? "Vibes Data is on: hosted pages save data with <script src=\"_data/client.js\"></script> (relative path). Create collections and their access rules in the studio's Data panel. Data lives in the Cloudant database ${local.cloudant_db_name}${var.cloudant_plan == "lite" ? " (Lite: 1 GB, about 10 writes and 20 reads a second; IBM may delete Lite instances after 30 days without activity)" : ""}; Export ZIP includes it as _vibes/data.json." : "",
    var.enable_watsonx_ai ? "5. The Vibe assistant uses watsonx.ai Granite (300,000 free tokens a month)." : "5. watsonx.ai is turned off (enable_watsonx_ai = false), so the Vibe assistant is unavailable.",
    local.data_enabled ? "6. Back up often: IBM may delete Lite services after 30 days without development activity. Export ZIP in the studio saves the site and your data; upload it again to restore the site, and use Data > Restore for the data. The Versions list covers site rollbacks." : "6. Back up often: IBM may delete Lite services after 30 days without development activity. Use Export ZIP in the studio (an exported ZIP can be uploaded again to restore) and the Versions list for rollbacks.",
    "Before you undeploy: deployments in one account share its free Lite instances. Undeploying the deployment that created an instance deletes everything in it, including other deployments' sites and data, so export first and undeploy that one last. ${local.create_watsonx_ai ? "The account-wide watsonx setting force_account_scope, which watsonx.ai setup turned on, stays on. " : ""}See https://github.com/bp-brendan/enterprise-vibes/blob/main/docs/undeploy.md",
    local.manage_appid_settings ? "" : "7. You reused an existing App ID instance without letting this deployment manage it: add ${ibm_code_engine_app.studio.endpoint}/auth/callback to that instance's web redirect URLs.",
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
  description = "GUID (tenant ID) of the App ID instance that signs people in. The Company SSO (SAML) product reads it."
  value       = local.appid_guid
}

output "appid_region" {
  description = "Region of the App ID instance. The Company SSO (SAML) product reads it."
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
