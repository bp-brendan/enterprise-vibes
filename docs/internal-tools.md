# Internal tools for your team

Build the small tools your team keeps asking for (a request form, a tracker, a sign-up sheet, a status board) and let colleagues use them by signing in. You build in the studio; they only ever see the finished tool. Tools can save data, and you decide per list who can read and write it.

This guide is for the owner. It covers the **Internal Tools Studio** flavor, and the same features turned on in any flavor.

---

## What you get

- **Colleagues sign in to your tools, never your studio.** Invite people by email in the studio's **⋮ → People** panel. App ID emails each one a link to set a password. They open your tools address, sign in, and use the tools. The studio, its APIs, agent tokens and the AI assistant stay yours alone.
- **Saved data with simple rules.** Pages save JSON items into **collections** through a small API on the site (`_data/<collection>`). Each collection has one rule that decides who reads and who writes.
- **Two starting tools.** A request form with an owner review table, and a team tracker with an inline status per item. Both are Carbon pages already wired to saved data.
- **Consistent, phone-friendly pages.** The Internal Tools flavor uses Carbon in `enforce` mode: a page that breaks Carbon or responsive-layout rules is refused at save, so nobody sees a half-broken tool.
- **Backups that include the data.** **Export ZIP** contains the site and `_vibes/data.json`.
- **$0 on free plans.** Cloudant Lite (1 GB) holds the data; App ID's first 1,000 sign-in events and 1,000 users a month are free. See [pricing](catalog-listing/pricing-and-free-tier.md).

| Setting (hidden input) | Internal Tools flavor | Other flavors |
| --- | --- | --- |
| `share_mode` | `users` (team sign-in) | empty (`link`) |
| `colleague_access` | `invite` | `none` |
| `enable_vibes_data` | `true` | `false` |
| `design_system` / `design_enforcement` | `carbon` / `enforce` | `none` or `carbon` / `report` |
| `cloudant_plan` | `lite` | `lite` |

