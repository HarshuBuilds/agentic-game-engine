import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { DbHandle } from '../src/db/database.js';
import { z } from 'zod';
import { ToolRegistry, getToolRegistry, resetToolRegistry } from '../src/context/tool_registry.js';
import type { ITool, ToolContext } from '../src/context/types.js';
import {
  PolicyEngine,
  UNRESTRICTED_POLICY,
} from '../src/context/sandbox/policy.js';
import type { PermissionPolicy } from '../src/context/sandbox/policy.js';
import { createFilesystemTools } from '../src/context/tools/filesystem_tools.js';
import { createEngineTools } from '../src/context/tools/engine_tools.js';
import type { SceneApiLike } from '../src/context/tools/engine_tools.js';
import { registerDefaultTools } from '../src/context/register_default_tools.js';
import { chunkSource, chunkText } from '../src/context/indexer/chunker.js';
import { WorkspaceWatcher } from '../src/context/indexer/watcher.js';
import { BM25Index } from '../src/context/indexer/bm25_index.js';
import { VectorStore } from '../src/context/indexer/vector_store.js';
import { HybridSearchController } from '../src/context/indexer/hybrid_search.js';
import { ProjectIndexer } from '../src/context/indexer/project_indexer.js';
import { MemoryStore } from '../src/context/memory/memory_store.js';
import { ConsolidationWorker } from '../src/context/memory/consolidator.js';
import { KnowledgeGraph } from '../src/context/knowledge_graph.js';

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'age-context-'));
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
  resetToolRegistry();
});

function baseCtx(overrides: Partial<ToolContext> = {}): ToolContext {  return {
    agent_id: 'agent-1',
    session_id: 'sess-1',
    workspace_root: tmpDir,
    ...overrides,
  };
}

function makeTool(partial: Partial<ITool>): ITool {
  return {
    tool_id: partial.tool_id ?? 'test_tool',
    name: partial.name ?? 'Test Tool',
    description: 'test',
    category: partial.category ?? 'system',
    risk_level: partial.risk_level ?? 'LOW',
    inputs: partial.inputs ?? { type: 'object', properties: {} },
    zodSchema: partial.zodSchema,
    outputs: partial.outputs ?? { type: 'object' },
    execution_timeout_ms: partial.execution_timeout_ms ?? 1000,
    requires_approval: partial.requires_approval,
    execute:
      partial.execute ??
      (async () => ({ ok: true, output: { echo: 'done' } })),
  };
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function waitFor(cond: () => boolean, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!cond()) {
    if (Date.now() > deadline) throw new Error('waitFor timed out');
    await sleep(25);
  }
}

describe('tool registry singleton', () => {
  it('returns the same instance and resets cleanly', () => {
    const a = getToolRegistry();
    const b = getToolRegistry();
    expect(a).toBe(b);
  });
});

