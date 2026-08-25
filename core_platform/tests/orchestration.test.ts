import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { InMemoryEventBus } from '../src/orchestration/message_bus.js';
import {
  makeEnvelope,
  encodeMessage,
  decodeMessage,
  MessageEnvelopeSchema,
  TaskAssignmentPayloadSchema,
  TaskStatusUpdatePayloadSchema,
  ProtocolError,
} from '../src/orchestration/protocol.js';
import type { TaskAssignmentPayload, TaskStatusUpdatePayload } from '../src/orchestration/protocol.js';
import { TaskGraph, CycleDetectedError } from '../src/orchestration/dag.js';
import { Planner, OfflinePlanner } from '../src/orchestration/planner.js';
import { AgentRegistry } from '../src/orchestration/agent_registry.js';
import { Orchestrator } from '../src/orchestration/orchestrator.js';
import type { ToolExecutor, ToolResult } from '../src/orchestration/agents/base_agent.js';
import { lintGdScript } from '../src/orchestration/agents/qa_agent.js';

function tmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'age-orch-'));
}

describe('InMemoryEventBus', () => {
  it('delivers messages to subscribers on a topic', async () => {
    const bus = new InMemoryEventBus();
    const seen: Array<{ topic: string; msg: unknown }> = [];
    bus.subscribe('t', (msg, topic) => { seen.push({ topic, msg }); });
    await bus.publish('t', { n: 1 });
    expect(seen).toEqual([{ topic: 't', msg: { n: 1 } }]);
  });

  it('supports wildcard subscribers and unsubscribe', async () => {
    const bus = new InMemoryEventBus();
    const wild: string[] = [];
    const exact: string[] = [];
    const off = bus.subscribe('*', (_msg, topic) => { wild.push(topic); });
    bus.subscribe('a', (_msg, topic) => { exact.push(topic); });
    await bus.publish('a', null);
    await bus.publish('b', null);
    off();
    await bus.publish('c', null);
    expect(wild).toEqual(['a', 'b']);
    expect(exact).toEqual(['a']);
  });

  it('awaits async handlers sequentially per topic and isolates handler errors', async () => {
    const bus = new InMemoryEventBus();
    const order: string[] = [];
    bus.subscribe('t', async () => {
      await new Promise((r) => setTimeout(r, 10));
      order.push('slow');
    });
    bus.subscribe('t', () => {
      order.push('boom');
      throw new Error('handler failure');
    });
    bus.subscribe('t', () => {
      order.push('last');
    });
    await bus.publish('t', null);
    expect(order).toEqual(['slow', 'boom', 'last']);
  });
});

describe('protocol', () => {
  const assignmentPayload: TaskAssignmentPayload = {
    task_id: 't1',
    module: 'mechanics',
    description: 'do the thing',
    dependencies_outputs: {},
    expected_deliverables: ['scripts/player.gd'],
  };

  it('round-trips an envelope through encode/decode', () => {
    const envelope = makeEnvelope('TASK_ASSIGNMENT', 'orchestrator', 'coder_1', assignmentPayload);
    const decoded = decodeMessage(encodeMessage(envelope));
    expect(decoded.message_type).toBe('TASK_ASSIGNMENT');
    if (decoded.message_type === 'TASK_ASSIGNMENT') {
      expect(decoded.payload.task_id).toBe('t1');
    }
  });

  it('rejects malformed envelopes and payloads via safeParse', () => {
    expect(() => decodeMessage('not json at all')).toThrow(ProtocolError);
    expect(() => decodeMessage('{}')).toThrow(ProtocolError);
    expect(
      MessageEnvelopeSchema.safeParse({
        message_id: 'nope',
        timestamp: 'nope',
        sender_id: 's',
        recipient_id: 'r',
        message_type: 'UNKNOWN_TYPE',
        payload: {},
      }).success,
    ).toBe(false);

    const badAssignment = { ...assignmentPayload, expected_deliverables: 'should-be-array' };
    expect(TaskAssignmentPayloadSchema.safeParse(badAssignment).success).toBe(false);

    const status: Omit<TaskStatusUpdatePayload, 'status'> = { task_id: 't1' };
    expect(TaskStatusUpdatePayloadSchema.safeParse({ ...status, status: 'WRONG' }).success).toBe(false);
    expect(TaskStatusUpdatePayloadSchema.safeParse({ ...status, status: 'COMPLETED' }).success).toBe(true);
  });
});

