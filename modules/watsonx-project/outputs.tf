output "project_id" {
  description = "ID of the watsonx.ai project."
  value       = local.project_id
}

output "url" {
  description = "The project's address in watsonx."
  value       = "${var.dataplatform_ui}/projects/${local.project_id}?context=wx"
}

output "deleted_on_destroy" {
  description = "Whether an undeploy deletes the project too. False when the last deploy was by a service ID, as with IBM Cloud Projects, or by someone who isn't a member: the undeploy then leaves it."
  value       = local.deletable
}
