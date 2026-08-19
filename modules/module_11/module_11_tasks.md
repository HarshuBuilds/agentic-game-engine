# Module 11: Security, Conflict & Human-in-the-Loop - Actionable Checklist

This document breaks down the "Security, Conflict & Human-in-the-Loop" (SCHL) module specification into a highly detailed, actionable checklist for execution.

## 1. Autonomy Policies Implementation

*   [ ] **1.1 Configuration Management**
    *   [ ] Define a JSON/YAML schema for autonomy policy configuration.
    *   [ ] Implement a configuration loader that cascades settings: Global -> Per-Project -> Per-Agent-Role.
    *   [ ] Create a context object passed to all agent tools reflecting the current effective policy.

*   [ ] **1.2 Assisted Mode Enforcement**
    *   [ ] Create an interception layer in the `run_command` tool.
    *   [ ] If mode is `Assisted`, intercept ALL `run_command` attempts.
    *   [ ] Create an interception layer in the `write_to_file` and `replace_file_content` tools.
    *   [ ] If mode is `Assisted`, intercept ALL file modification attempts.
    *   [ ] Implement an interactive prompt mechanism (via IDE or CLI) to request explicit user confirmation for intercepted actions.
    *   [ ] Record user approval/denial in the agent's transcript.

*   [ ] **1.3 Balanced Mode (Default) Enforcement**
    *   [ ] Define a list of "critical files" (e.g., `package.json`, `.env`, `Dockerfile`, `docker-compose.yml`, GitHub workflows).
    *   [ ] Define regex patterns for "unsafe commands" (e.g., `npm install`, `yarn add`, `rm -rf`, `curl`, `wget`, `terraform apply`).
    *   [ ] In the file modification tools, require explicit user approval if the target file matches the critical files list.
    *   [ ] In the `run_command` tool, require explicit user approval if the command matches the unsafe commands regex.
    *   [ ] Allow read-only commands (e.g., `cat`, `ls`, `npm test`, `eslint`) and writes to non-critical source code files to proceed without prompting.

*   [ ] **1.4 Autonomous Mode Implementation**
    *   [ ] Implement the execution loop for Autonomous mode, allowing unbounded tool calls until task completion.
    *   [ ] Design and implement safety circuit breakers:
        *   [ ] Maximum consecutive tool call errors before suspending.
        *   [ ] Maximum task duration/timeout.
        *   [ ] Infinite loop detection (e.g., agent repeatedly executing the same failed command).
    *   [ ] Ensure proper error bubbling so fatal errors stop the loop.

## 2. File Conflict Resolution System

*   [ ] **2.1 Concurrent Modification Detection**
    *   [ ] Implement a "File Access Tracker" singleton or service.
    *   [ ] When an agent reads a file, record its SHA-256 hash and `mtime` in the tracker, associated with the agent's task ID.
    *   [ ] Prior to executing any file write, re-check the target file's hash and `mtime`.
    *   [ ] Flag a conflict if the current hash/mtime differs from the tracked hash/mtime.

*   [ ] **2.2 Automated Agent Merges**
    *   [ ] Upon conflict detection, pause the current agent's execution thread.
    *   [ ] Fetch the latest content of the file from disk.
    *   [ ] Generate a unified diff between the agent's intended changes and the current file state on disk.
    *   [ ] Provide the unified diff back to the agent as a high-priority system message.
    *   [ ] Implement logic allowing the agent to attempt a semantic merge. If the agent's edits target line numbers that haven't changed (non-overlapping), automatically apply the merge.

