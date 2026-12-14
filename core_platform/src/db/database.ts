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
  private snapshotPath: string | null = null;
  private saveTimer: NodeJS.Timeout | null = null;

  constructor(snapshotFile?: string) {
    const mod = createRequire(import.meta.url)('alasql') as typeof import('alasql');
    this.alasql = mod;
    this.db = new (this.alasql as unknown as { Database: new () => InstanceType<typeof import('alasql').Database> }).Database();
    // alasql keeps everything in RAM; persist a JSON snapshot so data
    // survives app restarts (the packaged Electron build has no node:sqlite).
    this.snapshotPath = snapshotFile ?? null;
  }

  /** Must be called after the schema exists so rows have tables to land in. */
  loadSnapshot(): void {
    if (!this.snapshotPath) return;
    try {
      if (!fs.existsSync(this.snapshotPath)) return;
      const raw = JSON.parse(fs.readFileSync(this.snapshotPath, 'utf8')) as Record<string, unknown[]>;
      for (const [table, rows] of Object.entries(raw)) {
        if (!Array.isArray(rows)) continue;
        for (const row of rows) {
          if (!row || typeof row !== 'object') continue;
          const record = row as Record<string, unknown>;
          const cols = Object.keys(record);
          if (cols.length === 0) continue;
          const placeholders = cols.map(() => '?').join(',');
          const values = cols.map((c) => record[c]);
          try {
            (this.db as unknown as { exec(s: string, ps?: unknown[]): unknown }).exec(
              `INSERT INTO ${table} (${cols.join(',')}) VALUES (${placeholders})`,
              values,
            );
          } catch {
            /* skip rows that do not fit the current schema (e.g. duplicates) */
          }
        }
      }
    } catch {
      /* corrupt or unreadable snapshot: start fresh */
    }
  }

  private tableNames(): string[] {
    const tables = (this.db as unknown as { tables?: Record<string, unknown> }).tables;
    return tables ? Object.keys(tables) : [];
  }

  private scheduleSave(): void {
    if (!this.snapshotPath || this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.saveSnapshot();
    }, 400);
    this.saveTimer.unref?.();
  }

  private saveSnapshot(): void {
    if (!this.snapshotPath) return;
    try {
      const out: Record<string, unknown[]> = {};
      for (const table of this.tableNames()) {
        const res = (this.db as unknown as { exec(s: string, ps?: unknown[]): unknown }).exec(`SELECT * FROM ${table}`) as unknown;
        let rows: unknown[] = [];
        if (Array.isArray(res)) {
          // alasql returns one result-set per statement ([[rows]]); unwrap once.
          rows = (res.length > 0 && Array.isArray(res[0])) ? (res[0] as unknown[]) : (res as unknown[]);
        }
        out[table] = rows;
      }
      const tmp = `${this.snapshotPath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(out));
      fs.renameSync(tmp, this.snapshotPath);
    } catch {
      /* best-effort persistence */
    }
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
          this.scheduleSave();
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
  close(): void {
    this.saveSnapshot();
    try { (this.db as unknown as { close?(): void }).close?.(); } catch { /* */ }
  }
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
    this.database = native ?? new AlasqlDb(`${resolvedPath}.alasql.json`);
    applySchema(this.database);
    if (!native) {
      console.warn('[age] node:sqlite unavailable (Electron Node 20) — using alasql with JSON snapshot persistence');
      (this.database as AlasqlDb).loadSnapshot();
    }
  }

  get db(): DbHandle & import('node:sqlite').DatabaseSync {
    return this.database as unknown as DbHandle & import('node:sqlite').DatabaseSync;
  }

  close(): void {
    this.database.close();
  }
}
