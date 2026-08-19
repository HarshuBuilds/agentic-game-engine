#!/usr/bin/env bash
# ==============================================================================
# Agentic Game Engine - Upstream Synchronization Script (Linux / macOS)
# ==============================================================================

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

echo "========================================================"
echo " Synchronizing Submodules with Upstream Repositories"
echo "========================================================"

sync_submodule() {
    local SUBMODULE_PATH="$1"
    local UPSTREAM_URL="$2"
    local UPSTREAM_BRANCH="$3"

    echo ""
    echo ">>> Syncing $SUBMODULE_PATH..."
    if [ ! -d "$ROOT_DIR/$SUBMODULE_PATH" ]; then
        echo "Directory $SUBMODULE_PATH not found. Initializing submodule..."
        git -C "$ROOT_DIR" submodule update --init --recursive "$SUBMODULE_PATH"
    fi

    cd "$ROOT_DIR/$SUBMODULE_PATH"

    # Configure upstream remote if missing
    if ! git remote | grep -q "^upstream$"; then
        echo "Adding remote upstream ($UPSTREAM_URL)..."
        git remote add upstream "$UPSTREAM_URL"
    fi

    echo "Fetching upstream changes..."
    git fetch upstream --tags

    # Switch or create upstream-tracking branch
    if git show-ref --verify --quiet refs/heads/upstream-tracking; then
        git checkout upstream-tracking
    else
        git checkout -b upstream-tracking "upstream/$UPSTREAM_BRANCH"
    fi

    echo "Merging upstream/$UPSTREAM_BRANCH into upstream-tracking..."
    git merge "upstream/$UPSTREAM_BRANCH" --ff-only || {
        echo "Fast-forward merge not possible. Pulling with standard merge..."
        git merge "upstream/$UPSTREAM_BRANCH" -m "Merge upstream changes into upstream-tracking"
    }

    echo "Submodule $SUBMODULE_PATH sync complete."
    cd "$ROOT_DIR"
}

# 1. Sync Godot Engine
sync_submodule "engine" "https://github.com/godotengine/godot.git" "master"

# 2. Sync OpenCode / VSCodium IDE
sync_submodule "ide" "https://github.com/VSCodium/vscodium.git" "main"

echo ""
echo "========================================================"
echo " All submodules synchronized successfully!"
echo " Next step: Test merges into 'agentic-dev' locally or via CI."
echo "========================================================"
