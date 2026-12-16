// Ready-to-paste CI templates for "Deploy from a repo". The studio fills in its own URL; the copy in
// examples/github-actions/deploy-to-clubhouse.yml is this template rendered with EXAMPLE_STUDIO_URL
// (a test keeps the two identical).
import { ALLOWED_EXTENSIONS } from './zip.js';

export const EXAMPLE_STUDIO_URL = 'https://studio.example.appdomain.cloud';

// Same pins as this repo's own CI (full commit SHA, tag noted alongside).
const CHECKOUT_ACTION = 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1';
const SETUP_NODE_ACTION = 'actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0';

function zipIncludeArgs() {
  return Array.from(ALLOWED_EXTENSIONS).map((ext) => `'*${ext}'`).join(' ');
}

function cleanStudioUrl(studioUrl) {
  const raw = String(studioUrl || '').trim().replace(/\/+$/, '');
  return /^https?:\/\/[A-Za-z0-9.\-:[\]]+$/.test(raw) ? raw : EXAMPLE_STUDIO_URL;
}

export function buildWorkflowYaml(studioUrl) {
  const url = cleanStudioUrl(studioUrl);
  return `# Deploy this repo to Enterprise Vibes Clubhouse on every push to main.
#
# Setup (once):
#   1. Studio > More menu > Upload > Connect a repo > Create deploy key. Copy the ev_deploy_... key (it's shown once).
#   2. GitHub: Settings > Secrets and variables > Actions > New repository secret
#      Name: CLUBHOUSE_DEPLOY_KEY   Secret: the ev_deploy_... key
#   3. Commit this file as .github/workflows/deploy-to-clubhouse.yml
#
# Each deploy replaces the whole site (index.html required; at most 100 files and 15 MB unpacked) and saves
# a snapshot labelled "Deployed from <repo>@<sha> (<branch>)". Limits: 1 deploy a minute per key, 30 a day.
name: Deploy to Clubhouse

on:
  push:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: read

concurrency:
  group: deploy-to-clubhouse
  cancel-in-progress: false

env:
  CLUBHOUSE_URL: ${url}
  # Folder to publish, relative to the repo root. It must contain index.html. Use dist or build after a build step.
  OUTPUT_DIR: .

jobs:
  deploy:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: ${CHECKOUT_ACTION}
        with:
          persist-credentials: false

      # Optional build step: uncomment these lines and set OUTPUT_DIR above (for example dist).
      # - uses: ${SETUP_NODE_ACTION}
      #   with:
      #     node-version: '22'
      # - run: npm ci && npm run build

      - name: Zip the site
        run: |
          cd "$OUTPUT_DIR"
          # Web files only; never .git, .github, node_modules or other dotfiles.
          zip -r -q "$RUNNER_TEMP/site.zip" . \\
            -i ${zipIncludeArgs()} \\
            -x '.*' '*/.*' '.git/*' '.github/*' 'node_modules/*' '*/node_modules/*'
          unzip -Z1 "$RUNNER_TEMP/site.zip" | grep -qx 'index.html' || { echo "::error::$OUTPUT_DIR has no index.html"; exit 1; }
          echo "Zipped $(unzip -Z1 "$RUNNER_TEMP/site.zip" | grep -vc '/$') files ($(stat -c %s "$RUNNER_TEMP/site.zip") bytes)"

      - name: Build the request body
        run: |
          # The base64 payload goes through files, never the command line (it can be several MB).
          base64 -w0 "$RUNNER_TEMP/site.zip" > "$RUNNER_TEMP/site.b64"
          jq -n --rawfile data "$RUNNER_TEMP/site.b64" \\
            --arg commit "$GITHUB_SHA" --arg ref "$GITHUB_REF_NAME" --arg repo "$GITHUB_REPOSITORY" \\
            '{fileName: "site.zip", dataBase64: $data, commit: $commit, ref: $ref, repo: $repo}' > "$RUNNER_TEMP/body.json"

      - name: Deploy
        env:
          CLUBHOUSE_DEPLOY_KEY: \${{ secrets.CLUBHOUSE_DEPLOY_KEY }}
        run: |
          if [ -z "$CLUBHOUSE_DEPLOY_KEY" ]; then
            echo "::error::Add the CLUBHOUSE_DEPLOY_KEY secret (Settings > Secrets and variables > Actions)."
            exit 1
          fi
          set +e
          code=$(curl -sS --fail-with-body -X POST "$CLUBHOUSE_URL/api/site/upload" \\
            -H "Authorization: Bearer $CLUBHOUSE_DEPLOY_KEY" \\
            -H "Content-Type: application/json" \\
            --data-binary "@$RUNNER_TEMP/body.json" \\
            -D "$RUNNER_TEMP/headers.txt" -o "$RUNNER_TEMP/response.json" -w '%{http_code}')
          rc=$?
          set -e
          if [ "$rc" -eq 0 ]; then
            jq -r '"Deployed: \\(.summary) (\\(.files) files, snapshot \\(.versionId))"' "$RUNNER_TEMP/response.json" | tee -a "$GITHUB_STEP_SUMMARY"
            exit 0
          fi
          echo "Deploy failed (HTTP $code)."
          if [ "$code" = "422" ]; then
            echo "Carbon design check failed. Nothing was published. Fix these and push again:"
            jq -r '.errors[] | "::error file=\\(.path // "index.html"),line=\\(.line // 1)::\\(.rule // "carbon"): \\(.message)"' "$RUNNER_TEMP/response.json" || true
            jq '{error, errors}' "$RUNNER_TEMP/response.json" || cat "$RUNNER_TEMP/response.json"
          elif [ "$code" = "429" ]; then
            echo "::error::Rate limited. Retry after $(grep -i '^retry-after:' "$RUNNER_TEMP/headers.txt" | tr -dc '0-9') seconds."
          else
            jq -r '"::error::\\(.error // "Deploy failed")"' "$RUNNER_TEMP/response.json" 2>/dev/null || cat "$RUNNER_TEMP/response.json"
          fi
          exit 1
`;
}

