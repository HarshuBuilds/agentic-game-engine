# Module 10: Advanced NPC & Game Systems - Actionable Implementation Tasks

## Phase 1: Foundation (Weeks 1-3)

### Task 1.1: Implement Rig Detection
- [ ] **Skeleton Analysis System:** Create a parser to read the imported 3D model's skeletal hierarchy. Implement heuristics based on naming conventions (e.g., "head", "spine_01", "L_upperarm") and hierarchical topology (child/parent relationships) to identify key bone nodes (root, spine, head, limbs).
- [ ] **Auto-Mapping Engine:** Develop an algorithm to automatically map the detected skeleton structure to the engine's standardized generic humanoid and quadruped rigs. Create a mapping profile format (e.g., JSON/XML) to store these mappings.
- [ ] **Manual Override UI (Fallback):** Build a UI tool in the engine editor that visualizes the skeletal hierarchy and standard rig side-by-side, allowing developers to manually assign or override bone mappings when the auto-mapping algorithm fails.

### Task 1.2: Implement Animation Retargeting
- [ ] **Real-Time Retargeting Core:** Implement a real-time animation translation layer. Use Inverse Kinematics (IK) solvers (e.g., FABRIK or CCD) to adjust bone transformations so that foot planting and hand placements are preserved when applying standard animations to character models with different proportions.
- [ ] **Procedural Blend Spaces:** Create a blend space system (1D/2D) that recalculates transition points dynamically based on the retargeted skeletal parameters, enabling smooth transitions like walk-to-run.
- [ ] **Animation Caching System:** Implement a caching mechanism for frequently retargeted animation frames. Store the solved joint transformations for active characters in memory to reduce runtime CPU/GPU overhead.

### Task 1.3: Setup Navmesh and Pathfinding
- [ ] **Navmesh Generation Core:** Integrate or build a navmesh generation library (e.g., Recast). Implement the extraction of geometry data from the scene to bake static navmeshes.
- [ ] **Dynamic Navmesh Updates:** Extend the navmesh system to support real-time local updates. Hook into the procedural generation and destructible environment events to trigger partial navmesh rebakes asynchronously.
- [ ] **Basic A* and Hierarchical Pathfinding:** Implement standard A* pathfinding. Extend it to support a hierarchical graph for fast long-distance queries (e.g., node-to-node across rooms/zones), switching to localized obstacle avoidance (e.g., RVO/Detour) when close to the target or other entities.
- [ ] **Cost Surfaces Integration:** Implement terrain analysis to assign varying traversal costs to different navmesh polygons (e.g., roads are cheaper than swamps), which modifies the A* heuristic.

## Phase 2: Brain (Weeks 4-6)

### Task 2.1: Develop Utility-based Activity Graph
- [ ] **Activity Node System:** Define base classes for 'Activities' (e.g., Sleep, Work, Leisure). Each activity should have preconditions, execution logic, and completion states. Include daily scheduling structures.
- [ ] **Utility Scoring Engine:** Implement a utility-based decision system. Each available activity calculates a score based on internal NPC stats (hunger, fatigue), external world state, and time of day to determine the most appropriate action.
- [ ] **Dynamic Interruption & Resumption:** Create an event-driven interrupt system. When a high-priority event occurs (e.g., attacked by player, sudden rain), the current activity is pushed to a stack, and an interrupt activity executes. Implement logic to pop the stack and resume the original schedule or find an alternative valid activity.

### Task 2.2: Implement Short-Term Memory
- [ ] **Sensory Buffer:** Create a temporal ring buffer attached to the NPC's perception component (vision/hearing cones). Log immediate sensory data (e.g., "I just saw the player drop an apple").
- [ ] **Memory Decay Mechanism:** Implement a tick-based decay function where sensory entries lose "salience" rapidly over time unless reinforced.
- [ ] **Promotion to Episodic:** Add a threshold check where if a sensory event's salience/importance exceeds a specific value, it is serialized and moved into the Episodic Memory pool.

### Task 2.3: Implement Semantic Memory Structure
- [ ] **Knowledge Database:** Implement a lightweight, queryable structure per NPC to hold general facts about the world and relationships ("The King is bad", "Fire burns").
- [ ] **Belief System Integration:** Hook the semantic memory into the utility scoring engine, so beliefs act as modifiers or biases to activity decisions and dialogue.

## Phase 3: Interaction (Weeks 7-9)

### Task 3.1: Build Dynamic Dialogue Tree Editor
- [ ] **Node-Based Visual Editor:** Create an editor window in the engine for designing dialogue trees with nodes for NPC lines, Player choices, and context preconditions.
- [ ] **Topic Stack Architecture:** Implement a stack-based dialogue state machine. Allow players to pivot between topics. The NPC pushes the previous context to the stack and can naturally return to it later.

### Task 3.2: Integrate Episodic Memory with Dialogue Preconditions
- [ ] **Event Logging & Emotional Tagging:** Finalize the Episodic Memory data structure to store specific events the NPC experienced with associated Emotional Valences (fear, joy, anger).
- [ ] **Precondition Evaluator:** In the dialogue system, add a condition evaluator that gates dialogue options based on the NPC's Episodic and Semantic memory, relationship with the player, and current world state.
- [ ] **Memory Pruning Task:** Create a background garbage collection job that gradually forgets or consolidates older or less emotionally significant episodic events.

### Task 3.3: Generative LLM Integration (Dialogue)
- [ ] **LLM API Hooks:** Implement asynchronous hooks to communicate with external/local LLMs for specific generative dialogue nodes.
- [ ] **Context Builder:** Write logic to construct the LLM prompt using the NPC's memory, persona, and current dialogue context to generate unique responses.
- [ ] **Safety & Consistency Filter:** Add a post-processing filtering layer on generative responses to ensure they adhere to game lore and don't break logic.

## Phase 4: Ecosystem (Weeks 10-12)

### Task 4.1: Implement Procedural Spawning Hooks
- [ ] **Density Map Integration:** Read procedural density maps provided by the procedural engine to dictate the number and type of NPCs to spawn in a given area.
- [ ] **Archetype Generator:** Create a system that procedurally generates NPCs at spawn points with varying stats, visual features (hooked into the character pipeline), and initial localized Semantic Memories.

### Task 4.2: Implement Dynamic Quests
- [ ] **Need-to-Quest Translator:** Create a system that monitors NPC utility systems. If an NPC determines a high need (e.g., "I need wood for the fire"), dynamically generate a quest object for the player.
- [ ] **World Impact Callbacks:** Add completion callbacks to these generated quests that directly alter the requesting NPC's memory and subsequent behavior upon success or failure.

### Task 4.3: Refine Deadlock Resolution and Pathfinding
- [ ] **Collision Priority System:** Implement rules for narrow spaces where two NPCs block each other. Assign priority (e.g., higher social status, activity urgency) to determine who yields.
- [ ] **Pathing Fallbacks:** If a destination becomes completely unreachable, implement a timeout state. The NPC should wait briefly, attempt a secondary path, or abandon the task and select a new one from its schedule via the Utility Engine.

### Task 4.4: Polish and Performance Optimization
- [ ] **System-Wide Profiling:** Profile the Character Pipeline, Navmesh Updates, and Utility scoring across a large population of NPCs.
- [ ] **Optimization Passes:** Apply spatial partitioning to limit AI updates and sensory checks. Tune memory limits for the Layered Memory System.
