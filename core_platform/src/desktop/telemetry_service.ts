import * as fs from 'node:fs';
import * as path from 'node:path';
import { TelemetryAuditLog, scrubDeep } from '../security/privacy.js';

export class PrivacyControllerTelemetry {
  privacyMode = false;
  autonomyMode: 'assisted' | 'balanced' | 'autonomous' = 'balanced';

  constructor(dataDir: string) {
    const statePath = path.join(dataDir, 'age_state.json');
    try {
      const raw = JSON.parse(fs.readFileSync(statePath, 'utf8')) as {
        privacyMode?: boolean;
        autonomyMode?: 'assisted' | 'balanced' | 'autonomous';
      };
      this.privacyMode = raw.privacyMode ?? false;
      this.autonomyMode = raw.autonomyMode ?? 'balanced';
    } catch {
      // first run
    }
    this.statePath = statePath;
    fs.mkdirSync(path.join(dataDir, 'logs'), { recursive: true });
    this.auditLog = new TelemetryAuditLog(path.join(dataDir, 'logs', 'telemetry_audit.log'));
  }

  private statePath: string;
  private auditLog: TelemetryAuditLog;

  private persist(): void {
    fs.writeFileSync(
      this.statePath,
      JSON.stringify({ privacyMode: this.privacyMode, autonomyMode: this.autonomyMode }, null, 2),
      'utf8'
    );
  }

  setPrivacyMode(enabled: boolean): void {
    this.privacyMode = enabled;
    this.persist();
    this.audit('privacy_mode_changed', { enabled });
  }

  setAutonomyMode(mode: 'assisted' | 'balanced' | 'autonomous'): void {
    this.autonomyMode = mode;
    this.persist();
    this.audit('autonomy_mode_changed', { mode });
  }

  guardModel(provider: string, baseUrl?: string): void {
    if (!this.privacyMode) return;
    if (provider === 'ollama') return;
    const err = new Error(`Privacy mode blocks cloud provider '${provider}'`);
    err.name = 'PrivacyViolationError';
    void baseUrl;
    throw err;
  }

  audit(event: string, payload: unknown): void {
    this.auditLog.append(event, scrubDeep(payload, process.cwd()));
  }

  readAudit(n: number): unknown[] {
    return this.auditLog.readRecent(n);
  }
}
