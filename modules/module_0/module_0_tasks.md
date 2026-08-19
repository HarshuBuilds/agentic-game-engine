# Module 0: Foundation & Repository Initialization - Actionable Task Checklist

This document expands on the task breakdown provided in the `detailed_spec.md`, offering deep technical details and step-by-step instructions for executing the initialization of the Agentic Game Engine.

## Epic: Foundation Setup

### [x] Task 0.1: Meta-Repo Creation
**Objective:** Establish the root repository that will orchestrate all submodules and overarching configurations.
- **Step 1:** Initialize the root directory as a git repository (`git init agentic-game-engine`).
- **Step 2:** Create a comprehensive `.gitignore` file.
  - Include rules for C++ build artifacts (`*.o`, `*.obj`, `.sconsign.dblite`, `bin/`).
  - Include rules for Python (`__pycache__/`, `*.pyc`, `.venv/`, `.pytest_cache/`, `.mypy_cache/`, `.ruff_cache/`).
  - Include rules for Node.js (`node_modules/`, `dist/`).
  - Include OS-specific files (`.DS_Store`, `Thumbs.db`).
  - Include IDE specific files (`.vscode/` (unless sharing workspace settings), `.idea/`).
- **Step 3:** Create the root `README.md`.
  - Outline the project vision (Agentic Game Engine).
  - Detail the high-level architecture (Godot Engine + Python Runtime + OpenCode IDE).
  - Provide quick-start instructions for developers.
- **Step 4:** Add the project's open-source license file (e.g., `LICENSE` with MIT or Apache 2.0 text).
- **Step 5:** Commit the initial scaffolding to the `main` branch.

