import fs from 'node:fs';
import path from 'node:path';

export type WatchOp = 'CREATE' | 'UPDATE' | 'DELETE';

export interface FileChangeEvent {
  op: WatchOp;
  path: string;
}

export interface WorkspaceWatcherOptions {
  debounceMs?: number;
  extensions?: string[];
  ignoredDirs?: string[];
}

export const DEFAULT_WATCHED_EXTENSIONS = [
  '.gd',
  '.ts',
  '.js',
  '.py',
  '.md',
  '.json',
  '.tscn',
  '.godot',
  '.yaml',
  '.yml',
];

const DEFAULT_IGNORED_DIRS = ['node_modules', '.git', '.godot', 'dist', 'dist-ui'];

export class WorkspaceWatcher {
  readonly root: string;
  private readonly debounceMs: number;
  private readonly extensions: Set<string>;
  private readonly ignoredDirs: Set<string>;
  private watcher: fs.FSWatcher | null = null;
  private timer: NodeJS.Timeout | null = null;
  private pending = new Map<string, FileChangeEvent>();
  private readonly seenPaths = new Set<string>();
  private readonly listeners = new Set<(batch: FileChangeEvent[]) => void>();
  private running = false;

  constructor(root: string, options: WorkspaceWatcherOptions = {}) {
    this.root = path.resolve(root);
    this.debounceMs = options.debounceMs ?? 500;
    this.extensions = new Set(options.extensions ?? DEFAULT_WATCHED_EXTENSIONS);
    this.ignoredDirs = new Set(options.ignoredDirs ?? DEFAULT_IGNORED_DIRS);
  }

  onChange(fn: (batch: FileChangeEvent[]) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  start(): void {
    if (this.running) return;
    if (!fs.existsSync(this.root)) throw new Error(`watch root does not exist: ${this.root}`);
    this.running = true;
    try {
      this.watcher = fs.watch(this.root, { recursive: true }, (event, filename) => {
        this.handle(event, filename);
      });
      this.watcher.on('error', () => this.stop());
    } catch (err) {
      this.running = false;
      throw err;
    }
  }

  stop(): void {
    if (!this.running && !this.watcher) return;
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.watcher) {
      try {
        this.watcher.close();
      } catch {
        // already closed
      }
      this.watcher = null;
    }
    this.flush();
  }

  isRunning(): boolean {
    return this.running;
  }

  private handle(event: string, filename: string | Buffer | null): void {
    if (!filename || typeof filename !== 'string') return;
    const relPosix = filename.split(path.sep).join('/');
    if (!this.relevant(relPosix)) return;

    let op: WatchOp;
    if (fs.existsSync(path.join(this.root, filename))) {
      op = this.seenPaths.has(relPosix) || event === 'change' ? 'UPDATE' : 'CREATE';
    } else {
      op = 'DELETE';
    }
    this.mergeEvent({ op, path: relPosix });
    this.armTimer();
  }

  private mergeEvent(evt: FileChangeEvent): void {
    const rank = (op: WatchOp): number => (op === 'DELETE' ? 3 : op === 'CREATE' ? 2 : 1);
    const existing = this.pending.get(evt.path);
    if (!existing || rank(evt.op) > rank(existing.op)) {
      this.pending.set(evt.path, evt);
    }
  }

  private relevant(relPosix: string): boolean {
    const segments = relPosix.split('/');
    for (const seg of segments.slice(0, -1)) {
      if (this.ignoredDirs.has(seg)) return false;
    }
    const ext = path.posix.extname(relPosix).toLowerCase();
    return this.extensions.has(ext);
  }

  private armTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.flush();
    }, this.debounceMs);
  }

  private flush(): void {
    if (this.pending.size === 0) return;
    const batch = [...this.pending.values()].sort((a, b) => a.path.localeCompare(b.path));
    this.pending = new Map();
    for (const evt of batch) {
      if (evt.op === 'DELETE') this.seenPaths.delete(evt.path);
      else this.seenPaths.add(evt.path);
    }
    for (const fn of this.listeners) {
      try {
        fn(batch);
      } catch {
        // listener errors must not break the watcher
      }
    }
  }
}