describe('tool registry pipeline', () => {
  it('validates inputs via attached zod schema', () => {
    const reg = new ToolRegistry();
    reg.register(
      makeTool({
        tool_id: 'zod_tool',
        zodSchema: z.object({ name: z.string().min(2) }),
      })
    );
    expect(reg.validateInputs('zod_tool', { name: 'ok' }).ok).toBe(true);
    const bad = reg.validateInputs('zod_tool', { name: 'x' });
    expect(bad.ok).toBe(false);
    expect(bad.error).toContain('name');
    expect(reg.validateInputs('nope', {}).ok).toBe(false);
  });

  it('executes a tool and truncates oversized output', async () => {
    const reg = new ToolRegistry();
    reg.register(makeTool({ tool_id: 'big_out' }));
    const ok = await reg.executeTool('big_out', {}, baseCtx());
    expect(ok.ok).toBe(true);

    reg.register(
      makeTool({
        tool_id: 'huge_str',
        execute: async () => ({ ok: true, output: 'x'.repeat(9000) }),
      })
    );
    const big = await reg.executeTool('huge_str', {}, baseCtx());
    expect(big.ok).toBe(true);
    expect(String(big.output).length).toBeLessThan(9000);
    expect(String(big.output)).toContain('[truncated]');
  });

  it('enforces execution timeout via AbortController', async () => {
    const reg = new ToolRegistry();
    let aborted = false;
    reg.register(
      makeTool({
        tool_id: 'slow',
        execution_timeout_ms: 50,
        execute: async (_inputs, ctx) => {
          ctx.signal?.addEventListener('abort', () => {
            aborted = true;
          });
          await sleep(400);
          return { ok: true, output: 'late' };
        },
      })
    );
    const result = await reg.executeTool('slow', {}, baseCtx());
    expect(result.ok).toBe(false);
    expect(result.error?.message).toContain('timed out');
    await sleep(50);
    expect(aborted).toBe(true);
  });

  it('rate limits executions per agent per tool', async () => {
    const reg = new ToolRegistry({ rateLimitPerMinute: 2 });
    reg.register(makeTool({ tool_id: 'rl' }));
    const ctx = baseCtx();
    expect((await reg.executeTool('rl', {}, ctx)).ok).toBe(true);
    expect((await reg.executeTool('rl', {}, ctx)).ok).toBe(true);
    const third = await reg.executeTool('rl', {}, ctx);
    expect(third.ok).toBe(false);
    expect(third.error?.message).toContain('rate limit');
    const otherAgent = await reg.executeTool('rl', {}, baseCtx({ agent_id: 'agent-2' }));
    expect(otherAgent.ok).toBe(true);
  });

  it('gates tools by risk level against sandbox policy', async () => {
    const reg = new ToolRegistry();
    reg.register(makeTool({ tool_id: 'risky', risk_level: 'HIGH' }));
    const result = await reg.executeTool(
      'risky',
      {},
      baseCtx({ sandbox: { level: 2 } })
    );
    expect(result.ok).toBe(false);
    expect(result.error?.message).toMatch(/permission denied/i);
    const allowed = await reg.executeTool(
      'risky',
      {},
      baseCtx({ sandbox: { level: 4 } })
    );
    expect(allowed.ok).toBe(true);
  });

  it('requires approval for HIGH-risk approval-gated tools', async () => {
    const reg = new ToolRegistry();
    const requests: string[] = [];
    reg.register(makeTool({ tool_id: 'del', risk_level: 'HIGH', requires_approval: true }));

    const noHandler = await reg.executeTool('del', { path: 'a.txt' }, baseCtx({ sandbox: { level: 4 } }));
    expect(noHandler.ok).toBe(false);
    expect(noHandler.error?.message).toMatch(/approval/i);

    const denied = await reg.executeTool(
      'del',
      { path: 'a.txt' },
      baseCtx({
        sandbox: { level: 4 },
        requestApproval: async () => false,
      })
    );
    expect(denied.ok).toBe(false);

    const approved = await reg.executeTool(
      'del',
      { path: 'a.txt' },
      baseCtx({
        sandbox: { level: 4 },
        requestApproval: async (info) => {
          requests.push(info.tool_id);
          return true;
        },
      })
    );
    expect(approved.ok).toBe(true);
    expect(requests).toEqual(['del']);
  });

  it('records audit entries and notifies subscribers', async () => {
    const reg = new ToolRegistry();
    reg.register(makeTool({ tool_id: 'audited' }));
    reg.register(
      makeTool({
        tool_id: 'failing',
        execute: async () => {
          throw new Error('boom');
        },
      })
    );
    const events: string[] = [];
    const unsub = reg.subscribe((entry) => events.push(entry.tool_id));
    await reg.executeTool('audited', {}, baseCtx());
    await reg.executeTool('missing_tool', {}, baseCtx());
    await reg.executeTool('failing', {}, baseCtx());
    expect(events).toEqual(['audited', 'missing_tool', 'failing']);
    unsub();
    await reg.executeTool('audited', {}, baseCtx());
    expect(events.length).toBe(3);
    const log = reg.getAuditLog();
    expect(log.length).toBeGreaterThanOrEqual(4);
    const failed = log.find((e) => e.tool_id === 'failing');
    expect(failed?.ok).toBe(false);
    expect(failed?.error).toContain('boom');

    const filtered = reg.list({ category: 'system' });
    expect(filtered.length).toBe(2);
    expect(reg.list({ category: 'filesystem' }).length).toBe(0);
  });
});

