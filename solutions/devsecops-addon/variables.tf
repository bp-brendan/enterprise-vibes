# Inputs of the DevSecOps pipelines add-on. In IBM Cloud Projects the catalog dependency passes most of them to
# IBM's DevSecOps Application Lifecycle Management architecture (see the input_mapping in ibm_catalog.json), and
# fills the *_toolchain_url inputs from its outputs after it deploys.

variable "prefix" {
  type        = string
  description = "Prefix for the toolchains and Code Engine projects. Filled in from your Clubhouse deployment's prefix when you add this from the Clubhouse."
  default     = "evibes"

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{0,14}[a-z0-9]$", var.prefix)) && !can(regex("--", var.prefix))
    error_message = "prefix must begin with a lowercase letter, contain only lowercase letters, digits, or single hyphens '-', and be 2-16 characters long."
  }
}

variable "region" {
  type        = string
  description = "Region for the toolchains, the Code Engine projects and the image registry. Filled in from your Clubhouse deployment's region."
  default     = "us-south"

  validation {
    condition     = contains(["us-south", "eu-de", "eu-gb", "jp-tok", "au-syd"], var.region)
    error_message = "region must be one of: us-south, eu-de, eu-gb, jp-tok, au-syd."
  }
}

variable "toolchain_name" {
  type        = string
  description = "Root name of the three toolchains (CI, CD and CC are appended)."
  default     = "vibes-devsecops"
  nullable    = false
}

variable "app_repo_url" {
  type        = string
  description = "HTTPS URL of the Git repository to build and deploy: your Vibes site or app (it needs a Dockerfile at its root). For example https://github.com/you/my-vibes-site."

  validation {
    condition     = can(regex("^https://[^\\s/]+/[^\\s]+$", var.app_repo_url))
    error_message = "app_repo_url must be an https:// Git repository URL."
  }
}

variable "app_repo_branch" {
  type        = string
  description = "Branch of app_repo_url that the pipelines build and deploy."
  default     = "main"
  nullable    = false
}

variable "app_repo_git_provider" {
  type        = string
  description = "Where app_repo_url is hosted: githubconsolidated (GitHub), gitlab, or hostedgit (IBM-hosted Git Repos and Issue Tracking)."
  default     = "githubconsolidated"

  validation {
    condition     = contains(["githubconsolidated", "gitlab", "hostedgit"], var.app_repo_git_provider)
    error_message = "app_repo_git_provider must be githubconsolidated, gitlab or hostedgit."
  }
}

variable "registry_namespace" {
  type        = string
  description = "Container Registry namespace for the built images: 4 to 30 lowercase letters, digits, '-' or '_', unique in the region across IBM Cloud."

  validation {
    condition     = can(regex("^[a-z0-9][a-z0-9_-]{2,28}[a-z0-9]$", var.registry_namespace))
    error_message = "registry_namespace must be 4-30 characters: lowercase letters, digits, '-' or '_', starting and ending with a letter or digit."
  }
}

variable "ci_code_engine_project" {
  type        = string
  description = "Code Engine project the CI pipeline deploys test builds to (created if missing; the prefix is added). Counts toward your account's Code Engine project quota."
  default     = "vibes-ci"
  nullable    = false
}

variable "cd_code_engine_project" {
  type        = string
  description = "Code Engine project the CD pipeline promotes releases to (created if missing; the prefix is added). Counts toward your account's Code Engine project quota."
  default     = "vibes-cd"
  nullable    = false
}

variable "cd_service_plan" {
  type        = string
  description = "Continuous Delivery service plan. professional (paid, IBM's default for DevSecOps) or lite (free, with lower limits)."
  default     = "professional"

  validation {
    condition     = contains(["professional", "lite"], var.cd_service_plan)
    error_message = "cd_service_plan must be professional or lite."
  }
}

variable "ci_toolchain_url" {
  type        = string
  description = "Filled in from IBM's DevSecOps architecture: the CI toolchain URL."
  default     = ""
  nullable    = false
}

variable "cd_toolchain_url" {
  type        = string
  description = "Filled in from IBM's DevSecOps architecture: the CD toolchain URL."
  default     = ""
  nullable    = false
}

variable "cc_toolchain_url" {
  type        = string
  description = "Filled in from IBM's DevSecOps architecture: the CC (continuous compliance) toolchain URL."
  default     = ""
  nullable    = false
}
