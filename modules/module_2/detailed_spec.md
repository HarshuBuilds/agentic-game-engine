# Module 2: Godot Bridge & Integration - Detailed Specification

## 1. Overview
The Godot Bridge & Integration module serves as the primary communication and control layer between the Agentic Game Engine (AGE) and the Godot Engine. It enables the AI agents and the engine's frontend to programmatically start, stop, manipulate, and inspect Godot projects in real-time. This includes running Godot in headless mode for background tasks, embedding live previews, and manipulating scene structures and nodes contextually.

## 2. Architectural Decisions
*   **Inter-Process Communication (IPC):** WebSockets will be used for bidirectional, low-latency communication between the AGE Backend and the Godot instance. Godot will run a dedicated WebSocket server script (the "Bridge Plugin").
*   **Bridge Plugin (Godot Side):** A custom Godot plugin written in GDScript will be injected into every managed project. This plugin handles incoming JSON-RPC requests from the AGE backend and executes the corresponding engine API calls.
*   **Process Management:** The AGE backend will use OS-level process APIs to spawn and monitor Godot processes. It will distinguish between headless instances (for analysis, baking, testing) and windowed instances (for live preview).
*   **State Synchronization:** The AGE will maintain an internal representation of the active Godot scene tree to minimize latency for read operations, synchronizing changes via WebSocket events emitted by the Godot Bridge Plugin.

## 3. Core Components

### 3.1 Godot Process Manager
Responsible for the lifecycle of Godot engine executables.

#### Responsibilities
*   Locate the Godot executable based on environment configuration.
*   Spawn Godot processes with specific command-line arguments (e.g., `--headless`, `--editor`, `--project`).
*   Monitor process health and automatically restart crashed instances if required.
*   Capture and stream `stdout` and `stderr` logs back to the AGE for debugging and AI analysis.

#### Sub-Tasks
*   [ ] Implement `GodotProcess` class to wrap OS process handles.
*   [ ] Implement `ProcessLauncher` to construct command-line arguments based on execution context (e.g., Run Game, Run Editor Headless).
*   [ ] Implement log scraping and filtering mechanism to parse Godot console output into structured events.
*   [ ] Implement graceful shutdown and forceful termination routines.

### 3.2 IPC Bridge (WebSocket RPC)
The communication channel between AGE and the Godot instance.

#### Responsibilities
*   Establish and maintain a WebSocket connection.
*   Serialize and deserialize API requests/responses using JSON-RPC 2.0.
*   Handle connection retries and timeouts.
*   Route incoming events (e.g., "NodeAdded", "PropertyChanged") from Godot to the AGE event bus.

#### Sub-Tasks
*   [ ] Implement WebSocket Client in AGE Backend.
*   [ ] Implement WebSocket Server in the Godot Bridge Plugin.
*   [ ] Define JSON-RPC schema for core commands.
*   [ ] Implement message queuing for offline/reconnecting states.

### 3.3 Programmatic Scene/Node Manipulation API
The contract for modifying the Godot project state programmatically.

#### API Contract (Examples)

*   `Scene.Open(scene_path: str) -> bool`
*   `Scene.Save() -> bool`
*   `Node.AddChild(parent_path: str, node_type: str, name: str) -> str (node_path)`
*   `Node.Remove(node_path: str) -> bool`
*   `Node.SetProperty(node_path: str, property_name: str, value: any) -> bool`
*   `Node.GetProperty(node_path: str, property_name: str) -> any`
*   `Node.CallMethod(node_path: str, method_name: str, args: list) -> any`
*   `Project.GetResourceList(type_filter: str) -> list`

#### Sub-Tasks
*   [ ] Implement GDScript handlers for all CRUD operations on Nodes.
*   [ ] Implement property type serialization (handling Godot specific types like Vector3, Color in JSON).
*   [ ] Implement error handling for invalid node paths or property names.
*   [ ] Expose a high-level API in the AGE Backend for AI agents to easily call these functions.

### 3.4 Context-Aware Editing
Enabling AI agents to understand what is currently happening in the editor/scene.

#### Responsibilities
*   Track the currently open scene.
*   Track the currently selected node(s).
*   Provide a "diff" of recent changes to the scene graph.
*   Query node metadata and attached scripts.

#### Sub-Tasks
*   [ ] Godot Bridge Plugin hooks into `EditorSelection` signals.
*   [ ] Godot Bridge Plugin hooks into `SceneTree` signals (`node_added`, `node_removed`, `node_renamed`).
*   [ ] AGE Backend maintains a lightweight shadow DOM of the active scene.
*   [ ] Implement `GetContext()` API for agents to fetch the current state instantly.

### 3.5 Live Game Preview Embedding
Displaying the running game or editor viewport within the AGE UI.

#### Responsibilities
*   Capture the Godot window rendering output.
*   Stream or embed the output into the web/desktop frontend of AGE.
*   Relay input events (mouse, keyboard) from the AGE frontend back to the Godot window.

#### Architectural Options (To be evaluated)
1.  **OS-level Window Embedding:** Reparenting the Godot OS window into the AGE UI container (Requires native integration, less cross-platform friendly).
2.  **WebRTC Streaming:** Godot captures its viewport and streams via WebRTC (High performance, complex setup).
3.  **Shared Memory / Texture Sharing:** For desktop applications, sharing GPU textures (Lowest latency, highly complex).
4.  **MJPEG / WebSocket Frame Streaming:** Capture viewport frames and send over WebSocket (Easiest to implement, lower framerate/quality).

*Decision Pending: Initial prototype will use MJPEG/WebSocket streaming for simplicity, evaluating WebRTC for production.*

#### Sub-Tasks
*   [ ] Implement viewport capture mechanism in Godot Bridge Plugin.
*   [ ] Implement frame encoding (JPEG/WebP) and transmission over WebSocket.
*   [ ] Implement frontend canvas component to render incoming frames.
*   [ ] Implement input capturing on frontend canvas and translation to Godot `InputEvent` messages over IPC.

## 4. Execution Flow: Agent Modifying a Property
1.  **Agent Action:** AI decides to change player speed.
2.  **AGE API Call:** Agent calls `bridge.set_property("/root/World/Player", "speed", 500)`.
3.  **Serialization:** AGE Backend creates a JSON-RPC request.
4.  **Transmission:** Request sent via WebSocket to Godot.
5.  **Execution:** Godot Bridge Plugin receives request, finds the node `/root/World/Player`, and sets the `speed` property.
6.  **Response:** Godot sends success response back.
7.  **Notification:** Godot Bridge Plugin also emits a `PropertyChanged` event to keep the shadow DOM in sync.
8.  **Completion:** AGE API returns success to the Agent.
