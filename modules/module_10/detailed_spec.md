# Module 10: Advanced NPC & Game Systems - Detailed Specification

## 1. Overview
This module defines the architecture, pipeline, and systems required for Advanced Non-Player Characters (NPCs) and the surrounding game systems within the Agentic Game Engine. The focus is on creating autonomous, context-aware, and memory-driven NPCs capable of procedural interactions, dynamic dialogue, and complex scheduling.

## 2. Character Pipeline (Rig Detection & Retargeting)
The character pipeline ensures that any humanoid or quadrupedal model can be seamlessly integrated into the engine, automatically rigged, and animated.

### 2.1 Rig Detection
- **Skeleton Analysis:** The system parses the imported model's skeleton hierarchy to identify key bones (root, spine, head, limbs) using naming conventions and hierarchical topology.
- **Auto-Mapping:** Maps the detected skeleton to the engine's standardized generic humanoid/quadruped rig.
- **Fallback Mechanism:** If auto-mapping fails, provides a UI for manual bone assignment.

### 2.2 Animation Retargeting
- **Real-Time Retargeting:** Translates animations from the standard rig to the target character's specific proportions on the fly using Inverse Kinematics (IK) to preserve foot planting and hand placements.
- **Blend Spaces:** Supports procedural blend spaces (e.g., walk-to-run transitions) tailored to the retargeted skeletal parameters.
- **Performance:** Caches retargeted animation frames for frequently used characters to minimize runtime overhead.

## 3. NPC Behavior Engine
The Behavior Engine drives the daily routines, navigation, and decision-making of the NPCs.

### 3.1 Schedules & Routines
- **Activity Graph:** NPCs have a daily schedule defined as an activity graph (e.g., Sleep -> Work -> Leisure).
- **Dynamic Interruption:** Schedules can be interrupted by dynamic events (e.g., weather changes, player actions). The NPC will attempt to resume the schedule or find an alternative valid activity.
- **Utility-Based AI:** Uses a utility scoring system to determine the most appropriate action when multiple valid activities are available.

### 3.2 Navmesh & Pathfinding
- **Dynamic Navmesh:** The navmesh updates in real-time to account for procedural generation and destructible environments.
- **Hierarchical Pathfinding:** Uses A* with a hierarchical abstraction for long-distance travel, seamlessly switching to localized obstacle avoidance (e.g., RVO/Detour) when near other entities.
- **Cost Surfaces:** Different terrains and areas have varying traversal costs (e.g., roads are cheaper than swamps), influencing the NPC's chosen path.

### 3.3 Deadlock Resolution
- **Collision Deadlocks:** If two NPCs block each other in a narrow corridor, the engine assigns priority based on a set of rules (e.g., higher social status, current activity urgency) to determine who yields.
- **Pathing Deadlocks:** If a destination becomes unreachable, the NPC will wait for a short duration, attempt a secondary path, or abandon the task and select a new one from its schedule.

## 4. Layered NPC Memory System
NPCs maintain an internal state of the world to drive realistic interactions and dialogue.

### 4.1 Short-Term Memory
- **Sensory Buffer:** Stores immediate sensory data (sight, sound) for a brief period (e.g., "I just saw the player drop an apple").
- **Decay:** Information decays rapidly unless deemed important enough to transfer to Episodic Memory.

### 4.2 Episodic Memory
- **Event Logging:** Records specific events the NPC experienced (e.g., "The player attacked me yesterday near the market").
- **Emotional Tagging:** Events are tagged with emotional valences (fear, joy, anger) which influence future reactions.
- **Pruning:** Older or less emotionally significant events are gradually forgotten or consolidated.

### 4.3 Semantic Memory
- **World Knowledge:** Stores general facts about the world and relationships (e.g., "The King is bad", "Fire burns").
- **Belief System:** Semantic memory forms the basis of the NPC's beliefs and biases, affecting their decisions and dialogue.

## 5. Dynamic Dialogue Trees
The dialogue system moves beyond static trees to provide context-aware, memory-driven conversations.

### 5.1 Contextual Node Selection
- **Preconditions:** Dialogue options are gated by the NPC's memory state, relationship with the player, and current world state.
- **Topic Stacks:** Allows players to pivot between topics. The NPC remembers the previous context and can naturally return to it.

### 5.2 Generative Integration
- **LLM Hooks:** Specific dialogue nodes can trigger an LLM request, using the NPC's memory and persona as context to generate unique responses.
- **Safety & Consistency:** Generative responses are filtered to ensure they adhere to the lore and do not break game logic.

## 6. Procedural Generation Hooks
The NPC system is tightly coupled with the engine's procedural generation capabilities.

### 6.1 Spawning & Population
- **Density Maps:** The procedural engine provides density maps that dictate the number and type of NPCs to spawn in a given area.
- **Archetype Generation:** NPCs are procedurally generated with varying stats, visual features (using the character pipeline), and initial semantic memories based on their spawn location.

### 6.2 Dynamic Quests
- **Need-Based Generation:** If an NPC's utility system determines a high need (e.g., "I need wood for the fire"), the procedural engine can generate a corresponding quest for the player.
- **World Impact:** Completing these procedural quests alters the NPC's memory and subsequent behavior.

## 7. Implementation Roadmap
1. **Phase 1: Foundation (Weeks 1-3)**
   - Implement Rig Detection and basic Retargeting.
   - Setup basic A* pathfinding and Navmesh generation.
2. **Phase 2: Brain (Weeks 4-6)**
   - Develop Utility-based Activity Graph.
   - Implement Short-Term and Semantic Memory structures.
3. **Phase 3: Interaction (Weeks 7-9)**
   - Build Dynamic Dialogue Tree editor.
   - Integrate Episodic Memory with Dialogue preconditions.
4. **Phase 4: Ecosystem (Weeks 10-12)**
   - Implement Procedural Spawning hooks.
   - Refine Deadlock resolution and Navmesh updates.
   - Polish and Performance Optimization.
