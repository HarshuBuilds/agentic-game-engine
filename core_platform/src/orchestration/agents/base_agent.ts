import type { IMessageBroker } from '../message_bus.js';
import {
  TOPIC_TASK_ASSIGNMENT,
  TOPIC_TASK_STATUS_UPDATE,
  makeEnvelope,
  safeParseEnvelope,
} from '../protocol.js';
import type { TaskAssignmentPayload, TaskStatusUpdatePayload, MessageEnvelope } from '../protocol.js';

export interface LLMChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LLMClient {
  complete(messages: LLMChatMessage[], opts?: { temperature?: number }): Promise<string>;
}

export interface ToolContext {
  agent_id: string;
  session_id: string;
}

export interface ToolResult {
  ok: boolean;
  output?: unknown;
  error?: { message: string };
}

export interface ToolExecutor {
  execute(toolId: string, inputs: unknown, ctx: ToolContext): Promise<ToolResult>;
}

interface QueuedAssignment {
  envelope: MessageEnvelope;
  payload: TaskAssignmentPayload;
}

export class AgentTimeoutError extends Error {
  constructor(label: string, ms: number) {
    super(`${label} timed out after ${ms}ms`);
    this.name = 'AgentTimeoutError';
  }
}

export interface BaseAgentOptions {
  llmClient?: LLMClient;
  taskTimeoutMs?: number;
}

export abstract class BaseAgent {
  readonly agentId: string;
  abstract readonly role: string;

  protected bus: IMessageBroker | undefined;
  protected executor: ToolExecutor | undefined;
  protected llmClient: LLMClient | undefined;
  protected taskTimeoutMs: number;
  protected sessionId = '';

  readonly inbox: QueuedAssignment[] = [];

  private processing = false;
  private suspendedFlag = false;
  private started = false;
  private unsubscribe: (() => void) | undefined;

  constructor(agentId: string, options: BaseAgentOptions = {}) {
    this.agentId = agentId;
    this.llmClient = options.llmClient;
    this.taskTimeoutMs = options.taskTimeoutMs ?? 30_000;
  }

  registerTools(executor: ToolExecutor): void {
    this.executor = executor;
  }

  async start(bus: IMessageBroker): Promise<void> {
    this.bus = bus;
    if (this.started) return;
    this.started = true;
    this.unsubscribe = bus.subscribe(TOPIC_TASK_ASSIGNMENT, (msg) => this.acceptIncoming(msg));
  }

  async stop(): Promise<void> {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.started = false;
  }

  suspend(): void {
    this.suspendedFlag = true;
  }

  resume(): void {
    this.suspendedFlag = false;
    void this.drain();
  }

  get suspended(): boolean {
    return this.suspendedFlag;
  }

  get busy(): boolean {
    return this.processing;
  }

  get pendingCount(): number {
    return this.inbox.length + (this.processing ? 1 : 0);
  }

  private acceptIncoming(raw: unknown): void {
    const envelope = safeParseEnvelope(raw);
    if (!envelope || envelope.message_type !== 'TASK_ASSIGNMENT') return;
    if (envelope.recipient_id !== this.agentId) return;
    this.inbox.push({ envelope, payload: envelope.payload });
    void this.drain();
  }

  private async drain(): Promise<void> {
    if (this.processing || this.suspendedFlag) return;
    this.processing = true;
    try {
      while (this.inbox.length > 0 && !this.suspendedFlag) {
        const item = this.inbox.shift()!;
        await this.processAssignment(item.payload, item.envelope.message_id);
      }
    } finally {
      this.processing = false;
    }
  }

  protected async processAssignment(payload: TaskAssignmentPayload, messageId: string): Promise<void> {
    this.sessionId = messageId;
    await this.publishStatus(payload.task_id, 'IN_PROGRESS');
    let artifacts: string[];
    try {
      artifacts = await this.withTimeout(
        this.performTask(payload),
        this.taskTimeoutMs,
        `task ${payload.task_id}`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await this.publishStatus(payload.task_id, 'FAILED', { error_log: message });
      return;
    }
    await this.publishStatus(payload.task_id, 'COMPLETED', { artifacts });
  }

  protected abstract performTask(payload: TaskAssignmentPayload): Promise<string[]>;

  protected async runTool(toolId: string, inputs: unknown): Promise<ToolResult> {
    if (!this.executor) {
      return { ok: false, error: { message: `agent ${this.agentId} has no tool executor registered` } };
    }
    return this.executor.execute(toolId, inputs, {
      agent_id: this.agentId,
      session_id: this.sessionId || 'adhoc',
    });
  }

  protected async runToolOk(toolId: string, inputs: unknown): Promise<ToolResult> {
    const result = await this.runTool(toolId, inputs);
    if (!result.ok) {
      throw new Error(`tool ${toolId} failed: ${result.error?.message ?? 'unknown error'}`);
    }
    return result;
  }

  protected async publishStatus(
    taskId: string,
    status: TaskStatusUpdatePayload['status'],
    extra: { error_log?: string; artifacts?: string[]; progress_pct?: number } = {},
  ): Promise<void> {
    if (!this.bus) return;
    const payload: TaskStatusUpdatePayload = {
      task_id: taskId,
      status,
      progress_pct: extra.progress_pct,
      error_log: extra.error_log,
      artifacts: extra.artifacts,
    };
    const envelope = makeEnvelope('TASK_STATUS_UPDATE', this.agentId, 'orchestrator', payload);
    await this.bus.publish(TOPIC_TASK_STATUS_UPDATE, envelope);
  }

  protected withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new AgentTimeoutError(label, ms)), ms);
      promise.then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        (err) => {
          clearTimeout(timer);
          reject(err);
        },
      );
    });
  }
}
