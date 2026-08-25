import { z } from 'zod';
import type { ITool, ToolResult } from '../types.js';

export interface SceneApiLike {
  getContext(): unknown | Promise<unknown>;
  setProperty(target: string, property: string, value: unknown): unknown | Promise<unknown>;
  addChild(parent: string, type: string, name: string): string | Promise<string>;
}

export interface EngineToolDeps {
  sceneApi: SceneApiLike;
}

function fail(message: string): ToolResult {
  return { ok: false, error: { message } };
}

export function createEngineTools(deps: EngineToolDeps): ITool[] {
  const { sceneApi } = deps;

  const engineGetContext: ITool = {
    tool_id: 'engine_get_context',
    name: 'Get Engine Context',
    description: 'Returns the current engine/editor context snapshot.',
    category: 'game_engine',
    risk_level: 'LOW',
    inputs: { type: 'object', properties: {} },
    zodSchema: z.object({}).passthrough(),
    outputs: { type: 'object' },
    execution_timeout_ms: 5_000,
    async execute(): Promise<ToolResult> {
      try {
        const output = await sceneApi.getContext();
        return { ok: true, output };
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  };

  const engineSetProperty: ITool = {
    tool_id: 'engine_set_property',
    name: 'Set Scene Property',
    description: 'Sets a property on a node in the running scene.',
    category: 'game_engine',
    risk_level: 'MEDIUM',
    inputs: {
      type: 'object',
      properties: {
        node_path: { type: 'string', description: 'Scene node path' },
        property: { type: 'string', description: 'Property name' },
        value: { type: 'object', description: 'New value (any JSON)' },
      },
      required: ['node_path', 'property', 'value'],
    },
    zodSchema: z.object({
      node_path: z.string().min(1),
      property: z.string().min(1),
      value: z.unknown(),
    }),
    outputs: { type: 'object', properties: { node_path: { type: 'string' }, property: { type: 'string' } } },
    execution_timeout_ms: 5_000,
    async execute(inputs): Promise<ToolResult> {
      try {
        const { node_path, property, value } = inputs as {
          node_path: string;
          property: string;
          value: unknown;
        };
        await sceneApi.setProperty(node_path, property, value);
        return { ok: true, output: { node_path, property, value } };
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  };

  const engineSpawnSceneObject: ITool = {
    tool_id: 'engine_spawn_scene_object',
    name: 'Spawn Scene Object',
    description: 'Adds a new child node of the given type under a parent node.',
    category: 'game_engine',
    risk_level: 'MEDIUM',
    inputs: {
      type: 'object',
      properties: {
        parent: { type: 'string', description: 'Parent node path ("." for root)' },
        type: { type: 'string', description: 'Node type to instantiate' },
        name: { type: 'string', description: 'Name for the new node' },
      },
      required: ['parent', 'type', 'name'],
    },
    zodSchema: z.object({
      parent: z.string().min(1),
      type: z.string().min(1),
      name: z.string().min(1),
    }),
    outputs: { type: 'object', properties: { path: { type: 'string' } } },
    execution_timeout_ms: 5_000,
    async execute(inputs): Promise<ToolResult> {
      try {
        const { parent, type, name } = inputs as { parent: string; type: string; name: string };
        const childPath = await sceneApi.addChild(parent, type, name);
        return { ok: true, output: { path: childPath } };
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  };

  return [engineGetContext, engineSetProperty, engineSpawnSceneObject];
}
