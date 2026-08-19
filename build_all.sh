#!/usr/bin/env bash
# =============================================================================
# Agentic Game Engine - Unified Master Build Script (Bash)
# =============================================================================
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
echo "========================================================"
echo " Starting Unified Build: Agentic Game Engine"
echo " Working Directory: ${ROOT_DIR}"
echo "========================================================"

# Step 1: Validate Protobuf Toolchain & Pinned Versions
echo ""
echo "==> [1/6] Validating Protobuf toolchain..."
if [ -f "${ROOT_DIR}/tools/protobuf/VERSION" ]; then
    cat "${ROOT_DIR}/tools/protobuf/VERSION"
fi

# Step 2: Generate Protobuf Stubs
echo ""
echo "==> [2/6] Compiling Protocol Buffer contracts..."
bash "${ROOT_DIR}/bridge/compile_protos.sh"

# Step 3: Verify Generated Output
echo ""
echo "==> [3/6] Verifying generated IPC stubs..."
if [ -d "${ROOT_DIR}/bridge/generated/ts" ] && [ -d "${ROOT_DIR}/bridge/generated/python" ]; then
    echo "  [OK] Generated stubs present in bridge/generated/."
else
    echo "  [ERROR] Stubs missing in bridge/generated/."
    exit 1
fi

# Step 4: Setup & Build Core Platform (TypeScript)
echo ""
echo "==> [4/6] Building Core Platform (TypeScript Desktop Runtime)..."
cd "${ROOT_DIR}/core_platform"
if [ ! -d "node_modules" ]; then
    echo "  -> Installing Node dependencies..."
    npm install
fi
echo "  -> Running TypeScript typecheck and build..."
npm run typecheck
npm run build
echo "  [OK] Core Platform compiled successfully."

# Step 5: Test Core Platform
echo ""
echo "==> [5/6] Running Core Platform Tests..."
npm test

# Step 6: Verify AI Services (Python)
echo ""
echo "==> [6/6] Verifying AI & Vision Services (Python)..."
cd "${ROOT_DIR}/ai_services"
if python3 -c "import pytest" 2>/dev/null; then
    echo "  -> Running Pytest..."
    python3 -m pytest
    echo "  [OK] AI Services tests passed."
else
    echo "  [INFO] Pytest not installed in global environment. Skipping local python test run."
fi

echo ""
echo "========================================================"
echo " [SUCCESS] Unified build completed successfully!"
echo "========================================================"
