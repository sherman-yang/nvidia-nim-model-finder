#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

if ! command -v node >/dev/null 2>&1; then
  printf '%s\n' "Node.js 22.18 or newer is needed: https://nodejs.org" >&2
  exit 1
fi
if ! node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 18) ? 0 : 1)'; then
  printf '%s\n' "Node.js 22.18 or newer is needed. This is $(node --version)." >&2
  exit 1
fi

exec node --disable-warning=ExperimentalWarning src/cli.ts serve "$@"
