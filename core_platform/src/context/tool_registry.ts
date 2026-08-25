import type {
  AuditEntry,
  ITool,
  PermissionPolicy,
  ToolContext,
  ToolResult,
} from './types.js';
import type { z } from 'zod';

const MAX_OUTPUT_CHARS = 8000;
const AUDIT_CAPACITY = 1000;
export const DEFAULT_RATE_LIMIT_PER_MINUTE = 30;

const RISK_MIN_LEVEL: Record<string, number> = {
  LOW: 1,
  MEDIUM: 2,
  HIGH: 4,
  CRITICAL: 5,
};

export interface ToolListFilter {
  category?: string;
  risk_level?: string;
}

export interface ValidateOutcome {
  ok: boolean;
  error?: string;
}

function truncateOutput(output: unknown): unknown {
  if (typeof output === 'string') {
    if (output.length <= MAX_OUTPUT_CHARS) return output;
    return output.slice(0, MAX_OUTPUT_CHARS) + '...[truncated]';
  }
  if (output === null || output === undefined) return output;
  if (typeof output !== 'object') return output;
  let serialized: string;
  try {
    serialized = JSON.stringify(output);
  } catch {
    serialized = String(output);
  }
  if (serialized.length <= MAX_OUTPUT_CHARS) return output;
  return { truncated: true, preview: serialized.slice(0, MAX_OUTPUT_CHARS) + '...[truncated]' };
}

function failure(message: string): ToolResult {
  return { ok: false, error: { message } };
}

export class ToolRegistry {
  private readonly tools = new Map<string, ITool>();
  private readonly auditLog: AuditEntry[] = [];
  private readonly subscribers = new Set<(entry: AuditEntry) => void>();
  private readonly rateBuckets = new Map<string, number[]>();
  readonly rateLimitPerMinute: number;

  constructor(options?: { rateLimitPerMinute?: number }) {
    this.rateLimitPerMinute = options?.rateLimitPerMinute ?? DEFAULT_RATE_LIMIT_PER_MINUTE;
  }

  register(tool: ITool): void {
    if (this.tools.has(tool.tool_id)) {
      throw new Error(`tool '${tool.tool_id}' already registered`);
    }
    this.tools.set(tool.tool_id, tool);
  }

  unregister(tool_id: string): boolean {
    return this.tools.delete(tool_id);
  }

  get(tool_id: string): ITool | undefined {
    return this.tools.get(tool_id);
  }

  list(filter?: ToolListFilter): ITool[] {
    const all = [...this.tools.values()];
    if (!filter) return all;
    return all.filter(
      (t) =>
        (filter.category === undefined || t.category === filter.category) &&
        (filter.risk_level === undefined || t.risk_level === filter.risk_level)
    );
  }

