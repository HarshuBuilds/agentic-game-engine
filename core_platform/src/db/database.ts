import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { applySchema } from './schema.js';

/**
 * Storage engines:
 *  - `node:sqlite` when it is available AND the SQL engine is a real SQLite
 *    (Node's bundled SQLite or Electron's bundled SQLite). Node 22.5+ ships
 *    `node:sqlite`; Electron 31 (Node 20) does not, but its `node:sqlite`
 *    module is backed by the SQLite copy compiled into Electron, so the
 *    feature probe below enables it there too (FTS5 is compiled in).
 *  - plain SQL-compatible `alasql` fallback (packaged Electron without a
 *    usable SQLite): every query written against it must stay portable
 *    (no FTS5, no ON CONFLICT, no datetime() modifiers, no PRAGMA FKs).
 */

function defaultDatabasePath(): string {
  if (process.platform === 'win32' && process.env.APPDATA) {
    return path.join(process.env.APPDATA, 'AgenticGameEngine', 'engine_core.db');
  }
  return path.join(os.homedir(), '.config', 'AgenticGameEngine', 'engine_core.db');
}

export type DbEngine = 'sqlite' | 'alasql';

export interface RunResult {
  changes: number;
  lastInsertRowid: number;
}

export interface Statement {
  run(...params: unknown[]): RunResult;
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
}

export interface DbHandle {
  readonly engine: DbEngine;
  /** True when the handle executes real SQLite (FTS5, UPSERT, datetime modifiers are available). */
  readonly supportsSqliteFeatures: boolean;
  exec(sql: string): void;
  prepare(sql: string): Statement;
  close(): void;
}

class NodeSqliteDb implements DbHandle {
  readonly engine: DbEngine = 'sqlite';
  readonly supportsSqliteFeatures = true;
  private inner: import('node:sqlite').DatabaseSync;
  constructor(db: import('node:sqlite').DatabaseSync) { this.inner = db; }
  exec(sql: string): void { this.inner.exec(sql); }
  prepare(sql: string): Statement {
    const stmt = this.inner.prepare(sql);
    return {
      run: (...p: unknown[]) => {
        const res = (stmt as unknown as { run(...a: unknown[]): unknown }).run(...p) as
          | { changes?: number | bigint; lastInsertRowid?: number | bigint }
          | undefined;
        return {
          changes: Number(res?.changes ?? 0),
          lastInsertRowid: Number(res?.lastInsertRowid ?? 0),
        };
      },
      get: (...p: unknown[]) => (stmt as unknown as { get(...a: unknown[]): unknown }).get(...p),
      all: (...p: unknown[]) => (stmt as unknown as { all(...a: unknown[]): unknown[] }).all(...p),
    };
  }
  close(): void { this.inner.close(); }
}

/**
 * Pure-JS transaction counter used by the alasql fallback. Callers wrap work in
 * `exec('BEGIN')` / `exec('COMMIT')` / `exec('ROLLBACK')`; the value is also
 * surfaced via the `__age_tx` SQL function so portable SQL can ask "am I in a
 * transaction?" without any engine-specific syntax.
 */
let alasqlTxDepth = 0;

