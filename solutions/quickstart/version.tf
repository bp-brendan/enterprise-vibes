terraform {
  required_version = ">= 1.9.0"

  # Providers are pinned to exact versions so every deploy (local, Schematics, IBM Cloud Projects)
  # resolves the same plugins. Commit the generated .terraform.lock.hcl (CI uploads one as an artifact).
  required_providers {
    ibm = {
      source  = "IBM-Cloud/ibm"
      version = "2.11.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "3.9.1"
    }
    # When the one-time launch link was issued (time_static), so the studio can expire it.
    time = {
      source  = "hashicorp/time"
      version = "0.14.2"
    }
    # Plan-time lookup of existing Lite instances (auto_reuse_lite_instances).
    http = {
      source  = "hashicorp/http"
      version = "3.6.3"
    }
    # Used implicitly by the terraform-ibm-modules/watsonx-ai configure_project submodule (restapi_object),
    # which requires restapi < 3.0.0. 2.0.1 is the latest 2.x release.
    restapi = {
      source  = "Mastercard/restapi"
      version = "2.0.1"
    }
  }
}
