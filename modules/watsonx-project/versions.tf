terraform {
  required_version = ">= 1.9.0"

  required_providers {
    http = {
      source  = "hashicorp/http"
      version = ">= 3.4.0"
    }
    restapi = {
      source  = "Mastercard/restapi"
      version = ">= 2.0.1, < 3.0.0"
    }
  }
}
