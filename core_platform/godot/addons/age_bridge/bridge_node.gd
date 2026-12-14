@tool
extends Node

const DEFAULT_PORT: int = 9743
const CAPTURE_FPS: float = 15.0
const TRACKED_PROPERTIES: Array[String] = [
	"position", "rotation", "scale", "visible", "size", "text",
]

var _token: String = ""
var _port: int = DEFAULT_PORT
var _tcp: TCPServer = TCPServer.new()
var _peers: Dictionary = {}
var _handlers: Dictionary = {}
var _capture_timer: Timer = null
var _rename_cache: Dictionary = {}
var _renames_dirty: bool = false


func _ready() -> void:
	_handlers = {
		"Scene.Open": _h_scene_open,
		"Scene.Save": _h_scene_save,
		"Scene.DumpTree": _h_dump_tree,
		"Node.AddChild": _h_node_add,
		"Node.Remove": _h_node_remove,
		"Node.SetProperty": _h_set_property,
		"Node.GetProperty": _h_get_property,
		"Node.CallMethod": _h_call_method,
		"Editor.GetContext": _h_get_context,
		"Editor.GetSelection": _h_get_selection,
		"Input.Inject": _h_input_inject,
		"Engine.Info": _h_engine_info,
		"Engine.Shutdown": _h_engine_shutdown,
		"System.Eval": _h_system_eval,
	}
	var port := DEFAULT_PORT
	var env_port := OS.get_environment("AGE_BRIDGE_PORT")
	if env_port != "" and env_port.is_valid_int():
		port = int(env_port)
	_port = port
	_token = OS.get_environment("AGE_BRIDGE_TOKEN")
	var err := _tcp.listen(port, "127.0.0.1")
	if err != OK:
		push_error("AGE Bridge failed to listen on port %d: %s" % [port, error_string(err)])
		set_process(false)
		return
	print("AGE Bridge listening on ws://127.0.0.1:%d" % port)
	get_tree().node_added.connect(_on_scene_tree_node_added)
	get_tree().node_removed.connect(_on_scene_tree_node_removed)
	get_tree().tree_changed.connect(_on_scene_tree_changed)
	var sel := EditorInterface.get_selection()
	if sel != null:
		sel.selection_changed.connect(_on_selection_changed)
	_capture_timer = Timer.new()
	_capture_timer.wait_time = 1.0 / CAPTURE_FPS
	_capture_timer.autostart = true
	_capture_timer.timeout.connect(_on_capture_tick)
	add_child(_capture_timer)


func _exit_tree() -> void:
	if get_tree() != null:
		if get_tree().node_added.is_connected(_on_scene_tree_node_added):
			get_tree().node_added.disconnect(_on_scene_tree_node_added)
		if get_tree().node_removed.is_connected(_on_scene_tree_node_removed):
			get_tree().node_removed.disconnect(_on_scene_tree_node_removed)
		if get_tree().tree_changed.is_connected(_on_scene_tree_changed):
			get_tree().tree_changed.disconnect(_on_scene_tree_changed)
	_tcp.stop()


func _process(_delta: float) -> void:
	if not _tcp.is_listening():
		return
	while _tcp.is_connection_available():
		var stream := _tcp.take_connection()
		var peer := WebSocketPeer.new()
		peer.accept_stream(stream)
		_peers[peer] = {"authed": false}
	for peer: WebSocketPeer in _peers.keys():
		peer.poll()
		while peer.get_ready_state() == WebSocketPeer.STATE_OPEN and peer.get_available_packet_count() > 0:
			_handle_packet(peer, peer.get_packet())
		if peer.get_ready_state() == WebSocketPeer.STATE_CLOSED:
			_peers.erase(peer)
	if _renames_dirty:
		_renames_dirty = false
		_flush_renames()


# ------------------------------------------------------------------ protocol


func _handle_packet(peer: WebSocketPeer, packet: PackedByteArray) -> void:
	var text := packet.get_string_from_utf8()
	var msg: Variant = JSON.parse_string(text)
	if not (msg is Dictionary):
		_peers.erase(peer)
		peer.close()
		return
	var state: Dictionary = _peers.get(peer, {"authed": false})
	if not bool(state.get("authed", false)):
		if str(msg.get("type", "")) != "auth" or not _token_ok(str(msg.get("token", ""))):
			_peers.erase(peer)
			peer.close()
			return
		_peers[peer] = {"authed": true}
		return
	_route(peer, msg)


