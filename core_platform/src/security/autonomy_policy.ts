export type AutonomyMode = 'assisted' | 'balanced' | 'autonomous';

export interface PolicyConfig {
  mode: AutonomyMode;
  critical_files?: string[];
  unsafe_patterns?: string[];
}

export interface EffectivePolicy {
  mode: AutonomyMode;
  criticalFiles: string[];
  unsafePatterns: RegExp[];
  allowAllWrites: boolean;
}

export interface ReviewActionInput {
  toolId: string;
  targetPath?: string;
  command?: string;
}

export interface ReviewDecision {
  allowed: boolean;
  needsApproval: boolean;
  reason: string;
}

export const DEFAULT_CRITICAL_FILES: string[] = [
  'package.json',
  'package-lock.json',
  '.env',
  'Dockerfile',
  'docker-compose.yml',
  '.github/workflows/**',
];

export const DEFAULT_UNSAFE_PATTERNS: RegExp[] = [
  /npm\s+(install|i)\b/,
  /yarn\s+add\b/,
  /\brm\s+-rf\b/,
  /del\s+\/[sq]\s/i,
  /Remove-Item\b[^&|;]*-Recurse/i,
  /curl[^|;&]*\|\s*(ba)?sh\b/,
  /terraform\s+apply/,
  /git\s+push\b[^&|;]*--force/,
];

/** Tools that write to disk or execute processes — these are gated by the autonomy mode. */
export const WRITE_EXEC_TOOLS: ReadonlySet<string> = new Set([
  // filesystem writes
  'fs_write_file',
  'fs_delete',
  'fs_move',
  'fs_copy',
  // process execution / code
  'command_run',
  'script_run',
  // engine mutation
  'engine_set_property',
  'engine_spawn_scene_object',
  // remote/system side effects
  'asset_download_url',
  'custom_tool_register',
]);

/** Kept for callers/tests that only have the tool id. Treats known prefixes as writes. */
export function isWriteOrExecTool(toolId: string): boolean {
  if (WRITE_EXEC_TOOLS.has(toolId)) return true;
  return /^(fs_(write|delete|move|copy)|command_|asset_|custom_tool_)/.test(toolId);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function compilePattern(source: string): RegExp {
  try {
    return new RegExp(source);
  } catch {
    return new RegExp(escapeRegExp(source));
  }
}

function pickLayer<K extends keyof PolicyConfig>(
  layers: Array<Partial<PolicyConfig> | undefined>,
  key: K,
): Partial<PolicyConfig>[K] | undefined {
  for (const layer of layers) {
    if (!layer) continue;
    const value = layer[key];
    if (value !== undefined) return value;
  }
  return undefined;
}

export function loadPolicy(cascade: {
  global?: Partial<PolicyConfig>;
  project?: Partial<PolicyConfig>;
  role?: Partial<PolicyConfig>;
}): EffectivePolicy {
  const layers: Array<Partial<PolicyConfig> | undefined> = [cascade.role, cascade.project, cascade.global];
  const mode = pickLayer(layers, 'mode') ?? 'balanced';
  const criticalFiles = pickLayer(layers, 'critical_files');
  const unsafeRaw = pickLayer(layers, 'unsafe_patterns');
  return {
    mode,
    criticalFiles: criticalFiles ? [...criticalFiles] : [...DEFAULT_CRITICAL_FILES],
    unsafePatterns: unsafeRaw ? unsafeRaw.map(compilePattern) : [...DEFAULT_UNSAFE_PATTERNS],
    allowAllWrites: mode === 'autonomous',
  };
}

function globToRegExp(glob: string): RegExp {
  let out = '';
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        while (glob[i + 1] === '*') i++;
        out += '[\\s\\S]*';
      } else {
        out += '[^/]*';
      }
    } else if (ch === '?') {
      out += '[^/]';
    } else {
      out += escapeRegExp(ch);
    }
  }
  return new RegExp(`^${out}$`, 'i');
}

export function isCriticalPath(list: string[], targetPath: string): boolean {
  const normalized = targetPath.replace(/\\/g, '/');
  const lowered = normalized.toLowerCase();
  const base = lowered.slice(lowered.lastIndexOf('/') + 1);
  for (const rawEntry of list) {
    const entry = rawEntry.replace(/\\/g, '/');
    if (/[*?]/.test(entry)) {
      const matcher = globToRegExp(entry);
      if (matcher.test(normalized)) return true;
      let cut = normalized.indexOf('/');
      while (cut !== -1) {
        if (matcher.test(normalized.slice(cut + 1))) return true;
        cut = normalized.indexOf('/', cut + 1);
      }
      continue;
    }
    const loweredEntry = entry.toLowerCase();
    if (base === loweredEntry || lowered === loweredEntry) return true;
  }
  return false;
}

export function reviewAction(policy: EffectivePolicy, input: ReviewActionInput): ReviewDecision {
  const command = input.command ?? null;
  const unsafeMatch = command !== null ? policy.unsafePatterns.find((pattern) => pattern.test(command)) ?? null : null;

  if (policy.mode === 'autonomous' || policy.allowAllWrites) {
    // Autonomous mode still refuses the destructive patterns: "no prompts" must
    // not mean "no guardrails" (e.g. `rm -rf`, `curl | sh`, forced pushes).
    if (unsafeMatch && input.command !== null) {
      return {
        allowed: false,
        needsApproval: false,
        reason: `destructive command blocked even in autonomous mode: ${unsafeMatch.source}`,
      };
    }
    return {
      allowed: true,
      needsApproval: false,
      reason: 'autonomous mode permits action',
    };
  }

  if (!isWriteOrExecTool(input.toolId)) {
    return { allowed: true, needsApproval: false, reason: `read-only tool '${input.toolId}'` };
  }

  const criticalHit = input.targetPath !== undefined ? isCriticalPath(policy.criticalFiles, input.targetPath) : false;

  if (policy.mode === 'assisted') {
    return {
      allowed: true,
      needsApproval: true,
      reason: criticalHit
        ? `assisted mode: '${input.toolId}' touches critical file ${input.targetPath}`
        : `assisted mode: '${input.toolId}' requires human approval`,
    };
  }

  if (criticalHit) {
    return { allowed: true, needsApproval: true, reason: `action touches critical file: ${input.targetPath}` };
  }
  if (unsafeMatch) {
    return { allowed: true, needsApproval: true, reason: `command matches unsafe pattern: ${unsafeMatch.source}` };
  }
  return { allowed: true, needsApproval: false, reason: 'balanced mode: no risk indicators' };
}
