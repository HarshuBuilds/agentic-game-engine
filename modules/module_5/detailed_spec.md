# Module 5: Context Engine & Tool Registry Detailed Specification

## 1. Overview
Module 5 serves as the central nervous system of the Agentic Game Engine. It is responsible for managing what agents know (Context & Memory), what they can do (Tool Registry), and how they perceive both the game project files and the simulated game world (Project Indexer & Knowledge Graph). 

This document outlines the architectural schemas, risk procedures, and exhaustive task breakdowns required to implement this module.

---

## 2. Unified Tool Registry
The Unified Tool Registry provides a standardized interface for agents to discover, understand, and execute tools. It ensures safety through risk-level management and validation.

### 2.1 Architecture & Schemas
Tools are registered via a strict JSON schema that dictates inputs, outputs, and execution parameters.

**Tool Registration Schema (JSON):**
```json
{
  "tool_id": "string (unique identifier, e.g., 'fs_write_file')",
  "name": "string (human/agent readable name)",
  "description": "string (semantic description optimized for agent retrieval)",
  "category": "enum [filesystem, game_engine, code, communication, system]",
  "risk_level": "enum [LOW, MEDIUM, HIGH, CRITICAL]",
  "inputs": {
    "type": "object",
    "properties": {
      // JSON Schema representing input parameters
      // e.g., "file_path": {"type": "string"}
    },
    "required": ["list of required keys"]
  },
  "outputs": {
    "type": "object",
    "properties": {
      // JSON Schema representing expected output parameters
      // e.g., "success": {"type": "boolean"}, "error_message": {"type": "string"}
    }
  },
  "execution_timeout_ms": "integer",
  "requires_approval": "boolean (can override default risk_level behavior)"
}
```

### 2.2 Risk Levels & Execution Procedures
Every tool invocation passes through an Execution Sandbox which enforces the following procedures based on the tool's defined `risk_level`.

*   **LOW:** Read-only operations or safe queries (e.g., `read_file`, `list_entities`, `query_knowledge_graph`). 
    *   *Procedure:* Executed immediately upon validation.
*   **MEDIUM:** Localized, reversible state modifications (e.g., `write_temporary_file`, `spawn_test_npc`). 
    *   *Procedure:* Agents can execute automatically, subject to rate limits, quota checks, and logging.
*   **HIGH:** Broad modifications, external API calls, or engine core changes (e.g., `refactor_script`, `commit_code`, `modify_scene_hierarchy`). 
    *   *Procedure:* Requires automated verification (e.g., tests must pass, syntax must be valid) or optional Human-in-the-Loop (HitL) approval based on project settings.
*   **CRITICAL:** Destructive, irreversible actions or major deployments (e.g., `delete_module`, `drop_database`, `push_to_production`). 
    *   *Procedure:* **Always** requires explicit cryptographic or authenticated human approval.

### 2.3 Exhaustive Task Breakdown: Tool Registry
1.  **Core Interface & Registry:**
    *   `[ ]` Define `ITool` interface in the core language.
    *   `[ ]` Implement `ToolRegistry` Singleton to handle registration mapping.
    *   `[ ]` Build dynamic tool discovery endpoint for agents (`GET /tools`).
2.  **Validation Layer:**
    *   `[ ]` Integrate JSON Schema validator for input arguments.
    *   `[ ]` Implement output sanitization and standardized error formatting.
3.  **Execution Sandbox & Safety:**
    *   `[ ]` Implement asynchronous tool execution wrapper with `execution_timeout_ms`.
    *   `[ ]` Build the Permission Engine to gate tool execution based on `risk_level` and agent roles.
    *   `[ ]` Implement Human-in-the-Loop (HitL) blocking prompt mechanism for HIGH/CRITICAL tasks.

---

## 3. Project Indexer and Semantic Search
The Project Indexer maintains a real-time, searchable vector representation of the game's source code, assets, and design documents, allowing agents to "read" the codebase contextually.

