/**
 * Security regression suite for audit findings that had no coverage: the SSRF
 * guard, declarative custom tools, the approval policy and the origin guard.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isPrivateAddress, assertPublicUrl } from '../src/context/tools/utility_tools.js';
import {
  CustomToolStore,
  loadPersistedCustomTools,
  specToTool,
  type CustomToolStep,
  type CustomToolSpec,
} from '../src/context/tools/custom_tool_store.js';
import { isWriteOrExecTool, loadPolicy, reviewAction, WRITE_EXEC_TOOLS } from '../src/security/autonomy_policy.js';
import { applyLoopbackCors, isLoopbackOrigin } from '../src/security/origin_guard.js';
import type { ITool, ToolContext } from '../src/context/types.js';

describe('SSRF guard', () => {
  it('classifies private and public addresses', () => {
    for (const ip of ['127.0.0.1', '10.0.0.5', '192.168.1.1', '172.16.0.1', '169.254.169.254', '::1', 'fd00::1', 'fe80::1']) {
      expect(isPrivateAddress(ip)).toBe(true);
    }
    for (const ip of ['8.8.8.8', '1.1.1.1', '172.15.0.1', '172.32.0.1', '2606:4700::1111']) {
      expect(isPrivateAddress(ip)).toBe(false);
    }
  });

  it('rejects non-http schemes and loopback hosts', async () => {
    await expect(assertPublicUrl('file:///etc/passwd')).rejects.toThrow(/http/i);
    await expect(assertPublicUrl('ftp://example.com/x')).rejects.toThrow(/http/i);
    await expect(assertPublicUrl('http://localhost:8080/')).rejects.toThrow(/private|loopback|local|internal/i);
    await expect(assertPublicUrl('http://127.0.0.1:9743/')).rejects.toThrow(/private|loopback|local|internal/i);
    await expect(assertPublicUrl('http://[::1]:9743/')).rejects.toThrow(/private|loopback|local|internal/i);
    await expect(assertPublicUrl('not-a-url')).rejects.toThrow();
  });

  it('accepts a literal public address', async () => {
    const url = await assertPublicUrl('http://8.8.8.8/');
    expect(url).toBeInstanceOf(URL);
  });
});

describe('origin guard', () => {
  it('only trusts loopback renderer origins', () => {
    expect(isLoopbackOrigin('http://localhost:5173')).toBe(true);
    expect(isLoopbackOrigin('http://127.0.0.1:5173')).toBe(true);
    expect(isLoopbackOrigin('http://[::1]:5173')).toBe(true);
    expect(isLoopbackOrigin('https://evil.example')).toBe(false);
    expect(isLoopbackOrigin('http://192.168.0.2:5173')).toBe(false);
    expect(isLoopbackOrigin('not a url')).toBe(false);
  });

  it('rejects non-loopback origins but allows a missing Origin header', () => {
    const headers = new Map<string, string>();
    const setHeader = (name: string, value: string): void => void headers.set(name, value);

    expect(applyLoopbackCors(undefined, setHeader)).toBe(true);
    expect(headers.size).toBe(0);

    expect(applyLoopbackCors('http://localhost:5173', setHeader)).toBe(true);
    expect(headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173');

    headers.clear();
    expect(applyLoopbackCors('https://evil.example', setHeader)).toBe(false);
    expect(headers.has('Access-Control-Allow-Origin')).toBe(false);
  });
});

describe('autonomy policy', () => {
  it('treats every mutating or executing tool as write/exec', () => {
    for (const id of WRITE_EXEC_TOOLS) expect(isWriteOrExecTool(id)).toBe(true);
    expect(isWriteOrExecTool('fs_read_file')).toBe(false);
    expect(isWriteOrExecTool('web_fetch_url')).toBe(false);
    expect(isWriteOrExecTool('custom_tool_register')).toBe(true);
    expect(isWriteOrExecTool('command_run')).toBe(true);
  });

  it('lets read-only tools through without approval', () => {
    const assisted = loadPolicy({ global: { mode: 'assisted' } });
    const read = reviewAction(assisted, { toolId: 'fs_read_file', targetPath: 'src/main.ts' });
    expect(read).toMatchObject({ allowed: true, needsApproval: false });

    // Unknown ids are not in the write/exec set, so they are treated as reads.
    const unknown = reviewAction(assisted, { toolId: 'mystery_tool' });
    expect(unknown.allowed).toBe(true);
  });

  it('requires approval for writes in assisted mode only', () => {
    const assisted = loadPolicy({ global: { mode: 'assisted' } });
    const write = reviewAction(assisted, { toolId: 'fs_write_file', targetPath: 'res://player.gd' });
    expect(write).toMatchObject({ allowed: true, needsApproval: true });

    // Balanced mode only escalates when a risk indicator is present, so an
    // ordinary write inside the project proceeds without a prompt.
    const balanced = loadPolicy({ global: { mode: 'balanced' } });
    expect(reviewAction(balanced, { toolId: 'fs_write_file', targetPath: 'res://player.gd' })).toMatchObject({
      allowed: true,
      needsApproval: false,
    });
    const unsafe = reviewAction(balanced, { toolId: 'command_run', command: 'npm install left-pad' });
    expect(unsafe).toMatchObject({ allowed: true, needsApproval: true });
    expect(unsafe.reason).toMatch(/unsafe/i);
  });

  it('blocks destructive commands even in autonomous mode', () => {
    const autonomous = loadPolicy({ global: { mode: 'autonomous' } });
    const blocked = reviewAction(autonomous, { toolId: 'command_run', command: 'rm -rf /' });
    expect(blocked.allowed).toBe(false);
    expect(blocked.reason).toMatch(/destructive/i);

    const benign = reviewAction(autonomous, { toolId: 'fs_write_file', targetPath: 'res://a.gd' });
    expect(benign).toMatchObject({ allowed: true, needsApproval: false });
  });

  it('flags critical files for approval', () => {
    const balanced = loadPolicy({ global: { mode: 'balanced' } });
    const critical = reviewAction(balanced, { toolId: 'fs_write_file', targetPath: 'package.json' });
    expect(critical.needsApproval).toBe(true);
    expect(critical.reason).toMatch(/critical/i);

    const assisted = loadPolicy({ global: { mode: 'assisted' } });
    expect(reviewAction(assisted, { toolId: 'fs_write_file', targetPath: '.github/workflows/ci.yml' }).needsApproval).toBe(
      true,
    );
  });
});

describe('declarative custom tools', () => {
  let workspace: string;
  let ctx: ToolContext;

  beforeEach(() => {
    workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'age-tools-'));
    fs.writeFileSync(path.join(workspace, 'notes.txt'), 'hello world', 'utf8');
    ctx = { workspace_root: workspace } as ToolContext;
  });

  afterEach(() => {
    fs.rmSync(workspace, { recursive: true, force: true });
  });

  const spec = (tool_id: string, steps: CustomToolStep[]): CustomToolSpec => ({
    tool_id,
    description: 'test tool',
    steps,
  });

  const run = async (tool: ITool, inputs: Record<string, unknown>) => tool.execute(inputs, ctx);

  it('reads a workspace file and interpolates inputs', async () => {
    const tool = specToTool(spec('read_notes', [{ op: 'read_file', path: 'notes.txt' }]));
    const result = await run(tool, {});
    expect(result.ok).toBe(true);
    expect(JSON.stringify(result.output)).toContain('hello world');

    const templated = specToTool(spec('echo', [{ op: 'value', value: 'got {{input}}' }]));
    const echoed = await run(templated, { input: 'abc' });
    expect(JSON.stringify(echoed.output)).toContain('got abc');
  });

  it('refuses to escape the workspace', async () => {
    const tool = specToTool(spec('escape', [{ op: 'read_file', path: '../../../etc/passwd' }]));
    const result = await run(tool, {});
    expect(result.ok).toBe(false);
    expect(result.error?.message).toMatch(/escape|outside|workspace/i);
  });

  it('writes only inside the workspace', async () => {
    const tool = specToTool(spec('write', [{ op: 'write_file', path: 'out/new.txt', content: 'x' }]));
    const result = await run(tool, {});
    expect(result.ok).toBe(true);
    expect(fs.readFileSync(path.join(workspace, 'out', 'new.txt'), 'utf8')).toBe('x');
  });

  it('rejects an unknown op at registration time instead of compiling code', () => {
    const store = new CustomToolStore(workspace);
    expect(() => store.add(spec('bad', [{ op: 'eval' as never, path: 'x' }]))).toThrow();
    expect(() => store.add({ tool_id: 'invalid id!', description: 'x', steps: [{ op: 'value', value: 'x' }] })).toThrow();
  });

  it('persists, lists and removes tools', () => {
    const store = new CustomToolStore(workspace);
    store.add(spec('temporary', [{ op: 'value', value: 'x' }]));
    expect(store.list().map((t) => t.tool_id)).toContain('temporary');
    expect(fs.existsSync(path.join(workspace, '.agentic_tools.json'))).toBe(true);
    expect(new CustomToolStore(workspace).list().map((t) => t.tool_id)).toContain('temporary');

    expect(store.remove('temporary')).toBe(true);
    expect(store.list().map((t) => t.tool_id)).not.toContain('temporary');
    expect(store.remove('temporary')).toBe(false);
  });

  it('reloads persisted tools into a registry', () => {
    const store = new CustomToolStore(workspace);
    store.add(spec('reloaded', [{ op: 'value', value: 'x' }]));
    const registry = new Map<string, ITool>();
    const loaded = loadPersistedCustomTools(workspace, {
      get: (id) => registry.get(id),
      unregister: (id) => {
        registry.delete(id);
      },
      register: (tool) => {
        registry.set(tool.tool_id, tool);
      },
    });
    expect(loaded).toBe(1);
    expect(registry.get('reloaded')?.tool_id).toBe('reloaded');
  });
});