describe('PolicyEngine levels matrix', () => {
  let ws: string;
  let engine: PolicyEngine;
  const L = (n: number): PermissionPolicy => ({ level: n as PermissionPolicy['level'] });

  beforeEach(() => {
    ws = fs.mkdtempSync(path.join(os.tmpdir(), 'age-policy-'));
    engine = new PolicyEngine(ws);
  });

  afterEach(() => {
    fs.rmSync(ws, { recursive: true, force: true });
  });

  it('L1 is read-only inside workspace', () => {
    const p = L(1);
    expect(engine.checkPath(p, path.join(ws, 'file.txt'), 'read').allowed).toBe(true);
    expect(engine.checkPath(p, path.join(ws, 'file.txt'), 'write').allowed).toBe(false);
    expect(engine.checkCommand(p, 'node script.js').allowed).toBe(false);
  });

  it('L2 restricts writes to allowed subdirs and execs to allowlist', () => {
    const p = L(2);
    expect(engine.checkPath(p, path.join(ws, 'src', 'main.ts'), 'write').allowed).toBe(true);
    expect(engine.checkPath(p, path.join(ws, 'assets/generated', 'img.png'), 'write').allowed).toBe(true);
    expect(engine.checkPath(p, path.join(ws, 'scenes', 'world.tscn'), 'write').allowed).toBe(false);
    expect(engine.checkCommand(p, 'engine run-tests').allowed).toBe(true);
    expect(engine.checkCommand(p, 'engine format-code --all').allowed).toBe(true);
    expect(engine.checkCommand(p, 'npm test').allowed).toBe(false);
  });

  it('L3 allows dev commands but denies destructive ones', () => {
    const p = L(3);
    expect(engine.checkPath(p, path.join(ws, 'anywhere.bin'), 'write').allowed).toBe(true);
    expect(engine.checkCommand(p, 'node build.js').allowed).toBe(true);
    expect(engine.checkCommand(p, 'npm test -- --filter core').allowed).toBe(true);
    expect(engine.checkCommand(p, 'tsc -p tsconfig.json').allowed).toBe(true);
    expect(engine.checkCommand(p, 'godot --headless --check-only project.godot').allowed).toBe(true);
    expect(engine.checkCommand(p, 'rm -rf /').allowed).toBe(false);
    expect(engine.checkCommand(p, 'del /s C:\\projects').allowed).toBe(false);
    expect(engine.checkCommand(p, 'mkfs.ext4 /dev/sda1').allowed).toBe(false);
    expect(engine.checkCommand(p, 'shutdown /s').allowed).toBe(false);
    expect(engine.checkCommand(p, 'curl http://evil.example').allowed).toBe(false);
  });

  it('L4 allows arbitrary commands within workspace policy', () => {
    const p = L(4);
    expect(engine.checkCommand(p, 'python train.py').allowed).toBe(true);
    expect(engine.checkPath(p, path.join(ws, 'x.bin'), 'write').allowed).toBe(true);
  });

  it('blocks traversal escapes outside the workspace at levels 1-4', () => {
    for (const level of [1, 2, 3, 4]) {
      const p = L(level);
      const escape = engine.checkPath(p, path.join(ws, '..', 'outside.txt'), 'read');
      expect(escape.allowed).toBe(false);
      expect(escape.reason).toMatch(/escapes workspace/i);
      const absoluteOutside = engine.checkPath(p, path.join(path.dirname(ws), 'elsewhere.txt'), 'read');
      expect(absoluteOutside.allowed).toBe(false);
    }
  });

  it('L5 is unrestricted', () => {
    const p = L(5);
    expect(engine.checkPath(p, path.join(path.dirname(ws), 'outside.txt'), 'write').allowed).toBe(true);
    expect(engine.checkCommand(p, 'anything whatsoever').allowed).toBe(true);
  });

  it('mirrors spec constant UNRESTRICTED_POLICY at level 5', () => {
    expect(UNRESTRICTED_POLICY.level).toBe(5);
  });
});

describe('filesystem tools', () => {
  it('reads, lists, writes, deletes with policy checks and scoping', async () => {
    const [readT, listT, writeT] = createFilesystemTools();
    const delTool = createFilesystemTools().find((t) => t.tool_id === 'fs_delete')!;

    const write = await writeT.execute(
      { path: 'src/new_file.ts', content: 'export const x = 1;\n' },
      baseCtx({ sandbox: { level: 2 } })
    );
    expect(write.ok).toBe(true);

    const blockedWrite = await writeT.execute(
      { path: 'outside/file.ts', content: 'x' },
      baseCtx({ sandbox: { level: 2 } })
    );
    expect(blockedWrite.ok).toBe(false);
    expect(blockedWrite.error?.message).toMatch(/restricted|escapes/i);

    const read = await readT.execute({ path: 'src/new_file.ts' }, baseCtx());
    expect(read.ok).toBe(true);
    expect((read.output as { content: string }).content).toContain('export const x');

    const list = await listT.execute({ path: '.' }, baseCtx());
    expect(list.ok).toBe(true);
    const names = (list.output as { entries: Array<{ name: string }> }).entries.map((e) => e.name);
    expect(names).toContain('src');

    const approvedDelete = await delTool.execute({ path: 'src/new_file.ts' }, baseCtx());
    expect(approvedDelete.ok).toBe(true);
    expect(fs.existsSync(path.join(tmpDir, 'src', 'new_file.ts'))).toBe(false);

    const escapeRead = await readT.execute({ path: '../secret.txt' }, baseCtx());
    expect(escapeRead.ok).toBe(false);
  });

  it('registers into default registry via registerDefaultTools', () => {
    const registered = registerDefaultTools({ workspaceRoot: tmpDir });
    const ids = registered.map((t) => t.tool_id);
    expect(ids).toEqual(
      expect.arrayContaining(['fs_read_file', 'fs_list_dir', 'fs_write_file', 'fs_delete'])
    );
    const reg = getToolRegistry();
    expect(reg.get('fs_write_file')?.risk_level).toBe('MEDIUM');
    expect(reg.get('fs_delete')?.requires_approval).toBe(true);
    expect(reg.list({ category: 'filesystem' }).length).toBe(4);
  });
});

