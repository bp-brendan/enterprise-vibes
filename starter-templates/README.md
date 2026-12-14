# Teamspace starter templates

Thin, commented reference architectures a team can deploy from its Team Catalog in one click and copy as the start of its own. Each folder is a complete Terraform module with its own `ibm_catalog.json`, so IBM Cloud Catalog Management can import it as a private offering.

| Template | What you get | Cost |
| --- | --- | --- |
| [`serverless-ai-starter`](serverless-ai-starter/) | A scale-to-zero Code Engine app, its own Object Storage bucket and watsonx.ai Runtime Lite, reached through a trusted profile scoped to just those two | $0 on free plans |
| [`regulated-microservice`](regulated-microservice/) | A private-endpoint Code Engine service, a bucket guarded by a context-based restriction, a least-privilege trusted profile, and `teamspace:layer:*`, `squad:` and `data:` tags | $0 on free plans |

Both:

- deploy with no inputs (every input has a default), so Teamspace tags them **One click deploy**;
- carry the `teamspace:ephemeral_ready` tag, so an Admin's self-destruct timer can apply to them;
- reuse the account's Lite Object Storage (and watsonx.ai) instance when there is one, and add a random suffix to every name, so they deploy more than once in a used account;
- set `force_delete = true` on their bucket, so undeploy and the self-destruct timer always finish;
- deploy into the resource group named by `resource_group_name`, or the account's default group. The project itself lands in the team's resource group; to keep the template's resources there too, set `resource_group_name` under **Edit settings** to the team's group (a dedicated one is named `<prefix>-teamspace-<id>`).

## Add them to a Team Catalog

Each `starter-vX.Y.Z` tag of this repository publishes `<template>.tar.gz` (the folder, with `ibm_catalog.json` at its root) on a GitHub release. Pick one way:

1. **Demo variation:** the `demo` flavor of Teamspace adds both for you (its `team_catalog` preset).
2. **`team_catalog` input or the team repo's `catalog.json`:** add offerings like these, then redeploy or push:

   ```json
   {
     "offerings": [
       {
         "name": "serverless-ai-starter",
         "label": "$0 Serverless AI starter",
         "source": "https://github.com/bp-brendan/enterprise-vibes/releases/download/starter-v1.0.0/serverless-ai-starter.tar.gz",
         "version": "1.0.0",
         "flavors": ["quickstart"],
         "ephemeral": true
       },
       {
         "name": "regulated-microservice",
         "label": "Regulated squad microservice",
         "source": "https://github.com/bp-brendan/enterprise-vibes/releases/download/starter-v1.0.0/regulated-microservice.tar.gz",
         "version": "1.0.0",
         "flavors": ["quickstart"],
         "ephemeral": true
       }
     ]
   }
   ```

   `"ephemeral": true` allows the self-destruct timer, the same as the tag. Catalog changes are governed: with a team repo in pull-request mode they open a pull request.
3. **IBM Cloud console:** Catalog management → your Team Catalog → **Add product** → Deployable architecture → *Public repository*, and paste the tarball URL. Teamspace picks it up on its next catalog read.

To use your own copy, fork the folder into your repo, change it, and point `source` at your release tarball (GitHub release or archive downloads, `codeload.github.com`, or Object Storage).

## Change a template

Keep `ibm_catalog.json` inputs and outputs in step with `variables.tf` and `outputs.tf`: `python3 ci/validate_catalog.py` checks them, and CI runs `terraform fmt`, `validate` and `tflint` on both folders. Bump the version in the offering entries when you tag a new `starter-vX.Y.Z`.
