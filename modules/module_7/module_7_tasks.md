# Module 7: The Autonomous Development Loop (MVP 1) - Execution Checklist

This document expands the tasks defined in the `detailed_spec.md` into a highly detailed, actionable checklist for implementation.

## Phase 1: Prompt Processing

### Task 4.1.1: Intent Extraction
- [ ] Initialize an entry point for receiving natural language input (e.g., CLI prompt, API endpoint).
- [ ] Design and implement the `IntentParser` class/module.
  - [ ] Define a structured JSON schema for intent extraction (Objectives, Constraints, Success Criteria).
  - [ ] Integrate with an LLM provider (e.g., OpenAI API, local model) to parse the raw string into the structured schema.
  - [ ] Implement validation logic to ensure the parsed JSON conforms to the expected schema.
- [ ] Add unit tests for the `IntentParser` with various edge cases.

### Task 4.1.2: Context Retrieval
- [ ] Implement a `ContextRetriever` module.
  - [ ] Set up or connect to a vector database (e.g., ChromaDB, Pinecone) containing the codebase and design docs embeddings.
  - [ ] Write logic to embed the extracted intent using an embedding model (e.g., `text-embedding-ada-002`).
  - [ ] Query the vector database for the top-k most relevant code files, assets, and documentation.
- [ ] Construct the `PromptPackage` object containing the raw prompt, parsed intent, and retrieved context.

## Phase 2: Planning

### Task 4.2.1: Architecture Design
- [ ] Develop the `ArchitecturePlanner` agent/module.
  - [ ] Provide the agent with the `PromptPackage` and system architecture guidelines.
  - [ ] Prompt the agent to draft a `TechnicalDesignDocument` (TDD) specifying new classes, modified systems, and required assets.
- [ ] Parse the TDD into an internal representation (e.g., AST-like or structured objects for classes/interfaces).

### Task 4.2.2: Dependency Mapping
- [ ] Implement a `DependencyAnalyzer`.
  - [ ] Cross-reference the proposed TDD against the existing codebase AST.
  - [ ] Identify and flag potential cyclical dependencies or breaking changes to existing APIs.
- [ ] Append the dependency graph to the TDD.

### Task 4.2.3: Task Generation
- [ ] Build the `TaskGenerator` module.
  - [ ] Prompt an LLM to break the TDD down into a sequential list of atomic implementation steps.
  - [ ] Define a JSON schema for `ImplementationTask` (Task ID, Type [Code/Asset/Config], Description, Target File, Dependencies).
  - [ ] Validate the generated task list and ensure dependencies are topologically sorted.
- [ ] Persist the task list to a queue or state management system (e.g., Redis, SQLite).

## Phase 3: Implementation

### Task 4.3.1: Code Generation
- [ ] Create a `TaskManager` to dequeue tasks sequentially.
- [ ] Implement the `CodeGenerationAgent`.
  - [ ] For each "Code" task, construct a prompt containing the specific file context, task description, and overall TDD.
  - [ ] Execute the LLM call to generate the raw source code.
  - [ ] Write the generated code to the virtual/physical filesystem at the specified target path.
  - [ ] Implement basic syntax checking/linting post-generation to catch obvious errors early.

### Task 4.3.2: Asset Integration
- [ ] Implement the `AssetIntegrationAgent`.
  - [ ] For "Asset" tasks, determine if the asset needs to be generated (via image/3D generation API) or sourced from existing libraries.
  - [ ] Download or move the asset to the correct project directory (e.g., `Assets/Textures/`, `Assets/Models/`).
  - [ ] Generate any necessary engine-specific metadata files (e.g., `.meta` files for Unity).
- [ ] Implement an automated `git commit` step after a batch of tasks is completed to save the current state.

## Phase 4: Build

### Task 4.4.1: Compilation
- [ ] Develop the `BuildPipelineController`.
  - [ ] Formulate the specific CLI command for the underlying engine/compiler (e.g., `dotnet build`, `msbuild`, custom C++ makefile).
  - [ ] Execute the build command asynchronously using `subprocess` or similar native OS execution APIs.
