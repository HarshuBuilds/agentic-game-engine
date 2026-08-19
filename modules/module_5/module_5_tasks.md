# Module 5: Context Engine & Tool Registry - Execution Checklist

This document expands the task breakdowns from the Detailed Specification into a highly detailed, step-by-step actionable checklist.

## 1. Unified Tool Registry

### 1.1 Core Interface & Registry
- [ ] **Define `ITool` Interface**
  - Create the base interface `ITool` dictating the tool structure (e.g., `tool_id`, `name`, `description`, `category`, `risk_level`, `inputs`, `outputs`, `execution_timeout_ms`, `requires_approval`).
  - Define the `execute(inputs)` asynchronous method contract that all tools must implement.
  - Implement enumerations for `category` (`filesystem`, `game_engine`, `code`, `communication`, `system`) and `risk_level` (`LOW`, `MEDIUM`, `HIGH`, `CRITICAL`).
- [ ] **Implement `ToolRegistry` Singleton**
  - Build a singleton `ToolRegistry` class in the core language to act as the central mapping directory.
  - Create `register(tool: ITool)` and `unregister(tool_id: string)` methods using an underlying hash map for O(1) lookups.
  - Add initialization logic to auto-discover and instantiate default core tools at startup.
- [ ] **Build Dynamic Tool Discovery Endpoint (`GET /tools`)**
  - Implement a REST or internal RPC endpoint `GET /tools` returning JSON arrays of registered tools.
  - Support query parameters for filtering by `category`, `risk_level`, or agent role compatibility.
  - Format the response explicitly matching the Tool Registration Schema expected by the LLM agent.

### 1.2 Validation Layer
- [ ] **Integrate JSON Schema Validator**
  - Incorporate a JSON Schema validation library (e.g., `jsonschema` in Python, `ajv` in Node) into the execution pipeline.
  - Implement a `validate_inputs(tool_id, payload)` middleware that dynamically constructs the expected schema from the tool definition and validates the `payload` before invoking the tool's `execute` method.
- [ ] **Implement Output Sanitization and Error Formatting**
  - Create standard response wrapper objects (e.g., `ToolSuccessResponse`, `ToolErrorResponse`).
  - On error (validation failure, execution exception), format standard logs exposing the exact expected schema versus the provided input.
  - Enforce max-length truncations for stdout/stderr data returned by tools to prevent overflowing the LLM context window.

### 1.3 Execution Sandbox & Safety
- [ ] **Implement Asynchronous Execution Wrapper**
  - Implement a wrapper utilizing `async/await` and `Task` structures (or equivalent) to invoke tool execution.
  - Attach a timeout cancellation token using `execution_timeout_ms` to ensure long-running tools abort and don't stall the agent thread.
- [ ] **Build the Permission Engine**
  - Create a middleware function `check_permissions(agent_id, tool_id)` prior to execution.
  - Validate the `risk_level` against the agent's assigned role policies and quota limits.
  - Log access attempts (both accepted and denied) for auditability.
- [ ] **Implement Human-in-the-Loop (HitL) Blocking Prompt**
  - Write an interrupt handler for tools flagged with `HIGH` (conditionally) or `CRITICAL` (always) risk levels.
  - Pause the execution thread and push a prompt request to the User Interface/CLI containing the `tool_id`, input arguments, and risk implications.
  - Implement cryptographic or session-authenticated endpoints for user approval/rejection callbacks, resuming the paused execution thread accordingly.

---

## 2. Project Indexer and Semantic Search

