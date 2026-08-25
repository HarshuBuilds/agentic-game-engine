import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { TemplateManager } from '../src/templates/template_manager.js';
import { IntentParser } from '../src/loop/intent_parser.js';
import { Planner } from '../src/loop/planner.js';
import { CodeGenAgent } from '../src/loop/codegen.js';
import { SimulatedBuildRunner, HeadlessSimGameRunner } from '../src/loop/runners.js';
import { TelemetryAggregator } from '../src/loop/observer.js';
import { DebuggerAgent } from '../src/loop/debugger.js';
import { QualityGateValidator } from '../src/loop/quality_gate.js';
import { AutonomousLoop } from '../src/loop/autonomous_loop.js';

let tmp: string;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'age-loop-'));
  TemplateManager.scaffoldTemplate('platformer_2d', tmp, 'LoopTest');
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

function makeLoop(cfg = {}) {
  return new AutonomousLoop(
    {
      intentParser: new IntentParser(),
      planner: new Planner(),
      codegen: new CodeGenAgent(),
      buildRunner: new SimulatedBuildRunner(),
      gameRunner: new HeadlessSimGameRunner(),
      debuggerAgent: new DebuggerAgent(),
      qualityGate: new QualityGateValidator(),
    },
    cfg
  );
}

class SkipPlayerCodeGen extends CodeGenAgent {
  async implementTask(task: Parameters<CodeGenAgent['implementTask']>[0], intent: Parameters<CodeGenAgent['implementTask']>[1], root: string) {
    if (task.target_file.replace(/\\/g, '/') === 'scripts/player.gd') {
      return { file: task.target_file, bytes: 0 };
    }
    return super.implementTask(task, intent, root);
  }
}

function makeLoopSkipPlayer(cfg = {}) {
  const loop = makeLoop(cfg);
  (loop as unknown as { deps: { codegen: CodeGenAgent } }).deps.codegen = new SkipPlayerCodeGen();
  return loop;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('Autonomous Development Loop (offline)', () => {
  it('parses intent with type + numeric constraints and never throws on gibberish', async () => {
    const p = new IntentParser();
    const intent = await p.parse('make a platformer with speed 420 and jump height 2.5');
    expect(intent.game_type).toBe('platformer');
    expect(intent.constraints.some((c) => c.startsWith('speed='))).toBe(true);
    const junk = await p.parse('xkcd flibber blorp');
    expect(junk.objectives.length).toBeGreaterThan(0);
  });

  it('completes happy path end-to-end', async () => {
    const res = await makeLoop({ phaseTimeoutMs: 30000 }).run(
      'create a platformer with speed 380',
      tmp
    );
    expect(res.status).toBe('completed');
    const playerPath = path.join(tmp, 'scripts', 'player.gd');
    expect(fs.existsSync(playerPath)).toBe(true);
    expect(fs.readFileSync(playerPath, 'utf8')).toContain('extends CharacterBody2D');
    expect(res.qualityGate?.passed).toBe(true);
    const phases = res.timeline.map((t) => t.phase);
    expect(phases[0]).toBe('PROMPT');
    expect(phases).toContain('QUALITY_GATE');
    expect(res.stats.tasks_done).toBeGreaterThan(3);
  }, 60000);

  it('self-heals a broken script within fix iterations', async () => {
    const playerPath = path.join(tmp, 'scripts', 'player.gd');
    fs.writeFileSync(playerPath, 'extends CharacterBody2D\n\nfunc _ready(\n\tprint("x"\n', 'utf8');
    const res = await makeLoopSkipPlayer({ phaseTimeoutMs: 30000 }).run('platformer', tmp);
    expect(res.status).toBe('completed');
    expect(res.stats.fix_iterations).toBeGreaterThanOrEqual(1);
    const content = fs.readFileSync(playerPath, 'utf8');
    const parens = (content.match(/\(/g) ?? []).length - (content.match(/\)/g) ?? []).length;
    expect(parens).toBe(0);
  }, 60000);

  it('escalates when debugger produces identical patches repeatedly', async () => {
    const playerPath = path.join(tmp, 'scripts', 'player.gd');
    fs.writeFileSync(playerPath, 'func broken(\n\tx(', 'utf8');
    const loop = makeLoopSkipPlayer({ phaseTimeoutMs: 30000, identicalPatchLimit: 2 });
    (loop as unknown as { deps: { debuggerAgent: DebuggerAgent } }).deps.debuggerAgent.remediate =
      async () => ({ file: 'scripts/player.gd', new_content: 'func broken(\n\tx(', hash: 'deadbeef' });
    const res = await loop.run('platformer', tmp);
    expect(res.status).toBe('escalated');
    expect(res.incidentPath).toBeDefined();
    expect(fs.existsSync(res.incidentPath as string)).toBe(true);
  }, 60000);

  it('escalates on BUILD phase timeout', async () => {
    const slowBuild = {
      build: async () => {
        await sleep(200);
        return { success: false, logs: 'slow', warnings: 0, errors: 1, duration_ms: 200 };
      },
    };
    const loop = new AutonomousLoop(
      {
        intentParser: new IntentParser(),
        planner: new Planner(),
        codegen: new CodeGenAgent(),
        buildRunner: slowBuild,
        gameRunner: new HeadlessSimGameRunner(),
        debuggerAgent: new DebuggerAgent(),
        qualityGate: new QualityGateValidator(),
      },
      { phaseTimeoutMs: 50 }
    );
    const res = await loop.run('platformer', tmp);
    expect(res.status).toBe('escalated');
    expect(res.reason).toContain('timeout');
  }, 30000);

  it('observer classifies logs correctly', () => {
    const agg = new TelemetryAggregator();
    const dirty = agg.analyze('SCRIPT ERROR: bad stuff\n at line 42');
    expect(dirty.status).toBe('issues');
    expect(dirty.issues[0].line).toBe(42);
    const clean = agg.analyze('SIMULATED_RUN_OK');
    expect(clean.status).toBe('clean');
  });
});