describe('engine tools with mock scene api', () => {
  function mockApi(): SceneApiLike & { calls: string[] } {
    const calls: string[] = [];
    return {
      calls,
      getContext: () => {
        calls.push('getContext');
        return { scene_path: 'res://levels/test.tscn', selection: [] };
      },
      setProperty: (target, property) => {
        calls.push(`setProperty:${target}.${property}`);
        return undefined;
      },
      addChild: (parent, type, name) => {
        calls.push(`addChild:${parent}/${type}/${name}`);
        return `.${name}`;
      },
    };
  }

  it('exposes context, property writes, and spawning through structural SceneApiLike', async () => {
    const api = mockApi();
    const [getCtx, setProp, spawn] = createEngineTools({ sceneApi: api });

    const ctxOut = await getCtx.execute({}, baseCtx());
    expect(ctxOut.ok).toBe(true);
    expect((ctxOut.output as { scene_path: string }).scene_path).toBe('res://levels/test.tscn');

    const propOut = await setProp.execute(
      { node_path: './Player', property: 'speed', value: 42 },
      baseCtx()
    );
    expect(propOut.ok).toBe(true);
    expect(api.calls).toContain('setProperty:./Player.speed');

    const spawnOut = await spawn.execute(
      { parent: '.', type: 'Node2D', name: 'Enemy' },
      baseCtx()
    );
    expect(spawnOut.ok).toBe(true);
    expect((spawnOut.output as { path: string }).path).toBe('.Enemy');
    expect(api.calls.some((c) => c.startsWith('addChild'))).toBe(true);
  });

  it('surfaces scene api failures as failed ToolResults', async () => {
    const api: SceneApiLike = {
      getContext: () => {
        throw new Error('bridge offline');
      },
      setProperty: () => undefined,
      addChild: () => 'ok',
    };
    const [getCtx] = createEngineTools({ sceneApi: api });
    const out = await getCtx.execute({}, baseCtx());
    expect(out.ok).toBe(false);
    expect(out.error?.message).toBe('bridge offline');
  });

  it('rejects invalid engine tool payloads via zod', async () => {
    const [, setProp] = createEngineTools({ sceneApi: mockApi() });
    const reg = new ToolRegistry();
    reg.register(setProp);
    const bad = await reg.executeTool('engine_set_property', { node_path: '' }, baseCtx());
    expect(bad.ok).toBe(false);
    expect(bad.error?.schema_expected).toBeDefined();
  });
});

describe('chunker', () => {
  const tsSource = [
    'import fs from "node:fs";',
    '',
    'export class Player {',
    '  speed = 10;',
    '  run() { return this.speed; }',
    '}',
    '',
    'function jump(height) {',
    '  const v = { height };',
    '  return v;',
    '}',
    '',
    'const util = (n) => {',
    '  return n * 2;',
    '};',
  ].join('\n');

  it('splits top-level braces into class/function chunks', () => {
    const chunks = chunkSource(tsSource, 'ts');
    expect(chunks.length).toBe(3);
    expect(chunks[0].kind).toBe('class');
    expect(chunks[0].content).toContain('class Player');
    expect(chunks[1].kind).toBe('function');
    expect(chunks[1].start_line).toBe(8);
    expect(chunks[2].kind).toBe('function');
    expect(chunks[2].end_line).toBe(15);
  });

  it('handles gd/py def boundaries by indentation', () => {
    const gdSource = [
      'extends Node2D',
      '',
      'class_name EnemyBrain',
      '',
      'func _ready():',
      '\tprint("hi")',
      '\tif true:',
      '\t\tprint("nested")',
      '',
      'func take_damage(amount):',
      '\thealth -= amount',
      'var leftover = true',
    ].join('\n');
    const chunks = chunkSource(gdSource, 'gd');
    expect(chunks.length).toBe(2);
    expect(chunks[0].kind).toBe('function');
    expect(chunks[0].content).toContain('_ready');
    expect(chunks[1].content).toContain('take_damage');
    expect(chunks[1].end_line).toBe(12);
  });

  it('falls back to a single block for brace-less code', () => {
    const chunks = chunkSource('just some plain text\nno braces here', 'js');
    expect(chunks.length).toBe(1);
    expect(chunks[0].kind).toBe('block');
  });

  it('slides chunkText windows with overlap', () => {
    const words = Array.from({ length: 120 }, (_, i) => `w${i}`);
    const text = words.join(' ');
    const chunks = chunkText(text, { maxTokens: 50, overlap: 10 });
    expect(chunks.length).toBe(3);
    expect(chunks[0].content.split(' ').length).toBe(50);
    expect(chunks[1].content).toContain('w40');
    expect(chunks[2].content.split(' ').length).toBe(40);
    const multiline = Array.from({ length: 30 }, (_, i) => `line${i}\n`).join('');
    const mlChunks = chunkText(multiline, { maxTokens: 8, overlap: 2 });
    expect(mlChunks[0].start_line).toBe(1);
    expect(mlChunks[1].end_line).toBeGreaterThan(mlChunks[0].end_line);
  });
});

