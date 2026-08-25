import type { MemoryStore } from './memory_store.js';

export interface LlmClientLike {
  complete(messages: Array<{ role: string; content: string }>): Promise<string>;
}

export interface ConsolidationOutcome {
  facts_stored: number;
  used_fallback: boolean;
}

export const CONSOLIDATION_PROMPT = [
  'You extract durable, reusable facts from an agent conversation transcript.',
  'Output ONLY factual statements, one per line, with no numbering or commentary.',
  'Include user preferences, project constraints, stable decisions, and environment facts.',
  'Omit greetings, small talk, transient state, and questions.',
].join('\n');

const FALLBACK_HINT_RE = /\b(prefer|always|never|must|is a)\b/i;

export class ConsolidationWorker {
  private readonly memoryStore: MemoryStore;
  private readonly llmClient: LlmClientLike;
  private timer: NodeJS.Timeout | null = null;

  constructor(memoryStore: MemoryStore, llmClient: LlmClientLike) {
    this.memoryStore = memoryStore;
    this.llmClient = llmClient;
  }

  async consolidate(conversationId: string): Promise<ConsolidationOutcome> {
    const rows = this.memoryStore.getConversation(conversationId);
    if (rows.length === 0) return { facts_stored: 0, used_fallback: false };
    const transcript = rows
      .map((row) => `${row.role}: ${row.content}`)
      .join('\n');

    let raw: string | null = null;
    try {
      raw = await this.llmClient.complete([
        { role: 'system', content: CONSOLIDATION_PROMPT },
        {
          role: 'user',
          content: `Transcript:\n${transcript}\n\nOutput one fact per line:`,
        },
      ]);
    } catch {
      raw = null;
    }

    const lines =
      raw !== null && raw.trim().length > 0
        ? raw
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter((line) => line.length > 0)
        : naiveFallback(transcript);

    let stored = 0;
    for (const line of lines) {
      if (this.memoryStore.extractAndStoreFact(line)) stored++;
    }
    return { facts_stored: stored, used_fallback: raw === null };
  }

  schedule(intervalMs: number = 60_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.runTick();
    }, intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  isScheduled(): boolean {
    return this.timer !== null;
  }

  private async runTick(): Promise<void> {
    let conversationIds: string[] = [];
    try {
      conversationIds = this.memoryStore.getActiveConversationIds(60);
    } catch {
      return;
    }
    for (const id of conversationIds) {
      try {
        await this.consolidate(id);
      } catch {
        // keep ticking even if one conversation fails
      }
    }
  }
}

function naiveFallback(transcript: string): string[] {
  const sentences = transcript.split(/(?<=[.!?])\s+|\r?\n/);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const sentence of sentences) {
    const trimmed = sentence.trim();
    if (trimmed.length < 8) continue;
    if (!FALLBACK_HINT_RE.test(trimmed)) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}
