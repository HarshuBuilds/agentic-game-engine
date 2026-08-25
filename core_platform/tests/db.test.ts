import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EngineDatabase } from '../src/db/database.js';
import { PreferencesRepository } from '../src/db/preferences_repository.js';
import { ProjectRepository } from '../src/db/project_repository.js';

let tmpDir: string;
let engine: EngineDatabase;
let preferences: PreferencesRepository;
let projects: ProjectRepository;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'age-test-'));
  engine = new EngineDatabase(path.join(tmpDir, 'engine.db'));
  preferences = new PreferencesRepository(engine.db);
  projects = new ProjectRepository(engine.db);
});

afterEach(() => {
  engine.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('schema', () => {
  it('creates all required tables', () => {
    const tables = engine.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all() as Array<Record<string, unknown>>;
    const names = tables.map((row) => String(row.name));
    expect(names).toEqual(expect.arrayContaining(['user_preferences', 'projects', 'recent_files', 'templates']));
  });

  it('seeds the singleton user_preferences row with defaults', () => {
    const prefs = preferences.getPreferences();
    expect(prefs).toEqual({
      theme: 'dark',
      default_project_path: null,
      auto_save: true,
      telemetry_enabled: false,
    });
  });
});

describe('preferences repository', () => {
  it('persists updates and returns them typed', () => {
    const updated = preferences.updatePreferences({
      theme: 'light',
      default_project_path: path.join(tmpDir, 'workspace'),
      auto_save: false,
      telemetry_enabled: true,
    });
    expect(updated).toEqual({
      theme: 'light',
      default_project_path: path.join(tmpDir, 'workspace'),
      auto_save: false,
      telemetry_enabled: true,
    });
    expect(preferences.getPreferences()).toEqual(updated);
  });

  it('ignores empty patches', () => {
    const before = preferences.getPreferences();
    expect(preferences.updatePreferences({})).toEqual(before);
  });
});

describe('project repository', () => {
  it('creates a project and reads it back with a uuid id', () => {
    const created = projects.createProject({
      name: 'Alpha',
      path: path.join(tmpDir, 'alpha'),
      templateUsed: 'blank_2d',
      engineVersion: '4.3',
      description: 'first',
    });
    expect(created.project_id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(created.name).toBe('Alpha');
    expect(created.path).toBe(path.join(tmpDir, 'alpha'));
    expect(created.template_used).toBe('blank_2d');
    expect(created.engine_version).toBe('4.3');
    expect(created.description).toBe('first');
    expect(created.is_favorite).toBe(0);
    expect(created.created_at).toBeTruthy();
  });

  it('rejects duplicate project paths', () => {
    const sharedPath = path.join(tmpDir, 'dupe');
    projects.createProject({ name: 'One', path: sharedPath, engineVersion: '4.3' });
    expect(() =>
      projects.createProject({ name: 'Two', path: sharedPath, engineVersion: '4.3' })
    ).toThrow();
  });

  it('orders projects by last_accessed DESC and flags missing directories', () => {
    const existingDir = fs.mkdtempSync(path.join(tmpDir, 'real-'));
    const older = projects.createProject({ name: 'Older', path: existingDir, engineVersion: '4.3' });
    const newer = projects.createProject({ name: 'Newer', path: path.join(tmpDir, 'ghost'), engineVersion: '4.3' });
    engine.db
      .prepare("UPDATE projects SET last_accessed = '2030-01-01 00:00:00' WHERE project_id = ?")
      .run(newer.project_id);
    engine.db
      .prepare("UPDATE projects SET last_accessed = '2020-01-01 00:00:00' WHERE project_id = ?")
      .run(older.project_id);

    const all = projects.getAllProjects();
    expect(all.map((p) => p.name)).toEqual(['Newer', 'Older']);
    const byName = new Map(all.map((p) => [p.name, p]));
    expect(byName.get('Newer')?.is_missing).toBe(true);
    expect(byName.get('Older')?.is_missing).toBe(false);
  });

  it('updates mutable fields', () => {
    const created = projects.createProject({ name: 'Draft', path: path.join(tmpDir, 'draft'), engineVersion: '4.3' });
    const updated = projects.updateProject(created.project_id, {
      name: 'Renamed',
      description: 'now described',
      is_favorite: 1,
      engine_version: '4.4',
    });
    expect(updated).toMatchObject({
      project_id: created.project_id,
      name: 'Renamed',
      description: 'now described',
      is_favorite: 1,
      engine_version: '4.4',
    });
  });

  it('deletes records and cascades recent files via foreign keys', () => {
    const created = projects.createProject({ name: 'Doomed', path: path.join(tmpDir, 'doomed'), engineVersion: '4.3' });
    projects.recordRecentFile(created.project_id, 'res://scenes/main.tscn');
    projects.recordRecentFile(created.project_id, 'res://scripts/main.gd');

    expect(projects.getRecentFiles(created.project_id)).toHaveLength(2);
    projects.deleteProjectRecord(created.project_id);
    expect(projects.getProjectById(created.project_id)).toBeUndefined();
    expect(projects.getRecentFiles(created.project_id)).toHaveLength(0);
  });

  it('records recent files and returns newest first honoring limit', () => {
    const created = projects.createProject({ name: 'Recent', path: path.join(tmpDir, 'recent'), engineVersion: '4.3' });
    projects.recordRecentFile(created.project_id, 'res://a.tscn');
    projects.recordRecentFile(created.project_id, 'res://b.tscn');
    projects.recordRecentFile(created.project_id, 'res://c.tscn');
    engine.db
      .prepare("UPDATE recent_files SET opened_at = ? WHERE file_path = ? AND project_id = ?")
      .run('2020-01-01 00:00:01', 'res://a.tscn', created.project_id);
    engine.db
      .prepare("UPDATE recent_files SET opened_at = ? WHERE file_path = ? AND project_id = ?")
      .run('2020-01-01 00:00:02', 'res://b.tscn', created.project_id);
    engine.db
      .prepare("UPDATE recent_files SET opened_at = ? WHERE file_path = ? AND project_id = ?")
      .run('2020-01-01 00:00:03', 'res://c.tscn', created.project_id);

    const latestTwo = projects.getRecentFiles(created.project_id, 2);
    expect(latestTwo.map((f) => f.file_path)).toEqual(['res://c.tscn', 'res://b.tscn']);
    const all = projects.getRecentFiles(created.project_id);
    expect(all.map((f) => f.file_path)).toEqual(['res://c.tscn', 'res://b.tscn', 'res://a.tscn']);
  });
});
