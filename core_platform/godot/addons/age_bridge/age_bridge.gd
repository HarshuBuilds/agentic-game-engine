@tool
extends EditorPlugin

const BRIDGE_SCRIPT := preload("res://addons/age_bridge/bridge_node.gd")

var _bridge: Node = null


func _enter_tree() -> void:
	_bridge = BRIDGE_SCRIPT.new() as Node
	_bridge.name = "AgeBridgeNode"
	add_child(_bridge)


func _exit_tree() -> void:
	if _bridge != null and is_instance_valid(_bridge):
		remove_child(_bridge)
		_bridge.queue_free()
	_bridge = null
