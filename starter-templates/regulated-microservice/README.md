# Regulated squad microservice

The pattern a squad copies for a service that handles internal or regulated data, split into three layers, each tagged so audits, IBM Cloud Projects and Teamspace can group what a squad runs:

| Layer | Tag | Resources |
| --- | --- | --- |
| App | `teamspace:layer:app` | Code Engine project and app on a private endpoint only (`managed_domain_mappings = "local_private"`), scale to zero |
| Data | `teamspace:layer:data` | The service's own Object Storage bucket (encrypted at rest by default, `force_delete = true`) |
| Security | `teamspace:layer:security` | A trusted profile with Writer on that bucket only, and a context-based restriction so only the Code Engine project (and Schematics, for deploys) reaches the bucket |

Every tagged resource also gets `squad:<squad>` and `data:<data_classification>`. The CBR rule starts in `report` mode (logs only); set `cbr_enforcement_mode = "enabled"` once the logs look right. Everything is on $0 plans; Object Storage Lite is reused when the account has one.

Deploy it from a team catalog (see [../README.md](../README.md)) or locally with `terraform init && terraform apply`.
