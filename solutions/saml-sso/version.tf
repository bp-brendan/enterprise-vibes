terraform {
  required_version = ">= 1.9.0"

  # Same exact pin as solutions/quickstart, so both configurations in a project resolve the same plugin.
  # Commit the generated .terraform.lock.hcl (CI uploads one as an artifact).
  required_providers {
    ibm = {
      source  = "IBM-Cloud/ibm"
      version = "2.11.0"
    }
  }
}
