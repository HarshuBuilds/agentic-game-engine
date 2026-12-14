import type { DbHandle } from '../../db/database.js';

export interface Bm25Hit {
  path: string;
  chunk_idx: number;
  content: string;
  score: number;
}

export interface Bm25Document {
  path: string;
  chunk_idx: number;
  content: string;
}

export interface Bm25IndexOptions {
  /** Result cap used when a caller omits `limit`. */
  defaultLimit?: number;
}

/**
 * Chunk index for hybrid retrieval.
 *
 * A real SQLite (`node:sqlite`) with FTS5 gets the native BM25 ranking. Every
 * other runtime (alasql fallback) uses the same deterministic scoring done in
 * JS: BM25 over the chunks loaded for the search. Both paths return the same
 * shape and use "higher score is better" so callers (RRF fusion) do not care
 * which backend is active.
 */
export class BM25Index {
  private readonly db: DbHandle;
  private readonly defaultLimit: number;

  constructor(db: DbHandle, options: Bm25IndexOptions = {}) {
    this.db = db;
    this.defaultLimit = options.defaultLimit ?? 10;
    this.ensureSchema();
  }

  get usesFts5(): boolean {
    return this.db.supportsSqliteFeatures;
  }

  ensureSchema(): void {
    if (this.usesFts5) {
      this.db.exec(
        'CREATE VIRTUAL TABLE IF NOT EXISTS file_chunks_fts USING fts5(path UNINDEXED, chunk_idx UNINDEXED, content)',
      );
      return;
    }
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS file_chunks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        path TEXT NOT NULL,
        chunk_idx INTEGER NOT NULL,
        content TEXT NOT NULL
      );
    `);
  }

  upsertDocument(path: string, chunks: string[]): void {
    this.db.exec('BEGIN');
    try {
      this.removeDocument(path);
      const table = this.usesFts5 ? 'file_chunks_fts' : 'file_chunks';
      const ins = this.db.prepare(
        `INSERT INTO ${table} (path, chunk_idx, content) VALUES (?, ?, ?)`,
      );
      for (let i = 0; i < chunks.length; i++) {
        ins.run(path, i, chunks[i]);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // no transaction open
      }
      throw err;
    }
  }

  removeDocument(path: string): void {
    const table = this.usesFts5 ? 'file_chunks_fts' : 'file_chunks';
    this.db.prepare(`DELETE FROM ${table} WHERE path = ?`).run(path);
  }

  /** All indexed chunks (used by the portable scorer and for diagnostics). */
  documents(): Bm25Document[] {
    const table = this.usesFts5 ? 'file_chunks_fts' : 'file_chunks';
    const rows = this.db
      .prepare(`SELECT path, chunk_idx, content FROM ${table}`)
      .all() as unknown as Array<{ path: unknown; chunk_idx: unknown; content: unknown }>;
    return rows.map((row) => ({
      path: String(row.path),
      chunk_idx: Number(row.chunk_idx),
      content: String(row.content ?? ''),
    }));
  }

  search(query: string, limit: number = this.defaultLimit): Bm25Hit[] {
    if (query.trim().length === 0) return [];
    const cap = limit > 0 ? limit : this.defaultLimit;
    if (this.usesFts5) {
      // FTS5 needs every token quoted: raw user text can contain MATCH syntax
      // (quotes, dashes, "OR", column filters) that would be a syntax error.
      const match = tokenize(query)
        .map((t) => `"${t.replace(/"/g, '""')}"`)
        .join(' AND ');
      if (match.length === 0) return [];
      const rows = this.db
        .prepare(
          `SELECT path, chunk_idx, content, bm25(file_chunks_fts) AS rank
           FROM file_chunks_fts
           WHERE file_chunks_fts MATCH ?
           ORDER BY rank
           LIMIT ?`,
        )
        .all(match, cap) as unknown as Array<{
        path: string;
        chunk_idx: number;
        content: string;
        rank: number;
      }>;
      return rows.map((row) => ({
        path: row.path,
        chunk_idx: Number(row.chunk_idx),
        content: row.content,
        score: -Number(row.rank),
      }));
    }
    return scoreBm25(this.documents(), query, cap);
  }
}

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((t) => t.length > 1);
}

/**
 * Okapi BM25 over in-memory chunks. Kept engine-independent so the fallback
 * store and the tests exercise exactly the same ranking math.
 */
export function scoreBm25(docs: Bm25Document[], query: string, limit: number): Bm25Hit[] {
  const terms = [...new Set(tokenize(query))];
  if (terms.length === 0 || docs.length === 0) return [];
  const k1 = 1.5;
  const b = 0.75;
  const docTokens = docs.map((d) => tokenize(d.content));
  const avgLen = docTokens.reduce((acc, t) => acc + t.length, 0) / Math.max(1, docTokens.length);
  const freq: Array<Map<string, number>> = docTokens.map((tokens) => {
    const map = new Map<string, number>();
    for (const t of tokens) map.set(t, (map.get(t) ?? 0) + 1);
    return map;
  });
  const df = new Map<string, number>();
  for (const term of terms) {
    let count = 0;
    for (const f of freq) if (f.has(term)) count++;
    df.set(term, count);
  }
  const hits: Bm25Hit[] = [];
  for (let i = 0; i < docs.length; i++) {
    let score = 0;
    let matched = 0;
    for (const term of terms) {
      const tf = freq[i].get(term) ?? 0;
      if (tf === 0) continue;
      matched++;
      const n = df.get(term) ?? 0;
      const idf = Math.log(1 + (docs.length - n + 0.5) / (n + 0.5));
      const norm = tf * (k1 + 1) / (tf + k1 * (1 - b + b * (docTokens[i].length / (avgLen || 1))));
      score += idf * norm;
    }
    if (matched === 0) continue;
    hits.push({ path: docs[i].path, chunk_idx: docs[i].chunk_idx, content: docs[i].content, score });
  }
  hits.sort((a, b2) => b2.score - a.score || a.path.localeCompare(b2.path) || a.chunk_idx - b2.chunk_idx);
  return hits.slice(0, limit);
}
