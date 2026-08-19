# Module 11: Security, Conflict & Human-in-the-Loop Detailed Specification

## 1. Overview
The "Security, Conflict & Human-in-the-Loop" (SCHL) module governs the boundaries of agent autonomy within the Agentic Game Engine. As agents perform code generation, file manipulation, and system-level operations, this module ensures strict adherence to user-defined safety constraints, resolves conflicts gracefully, and manages sensitive telemetry and privacy modes.

## 2. Autonomy Policies
The engine supports three distinct autonomy policies that dictate how agents interact with the user and the system. These policies can be configured globally, per-project, or per-agent-role.

### 2.1 Assisted Mode
- **Description:** The most restrictive mode, designed for maximum safety and user control.
- **Agent Behavior:** Agents can read files, propose plans, and generate code snippets.
- **Execution Constraint:** Agents **cannot** execute terminal commands, install dependencies, or write to disk without explicit, step-by-step user confirmation.
- **Use Case:** Onboarding new users, handling highly sensitive codebases, or executing irreversible actions (e.g., destructive database migrations).

### 2.2 Balanced Mode (Default)
- **Description:** The recommended mode, balancing velocity with safety.
- **Agent Behavior:** Agents can read files, execute read-only or safe commands (e.g., linters, test suites), and write to non-critical files.
- **Execution Constraint:** Explicit user approval is required for:
  - Modifying critical files (e.g., `package.json`, build scripts, security configurations).
  - Executing commands with network or disk-write side effects (e.g., `npm install`, `rm -rf`).
  - Deploying infrastructure or interacting with external production APIs.
- **Use Case:** Standard day-to-day development and agentic pair programming.

### 2.3 Autonomous Mode
- **Description:** Unrestricted mode for maximum agent velocity.
- **Agent Behavior:** Agents have full read/write access and can execute arbitrary terminal commands within their sandboxed environment.
- **Execution Constraint:** Agents run continuously until the task is complete, an error occurs that they cannot resolve, or a predefined safety circuit breaker is tripped.
- **Use Case:** Overnight background tasks, massive refactoring jobs in isolated branches, and CI/CD agentic pipelines.

## 3. File Conflict Resolution
When multiple agents (or an agent and a human) modify the same file concurrently, the engine employs a structured conflict resolution process.

### 3.1 Agent Merges (Automated Resolution)
- **Detection:** The Engine tracks file modification timestamps and hashes. If an agent attempts to write to a file that has changed since the agent last read it, a conflict is flagged.
- **Resolution Strategy:**
  1. The agent is paused, and the latest file state is fetched.
  2. The agent is provided with a unified diff of the concurrent changes.
  3. The agent attempts an intelligent, semantic merge.
  4. If the semantic merge is trivial (non-overlapping line ranges), the write proceeds.
  5. If the merge is complex or involves overlapping logic, the resolution is escalated.

### 3.2 Human Review (Manual Resolution)
- **Escalation:** If an agent fails to resolve a conflict cleanly, or if the conflict involves critical system files, the task is suspended.
- **UI Presentation:** The human user is presented with a 3-way merge interface in the IDE.
- **Context Provided:** The interface displays the agent's intent, the conflicting change, and the specific lines in dispute.
- **Action:** The user manually resolves the conflict and approves the final file state, at which point the agent resumes execution.

## 4. Strict Task Cancellation Cleanup
When a user cancels a running agent task (or if the task crashes), the engine must leave the workspace in a stable, consistent state.

### 4.1 Procedure
1. **Interrupt Signal:** A cancellation signal (`SIGINT`/`SIGTERM`) is broadcasted to the agent process and all child processes (e.g., running shell commands).
2. **Process Termination:** All active subagents and shell processes spawned by the task are forcefully terminated if they do not gracefully exit within a 5-second grace period.
3. **File State Reversion:** Any partial file writes executed during the current "step" are rolled back to their pre-step state using the Engine's internal file-state snapshotting system.
4. **Temporary Artifact Cleanup:** Temporary files, scratch scripts, or intermediate caches created specifically for the aborted task are deleted.
5. **Log Finalization:** The task transcript is finalized with a `CANCELLED` status, logging the exact point of interruption.

## 5. Privacy Mode & Telemetry Management
Protecting user data and intellectual property is paramount. The SCHL module enforces strict privacy controls.

### 5.1 Privacy Mode
- **Definition:** A global toggle that completely disables the transmission of sensitive data to external AI models or telemetry servers.
- **Enforcement:**
  - When enabled, only local, open-weights models (running on-device) may be utilized.
  - API calls to proprietary cloud models (e.g., OpenAI, Anthropic, Google) are hard-blocked at the network layer within the engine.
- **Workspace Scoping:** Privacy mode can be enforced at the workspace level, overriding global settings to ensure sensitive projects remain air-gapped.

### 5.2 Telemetry Management
- **Data Collection:** By default, the engine collects anonymized usage metrics (e.g., task completion rates, error frequencies, tool usage statistics) to improve agent performance.
- **Opt-In/Opt-Out:** Users can explicitly opt out of all telemetry data collection.
- **Data Scrubbing:** Before any telemetry data leaves the machine, it undergoes a rigorous scrubbing process:
  - Removal of all absolute file paths.
  - Redaction of IP addresses, API keys, and credential patterns.
  - Masking of project-specific variables and code snippets.
- **Transparency:** The engine maintains a local, inspectable log (`telemetry_audit.log`) of all data packets queued for transmission, allowing users to audit exactly what information is being shared.

## 6. Security Sandboxing (Future Scope)
- **Containerization:** Running agent shell commands within isolated Docker containers to prevent host-system compromise.
- **Network Egress Filtering:** Restricting agents from making outbound network requests unless explicitly allowlisted.
