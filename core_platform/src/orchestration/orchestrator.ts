import fs from 'node:fs';
import path from 'node:path';
import { InMemoryEventBus } from './message_bus.js';
import type { IMessageBroker } from './message_bus.js';
import {
  TOPIC_CLARIFICATION_REQUEST,
  TOPIC_ESCALATION_REQUIRED,
  TOPIC_TASK_ASSIGNMENT,
  TOPIC_TASK_STATUS_UPDATE,
  makeEnvelope,
  safeParseEnvelope,
} from './protocol.js';
import type { MessageEnvelope } from './protocol.js';
import type { TaskGraph, TaskNode } from './dag.js';
import { TaskGraph as TaskGraphClass } from './dag.js';
import { Planner } from './planner.js';
import { AgentRegistry } from './agent_registry.js';
import type { AgentListing } from './agent_registry.js';
import type { LLMClient, ToolExecutor, ToolResult, ToolContext } from './agents/base_agent.js';
import { BaseAgent } from './agents/base_agent.js';
import { DirectorAgent } from './agents/director_agent.js';
import { WorldBuilderAgent } from './agents/world_builder_agent.js';
import { CoderAgent } from './agents/coder_agent.js';
import { AssetGeneratorAgent } from './agents/asset_agent.js';
import { QAAgent } from './agents/qa_agent.js';

export class LocalFsToolExecutor implements ToolExecutor {
  constructor(private readonly projectRoot: string) {}

  async execute(toolId: string, inputs: unknown, _ctx: ToolContext): Promise<ToolResult> {
    try {
      switch (toolId) {
        case 'fs_write_file':
          return this.writeFile(inputs);
        case 'fs_read_file':
          return this.readFile(inputs);
        case 'fs_list':
          return this.listDir(inputs);
        default:
          return { ok: false, error: { message: `unknown tool: ${toolId}` } };
      }
    } catch (err) {
      return { ok: false, error: { message: err instanceof Error ? err.message : String(err) } };
    }
  }

  private resolve(relPath: string): string {
    return path.isAbsolute(relPath) ? relPath : path.join(this.projectRoot, relPath);
  }

  private writeFile(inputs: unknown): ToolResult {
    const { path: relPath, content } = inputs as { path?: string; content?: string };
    if (typeof relPath !== 'string' || typeof content !== 'string') {
      return { ok: false, error: { message: 'fs_write_file requires {path, content}' } };
    }
    const abs = this.resolve(relPath);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
    return { ok: true, output: { path: relPath, bytes: Buffer.byteLength(content, 'utf8') } };
  }

  private readFile(inputs: unknown): ToolResult {
    const { path: relPath } = inputs as { path?: string };
    if (typeof relPath !== 'string') {
      return { ok: false, error: { message: 'fs_read_file requires {path}' } };
    }
    try {
      const content = fs.readFileSync(this.resolve(relPath), 'utf8');
      return { ok: true, output: { path: relPath, content } };
    } catch {
      return { ok: false, error: { message: `cannot read file: ${relPath}` } };
    }
  }

  private listDir(inputs: unknown): ToolResult {
    const { dir, ext } = inputs as { dir?: string; ext?: string };
    if (typeof dir !== 'string') {
      return { ok: false, error: { message: 'fs_list requires {dir}' } };
    }
    const abs = this.resolve(dir);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) {
      return { ok: false, error: { message: `directory not found: ${dir}` } };
    }
    let files = fs.readdirSync(abs).map((f) => `${dir.replace(/\\/g, '/')}/${f}`);
    if (ext) files = files.filter((f) => f.endsWith(ext));
    return { ok: true, output: { files } };
  }
}

export interface OrchestratorOptions {
  llmClient?: LLMClient;
  executor?: ToolExecutor;
  pollIntervalMs?: number;
  taskTimeoutMs?: number;
  maxFixCycles?: number;
}

export interface EscalationRecord {
  task_id: string;
  error_log: string;
  fix_cycles_used: number;
  at: string;
}

export interface OrchestratorSnapshot {
  stats: ReturnType<TaskGraph['stats']>;
  tasks: TaskNode[];
  agents: AgentListing[];
  fix_cycles_used: number;
  escalations: EscalationRecord[];
  artifacts_by_task: Record<string, string[]>;
}

const DEFAULT_PRIORITY = 100;

export class Orchestrator {
  readonly bus: IMessageBroker;
  readonly graph: TaskGraph;
  readonly registry: AgentRegistry;
  private readonly agents: BaseAgent[];
  private readonly director: DirectorAgent;
  private readonly llmClient: LLMClient | undefined;
  private readonly executor: ToolExecutor | undefined;
  private readonly pollIntervalMs: number;
  private readonly maxFixCycles: number;

  private running = false;
  private pollTimer: ReturnType<typeof setInterval> | undefined;
  private inflight = 0;
  private dispatched = new Set<string>();
  private artifactsByTask = new Map<string, string[]>();
  private fixCyclesUsed = 0;
  private escalated = false;
  private readonly escalations: EscalationRecord[] = [];
  private reverifyCount = 0;

