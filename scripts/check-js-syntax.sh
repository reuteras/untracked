#!/usr/bin/env bash
# Syntax-checks every JS file in the repo. The extension worker and Scriptable
# entry point use .js but need module parsing. The other files use .mjs.
set -euo pipefail

node --input-type=module --check <background.js
node --input-type=module --check <ios/Untracked.js

for f in $(git ls-files '*.mjs'); do
  node --check "$f"
done
