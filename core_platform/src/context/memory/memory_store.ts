import type { DbHandle } from '../../db/database.js';
import { embedHashed, cosineSim, tokenize } from '../indexer/vector_store.js';

export interface EpisodicRecord {
  agent_id?: string;
  conversation_id?: string;
  task_id?: string;
  role: string;
  content: string;
}

export interface EpisodicRow {
  id: number;
  agent_id: string | null;
  conversation_id: string | null;
  task_id: string | null;
  role: string;
  content: string;
  ts: string;
}

export interface FactRow {
  id: number;
  fact_text: string;
  confidence: number;
  weight: number;
  last_updated: string;
}

export interface FactStoreOutcome {
  id: number;
  inserted: boolean;
}

const SIMILARITY_THRESHOLD = 0.95;

function normalizeFact(text: string): string {
  return text.trim().replace(/\s+/g, ' ');
}

export class MemoryStore {
  private readonly db: DbHandle;

  constructor(db: DbHandle) {
    this.db = db;
    this.ensureTables();
  }

  ensureTables(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS episodic_memory (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        agent_id TEXT,
        conversation_id TEXT,
        task_id TEXT,
        role TEXT,
        content TEXT,
        ts TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS semantic_facts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        fact_text TEXT NOT NULL,
        confidence REAL DEFAULT 1,
        weight INTEGER DEFAULT 1,
        last_updated TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    // Secondary indexes are SQLite-only: the alasql fallback rejects
    // `CREATE [UNIQUE] INDEX Ã¢â‚¬Â¦` and the throw used to abort the rest of the
    // batch (so semantic_facts was silently missing). They are optional.
    if (this.db.supportsSqliteFeatures) {
      this.db.exec(`
        CREATE INDEX IF NOT EXISTS idx_episodic_conversation ON episodic_memory(conversation_id);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_semantic_facts_text ON semantic_facts(fact_text);
      `);
    }
  }

  appendEpisodic(record: EpisodicRecord): number {
    const result = this.db
      .prepare(
        'INSERT INTO episodic_memory (agent_id, conversation_id, task_id, role, content) VALUES (?, ?, ?, ?, ?)'
      )
      .run(
        record.agent_id ?? null,
        record.conversation_id ?? null,
        record.task_id ?? null,
        record.role,
        record.content
      );
    return Number(result.lastInsertRowid);
  }

  getConversation(conversationId: string): EpisodicRow[] {
    return this.db
      .prepare('SELECT * FROM episodic_memory WHERE conversation_id = ? ORDER BY id')
      .all(conversationId) as unknown as EpisodicRow[];
  }

  getActiveConversationIds(withinMinutes: number): string[] {
    // Portable on purpose: `TIMESTAMP('now', ?)` with a modifier string is
    // SQLite-only (the alasql fallback ignores or errors on modifiers), so the
    // cut-off is computed in JS and bound as a plain comparison.
    const cutoff = new Date(Date.now() - Math.max(0, withinMinutes) * 60_000)
      .toISOString()
      .slice(0, 19)
      .replace('T', ' ');
    const rows = this.db
      .prepare(
        'SELECT DISTINCT conversation_id AS cid FROM episodic_memory WHERE conversation_id IS NOT NULL AND ts >= ?',
      )
      .all(cutoff) as unknown as Array<{ cid: string | null }>;
    return rows.map((r) => r.cid).filter((c): c is string => typeof c === 'string' && c.length > 0);
  }

  /**
   * Reinforcement is computed in JS rather than expressed as `MIN(1, â€¦)` /
   * `CASE WHEN confidence + 0.05 > 1 â€¦` in SQL: the alasql fallback compiles
   * repeated expressions into a closure that redeclares `r` and throws
   * `SyntaxError: Identifier 'r' has already been declared`.
   */
  private reinforceFact(id: number): void {
    const current = this.db
      .prepare('SELECT confidence FROM semantic_facts WHERE id = ?')
      .get(id) as { confidence?: unknown } | undefined;
    const confidence = Math.min(1, Number(current?.confidence ?? 1) + 0.05);
    this.db
      .prepare('UPDATE semantic_facts SET weight = weight + 1, confidence = ?, last_updated = CURRENT_TIMESTAMP WHERE id = ?')
      .run(confidence, id);
  }

  extractAndStoreFact(text: string): FactStoreOutcome | null {
    const fact = normalizeFact(text);
    if (fact.length === 0) return null;

    const exact = this.db
      .prepare('SELECT id FROM semantic_facts WHERE fact_text = ?')
      .get(fact) as { id: number } | undefined;
    if (exact) {
      this.reinforceFact(Number(exact.id));
      return { id: Number(exact.id), inserted: false };
    }

    const embedding = embedHashed(fact);
    const rows = this.db
      .prepare('SELECT id, fact_text FROM semantic_facts')
      .all() as unknown as Array<{ id: number; fact_text: string }>;
    for (const row of rows) {
      if (cosineSim(embedding, embedHashed(row.fact_text)) > SIMILARITY_THRESHOLD) {
        this.reinforceFact(Number(row.id));
        return { id: Number(row.id), inserted: false };
      }
    }

    try {
      const result = this.db
        .prepare('INSERT INTO semantic_facts (fact_text, confidence, weight) VALUES (?, 1, 1)')
        .run(fact);
      return { id: Number(result.lastInsertRowid), inserted: true };
    } catch {
      const existing = this.db
        .prepare('SELECT id FROM semantic_facts WHERE fact_text = ?')
        .get(fact) as { id: number } | undefined;
      if (existing) {
        this.reinforceFact(Number(existing.id));
        return { id: Number(existing.id), inserted: false };
      }
      throw new Error(`failed to store fact: ${fact}`);
    }
  }

  retrieveFacts(query: string, k: number = 5): Array<FactRow & { score: number }> {
    const queryTokens = [...new Set(tokenize(query))];
    if (queryTokens.length === 0) return [];
    const rows = this.db
      .prepare('SELECT id, fact_text, confidence, weight, last_updated FROM semantic_facts')
      .all() as unknown as Array<{
      id: number;
      fact_text: string;
      confidence: number;
      weight: number;
      last_updated: string;
    }>;
    const scored = rows
      .map((row) => {
        const factTokens = new Set(tokenize(row.fact_text));
        let matched = 0;
        for (const t of queryTokens) {
          if (factTokens.has(t)) matched++;
        }
        return { ...row, score: matched > 0 ? matched * row.weight : 0 };
      })
      .filter((row) => row.score > 0);
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, k);
  }
}
