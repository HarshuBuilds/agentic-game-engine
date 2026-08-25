import type { DatabaseSync } from 'node:sqlite';

export interface UserPreferences {
  theme: string;
  default_project_path: string | null;
  auto_save: boolean;
  telemetry_enabled: boolean;
}

export interface PreferencesPatch {
  theme?: string;
  default_project_path?: string | null;
  auto_save?: boolean;
  telemetry_enabled?: boolean;
}

type SqlRow = Record<string, null | number | bigint | string | Uint8Array>;

export class PreferencesRepository {
  private database: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.database = db;
  }

  getPreferences(): UserPreferences {
    const row = this.database
      .prepare('SELECT theme, default_project_path, auto_save, telemetry_enabled FROM user_preferences WHERE id = 1')
      .get() as SqlRow | undefined;
    if (!row) {
      this.database.prepare('INSERT INTO user_preferences (id) VALUES (?)').run(1);
      return {
        theme: 'dark',
        default_project_path: null,
        auto_save: true,
        telemetry_enabled: false,
      };
    }
    return {
      theme: row.theme === null || row.theme === undefined ? 'dark' : String(row.theme),
      default_project_path:
        row.default_project_path === null || row.default_project_path === undefined
          ? null
          : String(row.default_project_path),
      auto_save: Number(row.auto_save ?? 1) === 1,
      telemetry_enabled: Number(row.telemetry_enabled ?? 0) === 1,
    };
  }

  updatePreferences(partial: PreferencesPatch): UserPreferences {
    const assignments: string[] = [];
    const values: (string | number | null)[] = [];
    if (partial.theme !== undefined) {
      assignments.push('theme = ?');
      values.push(String(partial.theme));
    }
    if (partial.default_project_path !== undefined) {
      assignments.push('default_project_path = ?');
      values.push(partial.default_project_path === null ? null : String(partial.default_project_path));
    }
    if (partial.auto_save !== undefined) {
      assignments.push('auto_save = ?');
      values.push(partial.auto_save ? 1 : 0);
    }
    if (partial.telemetry_enabled !== undefined) {
      assignments.push('telemetry_enabled = ?');
      values.push(partial.telemetry_enabled ? 1 : 0);
    }
    if (assignments.length > 0) {
      this.database
        .prepare(`UPDATE user_preferences SET ${assignments.join(', ')} WHERE id = 1`)
        .run(...values);
    }
    return this.getPreferences();
  }
}
