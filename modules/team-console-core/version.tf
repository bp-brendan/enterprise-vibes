terraform {
  required_version = ">= 1.9.0"

  required_providers {
    ibm = {
      source  = "IBM-Cloud/ibm"
      version = "2.11.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "3.9.1"
    }
    http = {
      source  = "hashicorp/http"
      version = "3.6.3"
    }
    restapi = {
      source  = "Mastercard/restapi"
      version = "2.0.1"
    }
  }
}
