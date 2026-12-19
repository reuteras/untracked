import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { renderScriptable } from "../scripts/sync-scriptable.mjs";

const script = readFileSync(new URL("../ios/Untracked.js", import.meta.url), "utf8");

function runScriptable({ urls = [], plainTexts = [], shortcutParameter, action }) {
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