### 2.1 Workspace Monitor
- [ ] **Implement Cross-Platform File System Watcher**
  - Utilize OS-native file watching libraries (e.g., `FileSystemWatcher` in C#, `watchdog` in Python, `chokidar` in Node.js) to monitor the project root.
  - Filter events for target file extensions (`.cs`, `.cpp`, `.gd`, `.json`, `.yaml`, `.md`, etc.).
  - Implement a debouncer (e.g., 500ms delay) to coalesce bursty write events into single updates.
- [ ] **Create File Ingestion Queue**
  - Create an asynchronous processing queue (e.g., RabbitMQ, Redis Streams, or internal async queue).
  - Push debounced file paths onto the queue with operations (`CREATE`, `UPDATE`, `DELETE`) for background processing.

### 2.2 Parsing Pipeline
- [ ] **Integrate AST Parsers**
  - Hook in language-specific parsers (e.g., Roslyn for C#, tree-sitter for multiple languages) for processing source files.
  - Extract critical structural tokens: function signatures, class definitions, and attached docstrings/comments.
- [ ] **Write Configuration & Asset Extractors**
  - Develop specialized parsers for JSON/YAML configuration and game engine-specific asset metadata files (e.g., `.tscn` for Godot, `.prefab` for Unity).
  - Extract keys, component types, and relational IDs.

### 2.3 Embedding Pipeline
- [ ] **Implement Document Chunking Strategies**
  - Create a text chunker module.
  - For source code: implement AST-aware chunking (split chunks specifically at function/class boundaries).
  - For text/markdown: implement overlapping sliding window chunking (e.g., 500 tokens max per chunk with a 50-token overlap).
- [ ] **Integrate Embedding Model Inference**
  - Connect to an embedding API (like OpenAI `text-embedding-3-small`) or integrate local ONNX/PyTorch models (e.g., `all-MiniLM-L6-v2`).
  - Map text chunks to high-dimensional float arrays.
- [ ] **Implement Retry & Backoff Logic**
  - Build exponential backoff strategies for API rate limits (HTTP 429) when using remote embedding providers.
  - Implement bulk/batching queues to maximize embedding throughput.

### 2.4 Search Interface
- [ ] **Implement BM25 (Exact Keyword) Index**
  - Deploy an inverted index database (e.g., Elasticsearch, Meilisearch, or local SQLite FTS5) for keyword-based exact-match queries.
  - Index document filenames, function names, and raw contents.
- [ ] **Implement Cosine Similarity (Vector) Search**
  - Deploy and configure a vector database (e.g., ChromaDB, Qdrant, or pgvector).
  - Create collections/tables, index the generated embeddings, and expose a K-Nearest-Neighbors (KNN) cosine similarity search method.
- [ ] **Build Hybrid Search Controller with RRF**
  - Create a query controller `search(query_string, filters)`.
  - Execute queries simultaneously against both the BM25 index and the Vector DB.
  - Implement Reciprocal Rank Fusion (RRF) algorithm to mathematically merge the two ranked lists into a single consolidated, highly relevant results array.

---

## 3. Agent Memory System

### 3.1 Context Manager
- [ ] **Implement Token Estimator**
  - Integrate a tokenizer library compatible with the primary LLM (e.g., `tiktoken` for OpenAI models).
  - Create helper functions `count_tokens(text)` and `truncate_to_tokens(text, max_tokens)`.
- [ ] **Build Context Window Assembler**
  - Define the strict order of context injection: 
    1. System Prompt (Pinned, Immutable)
    2. Available Tools summary (Pinned)
    3. Retrieved Search Context / Graph Data (Dynamic)
    4. Task Breakdown (Dynamic)
    5. Conversation History (Sliding Window).
  - Implement the eviction strategy: drop oldest conversation history messages first if the sum of tokens exceeds the context window limits.

### 3.2 Memory Database
- [ ] **Design Schema for Episodic Logs**
  - Create SQL schemas for an `episodic_memory` table including `id`, `agent_id`, `conversation_id`, `task_id`, `timestamp`, `role` (user/assistant/tool), and `content`.
  - Add indexes on `conversation_id` and `timestamp` for fast history retrieval.
- [ ] **Design Schema for Semantic Facts**
  - Create SQL schemas for a `semantic_facts` table including `id`, `fact_text`, `embedding_vector` (if using pgvector, otherwise sync to Vector DB), `confidence_score`, and `last_updated`.

### 3.3 Retrieval Engine
- [ ] **Implement Semantic Query Expansion**
  - Write a pre-processing step where the user's prompt is parsed to extract key entities.
  - Run an embedding search against the `semantic_facts` table to fetch applicable learned rules or preferences to inject into the Context Window Assembler.

### 3.4 Consolidation Worker
- [ ] **Implement Background Task Scheduler**
  - Use a Cron job scheduler or async loop to trigger memory consolidation when an agent completes a task or goes idle.
- [ ] **Write Summarization Prompt**
  - Create a specific prompt instructing the LLM to read recent `episodic_memory` and extract factual declarations (e.g., "Extract rules, user preferences, and structural facts learned in this conversation.").
- [ ] **Implement Conflict Resolution**
  - Implement logic to merge new semantic facts into the database. If cosine similarity of a new fact matches an old fact > 0.95, update the existing fact's weight/timestamp rather than duplicating it.

---

## 4. Game World Knowledge Graph (GWKG)

### 4.1 Graph Database Integration
- [ ] **Setup and Connect to Graph Database**
  - Provision a graph database (e.g., Neo4j via Docker, Apache Age, or an in-memory solution like NetworkX for Python).
  - Configure connection strings, pooling, and credentials.
- [ ] **Define Strict Schemas and Indexing**
  - Enforce uniqueness constraints on Node IDs.
  - Create indexes on Node labels (`Actor`, `Item`, `Location`, `Faction`, `Quest`, `Concept`) and key properties (like `name` and `type`) to speed up traversal.

### 4.2 Engine Sync Bridge
- [ ] **Implement Engine Event Listeners**
  - Hook into the core game engine's Event Bus or observer pattern.
  - Listen for relevant state-change events: `OnActorMoved`, `OnItemDropped`, `OnItemEquipped`, `OnFactionStandingChanged`, `OnQuestStarted`.
- [ ] **Write Graph Mutation Handlers**
  - Implement translator functions for each event.
  - Example: `OnActorMoved(actorId, oldZone, newZone)` translates to deleting the `LOCATED_IN` edge from `actorId` to `oldZone` and creating a new `LOCATED_IN` edge from `actorId` to `newZone`.

### 4.3 Agent Query API & Tools
- [ ] **Create `query_knowledge_graph` Tool**
  - Develop the `ITool` implementation for Graph queries, flagging it with a `LOW` risk level.
  - Add to the ToolRegistry.
- [ ] **Implement Text-to-Graph-Query Translation**
  - Utilize an LLM parsing step (or explicit tool arguments) to convert semantic agent requests into raw graph queries (e.g., Cypher query language).
  - Build a query sanitizer to prevent graph-injection attacks (read-only enforcement).
- [ ] **Implement Pre-built Traversal Algorithms**
  - Expose simplified graph functions for common tasks so agents don't have to write raw Cypher.
  - Implement `find_shortest_path_to_item(start_node, item_type)` (using Dijkstra or A* in the graph).
  - Implement `get_local_neighborhood(node_id, radius=2)` to fetch adjacent entities.
