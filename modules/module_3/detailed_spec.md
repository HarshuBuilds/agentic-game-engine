# Module 3: OpenCode Integration & Sandboxing - Detailed Specification

## 1. Overview
This document outlines the detailed specification for Module 3 of the Agentic Game Engine: OpenCode Integration & Sandboxing. This module is responsible for embedding the OpenCode agent runtime into the engine, managing its execution lifecycle, and securing the host system and game project through a robust, multi-tiered sandboxing environment. It also provides version control mechanisms (Git-based checkpoints) and AI undo functionality to ensure safety and recoverability during automated operations.

## 2. Architectural Decisions

### 2.1. OpenCode Runtime Embedding
*   **Decision:** Run the OpenCode agent runtime as a separate, isolated daemon process rather than embedding it directly within the engine's main process.
*   **Rationale:** Prevents fatal crashes in the AI runtime from taking down the entire engine. Allows for stricter OS-level resource limits (CPU/Memory) and clearer security boundaries.
*   **Communication Protocol:** gRPC over local Unix domain sockets (or Named Pipes on Windows) for high-performance, strongly-typed, bidirectional streaming between the Engine UI/Core and the OpenCode daemon.

### 2.2. Sandboxing Strategy
*   **Decision:** Implement an Application-level capability-based security model enforced by an interception layer on the daemon side, backed by OS-level containerization/sandboxing (e.g., lightweight namespaces/cgroups on Linux, AppContainer/Job Objects on Windows) where applicable.
*   **Rationale:** Granular control over file system access, network access, and command execution is critical. AI agents should operate strictly within defined boundaries to prevent malicious or accidental system damage.

### 2.3. State Management & Recoverability
*   **Decision:** Utilize an embedded, hidden Git repository (`.agentic_engine_vcs`) mapped to the project directory to handle state tracking for large AI operations.
*   **Rationale:** Git provides a robust, proven, and highly optimized mechanism for diffing, branching, and rolling back file system changes. It natively supports the "AI Undo" requirement.

## 3. The 5-Level Sandboxed Permission System

To provide flexible yet secure environments for the OpenCode agent, the system defines 5 distinct permission levels. The user can assign a level to the agent per session or per task.

### Level 1: Read-Only Observer
*   **File System:** Read access to the project directory only. No access to parent directories or system files.
*   **Execution:** No command execution allowed.
*   **Network:** No network access.
*   **Use Case:** Code analysis, debugging, generating documentation, explaining existing logic.

### Level 2: Restricted Developer (Default)
*   **File System:** Read access to the project directory. Write access *only* to specific designated output directories (e.g., `src/`, `assets/generated/`). Cannot modify engine configuration or build scripts.
*   **Execution:** Can execute specific, pre-approved engine commands (e.g., `engine run-tests`, `engine format-code`). Cannot execute arbitrary shell commands.
*   **Network:** No network access.
*   **Use Case:** Standard asset generation, writing new gameplay scripts, localized bug fixing.

### Level 3: Standard Developer
*   **File System:** Read/Write access to the entire project directory. Cannot escape the project directory.
*   **Execution:** Can execute standard development commands (e.g., compilers, linters, package managers) within the project directory. Restricted from running destructive system commands (e.g., `rm -rf /`, `format`).
*   **Network:** Outbound access to whitelisted domains only (e.g., package registries like npm, pip, github.com for cloning dependencies).
*   **Use Case:** Adding new dependencies, restructuring the project, running complex build pipelines.

### Level 4: Trusted Collaborator
*   **File System:** Read/Write access to the project directory and specified shared directories (e.g., a common asset library).
*   **Execution:** Can execute arbitrary shell commands within the context of the project.
*   **Network:** Unrestricted outbound network access.
*   **Use Case:** Integrating external APIs, downloading and processing external datasets, complex environment setup.

### Level 5: Unrestricted (System Admin)
*   **File System:** Full host file system access based on the user's OS permissions.
*   **Execution:** Unrestricted command execution.
*   **Network:** Unrestricted network access.
*   **Use Case:** Highly experimental tasks, modifying the engine itself, global tool installation. *Requires explicit, repeated user confirmation and presents severe security warnings.*

