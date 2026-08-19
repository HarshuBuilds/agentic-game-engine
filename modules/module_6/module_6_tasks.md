# Module 6: Task Orchestration & Multi-Agent System - Execution Checklist

## Phase 1: Core Communication & Messaging Infrastructure
- [ ] **1.1 Implement Message Broker Interface**
  - [ ] Define an abstract interface (`IMessageBroker`) to support multiple backend implementations (in-memory, Redis, RabbitMQ).
  - [ ] Implement `InMemoryEventBus` with thread-safe asynchronous pub/sub queues for local development and testing.
  - [ ] Develop publisher and subscriber connection handlers.
- [ ] **1.2 Define Structured JSON Protocol Schemas**
  - [ ] Create strict data models (e.g., using Pydantic or similar) for the `Envelope Schema` (`message_id`, `timestamp`, `sender_id`, `recipient_id`, `message_type`, `payload`).
  - [ ] Define precise payload schemas for `TASK_ASSIGNMENT`, `TASK_STATUS_UPDATE`, `ASSET_REQUEST`, and `CLARIFICATION_REQUEST`.
  - [ ] Implement serialization/deserialization utilities with robust validation and error handling for malformed messages.

## Phase 2: Directed Acyclic Graph (DAG) & Dependency Resolution
- [ ] **2.1 Implement DAG Data Structure**
  - [ ] Create a `TaskNode` class to hold `task_id`, `module`, `description`, `dependencies` (list of parent IDs), `status` (PENDING, READY, IN_PROGRESS, COMPLETED, FAILED, BLOCKED), `assigned_agent`, and `deliverables`.
  - [ ] Create a `TaskGraph` class to manage the collection of nodes and their directed edges.
  - [ ] Implement a cycle detection algorithm (e.g., Kahn's algorithm or Depth-First Search) triggered on node addition to guarantee an acyclic structure.
- [ ] **2.2 Implement Dependency Resolution Engine**
  - [ ] Implement a function to evaluate task readiness: transition to `READY` state only when all parent tasks are marked `COMPLETED`.
  - [ ] Create a graph traversal method to extract leaf nodes (tasks with zero dependencies) for the initial dispatch phase.
  - [ ] Develop a `status_update_handler` that processes state changes, recursively unlocking child nodes on success or marking child nodes as `BLOCKED` on failure.

## Phase 3: The Agent Orchestrator (The Planner)
- [ ] **3.1 Develop Intent Parsing & Task Decomposition**
  - [ ] Integrate an LLM call to parse high-level user prompts into structured constraints and game parameters.
  - [ ] Create a prompt engineering template designed to extract a granular JSON list of tasks from the generated Game Design Document (GDD).
- [ ] **3.2 Construct Task Graph from Output**
  - [ ] Write a parser to convert the LLM-generated JSON task list and dependencies into instantiated `TaskNode` objects within the `TaskGraph`.
- [ ] **3.3 Implement Scheduling & Dispatch Loop**
  - [ ] Implement an asynchronous polling loop that continuously queries the `TaskGraph` for tasks in the `READY` state.
  - [ ] Create an `AgentRegistry` mapping specific task types/modules (e.g., mechanics, narrative, visuals) to available specialized agents.
  - [ ] Implement dispatch logic: match tasks to agents, generate `TASK_ASSIGNMENT` messages, publish them to the event bus, and update node status to `IN_PROGRESS`.
- [ ] **3.4 Implement Orchestrator State Management & Listeners**
  - [ ] Subscribe the Orchestrator to the message broker for `TASK_STATUS_UPDATE` messages.
  - [ ] Implement the callback logic to handle successful completions: update the DAG, evaluate newly unlocked tasks, and trigger further dispatches.
  - [ ] Implement fatal failure handling: mark nodes as `FAILED`, block downstream dependencies, and raise alerts to the Director or User.

## Phase 4: Specialized Agents Implementation
- [ ] **4.1 Base Agent Class Development**
  - [ ] Create an abstract `BaseAgent` class featuring an async inbox (subscribing to its specific broker channel), a standard processing loop, and an outbox (for dispatching updates/requests).
  - [ ] Implement standardized tool access control and workspace sandboxing configurations for all extending agents.
- [ ] **4.2 The Director (Creative Lead)**
  - [ ] Configure the system prompt to focus on overarching vision, GDD generation, and conflict resolution.
  - [ ] Equip with tools to access the overall project state and submit DAG modifications to the Orchestrator.
- [ ] **4.3 World Builder (Environment & Lore)**
  - [ ] Configure the system prompt for level design, tilemap structuring, and integrating lore.
  - [ ] Equip with tools for procedural generation, map data JSON manipulation, and environment descriptive text generation.
- [ ] **4.4 Coder (Game Logic & Mechanics)**
  - [ ] Configure the system prompt to write engine-specific scripts (e.g., GDScript, C#, Python), emphasizing state machines and physics.
  - [ ] Equip with file read/write tools restricted to the code directories, and provide linter/syntax checker access.
- [ ] **4.5 Asset Generator (Visual/Audio)**
  - [ ] Configure the system prompt to interface with generative models, translating requests into optimized prompts while strictly adhering to the game's art style.
  - [ ] Equip with API bindings for Stable Diffusion, Midjourney, or AudioCraft, and tools for saving generated binaries.
- [ ] **4.6 QA/Tester Agent**
  - [ ] Configure the system prompt for critical code analysis, automated test case generation, and bug reporting.
  - [ ] Equip with tools to trigger automated test runners and parse execution logs.

## Phase 5: Workflow & Error Handling Automation
- [ ] **5.1 Bootstrapping Procedure Implementation**
  - [ ] Script the full project initiation sequence: User Prompt $\rightarrow$ Director generates GDD $\rightarrow$ Orchestrator parses GDD and generates DAG $\rightarrow$ Orchestrator executes Initial Dispatch.
- [ ] **5.2 Auto-Correction & Feedback Loop**
  - [ ] Implement the bug-fixing workflow: Orchestrator intercepts a QA bug report and dynamically generates a high-priority `FIX_BUG_[task_id]` task node.
  - [ ] Inject the failing test logs and the QA report into the task payload.
  - [ ] Prepend this fix task to the Coder agent's queue, maintaining the `BLOCKED` status on downstream nodes until resolution.
- [ ] **5.3 Inter-Agent Requests**
  - [ ] Implement the `ASSET_REQUEST` handler: Route requests from Coder/World Builder directly to the Asset Generator's queue, suspending the requesting task's execution until the asset URI is returned.
  - [ ] Implement the `CLARIFICATION_REQUEST` handler: Route ambiguous tasks back to the Director (or User) for clarification, suspending the task.

## Phase 6: Security and Sandboxing Considerations
- [ ] **6.1 Containerized Execution Environment (QA/Testing)**
  - [ ] Integrate Docker SDK (e.g., `docker-py`) to dynamically provision ephemeral containers where the QA agent can safely execute untested code.
  - [ ] Define strict container resource limits (CPU/RAM) and disable external network access to prevent generated code from escaping or making unauthorized calls.
- [ ] **6.2 File System Access Control**
  - [ ] Implement path validation middleware (e.g., checking against a defined project root).
  - [ ] Ensure agents are explicitly blocked from executing directory traversal attacks (e.g., blocking `../`) and have access restricted solely to the designated workspace.
