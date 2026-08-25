import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { ObservationReport } from './observer.js';

export interface PatchResult {
  file: string;
  new_content: string;
  hash: string;
}

export interface FileWithContent {
  path: string;
  content: string;
}

function sha256(s: string): string {
  return createHash('sha256').update(s).digest('hex');
}

function ruleFix(content: string): string | null {
  let changed = false;
  let out = content;

  if (/func\s+_eady\s*\(/.test(out)) {
    out = out.replace('_eady(', '_ready(');
    changed = true;
  }

  const lines = out.split(/\r?\n/);
  const fixedLines = lines.map((line) => {
    const t = line.trimEnd();
    if (
      /^(func|var|const|if|else|elif|for|while|class)\b/.test(t.trim()) &&
      !t.trim().endsWith(':') &&
      !t.includes('#')
    ) {
      changed = true;
      return t + ':';
    }
    return line;
  });
  out = fixedLines.join('\n');

  const openP = (out.match(/\(/g) ?? []).length;
  const closeP = (out.match(/\)/g) ?? []).length;
  if (openP > closeP) {
    out += ')'.repeat(openP - closeP);
    changed = true;
  }
  const openB = (out.match(/\{/g) ?? []).length;
  const closeB = (out.match(/\}/g) ?? []).length;
  if (openB > closeB) {
    out += '}'.repeat(openB - closeB);
    changed = true;
  }

  return changed ? out : null;
}

export class DebuggerAgent {
  localize(report: ObservationReport, files: FileWithContent[]): FileWithContent | null {
    const mentioned = new Map<string, number>();
    for (const issue of report.issues) {
      if (issue.file) mentioned.set(issue.file, (mentioned.get(issue.file) ?? 0) + 3);
    }
    for (const issue of report.issues) {
      for (const f of files) {
        const base = f.path.split(/[\\/]/).pop() as string;
        if (issue.message.includes(base)) {
          mentioned.set(f.path, (mentioned.get(f.path) ?? 0) + 2);
        }
      }
    }
    const ranked = [...mentioned.entries()].sort((a, b) => b[1] - a[1]);
    for (const [p] of ranked) {
      const hit = files.find((f) => f.path === p || f.path.endsWith(p));
      if (hit) return hit;
    }
    return files[0] ?? null;
  }

  fixOffline(file: string, content: string): PatchResult {
    const fixed = ruleFix(content);
    const new_content = fixed ?? content;
    return { file, new_content, hash: sha256(new_content) };
  }

  async remediate(report: ObservationReport, projectFiles: FileWithContent[]): Promise<PatchResult | null> {
    const target = this.localize(report, projectFiles);
    if (!target) return null;
    return this.fixOffline(target.path, target.content);
  }

  applyPatch(root: string, patch: PatchResult): void {
    fs.writeFileSync(path.join(root, patch.file), patch.new_content, 'utf8');
  }
}
