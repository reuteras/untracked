// Refresh the checked-in Scriptable script after editing strip.mjs.
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const source = new URL("../strip.mjs", import.meta.url);
const script = new URL("../ios/Untracked.js", import.meta.url);
const marker = "// Generated from strip.mjs by scripts/sync-scriptable.mjs.\n";

export function renderScriptable() {
  const current = readFileSync(script, "utf8");
  const start = current.indexOf(marker);
  if (start === -1) throw new Error("Missing Scriptable generation marker");

  const adapter = current.slice(0, start + marker.length);
  const core = readFileSync(source, "utf8")
    .trimEnd()
    .replace(/^export /gm, "")
    .split("\n")
    .map((line) => line ? `  ${line}` : "")
    .join("\n");

  return `${adapter}function cleanSharedURL(rawURL) {
${core}

  let url;
  try {
    url = new URL(rawURL);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  return cleanUrl(rawURL) ?? rawURL;
}
`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  writeFileSync(script, renderScriptable());
}