*   [ ] **2.3 Manual Human Review (Escalation)**
    *   [ ] Define thresholds for escalation (e.g., agent fails to merge after 2 attempts, or the conflict is in a critical file).
    *   [ ] Suspend the agent task and update its status to `WAITING_FOR_HUMAN_RESOLUTION`.
    *   [ ] Integrate with the IDE UI to present a 3-way merge view (Original, Agent's Intent, Current Disk State).
    *   [ ] Provide context panels in the UI showing the agent's reasoning/intent for the change.
    *   [ ] Implement an API endpoint for the UI to submit the finalized, merged file content back to the engine.
    *   [ ] Upon submission, update the file on disk and resume the agent task.

## 3. Strict Task Cancellation Cleanup

*   [ ] **3.1 Signal Handling & Process Termination**
    *   [ ] Register handlers for `SIGINT` and `SIGTERM` at the main process level.
    *   [ ] Maintain a registry of all active child processes (shell commands) and subagents associated with a task ID.
    *   [ ] Upon cancellation, send termination signals to all registered child processes.
    *   [ ] Implement a 5-second polling loop to check if child processes have exited. If not, issue `SIGKILL` to force termination.

*   [ ] **3.2 File State Snapshotting & Rollback**
    *   [ ] Before an agent begins a "step" (a set of tool calls), snapshot the contents of any files it is about to modify (e.g., copy to a hidden `.engine/snapshots/` directory).
    *   [ ] If a task is cancelled mid-step, identify the files modified during that specific step.
    *   [ ] Restore those files from the snapshot directory to revert partial writes.

*   [ ] **3.3 Artifact Cleanup & Log Finalization**
    *   [ ] Maintain a list of temporary files or scratchpads created by the agent during the task.
    *   [ ] Execute a cleanup routine to delete these temporary files upon cancellation.
    *   [ ] Write a final entry to the task's `transcript.jsonl` marking the status as `CANCELLED`, including the exact timestamp and the last executed step.

## 4. Privacy Mode & Telemetry Management

*   [ ] **4.1 Privacy Mode Enforcement**
    *   [ ] Add a `privacyMode` boolean toggle to global and workspace configuration.
    *   [ ] Create a Model Routing layer.
    *   [ ] If `privacyMode` is true, hard-code the router to only return local models (e.g., Llama 3 running via Ollama/LM Studio).
    *   [ ] Implement a network interceptor or pre-flight check in the HTTP client used for model API calls.
    *   [ ] If `privacyMode` is true, immediately reject any outbound requests to `api.openai.com`, `api.anthropic.com`, `generativelanguage.googleapis.com`, etc.

*   [ ] **4.2 Telemetry Collection & Opt-Out**
    *   [ ] Implement a `TelemetryService` that aggregates task metrics (duration, success/fail rate, tool invocation counts).
    *   [ ] Add an `enableTelemetry` configuration option (defaulting to true, with explicit opt-out UI prompt during setup).
    *   [ ] If `enableTelemetry` is false, completely disable the `TelemetryService` from queuing or sending data.

*   [ ] **4.3 Data Scrubbing Pipeline**
    *   [ ] Build a regular expression pipeline to scrub telemetry payloads before transmission.
    *   [ ] Regex to match and redact IPv4 and IPv6 addresses.
    *   [ ] Regex to match and redact common API key patterns (e.g., `sk-[a-zA-Z0-9]{48}`).
    *   [ ] Logic to replace absolute file paths (e.g., `/Users/name/project/src/file.ts`) with relative paths (`<project_root>/src/file.ts`).
    *   [ ] Ensure no raw source code or prompt transcripts are included in standard telemetry payloads.

*   [ ] **4.4 Transparency Logging**
    *   [ ] Implement a `FileLogger` dedicated to telemetry.
    *   [ ] Every time a telemetry payload is prepared for transmission (post-scrubbing), append the exact JSON payload to `telemetry_audit.log`.
    *   [ ] Provide a command or UI button to easily open this audit log for user inspection.

## 5. Security Sandboxing (Preparation / Scaffold)

*   [ ] **5.1 Architecture Design Document**
    *   [ ] Draft a technical design document for running agent shells inside Docker containers.
    *   [ ] Define volume mounting strategies to allow the container access to the specific workspace only.
*   [ ] **5.2 Network Egress Filtering Plan**
    *   [ ] Design the configuration format for allowed outbound domains/IPs for the sandboxed agents.
