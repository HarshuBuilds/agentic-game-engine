import type { DatabaseSync } from 'node:sqlite';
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
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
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
        ts DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_episodic_conversation ON episodic_memory(conversation_id);
      CREATE TABLE IF NOT EXISTS semantic_facts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        fact_text TEXT NOT NULL,
        confidence REAL DEFAULT 1,
        weight INTEGER DEFAULT 1,
        last_updated DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_semantic_facts_text ON semantic_facts(fact_text);
    `);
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
    const rows = this.db
      .prepare(
        "SELECT DISTINCT conversation_id AS cid FROM episodic_memory WHERE conversation_id IS NOT NULL AND ts >= datetime('now', ?)"
      )
      .all(`-${withinMinutes} minutes`) as unknown as Array<{ cid: string }>;
    return rows.map((r) => r.cid);
  }

  extractAndStoreFact(text: string): FactStoreOutcome | null {
    const fact = normalizeFact(text);
    if (fact.length === 0) return null;

    const exact = this.db
      .prepare('SELECT id FROM semantic_facts WHERE fact_text = ?')
      .get(fact) as { id: number } | undefined;
    if (exact) {
      this.db
        .prepare(
          "UPDATE semantic_facts SET weight = weight + 1, confidence = MIN(1, confidence + 0.05), last_updated = CURRENT_TIMESTAMP WHERE id = ?"
        )
        .run(exact.id);
      return { id: exact.id, inserted: false };
    }

    const embedding = embedHashed(fact);
    const rows = this.db
      .prepare('SELECT id, fact_text FROM semantic_facts')
      .all() as unknown as Array<{ id: number; fact_text: string }>;
    for (const row of rows) {
      if (cosineSim(embedding, embedHashed(row.fact_text)) > SIMILARITY_THRESHOLD) {
        this.db
          .prepare(
            "UPDATE semantic_facts SET weight = weight + 1, confidence = MIN(1, confidence + 0.05), last_updated = CURRENT_TIMESTAMP WHERE id = ?"
          )
          .run(row.id);
        return { id: row.id, inserted: false };
      }
    }

    try {
      const result = this.db
        .prepare(
          'INSERT INTO semantic_facts (fact_text, confidence, weight) VALUES (?, 1, 1)'
        )
        .run(fact);
      return { id: Number(result.lastInsertRowid), inserted: true };
    } catch {
      const existing = this.db
        .prepare('SELECT id FROM semantic_facts WHERE fact_text = ?')
        .get(fact) as { id: number } | undefined;
      if (existing) {
        this.db
          .prepare('UPDATE semantic_facts SET weight = weight + 1 WHERE id = ?')
          .run(existing.id);
        return { id: existing.id, inserted: false };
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
