# Agentic Game Engine

> **Next-Generation, AI-Native Game Engine Platform**
> Combining high-speed TypeScript desktop orchestration, native Godot engine performance (C++ & GDScript), and Python-powered specialized AI & computer vision pipelines.

---

## Architecture Overview

The Agentic Game Engine is built on a modular, desktop-first polyrepo/meta-repo architecture:

```
agentic-game-engine/
├── core_platform/               # TypeScript Desktop Runtime & Agent Orchestrator
│   ├── src/                     # Process orchestration, tool systems, IPC client
│   └── tests/                   # Vitest unit & integration tests
├── engine/                      # Submodule: Godot Engine fork (C++17 & GDScript)
├── ide/                         # Submodule: OpenCode / VS Code editor fork
├── ai_services/                 # Python Specialized AI & Vision Processing
│   ├── src/ai_services/         # Frame analysis, computer vision, local ML workers
│   └── tests/                   # Pytest test suite
├── bridge/                      # Inter-Process Communication (IPC) Bridge
│   ├── proto/                   # Authoritative Protocol Buffer schemas
│   └── generated/               # Pre-compiled protobuf stubs (TS, C++, Python)
├── tools/                       # Pinned tooling versions & generator configs
│   └── protobuf/VERSION         # Pinned protoc and plugin versions
├── scripts/                     # Automation scripts (upstream syncing, etc.)
├── docs/                        # Architecture Decision Records (ADRs) & specs
├── .devcontainer/               # Full containerized developer environment
└── .github/workflows/           # CI/CD and automated upstream tracking
```

### Technology Distribution

| Layer | Language / Tech | Primary Responsibilities |
|---|---|---|
| **Core Platform** | TypeScript / Node.js | Desktop Shell UI, Agent Orchestration, OpenCode & Sandbox process management, Tool execution |
| **Game Logic** | GDScript | High agent readability, dynamic script loading, rapid gameplay iteration |
| **Engine Core & Native Bridge** | C++17 / GDExtension | Godot engine modifications, zero-overhead memory inspection, fast frame capture |
| **Specialized AI / Vision** | Python 3.11+ | Computer vision frame analysis, local neural asset generation, visual QA assertions |
| **IPC Bridge** | gRPC / Protocol Buffers | Strongly-typed, cross-process contracts between Platform, Engine, and AI Services |

---

## Architectural Decision Records (ADRs)

- [ADR 0001: Protobuf Generated Code Strategy](docs/adr/0001-protobuf-generated-code-strategy.md) — Authoritative `.proto` schema management, committed generated stubs, pinned compiler versions, and CI verification.

---

## Prerequisites

- **Node.js**: v20.x or v22.x+
- **Python**: v3.11+ (with `pip` and optionally `poetry`)
- **Git**: v2.40+ (with submodule support)
- **C++ Build Tools** *(for compiling Godot/GDExtension)*: GCC 12+, Clang, or MSVC + SCons & CMake

---

## Quick Start

### 1. Clone with Submodules
```bash
git clone --recursive <repository-url>
cd agentic-game-engine
```

### 2. Unified Build & Setup
Run the unified build script to verify toolchains, regenerate protobufs, install dependencies, and run tests:

**Linux / macOS:**
```bash
./build_all.sh
```

**Windows (PowerShell):**
```powershell
.\build_all.ps1
```

### 3. Running Core Platform
```bash
cd core_platform
npm install
npm run build
npm start
```

### 4. Running AI & Vision Services
```bash
cd ai_services
python -m venv .venv
# On Windows: .venv\Scripts\activate
# On Linux/macOS: source .venv/bin/activate
pip install -e .
python -m ai_services.main
```

---

## Upstream Synchronization

We maintain forks of upstream projects (`Godot Engine` and `OpenCode`) to preserve native features while continuously pulling upstream updates into `upstream-tracking` branches.

To sync upstream changes:
```bash
# Linux / macOS
./scripts/sync_upstream.sh

# Windows
.\scripts\sync_upstream.ps1
```

---

## License

This project is licensed under the [Apache-2.0 License](LICENSE).