func _route(peer: WebSocketPeer, msg: Dictionary) -> void:
	if not (msg.has("method") and msg["method"] is String):
		_send_error(peer, msg.get("id"), -32600, "invalid request")
		return
	var method_name := str(msg["method"])
	if not _handlers.has(method_name):
		_send_error(peer, msg.get("id"), -32601, "unknown method: %s" % method_name)
		return
	var outcome: Dictionary = (_handlers[method_name] as Callable).call(msg.get("params", {}))
	if bool(outcome.get("ok", false)):
		_send_result(peer, msg.get("id"), outcome.get("result"))
	else:
		_send_error(
			peer,
			msg.get("id"),
			int(outcome.get("code", -32000)),
			str(outcome.get("message", "error"))
		)


func _ok(result: Variant = null) -> Dictionary:
	return {"ok": true, "result": result}


func _param_err(message_text: String) -> Dictionary:
	return {"ok": false, "code": -32602, "message": message_text}


func _not_found(path_text: String) -> Dictionary:
	return {"ok": false, "code": -32000, "message": "node not found: %s" % path_text}


func _require(params: Dictionary, keys: Array) -> Dictionary:
	for key in keys:
		if not params.has(key):
			return _param_err("missing parameter '%s'" % str(key))
	return {}


func _send_result(peer: WebSocketPeer, id: Variant, result: Variant) -> void:
	if id == null:
		return
	_send_text(peer, JSON.stringify({"jsonrpc": "2.0", "id": id, "result": result}))


func _send_error(peer: WebSocketPeer, id: Variant, code: int, message_text: String) -> void:
	if id == null:
		id = 0
	_send_text(
		peer,
		JSON.stringify({
			"jsonrpc": "2.0",
			"id": id,
			"error": {"code": code, "message": message_text},
		})
	)


func _send_text(peer: WebSocketPeer, text: String) -> void:
	if peer.get_ready_state() != WebSocketPeer.STATE_OPEN:
		return
	peer.send_text(text)


func _notify_all(method_name: String, params: Dictionary) -> void:
	var text := JSON.stringify({"jsonrpc": "2.0", "method": method_name, "params": params})
	for peer: WebSocketPeer in _peers.keys():
		var state: Dictionary = _peers.get(peer, {})
		if bool(state.get("authed", false)):
			_send_text(peer, text)


func _has_authed_peer() -> bool:
	for peer: WebSocketPeer in _peers.keys():
		var state: Dictionary = _peers.get(peer, {})
		if bool(state.get("authed", false)) and peer.get_ready_state() == WebSocketPeer.STATE_OPEN:
			return true
	return false


func _token_ok(candidate: String) -> bool:
	return _token == "" or candidate == _token


func _close_peer(peer: WebSocketPeer) -> void:
	_peers.erase(peer)
	peer.close()


# ------------------------------------------------------------- scene helpers


func _edited_root() -> Node:
	return EditorInterface.get_edited_scene_root()


func _find_node(path_text: String) -> Node:
	var root := _edited_root()
	if root == null:
		return null
	var trimmed := path_text.strip_edges()
	if trimmed == "." or trimmed == "":
		return root
	if trimmed.begins_with("/"):
		return null
	trimmed = trimmed.trim_prefix("./")
	return root.get_node_or_null(NodePath(trimmed))


func _rel_path(node: Node) -> String:
	var root := _edited_root()
	if root == null or node == root:
		return "."
	return "./" + String(root.get_path_to(node))


func _selection_paths() -> Array:
	var out: Array = []
	var sel := EditorInterface.get_selection()
	if sel == null:
		return out
	for node in sel.get_selected_nodes():
		out.append(_rel_path(node))
	return out


func _tracked_props(n: Node) -> Dictionary:
	var out: Dictionary = {}
	for prop in TRACKED_PROPERTIES:
		var value: Variant = n.get(prop)
		if value != null:
			out[prop] = _variant_to_json(value)
	return out


func _in_edited_subtree(n: Node) -> bool:
	var root := _edited_root()
	if root == null or n == null:
		return false
	return n == root or root.is_ancestor_of(n)


# ------------------------------------------------------------------- handlers


func _h_scene_open(params: Dictionary) -> Dictionary:
	var bad := _require(params, ["path"])
	if not bad.is_empty():
		return bad
	var scene_path := str(params["path"])
	if not FileAccess.file_exists(scene_path):
		return _param_err("scene file not found: %s" % scene_path)
	var err := EditorInterface.open_scene_from_path(scene_path)
	if err != OK:
		return {"ok": false, "code": -32000, "message": "failed to open scene: %s" % error_string(err)}
	return _ok({"path": scene_path})


