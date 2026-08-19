# Module 2: Godot Bridge & Integration - Detailed Execution Checklist

## 1. Godot Process Manager Implementation

### 1.1. `GodotProcess` Class Setup
*   **[ ] Create the `GodotProcess` class skeleton:** Set up the class structure in the backend language (e.g., Python, Node.js) with state variables for process ID (PID), status (Running, Stopped, Crashed), and start time.
*   **[ ] Integrate OS-level Process Handling:** Use the standard library (e.g., `subprocess` in Python or `child_process` in Node.js) to manage the underlying OS handle for the Godot executable.
*   **[ ] Implement Status Polling:** Create a background thread or asynchronous loop that periodically checks the process status (e.g., using `poll()` or listening to exit events) and updates the internal state.
*   **[ ] Expose State Methods:** Implement `is_running()`, `get_pid()`, and `get_uptime()` methods to safely query the process state.

### 1.2. `ProcessLauncher` Implementation
*   **[ ] Godot Executable Resolution:** Implement logic to find the Godot executable path. Check environment variables (e.g., `GODOT_BIN_PATH`), default system paths, and provide a fallback configurable path.
*   **[ ] Command-Line Argument Builder:** Create a helper method to construct argument arrays based on execution modes:
    *   *Headless Editor:* `["--headless", "--editor", "--path", "<project_path>"]`
    *   *Headless Game/Server:* `["--headless", "--path", "<project_path>"]`
    *   *Windowed Game (Preview):* `["--path", "<project_path>", "--resolution", "1280x720"]`
*   **[ ] Environment Variable Injection:** Allow injecting specific environment variables into the spawned process (e.g., to configure port numbers or debug flags for the bridge plugin).
*   **[ ] Process Spawning:** Execute the command and capture the resulting process handle, passing it to a new `GodotProcess` instance.

### 1.3. Log Scraping & Filtering Mechanism
*   **[ ] Standard Stream Attachment:** Attach non-blocking readers to the `stdout` and `stderr` streams of the spawned Godot process.
*   **[ ] Asynchronous Log Reading Loop:** Implement a loop that continuously reads lines from the streams without blocking the main backend thread.
*   **[ ] Regex-Based Log Parsing:** Develop regular expressions to parse Godot's log output formats (e.g., standard prints, errors, warnings, internal engine messages).
*   **[ ] Structured Event Emission:** Convert matched log lines into structured JSON objects (e.g., `{"level": "error", "timestamp": "...", "message": "...", "source": "..."}`) and emit them via an event emitter/bus for the AGE UI or AI agents to consume.

### 1.4. Shutdown & Termination Routines
*   **[ ] Graceful Shutdown Sequence:** Implement a method that sends a "shutdown" JSON-RPC command over the WebSocket bridge, giving Godot time to save state and exit cleanly via `get_tree().quit()`.
*   **[ ] Wait-for-Exit Loop:** After initiating a graceful shutdown, wait for a configurable timeout (e.g., 5 seconds) for the process to exit organically.
*   **[ ] Forceful Termination (SIGKILL):** If the timeout is reached or an immediate kill is requested, send a SIGKILL (or equivalent OS signal like `taskkill` on Windows) to the process handle.
*   **[ ] Resource Cleanup:** Ensure all associated resources (WebSocket connections, stream readers, file handles) are properly closed after the process terminates.

---

## 2. IPC Bridge (WebSocket RPC) Implementation

### 2.1. Backend WebSocket Client
*   **[ ] WebSocket Library Integration:** Integrate a robust WebSocket client library (e.g., `websockets` for Python, `ws` for Node.js).
*   **[ ] Connection Management:** Implement logic to connect to the specific port exposed by the Godot Bridge Plugin (port should be dynamically assigned or configurable).
*   **[ ] Auto-Reconnect Logic:** Implement exponential backoff reconnect logic. If the connection drops, attempt to reconnect periodically (e.g., 1s, 2s, 4s, 8s).
*   **[ ] Event Hooks:** Expose `on_connect`, `on_disconnect`, and `on_message` callbacks to the rest of the backend system.