/** Generic snippet for GitLab CI, Bitbucket Pipelines or any shell with zip, base64 and curl. */
export function buildCurlSnippet(studioUrl) {
  const url = cleanStudioUrl(studioUrl);
  return `# Any CI (GitLab, Bitbucket, Jenkins...): store the deploy key as a masked/secured variable CLUBHOUSE_DEPLOY_KEY.
# Run from the folder you publish (it must contain index.html). Needs zip, base64 and curl.
CLUBHOUSE_URL="${url}"
zip -r -q /tmp/site.zip . -i ${zipIncludeArgs()} -x '.*' '*/.*' 'node_modules/*' '*/node_modules/*'
# GitLab: COMMIT="$CI_COMMIT_SHA" REF="$CI_COMMIT_REF_NAME" REPO="$CI_PROJECT_PATH"
# Bitbucket: COMMIT="$BITBUCKET_COMMIT" REF="$BITBUCKET_BRANCH" REPO="$BITBUCKET_REPO_FULL_NAME"
{
  printf '{"fileName":"site.zip","commit":"%s","ref":"%s","repo":"%s","dataBase64":"' "$COMMIT" "$REF" "$REPO"
  base64 < /tmp/site.zip | tr -d '\\n'
  printf '"}'
} > /tmp/body.json
curl -sS --fail-with-body -X POST "$CLUBHOUSE_URL/api/site/upload" \\
  -H "Authorization: Bearer $CLUBHOUSE_DEPLOY_KEY" \\
  -H "Content-Type: application/json" \\
  --data-binary @/tmp/body.json
# On HTTP 422 the JSON body lists Carbon errors in "errors" (path, line, rule, message, fix).
`;
}
