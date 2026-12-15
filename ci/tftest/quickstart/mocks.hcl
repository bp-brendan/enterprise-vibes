# Mocked providers for plan-only `terraform test` runs of solutions/quickstart: no IBM Cloud credentials,
# nothing created. ci/tftest/flavor_tests.py adds one run per catalog flavor (see docs/ci.md).

mock_provider "ibm" {
  mock_data "ibm_iam_auth_token" {
    defaults = {
      # Unsigned test JWT: email owner@example.com, account 0123456789abcdef0123456789abcdef.
      iam_access_token = "Bearer eyJhbGciOiJub25lIn0.eyJlbWFpbCI6ICJvd25lckBleGFtcGxlLmNvbSIsICJhY2NvdW50IjogeyJic3MiOiAiMDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWYifSwgImlhbV9pZCI6ICJJQk1pZC0wMDAwMDBURVNUIn0.c2ln" # pragma: allowlist secret
    }
  }
  # Resource group IDs are validated as 32 characters.
  mock_resource "ibm_resource_group" {
    defaults = { id = "0123456789abcdef0123456789abcdef" } # pragma: allowlist secret
  }
  mock_data "ibm_resource_group" {
    defaults = { id = "0123456789abcdef0123456789abcdef" } # pragma: allowlist secret
  }
}
mock_provider "random" {}
mock_provider "restapi" {}
mock_provider "time" {}
mock_provider "http" {
  mock_data "http" {
    defaults = {
      status_code   = 200
      response_body = "{\"resources\":[]}"
    }
  }
}

# Vibes Data reads the new Cloudant instance's CRN and endpoint, which a mock leaves unknown or random at plan time.
override_resource {
  target          = ibm_cloudant.data
  override_during = plan
  values = {
    crn        = "crn:v1:bluemix:public:cloudantnosqldb:us-south:a/0123456789abcdef0123456789abcdef:00000000-0000-0000-0000-000000000000::"
    extensions = { "endpoints.public" = "mock.cloudantnosqldb.appdomain.cloud" }
  }
}
