# tflint configuration for the quickstart deployable architecture (run by CI).
config {
  call_module_type = "none"
}

plugin "terraform" {
  enabled = true
  preset  = "recommended"
}
