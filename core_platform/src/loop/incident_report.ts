import * as fs from 'node:fs';
import * as path from 'node:path';

export interface TimelineEntry {
  phase: string;
  status: string;
  at_ms: number;
}

export interface IncidentInput {
  prompt: string;
  timeline: TimelineEntry[];
  logs: string[];
  patches: Array<{ file: string; hash: string }>;
}

export function writeIncident(projectRoot: string, input: IncidentInput): string {
  const dir = path.join(projectRoot, 'agentic_reports');
  fs.mkdirSync(dir, { recursive: true });
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const file = path.join(dir, `incident_${ts}.md`);
  const lines: string[] = [
    '# AGE Incident Report',
    '',
    `Generated: ${new Date().toISOString()}`,
    '',
    '## Prompt',
    input.prompt,
    '',
    '## Timeline',
    '| Phase | Status | t(ms) |',
    '|---|---|---|',
    ...input.timeline.map((t) => `| ${t.phase} | ${t.status} | ${t.at_ms} |`),
    '',
    '## Attempted Patches',
    ...(input.patches.length > 0
      ? input.patches.map((p) => `- ${p.file} (hash ${p.hash.slice(0, 12)})`)
      : ['(none)']),
    '',
    '## Final Logs',
    '```',
    ...input.logs.slice(-40),
    '```',
    '',
  ];
  fs.writeFileSync(file, lines.join('\n'), 'utf8');
  return file;
}
