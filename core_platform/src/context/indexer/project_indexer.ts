import fs from 'node:fs';
import path from 'node:path';
import type { DbHandle } from '../../db/database.js';
import { BM25Index } from './bm25_index.js';
import { VectorStore } from './vector_store.js';
import { HybridSearchController } from './hybrid_search.js';
import type { HybridFilters, HybridHit } from './hybrid_search.js';
import { chunkSource, chunkText } from './chunker.js';
import type { CodeLang } from './chunker.js';
import { WorkspaceWatcher } from './watcher.js';
import type { FileChangeEvent } from './watcher.js';

const CODE_EXT_LANG: Record<string, CodeLang> = {
  '.gd': 'gd',
  '.ts': 'ts',
  '.js': 'js',
  '.py': 'py',
};

export interface ProjectIndexerOptions {
  debounceMs?: number;
}

export interface IndexStats {
  files: number;
  chunks: number;
}

export class ProjectIndexer {
  readonly root: string;
  readonly bm25: BM25Index;
  readonly vector: VectorStore;
  readonly hybrid: HybridSearchController;
  private readonly watcher: WorkspaceWatcher;
  private readonly files = new Map<string, number>();
  private unsubscribe: (() => void) | null = null;

  constructor(root: string, db: DbHandle, options: ProjectIndexerOptions = {}) {
    this.root = path.resolve(root);
    this.bm25 = new BM25Index(db);
    this.vector = new VectorStore();
    this.hybrid = new HybridSearchController(this.bm25, this.vector);
    this.watcher = new WorkspaceWatcher(this.root, { debounceMs: options.debounceMs ?? 500 });
  }

  indexFile(relPath: string): number {
    const abs = path.join(this.root, relPath);
    let content: string;
    try {
      content = fs.readFileSync(abs, 'utf8');
    } catch {
      return 0;
    }
    const chunks = this.chunkFor(relPath, content);
    const normPath = relPath.split(path.sep).join('/');
    if (chunks.length === 0) {
      this.bm25.removeDocument(normPath);
      this.vector.removeDocument(normPath);
      this.files.delete(normPath);
      return 0;
    }
    this.bm25.upsertDocument(normPath, chunks.map((c) => c.content));
    this.vector.addDocument(
      normPath,
      chunks.map((c) => c.content)
    );
    this.files.set(normPath, chunks.length);
    return chunks.length;
  }

  removeFile(relPath: string): void {
    const normPath = relPath.split(path.sep).join('/');
    this.bm25.removeDocument(normPath);
    this.vector.removeDocument(normPath);
    this.files.delete(normPath);
  }

  private chunkFor(relPath: string, content: string) {
    const ext = path.posix.extname(relPath.split(path.sep).join('/')).toLowerCase();
    const lang = CODE_EXT_LANG[ext];
    if (lang) {
      const codeChunks = chunkSource(content, lang);
      if (codeChunks.length > 0) return codeChunks;
    }
    return chunkText(content, { maxTokens: 500, overlap: 50 });
  }

  reindexAll(): void {
    for (const rel of walk(this.root)) {
      this.indexFile(rel);
    }
  }

  start(): void {
    if (this.unsubscribe) return;
    this.unsubscribe = this.watcher.onChange((batch) => this.applyBatch(batch));
    this.watcher.start();
  }

  stop(): void {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
    this.watcher.stop();
  }

  private applyBatch(batch: FileChangeEvent[]): void {
    for (const evt of batch) {
      if (evt.op === 'DELETE') this.removeFile(evt.path);
      else this.indexFile(evt.path);
    }
  }

  async search(query: string, filters: HybridFilters = {}, k: number = 10): Promise<HybridHit[]> {
    return this.hybrid.search(query, filters, k);
  }

  stats(): IndexStats {
    let chunks = 0;
    for (const count of this.files.values()) chunks += count;
    return { files: this.files.size, chunks };
  }
}

function walk(root: string): string[] {
  const out: string[] = [];
  const skip = new Set(['node_modules', '.git', '.godot', 'dist', 'dist-ui']);
  const visit = (dir: string): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (skip.has(entry.name)) continue;
        visit(full);
      } else if (entry.isFile()) {
        out.push(path.relative(root, full));
      }
    }
  };
  visit(root);
  return out;
}
