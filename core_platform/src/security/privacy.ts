import fs from 'node:fs';
import path from 'node:path';

export const BLOCKED_HOSTS: readonly string[] = [
  'api.openai.com',
  'api.anthropic.com',
  'generativelanguage.googleapis.com',
];

export class PrivacyViolationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PrivacyViolationError';
  }
}

export interface ProviderRequest {
  provider: string;
  model?: string;
  baseUrl?: string;
}

export function enforcePrivacy(request: ProviderRequest, privacyMode: boolean): void {
  if (!privacyMode) return;
  if (request.provider !== 'ollama') {
    throw new PrivacyViolationError(
      `provider '${request.provider}' is blocked while privacy mode is enabled`,
    );
  }
  const base = request.baseUrl ?? '';
  const hit = BLOCKED_HOSTS.find((host) => base.includes(host));
  if (hit !== undefined) {
    throw new PrivacyViolationError(`baseUrl points at blocked host '${hit}'`);
  }
}

const IPV4_PATTERN = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
const IPV6_PATTERN = /\b(?:[0-9A-Fa-f]{1,4}:){4,7}[0-9A-Fa-f]{1,4}\b|(?<![0-9A-Fa-f:])::1(?![0-9A-Fa-f:])/g;
const KEY_PATTERN = /sk-[A-Za-z0-9]{20,}|gsk_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{30,}/g;
const DROP_KEY_PATTERN = /^(messages|content|code|prompt)$/;

function scrubText(text: string, projectRoot: string): string {
  let out = text.replace(KEY_PATTERN, '[REDACTED_KEY]');
  out = out.replace(IPV4_PATTERN, '[REDACTED_IP]');
  out = out.replace(IPV6_PATTERN, '[REDACTED_IP]');
  if (projectRoot.length > 0) {
    out = out.split(projectRoot).join('<project_root>');
    const posixForm = projectRoot.replace(/\\/g, '/');
    if (posixForm !== projectRoot) {
      out = out.split(posixForm).join('<project_root>');
    }
  }
  return out;
}

function scrubValue(value: unknown, projectRoot: string, seen: Set<object>): unknown {
  if (typeof value === 'string') return scrubText(value, projectRoot);
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return '[circular]';
  seen.add(value);
  if (Array.isArray(value)) {
    const mapped = value.map((item) => scrubValue(item, projectRoot, seen));
    seen.delete(value);
    return mapped;
  }
  if (value instanceof Date) {
    seen.delete(value);
    return new Date(value.getTime());
  }
  const source = value as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(source)) {
    if (DROP_KEY_PATTERN.test(key)) continue;
    result[key] = scrubValue(val, projectRoot, seen);
  }
  seen.delete(value);
  return result;
}

export function scrubDeep<T>(payload: T, projectRoot: string): T {
  return scrubValue(payload, projectRoot, new Set()) as T;
}

export interface AuditEntry {
  ts: string;
  event: string;
  payload: unknown;
}

export class TelemetryAuditLog {
  private readonly filePath: string;

  constructor(filePath: string) {
    this.filePath = filePath;
  }

  get logPath(): string {
    return this.filePath;
  }

  append(event: string, payload: unknown): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const line = JSON.stringify({ ts: new Date().toISOString(), event, payload }) + '\n';
    fs.appendFileSync(this.filePath, line, 'utf8');
  }

  readRecent(n: number): AuditEntry[] {
    let raw: string;
    try {
      raw = fs.readFileSync(this.filePath, 'utf8');
    } catch {
      return [];
    }
    const lines = raw.split('\n').filter((line) => line.trim().length > 0);
    return lines.slice(-Math.max(0, n)).map((line) => JSON.parse(line) as AuditEntry);
  }
}
