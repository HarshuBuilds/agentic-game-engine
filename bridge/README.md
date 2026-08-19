# IPC Bridge & Protocol Buffer Contracts

This directory contains the authoritative Protocol Buffer (`.proto`) interface definitions governing cross-process communication between the **Core Platform (TypeScript)**, the **Godot Engine (C++ / GDScript)**, and **Specialized AI / Vision Services (Python)**.

---

## Authoritative Rules (ADR 0001)

1. **Single Source of Truth**: The `.proto` files in `proto/` are the authoritative definition of all IPC contracts.
2. **Do Not Manually Edit Stubs**: Files under `generated/` are machine-generated. Never modify them manually.
3. **Commit Generated Code**: Generated stubs are committed into Git to allow fresh checkouts to build immediately without requiring local protoc toolchains.
4. **Synchronous Updates**: Any modification to `proto/*.proto` MUST be accompanied by regenerating the stubs in `generated/` and committing them in the same PR/commit.
5. **CI Drift Verification**: CI executes protobuf compilation and runs `git diff --exit-code bridge/generated/`. If any discrepancy exists, CI fails.

---

## Directory Layout

```
bridge/
├── proto/
│   ├── agent_engine.proto      # Contracts for Engine orchestration, scenes, & telemetry
│   └── vision_service.proto    # Contracts for Python vision/AI processing service
├── generated/
│   ├── ts/                     # Generated TypeScript types & stubs
│   ├── python/                 # Generated Python grpc & pb2 modules
│   └── cpp/                    # Generated C++ header & source files
├── compile_protos.sh           # Bash compilation script (Linux/macOS)
├── compile_protos.ps1          # PowerShell compilation script (Windows)
└── README.md
```

---

## Regenerating Stubs

### Prerequisites
- Python `grpc_tools`: `pip install grpcio-tools protobuf`
- Protocol Buffers Compiler (`protoc`) with C++ and TypeScript plugins (e.g. `ts-proto` via `npm`).

### Execution

**On Linux / macOS:**
```bash
./bridge/compile_protos.sh
```

**On Windows (PowerShell):**
```powershell
.\bridge\compile_protos.ps1
```
