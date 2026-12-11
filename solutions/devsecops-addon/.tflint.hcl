# tflint configuration for the DevSecOps pipelines add-on (run by CI and pre-commit).
config {
  call_module_type = "none"
}

plugin "terraform" {
  enabled = true
  preset  = "recommended"
}