describe('bm25 index', () => {
  let db: DbHandle;

  beforeEach(() => {
    db = new DatabaseSync(':memory:') as unknown as DbHandle;
  });

  afterEach(() => {
    db.close();
  });

  it('finds documents by keyword and negates bm25 rank', () => {
    const index = new BM25Index(db);
    index.upsertDocument('design/platformer.md', [
      'the player can jump and gravity pulls them down',
      'gravity affects jump height in the platformer loop',
    ]);
    index.upsertDocument('docs/ui.md', ['the menu shows buttons for settings and save']);

    const hits = index.search('gravity jump', 5);
    expect(hits.length).toBe(2);
    expect(hits[0].path).toBe('design/platformer.md');
    expect(hits[0].score).toBeGreaterThan(hits[1].score);
    expect(index.search('buttons menu')[0].path).toBe('docs/ui.md');
  });

  it('upsert replaces previous rows and removeDocument clears them', () => {
    const index = new BM25Index(db);
    index.upsertDocument('a.md', ['old content about apples']);
    index.upsertDocument('a.md', ['new content about zebras']);
    const hits = index.search('zebras');
    expect(hits.length).toBe(1);
    expect(index.search('apples').length).toBe(0);
    index.removeDocument('a.md');
    expect(index.search('zebras').length).toBe(0);
  });
});

describe('vector store', () => {
  it('embeds deterministically and ranks semantic matches first', () => {
    const store = new VectorStore(256);
    store.addDocument('game/platformer.gd', [
      'gravity accelerates the player downward until jump velocity lifts them',
    ]);
    store.addDocument('ui/pause_menu.ts', [
      'pause menu renders buttons for resume settings and quit actions',
    ]);

    const q1 = store.embed('gravity jump player physics');
    const q2 = store.embed('gravity jump player physics');
    expect(Array.from(q1)).toEqual(Array.from(q2));

    const norm = Math.sqrt(q1.reduce((acc, v) => acc + v * v, 0));
    expect(norm).toBeCloseTo(1, 6);

    const hits = store.search(q1, 2);
    expect(hits.length).toBe(2);
    expect(hits[0].path).toBe('game/platformer.gd');
    expect(hits[0].score).toBeGreaterThan(hits[1].score);

    store.removeDocument('game/platformer.gd');
    expect(store.size()).toBe(1);
  });
});

describe('hybrid search RRF', () => {
  it('merges bm25 and vector rankings with reciprocal rank fusion', async () => {
    const db = new DatabaseSync(':memory:') as unknown as DbHandle;
    const bm25 = new BM25Index(db);
    const vector = new VectorStore();
    const hybrid = new HybridSearchController(bm25, vector);

    bm25.upsertDocument('platformer.gd', [
      'gravity jump physics for the player character controller',
    ]);
    vector.addDocument('platformer.gd', [
      'gravity jump physics for the player character controller',
    ]);
    bm25.upsertDocument('story.md', ['the gravity of the situation in act three']);
    vector.addDocument('story.md', ['the gravity of the situation in act three']);
    vector.addDocument('menu.ts', ['button colors and hover states for menus']);

    const results = await hybrid.search('gravity jump', {}, 5);
    expect(results.length).toBeGreaterThan(0);
    expect(results[0].path).toBe('platformer.gd');

    const platformer = results.find((r) => r.path === 'platformer.gd')!;
    const storyOnlyBm25 = results.find((r) => r.path === 'story.md');
    expect(platformer.score).toBeGreaterThan(storyOnlyBm25?.score ?? 0);

    const prefixed = await hybrid.search('gravity', { pathPrefix: 'platformer' }, 5);
    expect(prefixed.every((r) => r.path.startsWith('platformer'))).toBe(true);
    db.close();
  });
});

