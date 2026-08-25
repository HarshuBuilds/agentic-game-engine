import * as fs from 'node:fs';
import * as path from 'node:path';
import type { IntentParser } from './intent_parser.js';
import type { Planner } from './planner.js';
import type { CodeGenAgent } from './codegen.js';
import type { BuildRunner, GameRunner } from './ports.js';
import type { DebuggerAgent, PatchResult, FileWithContent } from './debugger.js';
import type { QualityGateValidator, GateResult } from './quality_gate.js';
import { TelemetryAggregator } from './observer.js';
import { writeIncident } from './incident_report.js';
import type { TimelineEntry } from './incident_report.js';

export interface LoopDeps {
  intentParser: IntentParser;
  planner: Planner;
  codegen: CodeGenAgent;
  buildRunner: BuildRunner;
  gameRunner: GameRunner;
  debuggerAgent: DebuggerAgent;
  qualityGate: QualityGateValidator;
}

export interface LoopConfig {
  maxFixIterations?: number;
  phaseTimeoutMs?: number;
  identicalPatchLimit?: number;
  onPhase?: (phase: string, status: string, detail?: string) => void;
}

export interface LoopStats {
  tasks_done: number;
  files_written: number;
  fix_iterations: number;
}

export interface LoopResult {
  status: 'completed' | 'escalated';
  reason?: string;
  qualityGate?: GateResult;
  incidentPath?: string;
  timeline: TimelineEntry[];
  stats: LoopStats;
}

class PhaseTimeoutError extends Error {
  constructor(phase: string) {
    super(`Phase ${phase} timed out`);
    this.name = 'PhaseTimeoutError';
  }
}