### [x] Task 0.2: Fork and Submodule Godot
**Objective:** Integrate the Godot Engine into the meta-repo to allow deep custom agentic modifications while tracking upstream.
- **Step 1:** Navigate to [Godot Engine on GitHub](https://github.com/godotengine/godot) and fork it to your organization's namespace.
- **Step 2:** In the meta-repo root, run `git submodule add <your-fork-url> engine/`.
- **Step 3:** Initialize and fetch the submodule: `git submodule update --init --recursive`.
- **Step 4:** Navigate to the `engine/` directory.
- **Step 5:** Add the official Godot repository as the upstream remote: `git remote add upstream https://github.com/godotengine/godot.git`.
- **Step 6:** Fetch upstream tags and checkout the target stable baseline (e.g., Godot 4.3).
- **Step 7:** Create the custom development branch: `git checkout -b agentic-dev`.
- **Step 8:** Push the `agentic-dev` branch to your fork.
- **Step 9:** Return to the meta-repo root and commit the `.gitmodules` and `engine/` submodule state.

### [x] Task 0.3: Fork and Submodule OpenCode
**Objective:** Integrate the IDE layer (OpenCode/VSCodium) for developing in-editor agentic features.
- **Step 1:** Navigate to the OpenCode (or VSCodium/VSCode) repository and fork it to your organization.
- **Step 2:** In the meta-repo root, run `git submodule add <your-fork-url> ide/`.
- **Step 3:** Initialize and fetch the submodule: `git submodule update --init --recursive`.
- **Step 4:** Navigate to the `ide/` directory.
- **Step 5:** Add the official repository as the upstream remote: `git remote add upstream <official-repo-url>`.
- **Step 6:** Checkout the stable baseline branch.
- **Step 7:** Create the custom development branch: `git checkout -b agentic-dev`.
- **Step 8:** Push the `agentic-dev` branch to your fork.
- **Step 9:** Return to the meta-repo root and commit the `ide/` submodule state.

### [x] Task 0.4: Agent Runtime Scaffold
**Objective:** Set up the Python environment that will host the AI agents and orchestrator.
- **Step 1:** Ensure Python 3.11+ and [Poetry](https://python-poetry.org/) are installed on the host system.
- **Step 2:** In the meta-repo root, initialize the project: `poetry new agent_runtime`.
- **Step 3:** Navigate to `agent_runtime/`.
- **Step 4:** Update `pyproject.toml` with project metadata and essential dependencies:
  - Add main dependencies: `poetry add grpcio protobuf pydantic`.
  - Add development dependencies: `poetry add -G dev ruff mypy pytest pytest-asyncio`.
- **Step 5:** Configure linters in `pyproject.toml` (or `ruff.toml`).
  - Set target Python version to 3.11.
  - Configure Ruff to sort imports and enforce standard PEP8 rules.
  - Configure MyPy for strict typing (`strict = true`).
- **Step 6:** Scaffold the entry point: Create `src/agent_runtime/main.py` with a basic `if __name__ == "__main__":` block.
- **Step 7:** Scaffold a basic test: Create `tests/test_main.py` with a dummy test to ensure `pytest` runs correctly.
- **Step 8:** Commit the `agent_runtime` directory setup to the meta-repo.

### [x] Task 0.5: IPC Bridge Scaffold
**Objective:** Define the communication protocols (gRPC/Protobuf) between the Engine and Runtime, and automate code generation.
- **Step 1:** In the meta-repo root, create the bridge directory structure:
  - `mkdir -p bridge/proto bridge/generated/python bridge/generated/cpp bridge/generated/ts`
- **Step 2:** Create `bridge/proto/agent_engine.proto`.
  - Copy the exact Protobuf schema defined in section 6.1 of `detailed_spec.md`.
- **Step 3:** Create compilation scripts for cross-language generation.
  - Create `bridge/compile_protos.sh` (make it executable: `chmod +x bridge/compile_protos.sh`).
  - **Python generation:**
    ```bash
    python -m grpc_tools.protoc -I./proto --python_out=./generated/python --grpc_python_out=./generated/python ./proto/agent_engine.proto
    ```
  - **C++ generation:**
    ```bash
    protoc -I./proto --cpp_out=./generated/cpp --grpc_out=./generated/cpp --plugin=protoc-gen-grpc=$(which grpc_cpp_plugin) ./proto/agent_engine.proto
    ```
  - **TypeScript generation:** (Requires setting up an npm package inside `bridge/` with `ts-proto` or `grpc-web`).
- **Step 4:** Create a `bridge/README.md` documenting prerequisite system packages (`protobuf-compiler`, `grpcio-tools`, etc.) needed to run the scripts.
- **Step 5:** Add `bridge/generated/` to `.gitignore` if the strategy is to generate on build, OR commit the generated code. (Decision: Recommend committing generated code initially to simplify developer onboarding, updating it via CI).
- **Step 6:** Commit the `bridge/` structure and proto definitions.

### [x] Task 0.6: CI/CD Initialization
**Objective:** Ensure code quality and build integrity across the meta-repo automatically.
- **Step 1:** Create GitHub Actions directory: `mkdir -p .github/workflows`.
- **Step 2:** Create `ci-main.yml`.
- **Step 3:** Configure the Checkout step to pull submodules:
  ```yaml
  - uses: actions/checkout@v4
    with:
      submodules: recursive
  ```
- **Step 4:** Add Agent Runtime validation job:
  - Setup Python 3.11.
  - Install Poetry and dependencies.
  - Run formatting checks: `poetry run ruff format --check .`
  - Run linter checks: `poetry run ruff check .`
  - Run type checks: `poetry run mypy .`
  - Run tests: `poetry run pytest`
- **Step 5:** Add Engine build validation job (sanity check):
  - Setup C++ toolchain (GCC/Clang) and SCons.
  - Navigate to `engine/`.
  - Run a basic Godot compile target to verify the submodule compiles (e.g., `scons platform=linuxbsd target=editor -j2`).
- **Step 6:** Commit the CI workflows.

### [x] Task 0.7: Upstream Sync Automation
**Objective:** Automate the process of tracking upstream changes to minimize technical debt.
- **Step 1:** Create a scripts directory: `mkdir scripts` in the meta-repo root.
- **Step 2:** Create `scripts/sync_upstream.sh`.
  - Add commands to navigate to `engine/`, fetch `upstream`, switch to `upstream-tracking`, merge `upstream/master`, and push.
  - Add commands to navigate to `ide/`, fetch `upstream`, switch to `upstream-tracking`, merge `upstream/main`, and push.
- **Step 3:** Create `.github/workflows/sync-upstream.yml`.
  - Use a `schedule` trigger (cron) to run weekly.
  - Execute `scripts/sync_upstream.sh` (with appropriate Git PAT permissions).
  - Optionally, use `gh repo pr create` to automatically open a Pull Request from `upstream-tracking` into `agentic-dev` for review.
- **Step 4:** Commit the scripts and workflow.

### [x] Task 0.8: Developer Environment Definition
**Objective:** Provide a consistent, containerized development environment using DevContainers.
- **Step 1:** Create the `.devcontainer` folder in the meta-repo root.
- **Step 2:** Create `.devcontainer/Dockerfile`.
  - Start from an Ubuntu base image (e.g., `mcr.microsoft.com/devcontainers/base:ubuntu-22.04`).
  - Install system dependencies via `apt-get`: `build-essential`, `cmake`, `python3.11`, `python3-pip`, `curl`, `git`, `protobuf-compiler`, `libgrpc++-dev`, `protobuf-compiler-grpc`, `nodejs`, `npm`.
  - Install Python globals: `pip install scons poetry`.
- **Step 3:** Create `.devcontainer/devcontainer.json`.
  - Reference the created Dockerfile.
  - Define VS Code extensions required for the project: `ms-python.python`, `charliermarsh.ruff`, `ms-vscode.cpptools`, `zxh404.vscode-proto3`.
  - Set `postCreateCommand`: `git submodule update --init --recursive && cd agent_runtime && poetry install`.
- **Step 4:** Test the DevContainer locally using VS Code's "Reopen in Container" feature.
- **Step 5:** Commit the DevContainer configuration.
