#!/usr/bin/env bash
set -euo pipefail
node --test test/domain.test.ts
tmp=$(mktemp -d)
PORT=3434 DB_PATH="$tmp/test.db" node src/server.ts >"$tmp/server.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; cat "$tmp/server.log"' EXIT
for n in {1..30}; do if curl -fsS http://127.0.0.1:3434/api/health >/dev/null 2>&1; then break; fi; sleep .2; done
TEST_ORIGIN=http://127.0.0.1:3434 node --test test/mcp.integration.test.ts test/genie.integration.test.ts