describe('project indexer', () => {
  it('indexes files with the right chunker and updates both indexes', async () => {
    const db = new DatabaseSync(':memory:') as unknown as DbHandle;
    fs.writeFileSync(
      path.join(tmpDir, 'hero.gd'),
      ['extends CharacterBody2D', '', 'func jump():', '\tvelocity.y = -400'].join('\n')
    );
    fs.writeFileSync(
      path.join(tmpDir, 'notes.md'),
      Array.from({ length: 1200 }, (_, i) => `word${i}`).join(' ')
    );

    const indexer = new ProjectIndexer(tmpDir, db, { debounceMs: 50 });
    expect(indexer.indexFile('hero.gd')).toBe(1);
    const mdChunks = indexer.indexFile('notes.md');
    expect(mdChunks).toBeGreaterThan(1);
    expect(indexer.stats()).toEqual({ files: 2, chunks: 1 + mdChunks });

    const hits = await indexer.search('jump velocity');
    expect(hits[0]?.path).toBe('hero.gd');

    indexer.removeFile('notes.md');
    expect(indexer.stats()).toEqual({ files: 1, chunks: 1 });

    fs.rmSync(path.join(tmpDir, 'notes.md'));
    fs.writeFileSync(path.join(tmpDir, 'extra.py'), 'def helper():\n    return 1\n');
    indexer.reindexAll();
    expect(indexer.stats().files).toBe(2);
    const pyHits = await indexer.search('helper');
    expect(pyHits.some((h) => h.path === 'extra.py')).toBe(true);
    db.close();
  });

  it('walks reindexAll skipping node_modules and .git', async () => {
    const db = new DatabaseSync(':memory:') as unknown as DbHandle;
    fs.mkdirSync(path.join(tmpDir, 'node_modules', 'pkg'), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, '.git'), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'node_modules', 'pkg', 'index.js'), 'module.exports = 1;');
    fs.writeFileSync(path.join(tmpDir, '.git', 'config.json'), '{}');
    fs.writeFileSync(path.join(tmpDir, 'src', 'main.ts'), 'export function main() {\n  return 0;\n}\n');

    const indexer = new ProjectIndexer(tmpDir, db);
    indexer.reindexAll();
    expect(indexer.stats().files).toBe(1);
    db.close();
  });
});

describe('watcher debounce', () => {
  it('coalesces rapid fs operations into batched events', async () => {
    const batches: Array<Array<{ op: string; path: string }>> = [];
    const watcher = new WorkspaceWatcher(tmpDir, { debounceMs: 150 });
    watcher.onChange((batch) => batches.push(batch));
    watcher.start();

    fs.writeFileSync(path.join(tmpDir, 'a.gd'), 'one');
    fs.writeFileSync(path.join(tmpDir, 'b.ts'), 'two');
    fs.writeFileSync(path.join(tmpDir, 'a.gd'), 'one updated');

    await waitFor(() => batches.length > 0);
    await sleep(250);

    const flat = batches.flat();
    const byPath = new Map(flat.map((e) => [e.path, e.op]));
    expect(byPath.has('a.gd')).toBe(true);
    expect(byPath.has('b.ts')).toBe(true);
    expect(byPath.get('b.ts')).toBe('CREATE');

    fs.unlinkSync(path.join(tmpDir, 'a.gd'));
    await waitFor(() => flatHasDelete());

    function flatHasDelete(): boolean {
      return batches.flat().some((e) => e.path === 'a.gd' && e.op === 'DELETE');
    }

    watcher.stop();
    expect(watcher.isRunning()).toBe(false);
  });

  it('ignores unlisted extensions and ignored directories', async () => {
    fs.mkdirSync(path.join(tmpDir, 'node_modules', 'lib'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'node_modules', 'lib', 'dep.js'), 'x');
    fs.writeFileSync(path.join(tmpDir, 'asset.png'), 'binary-ish');

    const batches: Array<Array<{ op: string; path: string }>> = [];
    const watcher = new WorkspaceWatcher(tmpDir, { debounceMs: 120 });
    watcher.onChange((batch) => batches.push(batch));
    watcher.start();

    fs.writeFileSync(path.join(tmpDir, 'scene.tscn'), '[node name="Root" type="Node"]');
    await waitFor(() => batches.flat().some((e) => e.path.endsWith('.tscn')));

    const paths = batches.flat().map((e) => e.path);
    expect(paths).not.toContain(path.join('node_modules', 'lib', 'dep.js'));
    expect(paths).not.toContain('asset.png');
    watcher.stop();
  });
});

