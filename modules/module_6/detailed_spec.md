# Module 6: Task Orchestration & Multi-Agent System - Detailed Specification

## 1. Overview

The Task Orchestration & Multi-Agent System is the "nervous system" of the Agentic Game Engine. It is responsible for taking high-level user intents (e.g., "Create a 2D platformer with a cyberpunk theme"), decomposing them into actionable, atomic tasks, and coordinating a team of specialized AI agents to execute these tasks. This module ensures that game logic, assets, narrative, and UI are developed concurrently where possible, with strict adherence to dependencies and quality control.

## 2. Architectural Decisions

*   **Centralized Orchestration with Decentralized Execution:** The system uses a central "Agent Orchestrator" to plan and schedule tasks, but execution is distributed across specialized, independent agents.
*   **Directed Acyclic Graph (DAG) for Dependencies:** Tasks are modeled as nodes in a DAG. Edges represent dependencies. This allows for mathematically sound dependency resolution and safe parallel execution.
*   **Asynchronous Event-Driven Communication:** Agents do not call each other via direct synchronous RPCs. Instead, they communicate via an asynchronous message broker (e.g., Redis Pub/Sub, RabbitMQ, or an in-memory event bus) to prevent blocking and allow for seamless scaling.
*   **Structured JSON Messaging:** All inter-agent communication, task assignments, and state updates adhere to a strictly typed JSON schema.

## 3. Core Components

### 3.1 The Agent Orchestrator (The Planner)

The Agent Orchestrator is the highest-level control unit.

*   **Responsibilities:**
    *   **Intent Parsing:** Interprets the user's initial prompt and constraints.
    *   **Task Decomposition:** Breaks down the intent into a granular task list.
    *   **DAG Construction:** Identifies which tasks depend on others (e.g., "Implement Player Controller" depends on "Define Physics Rules").
    *   **Scheduling & Dispatch:** Pushes available, unblocked tasks to the appropriate agent queues.
    *   **State Management:** Tracks the overall progress of the game build and handles fatal failures.

### 3.2 The Specialized Agents

Each agent has a specific system prompt, tailored context window, and limited toolset scoped to its role.

*   **The Director (Creative Lead):** Responsible for overarching vision, game design documents (GDD), narrative coherence, and making executive decisions when agents conflict.
*   **World Builder (Environment & Lore):** Generates level layouts, tilemaps, environmental descriptions, and integrates lore into the physical space.
*   **Coder (Game Logic & Mechanics):** Writes the actual engine scripts (e.g., GDScript, C#, Python). Handles player controllers, enemy AI, state machines, and physics integration.
*   **Asset Generator (Visual/Audio):** Interfaces with generative models (Stable Diffusion, Midjourney, AudioCraft) to produce sprites, textures, sound effects, and music.
*   **QA/Tester Agent:** Writes unit tests, simulates gameplay, checks for logical dead ends, and reports bugs back to the Orchestrator for reassignment.

### 3.3 Dependency Resolution Engine

A subsystem within the Orchestrator that continuously monitors the DAG.
*   **Ready State:** A task becomes "Ready" when all its parent nodes are marked "Completed".
*   **In Progress:** The task is currently locked by a worker agent.
*   **Blocked/Failed:** If an agent fails a task, the node and all its children are marked as blocked until the Director or User intervenes.

## 4. Inter-Agent Communication Protocol

To ensure reliable collaboration, agents use a structured JSON protocol for all messages.

### 4.1 Envelope Schema

```json
{
  "message_id": "uuid-v4",
  "timestamp": "ISO-8601",
  "sender_id": "orchestrator",
  "recipient_id": "coder_agent_1",
  "message_type": "TASK_ASSIGNMENT",
  "payload": { ... }
}
```

### 4.2 Standard Message Types

*   `TASK_ASSIGNMENT`: Orchestrator -> Agent. Contains task ID, description, required outputs, and context paths.
*   `TASK_STATUS_UPDATE`: Agent -> Orchestrator. Status enum (`IN_PROGRESS`, `COMPLETED`, `FAILED`), along with progress percentages or error logs.
*   `ASSET_REQUEST`: Coder/World Builder -> Asset Generator. E.g., "Need a 32x32 idle animation for cyberpunk protagonist."
*   `CLARIFICATION_REQUEST`: Agent -> Director/User. Used when requirements are underspecified or impossible.

### 4.3 Task Payload Example

```json
{
  "task_id": "tsk_0987",
  "module": "mechanics",
  "description": "Implement gravity and jump physics for the main character.",
  "dependencies_outputs": {
    "tsk_0980": "path/to/character_stats.json"
  },
  "expected_deliverables": [
    "scripts/player_physics.gd"
  ]
}
```

## 5. Exhaustive Procedures

### 5.1 Bootstrapping a New Project

1.  **User Input:** User provides the prompt.
2.  **GDD Generation:** Orchestrator delegates to the Director to create a structured Game Design Document.
3.  **Task Graphing:** Orchestrator parses the GDD and generates the DAG.
4.  **Initial Dispatch:** Orchestrator identifies leaf nodes (tasks with no dependencies, e.g., "Generate Color Palette", "Setup Project Repo") and dispatches them.

### 5.2 Parallel Execution Loop

1.  **Poll:** Orchestrator polls the DAG for `Ready` tasks.
2.  **Match:** Orchestrator matches the required skill set of the task to an available agent pool.
3.  **Dispatch:** Sends the `TASK_ASSIGNMENT` JSON.
4.  **Work:** Agents process the task in parallel. The Coder might be writing the inventory system while the Asset Generator creates potion sprites.
5.  **Listen:** Orchestrator listens on the message bus for `TASK_STATUS_UPDATE`.
6.  **Resolve:** Upon task completion, Orchestrator updates the DAG, potentially unlocking new tasks, and loops back to step 1.

### 5.3 Error Handling and Auto-Correction

If the QA Agent detects a bug in `scripts/player_physics.gd`:
1.  QA Agent generates a bug report.
2.  Orchestrator creates a new high-priority task node: `FIX_BUG_tsk_0987`.
3.  The task is prepended to the Coder agent's queue, containing the bug report and the failing test cases.
4.  Downstream tasks dependent on `scripts/player_physics.gd` remain blocked until the bug is fixed.

## 6. Security and Sandbox Considerations

*   Code execution (during testing by the QA Agent) must happen in isolated, ephemeral Docker containers or secure sandboxes to prevent generated code from escaping into the host system.
*   Agents have restricted file system access, limited only to the project workspace.
