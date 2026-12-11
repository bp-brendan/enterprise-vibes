# tflint configuration for the shared saml-sso module (run by CI).
config {
  call_module_type = "none"
}

plugin "terraform" {
  enabled = true
  preset  = "recommended"
}
