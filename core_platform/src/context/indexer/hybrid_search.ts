import type { BM25Index } from './bm25_index.js';
import type { VectorStore } from './vector_store.js';

export interface HybridFilters {
  pathPrefix?: string;
}

export interface HybridHit {
  path: string;
  chunk_idx: number;
  snippet: string;
  score: number;
}

const RRF_K = 60;

export class HybridSearchController {
  private readonly bm25: BM25Index;
  private readonly vector: VectorStore;

  constructor(bm25: BM25Index, vector: VectorStore) {
    this.bm25 = bm25;
    this.vector = vector;
  }

  async search(
    query: string,
    filters: HybridFilters = {},
    k: number = 10
  ): Promise<HybridHit[]> {
    const [bmHits, vecHits] = await Promise.all([
      Promise.resolve(this.bm25.search(query, k)),
      Promise.resolve(this.vector.search(this.vector.embed(query), k)),
    ]);

    const merged = new Map<string, HybridHit>();
    const add = (path: string, chunk_idx: number, snippet: string, contribution: number): void => {
      const key = `${path}#${chunk_idx}`;
      const existing = merged.get(key);
      if (existing) {
        existing.score += contribution;
        if (snippet.length > existing.snippet.length) existing.snippet = snippet;
      } else {
        merged.set(key, { path, chunk_idx, snippet, score: contribution });
      }
    };

    bmHits.forEach((hit, i) => {
      add(hit.path, hit.chunk_idx, hit.content, 1 / (RRF_K + i + 1));
    });
    vecHits.forEach((hit, i) => {
      add(hit.path, hit.chunk_idx, hit.text, 1 / (RRF_K + i + 1));
    });

    let results = [...merged.values()];
    if (filters.pathPrefix) {
      const prefix = filters.pathPrefix;
      results = results.filter((r) => r.path.startsWith(prefix));
    }
    results.sort((a, b) => b.score - a.score);
    return results.slice(0, k);
  }
}
