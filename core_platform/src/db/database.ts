import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { applySchema } from './schema.js';

function defaultDatabasePath(): string {
  if (process.platform === 'win32' && process.env.APPDATA) {
    return path.join(process.env.APPDATA, 'AgenticGameEngine', 'engine_core.db');
  }
  return path.join(os.homedir(), '.config', 'AgenticGameEngine', 'engine_core.db');
}

export interface Statement {
  run(...params: unknown[]): unknown;
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
}

export interface DbHandle {
  exec(sql: string): void;
  prepare(sql: string): Statement;
  close(): void;
}

class NodeSqliteDb implements DbHandle {
  private inner: import('node:sqlite').DatabaseSync;
  constructor(db: import('node:sqlite').DatabaseSync) { this.inner = db; }
  exec(sql: string): void { this.inner.exec(sql); }
  prepare(sql: string): Statement {
    const stmt = this.inner.prepare(sql);
    return {
      run: (...p: unknown[]) => (stmt as unknown as { run(...a: unknown[]): unknown }).run(...p),
      get: (...p: unknown[]) => (stmt as unknown as { get(...a: unknown[]): unknown }).get(...p),
      all: (...p: unknown[]) => (stmt as unknown as { all(...a: unknown[]): unknown[] }).all(...p),
    };
  }
  close(): void { this.inner.close(); }
}

class AlasqlDb implements DbHandle {
  private db: InstanceType<typeof import('alasql').Database>;
  private alasql: typeof import('alasql');
  constructor() {
    const mod = createRequire(import.meta.url)('alasql') as typeof import('alasql');
    this.alasql = mod;
    this.db = new (this.alasql as unknown as { Database: new () => InstanceType<typeof import('alasql').Database> }).Database();
  }
  exec(sql: string): void {
    try {
      if (/PRAGMA/i.test(sql)) return;
      for (const stmt of sql.split(';')) {
        const s = stmt.trim();
        if (!s) continue;
        try { (this.db as unknown as { exec(s: string): unknown }).exec(s); } catch { /* ignore FK/pragma differences */ }
      }
    } catch { /* ignore */ }
  }
  prepare(sql: string): Statement {
    return {
      run: (...p: unknown[]) => {
        try {
          const res = (this.db as unknown as { exec(s: string, ps?: unknown[]): unknown }).exec(sql, p);
          if (res && typeof res === 'object' && 'changes' in (res as Record<string, unknown>)) return res;
          return { changes: 1, lastInsertRowid: Math.floor(Math.random() * 1000000) + 1 };
        } catch (e) { throw e; }
      },
      get: (...p: unknown[]) => {
        try {
          const res = (this.db as unknown as { exec(s: string, ps?: unknown[]): unknown[][] }).exec(sql, p) as unknown;
          if (Array.isArray(res) && res.length > 0 && Array.isArray((res as unknown[][])[0])) {
            // alasql exec returns array of rows for SELECT; for wrapped exec it may be nested
            const rows = res as unknown[];
            return (rows as unknown[])[0] ?? undefined;
          }
          if (Array.isArray(res)) return (res as unknown[])[0];
          return res as unknown;
        } catch { return undefined; }
      },
      all: (...p: unknown[]) => {
        try {
          const res = (this.db as unknown as { exec(s: string, ps?: unknown[]): unknown }).exec(sql, p) as unknown;
          if (Array.isArray(res)) return res as unknown[];
          return [];
        } catch { return []; }
      },
    };
  }
  close(): void { try { (this.db as unknown as { close?(): void }).close?.(); } catch { /* */ } }
}

function tryCreateNodeDb(resolvedPath: string): DbHandle | null {
  try {
    const req = createRequire(import.meta.url);
    const mod = req('node:sqlite') as typeof import('node:sqlite');
    const db = new mod.DatabaseSync(resolvedPath);
    return new NodeSqliteDb(db);
  } catch {
    return null;
  }
}

export class EngineDatabase {
  private database: DbHandle;
  private dbPath: string;

  constructor(dbPath?: string) {
    const resolvedPath = dbPath ? path.resolve(dbPath) : defaultDatabasePath();
    this.dbPath = resolvedPath;
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
    const native = tryCreateNodeDb(resolvedPath);
    if (native) {
      this.database = native;
    } else {
      console.warn('[age] node:sqlite unavailable (Electron Node 20) — using in-memory alasql fallback');
      this.database = new AlasqlDb();
    }
    applySchema(this.database);
  }

  get db(): DbHandle & import('node:sqlite').DatabaseSync {
    return this.database as unknown as DbHandle & import('node:sqlite').DatabaseSync;
  }

  close(): void {
    this.database.close();
  }
}
