# tflint configuration for the Teamspace deployable architecture.
config {
  call_module_type = "none"
}

plugin "terraform" {
  enabled = true
  preset  = "recommended"
}
