import type { Express, Request, Response } from 'express';
import { GodotBridgeManager } from '../bridge/godot_manager.js';

/**
 * AGE Godot MCP endpoint (JSON-RPC 2.0 over HTTP: initialize / tools/list /
 * tools/call). Registered in OpenCode as a remote MCP server so every agent
 * session gets Godot tools.
 *
 * Two kinds of tools:
 *  - Direct: bridge RPCs (scene ops, input, launch modes, debug logs).
 *  - godot.eval: universal — runs GDScript inside the engine, which implements
 *    the full open-source Godot-MCP tool catalog (152 recipes) via code.
 */
export function registerMcpRoutes(app: Express, getManager: () => GodotBridgeManager): void {
  const PROTOCOL_VERSION = '2024-11-05';
  const LOG_LIMIT = 200;
  const logBuffer: Array<{ t: number; stream: string; text: string }> = [];
  let logWired = false;

  const wireLogs = (): void => {
    if (logWired) return;
    logWired = true;
    try {
      getManager().onLog((event) => {
        logBuffer.push({ t: event.timestamp ?? Date.now(), stream: event.source ?? 'out', text: event.message ?? String(event) });
        if (logBuffer.length > LOG_LIMIT) logBuffer.splice(0, logBuffer.length - LOG_LIMIT);
      });
    } catch {
      /* no process yet; retried on next call */
    }
  };

  const TOOL_CATALOG_RECIPES = `AGE Godot tool recipes — implement any of these with godot.eval by
returning GDScript that defines "func _age_eval():" and returning a value.
Catalog sourced from open-source Godot MCP servers (Coding-Solo, tugcantopaloglu):
  scene: create_scene(root_type), add_node(parent,type,name), remove_node, reparent,
    set_property, get_property, connect_signal, emit_signal, instantiate_scene(path),
    save_scene, change_scene, find_nodes_by_class, call_method
  assets: create_script, attach_script, create_resource, read_scene, write_file,
    delete_file, create_directory, rename_file, export_mesh_library, create_scene_uid
  visuals: set_material, set_shader_param, create_csg, environment(preset), camera_set,
    canvas_draw, debug_draw, particles(preset), light_2d/3d, sprite_load, mesh_instance
  animation: create_animation, animation_control(play/pause), tween_property,
    animation_tree, skeleton_ik, bone_pose
  gameplay: input_action, key_press, key_hold, mouse_drag, gamepad, await_signal,
    create_timer, physics_body, collision_add, joint_create, raycast, gravity_set
  audio: audio_play, audio_spatial, audio_bus, audio_effect
  ui: ui_control, ui_menu, ui_text, ui_theme, ui_popup, ui_tabs
  project: get_project_info, list_projects, get_godot_version, project_settings,
    input_map, autoloads, translations, export_project, run_project, stop_project
  debug: get_debug_output, get_scene_tree, get_node_info, list_signals, eval`;

  const TOOLS = [
    {
      name: 'godot.get_scene_tree',
      description:
        'Dump the live scene tree of the attached engine (edited scene if one is open, else the editor root). Returns node paths, classes, names.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    },
    {
      name: 'godot.eval',
      description: `Run GDScript inside the live Godot engine (main thread). The code MUST define:
func _age_eval():
    ... do anything with the full Godot API ...
    return <value>
The returned value is stringified. Use this for ANY engine operation: create/modify nodes,
scripts, materials, animations, physics, audio, UI, input, projects. ${TOOL_CATALOG_RECIPES}`,
      inputSchema: {
        type: 'object',
        properties: { code: { type: 'string', description: 'GDScript source defining _age_eval()' } },
        required: ['code'],
        additionalProperties: false,
      },
    },
    {
      name: 'godot.add_node',
      description: 'Add a node to the live scene tree. parent is a NodePath like "." or "/root/Main".',
      inputSchema: {
        type: 'object',
        properties: {
          parent: { type: 'string' },
          type: { type: 'string', description: 'e.g. Node2D, Sprite2D, CharacterBody2D' },
          name: { type: 'string' },
        },
        required: ['type', 'name'],
        additionalProperties: false,
      },
    },
    {
      name: 'godot.remove_node',
      description: 'Remove a node from the live scene tree by path.',
      inputSchema: {
        type: 'object',
        properties: { path: { type: 'string' } },
        required: ['path'],
        additionalProperties: false,
      },
    },
    {
      name: 'godot.set_property',
      description: 'Set a property on a live node by path.',
      inputSchema: {
        type: 'object',
        properties: { path: { type: 'string' }, property: { type: 'string' }, value: {} },
        required: ['path', 'property', 'value'],
        additionalProperties: false,
      },
    },
    {
      name: 'godot.call_method',
      description: 'Call a method on a live node by path.',
      inputSchema: {
        type: 'object',
        properties: { path: { type: 'string' }, method: { type: 'string' }, args: { type: 'array' } },
        required: ['path', 'method'],
        additionalProperties: false,
      },
    },
    {
      name: 'godot.inject_input',
      description: 'Inject input events into the running game. Events: {kind: "key"|"mouse"|"mouse_motion", ...}.',
      inputSchema: {
        type: 'object',
        properties: { events: { type: 'array' } },
        required: ['events'],
        additionalProperties: false,
      },
    },
    {
      name: 'godot.get_logs',
      description: 'Recent engine log events (stdout/errors streamed from the running Godot process).',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    },
    {
      name: 'godot.open_editor',
      description:
        'Open the FULL windowed Godot editor for a project (developer mode). The age_bridge stays live in the editor.',
      inputSchema: {
        type: 'object',
        properties: { project_path: { type: 'string' } },
        required: ['project_path'],
        additionalProperties: false,
      },
    },
    {
      name: 'godot.run_project',
      description: 'Run the project as a game: mode "windowed_game" (default) or "headless_game".',
      inputSchema: {
        type: 'object',
        properties: { project_path: { type: 'string' }, mode: { type: 'string', enum: ['windowed_game', 'headless_game'] } },
        required: ['project_path'],
        additionalProperties: false,
      },
    },
    {
      name: 'godot.stop_project',
      description: 'Stop the running Godot process and detach the bridge.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    },
    {
      name: 'godot.get_status',
      description: 'Bridge/engine status: attached?, pid, port, latest frame, fps history, engine info.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    },
  ];

  const err = (code: number, message: string) => ({ jsonrpc: '2.0', id: null, error: { code, message } });

  const requireBridge = async (fn: () => Promise<unknown>): Promise<unknown> => {
    const mgr = getManager();
    if (!mgr.is_attached()) throw new Error('engine not attached — attach a project first (godot.run_project or the Engine Live view)');
    return fn();
  };

  const callTool = async (name: string, args: Record<string, unknown>): Promise<unknown> => {
    const mgr = getManager();
    const api = mgr.get_scene_api();
    switch (name) {
      case 'godot.get_scene_tree':
        return requireBridge(() => api.getSceneTree());
      case 'godot.eval':
        return requireBridge(() =>
          api.callRaw('System.Eval', { code: String(args['code'] ?? '') }, 20000),
        );
      case 'godot.add_node':
        return requireBridge(() => api.addChild(String(args['parent'] ?? '.'), String(args['type']), String(args['name'])));
      case 'godot.remove_node':
        return requireBridge(() => api.removeNode(String(args['path'])));
      case 'godot.set_property':
        return requireBridge(() => api.setProperty(String(args['path']), String(args['property']), args['value']));
      case 'godot.call_method':
        return requireBridge(() =>
          api.callMethod(String(args['path']), String(args['method']), Array.isArray(args['args']) ? args['args'] : []),
        );
      case 'godot.inject_input':
        return requireBridge(() =>
          api.injectInput(Array.isArray(args['events']) ? (args['events'] as Parameters<typeof api.injectInput>[0]) : []),
        );
      case 'godot.get_logs': {
        wireLogs();
        return logBuffer.slice(-100);
      }
      case 'godot.open_editor': {
        const projectPath = String(args['project_path'] ?? '');
        if (!projectPath) throw new Error('project_path required');
        const result = await mgr.attachToProject(projectPath, { mode: 'windowed_editor' });
        return { ok: true, pid: result.pid, port: result.port, mode: 'windowed_editor' };
      }
      case 'godot.run_project': {
        const projectPath = String(args['project_path'] ?? '');
        if (!projectPath) throw new Error('project_path required');
        const mode = (args['mode'] === 'headless_game' ? 'headless_game' : 'windowed_game') as 'windowed_game' | 'headless_game';
        const result = await mgr.attachToProject(projectPath, { mode });
        return { ok: true, pid: result.pid, port: result.port, mode };
      }
      case 'godot.stop_project':
        await mgr.detach();
        return { ok: true };
      case 'godot.get_status': {
        const attached = mgr.is_attached();
        let info: unknown = null;
        try {
          if (attached) info = await mgr.get_scene_api().callRaw('Engine.Info', {}, 3000);
        } catch {
          /* engine busy or gone */
        }
        return { attached, port: mgr.get_port(), engine_info: info };
      }
      default:
        throw new Error(`unknown tool: ${name}`);
    }
  };

  app.post('/mcp', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { id?: unknown; method?: string; params?: Record<string, unknown> };
    const id = body.id ?? null;
    const method = String(body.method ?? '');

    try {
      if (method === 'initialize') {
        res.json({
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: PROTOCOL_VERSION,
            capabilities: { tools: {} },
            serverInfo: { name: 'age-godot', version: '0.2.0' },
          },
        });
        return;
      }
      if (method === 'notifications/initialized' || method === 'ping') {
        res.json({ jsonrpc: '2.0', id, result: {} });
        return;
      }
      if (method === 'tools/list') {
        res.json({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
        return;
      }
      if (method === 'tools/call') {
        const name = String(body.params?.['name'] ?? '');
        const args = (body.params?.['arguments'] ?? {}) as Record<string, unknown>;
        try {
          const result = await callTool(name, args);
          res.json({
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: typeof result === 'string' ? result : JSON.stringify(result, null, 1) }],
            },
          });
        } catch (toolErr) {
          const message = toolErr instanceof Error ? toolErr.message : String(toolErr);
          res.json({
            jsonrpc: '2.0',
            id,
            result: { content: [{ type: 'text', text: `ERROR: ${message}` }], isError: true },
          });
        }
        return;
      }
      res.status(404).json(err(-32601, `unknown method: ${method}`));
    } catch (e) {
      res.status(500).json(err(-32603, e instanceof Error ? e.message : String(e)));
    }
  });
}