### 2.2. Godot Bridge Plugin WebSocket Server
*   **[ ] Plugin Structure Creation:** Create a new Godot plugin structure (`addons/age_bridge/plugin.cfg`, `addons/age_bridge/age_bridge.gd`).
*   **[ ] `WebSocketServer` Instantiation:** Utilize Godot's built-in `WebSocketServer` or `WebSocketPeer` (depending on Godot 3.x vs 4.x specifics) within an Autoload/Singleton script managed by the plugin.
*   **[ ] Network Processing Loop:** Implement the `_process(delta)` loop to actively call `poll()` on the WebSocket server and process connection/disconnection/data events.
*   **[ ] Authentication/Security (Optional but recommended):** Implement a simple token handshake mechanism upon connection to prevent unauthorized access to the engine API.

### 2.3. JSON-RPC 2.0 Implementation
*   **[ ] Protocol Definition:** Formally define the JSON-RPC structure for requests: `{"jsonrpc": "2.0", "method": "...", "params": [...], "id": 1}`.
*   **[ ] Serialization/Deserialization Helpers:** Create helper functions on both the Backend and Godot sides to parse raw strings to dictionaries and vice versa.
*   **[ ] Godot Request Router:** Implement a centralized dispatcher in the Godot plugin that reads the `"method"` string and routes the call to the corresponding GDScript function.
*   **[ ] Response Formulation:** Ensure all Godot functions return appropriate JSON-RPC responses, including error objects for invalid requests or execution failures: `{"jsonrpc": "2.0", "result": ..., "id": 1}` or `{"jsonrpc": "2.0", "error": {"code": ..., "message": ...}, "id": 1}`.

### 2.4. Message Queuing & State Handling
*   **[ ] Outbound Request Queue:** In the AGE Backend, implement a queue for outgoing requests. If the WebSocket is disconnected, push requests to this queue.
*   **[ ] Queue Processing:** Upon successful (re)connection, flush the queue, sending pending requests sequentially.
*   **[ ] Request Timeout Handling:** Assign a timeout to every JSON-RPC request. If a response with the matching `"id"` isn't received within the timeframe, reject the associated Promise/Future and alert the caller.

---

## 3. Programmatic Scene/Node Manipulation API

### 3.1. GDScript CRUD Handlers
*   **[ ] `Scene.Open` & `Scene.Save`:** Implement logic using `ResourceLoader.load()` and `get_tree().change_scene_to_file()`, and `PackedScene.pack()` / `ResourceSaver.save()`.
*   **[ ] `Node.AddChild`:** Implement logic to retrieve the parent node via `get_node()`, instantiate a new node of `node_type`, call `add_child()`, and optionally set its `owner` to the scene root.
*   **[ ] `Node.Remove`:** Implement logic to safely call `queue_free()` on the targeted node and remove it from its parent.
*   **[ ] `Node.CallMethod`:** Use Godot's `callv(method_name, args)` functionality to dynamically invoke methods on a target node.

### 3.2. Property Type Serialization
*   **[ ] Godot-to-JSON Converter:** Write a comprehensive converter function in GDScript that checks `typeof(value)`. Convert types like `Vector2`, `Vector3`, `Color`, `Transform3D` into structured JSON dictionaries (e.g., `{"type": "Vector3", "x": 0, "y": 1, "z": 0}`).
*   **[ ] JSON-to-Godot Parser:** Write the inverse function that takes the structured dictionary and reconstructs the native Godot object before applying it via `set()`.
*   **[ ] Object Reference Handling:** Implement a strategy for handling NodePaths and Object references (e.g., serializing them as string paths).

### 3.3. Error Handling for API Calls
*   **[ ] Node Path Validation:** Before executing any operation, verify the node exists using `has_node()`. Return a specific "Node Not Found" JSON-RPC error if false.
*   **[ ] Property Validation:** Before `SetProperty` or `GetProperty`, verify the property exists on the object.
*   **[ ] Type Checking:** Ensure the value provided in `SetProperty` matches the expected type of the property, returning an error if a mismatch occurs.
*   **[ ] Catch-All Exception Handling:** Wrap GDScript execution logic in safe checks to prevent script crashes from taking down the whole WebSocket server.

### 3.4. High-Level AGE Backend API
*   **[ ] API Class Wrapper:** Create a facade class in the AGE Backend (e.g., `GodotSceneAPI`) that exposes asynchronous methods for all supported RPC calls.
*   **[ ] Promise/Async-Await Interface:** Ensure every method returns a Promise or utilizes async/await, resolving with the JSON-RPC `"result"` or rejecting with the `"error"`.
*   **[ ] Agent-Friendly Abstractions:** Create simplified wrapper functions specifically designed for AI agents, abstracting away complex paths or Godot-specific jargon where possible.

