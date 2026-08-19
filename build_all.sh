#!/usr/bin/env bash
# ==============================================================================
# Agentic Game Engine - Unified Build Script (Linux / macOS)
# ==============================================================================

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

echo "========================================================"
echo " Starting Unified Build: Agentic Game Engine"
echo "========================================================"

# Step 1: Compile IPC Protobuf Definitions
echo ""
echo ">>> [1/4] Compiling IPC Protobuf Definitions..."
if [ -f "./bridge/compile_protos.sh" ]; then
    bash ./bridge/compile_protos.sh
else
    echo "Warning: ./bridge/compile_protos.sh not found. Skipping proto compilation."
fi

# Step 2: Build Core Platform (TypeScript)
echo ""
echo ">>> [2/4] Building Core Platform (TypeScript)..."
if [ -d "./core_platform" ]; then
    cd "./core_platform"
    if command -v npm &> /dev/null; then
        npm install
        npm run build || true
    fi
    cd "$SCRIPT_DIR"
fi

# Step 3: Setup AI Runtime (Python)
echo ""
echo ">>> [3/4] Initializing AI Runtime (Python)..."
if [ -d "./agent_runtime" ]; then
    cd "./agent_runtime"
    if command -v poetry &> /dev/null; then
        poetry install
    elif command -v python3 &> /dev/null; then
        python3 -m pip install -e . || true
    elif command -v python &> /dev/null; then
        python -m pip install -e . || true
    fi
    cd "$SCRIPT_DIR"
fi

# Step 4: Engine Submodule Check
echo ""
echo ">>> [4/4] Verifying Engine & Submodule Status..."
if [ -d "./engine" ] && [ -f "./engine/SConstruct" ]; then
    echo "Godot engine submodule detected. To compile Godot engine:"
    echo "  cd engine && scons platform=linuxbsd target=editor -j\$(nproc)"
else
    echo "Note: Engine submodule not yet initialized. Run 'git submodule update --init --recursive' when ready."
fi

echo ""
echo "========================================================"
echo " Build Preparation Complete!"
echo "========================================================"
