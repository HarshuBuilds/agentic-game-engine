export interface Issue {
  kind: 'exception' | 'warning' | 'fps' | 'memory' | 'visual';
  severity: 'low' | 'medium' | 'high';
  file?: string;
  line?: number;
  message: string;
}

export interface ObservationReport {
  status: 'clean' | 'issues';
  issues: Issue[];
  metrics: { fps_est?: number; memory_mb?: number };
}

export class TelemetryAggregator {
  analyze(logs: string): ObservationReport {
    const issues: Issue[] = [];
    const lines = logs.split(/\r?\n/);
    lines.forEach((line, idx) => {
      const errMatch = line.match(/SCRIPT ERROR:\s*(.*)/);
      if (errMatch) {
        issues.push({ kind: 'exception', severity: 'high', message: errMatch[1] || line.trim(), line: idx + 1 });
        return;
      }
      const atLine = line.match(/at line (\d+)/);
      if (atLine && issues.length > 0 && issues[issues.length - 1].kind === 'exception') {
        issues[issues.length - 1].line = parseInt(atLine[1], 10);
        return;
      }
      if (/ERROR/.test(line)) {
        issues.push({ kind: 'exception', severity: 'high', message: line.trim(), line: idx + 1 });
      }
      // Plain WARNINGs (e.g. the engine's benign "ObjectDB instances leaked at
      // exit") are intentionally not issues: they are unfixable by the loop
      // and previously caused endless identical-patch fix cycles.
    });
    const fpsMatches = [...logs.matchAll(/FPS:\s*(\d+(?:\.\d+)?)/gi)];
    const fpsValues = fpsMatches.map((m) => parseFloat(m[1]));
    const fps_est = fpsValues.length > 0 ? Math.min(...fpsValues) : undefined;
    const memMatches = [...logs.matchAll(/(\d+(?:\.\d+)?)\s*MB/gi)];
    const memory_mb = memMatches.length > 0 ? Math.max(...memMatches.map((m) => parseFloat(m[1]))) : undefined;
    return {
      status: issues.length > 0 ? 'issues' : 'clean',
      issues,
      metrics: { fps_est, memory_mb },
    };
  }
}
