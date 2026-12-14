import type { DbHandle } from './database.js';
import { existsSync } from 'node:fs';
import { v4 as uuidv4 } from 'uuid';

export interface ProjectRow {
  project_id: string;
  name: string;
  description: string | null;
  path: string;
  template_used: string | null;
  engine_version: string;
  created_at: string | null;
  last_accessed: string | null;
  thumbnail_path: string | null;
  is_favorite: number;
}

export interface ProjectWithStatus extends ProjectRow {
  is_missing: boolean;
}

export interface CreateProjectInput {
  name: string;
  path: string;
  templateUsed?: string | null;
  engineVersion: string;
  description?: string | null;
}

export interface ProjectPatch {
  name?: string;
  description?: string | null;
  is_favorite?: number | boolean;
  engine_version?: string;
}

export interface RecentFileRow {
  id: number;
  project_id: string;
  file_path: string;
  opened_at: string | null;
}

type SqlRow = Record<string, null | number | bigint | string | Uint8Array>;

const PROJECT_COLUMNS =
  'project_id, name, description, path, template_used, engine_version, created_at, last_accessed, thumbnail_path, is_favorite';

function mapProjectRow(row: SqlRow | undefined): ProjectRow | undefined {
  if (!row) return undefined;
  return {
    project_id: String(row.project_id),
    name: String(row.name),
    description: row.description === null || row.description === undefined ? null : String(row.description),
    path: String(row.path),
    template_used:
      row.template_used === null || row.template_used === undefined ? null : String(row.template_used),
    engine_version: String(row.engine_version),
    created_at: row.created_at === null || row.created_at === undefined ? null : String(row.created_at),
    last_accessed:
      row.last_accessed === null || row.last_accessed === undefined ? null : String(row.last_accessed),
    thumbnail_path:
      row.thumbnail_path === null || row.thumbnail_path === undefined ? null : String(row.thumbnail_path),
    is_favorite: Number(row.is_favorite ?? 0),
  };
}

export class ProjectRepository {
  private database: DbHandle;

  constructor(db: DbHandle) {
    this.database = db;
  }

  createProject(input: CreateProjectInput): ProjectRow {
    const projectId = uuidv4();
    this.database
      .prepare(
        `INSERT INTO projects (${PROJECT_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, NULL, 0)`
      )
      .run(
        projectId,
        input.name,
        input.description ?? null,
        input.path,
        input.templateUsed ?? null,
        input.engineVersion
      );
    const row = this.database
      .prepare(`SELECT ${PROJECT_COLUMNS} FROM projects WHERE project_id = ?`)
      .get(projectId) as SqlRow | undefined;
    const mapped = mapProjectRow(row);
    if (!mapped) throw new Error(`Failed to read back created project ${projectId}`);
    return mapped;
  }

  getProjectById(projectId: string): ProjectRow | undefined {
    const row = this.database
      .prepare(`SELECT ${PROJECT_COLUMNS} FROM projects WHERE project_id = ?`)
      .get(projectId) as SqlRow | undefined;
    return mapProjectRow(row);
  }

  getAllProjects(): ProjectWithStatus[] {
    const rows = this.database
      .prepare(`SELECT ${PROJECT_COLUMNS} FROM projects ORDER BY last_accessed DESC`)
      .all() as SqlRow[];
    return rows.flatMap((row) => {
      const mapped = mapProjectRow(row);
      if (!mapped) return [];
      return [{ ...mapped, is_missing: !existsSync(mapped.path) }];
    });
  }

  updateProject(projectId: string, patch: ProjectPatch): ProjectRow | undefined {
    const assignments: string[] = [];
    const values: (string | number | null)[] = [];
    if (patch.name !== undefined) {
      assignments.push('name = ?');
      values.push(String(patch.name));
    }
    if (patch.description !== undefined) {
      assignments.push('description = ?');
      values.push(patch.description === null ? null : String(patch.description));
    }
    if (patch.is_favorite !== undefined) {
      assignments.push('is_favorite = ?');
      values.push(patch.is_favorite ? 1 : 0);
    }
    if (patch.engine_version !== undefined) {
      assignments.push('engine_version = ?');
      values.push(String(patch.engine_version));
    }
    if (assignments.length > 0) {
      this.database
        .prepare(`UPDATE projects SET ${assignments.join(', ')} WHERE project_id = ?`)
        .run(...values, projectId);
    }
    return this.getProjectById(projectId);
  }

  touchProject(projectId: string): boolean {
    // `CURRENT_TIMESTAMP` (bare keyword) works on both engines; the function
    // form `CURRENT_TIMESTAMP()` is SQLite-only and is avoided on purpose.
    const result = this.database
      .prepare('UPDATE projects SET last_accessed = CURRENT_TIMESTAMP WHERE project_id = ?')
      .run(projectId);
    return Number(result.changes ?? 0) > 0;
  }

  deleteProjectRecord(projectId: string): void {
    // Explicit cascade: the schema cannot declare `ON DELETE CASCADE` because
    // the alasql fallback parser rejects it, so recent files are removed here.
    this.database.prepare('DELETE FROM recent_files WHERE project_id = ?').run(projectId);
    this.database.prepare('DELETE FROM projects WHERE project_id = ?').run(projectId);
  }

  recordRecentFile(projectId: string, filePath: string): RecentFileRow {
    this.database
      .prepare('INSERT INTO recent_files (project_id, file_path) VALUES (?, ?)')
      .run(projectId, filePath);
    const row = this.database
      .prepare('SELECT id, project_id, file_path, opened_at FROM recent_files WHERE project_id = ? ORDER BY id DESC LIMIT 1')
      .get(projectId) as SqlRow | undefined;
    if (!row) throw new Error(`Failed to read back recent file for ${projectId}`);
    return {
      id: Number(row.id),
      project_id: String(row.project_id),
      file_path: String(row.file_path),
      opened_at: row.opened_at === null || row.opened_at === undefined ? null : String(row.opened_at),
    };
  }

  getRecentFiles(projectId: string, limit = 10): RecentFileRow[] {
    const rows = this.database
      .prepare(
        'SELECT id, project_id, file_path, opened_at FROM recent_files WHERE project_id = ? ORDER BY opened_at DESC, id DESC LIMIT ?'
      )
      .all(projectId, limit) as SqlRow[];
    return rows.map((row) => ({
      id: Number(row.id),
      project_id: String(row.project_id),
      file_path: String(row.file_path),
      opened_at: row.opened_at === null || row.opened_at === undefined ? null : String(row.opened_at),
    }));
  }
}