  constructor(options: OrchestratorOptions = {}) {
    this.llmClient = options.llmClient;
    this.executor = options.executor;
    this.pollIntervalMs = options.pollIntervalMs ?? 100;
    this.maxFixCycles = options.maxFixCycles ?? 3;

    this.bus = new InMemoryEventBus();
    this.graph = new TaskGraphClass();
    this.registry = new AgentRegistry();

    this.director = new DirectorAgent('director_1', { llmClient: this.llmClient });
    const worldBuilder = new WorldBuilderAgent('world_builder_1', { llmClient: this.llmClient });
    const coder = new CoderAgent('coder_1', { llmClient: this.llmClient });
    const assetGen = new AssetGeneratorAgent('asset_generator_1', { llmClient: this.llmClient });
    const qa = new QAAgent('qa_agent_1', { taskTimeoutMs: options.taskTimeoutMs });

    this.agents = [this.director, worldBuilder, coder, assetGen, qa];
    this.registry.register('director', this.director);
    this.registry.register('world_builder', worldBuilder);
    this.registry.register('coder', coder);
    this.registry.register('asset_generator', assetGen);
    this.registry.register('qa_agent', qa);

    this.bus.subscribe(TOPIC_TASK_STATUS_UPDATE, (msg) => this.handleStatusUpdate(msg));
    this.bus.subscribe(TOPIC_CLARIFICATION_REQUEST, (msg) => this.routeClarification(msg));
  }

