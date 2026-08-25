class_name NPCSchedule
extends Node

signal schedule_resumed(activity_name: String)
signal interrupt_started(activity_name: String, duration: float)

var activities: Array[Dictionary] = []

var _interrupts: Array[Dictionary] = []
var _last_scheduled: String = ""


func add_activity(activity_name: String, hour_start: int, hour_end: int, priority: float = 1.0) -> void:
	activities.append({
		"name": activity_name,
		"hour_start": hour_start,
		"hour_end": hour_end,
		"priority": priority,
	})


func clear_activities() -> void:
	activities.clear()


func current_activity(hour: int) -> Dictionary:
	var best: Dictionary = {}
	var best_priority := -INF
	for act in activities:
		if _active_at(act, hour):
			var p := float(act.get("priority", 0.0))
			if p > best_priority:
				best_priority = p
				best = act
	if not best.is_empty():
		_last_scheduled = str(best.get("name", ""))
	return best


func is_interrupted() -> bool:
	return not _interrupts.is_empty()


func interrupt(activity_name: String, duration: float) -> void:
	_interrupts.push_back({
		"name": activity_name,
		"remaining": maxf(duration, 0.0),
	})
	interrupt_started.emit(activity_name, duration)


func _process(delta: float) -> void:
	if _interrupts.is_empty():
		return
	var top: Dictionary = _interrupts.back()
	top["remaining"] = float(top["remaining"]) - delta
	if float(top["remaining"]) > 0.0:
		return
	_interrupts.pop_back()
	var resumed := _last_scheduled
	if not _interrupts.is_empty():
		resumed = str(_interrupts.back().get("name", ""))
	schedule_resumed.emit(resumed)


func choose_activity(candidates: Array[Dictionary], context: Dictionary) -> Dictionary:
	var best: Dictionary = {}
	var best_score := -INF
	for cand in candidates:
		var score := float(cand.get("priority", cand.get("base_priority", 0.0))) + need_factor(cand, context)
		if score > best_score:
			best_score = score
			best = cand
	return best


func need_factor(candidate: Dictionary, context: Dictionary) -> float:
	var needs: Variant = context.get("needs", {})
	if not (needs is Dictionary):
		return 0.0
	var needs_dict: Dictionary = needs
	if needs_dict.is_empty():
		return 0.0
	var key := str(candidate.get("need", ""))
	if key.is_empty():
		key = str(candidate.get("name", "")).to_lower()
	return float(needs_dict.get(key, 0.0))


func _active_at(act: Dictionary, hour: int) -> bool:
	var hs := int(act.get("hour_start", 0))
	var he := int(act.get("hour_end", 24))
	if hs == he:
		return false
	if hs < he:
		return hour >= hs and hour < he
	return hour >= hs or hour < he
