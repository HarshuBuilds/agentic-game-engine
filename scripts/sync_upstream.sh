#!/usr/bin/env bash
# =============================================================================
# Agentic Game Engine - Upstream Submodule Synchronization Script (Bash)
# =============================================================================
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
echo "==> Synchronizing upstream submodules in ${ROOT_DIR}..."

# 1. Sync Godot Engine
if [ -d "${ROOT_DIR}/engine/.git" ] || [ -f "${ROOT_DIR}/engine/.git" ]; then
    echo "  -> Syncing engine/ (Godot Engine)..."
    cd "${ROOT_DIR}/engine"
    git fetch upstream || echo "  [INFO] Upstream remote not configured for engine/."
    git checkout upstream-tracking || git checkout -b upstream-tracking upstream/master || true
    git merge upstream/master || true
    echo "  [OK] engine/ sync step complete."
fi

# 2. Sync OpenCode AI Agent Runtime
if [ -d "${ROOT_DIR}/opencode/.git" ] || [ -f "${ROOT_DIR}/opencode/.git" ]; then
    echo "  -> Syncing opencode/ (OpenCode AI Agent)..."
    cd "${ROOT_DIR}/opencode"
    git fetch upstream || echo "  [INFO] Upstream remote not configured for opencode/."
    git checkout upstream-tracking || git checkout -b upstream-tracking upstream/main || true
    git merge upstream/main || true
    echo "  [OK] opencode/ sync step complete."
fi


cd "${ROOT_DIR}"
echo "==> Upstream synchronization complete."
