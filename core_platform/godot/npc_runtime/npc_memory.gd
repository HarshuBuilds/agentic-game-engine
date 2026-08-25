class_name NPCMemory
extends Node

const MAX_SHORT_TERM: int = 20
const DECAY_INTERVAL: float = 1.0
const DECAY_RATE: float = 0.05
const SALIENCE_FLOOR: float = 0.01

@export var npc_id: String = "npc_0"

var short_term: Array[Dictionary] = []
var episodic: Array[Dictionary] = []
var semantic: Dictionary = {}

var _decay_accum: float = 0.0


func _process(delta: float) -> void:
	_decay_accum += delta
	while _decay_accum >= DECAY_INTERVAL:
		_decay_accum -= DECAY_INTERVAL
		decay()


func remember(text: String, salience: float = 1.0) -> void:
	short_term.append({
		"text": text,
		"salience": clampf(salience, 0.0, 1.0),
		"ts": Time.get_unix_time_from_system(),
	})
	if short_term.size() > MAX_SHORT_TERM:
		short_term.pop_front()


func decay(amount: float = DECAY_RATE) -> void:
	var kept: Array[Dictionary] = []
	for entry in short_term:
		var s := maxf(float(entry["salience"]) - amount, 0.0)
		if s > SALIENCE_FLOOR:
			entry["salience"] = s
			kept.append(entry)
	short_term = kept


func add_episodic(event: String, valence: float = 0.0, importance: float = 0.5, day_time: float = -1.0) -> void:
	var dt := day_time
	if dt < 0.0:
		var t := Time.get_time_dict_from_system()
		dt = float(t["hour"]) + float(t["minute"]) / 60.0
	episodic.append({
		"event": event,
		"valence": clampf(valence, -1.0, 1.0),
		"importance": clampf(importance, 0.0, 1.0),
		"day_time": dt,
	})


func promote_if_salient(threshold: float = 0.5) -> int:
	var promoted: int = 0
	var kept: Array[Dictionary] = []
	for entry in short_term:
		if float(entry["salience"]) >= threshold:
			add_episodic(str(entry["text"]), 0.0, clampf(float(entry["salience"]), 0.0, 1.0))
			promoted += 1
		else:
			kept.append(entry)
	short_term = kept
	return promoted


func learn_fact(fact: String, weight: float = 1.0) -> void:
	semantic[fact] = float(semantic.get(fact, 0.0)) + weight


func forget_weak(min_weight: float) -> int:
	var removed: int = 0
	for key in semantic.keys():
		if float(semantic[key]) < min_weight:
			semantic.erase(key)
			removed += 1
	return removed


func query_facts(keyword: String) -> Array:
	var results: Array = []
	var needle := keyword.to_lower()
	if needle.is_empty():
		return results
	for key in semantic.keys():
		if str(key).to_lower().contains(needle):
			results.append(key)
	return results


func average_valence() -> float:
	if episodic.is_empty():
		return 0.0
	var total := 0.0
	for entry in episodic:
		total += float(entry["valence"])
	return total / float(episodic.size())


func save() -> bool:
	var payload := {
		"npc_id": npc_id,
		"short_term": short_term,
		"episodic": episodic,
		"semantic": semantic,
	}
	var file := FileAccess.open(_save_path(), FileAccess.WRITE)
	if file == null:
		return false
	file.store_string(JSON.stringify(payload, "\t"))
	file.close()
	return true


func load_memory() -> bool:
	var file := FileAccess.open(_save_path(), FileAccess.READ)
	if file == null:
		return false
	var parsed: Variant = JSON.parse_string(file.get_as_text())
	file.close()
	if not (parsed is Dictionary):
		return false
	var data: Dictionary = parsed
	short_term.clear()
	for entry in data.get("short_term", []):
		if entry is Dictionary:
			short_term.append({
				"text": str(entry.get("text", "")),
				"salience": float(entry.get("salience", 0.0)),
				"ts": float(entry.get("ts", 0.0)),
			})
	episodic.clear()
	for entry in data.get("episodic", []):
		if entry is Dictionary:
			episodic.append({
				"event": str(entry.get("event", "")),
				"valence": float(entry.get("valence", 0.0)),
				"importance": float(entry.get("importance", 0.0)),
				"day_time": float(entry.get("day_time", 0.0)),
			})
	semantic.clear()
	var sem: Variant = data.get("semantic", {})
	if sem is Dictionary:
		for key in sem.keys():
			semantic[str(key)] = float(sem[key])
	return true


func _save_path() -> String:
	return "user://npc_%s_memory.json" % npc_id
