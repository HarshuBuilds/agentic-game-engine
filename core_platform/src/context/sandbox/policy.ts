import path from 'node:path';

export interface PermissionPolicy {
  level: 1 | 2 | 3 | 4 | 5;
}

export type PathMode = 'read' | 'write';

export interface PolicyDecision {
  allowed: boolean;
  reason?: string;
}

const ALLOWED: PolicyDecision = { allowed: true };

export const L2_WRITE_SUBDIRS = ['src', 'assets/generated'];
export const L2_COMMAND_ALLOWLIST = ['engine run-tests', 'engine format-code'];
export const L3_COMMAND_ALLOWLIST = [
  'node',
  'npm test',
  'tsc',
  'godot --headless --check-only',
];

const DESTRUCTIVE_PATTERNS: RegExp[] = [
  /\brm\s+(-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r|--recursive)\b/i,
  /\bdel\s+\/s\b/i,
  /\bformat(\.com)?\s+[a-z]:/i,
  /\bmkfs\b/i,
  /\bshutdown\b/i,
];

export function deny(reason: string): PolicyDecision {
  return { allowed: false, reason };
}

function normalizeSpaces(s: string): string {
  return s.trim().replace(/\s+/g, ' ');
}

function matchesCommand(candidate: string, entry: string): boolean {
  const c = normalizeSpaces(candidate).toLowerCase();
  const e = normalizeSpaces(entry).toLowerCase();
  return c === e || c.startsWith(e + ' ');
}

function containsPath(rootAbs: string, targetAbs: string): boolean {
  const rel = path.relative(rootAbs, targetAbs);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export class PolicyEngine {
  readonly workspaceRoot: string;

  constructor(workspaceRoot: string) {
    this.workspaceRoot = path.resolve(workspaceRoot);
  }

  checkPath(policy: PermissionPolicy, absPath: string, mode: PathMode): PolicyDecision {
    if (policy.level === 5) return ALLOWED;
    const resolved = path.resolve(absPath);
    if (!containsPath(this.workspaceRoot, resolved)) {
      return deny('path escapes workspace root');
    }
    if (mode === 'read') return ALLOWED;
    if (policy.level === 1) return deny('policy level 1 is read-only');
    if (policy.level === 2) {
      const relPosix = path
        .relative(this.workspaceRoot, resolved)
        .split(path.sep)
        .join('/');
      for (const dir of L2_WRITE_SUBDIRS) {
        if (relPosix === dir || relPosix.startsWith(dir + '/')) return ALLOWED;
      }
      return deny(`level 2 writes restricted to ${L2_WRITE_SUBDIRS.join(', ')}`);
    }
    return ALLOWED;
  }

  checkCommand(policy: PermissionPolicy, cmd: string): PolicyDecision {
    if (policy.level === 5) return ALLOWED;
    if (DESTRUCTIVE_PATTERNS.some((re) => re.test(cmd))) {
      return deny('destructive command denied');
    }
    if (policy.level === 4) return ALLOWED;
    if (policy.level === 1) return deny('command execution disabled at level 1');
    const allowlist =
      policy.level === 2 ? L2_COMMAND_ALLOWLIST : L3_COMMAND_ALLOWLIST;
    for (const entry of allowlist) {
      if (matchesCommand(cmd, entry)) return ALLOWED;
    }
    return deny(`command not in level ${policy.level} allowlist`);
  }
}

export const UNRESTRICTED_POLICY: PermissionPolicy = { level: 5 };
