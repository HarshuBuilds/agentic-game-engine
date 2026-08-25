import type { BuildResult } from './ports.js';
import type { ObservationReport } from './observer.js';

export interface GateInput {
  build: BuildResult;
  observation: ObservationReport;
  testsPassed?: boolean;
}

export interface ChecklistItem {
  name: string;
  passed: boolean;
  skipped?: boolean;
  detail: string;
}

export interface GateResult {
  passed: boolean;
  checklist: ChecklistItem[];
}

export class QualityGateValidator {
  evaluate(input: GateInput, opts = { maxWarnings: 0 }): GateResult {
    const checklist: ChecklistItem[] = [
      {
        name: 'zero_build_errors',
        passed: input.build.errors === 0,
        detail: `${input.build.errors} build errors`,
      },
      {
        name: 'warnings_ok',
        passed: input.build.warnings <= opts.maxWarnings,
        detail: `${input.build.warnings} warnings (max ${opts.maxWarnings})`,
      },
      {
        name: 'runtime_clean',
        passed: input.observation.status === 'clean',
        detail: `${input.observation.issues.length} runtime issues`,
      },
    ];
    if (input.testsPassed !== undefined) {
      checklist.push({ name: 'gameplay_passed', passed: input.testsPassed, detail: `testsPassed=${input.testsPassed}` });
    }
    if (input.observation.metrics.fps_est !== undefined) {
      checklist.push({
        name: 'performance_ok',
        passed: input.observation.metrics.fps_est >= 30,
        detail: `fps_est=${input.observation.metrics.fps_est}`,
      });
    }
    return { passed: checklist.every((c) => c.passed), checklist };
  }
}
