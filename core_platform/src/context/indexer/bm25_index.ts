import type { DatabaseSync } from 'node:sqlite';

export interface Bm25Hit {
  path: string;
  chunk_idx: number;
  content: string;
  score: number;
}

export class BM25Index {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
    this.ensureSchema();
  }

  ensureSchema(): void {
    this.db.exec(
      'CREATE VIRTUAL TABLE IF NOT EXISTS file_chunks_fts USING fts5(path UNINDEXED, chunk_idx UNINDEXED, content)'
    );
  }

  upsertDocument(path: string, chunks: string[]): void {
    this.db.exec('BEGIN');
    try {
      const del = this.db.prepare('DELETE FROM file_chunks_fts WHERE path = ?');
      del.run(path);
      const ins = this.db.prepare(
        'INSERT INTO file_chunks_fts (path, chunk_idx, content) VALUES (?, ?, ?)'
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
    this.db.prepare('DELETE FROM file_chunks_fts WHERE path = ?').run(path);
  }

  search(query: string, limit: number = 10): Bm25Hit[] {
    if (query.trim().length === 0) return [];
    const rows = this.db
      .prepare(
        `SELECT path, chunk_idx, content, bm25(file_chunks_fts) AS rank
         FROM file_chunks_fts
         WHERE file_chunks_fts MATCH ?
         ORDER BY rank
         LIMIT ?`
      )
      .all(query, limit) as unknown as Array<{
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
}