  async bootstrapFromPrompt(projectRoot: string, prompt: string): Promise<TaskGraph> {
    const planner = new Planner(this.llmClient);
    const plannedGraph = await planner.decompose(prompt, { project_root: projectRoot });

    this.graph.reset();
    for (const node of plannedGraph.allTasks()) {
      this.graph.addTask({
        task_id: node.task_id,
        module: node.module,
        description: node.description,
        dependencies: [...node.dependencies],
        deliverables: [...node.deliverables],
      });
    }

    this.dispatched.clear();
    this.artifactsByTask.clear();
    this.inflight = 0;
    this.fixCyclesUsed = 0;
    this.escalated = false;
    this.reverifyCount = 0;

    this.persistGraph(projectRoot);

    const executor = this.executor ?? new LocalFsToolExecutor(projectRoot);
    for (const agent of this.agents) agent.registerTools(executor);

    await this.start();
    return this.graph;
  }

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;
    for (const agent of this.agents) await agent.start(this.bus);
    this.tick();
    this.pollTimer = setInterval(() => this.tick(), this.pollIntervalMs);
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.pollTimer !== undefined) {
      clearInterval(this.pollTimer);
      this.pollTimer = undefined;
    }
    const deadline = Date.now() + 3000;
    while (this.inflight > 0 && Date.now() < deadline) {
      await sleep(25);
    }
    for (const agent of this.agents) await agent.stop();
  }

  get isRunning(): boolean {
    return this.running;
  }

  private tick(): void {
    if (!this.running) return;
    for (const task of this.graph.readyTasks()) {
      if (this.dispatched.has(task.task_id)) continue;
      const role = this.registry.resolveForModule(task.module);
      const agent = this.registry.get(role);
      if (!agent) continue;
      this.dispatched.add(task.task_id);
      this.graph.markInProgress(task.task_id, agent.agentId);
      const envelope = makeEnvelope('TASK_ASSIGNMENT', 'orchestrator', agent.agentId, {
        task_id: task.task_id,
        module: task.module,
        description: task.description,
        dependencies_outputs: this.buildDependenciesOutputs(task),
        expected_deliverables: [...task.deliverables],
        ...(this.allArtifacts().length > 0 ? { context_paths: this.allArtifacts() } : {}),
      });
      this.inflight++;
      void this.bus.publish(TOPIC_TASK_ASSIGNMENT, envelope);
    }
  }

  private buildDependenciesOutputs(task: TaskNode): Record<string, string> {
    const outputs: Record<string, string> = {};
    for (const dep of task.dependencies) {
      const artifacts = this.artifactsByTask.get(dep);
      const depNode = this.graph.get(dep);
      outputs[dep] =
        artifacts && artifacts.length > 0 ? artifacts.join(', ') : depNode?.deliverables.join(', ') ?? '';
    }
    return outputs;
  }

  private allArtifacts(): string[] {
    return [...new Set([...this.artifactsByTask.values()].flat())];
  }

  private handleStatusUpdate(raw: unknown): void {
    const envelope: MessageEnvelope | null = safeParseEnvelope(raw);
    if (!envelope || envelope.message_type !== 'TASK_STATUS_UPDATE') return;
    const payload = envelope.payload;

    switch (payload.status) {
      case 'IN_PROGRESS':
        return;
      case 'COMPLETED': {
        this.artifactsByTask.set(payload.task_id, payload.artifacts ?? []);
        this.graph.markCompleted(payload.task_id);
        this.inflight--;
        this.afterCompletion(payload.task_id);
        return;
      }
      case 'FAILED': {
        this.graph.markFailed(payload.task_id);
        this.inflight--;
        this.afterQaFailureIfNeeded(envelope.sender_id, payload.task_id, payload.error_log ?? 'unknown failure');
        return;
      }
    }
  }

  private afterCompletion(taskId: string): void {
    if (!taskId.startsWith('FIX_BUG_')) return;
    if (this.escalated) return;
    this.reverifyCount++;
    const verifyId = `qa_reverify_${this.reverifyCount}`;
    if (this.graph.has(verifyId)) return;
    this.graph.addTask({
      task_id: verifyId,
      module: 'qa',
      description: `Re-run QA verification after ${taskId}; write reports/qa_report.md`,
      dependencies: [taskId],
      deliverables: ['reports/qa_report.md'],
      priority: 5,
    });
  }

  private afterQaFailureIfNeeded(senderId: string, taskId: string, errorLog: string): void {
    const senderRole = this.registry.listAgents().find((a) => a.agent_id === senderId)?.role;
    const node = this.graph.get(taskId);
    const isQaFailure = senderRole === 'qa_agent' || node?.module === 'qa';
    if (!isQaFailure) return;

    if (this.fixCyclesUsed >= this.maxFixCycles) {
      if (!this.escalated) {
        this.escalated = true;
        const record: EscalationRecord = {
          task_id: taskId,
          error_log: errorLog,
          fix_cycles_used: this.fixCyclesUsed,
          at: new Date().toISOString(),
        };
        this.escalations.push(record);
        void this.bus.publish(TOPIC_ESCALATION_REQUIRED, record);
      }
      return;
    }

    this.fixCyclesUsed++;
    const bugFiles = extractBugFiles(errorLog);
    const owners = this.resolveFixOwners(bugFiles, taskId);
    const fixId = `FIX_BUG_${taskId}_c${this.fixCyclesUsed}`;
    this.graph.addTask({
      task_id: fixId,
      module: 'mechanics',
      description: [
        `AUTO-FIX cycle ${this.fixCyclesUsed}: repair defects reported by QA for ${taskId}.`,
        bugFiles.length > 0 ? `Files to repair: ${bugFiles.join(', ')}` : 'Files to repair: see QA report.',
        'Bug report:',
        errorLog,
      ].join('\n'),
      dependencies: owners,
      deliverables: bugFiles.length > 0 ? bugFiles : ['reports/qa_report.md'],
      priority: 1,
    });
  }

  private resolveFixOwners(bugFiles: string[], qaTaskId: string): string[] {
    const owners = new Set<string>();
    for (const file of bugFiles) {
      for (const [tid, artifacts] of this.artifactsByTask) {
        if (!artifacts.includes(file)) continue;
        const node = this.graph.get(tid);
        if (node?.status === 'COMPLETED') owners.add(tid);
      }
    }
    if (owners.size === 0) {
      const completedNonQa = this.graph
        .allTasks()
        .filter((n) => n.status === 'COMPLETED' && n.module !== 'qa');
      const latest = completedNonQa[completedNonQa.length - 1];
      if (latest) owners.add(latest.task_id);
    }
    owners.delete(qaTaskId);
    return [...owners];
  }

  private routeClarification(raw: unknown): void {
    const envelope: MessageEnvelope | null = safeParseEnvelope(raw);
    if (!envelope || envelope.message_type !== 'CLARIFICATION_REQUEST') return;
    this.director.receiveClarification(envelope.payload);
  }

  private persistGraph(projectRoot: string): void {
    try {
      const dir = path.join(projectRoot, '.agentic');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'graph.json'), JSON.stringify(this.graph.toJSON(), null, 2), 'utf8');
    } catch {
      // persistence is best-effort
    }
  }

  isIdle(): boolean {
    if (this.inflight > 0) return false;
    for (const node of this.graph.allTasks()) {
      if (node.status === 'READY' || node.status === 'IN_PROGRESS') return false;
    }
    return true;
  }

  async waitForIdle(timeoutMs = 10_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (this.isIdle()) return;
      await sleep(50);
    }
    throw new Error(`orchestrator did not become idle within ${timeoutMs}ms`);
  }

  snapshot(): OrchestratorSnapshot {
    const artifacts: Record<string, string[]> = {};
    for (const [k, v] of this.artifactsByTask) artifacts[k] = v;
    return {
      stats: this.graph.stats(),
      tasks: this.graph.toJSON().nodes,
      agents: this.registry.listAgents(),
      fix_cycles_used: this.fixCyclesUsed,
      escalations: [...this.escalations],
      artifacts_by_task: artifacts,
    };
  }
}

function extractBugFiles(errorLog: string): string[] {
  const matches = errorLog.match(/[\w.\-/\\]+\.(?:gd|json|tscn)/g) ?? [];
  return [...new Set(matches.map((m) => m.replace(/\\/g, '/')))].filter((f) => !f.endsWith('qa_report.md'));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
