output "app_url" {
  description = "Public URL of the Code Engine app (it wakes on the first request)."
  value       = ibm_code_engine_app.app.endpoint
}

output "bucket_name" {
  description = "Object Storage bucket the app reads and writes."
  value       = ibm_cos_bucket.data.bucket_name
}

output "watsonx_ai_runtime_crn" {
  description = "watsonx.ai Runtime instance the app may call (created or reused Lite)."
  value       = local.wx_crn
}

output "trusted_profile_id" {
  description = "Trusted profile the app runs as (bucket Writer and watsonx.ai Writer only)."
  value       = ibm_iam_trusted_profile.app.id
}
