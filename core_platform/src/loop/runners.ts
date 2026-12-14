import * as fs from 'node:fs';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { BuildRunner, GameRunner, BuildResult, GameRunResult } from './ports.js';

function walkGdFiles(root: string): string[] {
  const out: string[] = [];
  const stack = [root];
  while (stack.length > 0) {
    const dir = stack.pop() as string;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (['.git', 'node_modules', '.godot', '.agentic_engine_vcs'].includes(e.name)) continue;
        stack.push(full);
      } else if (e.name.endsWith('.gd')) {
        out.push(full);
      }
    }
  }
  return out;
}

function balanced(content: string): boolean {
  let parens = 0;
  let braces = 0;
  for (const ch of content) {
    if (ch === '(') parens++;
    else if (ch === ')') parens--;
    else if (ch === '{') braces++;
    else if (ch === '}') braces--;
  }
  return parens === 0 && braces === 0;
}

export class SimulatedBuildRunner implements BuildRunner {
  async build(projectRoot: string): Promise<BuildResult> {
    const start = Date.now();
    const files = walkGdFiles(projectRoot);
    const problems: string[] = [];
    let warnings = 0;
    for (const f of files) {
      const content = fs.readFileSync(f, 'utf8');
      if (!balanced(content)) problems.push(`${path.basename(f)}: unbalanced delimiters`);
      warnings += (content.match(/TODO/g) ?? []).length;
    }
    const errors = problems.length;
    const logs = errors > 0 ? `SIMULATED BUILD FAILED\n${problems.map((p) => `ERROR: ${p}`).join('\n')}` : 'SIMULATED BUILD OK';
    return { success: errors === 0, logs, warnings, errors, duration_ms: Date.now() - start };
  }
}

export class GodotBuildRunner implements BuildRunner {
  constructor(private bin: string) {}
  async build(projectRoot: string): Promise<BuildResult> {
    const start = Date.now();
    const res = spawnSync(this.bin, ['--headless', '--path', projectRoot, '--import'], {
      encoding: 'utf8',
      timeout: 120000,
      shell: false,
    });
    const logs = `${res.stdout ?? ''}${res.stderr ?? ''}`;
    // Count only project-level failures. The headless editor emits benign
    // internal ERROR lines on shutdown (no edited scene open, thread teardown)
    // that must not fail an otherwise clean --import.
    const errors =
      (logs.match(/SCRIPT ERROR/g) ?? []).length + (logs.match(/Parse Error/g) ?? []).length;
    const warnings = (logs.match(/WARNING/g) ?? []).length;
    return { success: res.status === 0 && errors === 0, logs, warnings, errors, duration_ms: Date.now() - start };
  }
}

export class HeadlessSimGameRunner implements GameRunner {
  async run(_projectRoot: string): Promise<GameRunResult> {
    return { exit_code: 0, logs: 'SIMULATED_RUN_OK', duration_ms: 5 };
  }
}

export class HeadlessGodotRunner implements GameRunner {
  constructor(private bin: string) {}
  async run(projectRoot: string): Promise<GameRunResult> {
    const start = Date.now();
    const res = spawnSync(this.bin, ['--headless', '--path', projectRoot, '--quit-after', '120'], {
      encoding: 'utf8',
      timeout: 60000,
      shell: false,
    });
    return { exit_code: res.status ?? 1, logs: `${res.stdout ?? ''}${res.stderr ?? ''}`, duration_ms: Date.now() - start };
  }
}
