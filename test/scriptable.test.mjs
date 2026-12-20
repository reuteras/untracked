import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { renderScriptable } from "../scripts/sync-scriptable.mjs";

const script = readFileSync(new URL("../ios/Untracked.js", import.meta.url), "utf8");

// A stand-in for the WebView's DOMParser that understands only what the
// lnkd.in redirector needs: the href of the first <a> with an attribute.
class FakeDOMParser {
  parseFromString(html) {
    return {
      querySelector(selector) {
        const [, name, value] = selector.match(/^a\[([\w-]+)="([^"]*)"\]$/);
        const tag = html.match(/<a\b[^>]*>/g)
          ?.find((candidate) => candidate.includes(`${name}="${value}"`));
        const href = tag?.match(/\shref="([^"]*)"/)?.[1].replaceAll("&amp;", "&");
        return tag && { getAttribute: () => href ?? null };
      },
    };
  }
}

// redirects maps a URL to the Location it answers with, and pages maps a
// URL to the HTML it answers with. Any other URL answers with an empty
// page, and "offline" makes it throw.
function runScriptable({
  urls = [], plainTexts = [], shortcutParameter, action, redirects = {}, pages = {},
}) {
  const calls = [];
  const done = runInNewContext(`(async () => { ${script}\n })()`, {
    args: { urls, plainTexts, shortcutParameter },
    config: { runsInShortcuts: shortcutParameter !== undefined },
    WebView: class {
      evaluateJavaScript(source) {
        return runInNewContext(source, { URL, DOMParser: FakeDOMParser });
      }
    },
    Alert: class {
      addAction() {}
      addCancelAction() {}
      presentSheet() { return action; }
      presentAlert() { calls.push(["alert", this.message]); }
    },
    Request: class {
      constructor(url) { this.url = url; }
      async load() {
        calls.push(["request", this.method, this.url, this.headers?.["User-Agent"]]);
        const location = redirects[this.url];
        if (location === "offline" || pages[this.url] === "offline") {
          throw new Error("offline");
        }
        if (location !== undefined && this.onRedirect?.({ url: location })) {
          throw new Error("followed a redirect to the destination");
        }
        return pages[this.url] ?? "";
      }
      loadString() { return this.load(); }
    },
    Pasteboard: { copyString: (value) => calls.push(["copy", value]) },
    Safari: { open: (value) => calls.push(["open", value]) },
    Script: {
      setShortcutOutput: (value) => calls.push(["output", value]),
      complete: () => calls.push(["complete"]),
    },
  });
  return done.then(() => calls);
}

test("the checked-in Scriptable script uses the current shared cleaner", () => {
  assert.equal(script, renderScriptable(), "Run node scripts/sync-scriptable.mjs");
});

test("sharing a URL copies the clean link with its original query encoding", async () => {
  const calls = await runScriptable({
    urls: ["https://example.com/?%75tm_source=x&path=/a/b&bare&FBCLID=y#part"],
    action: 0,
  });
  assert.deepEqual(calls, [
    ["copy", "https://example.com/?path=/a/b&bare#part"],
    ["complete"],
  ]);
});

test("Reader receives the clean URL as a single encoded parameter", async () => {
  const calls = await runScriptable({
    plainTexts: ["https://example.com/?utm_source=x&a=1&b=2#part"],
    action: 2,
  });
  assert.deepEqual(calls, [
    ["open", "readwise://reader/add?url=https%3A%2F%2Fexample.com%2F%3Fa%3D1%26b%3D2%23part"],
    ["complete"],
  ]);
});

test("a shortcut receives the unmodified URL when there is nothing to strip", async () => {
  const calls = await runScriptable({ shortcutParameter: "https://example.com?bare" });
  assert.deepEqual(calls, [["output", "https://example.com?bare"], ["complete"]]);
});

test("invalid inputs do not reach any destination", async () => {
  await assert.rejects(
    runScriptable({ shortcutParameter: "readwise://reader/add?utm_source=x" }),
    /single HTTP or HTTPS URL/,
  );
  const calls = await runScriptable({ plainTexts: ["words, without a URL"] });
  assert.deepEqual(calls, [["alert", "Share or pass a single HTTP or HTTPS URL."], ["complete"]]);
});

const substack = "https://substack.com/redirect/8d21b9ef?j=eyJ1Ijo";
const destination = "https://www.ncsc.gov.uk/blogs/pqc?utm_source=substack&utm_medium=email";

