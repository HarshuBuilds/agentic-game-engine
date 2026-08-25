#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CP="$ROOT/core_platform"
(cd "$CP" && npm ci && npm run build && npm run ui:build && npx tsc -p tsconfig.json --noEmit && npx vitest run)
if [[ "$OSTYPE" == "darwin"* ]]; then (cd "$CP" && npx electron-builder --mac dmg --config electron-builder.yml); else (cd "$CP" && npx electron-builder --win nsis portable --config electron-builder.yml); fi
