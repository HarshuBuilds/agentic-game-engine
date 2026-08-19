# Module 7: The Autonomous Development Loop (MVP 1)

## 1. Introduction

The Autonomous Development Loop is the core operational cycle of the Agentic Game Engine. It describes the end-to-end process by which the engine takes a high-level intent (Prompt), formulates a strategy (Plan), writes the code and assets (Implement), compiles the game (Build), executes the application (Run), analyzes the outcome (Observe), and iterates on failures (Fix). Module 7 represents the Minimum Viable Product (MVP 1) of this loop, ensuring that basic autonomous operation can be sustained without human intervention until a quality gate is passed or an unrecoverable error is escalated.

## 2. The Core Loop

### 2.1 Prompt
The cycle begins with a natural language prompt from the user or a higher-level autonomous director. This prompt describes a desired feature, bug fix, or content addition.

### 2.2 Plan
The engine parses the prompt and generates a structured Implementation Plan. It breaks down the high-level prompt into discrete, manageable tasks.

### 2.3 Implement
Agents execute the tasks outlined in the plan. This involves writing code, generating or modifying assets, and configuring game data.

### 2.4 Build
The engine compiles the code and packages the assets. It ensures that the project is in a runnable state.

### 2.5 Run
The engine launches the built game in a headless or visually simulated environment.

### 2.6 Observe
The engine monitors the running game, collecting logs, performance metrics, and visual data.

### 2.7 Fix
If the observation phase detects anomalies, errors, or deviations from the expected outcome, the engine loops back to the Plan or Implement phase to resolve the issues.

## 3. Flowcharts

### 3.1 High-Level Autonomous Loop

```mermaid
graph TD
    A[Prompt] --> B[Plan]
    B --> C[Implement]
    C --> D[Build]
    D --> E{Build Success?}
    E -- No --> F[Fix Build Errors]
    F --> C
    E -- Yes --> G[Run]
    G --> H[Observe]
    H --> I{Observation Status}
    I -- Errors Found --> J[Fix Runtime/Visual Errors]
    J --> C
    I -- Success --> K[Final Autonomous Quality Gate]
    K --> L{Gate Passed?}
    L -- No --> M[Escalate / Refine]
    L -- Yes --> N[Task Complete]
```

## 4. Exhaustive Task Breakdowns & Procedures

### 4.1 Phase: Prompt Processing
*   **Task 4.1.1: Intent Extraction.** Parse user input to extract core objectives, constraints, and success criteria.
*   **Task 4.1.2: Context Retrieval.** Search existing codebase and design documents to provide context to the planning agents.
*   **Procedure:**
    1. Receive input string.
    2. Pass through LLM intent parser.
    3. Query vector database for relevant code files and documentation.
    4. Compile prompt package.

### 4.2 Phase: Planning
*   **Task 4.2.1: Architecture Design.** Determine the classes, systems, and assets needing modification or creation.
*   **Task 4.2.2: Dependency Mapping.** Identify dependencies between new and existing components.
*   **Task 4.2.3: Task Generation.** Create a sequential list of atomic implementation steps.
*   **Procedure:**
    1. Analyze prompt package.
    2. Draft technical design document.
    3. Generate JSON-formatted task list.

### 4.3 Phase: Implementation
*   **Task 4.3.1: Code Generation.** Write source code based on task specifications.
*   **Task 4.3.2: Asset Integration.** Place necessary 2D/3D models, textures, and sounds into the project structure.
*   **Procedure:**
    1. Dequeue task.
    2. Invoke specialized sub-agents (e.g., UI Agent, Physics Agent).
    3. Write files to the virtual filesystem.
    4. Commit changes to local version control.

### 4.4 Phase: Build
*   **Task 4.4.1: Compilation.** Run the engine's build pipeline (e.g., C# / C++ compiler).
*   **Task 4.4.2: Asset Bundling.** Compress and package assets.
*   **Procedure:**
    1. Trigger CLI build command.
    2. Capture stdout/stderr streams.
    3. Parse output for fatal errors or warnings.

### 4.5 Phase: Run & Observe (Testing)
*   **Task 4.5.1: Automated Gameplay Testing.** Execute programmatic test scripts that simulate player input.
*   **Task 4.5.2: Visual Testing.** Capture screenshots at key waypoints and compare them against expected layouts or heuristic models.
*   **Task 4.5.3: Log Analysis.** Monitor console output for exceptions, warnings, and performance drops.
*   **Procedure:**
    1. Launch game executable with test arguments.
    2. Inject input simulation.
    3. Capture visual frames at 10Hz.
    4. Aggregate logs and telemetry.

### 4.6 Phase: Fix
*   **Task 4.6.1: Error Localization.** Map runtime exceptions or visual anomalies to specific code files or asset configurations.
*   **Task 4.6.2: Remediation Planning.** Formulate a patch to address the identified error.
*   **Procedure:**
    1. Feed error logs and visual diffs into debugging agent.
    2. Generate code patch.
    3. Apply patch and return to Build phase.

## 5. Automated Gameplay Testing and Visual Testing

### 5.1 Automated Gameplay Testing
The engine utilizes a simulated input layer to traverse the game state. Agents can spawn "Player Bots" that execute predefined macros (e.g., Move Forward, Jump, Interact) to ensure mechanics function correctly. Bots use navigation meshes and raycasting to interact with the environment, verifying that collision, triggers, and state transitions behave as intended.

### 5.2 Visual Testing
Visual verification is performed using a Computer Vision module.
1.  **Reference Matching:** Compare current frames against known good states.
2.  **Heuristic Checks:** Verify that UI elements do not overlap, text is legible, and textures are not missing (e.g., looking for the "magenta" missing texture color).
3.  **Semantic Segmentation:** Ensure critical game objects (player, enemies, goals) are rendered and visible on screen.

## 6. Error Escalation Policies

The Autonomous Loop is designed to resolve issues without user intervention. However, to prevent infinite loops, strict escalation policies are enforced:

1.  **Retries:** The engine is allowed a maximum of *N* (default: 5) fix iterations for a single prompt.
2.  **Timeout:** If a build or run phase exceeds 5 minutes, it is forcibly terminated and marked as a failure.
3.  **Unrecoverable Errors:** If the engine encounters a cyclic dependency it cannot resolve, or if it generates identical failing code 3 times sequentially, the loop halts.
4.  **Escalation Action:** Upon breaching any of the above thresholds, the engine packages the current state, logs, and attempted fixes into an Incident Report and prompts the human operator for guidance.

## 7. The Final Autonomous Quality Gate

Before marking a Prompt as "Complete", the system must pass the Final Autonomous Quality Gate. This gate consists of:

1.  **Zero Build Warnings/Errors:** The compilation must be entirely clean.
2.  **100% Test Pass Rate:** All programmatic unit tests and gameplay simulation tests must pass.
3.  **Performance Thresholds Met:** The game must maintain target FPS (e.g., 60 FPS) and not exceed memory allocation limits during the test run.
4.  **Visual Verification Passed:** No UI overlap or rendering anomalies detected.

If all criteria are met, the branch is merged, and the engine awaits the next Prompt.
