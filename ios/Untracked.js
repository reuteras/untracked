// Untracked for Scriptable. Install and run as described in README.md.

// Links that only redirect, and whose destination may carry tracking
// parameters. Untracked asks the redirector where it points, one hop at a
// time, and cleans that target. It never requests the target itself, so
// the destination does not receive the tracked URL. Add a { host, path }
// entry to resolve another redirector; host also matches its subdomains.
const REDIRECTORS = [
  // Substack newsletter links: https://substack.com/redirect/<id>?j=...
  { host: "substack.com", path: "/redirect/" },
];
const MAX_REDIRECTS = 5;

// Scriptable's JavaScript context lacks the browser URL API. Run fn in a
// blank WebView instead, with its arguments passed as data.
function inWebView(webView, fn, ...values) {
  const params = values.map((value) => JSON.stringify(value)).join(", ");
  return webView.evaluateJavaScript(`(${fn.toString()})(${params})`);
}

function isRedirector(rawURL, redirectors) {
  let url;
  try {
    url = new URL(rawURL);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  const host = url.hostname.toLowerCase();
  return redirectors.some((entry) =>
    (host === entry.host || host.endsWith(`.${entry.host}`)) &&
    url.pathname.startsWith(entry.path)
  );
}

// Returns where a redirector link points, or the link itself if it is not
// a known redirector or the redirector cannot be reached.
async function resolveRedirects(webView, link) {
  let current = link;
  for (let hop = 0; hop < MAX_REDIRECTS; hop++) {
    if (!await inWebView(webView, isRedirector, current, REDIRECTORS)) break;
    const request = new Request(current);
    request.method = "HEAD";
    let next = null;
    request.onRedirect = (redirect) => {
      next = redirect.url;
      return null; // Read the target without loading it.
    };
    try {
      await request.load();
    } catch {
      break;
    }
    if (typeof next !== "string") break;
    current = next;
  }
  return current;
}

async function run() {
  const input = args.shortcutParameter ??
    (args.urls.length ? args.urls : args.plainTexts);
  const links = Array.isArray(input) ? input : [input];

  let cleaned = null;
  if (links.length === 1 && typeof links[0] === "string") {
    const webView = new WebView();
    const target = await resolveRedirects(webView, links[0].trim());
    cleaned = await inWebView(webView, cleanSharedURL, target);
  }

  if (!cleaned) {
    const message = "Share or pass a single HTTP or HTTPS URL.";
    if (config.runsInShortcuts) throw new Error(message);
    const alert = new Alert();
    alert.title = "No web link";
    alert.message = message;
    await alert.presentAlert();
    return;
  }

  if (config.runsInShortcuts) {
    Script.setShortcutOutput(cleaned);
    return;
  }

  const menu = new Alert();
  menu.title = "Clean link";
  menu.addAction("Copy Link");
  menu.addAction("Open in Safari");
  menu.addAction("Send to Readwise Reader");
  menu.addCancelAction("Cancel");
  const action = await menu.presentSheet();
  if (action === 0) Pasteboard.copyString(cleaned);
  if (action === 1) Safari.open(cleaned);
  if (action === 2) {
    Safari.open(`readwise://reader/add?url=${encodeURIComponent(cleaned)}`);
  }
}

await run();
Script.complete();

// Generated from strip.mjs by scripts/sync-scriptable.mjs.
function cleanSharedURL(rawURL) {
  // Query parameters stripped from every navigated URL.
  // Add a new entry here to strip an additional tracking parameter.
  // Names are matched case-insensitively (UTM_SOURCE is stripped too), so
  // keep entries here lowercase.
  const TRACKED_PARAMS = new Set([
    "utm_source",
    "utm_medium",
    "utm_campaign",
    "utm_term",
    "utm_content",
    "utm_id",
    "utm_source_platform",
    "fbclid",
    "gclid",
    "gclsrc",
    "msclkid",
    "twclid",
    "mc_cid",
    "mc_eid",
    "_ga",
    "_gl",
    "igshid",
    "li_fat_id",
    "ttclid",
    "_bhlid",
  ]);

  // Wildcard catch-all: any param starting with "utm_" is stripped even if
  // not explicitly listed above.
  const TRACKED_PREFIXES = ["utm_"];

  function isTrackedParam(name) {
    const lower = name.toLowerCase();
    if (TRACKED_PARAMS.has(lower)) return true;
    return TRACKED_PREFIXES.some((prefix) => lower.startsWith(prefix));
  }

  // Decodes a raw query-string key the same way URLSearchParams would
  // ("+" is a space, %XX sequences are decoded) so that an obfuscated name
  // like "%75tm_source" still matches "utm_source". Malformed percent
  // sequences are left as-is rather than throwing.
  function decodeName(rawName) {
    const plusDecoded = rawName.replaceAll("+", " ");
    try {
      return decodeURIComponent(plusDecoded);
    } catch {
      return plusDecoded;
    }
  }

  // Removes tracked params from the URL's query string and returns the
  // cleaned URL, or null if nothing needed to change.
  //
  // The query is filtered as raw "&"-separated pairs rather than rebuilt
  // through URLSearchParams. This matters for two reasons:
  //
  // 1. Untouched params must survive byte-for-byte. Re-serializing through
  //    URLSearchParams rewrites "/" to "%2F", "~" to "%7E", "%20" to "+" and
  //    a bare "key" to "key=", which breaks signed URLs (CDN tokens, S3
  //    presigned links) and servers that distinguish "key" from "key=".
  // 2. It is a single pass over the query. Calling searchParams.delete()
  //    once per tracked name is a linear scan each time, which let a hostile
  //    URL with tens of thousands of distinct utm_* names hang the
  //    extension's service worker for minutes.
  function cleanUrl(rawUrl) {
    let url;
    try {
      url = new URL(rawUrl);
    } catch {
      return null;
    }

    if (!url.search) return null;

    const kept = [];
    let changed = false;
    for (const pair of url.search.slice(1).split("&")) {
      if (pair === "") {
        // Empty segment from "&&" or a trailing "&". Not kept, but not a
        // reason to redirect on its own either: a URL with no tracked
        // params must stay a no-op.
        continue;
      }
      const eq = pair.indexOf("=");
      const rawName = eq === -1 ? pair : pair.slice(0, eq);
      if (isTrackedParam(decodeName(rawName))) {
        changed = true;
        continue;
      }
      kept.push(pair);
    }

    if (!changed) return null;

    url.search = kept.join("&");
    return url.toString();
  }

  let url;
  try {
    url = new URL(rawURL);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  return cleanUrl(rawURL) ?? rawURL;
}
