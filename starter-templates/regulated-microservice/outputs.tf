output "private_endpoint" {
  description = "Private endpoint of the service (IBM Cloud private network only; no public URL)."
  value       = ibm_code_engine_app.service.endpoint_internal
}

output "bucket_name" {
  description = "The service's Object Storage bucket."
  value       = ibm_cos_bucket.data.bucket_name
}

output "trusted_profile_id" {
  description = "Trusted profile the service runs as (Writer on its bucket only)."
  value       = ibm_iam_trusted_profile.service.id
}

output "layers" {
  description = "What each teamspace:layer tag covers in this deployment."
  value = {
    app      = [ibm_code_engine_project.this.name, ibm_code_engine_app.service.name]
    data     = [ibm_cos_bucket.data.bucket_name]
    security = [ibm_iam_trusted_profile.service.name, var.cbr_enforcement_mode == "disabled" ? "no CBR rule" : "CBR rule (${var.cbr_enforcement_mode})"]
  }
}
