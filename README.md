# Untracked

<p align="center">
  <img src="images/logo.svg" alt="Untracked" width="440">
</p>

A minimal Vivaldi/Chromium extension that silently strips tracking query
parameters (UTM, `fbclid`, `gclid`, etc.) from URLs before a page loads.
No UI, no configuration, no telemetry — it just works.

## What it does

When you navigate to a URL, Untracked checks the query string for known
tracking parameters. If any are found, it removes them and redirects the
tab to the cleaned URL before the original page loads — so the page you
end up on, your history, and anything you copy or share carry the clean
URL.

**What it does not guarantee:** the original request is usually already
on its way to the server by the time the extension reacts, because
Manifest V3 only lets an extension *observe* navigations, not block
them. In practice the destination server often sees the tracked request
briefly, followed by the cleaned one. Untracked stops the tracked URL
from becoming the page you land on; it does not hide the click from the
server. See "Security Considerations" in `SPEC.md` for the details.

Example:

```text
https://example.com?utm_source=newsletter&page=1
→ https://example.com?page=1
```

Non-tracking parameters, fragments (`#section`), and the rest of the URL
are left untouched.

## Disabling it on a specific site

Some sites break when their tracking params are stripped — marketing
redirect links (e.g. Eloqua's `.../e/er?...utm_campaign=...`) sometimes
validate the redirect against the full original query string, so removing
`utm_*` params makes the link fail instead of just landing on a cleaner
URL.

Click the Untracked icon in the toolbar to toggle stripping for the
current tab's hostname. The icon's badge always shows the state for the
tab you're on: green **ON** when active, red **OFF** when you've disabled
it for that site. The choice is remembered (per exact hostname, not the
whole site) across browser restarts.

To see every site you've excluded, or to re-enable one without
revisiting it: right-click the toolbar icon and choose **Options** (or
open the extension's card in `vivaldi://extensions` and click **Extension
options**).

## Install in Vivaldi

1. Download `untracked-<version>.zip` from the
   [latest release](https://github.com/reuteras/untracked/releases/latest)
   and unzip it somewhere permanent, or clone this repository.
2. Open `vivaldi://extensions` in Vivaldi.
3. Enable **Developer mode** (top right).
4. Click **Load unpacked** and select the `untracked` folder.

That's it — no build step, no dependencies. To update, replace the files
in the same folder (or `git pull`), then click the refresh icon on the
extension's card in `vivaldi://extensions`.

## iPhone and iPad (Scriptable)

[Scriptable](https://scriptable.app/) cleans a link you share from Safari
or another app. If you share a page you've already opened, the destination
may already have received the tracking parameters.

1. Install Scriptable, create a script named **Untracked**, and paste in
   [the contents of Untracked.js](./ios/Untracked.js).
2. In the script's settings, enable **Show in Share Sheet** and allow
   **URLs**. Enable **Plain Text** too if an app shares links as text.
3. Share a single web link and choose **Scriptable → Untracked**. Choose
   **Copy Link**, **Open in Safari**, or **Send to Readwise Reader**
   (requires the Reader app).

### Run from an iOS Shortcut

1. Set the shortcut to receive **URLs** from the **Share Sheet**. If there
   is no input, use **Stop and Respond** with the message **No URL**.
2. Add Scriptable's **Run Script** action and select the saved
   **Untracked** script.
3. Set **Input Type** to **URLs**. Tap **Add New Item** and select
   **Shortcut Input**.
4. Leave **Allow Long Running** and **Show When Run** off, and turn on
   **Open When Run**.

<img src="./ios/untracked-shortcut.png" width="360"
     alt="Untracked shortcut passing a shared URL to Scriptable">

Share a single HTTP or HTTPS link and choose the **Untracked** shortcut.
**Run Script** is the shortcut's only action. Untracked cleans the link.
When Scriptable runs it in Shortcuts, the cleaned URL is available as
the action's output. To use Untracked's built-in menu to copy the link,
open it in Safari, or send it to Reader, choose **Scriptable → Untracked**
directly from the Share Sheet.

### Redirect links

Some shared links point to a redirector, not to the page itself. The
tracking parameters are added only when the redirector answers. For
example, Substack's newsletter links (`https://substack.com/redirect/…`)
answer with `…?utm_source=substack&utm_medium=email`. Cleaning the shared
link would find nothing to strip. Untracked therefore finds where these
links lead and cleans that target:

| Links | How Untracked finds the target |
| ----- | ------------------------------ |
| Substack `substack.com/redirect/…` | Reads the redirect from a `HEAD` request |
| X (Twitter) `t.co/…` | Reads the redirect from a `HEAD` request |
| Medium app shares `link.medium.com/…` | Reads the redirect from a `HEAD` request |
| Medium `medium.com/r/?url=…` | Reads the target from the link, no request |
| Medium `medium.com/m/global-identity…?redirectUrl=…` | Reads the target from the link, no request |
| LinkedIn `linkedin.com/redir/redirect?url=…` | Reads the target from the link, no request |
| LinkedIn `linkedin.com/safety/go?url=…` | Reads the target from the link, no request |
| LinkedIn `lnkd.in/…` | Loads LinkedIn's "leaving LinkedIn" page and reads its link |

Untracked never follows a redirect to its target, so the destination site
does not see the tracked URL. The redirector itself does register the
click, as it would if you opened the link. If the target is another
redirector, Untracked repeats this, up to five times. If a redirector
can't be reached, the link is returned as shared. Links that are not
redirectors never cause a network request.

To add a redirector, add an entry to `REDIRECTORS` at the top of
`ios/Untracked.js`. The comment above the list explains its fields.

## Adding custom tracking parameters

Open `strip.mjs` and add the parameter name to the `TRACKED_PARAMS` list:

```js
const TRACKED_PARAMS = new Set([
  "utm_source",
  // ...
  "my_custom_param", // add your param here
]);
```

Any parameter starting with `utm_` is stripped automatically, even if
it's not explicitly listed, so you don't need to add every `utm_*`
variant by hand.

After editing `strip.mjs`, refresh the checked-in iOS script with:

```bash
node scripts/sync-scriptable.mjs
```

## Running the tests

```bash
node --test
```

No dependencies required — this uses Node's built-in test runner against
the pure logic in `strip.mjs`. The same command runs in CI on every push
and pull request, alongside super-linter.

## Pre-commit hooks

This repo uses [pre-commit](https://pre-commit.com/) to catch problems
before they're committed: JSON validity, JS syntax, `node --test`, and a
guard against accidentally adding `package.json`/`node_modules`. One-time
setup after cloning:

```bash
pip install pre-commit  # or: brew install pre-commit / pipx install pre-commit
pre-commit install
```

After that it runs automatically on `git commit`. Run it manually against
everything with `pre-commit run --all-files`.

## Releasing

Change `version` in `manifest.json` (`major.minor.patch`) in a pull
request. When it is merged to `main`, `.github/workflows/release.yml` tags
the commit `v<version>` and publishes a GitHub release with generated
notes and a zip of the extension. Merges that leave the version alone
release nothing.

## Security

Every URL this extension touches comes from the open internet, so it's
written defensively: parsing uses the browser's native `URL` API (no
regex), and a per-tab circuit breaker (`redirect-guard.mjs`) stops the
auto-redirect if a page tries to turn it into a loop. See "Security
Considerations" in `SPEC.md` for the full threat model.

## What it doesn't do (v1)

- No options/settings page (the per-site toggle above is a single toolbar
  button, not a configuration UI)
- No cookie or localStorage cleanup
- No network request or tracking-pixel blocking
- No Firefox support
- Not published to the Chrome Web Store

See `SPEC.md` for the full design and future considerations.

## License

MIT
