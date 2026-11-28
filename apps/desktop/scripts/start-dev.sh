#!/bin/bash
# Start interview-agent with a real model: mock api (accounts + billing) + real relay (DeepSeek).
# Usage: bash scripts/start-dev.sh
set -euo pipefail

MOCK_PORT=8787
RELAY_PORT=8090
DEEPSEEK_KEY="${DEEPSEEK_KEY:?Please set DEEPSEEK_KEY in your environment}"

ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"

# 1. mock api + relay in one process (accounts, billing, health)
echo "starting mock api on :$MOCK_PORT"
cd "$ROOT/services/mock"
(nohup npm start > /tmp/ia-mock.log 2>&1 &)
sleep 2
curl -sf http://127.0.0.1:$MOCK_PORT/v1/health > /dev/null && echo "  mock ok" || { echo "  mock failed"; exit 1; }

# 2. relay pointing at the mock for entitlement, DeepSeek for the model
echo "starting relay on :$RELAY_PORT"
cd "$ROOT/services/relay"
(INTERNAL_TOKEN=mock-internal-token \
  API_URL=http://127.0.0.1:$MOCK_PORT \
  UPSTREAM_BASE_URL=https://api.deepseek.com/v1 \
  UPSTREAM_API_KEY="$DEEPSEEK_KEY" \
  DEFAULT_MODEL=deepseek-flash \
  FALLBACK_MODEL=deepseek-flash \
  REASONING_EFFORT=low \
  HOST=127.0.0.1 PORT=$RELAY_PORT \
  USAGE_FILE=/tmp/ia-relay-usage.json \
  nohup node relay.mjs > /tmp/ia-relay.log 2>&1 &)
sleep 2
curl -sf http://127.0.0.1:$RELAY_PORT/health > /dev/null && echo "  relay ok" || { echo "  relay failed"; exit 1; }

# 3. the app, pointing at the relay for AI and the mock for accounts
echo "starting 面试助手"
cd "$ROOT/apps/desktop"
IA_RELAY_URL=http://127.0.0.1:$RELAY_PORT IA_API_URL=http://127.0.0.1:$MOCK_PORT \
  ./node_modules/electron/dist/Electron.app/Contents/MacOS/Electron . --no-sandbox &
echo "  pid $!"
echo "done — check /tmp/ia-relay.log and ~/Library/Application Support/面试助手/logs/meetingly.log"
