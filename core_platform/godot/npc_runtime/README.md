# NPC Runtime (Godot 4.3)

Layered NPC runtime for Godot 4.3: memory, schedule, dialogue, and a composing brain.

## Files

- `npc_memory.gd` — `NPCMemory`: short-term ring buffer (max 20, salience decay), episodic memories (`valence -1..1`, `importance`, `day_time`), semantic facts (`key -> weight`), JSON persistence to `user://npc_<id>_memory.json`.
- `npc_schedule.gd` — `NPCSchedule`: hourly activity graph with priorities, interrupts via stack + resume timer (`schedule_resumed`), utility-based `choose_activity`.
- `npc_dialogue.gd` — `NPCDialogue`: topic stack, node tree `{id: {text, choices: [{text, next, condition}], llm_hook}}`, condition DSL, LLM placeholder (`llm_requested` / `respond_line`).
- `npc_brain.gd` — `NPCBrain`: composes the three as children; exports `npc_id`, `persona`, `visual_seed`.

## Usage

Attach `NPCBrain` from code (it builds its children itself):

```gdscript
extends CharacterBody2D

var brain: NPCBrain

func _ready() -> void:
	brain = NPCBrain.new()
	brain.npc_id = "guard_01"
	brain.persona = {"name": "Aldric", "role": "guard", "traits": {"loyal": 0.9}}
	add_child(brain)

	brain.schedule.add_activity("patrol", 6, 18, 5.0)
	brain.schedule.add_activity("sleep", 22, 6, 3.0)

	brain.dialogue.load_tree({
		"root": {
			"text": "Halt. State your business.",
			"choices": [
				{"text": "Ask about the raid.", "next": "raid", "condition": "fact:>raid"},
				{"text": "Goodbye.", "next": "", "condition": ""}
			],
			"llm_hook": false
		},
		"raid": {
			"text": "We lost good people in the last raid.",
			"choices": [],
			"llm_hook": false
		}
	})

func _physics_process(delta: float) -> void:
	brain.tick(delta)

func interact(player_lines: Array) -> String:
	return brain.talk(player_lines)
```

`tick(delta)` decays memory salience and emits `activity_changed(name)` when the scheduled activity changes. `talk(lines)` walks the dialogue tree using memory conditions and falls back to the LLM hook:

```gdscript
brain.dialogue.llm_requested.connect(func(prompt): brain.dialogue.respond_line("Hmm."))
```

### Memory API

```gdscript
brain.memory.remember("saw a wolf", 0.9)      # short-term ring buffer
brain.memory.add_episodic("wolf attack", -0.7, 0.9)
brain.memory.promote_if_salient(0.5)          # salient short-term -> episodic
brain.memory.learn_fact("fears wolves", 2.0)
brain.memory.query_facts("wolves")
brain.memory.forget_weak(1.0)
brain.save_memory()                            # user://npc_guard_01_memory.json
brain.load_memory()
```

### Schedule interrupts

```gdscript
brain.schedule.interrupt("flee", 4.0)          # after 4s emits schedule_resumed(previous)
```

### Condition DSL

| Condition            | Meaning                                    |
| -------------------- | ------------------------------------------ |
| `""`                 | always true                                |
| `fact:>keyword`      | semantic fact key contains `keyword`       |
| `valence:<n>`        | average episodic valence `< n`             |
| `valence:>=n` etc.   | operators `>`, `<`, `>=`, `<=`, `=` supported |

## Archetype generator (TypeScript side)

`src/npc/archetypes.ts` generates deterministic NPC archetypes and exports GDScript snippets:

```ts
import { ArchetypeGenerator, exportNpcGd, writeManifest } from './archetypes.js';

const gen = new ArchetypeGenerator(42);
const arch = gen.deriveArchetype('Marta', { role: 'merchant', density: 0.6 });
const gd = exportNpcGd(arch);           // paste into a Godot script
writeManifest('./npcs', [arch]);        // archetypes.json manifest
```
