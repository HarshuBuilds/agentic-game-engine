import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { ITool, ToolContext, ToolResult } from '../types.js';
import { PolicyEngine, UNRESTRICTED_POLICY } from '../sandbox/policy.js';

export interface FilesystemToolDeps {
  workspaceRoot?: string;
}

function policyFor(ctx: ToolContext) {
  return ctx.sandbox ?? UNRESTRICTED_POLICY;
}

function resolveScoped(
  ctx: ToolContext,
  deps: FilesystemToolDeps,
  inputPath: string
): { abs: string; engine: PolicyEngine } | { error: string } {
  const root = path.resolve(ctx.workspace_root || deps.workspaceRoot || process.cwd());
  const engine = new PolicyEngine(root);
  const abs = path.resolve(root, inputPath);
  if (policyFor(ctx).level !== 5 && !within(root, abs)) {
    return { error: `path '${inputPath}' escapes workspace root` };
  }
  return { abs, engine };
}

function within(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function fail(message: string): ToolResult {
  return { ok: false, error: { message } };
}

export function createFilesystemTools(deps: FilesystemToolDeps = {}): ITool[] {
  const fsReadFile: ITool = {
    tool_id: 'fs_read_file',
    name: 'Read File',
    description: 'Reads a UTF-8 text file inside the workspace.',
    category: 'filesystem',
    risk_level: 'LOW',
    inputs: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Workspace-relative or absolute file path' },
      },
      required: ['path'],
    },
    zodSchema: z.object({ path: z.string().min(1) }),
    outputs: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        content: { type: 'string' },
        bytes: { type: 'number' },
      },
    },
    execution_timeout_ms: 10_000,
    async execute(inputs, ctx): Promise<ToolResult> {
      try {
        const { path: inputPath } = inputs as { path: string };
        const scoped = resolveScoped(ctx, deps, inputPath);
        if ('error' in scoped) return fail(scoped.error);
        const decision = scoped.engine.checkPath(policyFor(ctx), scoped.abs, 'read');
        if (!decision.allowed) return fail(decision.reason ?? 'read denied by policy');
        const content = fs.readFileSync(scoped.abs, 'utf8');
        return { ok: true, output: { path: scoped.abs, content, bytes: Buffer.byteLength(content) } };
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  };

  const fsListDir: ITool = {
    tool_id: 'fs_list_dir',
    name: 'List Directory',
    description: 'Lists entries of a directory inside the workspace.',
    category: 'filesystem',
    risk_level: 'LOW',
    inputs: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Directory path relative to workspace root' },
      },
    },
    zodSchema: z.object({ path: z.string().default('.') }),
    outputs: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        entries: {
          type: 'array',
          items: {
            type: 'object',
            properties: { name: { type: 'string' }, type: { type: 'string' }, size: { type: 'number' } },
          },
        },
      },
    },
    execution_timeout_ms: 10_000,
    async execute(inputs, ctx): Promise<ToolResult> {
      try {
        const { path: inputPath } = inputs as { path?: string };
        const scoped = resolveScoped(ctx, deps, inputPath ?? '.');
        if ('error' in scoped) return fail(scoped.error);
        const decision = scoped.engine.checkPath(policyFor(ctx), scoped.abs, 'read');
        if (!decision.allowed) return fail(decision.reason ?? 'read denied by policy');
        const entries = fs
          .readdirSync(scoped.abs, { withFileTypes: true })
          .map((entry) => {
            const full = path.join(scoped.abs, entry.name);
            let size = 0;
            try {
              size = entry.isDirectory() ? 0 : fs.statSync(full).size;
            } catch {
              size = 0;
            }
            return { name: entry.name, type: entry.isDirectory() ? ('dir' as const) : ('file' as const), size };
          });
        return { ok: true, output: { path: scoped.abs, entries } };
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  };

  const fsWriteFile: ITool = {
    tool_id: 'fs_write_file',
    name: 'Write File',
    description: 'Writes (or overwrites) a UTF-8 text file inside the workspace.',
    category: 'filesystem',
    risk_level: 'MEDIUM',
    inputs: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Target file path' },
        content: { type: 'string', description: 'Full file content' },
      },
      required: ['path', 'content'],
    },
    zodSchema: z.object({ path: z.string().min(1), content: z.string() }),
    outputs: {
      type: 'object',
      properties: { path: { type: 'string' }, bytes_written: { type: 'number' } },
    },
    execution_timeout_ms: 10_000,
    async execute(inputs, ctx): Promise<ToolResult> {
      try {
        const { path: inputPath, content } = inputs as { path: string; content: string };
        const scoped = resolveScoped(ctx, deps, inputPath);
        if ('error' in scoped) return fail(scoped.error);
        const decision = scoped.engine.checkPath(policyFor(ctx), scoped.abs, 'write');
        if (!decision.allowed) return fail(decision.reason ?? 'write denied by policy');
        fs.mkdirSync(path.dirname(scoped.abs), { recursive: true });
        fs.writeFileSync(scoped.abs, content, 'utf8');
        return { ok: true, output: { path: scoped.abs, bytes_written: Buffer.byteLength(content) } };
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  };

  const fsDelete: ITool = {
    tool_id: 'fs_delete',
    name: 'Delete Path',
    description: 'Deletes a file or directory tree inside the workspace. Requires approval.',
    category: 'filesystem',
    risk_level: 'HIGH',
    requires_approval: true,
    inputs: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'File or directory to delete' },
      },
      required: ['path'],
    },
    zodSchema: z.object({ path: z.string().min(1) }),
    outputs: {
      type: 'object',
      properties: { deleted: { type: 'string' } },
    },
    execution_timeout_ms: 15_000,
    async execute(inputs, ctx): Promise<ToolResult> {
      try {
        const { path: inputPath } = inputs as { path: string };
        const scoped = resolveScoped(ctx, deps, inputPath);
        if ('error' in scoped) return fail(scoped.error);
        const decision = scoped.engine.checkPath(policyFor(ctx), scoped.abs, 'write');
        if (!decision.allowed) return fail(decision.reason ?? 'delete denied by policy');
        if (scoped.abs === scoped.engine.workspaceRoot) return fail('refusing to delete workspace root');
        fs.rmSync(scoped.abs, { recursive: true, force: false });
        return { ok: true, output: { deleted: scoped.abs } };
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  };

  return [fsReadFile, fsListDir, fsWriteFile, fsDelete];
}