func _h_scene_save(_params: Dictionary) -> Dictionary:
	var root := _edited_root()
	if root == null:
		return {"ok": false, "code": -32000, "message": "no scene is open"}
	var err := EditorInterface.save_scene()
	if err != OK:
		return {"ok": false, "code": -32000, "message": "failed to save scene: %s" % error_string(err)}
	return _ok({"path": root.scene_file_path})


func _h_dump_tree(_params: Dictionary) -> Dictionary:
	var root := _edited_root()
	var result := {"scene_path": "", "root": null}
	if root != null:
		result["scene_path"] = root.scene_file_path
		result["root"] = _dump_node(root)
	return _ok(result)


func _dump_node(n: Node) -> Dictionary:
	var children: Array = []
	for child in n.get_children():
		children.append(_dump_node(child))
	return {
		"name": String(n.name),
		"class": n.get_class(),
		"path": _rel_path(n),
		"children": children,
		"properties": _tracked_props(n),
	}


func _h_node_add(params: Dictionary) -> Dictionary:
	var bad := _require(params, ["parent", "type", "name"])
	if not bad.is_empty():
		return bad
	var parent_path := str(params["parent"])
	var parent := _find_node(parent_path)
	if parent == null:
		return _not_found(parent_path)
	var type_name := str(params["type"])
	if not ClassDB.class_exists(type_name):
		return _param_err("unknown class: %s" % type_name)
	var inst: Variant = ClassDB.instantiate(type_name)
	if inst == null or not (inst is Node):
		return _param_err("cannot instantiate node class: %s" % type_name)
	var node: Node = inst
	node.name = str(params["name"])
	parent.add_child(node)
	var root := _edited_root()
	if root != null:
		node.owner = root
	_update_rename_cache(node)
	var new_path := _rel_path(node)
	_notify_all("Scene.NodeAdded", {
		"name": String(node.name),
		"class": node.get_class(),
		"path": new_path,
		"parent": _rel_path(parent),
		"properties": _tracked_props(node),
	})
	return _ok({"path": new_path})


func _h_node_remove(params: Dictionary) -> Dictionary:
	var bad := _require(params, ["path"])
	if not bad.is_empty():
		return bad
	var path_text := str(params["path"])
	var node := _find_node(path_text)
	if node == null:
		return _not_found(path_text)
	var root := _edited_root()
	if node == root:
		return _param_err("cannot remove the scene root")
	var parent := node.get_parent()
	if parent != null:
		parent.remove_child(node)
	_notify_all("Scene.NodeRemoved", {"path": path_text})
	node.free()
	return _ok({"removed": path_text})


func _h_set_property(params: Dictionary) -> Dictionary:
	var bad := _require(params, ["path", "property", "value"])
	if not bad.is_empty():
		return bad
	var path_text := str(params["path"])
	var node := _find_node(path_text)
	if node == null:
		return _not_found(path_text)
	var property_name := str(params["property"])
	if not _node_has_property(node, property_name):
		return _param_err("unknown property '%s' on %s" % [property_name, path_text])
	node.set(property_name, _json_to_variant(params["value"]))
	var json_value := _variant_to_json(node.get(property_name))
	_notify_all("Node.PropertyChanged", {
		"path": _rel_path(node),
		"property": property_name,
		"value": json_value,
	})
	return _ok({"value": json_value})


func _node_has_property(n: Node, property_name: String) -> bool:
	for entry in n.get_property_list():
		if str(entry.get("name", "")) == property_name:
			return true
	return false


func _h_get_property(params: Dictionary) -> Dictionary:
	var bad := _require(params, ["path", "property"])
	if not bad.is_empty():
		return bad
	var path_text := str(params["path"])
	var node := _find_node(path_text)
	if node == null:
		return _not_found(path_text)
	var property_name := str(params["property"])
	return _ok({"value": _variant_to_json(node.get(property_name))})


