// AGENTIC_ENGINE_MOD — persists user-defined tools so they can be used anytime
// across restarts.
//
// SECURITY: a custom tool body used to run through `new Function(source)`, i.e.
// arbitrary Node code (fs, net, child_process) reachable from an HTTP route.
// Custom tools are therefore a *declarative* recipe DSL evaluated by a small
// interpreter: there is no `eval`, no `Function`, and no way to reach Node
// globals. Anything needing real code belongs in a compiled tool.
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { ITool, ToolCategory, RiskLevel, ToolContext, ToolResult } from '../types.js';

/** Declarative steps a custom tool may perform. */
export type CustomToolStep =
  | { op: 'read_file'; path: string }
  | { op: 'list_dir'; path: string }
  | { op: 'write_file'; path: string; content: string }
  | { op: 'http_get'; url: string }
  | { op: 'value'; value: string };

export interface CustomToolSpec {
  tool_id: string;
  name?: string;
  description: string;
  category?: ToolCategory;
  risk_level?: RiskLevel;
  /** Ordered declarative steps. `{{input}}` placeholders are interpolated from tool inputs. */
  steps: CustomToolStep[];
}

const stepSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('read_file'), path: z.string().min(1) }),
  z.object({ op: z.literal('list_dir'), path: z.string().min(1) }),
  z.object({ op: z.literal('write_file'), path: z.string().min(1), content: z.string() }),
  z.object({ op: z.literal('http_get'), url: z.string().url() }),
  z.object({ op: z.literal('value'), value: z.string() }),
]);

const specSchema = z.object({
  tool_id: z.string().regex(/^[a-z0-9_]{1,64}$/),
  name: z.string().optional(),
  description: z.string().min(1),
  category: z.enum(['filesystem', 'game_engine', 'code', 'communication', 'system']).optional(),
  risk_level: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).optional(),
  steps: z.array(stepSchema).min(1).max(32),
});

const MAX_TEXT_BYTES = 256 * 1024;
const MAX_HTTP_BYTES = 512 * 1024;

export class CustomToolStore {
  private readonly file: string;
  constructor(workspaceRoot: string) {
    this.file = path.join(workspaceRoot, '.agentic_tools.json');
  }
  list(): CustomToolSpec[] {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      const data = JSON.parse(raw) as unknown;
      if (Array.isArray(data)) return data.filter((d) => specSchema.safeParse(d).success) as CustomToolSpec[];
    } catch {
      /* no store yet */
    }
    return [];
  }
  add(spec: CustomToolSpec): void {
    const parsed = specSchema.parse(spec);
    const all = this.list().filter((t) => t.tool_id !== parsed.tool_id);
    all.push(parsed as CustomToolSpec);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(all, null, 2), 'utf8');
  }
  remove(tool_id: string): boolean {
    const before = this.list();
    const after = before.filter((t) => t.tool_id !== tool_id);
    if (after.length === before.length) return false;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(after, null, 2), 'utf8');
    return true;
  }
}

function interpolate(template: string, inputs: Record<string, unknown>): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key: string) => {
    const value = inputs[key];
    return value === undefined || value === null ? '' : String(value);
  });
}

/** Confines a resolved path to the workspace root (rejects `..` escapes). */
function safeJoin(root: string, rel: string): string {
  const target = path.resolve(root, rel);
  const base = path.resolve(root);
  const relCheck = path.relative(base, target);
  if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
    throw new Error(`path escapes workspace: ${rel}`);
  }
  return target;
}

async function runSteps(
  steps: CustomToolStep[],
  inputs: Record<string, unknown>,
  ctx: ToolContext,
): Promise<ToolResult> {
  const root = ctx.workspace_root || process.cwd();
  const results: unknown[] = [];
  for (const step of steps) {
    switch (step.op) {
      case 'read_file': {
        const abs = safeJoin(root, interpolate(step.path, inputs));
        const stat = fs.statSync(abs);
        if (!stat.isFile()) throw new Error(`not a file: ${step.path}`);
        if (stat.size > MAX_TEXT_BYTES) throw new Error(`file too large: ${step.path}`);
        results.push({ op: step.op, path: step.path, content: fs.readFileSync(abs, 'utf8') });
        break;
      }
      case 'list_dir': {
        const abs = safeJoin(root, interpolate(step.path, inputs));
        results.push({ op: step.op, path: step.path, entries: fs.readdirSync(abs).slice(0, 500) });
        break;
      }
      case 'write_file': {
        const abs = safeJoin(root, interpolate(step.path, inputs));
        const content = interpolate(step.content, inputs);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, content, 'utf8');
        results.push({ op: step.op, path: step.path, bytes: Buffer.byteLength(content) });
        break;
      }
      case 'http_get': {
        const url = interpolate(step.url, inputs);
        const parsed = new URL(url);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          throw new Error(`unsupported protocol: ${parsed.protocol}`);
        }
        const res = await fetch(url, { signal: ctx.signal, redirect: 'follow' });
        const text = (await res.text()).slice(0, MAX_HTTP_BYTES);
        results.push({ op: step.op, url, status: res.status, body: text });
        break;
      }
      case 'value': {
        results.push({ op: step.op, value: interpolate(step.value, inputs) });
        break;
      }
    }
  }
  return { ok: true, output: { steps: results.length, results } };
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
    execute: async (inputs, ctx) => {
      try {
        return await runSteps(spec.steps, (inputs ?? {}) as Record<string, unknown>, ctx);
      } catch (err) {
        return { ok: false, error: { message: err instanceof Error ? err.message : String(err) } };
      }
    },
  };
}

/**
 * Registers the custom tools persisted for `workspaceRoot`. Called at startup
 * and whenever a new custom tool is registered, so "usable anytime after
 * restart" is actually true.
 */
export function loadPersistedCustomTools(
  workspaceRoot: string,
  registry: { get(id: string): ITool | undefined; unregister(id: string): void; register(tool: ITool): void },
): number {
  const store = new CustomToolStore(workspaceRoot);
  let loaded = 0;
  for (const spec of store.list()) {
    const tool = specToTool(spec);
    if (registry.get(tool.tool_id)) registry.unregister(tool.tool_id);
    registry.register(tool);
    loaded++;
  }
  return loaded;
}
