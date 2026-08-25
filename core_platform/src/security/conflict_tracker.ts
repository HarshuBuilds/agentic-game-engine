import { createHash } from 'node:crypto';
import fs from 'node:fs';

export interface TrackedRead {
  taskId: string;
  filePath: string;
  sha256: string;
  mtimeMs: number;
  content: string;
}

export interface ConflictCheckResult {
  conflict: boolean;
  currentDiskContent?: string;
}

interface EditRange {
  start: number;
  end: number;
  lines: string[];
}

interface DiffOp {
  type: 'same' | 'del' | 'add';
  text: string;
  aIndex: number;
  bIndex: number;
}

function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function diffOps(a: string[], b: string[]): DiffOp[] {
  const m = a.length;
  const n = b.length;
  const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const ops: DiffOp[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      ops.push({ type: 'same', text: a[i], aIndex: i, bIndex: j });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: 'del', text: a[i], aIndex: i, bIndex: j });
      i++;
    } else {
      ops.push({ type: 'add', text: b[j], aIndex: i, bIndex: j });
      j++;
    }
  }
  while (i < m) {
    ops.push({ type: 'del', text: a[i], aIndex: i, bIndex: j });
    i++;
  }
  while (j < n) {
    ops.push({ type: 'add', text: b[j], aIndex: i, bIndex: j });
    j++;
  }
  return ops;
}

export function lineDiff(aText: string, bText: string): string {
  const ops = diffOps(aText.split('\n'), bText.split('\n'));
  const hunks: DiffOp[][] = [];
  let current: DiffOp[] | null = null;
  for (const op of ops) {
    if (op.type === 'same') {
      current = null;
      continue;
    }
    if (current === null) {
      current = [];
      hunks.push(current);
    }
    current.push(op);
  }
  return hunks
    .map((hunk) => {
      const dels = hunk.filter((op) => op.type === 'del');
      const adds = hunk.filter((op) => op.type === 'add');
      const first = hunk[0];
      const oldStart = dels.length > 0 ? first.aIndex + 1 : first.aIndex;
      const newStart = adds.length > 0 ? first.bIndex + 1 : first.bIndex;
      const header = `@@ -${oldStart},${dels.length} +${newStart},${adds.length} @@`;
      const body = hunk.map((op) => `${op.type === 'del' ? '-' : '+'}${op.text}`);
      return [header, ...body].join('\n');
    })
    .join('\n');
}

function changedRanges(base: string[], mod: string[]): EditRange[] {
  const ops = diffOps(base, mod);
  const ranges: EditRange[] = [];
  let current: EditRange | null = null;
  for (const op of ops) {
    if (op.type === 'same') {
      if (current !== null) {
        ranges.push(current);
        current = null;
      }
      continue;
    }
    if (current === null) {
      current = { start: op.aIndex, end: op.aIndex, lines: [] };
    }
    if (op.type === 'del') {
      current.end = op.aIndex + 1;
    } else {
      current.lines.push(op.text);
    }
  }
  if (current !== null) ranges.push(current);
  return ranges;
}

export function tryAutoMerge(theirsContent: string, mineContent: string, baseContent: string): string | null {
  const base = baseContent.split('\n');
  const theirs = changedRanges(base, theirsContent.split('\n'));
  const mine = changedRanges(base, mineContent.split('\n'));
  for (const t of theirs) {
    for (const m of mine) {
      if (t.start < m.end && m.start < t.end) return null;
    }
  }
  const ordered = [...theirs, ...mine].sort((x, y) => x.start - y.start || x.end - y.end);
  const out: string[] = [];
  let cursor = 0;
  for (const range of ordered) {
    while (cursor < range.start && cursor < base.length) {
      out.push(base[cursor]);
      cursor++;
    }
    out.push(...range.lines);
    if (range.end > cursor) cursor = range.end;
  }
  while (cursor < base.length) {
    out.push(base[cursor]);
    cursor++;
  }
  return out.join('\n');
}

export class FileConflictTracker {
  private readonly tracked: Map<string, TrackedRead> = new Map();

  private static key(taskId: string, filePath: string): string {
    return `${taskId}::${filePath}`;
  }

  trackRead(taskId: string, filePath: string, content: string): TrackedRead {
    let mtimeMs = Date.now();
    try {
      mtimeMs = fs.statSync(filePath).mtimeMs;
    } catch {
      mtimeMs = Date.now();
    }
    const entry: TrackedRead = {
      taskId,
      filePath,
      sha256: sha256Hex(content),
      mtimeMs,
      content,
    };
    this.tracked.set(FileConflictTracker.key(taskId, filePath), entry);
    return entry;
  }

  getTracked(taskId: string, filePath: string): TrackedRead | undefined {
    return this.tracked.get(FileConflictTracker.key(taskId, filePath));
  }

  forgetTask(taskId: string): void {
    for (const key of [...this.tracked.keys()]) {
      if (key.startsWith(`${taskId}::`)) this.tracked.delete(key);
    }
  }

  checkBeforeWrite(taskId: string, filePath: string, newContent: string): ConflictCheckResult {
    void newContent;
    const entry = this.tracked.get(FileConflictTracker.key(taskId, filePath));
    if (!entry) return { conflict: false };
    let diskText: string | null = null;
    try {
      diskText = fs.readFileSync(filePath, 'utf8');
    } catch {
      diskText = null;
    }
    if (diskText === null) return { conflict: true };
    if (sha256Hex(diskText) !== entry.sha256) {
      return { conflict: true, currentDiskContent: diskText };
    }
    return { conflict: false };
  }
}