func _h_call_method(params: Dictionary) -> Dictionary:
	var bad := _require(params, ["path", "method"])
	if not bad.is_empty():
		return bad
	var path_text := str(params["path"])
	var node := _find_node(path_text)
	if node == null:
		return _not_found(path_text)
	var method_name := str(params["method"])
	if not node.has_method(method_name):
		return _param_err("unknown method '%s' on %s" % [method_name, path_text])
	var args: Array = []
	for arg in params.get("args", []):
		args.append(_json_to_variant(arg))
	var result: Variant = node.callv(method_name, args)
	return _ok({"result": _variant_to_json(result)})


func _h_get_context(_params: Dictionary) -> Dictionary:
	var root := _edited_root()
	return _ok({
		"scene_path": root.scene_file_path if root != null else "",
		"selection": _selection_paths(),
	})


func _h_get_selection(_params: Dictionary) -> Dictionary:
	return _ok({"paths": _selection_paths()})


func _h_input_inject(params: Dictionary) -> Dictionary:
	if not params.has("events") or not (params["events"] is Array):
		return _param_err("missing 'events' array")
	var count := 0
	for entry in params["events"]:
		if not (entry is Dictionary):
			continue
		var event := _build_input_event(entry)
		if event == null:
			return _param_err("unsupported input event kind: %s" % str(entry.get("kind", "")))
		Input.parse_input_event(event)
		count += 1
	return _ok({"injected": count})


func _build_input_event(entry: Dictionary) -> InputEvent:
	match str(entry.get("kind", "")):
		"mouse_button":
			var button_event := InputEventMouseButton.new()
			button_event.button_index = int(entry.get("button", MOUSE_BUTTON_LEFT))
			button_event.pressed = bool(entry.get("pressed", true))
			button_event.position = Vector2(float(entry.get("x", 0)), float(entry.get("y", 0)))
			button_event.global_position = button_event.position
			button_event.double_click = bool(entry.get("double_click", false))
			return button_event
		"mouse_motion":
			var motion_event := InputEventMouseMotion.new()
			motion_event.position = Vector2(float(entry.get("x", 0)), float(entry.get("y", 0)))
			motion_event.global_position = motion_event.position
			motion_event.relative = Vector2(float(entry.get("relative_x", 0)), float(entry.get("relative_y", 0)))
			return motion_event
		"key":
			var key_event := InputEventKey.new()
			key_event.keycode = int(entry.get("keycode", KEY_NONE)) as Key
			key_event.physical_keycode = int(entry.get("physical_keycode", KEY_NONE)) as Key
			key_event.pressed = bool(entry.get("pressed", true))
			key_event.unicode = int(entry.get("unicode", 0))
			return key_event
		_:
			return null


func _h_engine_info(_params: Dictionary) -> Dictionary:
	var ver_info := Engine.get_version_info()
	var ver_str := str(ver_info.get("string", ""))
	if ver_str.is_empty():
		ver_str = "%s.%s.%s" % [
			str(ver_info.get("major", 4)),
			str(ver_info.get("minor", 0)),
			str(ver_info.get("patch", 0)),
		]
	var is_agentic := ClassDB.class_exists(&"AGEBridge")
	return _ok({
		"name": "Agentic Game Engine" if is_agentic else "Godot Engine",
		"version": ver_str,
		"is_agentic_build": is_agentic,
		"bridge_version": "0.1.0-gdscript",
		"bridge_port": _port,
	})


func _h_system_eval(params: Dictionary) -> Dictionary:
	var code := str(params.get("code", ""))
	if code.is_empty():
		return _ok({"ok": false, "error": "missing 'code'"})
	var script := GDScript.new()
	script.source_code = code
	var err := script.reload(true)
	if err != OK:
		return _ok({"ok": false, "error": "GDScript compile failed (code %d)" % err})
	var host: Variant = script.new()
	if host == null or not (host is Object):
		return _ok({"ok": false, "error": "could not attach eval script to instance"})
	var obj := host as Object
	if not obj.has_method(&"_age_eval"):
		if not (obj is RefCounted):
			obj.free()
		return _ok({"ok": false, "error": "_age_eval missing or invalid. Define: func _age_eval(): ... return"})
	var ret: Variant = obj.call(&"_age_eval")
	if not (obj is RefCounted):
		obj.free()
	return _ok({
		"ok": true,
		"result": _variant_to_json(ret),
		"result_str": str(ret),
	})


func _h_engine_shutdown(_params: Dictionary) -> Dictionary:
	Callable(get_tree(), "quit").call_deferred()
	return _ok({"quitting": true})


# ------------------------------------------------------------- notifications


