import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applySchema } from './schema.js';

function defaultDatabasePath(): string {
  if (process.platform === 'win32' && process.env.APPDATA) {
    return path.join(process.env.APPDATA, 'AgenticGameEngine', 'engine_core.db');
  }
  return path.join(os.homedir(), '.config', 'AgenticGameEngine', 'engine_core.db');
}

export class EngineDatabase {
  private database: DatabaseSync;

  constructor(dbPath?: string) {
    const resolvedPath = dbPath ? path.resolve(dbPath) : defaultDatabasePath();
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
    this.database = new DatabaseSync(resolvedPath);
    applySchema(this.database);
  }

  get db(): DatabaseSync {
    return this.database;
  }

  close(): void {
    this.database.close();
  }
}