  validateInputs(tool_id: string, payload: unknown): ValidateOutcome {
    const tool = this.tools.get(tool_id);
    if (!tool) return { ok: false, error: `unknown tool '${tool_id}'` };
    if (tool.zodSchema) {
      const parsed = (tool.zodSchema as z.ZodTypeAny).safeParse(payload);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        const where = issue.path.length > 0 ? issue.path.join('.') : 'payload';
        return { ok: false, error: `invalid inputs for '${tool_id}': ${where}: ${issue.message}` };
      }
      return { ok: true };
    }
    const required = tool.inputs.required ?? [];
    const obj = (payload ?? {}) as Record<string, unknown>;
    for (const key of required) {
      if (obj[key] === undefined) {
        return { ok: false, error: `invalid inputs for '${tool_id}': missing required field '${key}'` };
      }
    }
    return { ok: true };
  }

  private checkRateLimit(key: string): boolean {
    const now = Date.now();
    const windowStart = now - 60_000;
    let bucket = this.rateBuckets.get(key);
    if (!bucket) {
      bucket = [];
      this.rateBuckets.set(key, bucket);
    }
    while (bucket.length > 0 && bucket[0] < windowStart) bucket.shift();
    if (bucket.length >= this.rateLimitPerMinute) return false;
    bucket.push(now);
    return true;
  }

  async executeTool(tool_id: string, inputs: unknown, ctx: ToolContext): Promise<ToolResult> {
    const started = Date.now();
    const finish = (result: ToolResult, stage: AuditEntry['stage'], error?: string): ToolResult => {
      this.record({
        ts: started,
        tool_id,
        agent_id: ctx.agent_id,
        session_id: ctx.session_id,
        ok: result.ok,
        duration_ms: Date.now() - started,
        stage,
        error,
      });
      return result;
    };

    const tool = this.tools.get(tool_id);
    if (!tool) {
      const msg = `unknown tool '${tool_id}'`;
      return finish(failure(msg), 'gate', msg);
    }

    const policy: PermissionPolicy = ctx.sandbox ?? { level: 5 };
    const minLevel = RISK_MIN_LEVEL[tool.risk_level] ?? 5;
    if (policy.level < minLevel) {
      const msg = `permission denied: ${tool.risk_level} tool requires sandbox level >= ${minLevel}, got ${policy.level}`;
      return finish(failure(msg), 'gate', msg);
    }

    const rateKey = `${ctx.agent_id}:${tool_id}`;
    if (!this.checkRateLimit(rateKey)) {
      const msg = `rate limit exceeded for '${tool_id}' (${this.rateLimitPerMinute}/min)`;
      return finish(failure(msg), 'gate', msg);
    }

    const validation = this.validateInputs(tool_id, inputs);
    if (!validation.ok) {
      return finish(
        {
          ok: false,
          error: {
            message: validation.error ?? 'invalid inputs',
            schema_expected: JSON.stringify(tool.inputs),
          },
        },
        'validate',
        validation.error
      );
    }

    if (tool.requires_approval) {
      if (!ctx.requestApproval) {
        const msg = `tool '${tool_id}' requires approval but no approval handler provided`;
        return finish(failure(msg), 'approval', msg);
      }
      let approved = false;
      try {
        approved = await ctx.requestApproval({ tool_id, inputs, risk_level: tool.risk_level });
      } catch (err) {
        const msg = `approval handler failed: ${err instanceof Error ? err.message : String(err)}`;
        return finish(failure(msg), 'approval', msg);
      }
      if (!approved) {
        const msg = `execution of '${tool_id}' denied by approval gate`;
        return finish(failure(msg), 'approval', msg);
      }
    }

    const controller = new AbortController();
    const runCtx: ToolContext = { ...ctx, signal: controller.signal };
    let timer: NodeJS.Timeout | null = null;
    try {
      const output = await new Promise<unknown>((resolve, reject) => {
        timer = setTimeout(() => {
          controller.abort(new Error('timeout'));
          reject(new Error(`execution timed out after ${tool.execution_timeout_ms}ms`));
        }, Math.max(1, tool.execution_timeout_ms));
        Promise.resolve()
          .then(() => tool.execute(inputs, runCtx))
          .then(resolve, reject);
      });
      const result = toolResultFrom(output);
      return finish({ ...result, output: truncateOutput(result.output) }, 'complete');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return finish(failure(msg), 'execute', msg);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  getAuditLog(): readonly AuditEntry[] {
    return this.auditLog;
  }

  subscribe(fn: (entry: AuditEntry) => void): () => void {
    this.subscribers.add(fn);
    return () => this.subscribers.delete(fn);
  }

  private record(entry: AuditEntry): void {
    this.auditLog.push(entry);
    while (this.auditLog.length > AUDIT_CAPACITY) this.auditLog.shift();
    for (const fn of this.subscribers) {
      try {
        fn(entry);
      } catch {
        // subscriber errors must not break execution
      }
    }
  }
}

function toolResultFrom(output: unknown): ToolResult {
  if (
    output &&
    typeof output === 'object' &&
    'ok' in output &&
    typeof (output as { ok: unknown }).ok === 'boolean'
  ) {
    return output as ToolResult;
  }
  return { ok: true, output };
}

let singleton: ToolRegistry | null = null;

export function getToolRegistry(): ToolRegistry {
  if (!singleton) singleton = new ToolRegistry();
  return singleton;
}

export function resetToolRegistry(): void {
  singleton = null;
}