### 3.1 Architecture
*   **File Watcher:** OS-level hooks to monitor the workspace for changes (creates, updates, deletes).
*   **AST Parsers:** Language-specific parsers (C#, C++, Rust, GDScript) to extract structural data (functions, classes, docstrings).
*   **Embedding Generator:** Converts code blocks, asset metadata, and Markdown documents into high-dimensional vector embeddings using an embedding model (e.g., OpenAI `text-embedding-3-small` or local `all-MiniLM-L6-v2`).
*   **Vector Database:** Stores and indexes embeddings (e.g., ChromaDB, Qdrant, or pgvector).

### 3.2 Exhaustive Task Breakdown: Project Indexer
1.  **Workspace Monitor:**
    *   `[ ]` Implement cross-platform file system watcher with debouncing to prevent excessive updates.
    *   `[ ]` Create a file ingestion queue.
2.  **Parsing Pipeline:**
    *   `[ ]` Integrate AST parsers for primary game engine languages.
    *   `[ ]` Write extractors for JSON/YAML configurations and Asset metadata files.
3.  **Embedding Pipeline:**
    *   `[ ]` Implement document chunking strategies (e.g., split by AST node, or sliding window for text).
    *   `[ ]` Integrate Embedding Model API/Local Inference engine.
    *   `[ ]` Implement retry and backoff logic for embedding generation.
4.  **Search Interface:**
    *   `[ ]` Implement BM25 (Exact Keyword) search index.
    *   `[ ]` Implement Cosine Similarity (Semantic Vector) search against the Vector DB.
    *   `[ ]` Build a Hybrid Search controller with reciprocal rank fusion (RRF) to combine results.

---

## 4. Agent Memory System
The Memory System provides agents with continuity, allowing them to track current goals (Short-Term) and learn from past actions (Long-Term).

### 4.1 Architectural Decisions & Conventions
*   **Short-Term Memory (Working Context):** Managed dynamically in RAM. Contains the active system prompt, current task breakdown, immediate conversation history, and freshly retrieved search results. 
    *   *Convention:* Must implement token-aware sliding window truncation. System instructions and active goals are pinned; older messages are evicted.
*   **Long-Term Memory:**
    *   *Episodic:* Immutable logs of past actions, inputs, outputs, and status. Useful for reflection and debugging.
    *   *Semantic:* Extracted facts, rules, and summaries learned over time (e.g., "The player prefers stealth", "Module 2 always requires a compilation step").
*   **Memory Consolidation:** A background worker process that runs periodically or upon task completion. It uses an LLM to summarize Short-Term memory into Semantic facts and archives Episodic logs.
*   **Tracking Convention:** Every tool execution and message must be tagged with a `conversation_id` and `task_id` for relational mapping.

### 4.2 Exhaustive Task Breakdown: Memory System
1.  **Context Manager:**
    *   `[ ]` Implement Token Estimator based on the target LLM's tokenizer.
    *   `[ ]` Build Context Window assembler (injecting pinned prompt + history + retrieved context).
2.  **Memory Database:**
    *   `[ ]` Design SQLite/PostgreSQL schema for Episodic Logs.
    *   `[ ]` Design schema for Semantic Facts (can optionally be stored in the Vector DB for semantic retrieval).
3.  **Retrieval Engine:**
    *   `[ ]` Implement query expansion to fetch relevant semantic facts based on the current user prompt.
4.  **Consolidation Worker:**
    *   `[ ]` Implement background task scheduler.
    *   `[ ]` Write the summarization prompt for semantic extraction.
    *   `[ ]` Implement conflict resolution for updating existing semantic facts.

---

## 5. Game World Knowledge Graph (GWKG)
While the Project Indexer understands the *code*, the Game World Knowledge Graph is a semantic representation of the *in-game universe*. It allows agents to understand relationships between entities, physical rules, and lore.

### 5.1 Structure & Schema
The GWKG is a directed graph where Nodes represent entities/concepts, and Edges represent relationships.

**Node Types (Labels):**
*   `Actor` (NPCs, Player, Enemies)
*   `Item` (Weapons, Keys, Consumables)
*   `Location` (Rooms, Zones, Coordinates)
*   `Faction` (Guilds, Teams)
*   `Quest` (Objectives, Storylines)
*   `Concept` (Lore, Magic Systems, Physics Rules)

**Edge Types (Relationships):**
*   `LOCATED_IN` (Actor -> Location, Item -> Location)
*   `OWNS` / `EQUIPPED` (Actor -> Item)
*   `ALLIED_WITH` / `HOSTILE_TO` (Faction -> Faction)
*   `REQUIRES` (Quest -> Item, Quest -> Location)
*   `KNOWS_ABOUT` (Actor -> Concept, Actor -> Actor)

### 5.2 Interaction with Engine
*   **State Sync:** The GWKG acts as a shadow of the actual game engine state. When an engine event occurs (e.g., NPC moves), the event bus fires an update to the GWKG (updating the `LOCATED_IN` edge).
*   **Agent Queries:** Instead of running complex spatial or state queries via code, agents query the graph. 
    *   *Example Query:* "Find all `Item` nodes where type='Weapon' and edge `LOCATED_IN` points to the current `Location` node."

### 5.3 Exhaustive Task Breakdown: Knowledge Graph
1.  **Graph Database Integration:**
    *   `[ ]` Setup and connect to a Graph Database (e.g., Neo4j, Apache Age, or a custom lightweight in-memory graph).
    *   `[ ]` Define strict schemas and indexing for Node Types.
2.  **Engine Sync Bridge:**
    *   `[ ]` Implement Event Listeners on the core game engine Event Bus.
    *   `[ ]` Write handlers to translate engine events (Move, Drop, Spawn) into Graph Mutations (Add/Remove Edges).
3.  **Agent Query API & Tools:**
    *   `[ ]` Create `query_knowledge_graph` tool for the registry.
    *   `[ ]` Implement Text-to-Graph-Query (e.g., Text-to-Cypher) translation layer.
    *   `[ ]` Implement pre-built traversal algorithms for agents (e.g., `find_shortest_path_to_item`, `get_local_neighborhood`).
