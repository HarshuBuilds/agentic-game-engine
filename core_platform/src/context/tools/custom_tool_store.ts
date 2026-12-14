// AGENTIC_ENGINE_MOD — persists user-defined tools so they can be used anytime
// across restarts, and evaluates them at registration time.
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { ITool, ToolCategory, RiskLevel, ToolContext, ToolResult } from '../types.js';

export interface CustomToolSpec {
  tool_id: string;
  name?: string;
  description: string;
  category?: ToolCategory;
  risk_level?: RiskLevel;
  fn: string; // JS body: (inputs, ctx) => { ok:true, output } | { ok:false, error:{message} }
}

const specSchema = z.object({
  tool_id: z.string().regex(/^[a-z0-9_]{1,64}$/),
  name: z.string().optional(),
  description: z.string().min(1),
  category: z.enum(['filesystem', 'game_engine', 'code', 'communication', 'system']).optional(),
  risk_level: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).optional(),
  fn: z.string().min(1),
});

export class CustomToolStore {
  private readonly file: string;
  constructor(workspaceRoot: string) {
    this.file = path.join(workspaceRoot, '.agentic_tools.json');
  }
  list(): CustomToolSpec[] {
    try {
      const spec = fs.readFileSync(this.file, 'utf8');
      const data = JSON.parse(spec);
      if (Array.isArray(data)) return data.filter((d) => specSchema.safeParse(d).success);
    } catch { /* no store yet */ }
    return [];
  }
  add(spec: CustomToolSpec): void {
    const parsed = specSchema.parse(spec);
    const all = this.list().filter((t) => t.tool_id !== parsed.tool_id);
    all.push(parsed);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(all, null, 2), 'utf8');
  }
  remove(tool_id: string): boolean {
    const all = this.list().filter((t) => t.tool_id !== tool_id);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(all, null, 2), 'utf8');
    return all.length !== this.list().length;
  }
}

function buildExecutable(spec: CustomToolSpec): ITool['execute'] {
  // Any function expression body is allowed; risk is carried by the user-supplied risk_level.
  const body = spec.fn.trim();
  const source = `return (async function(inputs, ctx) { const { inputs: I, ctx: C } = { inputs: inputs ?? {}, ctx: ctx ?? {} }; ${body}\n} );`;
  // eslint-disable-next-line no-new-func
  const factory = new Function(source);
  const fn = factory() as (inputs: unknown, ctx: ToolContext) => Promise<ToolResult> | ToolResult;
  return async (inputs, ctx) => {
    const res = await fn(inputs, ctx);
    return res && typeof res.ok === 'boolean' ? res : { ok: true, output: res };
  };
}

export function specToTool(spec: CustomToolSpec): ITool {
  return {
    tool_id: spec.tool_id,
    name: spec.name ?? spec.tool_id,
    description: spec.description,
    category: spec.category ?? 'system',
    risk_level: spec.risk_level ?? 'MEDIUM',
    inputs: { type: 'object' },
    outputs: { type: 'object' },
    execution_timeout_ms: 20_000,
    execute: buildExecutable(spec),
  };
}

export function loadPersistedCustomTools(workspaceRoot: string): ITool[] {
  const store = new CustomToolStore(workspaceRoot);
  return store.list().map(specToTool);
}