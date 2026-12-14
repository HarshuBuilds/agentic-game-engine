import type { DbHandle } from './database.js';

/**
 * Portable schema. Two SQLite-isms are deliberately avoided because the alasql
 * fallback (packaged Electron without FTS5 SQLite) cannot parse them â€” the
 * whole statement was thrown away, so `recent_files` simply never existed:
 *  - `REFERENCES â€¦ ON DELETE CASCADE`: alasql's parser rejects `ON DELETE`
 *    (cascade is applied by `ProjectRepository.deleteProjectRecord` instead).
 *  - `CHECK (id = 1)` on the preferences singleton row is kept (alasql parses
 *    it) but callers never rely on it.
 */
export function applySchema(db: DbHandle): void {
  db.exec('PRAGMA journal_mode=WAL;');
  db.exec('PRAGMA foreign_keys=ON;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_preferences (
      id INTEGER PRIMARY KEY CHECK(id=1),
      theme TEXT DEFAULT 'dark',
      default_project_path TEXT,
      auto_save INTEGER DEFAULT 1,
      telemetry_enabled INTEGER DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS projects (
      project_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT,
      path TEXT NOT NULL UNIQUE,
      template_used TEXT,
      engine_version TEXT NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      last_accessed TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      thumbnail_path TEXT,
      is_favorite INTEGER DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS recent_files (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id TEXT NOT NULL,
      file_path TEXT NOT NULL,
      opened_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS templates (
      template_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT,
      category TEXT,
      local_archive_path TEXT,
      version TEXT,
      installed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);
  const seeded = db.prepare('SELECT id FROM user_preferences WHERE id = 1').get();
  if (!seeded) {
    db.prepare('INSERT INTO user_preferences (id) VALUES (?)').run(1);
  }
}