## 4. Git-Based Checkpoint System

For operations that modify multiple files or have a high risk of breaking the project, the engine utilizes an automated checkpoint system.

### 4.1. Triggering Checkpoints
*   **Pre-Operation Checkpoint:** Before an OpenCode agent begins a "Large Operation" (defined as any task that might touch > 3 files, run a build script, or when requested by the agent's planner), the Engine Core issues a command to create a checkpoint.
*   **Implementation:** The engine uses the hidden `.agentic_engine_vcs` Git repository. It performs a `git add -A` followed by a `git commit -m "Auto-Checkpoint: Pre-[Task Name]"`.

### 4.2. Mid-Operation Commits (Micro-commits)
*   As the agent progresses through its plan, it can issue `Checkpoint` API calls to the engine to save its progress. These are recorded as micro-commits on a temporary Git branch.

### 4.3. Post-Operation Resolution
*   **Success:** If the user approves the agent's work, the temporary branch is merged (squashed) into the main project state, and the checkpoint is finalized.
*   **Failure/Rejection:** If the operation fails or the user rejects the changes, the engine performs a `git reset --hard [Pre-Operation Checkpoint Hash]`, instantly restoring the project to its exact state before the task began.

## 5. AI Undo Mechanism

The AI Undo mechanism is a user-facing feature built on top of the Git Checkpoint system, designed to feel seamless and instantaneous.

### 5.1. The Undo Stack
*   The engine maintains an "AI Action Stack". Each action (e.g., "Generate Level Script", "Refactor Player Controller") is associated with a specific Git commit hash or a patch file.

### 5.2. Invoking Undo
*   When the user presses the "AI Undo" button (or uses a shortcut like Ctrl+Z immediately after an AI operation), the engine pops the top action off the stack.
*   **Execution:** The engine executes a `git revert` or `git reset` (depending on whether subsequent manual changes have been made) to undo the specific changes made by that AI action.
*   **Hot-Reload Integration:** The engine's hot-reload system is immediately notified of the file system changes, ensuring the game state running in the editor updates to reflect the undone state without requiring a restart.

### 5.3. Granular Undo
*   For complex operations containing micro-commits, the UI provides a "Timeline" view. The user can slide a playhead back in time, undoing the AI's steps one by one, allowing them to accept part of the AI's work while discarding the rest.

## 6. Exhaustive Task Breakdown for Implementation

### Phase 1: Foundation & Sandboxing
*   [ ] **Task 1.1:** Setup OpenCode daemon project and gRPC communication layer.
*   [ ] **Task 1.2:** Implement OS-level sandboxing profiles (Namespaces/Cgroups for Linux, Job Objects for Windows).
*   [ ] **Task 1.3:** Develop the Virtual File System (VFS) interceptor to enforce the 5-Level permission system for file access.
*   [ ] **Task 1.4:** Develop the Command Execution Interceptor to filter and block unauthorized shell commands.
*   [ ] **Task 1.5:** Develop the Network Access Controller to manage whitelisting and outbound traffic.

### Phase 2: Version Control & Checkpoints
*   [ ] **Task 2.1:** Integrate `libgit2` or a lightweight Git wrapper into the Engine Core.
*   [ ] **Task 2.2:** Implement hidden repository initialization (`.agentic_engine_vcs`) on project creation.
*   [ ] **Task 2.3:** Expose `CreateCheckpoint(name)` and `RestoreCheckpoint(hash)` APIs to the Engine Core.
*   [ ] **Task 2.4:** Wire up the "Pre-Operation Checkpoint" trigger before agent task execution.

### Phase 3: AI Undo & Editor Integration
*   [ ] **Task 3.1:** Implement the "AI Action Stack" data structure to map tasks to commit hashes.
*   [ ] **Task 3.2:** Develop the "AI Undo" command and bind it to the editor UI.
*   [ ] **Task 3.3:** Build the "Timeline" UI component for granular micro-commit undo.
*   [ ] **Task 3.4:** Ensure seamless integration between the Git restore process and the engine's asset hot-reloading system.
