# Sharing your site

Send someone a link and they see your site, without making it public. Links expire on their own, and you can switch one off at any time.

---

## Share in four steps

1. In the studio, open **⋮** and click **Share**.
2. Pick what to share:
   - **Site link**: just the site, exactly as a visitor would see it. This is the default.
   - **Revibe link**: your site inside a read-only Clubhouse page, with the source code of each file and a **Download bundle (.zip)** button so people can remix it in their own Enterprise Vibes Clubhouse.
3. Optionally add a label (only you see it, for example "Design review with Sam") and choose when the link expires: **1, 7 (default), 30 or 90 days**.
4. Click **Create link** and copy it.

Your links are listed under **Your share links**, where you can copy or revoke them. You can have up to 20 active links.

## What people with a link can and can't do

| | Site link | Revibe link |
| --- | --- | --- |
| View the site | Yes | Yes, inside the Revibe page |
| Read the source | Only what any browser shows | Yes, file by file (read-only) |
| Download a copy | No | Yes, as a `.zip` |
| Change your site | No | No |

A link always shows the **current** version of your site, not the version from when the link was made. Shared pages ask search engines not to index them and don't send your link on to other sites as a referrer.

## Revoking a link

Click **Revoke** next to the link. It stops working within **5 seconds** (the site app rechecks its list of links at most that often). People who already loaded a page keep what is on their screen, and anyone who downloaded a Revibe bundle keeps that copy.

Rotating `SHARE_SECRET` (for example by redeploying from scratch) also invalidates every link. Share links are signed with `SHARE_SECRET`, not the `SESSION_SECRET` that signs your studio sign-in, so the site app never holds a key that could forge an owner session.

## Sharing modes

The owner picks a mode with the hidden `share_mode` input in IBM Cloud Projects (open the configuration's advanced or hidden inputs, change it, then **Validate** and **Deploy**).

| `share_mode` | Bare site address (`site_url`) | Share links |
| --- | --- | --- |
| `link` (default for new deployments) | Shows "Private site"; no pages | Yes |
| `public` | Open to anyone, can be indexed | Yes |
| `private` | Shows "Private site"; no pages | Turned off. Only you can see the site, in the studio preview |
| `users` (default in the Internal Tools flavor) | Open to people who sign in: you and the colleagues you invite (`colleague_access = "invite"`) | Yes, for anyone who has one |

Switching to `private` makes every existing link stop working. Switching back makes unexpired, unrevoked links work again.

`share_mode` is empty (`null`) by default. Empty means: `link` on a new deployment; on a deployment upgraded from v1, whatever v1 did (`public`, or `private` if `public_hosted_site` was `false`). `public_hosted_site` is **deprecated** since v2.0.0 and only matters while `share_mode` is empty: `true` then means `public` and `false` means `private`.

Before the studio has published anything (right after a fresh deploy the studio does this on its first start), the public site address and share links show "This site hasn't been published yet" instead of an error.

## Team sign-in (`share_mode = "users"`)

The bare site address becomes your team's tools address. Opening it asks people to sign in:

1. The site sends the browser to the studio's sign-in (`/auth/login?for=site`), where they use their passkey (or App ID, with `signin_method = "app-id"`).
2. Only you (the owner) and people on your invite list (studio → **⋮ → People**) get through. Everyone else sees "You don't have access to these tools yet".
3. The studio hands the browser back to the site with a one-minute, single-use sign-in ticket. The ticket only works in the browser that started the sign-in, so a copied ticket link is useless.
4. The site sets its own sign-in cookie, valid for 8 hours. It works only on the site address: it can't be used on the studio, and your studio sign-in can't be used on the site. Colleagues can never open the studio or its APIs.

Removing someone in **⋮ → People** ends their access within 30 seconds, even if they are still signed in. Share links keep working in `users` mode for anyone who has one (they see pages as anonymous visitors; see [internal-tools.md](internal-tools.md) for what that means for saved data).

**Inside frames:** sign-in needs a full browser tab. A page from the site shown inside another page's frame (`<iframe>`) shows an **Open in a new tab** button instead of signing in, because browsers block sign-in cookies in frames and the studio refuses to be framed. The studio's own preview doesn't need a sign-in: it uses your private two-hour preview link.

**Locally** (`npm start`, no separate site address) only the owner can see the site, in the studio preview; team sign-in needs the deployed site app.

## Make your pages work under a link

Shared pages are served from `<site address>/s/<token>/`. Links inside your site must therefore be **relative**:

| Works | Breaks under a share link |
| --- | --- |
| `href="styles.css"` | `href="/styles.css"` |
| `src="img/logo.png"` or `./img/logo.png` | `src="/img/logo.png"` |
| `href="about"` (opens `about.html`) | `href="/about"` |

A root-absolute path like `/styles.css` asks for the bare site address, which in `link` and `private` mode serves no pages. The one exception is Carbon mode: Carbon's own assets must use `/_carbon/<version>/…`, which the site app serves at every address (see [carbon.md](carbon.md)).

The studio preview uses the same `/s/<token>/` addressing (with a private two-hour preview token), so if a page looks right in the preview, it will look right through a link.

## Where shared pages run

Pages are served by a separate **site** app on its own web address (`site_origin_url`). It has read-only access to your files, never gets your studio sign-in cookie and has no studio API (Internal Tools adds its own site-only sign-in and the `/_data` API), so a script in a shared page can't act as you in the studio. Revibe pages are served by the studio app but are read-only and only show what the link allows.

## Troubleshooting

- **"Link not available"**: the link expired, was revoked, or the studio is in `private` mode.
- **Page loads without styles or images**: change root-absolute paths (`/…`) to relative ones.
- **"Sharing is off"** in the Share dialog: `share_mode` is `private`.
- **A colleague sees "You don't have access to these tools yet"**: they aren't, or are no longer, on your list in **⋮ → People** (check spelling), or `colleague_access` isn't `invite`.
- **A colleague gets "Sign-in link expired"**: the sign-in took longer than a minute, or was started in another browser. Opening the tools address again starts over.
- **First open is slow**: the apps scale to zero when idle; the first request can take 10–20 seconds.
- **Agent tokens can't create links**: by design. Only the signed-in owner can create or revoke links.
