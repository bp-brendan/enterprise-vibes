output "name" {
  description = "Name of the watsonx.ai project. The app finds it by this name; its ID isn't kept in Terraform."
  value       = var.name
}

output "undeploy_note" {
  description = "What an undeploy does with the project."
  value       = "Your AI project (${var.name}) stays when you undeploy, unless you delete it in the app first. It costs nothing by itself; on a paid Object Storage plan, only the few small files watsonx keeps for it count."
}
