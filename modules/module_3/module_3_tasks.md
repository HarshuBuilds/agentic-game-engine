# Module 3: OpenCode Integration & Sandboxing - Execution Checklist

This document expands the architectural spec into a highly detailed, step-by-step actionable checklist with deep technical details for execution.

## Phase 1: Foundation & Sandboxing

### Task 1.1: Setup OpenCode daemon project and gRPC communication layer
- [ ] **1.1.1** Initialize a separate daemon project workspace for the OpenCode agent runtime to ensure process isolation.
- [ ] **1.1.2** Define Protobuf (`.proto`) schemas for bidirectional streaming communication between Engine Core and OpenCode daemon.
  - Define message types for FileIO, Command Execution, Network Requests, and Status Updates.
- [ ] **1.1.3** Implement the gRPC/IPC server within the OpenCode daemon and the corresponding IPC client in the Engine Core.
- [ ] **1.1.4** Configure the transport layer to use Unix Domain Sockets (Linux/macOS) or Named Pipes (Windows) / TCP for low-latency IPC.
- [ ] **1.1.5** Implement daemon lifecycle management (start, monitor, kill, restart) within the Engine Core.

### Task 1.2: Implement OS-level sandboxing profiles
- [ ] **1.2.1** Abstract sandboxing interfaces to support cross-platform implementations.
- [ ] **1.2.2** **Linux:** Implement sandboxing utilizing Namespaces (PID, Mount, Network, UTS, IPC) and Cgroups (for CPU/Memory limiting).
- [ ] **1.2.3** **Windows:** Implement sandboxing utilizing Windows Job Objects to constrain process limits and AppContainer/Restricted Tokens for isolation.
- [ ] **1.2.4** Ensure the daemon drops root/admin privileges upon initialization and runs as a restricted user entity.

### Task 1.3: Develop the Virtual File System (VFS) interceptor
- [ ] **1.3.1** Implement a VFS middleware layer within the daemon that intercepts all file system API calls from the agent runtime.
- [ ] **1.3.2** Encode the 5-Level permission system (Read-Only Observer, Restricted Developer, Standard Developer, Trusted Collaborator, System Admin) into access control lists.
- [ ] **1.3.3** Map internal path requests to physical host paths securely, preventing directory traversal attacks (`../`).
- [ ] **1.3.4** Create unit tests verifying read/write permissions for each of the 5 levels across various directory structures.

### Task 1.4: Develop the Command Execution Interceptor
- [ ] **1.4.1** Wrap all agent `exec` or spawn calls within an interception layer.
- [ ] **1.4.2** Create predefined allowlists for commands based on the active Sandboxing Level (e.g., Level 2 allows only specific `engine` subcommands).
- [ ] **1.4.3** Implement argument parsing and validation to prevent injection attacks (e.g., stopping `engine build; rm -rf /`).
- [ ] **1.4.4** Enforce strict timeout mechanisms on executed commands to prevent agent halting due to infinite loops.

### Task 1.5: Develop the Network Access Controller
- [ ] **1.5.1** Intercept outgoing network requests from the agent runtime.
- [ ] **1.5.2** Implement DNS whitelisting (e.g., allowing `github.com`, `npmjs.com`, `pypi.org` for Level 3).
- [ ] **1.5.3** Integrate with OS-level firewalls (e.g., `iptables`/`nftables` on Linux, Windows Firewall) if deeper packet-level restriction is required, or handle via HTTP proxy interception.
- [ ] **1.5.4** Block all inbound connections to the agent sandbox.

## Phase 2: Version Control & Checkpoints

### Task 2.1: Integrate Git wrapping into Engine Core
- [ ] **2.1.1** Link `libgit2` (or utilize a robust CLI wrapper) into the Engine Core.
- [ ] **2.1.2** Build a high-level `VCSManager` class abstraction for creating repositories, committing, branching, and resetting.

### Task 2.2: Implement hidden repository initialization
- [ ] **2.2.1** Modify project creation scripts to run `git init` into a `.agentic_engine_vcs` directory.
- [ ] **2.2.2** Configure `.gitignore` rules specific to this internal repo to avoid tracking build artifacts or large binaries.
- [ ] **2.2.3** Ensure this repository is hidden from the user and from the standard project VCS (e.g., adding `.agentic_engine_vcs` to the project's root `.gitignore`).

### Task 2.3: Expose Checkpoint APIs
- [ ] **2.3.1** Implement `CreateCheckpoint(checkpointName)` which performs `git add -A` and `git commit -m "Auto-Checkpoint: [checkpointName]"`.
- [ ] **2.3.2** Implement `RestoreCheckpoint(commitHash)` which executes `git reset --hard [commitHash]` and `git clean -fd`.
- [ ] **2.3.3** Expose these APIs to the planner/agent orchestration layer via the gRPC/REST interface.

### Task 2.4: Wire up the "Pre-Operation Checkpoint" trigger
- [ ] **2.4.1** Hook into the engine's Task Dispatcher to identify "Large Operations" (modifying >3 files or running build scripts).
- [ ] **2.4.2** Execute `CreateCheckpoint` synchronously before the OpenCode daemon begins the task.
- [ ] **2.4.3** Implement logic to create a temporary branch for agent micro-commits during task execution.
- [ ] **2.4.4** Implement branch merging (squash commit) upon user approval, or branch deletion and hard reset upon user rejection.

## Phase 3: AI Undo & Editor Integration

### Task 3.1: Implement the "AI Action Stack"
- [ ] **3.1.1** Create a persistent data structure (`AIActionStack`) mapping user-facing actions to their corresponding Git commit hashes/branches.
- [ ] **3.1.2** Serialize this stack to disk (e.g., inside `.agentic_engine_vcs/action_stack.json`) to survive engine restarts.

### Task 3.2: Develop the "AI Undo" command
- [ ] **3.2.1** Implement the logic to pop the top action from the `AIActionStack`.
- [ ] **3.2.2** Determine whether to use `git revert` (if subsequent manual changes exist) or `git reset` (if no manual changes) to undo the action.
- [ ] **3.2.3** Bind this logic to a UI button in the Editor and a global keyboard shortcut (e.g., Ctrl+Z hook after AI operations).

### Task 3.3: Build the "Timeline" UI component
- [ ] **3.3.1** Design and build a visual timeline scrubber widget in the Editor UI.
- [ ] **3.3.2** Populate the timeline with agent micro-commits fetched from the active agent branch.
- [ ] **3.3.3** Connect the playhead movement to `git checkout [micro_commit_hash]` to preview the granular undo steps dynamically.

### Task 3.4: Ensure seamless hot-reloading integration
- [ ] **3.4.1** Integrate the `VCSManager` with the engine's FileSystem Watcher.
- [ ] **3.4.2** Broadcast file change events (`FileModified`, `FileAdded`, `FileDeleted`) immediately after a `git reset` or `git revert` operation finishes.
- [ ] **3.4.3** Verify that affected assets, scripts, and level data in the active scene reload gracefully without requiring an editor restart.
