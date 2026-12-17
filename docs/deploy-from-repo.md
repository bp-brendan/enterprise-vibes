# Deploy from a repo

Push to your repo and your site updates. Each deploy is saved as a snapshot named after the commit, such as *Deployed from my-org/my-site@1a2b3c4 (main)*, so you can see what's live and roll back from **⋮ → History**.

There are two ways to connect:

| | GitHub Actions (or any CI) with a deploy key | Watch a public GitHub repo |
| --- | --- | --- |
| Private repos | Yes | No |
| Build step (`npm run build`, etc.) | Yes | No: the files in the repo are published as they are |
| What you add to GitHub | A secret and a workflow file | A webhook |
| What the studio stores | A hash of the deploy key | The repo name, branch, folder and the webhook secret, encrypted |

---

## Option 1: GitHub Actions with a deploy key (private or public repos)

1. In the studio, open **⋮ → Upload → Connect a repo**.
2. Under **Deploy keys**, enter the repo name (for example `my-org/my-site`), pick an expiry (30, 90, 180 or 365 days) and click **Create deploy key**. Copy the key (`ev_deploy_…`): it's shown once.
3. In GitHub, open the repo's **Settings → Secrets and variables → Actions → New repository secret**. Name it `CLUBHOUSE_DEPLOY_KEY` and paste the key.
4. Back in the studio, click **Copy workflow** (or **Download workflow**) and commit it as `.github/workflows/deploy-to-clubhouse.yml`. Your studio's address is already filled in. The same file, with a placeholder address, is in [`examples/github-actions/deploy-to-clubhouse.yml`](../examples/github-actions/deploy-to-clubhouse.yml).
5. Push to `main`, or run the workflow by hand (**Actions → Deploy to Clubhouse → Run workflow**).

The workflow:

- runs on every push to `main` and on demand;
- publishes the folder in `OUTPUT_DIR` (default `.`, the repo root). If your site needs a build, uncomment the `npm ci && npm run build` step and set `OUTPUT_DIR` to `dist`, `build` or wherever the output goes;
- zips only web files (the allowed extensions below), leaving out `.git`, `.github`, `node_modules` and every dotfile;
- sends the zip with the commit, branch and repo name, so the snapshot is labelled;
- fails the job with the reason when a deploy is refused. In Carbon `enforce` mode, each Carbon error shows up as an annotation on the file and line.

Actions in the workflow are pinned to full commit SHAs, and the key reaches `curl` through an environment variable, never the script text.

### GitLab, Bitbucket and other CI

**Connect a repo** also shows a short shell snippet. Store the key as a masked (secured) variable named `CLUBHOUSE_DEPLOY_KEY` and run the snippet from the folder you publish. It needs `zip`, `base64` and `curl`, and it reads the commit and branch from your CI's variables (GitLab and Bitbucket examples are in the comments).

### The upload API

`POST <studio>/api/site/upload` with `Authorization: Bearer ev_deploy_…` and `Content-Type: application/json`:

```json
{
  "fileName": "site.zip",
  "dataBase64": "<base64 of a .zip, or of a single .html page>",
  "commit": "1a2b3c4d…",
  "ref": "main",
  "repo": "my-org/my-site"
}
```

`commit` (7 to 40 hex characters), `ref` (a branch or tag; `refs/heads/` is dropped) and `repo` (`owner/name`) are optional. Without `repo`, the deploy key's name is used. A success returns `200` with `{ "ok": true, "versionId", "summary", "files", "deploy", "manifest" }`.

Every failure is JSON with the same shape, so CI can parse it:

```json
{ "ok": false, "code": "invalid_bundle", "error": "…", "errors": [{ "message": "…" }] }
```

| Status | `code` | When |
| --- | --- | --- |
| 400 | `invalid_bundle` | Bad `commit`/`ref`/`repo`, not a `.zip` or `.html`, or the ZIP breaks the rules below |
| 401 | `unauthorized` | Unknown, expired or revoked key |
| 403 | `forbidden` | Any route other than the two a deploy key may use |
| 409 | `conflict` | Someone saved the site at the same moment; run the deploy again |
| 413 | `too_large` | The request is over 20 MB |
| 422 | `carbon_check_failed` | Carbon `enforce` mode found errors. Nothing was published. `errors[]` holds `{ path, line, rule, message, fix }` for each one; `warnings[]` and the full `designReport` are included too |
| 429 | `rate_limited` | Too many deploys; the `Retry-After` header (and `retryAfterSec`) say when to try again |

`GET <studio>/api/site/versions` with the same key lists the snapshots, which is handy for checking a deploy from CI.

---

## Option 2: Watch a public GitHub repo (no CI)

Use this for a public repo whose files are the site as they are: plain HTML, CSS and JavaScript, no build step.

1. In **Connect a repo → Watch a public GitHub repo**, enter the repo (`owner/name`), the branch (default `main`), an optional subfolder (for example `site` or `docs/public`) and an optional note. Click **Watch repo**. The studio checks with GitHub that the repo is public and the branch exists.
2. The studio shows a **Payload URL** and a **secret**. The secret is shown once; **Regenerate secret** makes a new one (and the old one stops working at once).
3. In GitHub, open the repo's **Settings → Webhooks → Add webhook**. Paste the payload URL and the secret, choose **Content type: application/json** and **Just the push event**, and save.
4. GitHub sends a *ping* first, and the studio answers it. From then on, each push to the branch is published.

