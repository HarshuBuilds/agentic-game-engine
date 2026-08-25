import { spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export interface CancelSummary {
  killed: number;
  forced: number;
}

export interface SnapshotEntry {
  stored: string;
  original: string;
  mtimeMs: number;
  size: number;
}

interface TaskRecord {
  children: ChildProcess[];
  snapshotDir: string | null;
  snapshots: SnapshotEntry[];
  tempFiles: string[];
}

const SNAPSHOT_DIR_NAME = '.agentic_snapshots';
const MANIFEST_NAME = 'manifest.json';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isAlive(child: ChildProcess): boolean {
  return child.exitCode === null && child.signalCode === null;
}

function emptyRecord(): TaskRecord {
  return { children: [], snapshotDir: null, snapshots: [], tempFiles: [] };
}

function readManifest(dir: string): SnapshotEntry[] | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, MANIFEST_NAME), 'utf8')) as SnapshotEntry[];
  } catch {
    return null;
  }
}

export class TaskCancellationManager {
  private readonly registry: Map<string, TaskRecord> = new Map();

  private record(taskId: string): TaskRecord {
    let rec = this.registry.get(taskId);
    if (!rec) {
      rec = emptyRecord();
      this.registry.set(taskId, rec);
    }
    return rec;
  }

  register(taskId: string, children: ChildProcess[] = []): void {
    const rec = this.record(taskId);
    rec.children.push(...children);
  }

  addTempFiles(taskId: string, files: string[]): void {
    const rec = this.record(taskId);
    rec.tempFiles.push(...files);
  }

  snapshotBefore(taskId: string, root: string, files: string[]): number {
    const rec = this.record(taskId);
    const dir = path.join(root, SNAPSHOT_DIR_NAME, taskId);
    fs.mkdirSync(dir, { recursive: true });
    const entries: SnapshotEntry[] = [];
    for (let index = 0; index < files.length; index++) {
      const original = files[index];
      let stats: fs.Stats;
      try {
        stats = fs.statSync(original);
      } catch {
        continue;
      }
      if (!stats.isFile()) continue;
      const stored = `${index}__${path.basename(original)}`;
      fs.copyFileSync(original, path.join(dir, stored));
      entries.push({
        stored,
        original: path.resolve(original),
        mtimeMs: stats.mtimeMs,
        size: stats.size,
      });
    }
    fs.writeFileSync(path.join(dir, MANIFEST_NAME), JSON.stringify(entries, null, 2), 'utf8');
    rec.snapshotDir = dir;
    rec.snapshots = entries;
    return entries.length;
  }

  rollback(taskId: string, root: string): number {
    const rec = this.registry.get(taskId);
    const dir = rec?.snapshotDir ?? path.join(root, SNAPSHOT_DIR_NAME, taskId);
    const entries = rec?.snapshots ?? readManifest(dir) ?? [];
    let restored = 0;
    for (const entry of entries) {
      let currentMtimeMs: number | null = null;
      let currentSize: number | null = null;
      try {
        const stats = fs.statSync(entry.original);
        currentMtimeMs = stats.mtimeMs;
        currentSize = stats.size;
      } catch {
        currentMtimeMs = null;
        currentSize = null;
      }
      if (
        currentMtimeMs !== null &&
        currentSize === entry.size &&
        currentMtimeMs <= entry.mtimeMs
      ) {
        continue;
      }
      let bytes: Buffer;
      try {
        bytes = fs.readFileSync(path.join(dir, entry.stored));
      } catch {
        continue;
      }
      fs.mkdirSync(path.dirname(entry.original), { recursive: true });
      fs.writeFileSync(entry.original, bytes);
      restored++;
    }
    fs.rmSync(dir, { recursive: true, force: true });
    if (rec) {
      rec.snapshotDir = null;
      rec.snapshots = [];
    }
    return restored;
  }

  async cancel(taskId: string): Promise<CancelSummary> {
    const rec = this.registry.get(taskId) ?? emptyRecord();
    for (const child of rec.children) {
      if (!isAlive(child)) continue;
      try {
        child.kill();
      } catch {
        continue;
      }
    }
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && rec.children.some(isAlive)) {
      await sleep(250);
    }
    let forced = 0;
    for (const child of rec.children) {
      if (!isAlive(child)) continue;
      forced++;
      if (process.platform === 'win32' && typeof child.pid === 'number') {
        spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      } else {
        try {
          child.kill('SIGKILL');
        } catch {
          continue;
        }
      }
    }
    const hardDeadline = Date.now() + 2000;
    while (Date.now() < hardDeadline && rec.children.some(isAlive)) {
      await sleep(100);
    }
    const killed = rec.children.filter((child) => !isAlive(child)).length;
    this.registry.delete(taskId);
    return { killed, forced };
  }

  cleanupTemp(taskId: string, list?: string[]): number {
    const rec = this.registry.get(taskId);
    const targets = list ?? rec?.tempFiles ?? [];
    let removed = 0;
    for (const file of targets) {
      try {
        fs.unlinkSync(file);
        removed++;
      } catch {
        removed += 0;
      }
    }
    if (rec && list === undefined) rec.tempFiles = [];
    return removed;
  }

  finalizeTranscript(transcriptPath: string, status: string, lastStep: string): void {
    fs.mkdirSync(path.dirname(transcriptPath), { recursive: true });
    const line = JSON.stringify({ ts: new Date().toISOString(), event: 'task_finalized', status, lastStep }) + '\n';
    fs.appendFileSync(transcriptPath, line, 'utf8');
  }
}
