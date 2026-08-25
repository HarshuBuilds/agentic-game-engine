export function fnv1a32(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function tokenize(text: string): string[] {
  return text.toLowerCase().match(/[a-z0-9_]+/g) ?? [];
}

export function embedHashed(text: string, dim: number = 256): Float64Array {
  const vec = new Float64Array(dim);
  for (const token of tokenize(text)) {
    vec[fnv1a32(token) % dim] += 1;
  }
  let norm = 0;
  for (let i = 0; i < dim; i++) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm);
  if (norm > 0) {
    for (let i = 0; i < dim; i++) vec[i] /= norm;
  }
  return vec;
}

export function cosineSim(a: Float64Array, b: Float64Array): number {
  const n = Math.min(a.length, b.length);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

export interface VectorHit {
  path: string;
  chunk_idx: number;
  text: string;
  score: number;
}

interface StoredChunk {
  text: string;
  vector: Float64Array;
}

export class VectorStore {
  readonly dim: number;
  private docs = new Map<string, StoredChunk[]>();

  constructor(dim: number = 256) {
    this.dim = dim;
  }

  embed(text: string): Float64Array {
    return embedHashed(text, this.dim);
  }

  addDocument(path: string, texts: string[]): void {
    this.docs.set(
      path,
      texts.map((t) => ({ text: t, vector: this.embed(t) }))
    );
  }

  removeDocument(path: string): void {
    this.docs.delete(path);
  }

  size(): number {
    let chunks = 0;
    for (const list of this.docs.values()) chunks += list.length;
    return chunks;
  }

  search(queryEmbedding: Float64Array | number[], k: number = 10): VectorHit[] {
    const q =
      queryEmbedding instanceof Float64Array
        ? queryEmbedding
        : Float64Array.from(queryEmbedding);
    const hits: VectorHit[] = [];
    for (const [path, chunks] of this.docs) {
      chunks.forEach((chunk, chunk_idx) => {
        hits.push({ path, chunk_idx, text: chunk.text, score: cosineSim(q, chunk.vector) });
      });
    }
    hits.sort((a, b) => b.score - a.score);
    return hits.slice(0, Math.max(0, k));
  }
}
