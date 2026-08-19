# IPC Bridge (gRPC & Protocol Buffers)

This directory defines the inter-process communication contracts connecting:
1. **Core Platform & Orchestrator (TypeScript / Node.js)**
2. **Game Engine Core (Godot C++ / GDScript)**
3. **Specialized AI & Vision Runtime (Python)**

---

## Directory Layout

- `proto/`: Source Protocol Buffer (`.proto`) schemas.
  - `agent_engine.proto`: Primary schema for entity state exchange and agent command dispatch.
- `generated/`: Output directory for generated stubs across languages.
  - `cpp/`: C++ header and source files for Godot C++ modules or GDExtensions.
  - `python/`: Python modules (`*_pb2.py`, `*_pb2_grpc.py`) for the AI Runtime.
  - `ts/`: Static TypeScript definitions (when not using dynamic `@grpc/proto-loader`).
- `compile_protos.sh`: Compilation script for Linux / macOS.
- `compile_protos.ps1`: Compilation script for Windows PowerShell.

---

## Compiling Protobufs

### Prerequisites
- **Python**: `pip install grpcio-tools protobuf`
- **C++**: `protoc` compiler + `grpc_cpp_plugin` (`apt-get install protobuf-compiler libgrpc++-dev protobuf-compiler-grpc` on Ubuntu / Debian)
- **Node.js**: `@grpc/proto-loader` (handles dynamic proto loading in `core_platform/`)

### Running Compilation
- **Linux/macOS:**
  ```bash
  ./bridge/compile_protos.sh
  ```
- **Windows (PowerShell):**
  ```powershell
  .\bridge\compile_protos.ps1
  ```
