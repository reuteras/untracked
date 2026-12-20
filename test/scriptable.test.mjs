import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { renderScriptable } from "../scripts/sync-scriptable.mjs";

const script = readFileSync(new URL("../ios/Untracked.js", import.meta.url), "utf8");

// redirects maps a URL to the Location it answers with; a URL missing
// from the map answers without redirecting, and "offline" makes it throw.
function runScriptable({
  urls = [], plainTexts = [], shortcutParameter, action, redirects = {},
}) {
  const calls = [];
  const done = runInNewContext(`(async () => { ${script}\n })()`, {
    args: { urls, plainTexts, shortcutParameter },
    config: { runsInShortcuts: shortcutParameter !== undefined },
    WebView: class {
      evaluateJavaScript(source) {
        return runInNewContext(source, { URL });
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
        calls.push(["request", this.method, this.url]);
        const location = redirects[this.url];
        if (location === "offline") throw new Error("offline");
        if (location !== undefined && this.onRedirect?.({ url: location })) {
          throw new Error("followed a redirect to the destination");
        }
      }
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
    ["request", "HEAD", substack],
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
    ["request", "HEAD", substack],
    ["request", "HEAD", second],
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
    ["request", "HEAD", substack],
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
