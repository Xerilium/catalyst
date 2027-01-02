#!/bin/sh
# Starts the mock web shell on a free port with a throwaway Reactor folder, runs the browser geometry harness against it, and stops the shell.
# Needs GENESIS_DIR (the Genesis checkout) and a Chrome for Testing in the Playwright cache, or REACTOR_CHROME. @req FR:reactor/app/pane.layer.header
set -e
APP="$(cd "$(dirname "$0")/../../../apps/reactor" && pwd)"
HOME_DIR="$(mktemp -d /tmp/reactor-mock-geometry.XXXXXX)"
PORT="${PORT:-5271}"
LOG="$HOME_DIR/dev.log"
( cd "$APP" && GENESIS_DIR="${GENESIS_DIR:?set GENESIS_DIR}" PORT="$PORT" REACTOR_MOCK_RUNNER=1 REACTOR_DIR="$HOME_DIR" pnpm dev > "$LOG" 2>&1 ) &
PID=$!
trap 'kill $PID 2>/dev/null; pkill -f "PORT=$PORT" 2>/dev/null; lsof -ti tcp:$PORT | xargs kill 2>/dev/null; true' EXIT
URL=""
for _ in $(seq 1 120); do URL="$(grep -o "http://[^ ]*k=[^ ]*" "$LOG" | tail -1)"; [ -n "$URL" ] && break; sleep 2; done
[ -n "$URL" ] || { echo "The mock shell did not start"; tail "$LOG"; exit 1; }
REACTOR_GEOMETRY_URL="$URL" npx vitest run -c vitest.geometry.config.ts