func _on_scene_tree_node_added(n: Node) -> void:
	if not _in_edited_subtree(n):
		return
	_update_rename_cache(n)
	_notify_all("Scene.NodeAdded", {
		"name": String(n.name),
		"class": n.get_class(),
		"path": _rel_path(n),
		"parent": _rel_path(n.get_parent()) if n.get_parent() != null else ".",
		"properties": _tracked_props(n),
	})


func _on_scene_tree_node_removed(n: Node) -> void:
	if not _in_edited_subtree(n):
		return
	_notify_all("Scene.NodeRemoved", {"path": _rel_path(n)})


func _on_scene_tree_changed(_changed: Node) -> void:
	_renames_dirty = true


func _on_selection_changed() -> void:
	_notify_all("Editor.SelectionChanged", {"paths": _selection_paths()})


func _update_rename_cache(n: Node) -> void:
	_rename_cache[n.get_instance_id()] = {
		"path": _rel_path(n),
		"name": String(n.name),
	}


func _flush_renames() -> void:
	var root := _edited_root()
	if root == null:
		return
	var seen: Dictionary = {}
	var stack: Array[Node] = [root]
	while stack.size() > 0:
		var n: Node = stack.pop_back()
		for child in n.get_children():
			stack.append(child)
		var instance_id := n.get_instance_id()
		seen[instance_id] = true
		var cached: Variant = _rename_cache.get(instance_id)
		if cached is Dictionary:
			var entry: Dictionary = cached
			var current_path := _rel_path(n)
			if str(entry.get("path", "")) != current_path:
				_notify_all("Scene.NodeRenamed", {
					"old_path": str(entry.get("path", "")),
					"new_path": current_path,
					"name": String(n.name),
				})
				entry["path"] = current_path
				entry["name"] = String(n.name)
		else:
			_update_rename_cache(n)
	for existing_id in _rename_cache.keys():
		if not seen.has(existing_id):
			_rename_cache.erase(existing_id)


# ------------------------------------------------------------ viewport frames


func _on_capture_tick() -> void:
	if not _has_authed_peer():
		return
	var viewport := get_viewport()
	if viewport == null:
		return
	var texture := viewport.get_texture()
	if texture == null:
		return
	var image := texture.get_image()
	if image == null or image.is_empty():
		return
	var jpg := image.save_jpg_to_buffer()
	if jpg.size() == 0:
		return
	var header := JSON.stringify({
		"method": "Viewport.Frame",
		"params": {"encoding": "jpeg", "base64": true},
	})
	var packet := header.to_utf8_buffer()
	packet.append(10)
	packet.append_array(Marshalls.raw_to_base64(jpg).to_utf8_buffer())
	for peer: WebSocketPeer in _peers.keys():
		var state: Dictionary = _peers.get(peer, {})
		if bool(state.get("authed", false)) and peer.get_ready_state() == WebSocketPeer.STATE_OPEN:
			peer.send(packet)


# ------------------------------------------------------- variant/json codecs


func _vec_to_dict(prefix_values: Array) -> Dictionary:
	var out := {}
	var axes := ["x", "y", "z", "w"]
	for i in prefix_values.size():
		out[axes[i]] = float(prefix_values[i])
	return out


func _variant_to_json(value: Variant) -> Variant:
	if value is Vector2:
		return _tagged("Vector2", _vec_to_dict([value.x, value.y]))
	if value is Vector2i:
		return _tagged("Vector2i", _vec_to_dict([value.x, value.y]))
	if value is Vector3:
		return _tagged("Vector3", _vec_to_dict([value.x, value.y, value.z]))
	if value is Vector3i:
		return _tagged("Vector3i", _vec_to_dict([value.x, value.y, value.z]))
	if value is Vector4:
		return _tagged("Vector4", _vec_to_dict([value.x, value.y, value.z, value.w]))
	if value is Color:
		return _tagged("Color", {"r": value.r, "g": value.g, "b": value.b, "a": value.a})
	if value is Rect2:
		return _tagged("Rect2", {
			"x": value.position.x, "y": value.position.y,
			"w": value.size.x, "h": value.size.y,
		})
	if value is Transform2D:
		return _tagged("Transform2D", {
			"x": _vec_to_dict([value.x.x, value.x.y]),
			"y": _vec_to_dict([value.y.x, value.y.y]),
			"o": _vec_to_dict([value.origin.x, value.origin.y]),
		})
	if value is Transform3D:
		return _tagged("Transform3D", {
			"basis": {
				"x": _vec_to_dict([value.basis.x.x, value.basis.x.y, value.basis.x.z]),
				"y": _vec_to_dict([value.basis.y.x, value.basis.y.y, value.basis.y.z]),
				"z": _vec_to_dict([value.basis.z.x, value.basis.z.y, value.basis.z.z]),
			},
			"origin": _vec_to_dict([value.origin.x, value.origin.y, value.origin.z]),
		})
	if value is Quaternion:
		return _tagged("Quaternion", {"x": value.x, "y": value.y, "z": value.z, "w": value.w})
	if value is NodePath:
		return _tagged("NodePath", {"value": String(value)})
	if value is Array:
		var arr: Array = []
		for item in value:
			arr.append(_variant_to_json(item))
		return arr
	if value is Dictionary:
		var dict: Dictionary = {}
		for key in value.keys():
			dict[str(key)] = _variant_to_json(value[key])
		return dict
	return value