describe('memory store', () => {
  let db: DbHandle;
  let memory: MemoryStore;

  beforeEach(() => {
    db = new DatabaseSync(':memory:') as unknown as DbHandle;
    memory = new MemoryStore(db);
  });

  afterEach(() => {
    db.close();
  });

  it('appends episodic rows and retrieves conversations in order', () => {
    memory.appendEpisodic({
      agent_id: 'agent-1',
      conversation_id: 'conv-1',
      role: 'user',
      content: 'hello there',
    });
    memory.appendEpisodic({
      conversation_id: 'conv-1',
      role: 'assistant',
      content: 'greetings',
    });
    memory.appendEpisodic({ conversation_id: 'conv-2', role: 'user', content: 'other' });

    const conv = memory.getConversation('conv-1');
    expect(conv.length).toBe(2);
    expect(conv[0].role).toBe('user');
    expect(conv[1].content).toBe('greetings');
    expect(conv[0].id).toBeLessThan(conv[1].id);
    expect(memory.getActiveConversationIds(10).sort()).toEqual(['conv-1', 'conv-2']);
    // A negative window must not resurrect anything (clamped to "now").
    expect(memory.getActiveConversationIds(-5).sort()).toEqual(['conv-1', 'conv-2']);
  });

  it('dedupes facts exactly and increments weight instead of inserting', () => {
    const first = memory.extractAndStoreFact('The player prefers dark themes.');
    expect(first?.inserted).toBe(true);
    const dup = memory.extractAndStoreFact('The player prefers dark themes.');
    expect(dup?.inserted).toBe(false);
    expect(dup?.id).toBe(first?.id);

    const nearDup = memory.extractAndStoreFact('the player prefers dark themes');
    expect(nearDup?.inserted).toBe(false);

    const rows = db
      .prepare('SELECT weight, confidence FROM semantic_facts WHERE id = ?')
      .all(first!.id) as unknown as Array<{ weight: number; confidence: number }>;
    expect(rows.length).toBe(1);
    expect(Number(rows[0].weight)).toBe(3);
    expect(Number(rows[0].confidence)).toBeCloseTo(1, 5);
  });

  it('retrieves facts scored by keyword overlap times weight', () => {
    memory.extractAndStoreFact('The game must target 60 fps on low-end hardware.');
    memory.extractAndStoreFact('Enemies always drop coins when defeated.');
    memory.extractAndStoreFact('The player prefers dark themes.');

    const facts = memory.retrieveFacts('fps hardware performance', 5);
    expect(facts.length).toBeGreaterThan(0);
    expect(facts[0].fact_text).toContain('60 fps');

    const weighted = memory.retrieveFacts('coins enemies', 5);
    expect(weighted[0].fact_text).toContain('drop coins');
    expect(memory.retrieveFacts('completely unrelated query terms xyzzy').length).toBe(0);
  });
});

describe('consolidation worker', () => {
  let db: DbHandle;
  let memory: MemoryStore;

  beforeEach(() => {
    db = new DatabaseSync(':memory:') as unknown as DbHandle;
    memory = new MemoryStore(db);
  });

  afterEach(() => {
    db.close();
  });

  it('stores llm-produced newline-separated facts', async () => {
    memory.appendEpisodic({ conversation_id: 'c1', role: 'user', content: 'I prefer short sessions.' });
    const llm = {
      complete: async () => 'The user prefers short sessions.\nThe project must use Godot 4.\n\n',
    };
    const worker = new ConsolidationWorker(memory, llm);
    const outcome = await worker.consolidate('c1');
    expect(outcome.facts_stored).toBe(2);
    expect(outcome.used_fallback).toBe(false);
    expect(memory.retrieveFacts('godot', 5).length).toBe(1);
  });

  it('falls back to naive extraction when the llm throws', async () => {
    memory.appendEpisodic({
      conversation_id: 'c2',
      role: 'user',
      content: 'Hello!\nI always playtest before committing. What time is it?\nThe build must pass lint.',
    });
    const failingLlm = {
      complete: async () => {
        throw new Error('provider down');
      },
    };
    const worker = new ConsolidationWorker(memory, failingLlm);
    const outcome = await worker.consolidate('c2');
    expect(outcome.used_fallback).toBe(true);
    expect(outcome.facts_stored).toBe(2);
    const facts = memory.retrieveFacts('playtest lint', 5);
    expect(facts.length).toBe(2);
  });

  it('schedule is idempotent and stop clears the timer', async () => {
    const worker = new ConsolidationWorker(memory, {
      complete: async () => 'fact one',
    });
    worker.schedule(10);
    worker.schedule(10);
    expect(worker.isScheduled()).toBe(true);
    memory.appendEpisodic({ conversation_id: 'tick', role: 'user', content: 'seed' });
    await sleep(60);
    worker.stop();
    worker.stop();
    expect(worker.isScheduled()).toBe(false);
  });
});