What happens on a push:

- The studio checks the `X-Hub-Signature-256` signature (HMAC-SHA256 with your secret, timing-safe). A missing or wrong signature gets `401`.
- `ping` gets `200`. Other events, pushes to other branches or repos, and branch deletions get `202` and are ignored.
- The studio downloads **exactly the pushed commit** from `https://codeload.github.com/<owner>/<repo>/tar.gz/<sha>` (never the branch name, which could move), with timeouts and a 15 MB cap on the download.
- It unpacks the archive with a small built-in reader: at most 15 MB unpacked and 100 published files. It drops the `<repo>-<sha>/` folder GitHub adds, then keeps only your subfolder. Dotfiles (`.gitignore`, `.github/`, `.env`), files with other extensions (`LICENSE`, `.ts`) and other folders are skipped. Path traversal, absolute paths, and links in the published folder stop the deploy.
- A push to the watched branch is answered `202` ("accepted") as soon as the signature and payload check out; the deploy then runs in the background, so GitHub never times out (it waits 10 seconds).
- **Duplicates are skipped:** a redelivery with an `X-GitHub-Delivery` id the studio has already seen (the last 50 are kept in the bucket), or a push of the commit that is already live or deploying, gets `200` with `"duplicate": true` and uses no download or deploy quota.
- Then it deploys like an upload: same snapshot label, same rate limit (counted as its own key), same Carbon check.

The panel shows the last push and its outcome: *deploying* (accepted), *deployed* (commit and file count) or *failed* (with the reason, for example a rate limit, a Carbon error or a bad archive). The outcome is stored in the bucket, so it survives restarts and scale to zero. GitHub's **Recent Deliveries** list shows only that the push was accepted; check the panel for the result.

**"The studio can't read this webhook's secret any more"?** The deployment's `SESSION_SECRET` changed, and the stored secret can't be decrypted without the old one. Pushes don't deploy until you connect the repo again: click **Regenerate secret** and paste the new secret into the webhook in GitHub.

**Stop watching** turns the webhook off in the studio; remove it in GitHub too.

---

## Limits

- **Each deploy replaces the whole site.** Files that aren't in the upload are removed from the live site. `index.html` is required (if there isn't one, the first `.html` file becomes it).
- **Size:** at most 100 files and 15 MB unpacked; the upload request is at most 20 MB, which leaves room for a zip of about 14.5 MB once base64-encoded, and has 100 seconds to arrive. A watched repo's download is capped at 15 MB compressed and 15 MB unpacked (the whole archive, not just your subfolder).
- **Allowed files:** `.html .htm .css .js .mjs .json .svg .png .jpg .jpeg .gif .webp .ico .txt .md .woff .woff2 .xml`.
- **Snapshots:** the last 15 are kept, deploys included. A busy repo can push older edits out of the history, so **Export ZIP** before big changes.
- **Rate limits:** one deploy a minute for each deploy key (and one a minute for the webhook), and 30 a day for the whole studio (a rolling 24 hours). An attempt counts once its fields check out, even if the ZIP or the Carbon check then refuses it; a request with a bad `commit`, `ref` or file type doesn't count. Limits are stored in the bucket, so restarts don't reset them.
- **Deploy keys:** at most 5 active; expiry 30, 90, 180 or 365 days; revoke any time.
- **One watched repo** per studio.

## Security notes

- **A deploy key can do two things only:** upload a whole site (`.zip` or `.html`) and list versions. Every other route, including MCP, file edits and deletes, restores, exports, sharing, People, Data, the AI assistant, posture and the agent guide, answers `403`. Only you, signed in to the studio, can create or revoke deploy keys; agent tokens and deploy keys can't.
- **Keys are stored as SHA-256 hashes** (`_meta/deploy-keys.json`), like agent tokens. A leaked key can replace your site until you revoke it; every deploy is a snapshot you can restore.
- **The webhook secret is stored encrypted** in `_meta/repo-watch.json` in your private bucket (AES-256-GCM). Checking GitHub's signature needs the secret itself, so a hash wouldn't do. The key comes from `SESSION_SECRET`, which only the studio has: the site app can read the bucket, but not this secret. An earlier version stored it unencrypted; the studio encrypts it at its next start. To be sure nobody kept a copy, click **Regenerate secret** once after that update. With the secret, someone could make the studio publish any commit GitHub serves for that repo, including one from a fork, but nothing else. If you think it has leaked, click **Regenerate secret**.
- **No GitHub token is stored or used.** The public-repo check uses GitHub's unauthenticated API, and the download uses the public `codeload.github.com` address.
- **Pinned commits:** the webhook deploys the commit named in the signed push, so a later push can't swap what gets published mid-deploy.
- In Carbon `enforce` mode, a failing deploy publishes nothing, like any other save.
- Never put a deploy key in a workflow file, a page or a commit: use your CI's secret store.
