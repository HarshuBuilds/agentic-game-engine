# Agentic Game Engine

> A modular, AI-first game engine architecture combining the power of the **Godot Engine**, a **TypeScript-based Desktop Platform & Orchestrator**, and a **Specialized AI/Vision Python Runtime**.

---

## 1. System Architecture

The Agentic Game Engine is architected as a desktop-first platform that seamlessly coordinates game execution, in-editor agentic intelligence, and local AI processing:

```
+-------------------------------------------------------------------------------+
|                       Agentic Game Engine Desktop Platform                    |
|                (TypeScript / Electron / OpenCode IDE Core)                    |
|   +--------------------------+   +----------------------------------------+   |
|   | Editor & Orchestration   |   | Terminals, Sandboxes & Asset Pipelines |   |
|   +--------------------------+   +----------------------------------------+   |
+-----------------------+-------------------------------+-----------------------+
                        |                               |
              IPC Bridge (gRPC/Proto)         Local Bridge (IPC/Socket)
                        |                               |
+-----------------------v-------+       +---------------v-----------------------+
|          Game Engine          |       |     Specialized AI Runtime            |
|       (Godot C++ / GDScript)  |       |     (Python 3.11+ / PyTorch / CV)     |
|   - Native GDExtensions (C++) |       |   - Vision Processing                 |
|   - Gameplay Logic (GDScript) |       |   - Local Model Inference             |
|   - High-performance renderer |       |   - Specialized Agent Pipelines       |
+-------------------------------+       +---------------------------------------+
```

### Technology Breakdown
- **Core Platform:** TypeScript (Desktop-first OpenCode / VS Code architecture for terminals, sandboxes, local project workspaces, and agent orchestration).
- **Game Engine Core:** Godot Engine (C++17) with GDExtension native performance hooks.
- **Game Code & Scripting:** GDScript for game loops, entities, and gameplay scripting.
- **Specialized AI / Vision Runtime:** Python 3.11+ for computer vision, local neural models, and heavy data workflows.
- **IPC Bridge:** High-throughput Protobuf & gRPC contracts bridging the engine, orchestrator, and AI processes.

---

## 2. Directory Structure

```text
agentic-game-engine/
├── .devcontainer/               # Containerized developer environment (Docker/VSCode)
├── .github/workflows/           # CI/CD and automated upstream synchronization
├── core_platform/               # TypeScript desktop-first platform & orchestrator
├── engine/                      # Submodule: Forked Godot Engine (C++17 / GDScript)
├── ide/                         # Submodule: Forked OpenCode / VS Code
├── agent_runtime/               # Specialized AI / Vision Python Runtime
├── bridge/                      # IPC Bridge definitions & Protobuf compilers
├── scripts/                     # Maintenance, build, and sync automation scripts
├── build_all.sh                 # Unified build script (Linux / macOS)
└── build_all.ps1                # Unified build script (Windows PowerShell)
```

---

## 3. Quick Start & Developer Setup

### Prerequisites
- **Git** (with Submodules support)
- **Node.js** >= 20.x & **npm** / **yarn** / **pnpm**
- **Python** >= 3.11
- **C++ Compiler** (GCC 11+, Clang 14+, or MSVC 2022) & **SCons** (for building Godot)
- **Protobuf Compiler** (`protoc`) with gRPC plugins

### Initialization
1. Clone the repository with submodules:
   ```bash
   git clone --recursive <repository-url>
   cd agentic-game-engine
   ```
2. If already cloned without submodules:
   ```bash
   git submodule update --init --recursive
   ```
3. Compile Protobuf IPC contracts:
   - **Linux / macOS:** `./bridge/compile_protos.sh`
   - **Windows (PowerShell):** `.\bridge\compile_protos.ps1`
4. Setup and run components:
   - **Core Platform:** `cd core_platform && npm install && npm run build`
   - **AI Runtime:** `cd agent_runtime && pip install -e .` (or `poetry install`)

---

## 4. Submodule & Upstream Tracking Strategy

The meta-repository tracks two main upstream forks:
- `engine/` -> Godot Engine
- `ide/` -> OpenCode / VS Code

Each fork maintains:
- `main`: Mirrors stable upstream releases.
- `upstream-tracking`: Automated sync target from upstream `master`/`main`.
- `agentic-dev`: Active development branch with agentic modifications demarcated with `// AGENTIC_ENGINE_MOD` tags.

To sync upstream updates locally:
- **Linux/macOS:** `./scripts/sync_upstream.sh`
- **Windows:** `.\scripts\sync_upstream.ps1`
