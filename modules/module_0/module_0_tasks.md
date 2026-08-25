# Module 0: Foundation & Repository Initialization - Actionable Task Checklist

This document expands on the task breakdown provided in the `detailed_spec.md`, offering deep technical details and step-by-step instructions for executing the initialization of the Agentic Game Engine.

## Epic: Foundation Setup

### [ ] Task 0.1: Meta-Repo Creation
**Objective:** Establish the root repository that will orchestrate all submodules and overarching configurations.
- **Step 1:** Initialize the root directory as a git repository (`git init agentic-game-engine`).
- **Step 2:** Create a comprehensive `.gitignore` file covering C++, Python, TypeScript, Godot, and OS artifacts.
- **Step 3:** Create the root `README.md` detailing the multi-language architecture (TypeScript core platform, Godot C++/GDScript, Python AI services).
- **Step 4:** Add the project's open-source license file (`LICENSE` with Apache-2.0 text).
- **Step 5:** Commit the initial scaffolding to the `main` branch.

### [ ] Task 0.2: Fork and Submodule Godot
**Objective:** Integrate the Godot Engine into the meta-repo to allow deep custom agentic modifications while tracking upstream.
- **Step 1:** Configure `.gitmodules` for Godot Engine fork.
- **Step 2:** Target stable Godot 4.3 baseline.
- **Step 3:** Configure `agentic-dev` branch tracking and upstream sync automation.

### [ ] Task 0.3: Fork and Submodule OpenCode
**Objective:** Integrate the IDE layer (OpenCode/VSCodium) for developing in-editor agentic features.
- **Step 1:** Configure `.gitmodules` for OpenCode / VS Code fork.
- **Step 2:** Configure `agentic-dev` branch tracking and upstream sync automation.

### [ ] Task 0.4: Core Platform & AI Services Scaffold
**Objective:** Set up the TypeScript Core Platform desktop runtime orchestrator and Python AI/vision processing environment.
- **Step 1:** Setup `core_platform/` with Node.js/TypeScript (ESM, strict typecheck, process manager, Vitest).
- **Step 2:** Setup `ai_services/` with Python packaging (Pydantic, PIL, Pytest, Ruff, MyPy).
- **Step 3:** Provide comprehensive test suites for both platform orchestrator and AI vision analyzer.

### [ ] Task 0.5: IPC Bridge Scaffold & ADR 0001
**Objective:** Define communication protocols (gRPC/Protobuf) between Engine, Platform, and AI Services, and implement ADR 0001.
- **Step 1:** In `bridge/proto/`, define `agent_engine.proto` and `vision_service.proto`.
- **Step 2:** Create compilation scripts `bridge/compile_protos.sh` and `bridge/compile_protos.ps1`.
- **Step 3:** Pre-generate and commit stubs under `bridge/generated/` (TypeScript, Python, C++) per ADR 0001.
- **Step 4:** Pin compiler versions in `tools/protobuf/VERSION`.
- **Step 5:** Create `bridge/README.md` documenting authoritative rules.

### [ ] Task 0.6: CI/CD Initialization
**Objective:** Ensure code quality, generated code consistency, and build integrity across the meta-repo automatically.
- **Step 1:** Create `.github/workflows/ci-main.yml`.
- **Step 2:** Add Protobuf regeneration and drift check (`git diff --exit-code bridge/generated/` to fail CI if stubs drift).
- **Step 3:** Add Core Platform validation job (typecheck, build, test).
- **Step 4:** Add AI Services validation job (Ruff lint, MyPy typecheck, Pytest).

### [ ] Task 0.7: Upstream Sync Automation
**Objective:** Automate tracking upstream changes to minimize technical debt.
- **Step 1:** Create `scripts/sync_upstream.sh` (Bash) and `scripts/sync_upstream.ps1` (PowerShell).
- **Step 2:** Create `.github/workflows/sync-upstream.yml` scheduled cron workflow.

### [ ] Task 0.8: Developer Environment Definition
**Objective:** Provide a consistent development environment using DevContainers.
- **Step 1:** Create `.devcontainer/Dockerfile` with build-essential, clang, cmake, scons, python3.11, nodejs 20, and protobuf compiler.
- **Step 2:** Create `.devcontainer/devcontainer.json` with IDE extensions and automated `postCreateCommand`.

