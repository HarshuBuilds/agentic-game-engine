/**
 * Backend-parity suite: the same production queries are executed twice, once on
 * real SQLite (`node:sqlite`) and once on the alasql/JSON fallback used when the
 * runtime has no SQLite with FTS5 (packaged Electron). Both must return the same
 * shape and the same values â€” this is what keeps the packaged build from
 * silently losing search, semantic memory and budget enforcement.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EngineDatabase } from '../src/db/database.js';
import { PreferencesRepository } from '../src/db/preferences_repository.js';
import { ProjectRepository } from '../src/db/project_repository.js';
import { BM25Index } from '../src/context/indexer/bm25_index.js';
import { MemoryStore } from '../src/context/memory/memory_store.js';
import { CostTracker } from '../src/llm/cost_tracker.js';

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'age-parity-'));
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe.each(['sqlite', 'alasql'] as const)('backend parity (%s)', (backend) => {
  let engine: EngineDatabase;
  let closed: boolean;

  beforeEach(() => {
    engine = new EngineDatabase(path.join(tmpDir, `${backend}.db`), { engine: backend });
    closed = false;
  });

  afterEach(() => {
    if (!closed) engine.close();
  });

  it('selects the requested engine and creates every table', () => {
    expect(engine.engine).toBe(backend);
    expect(engine.supportsSqliteFeatures).toBe(backend === 'sqlite');
    if (backend !== 'sqlite') return;
    const rows = engine.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{
      name?: unknown;
    }>;
    expect(rows.map((r) => String(r.name))).toEqual(
      expect.arrayContaining(['user_preferences', 'projects', 'recent_files', 'templates']),
    );
  });

  it('creates every table the repositories need', () => {
    // The preferred probe: an INSERT that must succeed, engine agnostic.
    const preferences = new PreferencesRepository(engine.db);
    const projects = new ProjectRepository(engine.db);
    expect(preferences.getPreferences()).toBeTruthy();
    const created = projects.createProject({ name: 'Probe', path: path.join(tmpDir, 'probe'), engineVersion: '4.7' });
    projects.recordRecentFile(created.project_id, 'res://probe.tscn');
    expect(projects.getRecentFiles(created.project_id)).toHaveLength(1);
    const index = new BM25Index(engine.db);
    index.upsertDocument('probe.md', ['probe chunk']);
    expect(index.documents()).toHaveLength(1);
    const memory = new MemoryStore(engine.db);
    expect(memory.extractAndStoreFact('probe fact')?.inserted).toBe(true);
    const tracker = new CostTracker(engine);
    tracker.logUsage({ provider: 'p', model: 'm', prompt_tokens: 1, completion_tokens: 1, total_tokens: 2, cost_usd: 0 });
    expect(tracker.getUsageSummary().requests).toBe(1);
  });

  it('stores and updates global preferences', () => {
    const preferences = new PreferencesRepository(engine.db);
    expect(preferences.getPreferences()).toMatchObject({ theme: 'dark', auto_save: true, telemetry_enabled: false });
    const updated = preferences.updatePreferences({ theme: 'light', auto_save: false });
    expect(updated).toMatchObject({ theme: 'light', auto_save: false });
    expect(preferences.getPreferences()).toMatchObject({ theme: 'light' });
  });

  it('creates projects, enforces unique paths and orders by last_accessed', () => {
    const projects = new ProjectRepository(engine.db);
    const existing = fs.mkdtempSync(path.join(tmpDir, `${backend}-proj-`));
    const older = projects.createProject({ name: 'Older', path: existing, engineVersion: '4.7' });
    const newer = projects.createProject({ name: 'Newer', path: path.join(tmpDir, 'ghost'), engineVersion: '4.7' });
    expect(() => projects.createProject({ name: 'Dupe', path: existing, engineVersion: '4.7' })).toThrow();
    engine.db.prepare("UPDATE projects SET last_accessed = '2030-01-01 00:00:00' WHERE project_id = ?").run(newer.project_id);
    engine.db.prepare("UPDATE projects SET last_accessed = '2020-01-01 00:00:00' WHERE project_id = ?").run(older.project_id);
    const all = projects.getAllProjects();
    expect(all.map((p) => p.name)).toEqual(['Newer', 'Older']);
    expect(all.find((p) => p.name === 'Newer')?.is_missing).toBe(true);
    expect(all.find((p) => p.name === 'Older')?.is_missing).toBe(false);
  });

  it('keeps recent files newest-first with a bound limit', () => {
    const projects = new ProjectRepository(engine.db);
    const created = projects.createProject({ name: 'Recent', path: path.join(tmpDir, 'recent'), engineVersion: '4.7' });
    for (const name of ['a', 'b', 'c']) projects.recordRecentFile(created.project_id, `res://${name}.tscn`);
    for (const [i, name] of ['a', 'b', 'c'].entries()) {
      engine.db
        .prepare('UPDATE recent_files SET opened_at = ? WHERE file_path = ? AND project_id = ?')
        .run(`2020-01-01 00:00:0${i + 1}`, `res://${name}.tscn`, created.project_id);
    }
    expect(projects.getRecentFiles(created.project_id, 2).map((f) => f.file_path)).toEqual([
      'res://c.tscn',
      'res://b.tscn',
    ]);
    expect(projects.getRecentFiles(created.project_id).map((f) => f.file_path)).toEqual([
      'res://c.tscn',
      'res://b.tscn',
      'res://a.tscn',
    ]);
    projects.deleteProjectRecord(created.project_id);
    expect(projects.getRecentFiles(created.project_id)).toHaveLength(0);
  });

  it('indexes chunks and answers BM25 searches', () => {
    const index = new BM25Index(engine.db);
    index.upsertDocument('design/platformer.md', [
      'the player can jump and gravity pulls them down',
      'gravity affects jump height in the platformer loop',
    ]);
    index.upsertDocument('docs/ui.md', ['the menu shows buttons for settings and save']);

    const hits = index.search('gravity jump', 5);
    expect(hits).toHaveLength(2);
    expect(hits[0].path).toBe('design/platformer.md');
    expect(hits[0].score).toBeGreaterThan(hits[1].score);
    expect(index.search('buttons menu')[0].path).toBe('docs/ui.md');

    index.upsertDocument('design/platformer.md', ['rewritten about zebras']);
    expect(index.search('zebras')).toHaveLength(1);
    expect(index.search('apples')).toHaveLength(0);
    index.removeDocument('design/platformer.md');
    expect(index.search('zebras')).toHaveLength(0);
  });

  it('survives FTS-hostile query text', () => {
    const index = new BM25Index(engine.db);
    index.upsertDocument('a.md', ['the OR of quoted "things" - and dashes']);
    expect(index.search('"things"')).toHaveLength(1);
    // "OR" is a stopword-length token in this tokenizer, so it never matches.
    expect(index.search('quoted')).toHaveLength(1);
    expect(index.search('   ')).toHaveLength(0);
  });

  it('stores episodic memory and resolves recent conversations', () => {
    const memory = new MemoryStore(engine.db);
    const firstId = memory.appendEpisodic({ conversation_id: 'conv-1', role: 'user', content: 'hello' });
    const secondId = memory.appendEpisodic({ conversation_id: 'conv-1', role: 'assistant', content: 'hi' });
    memory.appendEpisodic({ conversation_id: 'conv-2', role: 'user', content: 'other' });
    expect(firstId).toBeGreaterThan(0);
    expect(secondId).toBeGreaterThan(firstId);
    expect(memory.getConversation('conv-1')).toHaveLength(2);
    expect(memory.getActiveConversationIds(10).sort()).toEqual(['conv-1', 'conv-2']);
  });

  it('dedupes semantic facts and increments weight', () => {
    const memory = new MemoryStore(engine.db);
    const first = memory.extractAndStoreFact('The player prefers dark themes.');
    expect(first?.inserted).toBe(true);
    const dup = memory.extractAndStoreFact('the player prefers dark themes');
    expect(dup?.inserted).toBe(false);
    expect(dup?.id).toBe(first?.id);
    const rows = engine.db
      .prepare('SELECT weight FROM semantic_facts WHERE id = ?')
      .all(first!.id) as Array<{ weight: number }>;
    expect(Number(rows[0].weight)).toBe(2);
    expect(memory.retrieveFacts('dark themes', 5)[0].fact_text).toContain('dark themes');
  });

  it('logs usage, summarises it and upserts the monthly budget', () => {
    const tracker = new CostTracker(engine);
    tracker.setBudget({ enabled: true, monthly_limit_usd: 2 });
    expect(tracker.getBudget()).toEqual({ enabled: true, monthly_limit_usd: 2 });
    tracker.setBudget({ enabled: false, monthly_limit_usd: 5 });
    expect(tracker.getBudget()).toEqual({ enabled: false, monthly_limit_usd: 5 });

    const entry = {
      provider: 'openai',
      model: 'gpt-4o-mini',
      prompt_tokens: 10,
      completion_tokens: 5,
      total_tokens: 15,
      cost_usd: 0.002,
    };
    tracker.logUsage(entry);
    tracker.logUsage(entry);

    const summary = tracker.getUsageSummary();
    expect(summary.requests).toBe(2);
    expect(summary.total_tokens).toBe(30);
    expect(summary.total_cost_usd).toBeCloseTo(0.004, 6);

    const recent = tracker.getRecentLogs(5);
    expect(recent).toHaveLength(2);
    expect(recent[0]).toMatchObject({ provider: 'openai', model: 'gpt-4o-mini', total_tokens: 15 });

    const check = tracker.checkBudget();
    expect(check.total_spend).toBeCloseTo(0.004, 6);
    expect(check.allowed).toBe(true);

    const future = tracker.getUsageSummary(new Date(Date.now() + 60_000));
    expect(future.requests).toBe(0);
  });

  it('persists data across EngineDatabase instances (JSON snapshot on alasql)', () => {
    const projects = new ProjectRepository(engine.db);
    projects.createProject({ name: 'Durable', path: path.join(tmpDir, 'durable'), engineVersion: '4.7' });
    engine.close();
    closed = true;
    const reopened = new EngineDatabase(path.join(tmpDir, `${backend}.db`), { engine: backend });
    expect(new ProjectRepository(reopened.db).getAllProjects().map((p) => p.name)).toEqual(['Durable']);
    reopened.close();
    // Reopen once more so the second close cannot mask a lost write.
    const again = new EngineDatabase(path.join(tmpDir, `${backend}.db`), { engine: backend });
    expect(new ProjectRepository(again.db).getAllProjects()).toHaveLength(1);
    again.close();
  });
});

