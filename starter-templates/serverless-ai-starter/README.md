# $0 Serverless AI starter

A Code Engine app that scales to zero, its own Object Storage bucket and watsonx.ai Runtime Lite. The app runs as a trusted profile with Writer on that bucket and that watsonx.ai instance only: no API keys anywhere.

- **App:** `app_image` (IBM's public `icr.io/codeengine/helloworld` sample by default). It gets `TRUSTED_PROFILE_ID`, `COS_BUCKET`, `COS_ENDPOINT` and `WATSONX_URL`, and exchanges its Code Engine compute-resource token for an IAM token at runtime.
- **Lite reuse:** Object Storage Lite (one per account) and watsonx.ai Runtime Lite (one per region) are reused when the account has them; otherwise this template creates them. Set `existing_cos_instance_crn` or `existing_watsonx_ai_runtime_crn` to pick one.
- **Inference:** watsonx.ai calls need a project or deployment space. Use your team's (Teamspace makes one) or create one in watsonx.ai and pass its ID to your app.
- **Clean undeploy:** the bucket has `force_delete = true`.

Deploy it from a team catalog (see [../README.md](../README.md)) or locally with `terraform init && terraform apply`.
