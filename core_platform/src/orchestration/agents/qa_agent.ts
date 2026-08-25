import { BaseAgent } from './base_agent.js';
import type { TaskAssignmentPayload } from '../protocol.js';

export interface QaBug {
  file: string;
  issue: string;
}

export class QAFailedError extends Error {
  constructor(public readonly bugs: QaBug[]) {
    super(`QA failed with ${bugs.length} issue(s):\n${bugs.map((b) => `- ${b.file}: ${b.issue}`).join('\n')}`);
    this.name = 'QAFailedError';
  }
}

function stripGdNoise(content: string): string {
  return content
    .replace(/"(?:[^"\\\n]|\\.)*"/g, '""')
    .replace(/'(?:[^'\\\n]|\\.)*'/g, "''")
    .split('\n')
    .map((line) => line.replace(/#.*$/, ''))
    .join('\n');
}

export function lintGdScript(content: string): string[] {
  const issues: string[] = [];
  if (content.trim().length === 0) {
    issues.push('file is empty');
    return issues;
  }
  if (!/^extends\s+[\w.]+/m.test(content) && !/^class_name\s+\w+/m.test(content)) {
    issues.push('missing extends or class_name header');
  }
  const stripped = stripGdNoise(content);
  const pairs: Array<{ open: string; close: string; name: string }> = [
    { open: '{', close: '}', name: 'braces' },
    { open: '(', close: ')', name: 'parentheses' },
    { open: '[', close: ']', name: 'brackets' },
  ];
  for (const pair of pairs) {
    const opens = stripped.split(pair.open).length - 1;
    const closes = stripped.split(pair.close).length - 1;
    if (opens !== closes) {
      issues.push(`unbalanced ${pair.name} (${opens} open vs ${closes} close)`);
    }
  }
  const indented = content.split('\n').filter((line) => /^[ \t]+/.test(line));
  const hasTabs = indented.some((line) => line.startsWith('\t'));
  const hasSpaces = indented.some((line) => /^ {2,}/.test(line));
  if (hasTabs && hasSpaces) {
    issues.push('mixed tab and space indentation');
  }
  return issues;
}

export function lintJsonDocument(content: string): string[] {
  try {
    JSON.parse(content);
    return [];
  } catch (err) {
    return [`invalid JSON: ${err instanceof Error ? err.message : String(err)}`];
  }
}

const LINT_DIRS = ['scripts', 'design', 'assets'];

export class QAAgent extends BaseAgent {
  readonly role = 'qa_agent';

  protected async performTask(payload: TaskAssignmentPayload): Promise<string[]> {
    const files = await this.discoverFiles(payload);
    const bugs: QaBug[] = [];

    for (const file of files) {
      if (!/\.(gd|json)$/.test(file)) continue;
      const read = await this.runTool('fs_read_file', { path: file });
      if (!read.ok) {
        bugs.push({ file, issue: read.error?.message ?? 'unreadable file' });
        continue;
      }
      const content = extractText(read.output);
      if (content === null) {
        bugs.push({ file, issue: 'tool returned no content' });
        continue;
      }
      const issues = /\.gd$/.test(file) ? lintGdScript(content) : lintJsonDocument(content);
      for (const issue of issues) bugs.push({ file, issue });
    }

    const reportPath = 'reports/qa_report.md';
    await this.runToolOk('fs_write_file', { path: reportPath, content: renderReport(bugs, files) });

    if (bugs.length > 0) {
      throw new QAFailedError(bugs);
    }
    return [reportPath];
  }

  private async discoverFiles(payload: TaskAssignmentPayload): Promise<string[]> {
    const found = new Set<string>();
    for (const p of payload.context_paths ?? []) found.add(p.replace(/\\/g, '/'));
    for (const dir of LINT_DIRS) {
      const listing = await this.runTool('fs_list', { dir });
      if (!listing.ok) continue;
      const files = extractFiles(listing.output);
      for (const f of files) found.add(f.replace(/\\/g, '/'));
    }
    return [...found].sort();
  }
}

function extractText(output: unknown): string | null {
  if (typeof output === 'string') return output;
  if (output && typeof output === 'object' && 'content' in output) {
    const value = (output as Record<string, unknown>).content;
    if (typeof value === 'string') return value;
  }
  return null;
}

function extractFiles(output: unknown): string[] {
  if (Array.isArray(output)) return output.filter((f): f is string => typeof f === 'string');
  if (output && typeof output === 'object' && 'files' in output) {
    const value = (output as Record<string, unknown>).files;
    if (Array.isArray(value)) return value.filter((f): f is string => typeof f === 'string');
  }
  return [];
}

function renderReport(bugs: QaBug[], scanned: string[]): string {
  const lines = [
    '# QA Report',
    '',
    `Generated: ${new Date().toISOString()}`,
    `Scanned files: ${scanned.length}`,
    `Result: ${bugs.length === 0 ? 'PASS' : 'FAIL'}`,
    '',
    '| File | Status | Issues |',
    '| --- | --- | --- |',
  ];
  const bugMap = new Map<string, string[]>();
  for (const bug of bugs) {
    const list = bugMap.get(bug.file) ?? [];
    list.push(bug.issue);
    bugMap.set(bug.file, list);
  }
  for (const file of scanned) {
    const issues = bugMap.get(file);
    lines.push(`| ${file} | ${issues ? 'FAIL' : 'PASS'} | ${issues ? issues.join('; ') : '-'} |`);
  }
  if (bugs.length > 0) {
    lines.push('', '## Defects requiring fixes', '');
    for (const bug of bugs) lines.push(`- ${bug.file}: ${bug.issue}`);
    lines.push('');
  }
  lines.push('');
  return lines.join('\n');
}
