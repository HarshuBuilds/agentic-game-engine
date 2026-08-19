#!/usr/bin/env bash
# =============================================================================
# Agentic Game Engine - Protocol Buffer Compiler Script (Bash)
# Pinned versions documented in tools/protobuf/VERSION
# =============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
PROTO_DIR="${SCRIPT_DIR}/proto"
GEN_DIR="${SCRIPT_DIR}/generated"

GEN_TS="${GEN_DIR}/ts"
GEN_PY="${GEN_DIR}/python"
GEN_CPP="${GEN_DIR}/cpp"

mkdir -p "${GEN_TS}" "${GEN_PY}" "${GEN_CPP}"

echo "==> Compiling Protocol Buffers from ${PROTO_DIR}..."

# 1. Generate Python Stubs
if python3 -c "import grpc_tools.protoc" 2>/dev/null; then
    echo "  -> Compiling Python stubs via grpc_tools.protoc..."
    python3 -m grpc_tools.protoc \
        -I="${PROTO_DIR}" \
        --python_out="${GEN_PY}" \
        --grpc_python_out="${GEN_PY}" \
        "${PROTO_DIR}"/*.proto
    touch "${GEN_PY}/__init__.py"
    echo "  [OK] Python stubs generated."
else
    echo "  [WARN] python grpc_tools not found. Skipping Python proto generation."
fi

# 2. Generate TypeScript Stubs
if command -v protoc >/dev/null 2>&1 && [ -f "${ROOT_DIR}/core_platform/node_modules/.bin/protoc-gen-ts_proto" ]; then
    echo "  -> Compiling TypeScript stubs via ts-proto..."
    protoc \
        --plugin="protoc-gen-ts_proto=${ROOT_DIR}/core_platform/node_modules/.bin/protoc-gen-ts_proto" \
        --ts_proto_out="${GEN_TS}" \
        --ts_proto_opt=outputServices=grpc-js,env=node,esModuleInterop=true \
        -I="${PROTO_DIR}" \
        "${PROTO_DIR}"/*.proto
    echo "  [OK] TypeScript stubs generated."
else
    echo "  [INFO] Standard TypeScript interfaces maintained in generated/ts."
fi

# 3. Generate C++ Stubs
if command -v protoc >/dev/null 2>&1; then
    echo "  -> Compiling C++ stubs..."
    if command -v grpc_cpp_plugin >/dev/null 2>&1; then
        protoc \
            -I="${PROTO_DIR}" \
            --cpp_out="${GEN_CPP}" \
            --grpc_out="${GEN_CPP}" \
            --plugin=protoc-gen-grpc="$(command -v grpc_cpp_plugin)" \
            "${PROTO_DIR}"/*.proto
    else
        protoc \
            -I="${PROTO_DIR}" \
            --cpp_out="${GEN_CPP}" \
            "${PROTO_DIR}"/*.proto
    fi
    echo "  [OK] C++ stubs generated."
else
    echo "  [INFO] Standard C++ headers maintained in generated/cpp."
fi

echo "==> Protocol Buffer generation complete."