describe('TaskGraph', () => {
  it('throws on duplicate task ids', () => {
    const g = new TaskGraph();
    g.addTask({ task_id: 'a', module: 'm', description: '' });
    expect(() => g.addTask({ task_id: 'a', module: 'm', description: '' })).toThrow(/Duplicate/);
  });

  it('detects leaf tasks as zero-dependency tasks', () => {
    const g = new TaskGraph();
    g.addTask({ task_id: 'a', module: 'm', description: '' });
    g.addTask({ task_id: 'b', module: 'm', description: '', dependencies: ['a'] });
    expect(g.leafTasks().map((n) => n.task_id)).toEqual(['a']);
  });

  it('unlocks children only when all parents complete', () => {
    const g = new TaskGraph();
    g.addTask({ task_id: 'a', module: 'm', description: '' });
    g.addTask({ task_id: 'b', module: 'm', description: '' });
    g.addTask({ task_id: 'c', module: 'm', description: '', dependencies: ['a', 'b'] });
    expect(g.get('c')!.status).toBe('PENDING');
    g.markCompleted('a');
    expect(g.get('c')!.status).toBe('PENDING');
    g.markCompleted('b');
    expect(g.get('c')!.status).toBe('READY');
  });

  it('detects cycles with Kahn algorithm and throws listing nodes', () => {
    const g = new TaskGraph();
    g.addTask({ task_id: 'a', module: 'm', description: '' });
    g.addTask({ task_id: 'b', module: 'm', description: '', dependencies: ['a'] });
    g.addTask({ task_id: 'c', module: 'm', description: '', dependencies: ['b'] });
    expect(() => g.addDependency('c', 'a')).toThrow(CycleDetectedError);
    try {
      g.addDependency('c', 'a');
      throw new Error('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(CycleDetectedError);
      const cycle = err as CycleDetectedError;
      expect(cycle.cycleNodes.sort()).toEqual(['a', 'b', 'c']);
    }
  });

  it('marks descendants BLOCKED when a task fails', () => {
    const g = new TaskGraph();
    g.addTask({ task_id: 'root', module: 'm', description: '' });
    g.addTask({ task_id: 'mid', module: 'm', description: '', dependencies: ['root'] });
    g.addTask({ task_id: 'leaf', module: 'm', description: '', dependencies: ['mid'] });
    g.addTask({ task_id: 'independent', module: 'm', description: '' });
    g.markFailed('root');
    expect(g.get('root')!.status).toBe('FAILED');
    expect(g.get('mid')!.status).toBe('BLOCKED');
    expect(g.get('leaf')!.status).toBe('BLOCKED');
    expect(g.get('independent')!.status).toBe('READY');
  });

  it('round-trips through toJSON/fromJSON and reports stats', () => {
    const g = new TaskGraph();
    g.addTask({ task_id: 'a', module: 'design', description: 'x', deliverables: ['f.md'] });
    g.addTask({ task_id: 'b', module: 'code', description: 'y', dependencies: ['a'] });
    g.markInProgress('a');
    const snap = g.toJSON();
    const g2 = new TaskGraph();
    g2.fromJSON(JSON.parse(JSON.stringify(snap)));
    expect(g2.toJSON()).toEqual(snap);
    expect(g2.stats()).toMatchObject({ total: 2, in_progress: 1, pending: 1 });
    g2.reset();
    expect(g2.stats().total).toBe(0);
  });

  it('orders readyTasks by priority', () => {
    const g = new TaskGraph();
    g.addTask({ task_id: 'normal', module: 'm', description: '' });
    g.addTask({ task_id: 'urgent', module: 'm', description: '', priority: 1 });
    expect(g.readyTasks().map((n) => n.task_id)).toEqual(['urgent', 'normal']);
  });
});

describe('Planner offline mode', () => {
  it('produces a deterministic DAG ending with QA depending on all producers', async () => {
    const planner = new Planner();
    const g1 = await planner.decompose('make a 2D platformer with coins and enemies');
    const g2 = await planner.decompose('make a 2D platformer with coins and enemies');
    expect(g1.toJSON()).toEqual(g2.toJSON());

    const nodes = g1.allTasks();
    const qaNodes = nodes.filter((n) => n.module === 'qa');
    expect(qaNodes.length).toBeGreaterThanOrEqual(1);
    for (const qa of qaNodes) {
      const others = nodes.filter((n) => n.task_id !== qa.task_id).map((n) => n.task_id);
      for (const other of others) {
        expect(qa.dependencies).toContain(other);
      }
    }
    expect(nodes.some((n) => n.deliverables.includes('scripts/player.gd'))).toBe(true);
    expect(nodes.some((n) => n.deliverables.includes('scripts/enemy.gd'))).toBe(true);
  });

  it('adds save-system and menu tasks when keywords are present', () => {
    const tasks = new OfflinePlanner().plan('make an rpg with a main menu, settings and a save system');
    const ids = tasks.map((t) => t.id);
    expect(ids).toContain('save_system');
    expect(ids).toContain('main_menu_ui');
    expect(ids).toContain('settings_menu_ui');
  });

  it('extracts JSON objects from fenced LLM output', async () => {
    const { extractJsonObject } = await import('../src/orchestration/planner.js');
    const raw = '```json\n{"tasks":[{"id":"a","module":"design"}]}\n```';
    expect(extractJsonObject(raw)).toBe('{"tasks":[{"id":"a","module":"design"}]}');
  });
});

describe('AgentRegistry', () => {
  it('resolves modules to roles with sensible defaults', () => {
    const registry = new AgentRegistry();
    expect(registry.resolveForModule('world')).toBe('world_builder');
    expect(registry.resolveForModule('qa')).toBe('qa_agent');
    expect(registry.resolveForModule('assets')).toBe('asset_generator');
    expect(registry.resolveForModule('design')).toBe('director');
    expect(registry.resolveForModule('narrative')).toBe('director');
    expect(registry.resolveForModule('mechanics')).toBe('coder');
    expect(registry.resolveForModule('ui')).toBe('coder');
    expect(registry.resolveForModule('unknown_module')).toBe('coder');
  });
});

function makeFakeExecutor(root: string): { executor: ToolExecutor; writes: string[] } {
  const writes: string[] = [];
  return {
    writes,
    executor: {
      async execute(toolId: string, inputs: unknown): Promise<ToolResult> {
        const i = inputs as { path?: string; dir?: string; ext?: string; content?: string };
        switch (toolId) {
          case 'fs_write_file': {
            if (typeof i.path !== 'string' || typeof i.content !== 'string') {
              return { ok: false, error: { message: 'bad inputs' } };
            }
            const abs = path.isAbsolute(i.path) ? i.path : path.join(root, i.path);
            fs.mkdirSync(path.dirname(abs), { recursive: true });
            fs.writeFileSync(abs, i.content, 'utf8');
            writes.push(i.path.replace(/\\/g, '/'));
            return { ok: true, output: { path: i.path } };
          }
          case 'fs_read_file': {
            try {
              const abs = path.isAbsolute(i.path!) ? i.path! : path.join(root, i.path!);
              const content = fs.readFileSync(abs, 'utf8');
              return { ok: true, output: { path: i.path, content } };
            } catch {
              return { ok: false, error: { message: `cannot read file: ${i.path}` } };
            }
          }
          case 'fs_list': {
            const abs = path.isAbsolute(i.dir!) ? i.dir! : path.join(root, i.dir!);
            if (!fs.existsSync(abs)) return { ok: false, error: { message: `missing dir ${i.dir}` } };
            let files = fs
              .readdirSync(abs)
              .map((f) => `${i.dir!.replace(/\\/g, '/')}/${f}`);
            if (i.ext) {
              const ext = i.ext;
              files = files.filter((f) => f.endsWith(ext));
            }
            return { ok: true, output: { files } };
          }
          default:
            return { ok: false, error: { message: `unknown tool ${toolId}` } };
        }
      },
    },
  };
}

const PLATFORMER_PROMPT = 'make a 2D platformer with coins and enemies';

async function waitFor(condition: () => boolean, timeoutMs: number, message: string): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (condition()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(message);
}

describe('Orchestrator end-to-end (offline)', () => {
  let root: string;

  beforeEach(() => {
    root = tmpDir();
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('runs a full platformer build until every task completes and files exist', async () => {
    const fake = makeFakeExecutor(root);
    const orchestrator = new Orchestrator({ executor: fake.executor, pollIntervalMs: 50 });
    try {
      await orchestrator.bootstrapFromPrompt(root, PLATFORMER_PROMPT);
      await waitFor(() => orchestrator.isIdle(), 10000, 'orchestrator never went idle');

      expect(fs.existsSync(path.join(root, 'scripts', 'player.gd'))).toBe(true);
      expect(fs.existsSync(path.join(root, 'scripts', 'enemy.gd'))).toBe(true);
      expect(fs.existsSync(path.join(root, 'design', 'gdd.md'))).toBe(true);
      expect(fs.existsSync(path.join(root, 'design', 'level_01.json'))).toBe(true);
      expect(fs.existsSync(path.join(root, 'reports', 'qa_report.md'))).toBe(true);
      expect(fs.existsSync(path.join(root, 'assets', 'manifest.json'))).toBe(true);
      const svgDir = path.join(root, 'assets', 'generated');
      expect(fs.existsSync(svgDir)).toBe(true);
      expect(fs.readdirSync(svgDir).some((f) => f.endsWith('.svg'))).toBe(true);

      const stats = orchestrator.graph.stats();
      expect(stats.completed).toBe(stats.total);
      expect(stats.failed).toBe(0);

      const player = fs.readFileSync(path.join(root, 'scripts', 'player.gd'), 'utf8');
      expect(player).toContain('extends CharacterBody2D');
      expect(player).toContain('coin_collected');

      const report = fs.readFileSync(path.join(root, 'reports', 'qa_report.md'), 'utf8');
      expect(report).toContain('PASS');
    } finally {
      await orchestrator.stop();
    }
  }, 20000);

  it('creates a FIX_BUG cycle when QA finds defects, then resolves it', async () => {
    const scriptsDir = path.join(root, 'scripts');
    fs.mkdirSync(scriptsDir, { recursive: true });
    fs.writeFileSync(
      path.join(scriptsDir, 'broken_extra.gd'),
      ['extends Node', '', 'func _init() -> void:', '\tvar d = {"broken": true', '\tprint("missing close"', ''].join('\n'),
      'utf8',
    );

    const fake = makeFakeExecutor(root);
    const escalations: unknown[] = [];
    const orchestrator = new Orchestrator({ executor: fake.executor, pollIntervalMs: 50 });
    orchestrator.bus.subscribe('escalation_required', (msg) => { escalations.push(msg); });
    try {
      await orchestrator.bootstrapFromPrompt(root, PLATFORMER_PROMPT);
      await waitFor(() => orchestrator.isIdle(), 15000, 'orchestrator never went idle after QA fix loop');

      const snapshot = orchestrator.snapshot();
      const fixNodes = snapshot.tasks.filter((t) => t.task_id.startsWith('FIX_BUG_'));
      expect(fixNodes.length).toBe(1);
      expect(fixNodes[0].status).toBe('COMPLETED');
      expect(fixNodes[0].description).toContain('broken_extra.gd');

      const reverify = snapshot.tasks.filter((t) => t.task_id.startsWith('qa_reverify_'));
      expect(reverify.length).toBe(1);
      expect(reverify[0].status).toBe('COMPLETED');

      const originalQa = snapshot.tasks.find((t) => t.module === 'qa' && !t.task_id.startsWith('qa_reverify_'));
      expect(originalQa?.status).toBe('FAILED');
      expect(snapshot.fix_cycles_used).toBe(1);
      expect(escalations.length).toBe(0);

      const repaired = fs.readFileSync(path.join(root, 'scripts', 'broken_extra.gd'), 'utf8');
      expect(lintGdScript(repaired)).toEqual([]);

      const report = fs.readFileSync(path.join(root, 'reports', 'qa_report.md'), 'utf8');
      expect(report).not.toContain('broken_extra.gd | FAIL');

      const stats = snapshot.stats;
      expect(stats.failed).toBe(1);
      expect(stats.blocked).toBe(0);
      expect(stats.completed).toBe(stats.total - 1);
    } finally {
      await orchestrator.stop();
    }
  }, 25000);

  it('escalates when QA keeps failing past the fix-cycle cap', async () => {
    const scriptsDir = path.join(root, 'scripts');
    fs.mkdirSync(scriptsDir, { recursive: true });
    const badFile = path.join(scriptsDir, 'cursed_extra.gd');
    const writeBad = () =>
      fs.writeFileSync(
        badFile,
        ['extends Node', '', 'func _init() -> void:', '\tvar d = {"still broken": true', ''].join('\n'),
        'utf8',
      );
    writeBad();

    const fake = makeFakeExecutor(root);
    const originalWrite = fake.executor.execute.bind(fake.executor);
    fake.executor.execute = async (toolId, inputs, ctx) => {
      const result = await originalWrite(toolId, inputs, ctx);
      // saboteur: any rewrite of the cursed file stays broken so QA keeps failing
      if (toolId === 'fs_write_file' && typeof (inputs as { path?: string }).path === 'string') {
        const p = (inputs as { path: string }).path.replace(/\\/g, '/');
        if (p.endsWith('cursed_extra.gd')) writeBad();
      }
      return result;
    };

    const escalations: unknown[] = [];
    const orchestrator = new Orchestrator({ executor: fake.executor, pollIntervalMs: 25, maxFixCycles: 2 });
    orchestrator.bus.subscribe('escalation_required', (msg) => { escalations.push(msg); });
    try {
      await orchestrator.bootstrapFromPrompt(root, PLATFORMER_PROMPT);
      await waitFor(() => escalations.length > 0, 15000, 'escalation_required was never emitted');
      expect(orchestrator.snapshot().fix_cycles_used).toBe(2);
      expect(
        orchestrator.snapshot().tasks.filter((t) => t.task_id.startsWith('FIX_BUG_')).length,
      ).toBe(2);
    } finally {
      await orchestrator.stop();
    }
  }, 25000);
});
