output "studio_url" {
  description = "URL of the Carbon-styled Enterprise Vibes Studio (App ID protected)."
  value       = "${ibm_code_engine_app.studio.endpoint}/studio"
}

output "hosted_site_url" {
  description = "URL where the user's deployed static HTML/ZIP site is served."
  value       = "${ibm_code_engine_app.studio.endpoint}/site/"
}

output "studio_launch_url" {
  description = "One-time magic launch URL giving the deploying user instant first-visit access to the Studio."
  value       = "${ibm_code_engine_app.studio.endpoint}/auth/bootstrap?token=${random_password.bootstrap_token.result}"
  sensitive   = true
}

output "admin_email" {
  description = "Single authorized App ID user email provisioned for Enterprise Vibes."
  value       = local.resolved_admin_email
}

output "admin_initial_password" {
  description = "Initial password generated for the single App ID Cloud Directory user (for subsequent OIDC sign-ins)."
  value       = random_password.admin_password.result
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
  description = "IAM Trusted Profile ID linked to the Code Engine application."
  value       = ibm_iam_trusted_profile.studio.id
}

output "cbr_rule_id" {
  description = "Context-Based Restrictions (CBR) rule ID protecting the Cloud Object Storage instance."
  value       = ibm_cbr_rule.cos_guard.id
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