describe('knowledge graph', () => {
  function buildGraph(): KnowledgeGraph {
    const kg = new KnowledgeGraph();
    kg.addNode('Actor', 'hero', { name: 'Aria' });
    kg.addNode('Location', 'village', { name: 'Riverside Village' });
    kg.addNode('Location', 'forest', { name: 'Whispering Forest' });
    kg.addNode('Location', 'cave', { name: 'Echo Cave' });
    kg.addEdge('LOCATED_IN', 'village', 'forest');
    kg.addEdge('LOCATED_IN', 'forest', 'cave');
    return kg;
  }

  it('moveActor replaces prior LOCATED_IN edges', () => {
    const kg = buildGraph();
    kg.moveActor('hero', 'village');
    expect(
      kg.query({ edgeType: 'LOCATED_IN' }).edges.filter((e) => e.from === 'hero').length
    ).toBe(1);
    kg.moveActor('hero', 'cave');
    const edges = kg.query({ edgeType: 'LOCATED_IN' }).edges.filter((e) => e.from === 'hero');
    expect(edges.length).toBe(1);
    expect(edges[0].to).toBe('cave');
  });

  it('findShortestPath BFS finds location chains', () => {
    const kg = buildGraph();
    kg.moveActor('hero', 'village');
    const path = kg.findShortestPath('hero', 'Location');
    expect(path).toEqual(['hero', 'village']);
    kg.moveActor('hero', 'cave');
    expect(kg.findShortestPath('hero', 'Location')).toEqual(['hero', 'cave']);
    expect(kg.findShortestPath('missing-node', 'Location')).toBeNull();

    const deep = new KnowledgeGraph();
    deep.addNode('Location', 'l1');
    deep.addNode('Item', 'key');
    deep.addNode('Actor', 'npc');
    deep.addEdge('OWNS', 'npc', 'key');
    deep.addNode('Location', 'l9');
    deep.addEdge('LOCATED_IN', 'npc', 'l1');
    deep.addEdge('LOCATED_IN', 'l1', 'l9');
    const itemPath = deep.findShortestPath('key', 'Location');
    expect(itemPath).toEqual(['key', 'npc', 'l1']);
  });

  it('query filters nodes and edges, neighborhood respects radius', () => {
    const kg = buildGraph();
    kg.moveActor('hero', 'village');
    const actorsInVillage = kg.query({ nodeType: 'Actor', edgeType: 'LOCATED_IN' });
    expect(actorsInVillage.nodes.map((n) => n.id)).toEqual(['hero']);

    const hood = kg.neighborhood('village', 1);
    expect(hood.nodes.map((n) => n.id).sort()).toEqual(['forest', 'hero', 'village']);
    const wideHood = kg.neighborhood('village', 2);
    expect(wideHood.nodes.map((n) => n.id)).toContain('cave');
    expect(kg.neighborhood('ghost', 2).nodes.length).toBe(0);
  });

  it('applies engine events and round-trips serialization', () => {
    const kg = new KnowledgeGraph();
    expect(
      kg.applyEngineEvent({
        type: 'actor_moved',
        payload: { actor: 'hero', to_location: 'tavern' },
      })
    ).toBe(true);
    kg.applyEngineEvent({ type: 'item_equipped', payload: { actor: 'hero', item: 'sword' } });
    kg.applyEngineEvent({ type: 'faction_hostile', payload: { faction_a: 'elves', faction_b: 'orcs' } });
    expect(kg.applyEngineEvent({ type: 'unknown_event', payload: {} })).toBe(false);

    expect(kg.query({ nodeType: 'Item' }).nodes[0]?.id).toBe('sword');
    expect(
      kg.query({ edgeType: 'EQUIPPED' }).edges.map((e) => `${e.from}->${e.to}`)
    ).toEqual(['hero->sword']);

    const snapshot = kg.serialize();
    const restored = new KnowledgeGraph();
    restored.deserialize(snapshot);
    expect(JSON.parse(restored.serialize())).toEqual(JSON.parse(snapshot));
    expect(restored.query({ edgeType: 'HOSTILE_TO' }).edges.length).toBe(1);

    kg.applyEngineEvent({ type: 'item_unequipped', payload: { actor: 'hero', item: 'sword' } });
    expect(kg.query({ edgeType: 'EQUIPPED' }).edges.length).toBe(0);
    kg.applyEngineEvent({ type: 'node_removed', payload: { id: 'tavern' } });
    expect(kg.getNode('tavern')).toBeUndefined();
  });
});