function installAlasqlFunctions(alasql: typeof import('alasql')): void {
  const mod = alasql as unknown as Record<string, unknown>;
  // alasql resolves SQL function names through `fn`. It only exposes `set*`
  // helpers for a few built-ins (`setXLSX`), so the previous `set<NAME>`
  // lookups registered *nothing* — `DATETIME(...)`/`AGE_TX()` were undefined
  // at query time. Custom functions must be written to `fn` directly.
  const fn = mod.fn as Record<string, unknown> | undefined;
  const userfn = mod.userfn as Record<string, unknown> | undefined;
  const register = (name: string, impl: (...args: unknown[]) => unknown): void => {
    if (!fn) throw new Error('alasql instance does not expose an fn table');
    fn[name] = impl;
    if (userfn) userfn[name] = impl;
  };
  const now = (): string => new Date().toISOString().slice(0, 19).replace('T', ' ');
  register('CURRENT_TIMESTAMP', now);
  // alasql's INSERT compiler emits `new DATETIME(params[i])` for any column
  // declared `DATETIME` whenever the value is bound as a parameter, and
  // `DATETIME` is not a real JS global -> `ReferenceError: DATETIME is not
  // defined`. Timestamp columns therefore use `TIMESTAMP` (accepted by SQLite
  // and by alasql without the constructor path). This registration keeps the
  // legacy `DATETIME` columns in already-created databases readable.
  register('DATETIME', (...args: unknown[]) => normalizeTimestamp(args[0]));
  register('AGE_NOW', now);
  register('AGE_TX', () => alasqlTxDepth);
}