function withTimeout<T>(p: Promise<T>, ms: number, phase: string): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) => setTimeout(() => reject(new PhaseTimeoutError(phase)), ms)),
  ]);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class AutonomousLoop {
  private timeline: TimelineEntry[] = [];
  private t0 = Date.now();
  private patches: Array<{ file: string; hash: string }> = [];
  private logsTail: string[] = [];

  constructor(private deps: LoopDeps, private cfg: LoopConfig = {}) {}

  private mark(phase: string, status: string, detail?: string): void {
    this.timeline.push({ phase, status, at_ms: Date.now() - this.t0 });
    this.cfg.onPhase?.(phase, status, detail);
  }

  private collectLogs(root: string): FileWithContent[] {
    const out: FileWithContent[] = [];
    const stack = [root];
    while (stack.length > 0) {
      const dir = stack.pop() as string;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const e of entries) {
        if (e.isDirectory()) {
          if (['.git', 'node_modules', '.godot', '.agentic_engine_vcs', 'agentic_reports'].includes(e.name)) continue;
          stack.push(path.join(dir, e.name));
        } else if (e.name.endsWith('.gd')) {
          const full = path.join(dir, e.name);
          out.push({ path: path.relative(root, full).replace(/\\/g, '/'), content: fs.readFileSync(full, 'utf8') });
        }
      }
    }
    return out;
  }

  async run(prompt: string, projectRoot: string): Promise<LoopResult> {
    this.t0 = Date.now();
    this.timeline = [];
    this.patches = [];
    const maxFix = this.cfg.maxFixIterations ?? 5;
    const timeoutMs = this.cfg.phaseTimeoutMs ?? 300000;
    const hashRing: string[] = [];
    const identicalLimit = this.cfg.identicalPatchLimit ?? 3;
    const stats: LoopStats = { tasks_done: 0, files_written: 0, fix_iterations: 0 };

    try {
      this.mark('PROMPT', 'start');
      const intent = await withTimeout(this.deps.intentParser.parse(prompt), timeoutMs, 'PROMPT');
      this.mark('PROMPT', 'done', `game_type=${intent.game_type ?? 'generic'}`);

      this.mark('PLAN', 'start');
      const tdd = await withTimeout(Promise.resolve(this.deps.planner.design(intent)), timeoutMs, 'PLAN');
      const tasks = this.deps.planner.generateTasks(tdd);
      this.mark('PLAN', 'done', `${tasks.length} tasks`);

      this.mark('IMPLEMENT', 'start');
      for (const task of tasks) {
        await withTimeout(this.deps.codegen.implementTask(task, intent, projectRoot), timeoutMs, 'IMPLEMENT');
        stats.tasks_done++;
        stats.files_written++;
      }
      this.mark('IMPLEMENT', 'done');

      let gate: GateResult | undefined;
      let fixPhase = false;

      while (true) {
        this.mark('BUILD', fixPhase ? 'retry' : 'start', `iteration=${stats.fix_iterations}`);
        let build;
        try {
          build = await withTimeout(this.deps.buildRunner.build(projectRoot), timeoutMs, 'BUILD');
        } catch (err) {
          if ((err as Error).name === 'PhaseTimeoutError') {
            this.mark('BUILD', 'timeout');
            return this.escalate(prompt, projectRoot, 'BUILD phase timeout', stats);
          }
          throw err;
        }
        this.logsTail.push(build.logs);

        if (build.success) {
          this.mark('BUILD', 'ok');
        } else {
          this.mark('BUILD', 'failed', `${build.errors} errors`);
          if (stats.fix_iterations >= maxFix) {
            return this.escalate(prompt, projectRoot, 'max fix iterations reached at BUILD', stats);
          }
          const patched = await this.runFixCycle(build.logs, projectRoot, hashRing, identicalLimit, stats);
          if (!patched) return this.escalate(prompt, projectRoot, 'identical patches halted loop', stats);
          fixPhase = true;
          continue;
        }

        this.mark('RUN', 'start');
        let runRes;
        try {
          runRes = await withTimeout(this.deps.gameRunner.run(projectRoot), timeoutMs, 'RUN');
        } catch (err) {
          if ((err as Error).name === 'PhaseTimeoutError') {
            this.mark('RUN', 'timeout');
            return this.escalate(prompt, projectRoot, 'RUN phase timeout', stats);
          }
          throw err;
        }
        this.logsTail.push(runRes.logs);

        this.mark('OBSERVE', 'start');
        const observation = this.observe(runRes.logs);
        this.mark('OBSERVE', 'done', observation.status);

        if (observation.status === 'issues') {
          if (stats.fix_iterations >= maxFix) {
            return this.escalate(prompt, projectRoot, 'max fix iterations reached at OBSERVE', stats);
          }
          const patched = await this.runFixCycle(
            runRes.logs + '\n' + observation.issues.map((i) => i.message).join('\n'),
            projectRoot,
            hashRing,
            identicalLimit,
            stats
          );
          if (!patched) return this.escalate(prompt, projectRoot, 'identical patches halted loop', stats);
          fixPhase = true;
          continue;
        }

        this.mark('QUALITY_GATE', 'start');
        gate = this.deps.qualityGate.evaluate({ build, observation });
        this.mark('QUALITY_GATE', gate.passed ? 'passed' : 'failed');

        if (!gate.passed) {
          if (stats.fix_iterations >= maxFix) {
            return this.escalate(prompt, projectRoot, 'quality gate failed and max iterations reached', stats, gate);
          }
          const patched = await this.runFixCycle(build.logs, projectRoot, hashRing, identicalLimit, stats);
          if (!patched) return this.escalate(prompt, projectRoot, 'identical patches halted loop', stats, gate);
          fixPhase = true;
          continue;
        }

        return {
          status: 'completed',
          qualityGate: gate,
          timeline: [...this.timeline],
          stats,
        };
      }
    } catch (err) {
      return this.escalate(prompt, projectRoot, `unexpected error: ${(err as Error).message}`, stats);
    }
  }

  private observe(logs: string) {
    return new TelemetryAggregator().analyze(logs);
  }

  private async runFixCycle(
    logs: string,
    root: string,
    hashRing: string[],
    identicalLimit: number,
    stats: LoopStats
  ): Promise<boolean> {
    stats.fix_iterations++;
    const files = this.collectLogs(root);
    const reportLike = {
      status: 'issues' as const,
      issues: logs
        .split(/\r?\n/)
        .filter((l) => /ERROR/i.test(l))
        .map((m) => {
          const fm = m.match(/([\w\-./\\]+\.(?:gd|tscn|godot)):\s*(.*)/);
          return {
            kind: 'exception' as const,
            severity: 'high' as const,
            message: m,
            file: fm ? fm[1] : undefined,
          };
        }),
      metrics: {},
    };
    const patch = await this.deps.debuggerAgent.remediate(reportLike, files);
    if (!patch) return false;
    if (hashRing.includes(patch.hash)) {
      const count = hashRing.filter((h) => h === patch.hash).length;
      if (count + 1 >= identicalLimit) return false;
    }
    hashRing.push(patch.hash);
    this.patches.push({ file: patch.file, hash: patch.hash });
    fs.writeFileSync(path.join(root, patch.file), patch.new_content, 'utf8');
    this.mark('FIX', 'applied', `${patch.file} iteration=${stats.fix_iterations}`);
    return true;
  }

  private escalate(prompt: string, root: string, reason: string, stats: LoopStats, gate?: GateResult): LoopResult {
    this.mark('ESCALATE', 'triggered', reason);
    const incidentPath = writeIncident(root, {
      prompt,
      timeline: this.timeline,
      logs: this.logsTail,
      patches: this.patches.map((p) => ({ file: p.file, hash: p.hash })),
    });
    return { status: 'escalated', reason, qualityGate: gate, incidentPath, timeline: [...this.timeline], stats };
  }
}
