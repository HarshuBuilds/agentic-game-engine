class_name NPCBrain
extends Node

signal activity_changed(activity_name: String)
signal spoke(line: String)

@export var npc_id: String = "npc_0"
@export var persona: Dictionary = {"name": "Unknown", "role": "villager", "traits": {}}
@export var visual_seed: int = 0

var memory: NPCMemory
var schedule: NPCSchedule
var dialogue: NPCDialogue
var current_activity_name: String = ""


func _init() -> void:
	memory = NPCMemory.new()
	memory.name = "Memory"
	schedule = NPCSchedule.new()
	schedule.name = "Schedule"
	dialogue = NPCDialogue.new()
	dialogue.name = "Dialogue"
	add_child(memory)
	add_child(schedule)
	add_child(dialogue)


func _ready() -> void:
	memory.npc_id = npc_id


func tick(delta: float) -> void:
	memory.npc_id = npc_id
	memory.decay()
	var hour: int = int(Time.get_time_dict_from_system()["hour"])
	var act := schedule.current_activity(hour)
	var active_name := ""
	if not act.is_empty():
		active_name = str(act.get("name", ""))
	if active_name != current_activity_name:
		current_activity_name = active_name
		activity_changed.emit(active_name)


func talk(player_lines: Array) -> String:
	for line in player_lines:
		memory.remember(str(line), 0.9)
	var node_id := "root" if dialogue.nodes.has("root") else dialogue.first_node_id()
	var response := ""
	for line in player_lines:
		var next_id: Variant = dialogue.get_next(node_id, memory)
		if next_id == null:
			break
		node_id = str(next_id)
		response = dialogue.node_text(node_id)
		if not response.is_empty():
			memory.remember(response, 0.7)
	if response.is_empty():
		response = dialogue.generate_line("%s (%s) heard: %s" % [
			str(persona.get("name", "NPC")),
			str(persona.get("role", "unknown")),
			_join_lines(player_lines),
		])
	spoke.emit(response)
	return response


func save_memory() -> bool:
	memory.npc_id = npc_id
	return memory.save()


func load_memory() -> bool:
	memory.npc_id = npc_id
	return memory.load_memory()


func _join_lines(lines: Array) -> String:
	var parts := PackedStringArray()
	for line in lines:
		parts.append(str(line))
	return ", ".join(parts)