func _tagged(type_name: String, fields: Dictionary) -> Dictionary:
	var out := {"__t": type_name}
	for key in fields.keys():
		out[key] = fields[key]
	return out


func _json_to_variant(value: Variant) -> Variant:
	if value is Array:
		var arr: Array = []
		for item in value:
			arr.append(_json_to_variant(item))
		return arr
	if value is Dictionary:
		var dict: Dictionary = value
		if dict.has("__t"):
			match str(dict["__t"]):
				"Vector2":
					return Vector2(float(dict.get("x", 0.0)), float(dict.get("y", 0.0)))
				"Vector2i":
					return Vector2i(int(dict.get("x", 0)), int(dict.get("y", 0)))
				"Vector3":
					return Vector3(
						float(dict.get("x", 0.0)),
						float(dict.get("y", 0.0)),
						float(dict.get("z", 0.0))
					)
				"Vector3i":
					return Vector3i(
						int(dict.get("x", 0)), int(dict.get("y", 0)), int(dict.get("z", 0))
					)
				"Vector4":
					return Vector4(
						float(dict.get("x", 0.0)), float(dict.get("y", 0.0)),
						float(dict.get("z", 0.0)), float(dict.get("w", 0.0))
					)
				"Color":
					return Color(
						float(dict.get("r", 0.0)), float(dict.get("g", 0.0)),
						float(dict.get("b", 0.0)), float(dict.get("a", 1.0))
					)
				"Rect2":
					return Rect2(
						float(dict.get("x", 0.0)), float(dict.get("y", 0.0)),
						float(dict.get("w", 0.0)), float(dict.get("h", 0.0))
					)
				"Transform2D":
					var x_col: Dictionary = dict.get("x", {})
					var y_col: Dictionary = dict.get("y", {})
					var o_col: Dictionary = dict.get("o", {})
					return Transform2D(
						Vector2(float(x_col.get("x", 1.0)), float(x_col.get("y", 0.0))),
						Vector2(float(y_col.get("x", 0.0)), float(y_col.get("y", 1.0))),
						Vector2(float(o_col.get("x", 0.0)), float(o_col.get("y", 0.0)))
					)
				"Transform3D":
					var bx: Dictionary = (dict.get("basis", {}) as Dictionary).get("x", {})
					var by: Dictionary = (dict.get("basis", {}) as Dictionary).get("y", {})
					var bz: Dictionary = (dict.get("basis", {}) as Dictionary).get("z", {})
					var org: Dictionary = dict.get("origin", {})
					var basis := Basis(
						Vector3(float(bx.get("x", 1.0)), float(bx.get("y", 0.0)), float(bx.get("z", 0.0))),
						Vector3(float(by.get("x", 0.0)), float(by.get("y", 1.0)), float(by.get("z", 0.0))),
						Vector3(float(bz.get("x", 0.0)), float(bz.get("y", 0.0)), float(bz.get("z", 1.0)))
					)
					return Transform3D(
						basis,
						Vector3(float(org.get("x", 0.0)), float(org.get("y", 0.0)), float(org.get("z", 0.0)))
					)
				"Quaternion":
					return Quaternion(
						float(dict.get("x", 0.0)), float(dict.get("y", 0.0)),
						float(dict.get("z", 0.0)), float(dict.get("w", 1.0))
					)
				"NodePath":
					return NodePath(str(dict.get("value", "")))
				_:
					pass
		var plain: Dictionary = {}
		for key in dict.keys():
			plain[key] = _json_to_variant(dict[key])
		return plain
	return value