- [ ] Capture `stdout` and `stderr` streams in real-time.

### Task 4.4.2: Asset Bundling
- [ ] Trigger the engine's asset packaging CLI command (e.g., building AssetBundles or Pak files).
- [ ] Parse the captured output logs.
  - [ ] Implement a regex-based log parser to identify "Error", "Fatal", and "Warning" keywords.
  - [ ] If fatal build errors exist, transition state to **Fix Phase** with the parsed error logs.

## Phase 5: Run & Observe (Testing)

### Task 4.5.1: Automated Gameplay Testing
- [ ] Develop the `TestRunner` execution script.
  - [ ] Launch the built executable in a headless or simulated environment with test flags (e.g., `--test-mode`).
- [ ] Implement the `PlayerBot` system inside the engine.
  - [ ] Create programmable macros (Move Forward, Jump, Interact).
  - [ ] Inject virtual inputs via OS-level hooks or engine-specific input simulation APIs.
  - [ ] Verify state transitions (e.g., triggering a collision volume).

### Task 4.5.2: Visual Testing
- [ ] Integrate a Computer Vision testing module.
  - [ ] Implement a screen capture mechanism to take frames at 10Hz.
  - [ ] Implement Reference Matching: Use algorithms like SSIM (Structural Similarity Index) against known good frames.
  - [ ] Implement Heuristic Checks: Scan for magenta `#FF00FF` pixels (missing textures), or overlapping UI bounding boxes.
  - [ ] Implement Semantic Segmentation (Optional MVP): Use lightweight models (e.g., YOLO) to detect if critical objects are visible.

### Task 4.5.3: Log Analysis
- [ ] Implement a `TelemetryAggregator`.
  - [ ] Tail the game executable's log file or read from a socket.
  - [ ] Parse logs for exceptions, asserts, and warnings.
  - [ ] Monitor system resources (CPU, RAM) to ensure memory allocations remain within threshold limits.
- [ ] If runtime errors or visual anomalies are detected, format the anomaly data and transition to **Fix Phase**.

## Phase 6: Fix

### Task 4.6.1: Error Localization
- [ ] Implement the `DebuggerAgent`.
  - [ ] Accept input: Build error logs OR Runtime exception logs OR Visual anomaly reports.
  - [ ] Cross-reference the error stack trace or anomaly context with the current codebase AST and recent commits.
  - [ ] Identify the specific file(s) and line number(s) responsible for the error.

### Task 4.6.2: Remediation Planning
- [ ] Construct a prompt for the `DebuggerAgent` containing the localized error context and the failing code.
- [ ] Generate a code patch (e.g., standard unified diff format).
- [ ] Apply the patch to the filesystem.
- [ ] Increment the "Retry Counter" and transition back to the **Build Phase**.

## Phase 7: Error Escalation & Quality Gate (System Guardrails)

### Escalation Policies Implementation
- [ ] Implement state tracking for the Autonomous Loop.
  - [ ] **Retries:** Add a counter `retry_count`. If `retry_count > 5`, halt and escalate.
  - [ ] **Timeout:** Wrap Build and Run phases in timeout decorators (5 minutes max). Kill processes forcefully on timeout.
  - [ ] **Unrecoverable Errors:** Hash generated code patches. If the same hash appears 3 times sequentially, halt and escalate.
- [ ] Develop the `IncidentReportGenerator` to package logs, diffs, and context into a markdown/JSON report for the human operator.

### Final Autonomous Quality Gate Implementation
- [ ] Implement the `QualityGateValidator`.
  - [ ] Check 1: Parse build logs to assert exactly 0 errors/warnings.
  - [ ] Check 2: Assert all programmatic/bot test scripts exited with code 0.
  - [ ] Check 3: Analyze telemetry to assert target FPS (e.g., 60) and memory limits were maintained.
  - [ ] Check 4: Assert Visual Testing reported 0 anomalies.
- [ ] If all checks pass, execute `git merge` or equivalent action to finalize the task.
