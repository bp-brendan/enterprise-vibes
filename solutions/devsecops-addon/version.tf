terraform {
  required_version = ">= 1.9.0"

  # No providers: this add-on creates nothing itself. The catalog dependency deploys IBM's DevSecOps Application
  # Lifecycle Management architecture (deploy-arch-ibm-devsecops-alm, flavor devsecopsce) with the inputs below,
  # and this configuration reports what it set up.
}
