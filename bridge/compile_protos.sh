#!/usr/bin/env bash
# ==============================================================================
# Agentic Game Engine - IPC Protobuf Compilation Script (Linux / macOS)
# ==============================================================================

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

PROTO_SRC="./proto/agent_engine.proto"
OUT_CPP="./generated/cpp"
OUT_PY="./generated/python"
OUT_TS="./generated/ts"

mkdir -p "$OUT_CPP" "$OUT_PY" "$OUT_TS"

echo ">>> Compiling Protobufs from $PROTO_SRC..."

# 1. Python Target
if command -v python3 &> /dev/null && python3 -c "import grpc_tools.protoc" &> /dev/null; then
    echo "  [Python] Generating gRPC code with python3 -m grpc_tools.protoc..."
    python3 -m grpc_tools.protoc -I./proto --python_out="$OUT_PY" --grpc_python_out="$OUT_PY" "$PROTO_SRC"
elif command -v python &> /dev/null && python -c "import grpc_tools.protoc" &> /dev/null; then
    echo "  [Python] Generating gRPC code with python -m grpc_tools.protoc..."
    python -m grpc_tools.protoc -I./proto --python_out="$OUT_PY" --grpc_python_out="$OUT_PY" "$PROTO_SRC"
else
    echo "  [Python] Skipped (install grpcio-tools: pip install grpcio-tools)"
fi

# 2. C++ Target
if command -v protoc &> /dev/null; then
    echo "  [C++] Generating C++ code with protoc..."
    if command -v grpc_cpp_plugin &> /dev/null; then
        protoc -I./proto --cpp_out="$OUT_CPP" --grpc_out="$OUT_CPP" --plugin=protoc-gen-grpc="$(which grpc_cpp_plugin)" "$PROTO_SRC"
    else
        protoc -I./proto --cpp_out="$OUT_CPP" "$PROTO_SRC"
        echo "  [C++] Note: grpc_cpp_plugin not found, generated basic proto messages without RPC services."
    fi
else
    echo "  [C++] Skipped (install protobuf-compiler and libgrpc++-dev)"
fi

# 3. TypeScript Target
if [ -f "../core_platform/node_modules/.bin/protoc-gen-ts" ] && command -v protoc &> /dev/null; then
    echo "  [TypeScript] Generating TypeScript definitions..."
    protoc --plugin=protoc-gen-ts="../core_platform/node_modules/.bin/protoc-gen-ts" --ts_out="$OUT_TS" -I./proto "$PROTO_SRC"
else
    echo "  [TypeScript] Note: Core platform uses dynamic proto loading via @grpc/proto-loader, direct TS stubs optional."
fi

echo "Protobuf compilation process finished."
