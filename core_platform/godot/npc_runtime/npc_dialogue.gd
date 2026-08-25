class_name NPCDialogue
extends Node

signal llm_requested(prompt: String)
signal line_ready(line: String)

const DEFAULT_NODES: Dictionary = {
	"root": {
		"text": "Hello, traveler.",
		"choices": [
			{"text": "Ask about work.", "next": "work", "condition": ""},
			{"text": "Leave.", "next": "", "condition": ""}
		],
		"llm_hook": false
	},
	"work": {
		"text": "Plenty to do, if you have coin.",
		"choices": [],
		"llm_hook": false
	}
}

var nodes: Dictionary = {}
var topic_stack: Array[String] = []

var _pending_prompt: String = ""
var _pending_response: String = ""


func _init() -> void:
	nodes = DEFAULT_NODES.duplicate(true)


func load_tree(tree: Dictionary) -> void:
	nodes = tree


func push_topic(topic_id: String) -> void:
	topic_stack.push_back(topic_id)


func pop_topic() -> String:
	if topic_stack.is_empty():
		return ""
	return topic_stack.pop_back()


func current_topic() -> String:
	if topic_stack.is_empty():
		return ""
	return str(topic_stack.back())


# Condition DSL: "" always true; "fact:>keyword" / "fact:keyword" checks semantic facts;
# "valence:<n>" with optional operator >, <, >=, <=, = compares average episodic valence.
func evaluate_condition(condition: String, memory: NPCMemory) -> bool:
	var cond := condition.strip_edges()
	if cond.is_empty():
		return true
	if cond.begins_with("fact:"):
		var kw := cond.substr(5).strip_edges()
		if kw.begins_with(">"):
			kw = kw.substr(1).strip_edges()
		return not memory.query_facts(kw).is_empty()
	if cond.begins_with("valence:"):
		var expr := cond.substr(8).strip_edges()
		var op := ">="
		for candidate in [">=", "<=", ">", "<", "="]:
			if expr.begins_with(candidate):
				op = candidate
				expr = expr.substr(candidate.length()).strip_edges()
				break
		var target := expr.to_float()
		var value := memory.average_valence()
		if op == ">":
			return value > target
		if op == "<":
			return value < target
		if op == "<=":
			return value <= target
		if op == "=":
			return absf(value - target) < 0.001
		return value >= target
	return false


func get_next(node_id: String, memory: NPCMemory) -> Variant:
	if not nodes.has(node_id):
		return null
	var node: Dictionary = nodes[node_id]
	var choices: Variant = node.get("choices", [])
	if not (choices is Array):
		return null
	for choice in choices:
		if not (choice is Dictionary):
			continue
		var cond := str(choice.get("condition", ""))
		if evaluate_condition(cond, memory):
			var next_id: Variant = choice.get("next", null)
			if next_id == null or str(next_id).is_empty():
				return null
			return next_id
	return null


func node_text(node_id: String) -> String:
	if not nodes.has(node_id):
		return ""
	var node: Dictionary = nodes[node_id]
	return str(node.get("text", ""))


func first_node_id() -> String:
	if nodes.is_empty():
		return ""
	return str(nodes.keys()[0])


func generate_line(prompt: String) -> String:
	_pending_prompt = prompt
	llm_requested.emit(prompt)
	return _pending_response


func respond_line(text: String) -> void:
	_pending_response = text
	line_ready.emit(text)


func pending_prompt() -> String:
	return _pending_prompt