/** Turns SQLite-style date strings / Date objects / epoch numbers into 'YYYY-MM-DD HH:MM:SS'. */
export function normalizeTimestamp(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  let date: Date;
  if (value instanceof Date) date = value;
  else if (typeof value === 'number') date = new Date(value);
  else {
    const text = String(value).trim();
    // 'YYYY-MM-DD HH:MM:SS' is not parsed consistently across engines; make it ISO.
    const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(text) ? text.replace(' ', 'T') + 'Z' : text;
    date = new Date(iso);
  }
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

const AGGREGATE_PATTERN = /\b(COUNT|SUM|AVG|MIN|MAX)\s*\(/i;
const LIMIT_PATTERN = /\bLIMIT\s+(\?|\d+)\s*;?\s*$/i;
/** `YYYY-MM-DD HH:MM:SS` optionally followed by fractional seconds + zone. */
const TIMESTAMP_VALUE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?Z?$/;

class AlasqlDb implements DbHandle {
  readonly engine: DbEngine = 'alasql';
  readonly supportsSqliteFeatures = false;
  private db: InstanceType<typeof import('alasql').Database>;
  private snapshotPath: string | null = null;
  private saveTimer: NodeJS.Timeout | null = null;
  private rowIdSeq = 0;

  constructor(snapshotFile?: string) {
    const mod = createRequire(import.meta.url)('alasql') as typeof import('alasql');
    installAlasqlFunctions(mod);
    this.db = new (mod as unknown as { Database: new () => InstanceType<typeof import('alasql').Database> }).Database();
    // alasql keeps everything in RAM; persist a JSON snapshot so data
    // survives app restarts.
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
    for (const stmt of sql.split(';')) {
      const s = stmt.trim();
      if (!s) continue;
      try {
        if (/^PRAGMA/i.test(s)) continue;
        if (/^BEGIN\b/i.test(s)) {
          // alasql's own transaction support is memory-only and unreliable;
          // track depth instead (see `__age_tx()`) and rely on the snapshot.
          alasqlTxDepth += 1;
          continue;
        }
        if (/^COMMIT\b/i.test(s)) {
          alasqlTxDepth = Math.max(0, alasqlTxDepth - 1);
          this.scheduleSave();
          continue;
        }
        if (/^ROLLBACK\b/i.test(s)) {
          alasqlTxDepth = Math.max(0, alasqlTxDepth - 1);
          continue;
        }
        (this.db as unknown as { exec(s: string): unknown }).exec(s);
      } catch (err) {
        // Swallowing errors here hides real breakage; surface it in dev only.
        if (process.env.AGE_DEBUG_DB === '1') console.warn('[age] alasql exec failed:', s, err);
      }
    }
  }

  private isAggregate(sql: string): boolean {
    const selectIdx = sql.search(/\bSELECT\b/i);
    if (selectIdx < 0) return false;
    const selectList = sql.slice(selectIdx, sql.search(/\bFROM\b/i) > 0 ? sql.search(/\bFROM\b/i) : undefined);
    return AGGREGATE_PATTERN.test(selectList);
  }

  private resultRows(res: unknown): unknown[] {
    if (!Array.isArray(res)) return [];
    const first = res[0];
    // alasql returns one result-set per statement: [[row, row], ...]
    if (Array.isArray(first) || (first && typeof first === 'object' && 'columns' in (first as object) && 'values' in (first as object))) {
      const set = first as unknown as { values?: unknown[] } | unknown[];
      const rows = Array.isArray(set) ? set : set.values ?? [];
      return this.normalizeRows(rows as unknown[]);
    }
    return this.normalizeRows(res);
  }

  /**
   * Truncates timestamp strings to second precision. Rows written before
   * `CURRENT_TIMESTAMP` was rewritten to `AGE_NOW()` still carry millisecond
   * suffixes, which sort *after* a second-precision bound and made `>=`
   * filters drop same-second rows.
   */
  private normalizeRows(rows: unknown[]): unknown[] {
    return rows.map((row) => {
      if (!row || typeof row !== 'object' || Array.isArray(row)) return row;
      let patched: Record<string, unknown> | null = null;
      for (const [key, value] of Object.entries(row as Record<string, unknown>)) {
        if (typeof value !== 'string' || !TIMESTAMP_VALUE.test(value) || value.length <= 19) continue;
        patched ??= { ...(row as Record<string, unknown>) };
        patched[key] = normalizeTimestamp(value);
      }
      return patched ?? row;
    });
  }

  /**
   * alasql's built-in `CURRENT_TIMESTAMP` carries milliseconds
   * (`2026-12-14 17:01:28.290`) while SQLite's is second-precision, so every
   * `ts >= ?` / `opened_at >= ?` comparison against a second-precision bound
   * mismatched for rows written in the same second (budget spend and "recent
   * conversations" silently returned nothing). The registered `AGE_NOW()`
   * emits the same second-precision text as SQLite.
   */
  private portable(sql: string): string {
    return sql.replace(/\bCURRENT_TIMESTAMP\b(?!\s*\()/gi, 'AGE_NOW()');
  }

  private read(sql: string, params: unknown[]): unknown[] {
    let query = this.portable(sql);
    let positional = params;
    // LIMIT ? is not reliably bound by alasql (LIMIT expects a number literal).
    const limitMatch = query.match(LIMIT_PATTERN);
    if (limitMatch && limitMatch[1] === '?') {
      const limitParamIndex = query.split('?').length - 2;
      const limitValue = Number(params[limitParamIndex]);
      const rest = params.filter((_, i) => i !== limitParamIndex);
      query = query.replace(LIMIT_PATTERN, `LIMIT ${Number.isFinite(limitValue) && limitValue > 0 ? Math.floor(limitValue) : 1000}`);
      positional = rest;
    }
    const res = (this.db as unknown as { exec(s: string, ps?: unknown[]): unknown }).exec(query, positional);
    const rows = this.resultRows(res);
    // Aggregate queries with no rows must still yield one zero row (SQLite behaviour).
    if (rows.length === 0 && this.isAggregate(query)) {
      return [{}];
    }
    return rows;
  }

  prepare(sql: string): Statement {
    return {
      run: (...p: unknown[]) => {
        const statement = this.portable(sql.trim());
        const insert = statement.match(/^INSERT\s+INTO\s+([A-Za-z_][A-Za-z0-9_]*)/i);
        const res = (this.db as unknown as { exec(s: string, ps?: unknown[]): unknown }).exec(statement, p);
        this.scheduleSave();
        const payload = (res && typeof res === 'object' ? res : {}) as Record<string, unknown>;
        let lastInsertRowid = Number(payload.lastInsertRowid ?? payload.lastInsertROWID ?? 0);
        if ((!Number.isFinite(lastInsertRowid) || lastInsertRowid <= 0) && insert) {
          // alasql reports no rowid; read it back from the inserted row. Using
          // a fabricated counter broke id-based updates (the memory store
          // updated a row id that did not exist and added a duplicate).
          lastInsertRowid = this.lastRowId(insert[1]);
        }
        if (lastInsertRowid > this.rowIdSeq) this.rowIdSeq = lastInsertRowid;
        return { changes: Number(payload.changes ?? 1), lastInsertRowid };
      },
      get: (...p: unknown[]) => {
        try {
          return this.read(sql, p)[0];
        } catch {
          return undefined;
        }
      },
      all: (...p: unknown[]) => {
        try {
          return this.read(sql, p);
        } catch {
          return [];
        }
      },
    };
  }

  private lastRowId(table: string): number {
    try {
      const rows = this.read(`SELECT MAX(id) AS id FROM ${table}`, []);
      const row = rows[0] as { id?: unknown } | undefined;
      return Number(row?.id ?? 0);
    } catch {
      return 0;
    }
  }

  close(): void {
    this.saveSnapshot();
    try { (this.db as unknown as { close?(): void }).close?.(); } catch { /* */ }
  }
}

/** Minimum SQLite feature level AGE depends on: FTS5 + real UPSERT. */
function probeSqliteFeatures(mod: typeof import('node:sqlite')): boolean {
  let probe: import('node:sqlite').DatabaseSync | null = null;
  try {
    probe = new mod.DatabaseSync(':memory:');
    probe.exec('CREATE VIRTUAL TABLE age_probe USING fts5(content)');
    probe.exec('CREATE TABLE age_probe2 (id INTEGER PRIMARY KEY, v TEXT)');
    probe.exec("INSERT INTO age_probe2 (id, v) VALUES (1, 'a') ON CONFLICT(id) DO UPDATE SET v = excluded.v");
    probe.close();
    probe = null;
    return true;
  } catch {
    try { probe?.close(); } catch { /* ignore */ }
    return false;
  }
}

function tryCreateNodeDb(resolvedPath: string): DbHandle | null {
  try {
    const req = createRequire(import.meta.url);
    const mod = req('node:sqlite') as typeof import('node:sqlite');
    if (!probeSqliteFeatures(mod)) return null;
    const db = new mod.DatabaseSync(resolvedPath);
    return new NodeSqliteDb(db);
  } catch {
    return null;
  }
}

export interface EngineDatabaseOptions {
  /** Force a storage engine. `alasql` is also what the parity tests exercise. */
  engine?: DbEngine;
}

export class EngineDatabase {
  private database: DbHandle;
  private dbPath: string;

  constructor(dbPath?: string, options: EngineDatabaseOptions = {}) {
    const resolvedPath = dbPath ? path.resolve(dbPath) : defaultDatabasePath();
    this.dbPath = resolvedPath;
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
    const native = options.engine === 'alasql' ? null : tryCreateNodeDb(resolvedPath);
    if (options.engine === 'sqlite' && !native) {
      throw new Error('node:sqlite with FTS5 is not available on this runtime');
    }
    this.database = native ?? new AlasqlDb(`${resolvedPath}.alasql.json`);
    applySchema(this.database);
    if (!native) {
      if (options.engine !== 'alasql') {
        console.warn('[age] SQLite with FTS5 unavailable on this runtime — using alasql with JSON snapshot persistence');
      }
      (this.database as AlasqlDb).loadSnapshot();
    }
  }

  get engine(): DbEngine {
    return this.database.engine;
  }

  /** True when FTS5 / real UPSERT / datetime modifiers can be used. */
  get supportsSqliteFeatures(): boolean {
    return this.database.supportsSqliteFeatures;
  }

  get path(): string {
    return this.dbPath;
  }

  get db(): DbHandle & import('node:sqlite').DatabaseSync {
    return this.database as unknown as DbHandle & import('node:sqlite').DatabaseSync;
  }

  close(): void {
    this.database.close();
  }
}
