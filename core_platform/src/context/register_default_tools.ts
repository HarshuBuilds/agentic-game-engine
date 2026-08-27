import { getToolRegistry } from './tool_registry.js';
import type { ToolRegistry } from './tool_registry.js';
import { createFilesystemTools } from './tools/filesystem_tools.js';
import { createEngineTools } from './tools/engine_tools.js';
import type { SceneApiLike } from './tools/engine_tools.js';
import { createUtilityTools } from './tools/utility_tools.js';
import type { ITool } from './types.js';

export interface DefaultToolDeps {
  workspaceRoot: string;
  sceneApi?: SceneApiLike;
}

export function registerDefaultTools(
  deps: DefaultToolDeps,
  registry: ToolRegistry = getToolRegistry()
): ITool[] {
  const ensured: ITool[] = [];
  const ensure = (tool: ITool): void => {
    if (!registry.get(tool.tool_id)) {
      registry.register(tool);
    }
    ensured.push(registry.get(tool.tool_id)!);
  };

  for (const tool of createFilesystemTools({ workspaceRoot: deps.workspaceRoot })) {
    ensure(tool);
  }
  for (const tool of createUtilityTools({ workspaceRoot: deps.workspaceRoot })) {
    ensure(tool);
  }
  if (deps.sceneApi) {
    for (const tool of createEngineTools({ sceneApi: deps.sceneApi })) {
      ensure(tool);
    }
  }
  return ensured;
}
