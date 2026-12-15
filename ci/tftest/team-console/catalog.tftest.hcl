# The private team catalog shows only what the team added: IBM Cloud includes every public product in a new private
# catalog unless its filter leaves them out.

run "team_catalog_leaves_out_public_products" {
  command = plan

  providers = {
    ibm     = ibm
    random  = random
    restapi = restapi
    time    = time
    http    = http
  }

  variables {
    enable_watsonx_ai            = false
    existing_resource_group_name = "team-rg"
  }

  assert {
    condition     = module.team_console_core.team_catalog_includes_public_products == false
    error_message = "The team catalog must exclude IBM Cloud's public catalog products."
  }
}
