# tflint configuration for the Company SSO (SAML) deployable architecture (run by CI).
config {
  call_module_type = "none"
}

plugin "terraform" {
  enabled = true
  preset  = "recommended"
}