---

## 4. Context-Aware Editing Implementation

### 4.1. EditorSelection Hooks
*   **[ ] Accessing EditorInterface:** In the Bridge Plugin (when running in Editor mode), access `EditorInterface.get_selection()`.
*   **[ ] Signal Connection:** Connect to the `selection_changed` signal.
*   **[ ] Emit Selection Event:** When the signal fires, gather the paths of currently selected nodes and send a `SelectionChanged` event payload over the WebSocket to the AGE Backend.

### 4.2. SceneTree Signal Hooks
*   **[ ] Connect to SceneTree Events:** Connect to `get_tree().node_added`, `node_removed`, and `node_renamed` signals.
*   **[ ] Filter Irrelevant Nodes:** Implement filtering to ignore internal editor nodes or dynamically generated transient nodes, focusing only on relevant scene nodes.
*   **[ ] Emit Graph Change Events:** Send structured JSON payloads to the backend describing the exact change (e.g., `{"event": "node_added", "path": "/root/World/NewNode", "type": "Sprite2D"}`).

### 4.3. Lightweight Shadow DOM
*   **[ ] Data Structure Design:** Implement an in-memory tree data structure in the AGE Backend that mirrors the Godot scene hierarchy.
*   **[ ] State Synchronization Logic:** Create event listeners in the backend that consume the `node_added`, `node_removed`, and `node_renamed` WebSocket events and apply the mutations to the shadow DOM.
*   **[ ] Initial Sync:** Upon connection, send a request to Godot to dump the entire current scene tree to initialize the shadow DOM.

### 4.4. `GetContext()` API
*   **[ ] Aggregate Current State:** Implement the `GetContext()` method to combine the shadow DOM state, the current selection array, and metadata about the active scene.
*   **[ ] Delta Formatting (Optional):** Calculate and return a summary of recent changes if the agent requests a "diff" rather than the absolute state.
*   **[ ] Fast Retrieval:** Ensure this API call returns instantly by querying the local shadow DOM rather than making a synchronous RPC call to Godot.

---

## 5. Live Game Preview Embedding

### 5.1. Viewport Capture Mechanism (Godot Side)
*   **[ ] Accessing the Root Viewport:** Obtain a reference to `get_tree().root`.
*   **[ ] Triggering Texture Update:** Ensure the viewport is set to update its texture.
*   **[ ] Retrieving Image Data:** Use `viewport.get_texture().get_image()` to capture the raw pixel data. Note: this operation can be slow and should be optimized (e.g., capturing at a lower frequency or resolution).

### 5.2. Frame Encoding and Transmission
*   **[ ] Image Compression:** Compress the raw `Image` data into a JPEG or WebP byte array using Godot's built-in `save_jpg_to_buffer()` or `save_webp_to_buffer()`.
*   **[ ] Base64 Encoding (Optional):** Depending on the WebSocket setup, convert the byte buffer to a Base64 string, or send it directly as binary payload.
*   **[ ] Target Framerate Limiting:** Implement a timer to restrict frame capture and transmission to a specific rate (e.g., 15 or 30 FPS) to prevent network saturation.

### 5.3. Frontend Canvas Rendering
*   **[ ] WebSocket Frame Listener:** Create a frontend component (React, Vue, HTML5) that listens for incoming binary or Base64 frame payloads.
*   **[ ] HTML5 Canvas Drawing:** Implement an efficient mechanism to draw the received image data onto an HTML `<canvas>` element (e.g., using `createImageBitmap` and `requestAnimationFrame`).
*   **[ ] Aspect Ratio Handling:** Ensure the canvas dynamically resizes or letterboxes the incoming stream to maintain the correct aspect ratio.

### 5.4. Input Capturing & Translation
*   **[ ] Frontend Event Listeners:** Attach `mousedown`, `mouseup`, `mousemove`, `keydown`, and `keyup` event listeners to the frontend `<canvas>`.
*   **[ ] Coordinate Normalization:** Translate frontend mouse coordinates (relative to the canvas) into Godot viewport coordinates.
*   **[ ] Payload Construction:** Serialize the input events into JSON (e.g., `{"type": "mouse_motion", "position": [x, y]}`).
*   **[ ] Godot Input Injection:** Create a specific RPC endpoint in the Bridge Plugin that receives these payloads, reconstructs `InputEventMouse` or `InputEventKey` objects, and feeds them into the engine using `Input.parse_input_event()`.