test("a Substack link is resolved without loading its tracked destination", async () => {
  const calls = await runScriptable({
    shortcutParameter: substack,
    redirects: { [substack]: destination },
  });
  assert.deepEqual(calls, [
    ["request", "HEAD", substack, "Untracked"],
    ["output", "https://www.ncsc.gov.uk/blogs/pqc"],
    ["complete"],
  ]);
});

test("a redirector that points to another redirector is followed", async () => {
  const second = "https://news.substack.com/redirect/2?utm_source=x";
  const calls = await runScriptable({
    urls: [substack],
    redirects: { [substack]: second, [second]: destination },
    action: 0,
  });
  assert.deepEqual(calls, [
    ["request", "HEAD", substack, "Untracked"],
    ["request", "HEAD", second, "Untracked"],
    ["copy", "https://www.ncsc.gov.uk/blogs/pqc"],
    ["complete"],
  ]);
});

test("a redirect loop stops after five hops", async () => {
  const other = "https://substack.com/redirect/other";
  const calls = await runScriptable({
    shortcutParameter: substack,
    redirects: { [substack]: other, [other]: substack },
  });
  assert.equal(calls.filter(([name]) => name === "request").length, 5);
  assert.deepEqual(calls.slice(-2), [["output", other], ["complete"]]);
});

test("an unreachable redirector leaves its link as shared", async () => {
  const calls = await runScriptable({
    shortcutParameter: substack,
    redirects: { [substack]: "offline" },
  });
  assert.deepEqual(calls, [
    ["request", "HEAD", substack, "Untracked"],
    ["output", substack],
    ["complete"],
  ]);
});

test("links that are not known redirectors make no request", async () => {
  const calls = await runScriptable({
    shortcutParameter: "https://substack.com/p/post?utm_source=x",
  });
  assert.deepEqual(calls, [
    ["output", "https://substack.com/p/post"],
    ["complete"],
  ]);
});

test("a t.co link is resolved with a non-browser user agent", async () => {
  const short = "https://t.co/1OMBfXH0jz";
  const calls = await runScriptable({
    shortcutParameter: short,
    redirects: { [short]: "https://github.com/lm-sys/FastChat/?utm_source=x#vicuna" },
  });
  assert.deepEqual(calls, [
    ["request", "HEAD", short, "Untracked"],
    ["output", "https://github.com/lm-sys/FastChat/#vicuna"],
    ["complete"],
  ]);
});

test("Medium and LinkedIn links that carry their target make no request", async () => {
  const target = "https://example.com/a?utm_source=x&b=1";
  for (const link of [
    `https://medium.com/r/?url=${encodeURIComponent(target)}`,
    `https://medium.com/m/global-identity-2?redirectUrl=${encodeURIComponent(target)}`,
    `https://www.linkedin.com/redir/redirect?url=${encodeURIComponent(target)}&urlhash=x`,
    `https://www.linkedin.com/safety/go?trk=x&url=${encodeURIComponent(target)}`,
  ]) {
    const calls = await runScriptable({ shortcutParameter: link });
    assert.deepEqual(calls, [["output", "https://example.com/a?b=1"], ["complete"]], link);
  }
});

test("a lnkd.in link is resolved from LinkedIn's interstitial page", async () => {
  const short = "https://lnkd.in/dHewAfYc";
  const page = `<a href="https://www.linkedin.com/">LinkedIn</a>
    <a class="button" data-tracking-control-name="external_url_click"
       href="https://www.youtube.com/watch?v=rug8M&amp;utm_source=x&amp;list=PL">`;
  const calls = await runScriptable({ shortcutParameter: short, pages: { [short]: page } });
  assert.deepEqual(calls, [
    ["request", "GET", short, "Untracked"],
    ["output", "https://www.youtube.com/watch?v=rug8M&list=PL"],
    ["complete"],
  ]);
});

test("a redirector page without a usable link leaves the link as shared", async () => {
  const short = "https://lnkd.in/abc";
  for (const page of ["<p>Not found</p>", "offline"]) {
    const calls = await runScriptable({ shortcutParameter: short, pages: { [short]: page } });
    assert.deepEqual(calls.slice(1), [["output", short], ["complete"]]);
  }
});

test("a target that is not a web link is refused", async () => {
  await assert.rejects(
    runScriptable({ shortcutParameter: "https://medium.com/r/?url=javascript%3Aalert(1)" }),
    /single HTTP or HTTPS URL/,
  );
});
