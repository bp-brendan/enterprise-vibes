# enable_cbr (docs: solutions/quickstart/README.md): on by default, and off leaves out every account-level CBR resource.

run "cbr_on_by_default" {
  command = plan

  assert {
    condition     = length(ibm_cbr_zone.code_engine_and_admin) == 1 && length(ibm_cbr_rule.cos_guard) == 1
    error_message = "The default deployment must keep its CBR zone and rule."
  }
  assert {
    condition     = local.cbr_mode == "enabled" && local.cos_endpoint == local.cos_direct_endpoint
    error_message = "The default must enforce the network rule, with the apps on the direct endpoint."
  }
}

run "cbr_off" {
  command = plan

  variables {
    enable_cbr = false
  }

  assert {
    condition     = length(ibm_cbr_zone.code_engine_and_admin) == 0 && length(ibm_cbr_rule.cos_guard) == 0
    error_message = "enable_cbr = false must create no CBR zone or rule."
  }
  assert {
    condition     = output.cbr_rule_id == "" && local.cbr_mode == "off" && local.cos_endpoint == local.cos_public_endpoint
    error_message = "With CBR off the rule output is empty, the app is told \"off\" and it keeps the public endpoint."
  }
}

run "cbr_off_wins_over_enabled" {
  command = plan

  variables {
    enable_cbr           = false
    cbr_enforcement_mode = "enabled"
  }

  assert {
    condition     = length(ibm_cbr_rule.cos_guard) == 0 && local.cbr_mode == "off"
    error_message = "enable_cbr = false wins over the enforced default, without a warning."
  }
}