Change any of them in IBM Cloud Projects (the configuration's hidden inputs, then **Validate** and **Deploy**).

---

## First 10 minutes

1. **Deploy** the Internal Tools flavor and open the studio with `studio_launch_url` (as for any flavor; it works once, within 7 days).
2. **Start a tool.** **⋮ → Upload → New page from Carbon template** → *Request form (Vibes Data)* or *Team tracker (Vibes Data)*. The studio creates the page and its collection (`requests`, submit-only, or `tasks`, colleagues write).
3. **Check it.** The preview acts as you (the owner), so you can add test items. Saved items are real: delete them in **Data** afterwards. Use the preview's phone and tablet widths to check the layout.
4. **Invite people.** **⋮ → People** → enter an email → **Invite**. App ID sends the "reset your password" email from IBM's sender; ask colleagues to check spam. Then send them the **Team address** shown in **People** (or **⋮ → Share**).
5. **They set a password** from the email, which then offers **Open your tools**, and **sign in** on the team address with their email and new password (or with Google, when `owner_signin` allows it and their Google email is the invited one), and land on the tool.

---

## People

- **Invite:** creates the colleague's App ID account (with a random password nobody sees) and asks App ID to email a set-password link. If the colleague already has an account in your App ID instance, it is reused, they get a password-reset email instead, and their email must be verified in App ID before they can sign in.
- **Resend invite:** sends the set-password email again (at most once a minute).
- **Remove:** takes them off the list first, so their access ends **within 30 seconds** everywhere, even mid-session. The App ID account is deleted too if the studio created it.
- **Status:** *Invited* until their first sign-in, then *Active* with the last sign-in time.
- Up to 200 people. You (the owner) are always allowed and can't be invited.

Sign-in to the tools is fail-closed: if the invite list can't be read, nobody but you gets in.

## Data

Hosted pages save items into **collections**. A collection exists only once you give it a rule in **Data** (or an agent does, over MCP). That way a typo in a page can never create a new, unprotected list.

| Rule | You | Signed-in colleagues | Anyone else who can open the page (share link, public site) |
| --- | --- | --- | --- |
| `private` | Everything | Nothing | Nothing |
| `users-read` | Everything | Read all | Nothing |
| `users-write` | Everything | Read all, add, edit and delete **their own** (tick *colleagues can edit each other's items* to allow any) | Nothing |
| `submit-only` | Everything | Add, and see, edit and delete **only their own** | Add only |
| `public-read` | Everything | Read all | Read all |

What the server always does, whatever the page sends:

- Sets `_id`, `_owner` (the signed-in email, or `anonymous`), `_created` and `_updated`. A page can't fake them. Anonymous visitors never see `_owner`.
- Limits: 64 KB and 100 fields per item, field names start with a letter, 50 collections, about 30 writes and 120 reads a minute per person (more for you), 100 items per page of results.
- Accepts only same-site JSON requests, so other websites can't read or write your data through a visitor's browser.
- Answers "not found" for items a person isn't allowed to see, so ids reveal nothing.

In **Data** you can change rules, browse items read-only, delete single items or a whole collection (with all its items), **Export data** (`data.json`) and **Restore** from a `data.json` or an Export ZIP. Restoring adds back or overwrites items by id and keeps items created since the backup.

A rule change reaches the tools within 5 seconds.

**Note on the request form:** `submit-only` lets a colleague edit their own request, including its `status` field. That's fine for a simple queue. If approvals must be tamper-proof, keep decisions in a separate `private` collection that only you write.

---

## Build a tool with IBM Bob, Claude Code or another agent

1. **Connect the agent:** studio → **Work with AI** → **Agent Connect** → **Generate prompt** → paste the prompt into your agent (see [AGENTS.md](../AGENTS.md)). With Vibes Data on, the agent gets three more tools: `data_list_collections`, `data_query` and `data_put_rules`.
2. **Ask for the tool,** for example: *"Build an equipment-loan tracker as `loans.html`: a Carbon form (item, borrower, due date) and a table of open loans with a Returned button. Store loans in a `loans` collection with the users-write rule."*
3. The agent should:
   - call `data_put_rules` with `{ "collection": "loans", "access": "users-write" }` (agent tokens can set every rule except `public-read`, which stays your decision in the studio);
   - load the client with a **relative** path, `<script src="_data/client.js"></script>`, so the page works on the team address and under share links;
   - use `vibesData.list / get / create / update / remove` and render items with `textContent` (never `innerHTML`: other people wrote that data);
   - validate the page with `validate_carbon` before `write_file` (enforce mode refuses pages with errors).

The browser client in one screen:

```html
<script src="_data/client.js"></script>
<script type="module">
  const me = await vibesData.me();                 // { signedIn, email, role: 'owner'|'user'|'anon'|null }
  if (!me.signedIn) vibesData.signIn();            // full-page sign-in, comes back here
  const page = await vibesData.list('loans', { where: { returned: false }, sort: '_updated', order: 'desc', limit: 20 });
  const loan = await vibesData.create('loans', { item: 'Projector', borrower: 'Sam', returned: false });
  await vibesData.update('loans', loan._id, { returned: true });   // merge; null removes a field
  // Errors have .status: 401 sign in, 403 not allowed, 404 unknown, 409 changed by someone else, 413 too big, 429 slow down
</script>
```

Queries are deliberately simple: equality on top-level fields (`where: { status: "open" }`), sort by `_created` or `_updated`, and a `bookmark` for the next page. Anything else (operators like `$gt`, nested fields) is refused.

Raw HTTP, if you prefer: `GET _data/<c>`, `POST _data/<c>`, `POST _data/<c>/_query`, `GET|PATCH|DELETE _data/<c>/<id>`, `GET _data/me`. Same site only, `Content-Type: application/json`.

---

## How sign-in to the tools works

The site app (your tools address) never holds the studio's sign-in key, so it can't create studio sessions. Instead:

1. The tools address sends the browser (a full page, never a frame) to the studio's App ID sign-in.
2. After sign-in the studio checks the email against you and your invite list, then sends the browser back with a **ticket**: signed with the share key the site holds, naming the person, valid for 60 seconds, usable once, and bound to the browser that started the sign-in.
3. The site turns the ticket into its own sign-in cookie (8 hours, only for the tools address) and re-checks the invite list on every request.

Details and the frame limitation: [sharing.md](sharing.md#team-sign-in-share_mode--users).

## Previewing and frames

- The studio preview shows your tools as **you** (owner), through your private preview link. A connected agent's preview link is different: it shows the tools and reads saved data, but can't add, change or delete items. An agent can still publish page JavaScript, which runs with your (the owner's) data rights when you open the page, so review an agent's pages before you open them. With Vibes Data on, the preview frame is allowed to talk to the site address so saving works there; it still can't touch the studio.
- A tool embedded in some other page's frame can't sign anyone in; it shows **Open in a new tab**.
- Data written from the preview is real data.

## Backups and the 30-day rule

IBM may delete Lite instances (Cloudant and Object Storage) after 30 days without development activity. **Export ZIP** regularly: it holds the site and `_vibes/data.json`. Uploading that ZIP restores the site (the data backup inside is never published as a page); **Data → Restore** with the same ZIP restores the data. For data that must never be reclaimed, set `cloudant_plan = "standard"` (paid).

## Turning it on in another flavor

Set `enable_vibes_data = true` for saved data, `colleague_access = "invite"` for the **People** panel, and `share_mode = "users"` for team sign-in on the bare address, then **Validate** and **Deploy**. They work independently: for example, Vibes Data with `share_mode = "link"` lets anyone with a share link submit to a `submit-only` collection.

## Troubleshooting

- **"Not set up yet" in a tool:** the collection has no rule. Create it in **Data** with the rule the page expects.
- **Invite email never arrives:** check spam, then **Resend invite**. On an existing App ID instance this deployment doesn't manage, make sure Cloud Directory is on and password-reset emails are enabled.
- **"The data store is busy":** Cloudant Lite allows about 10 writes a second for the whole database. Wait a moment.
- **Colleague can't change an item:** under `users-write` they can only change their own unless you tick *colleagues can edit each other's items*.
