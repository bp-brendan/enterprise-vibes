output "name" {
  description = "Name of the watsonx.ai project. The app finds it by this name; its ID isn't kept in Terraform."
  value       = var.name
}

output "undeploy_note" {
  description = "What an undeploy does with the project."
  value       = "Your AI project (${var.name}) is deleted with an undeploy if watsonx allows it and it holds no work of your own. Otherwise it stays, and the undeploy log says why and how to delete it. It costs nothing by itself; on a paid Object Storage plan, only the few small files watsonx keeps for it count."
}
