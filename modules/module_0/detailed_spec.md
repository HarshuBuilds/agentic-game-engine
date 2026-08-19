# Module 0: Foundation & Repository Initialization Detailed Specification

## 1. Overview
This document outlines the foundational setup and repository initialization for the Agentic Game Engine. This module establishes the core architecture, source control strategy, tech stack, and structural conventions required to build a highly modular, AI-first game engine by augmenting existing robust open-source projects.

## 2. Architectural Decisions & Tech Stack

### 2.1 Tech Stack
- **Game Engine Core:** Godot Engine (C++17)
- **Agentic Runtime / AI Orchestration:** Python 3.11+
- **IDE / Editor Enhancements:** OpenCode / VS Code architecture (TypeScript / Node.js)
- **Build System:** SCons (for Godot), CMake (for C++ extensions), npm/yarn (for TypeScript), poetry/pip (for Python).
- **Communication Layer:** gRPC / WebSocket for IPC between the Agentic Runtime (Python) and the Game Engine (C++ / GDScript).

### 2.2 Architectural Decisions
- **Forking Strategy:** We will fork both the Godot Engine and OpenCode (or an equivalent open-source VS Code fork). This allows deep integration of agentic features while retaining the ability to pull upstream updates.
- **Microservices-inspired Agent Architecture:** AI agents will run in a separate process (Python-based Agentic Runtime) to prevent blocking the game loop, communicating with the Godot engine via a high-performance IPC bridge.
- **Monorepo vs Polyrepo:** A Polyrepo structure with a unifying meta-repository (using Git submodules) will be used to manage the forks and custom components independently.

## 3. Core Repositories & Directory Structure

### 3.1 Meta-Repository Structure
The meta-repository orchestrates the different components.

```text
agentic-game-engine/
├── .gitmodules
├── README.md
├── build_all.sh                 # Unified build script
├── engine/                      # Git submodule: Forked Godot Engine
├── ide/                         # Git submodule: Forked OpenCode/VS Code
├── agent_runtime/               # Python-based Agentic runtime and orchestration
│   ├── pyproject.toml
│   ├── src/
│   └── tests/
├── bridge/                      # IPC Bridge definitions (gRPC Protobufs, etc.)
│   ├── proto/
│   └── generated/
└── docs/                        # Architectural and module documentation
```

## 4. Upstream Update Strategy

To maintain compatibility with upstream changes while preserving our deep integrations, we will employ a robust upstream update strategy.

### 4.1 Upstream Tracking
- Both `engine` (Godot) and `ide` (OpenCode) forks will maintain an `upstream` remote.
- The `main` branch of our forks will track the stable releases of upstream.
- Active development occurs on `agentic-dev` branches.

### 4.2 Merge & Rebase Procedures
- **Regular Syncs:** Bi-weekly fetches from upstream `master`/`main` to a tracking branch (`upstream-tracking`).
- **Integration Branch:** Changes from `upstream-tracking` are merged into an `integration` branch. CI pipelines will run comprehensive automated tests to detect merge conflicts and regressions.
- **Conflict Resolution:** Modular design of our C++ modifications (e.g., using Godot Modules or GDExtension where possible, and clearly demarcated core patches) will minimize merge conflicts. Core patches should be documented using standard patch files or heavily commented with `// AGENTIC_ENGINE_MOD` tags.
- **Stabilization:** Once `integration` passes all checks, it is merged into `agentic-dev`.

## 5. Procedures & Initialization

### 5.1 Repository Initialization Procedure
1. Create the meta-repository.
2. Fork Godot Engine and OpenCode repositories on the organizational Git hosting.
3. Add forks as submodules to the meta-repository.
4. Initialize the `agent_runtime` directory with a standard Python project template (e.g., using Poetry).
5. Initialize the `bridge` directory with base Protobuf configurations.

### 5.2 Build Environment Setup
- Define a `Dockerfile` or `devcontainer` that encapsulates all dependencies (C++ compilers, Python, Node.js, SCons).
- Document setup instructions for Windows, macOS, and Linux in the root `README.md`.

## 6. Data Structures & API Contracts

### 6.1 IPC Bridge Contract (gRPC / Protobuf)
Initial definition of the bridge between the Agent Runtime and the Engine.

```protobuf
syntax = "proto3";
package agentic_bridge;

// Represents a command sent from the Agent to the Engine
message AgentCommand {
  string command_id = 1;
  string action_type = 2; // e.g., "SPAWN_ENTITY", "MODIFY_SCENE"
  bytes payload = 3;      // JSON or binary payload depending on action
}

// Represents engine state sent to the Agent
message EngineState {
  double timestamp = 1;
  repeated EntityState entities = 2;
}

message EntityState {
  uint32 entity_id = 1;
  string type = 2;
  float x = 3;
  float y = 4;
  float z = 5;
}

// Define the RPC service
service AgentOrchestrator {
  rpc SendCommand (AgentCommand) returns (EngineState);
}
```

## 7. Exhaustive Task Breakdown

### Epic: Foundation Setup
- [x] **Task 0.1: Meta-Repo Creation**
  - Initialize root repository `agentic-game-engine`.
  - Setup `.gitignore`, `README.md`, and license files.
- [x] **Task 0.2: Fork and Submodule Godot**
  - Fork Godot Engine and add submodule configuration to `.gitmodules`.
  - Configure `agentic-dev` branch tracking.
- [x] **Task 0.3: Fork and Submodule OpenCode**
  - Fork OpenCode and add submodule configuration to `.gitmodules`.
  - Configure `agentic-dev` branch tracking.
- [x] **Task 0.4: Core Platform & AI Services Scaffold**
  - Initialize `core_platform/` in TypeScript (Node/ESM, strict typecheck, Vitest).
  - Initialize `ai_services/` in Python with linting (Ruff, MyPy) and testing (PyTest).
- [x] **Task 0.5: IPC Bridge Scaffold & ADR 0001**
  - Create `bridge/` directory with `agent_engine.proto` and `vision_service.proto`.
  - Provide cross-platform compilation scripts (`compile_protos.sh`, `compile_protos.ps1`).
  - Pre-generate and commit stubs in `bridge/generated/` per ADR 0001.
- [x] **Task 0.6: CI/CD Initialization**
  - Setup GitHub Actions `.github/workflows/ci-main.yml` with submodule validation, proto drift detection, and TypeScript/Python tests.
- [x] **Task 0.7: Upstream Sync Automation**
  - Create `scripts/sync_upstream.sh` / `.ps1` and `.github/workflows/sync-upstream.yml` to automate upstream tracking.
- [x] **Task 0.8: Developer Environment Definition**
  - Create `.devcontainer/Dockerfile` and `devcontainer.json` installing SCons, CMake, Python 3.11+, Node.js 20, and Protobuf compiler.

