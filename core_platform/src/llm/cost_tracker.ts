import type { DbHandle, EngineDatabase } from '../db/database.js';

export interface UsageLogEntry {
  provider: string;
  model: string;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  cost_usd: number;
  session_id?: string | null;
  agent_id?: string | null;
}

export interface UsageSummary {
  requests: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  total_cost_usd: number;
}

export interface UsageLogRow extends UsageLogEntry {
  id: number;
  ts: string;
}

export interface BudgetState {
  enabled: boolean;
  monthly_limit_usd: number;
}

export interface BudgetCheck {
  allowed: boolean;
  total_spend: number;
  limit: number;
}

type SqlRow = Record<string, null | number | bigint | string | Uint8Array>;

export class BudgetExceededError extends Error {
  constructor(totalSpend: number, limit: number) {
    super(`Monthly LLM budget exceeded: $${totalSpend.toFixed(2)} spent of $${limit.toFixed(2)} limit`);
    this.name = 'BudgetExceededError';
  }
}

function toSqlTimestamp(input: Date | string): string {
  if (typeof input === 'string') return input;
  return input.toISOString().slice(0, 19).replace('T', ' ');
}

export class CostTracker {
  private readonly database: DbHandle;

  constructor(engine: EngineDatabase | DbHandle) {
    this.database = 'db' in engine ? engine.db : engine;
    this.ensureTables();
  }

  ensureTables(): void {
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS llm_usage_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        provider TEXT,
        model TEXT,
        prompt_tokens INTEGER,
        completion_tokens INTEGER,
        total_tokens INTEGER,
        cost_usd REAL,
        session_id TEXT,
        agent_id TEXT
      );
      CREATE TABLE IF NOT EXISTS llm_budgets (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        enabled INTEGER DEFAULT 0,
        monthly_limit_usd REAL DEFAULT 0
      );
    `);
  }

  logUsage(entry: UsageLogEntry): void {
    this.database
      .prepare(
        'INSERT INTO llm_usage_logs (provider, model, prompt_tokens, completion_tokens, total_tokens, cost_usd, session_id, agent_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        entry.provider,
        entry.model,
        entry.prompt_tokens,
        entry.completion_tokens,
        entry.total_tokens,
        entry.cost_usd,
        entry.session_id ?? null,
        entry.agent_id ?? null,
      );
  }

  getUsageSummary(since?: Date | string): UsageSummary {
    const params: string[] = [];
    let sql =
      'SELECT COUNT(*) AS requests, COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens, COALESCE(SUM(completion_tokens), 0) AS completion_tokens, COALESCE(SUM(total_tokens), 0) AS total_tokens, COALESCE(SUM(cost_usd), 0) AS total_cost FROM llm_usage_logs';
    if (since !== undefined) {
      sql += ' WHERE ts >= ?';
      params.push(toSqlTimestamp(since));
    }
    const row = this.database.prepare(sql).get(...params) as SqlRow;
    return {
      requests: Number(row?.requests ?? 0),
      prompt_tokens: Number(row?.prompt_tokens ?? 0),
      completion_tokens: Number(row?.completion_tokens ?? 0),
      total_tokens: Number(row?.total_tokens ?? 0),
      total_cost_usd: Number(row?.total_cost ?? 0),
    };
  }

  getRecentLogs(limit = 50): UsageLogRow[] {
    const rows = this.database
      .prepare(
        'SELECT id, ts, provider, model, prompt_tokens, completion_tokens, total_tokens, cost_usd, session_id, agent_id FROM llm_usage_logs ORDER BY id DESC LIMIT ?',
      )
      .all(limit) as SqlRow[];
    return rows.map((row) => ({
      id: Number(row.id),
      ts: String(row.ts),
      provider: String(row.provider),
      model: String(row.model),
      prompt_tokens: Number(row.prompt_tokens),
      completion_tokens: Number(row.completion_tokens),
      total_tokens: Number(row.total_tokens),
      cost_usd: Number(row.cost_usd),
      session_id: row.session_id === null || row.session_id === undefined ? null : String(row.session_id),
      agent_id: row.agent_id === null || row.agent_id === undefined ? null : String(row.agent_id),
    }));
  }

  setBudget(budget: BudgetState): void {
    // Portable upsert: `ON CONFLICT â€¦ DO UPDATE` is SQLite-only and throws on
    // the alasql fallback, which silently lost every budget write. Read-then-
    // write is safe here because the row is a single global singleton.
    const enabled = budget.enabled ? 1 : 0;
    const existing = this.database.prepare('SELECT id FROM llm_budgets WHERE id = 1').get();
    if (existing) {
      this.database
        .prepare('UPDATE llm_budgets SET enabled = ?, monthly_limit_usd = ? WHERE id = 1')
        .run(enabled, budget.monthly_limit_usd);
      return;
    }
    this.database
      .prepare('INSERT INTO llm_budgets (id, enabled, monthly_limit_usd) VALUES (1, ?, ?)')
      .run(enabled, budget.monthly_limit_usd);
  }

  getBudget(): BudgetState {
    const row = this.database.prepare('SELECT enabled, monthly_limit_usd FROM llm_budgets WHERE id = 1').get() as SqlRow | undefined;
    if (!row) return { enabled: false, monthly_limit_usd: 0 };
    return { enabled: Number(row.enabled ?? 0) === 1, monthly_limit_usd: Number(row.monthly_limit_usd ?? 0) };
  }

  /** Start of the current calendar month, in the same format rows are stored in. */
  static monthStart(now: Date = new Date()): string {
    return toSqlTimestamp(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)));
  }

  checkBudget(): BudgetCheck {
    const budget = this.getBudget();
    // Computed in JS: `TIMESTAMP('now','start of month')` does not exist in the
    // alasql fallback, which made budget enforcement silently ineffective.
    const row = this.database
      .prepare('SELECT COALESCE(SUM(cost_usd), 0) AS spend FROM llm_usage_logs WHERE ts >= ?')
      .get(CostTracker.monthStart()) as SqlRow;
    const totalSpend = Number(row?.spend ?? 0);
    return {
      allowed: !budget.enabled || totalSpend < budget.monthly_limit_usd,
      total_spend: totalSpend,
      limit: budget.monthly_limit_usd,
    };
  }
}
