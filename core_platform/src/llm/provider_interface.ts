import type { LLMRequest, LLMResponse, ModelMetadata, StreamChunk } from './types.js';

export interface FetchResponseLike {
  ok: boolean;
  status: number;
  statusText?: string;
  json(): Promise<unknown>;
  text(): Promise<string>;
  body: ReadableStream<Uint8Array> | null;
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<FetchResponseLike>;

export class LLMProviderError extends Error {
  readonly retryable: boolean;
  readonly status?: number;

  constructor(message: string, options?: { retryable?: boolean; status?: number }) {
    super(message);
    this.name = 'LLMProviderError';
    this.retryable = options?.retryable ?? false;
    this.status = options?.status;
  }
}

export abstract class LLMProviderInterface {
  abstract get providerName(): string;
  abstract supportedModels(): ModelMetadata[];
  abstract isConfigured(): boolean;
  abstract isAvailable(): Promise<boolean>;
  abstract generate(request: LLMRequest, modelId: string): Promise<LLMResponse>;
  abstract generateStream(request: LLMRequest, modelId: string): AsyncGenerator<StreamChunk>;
}

export async function* iterateSSEData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const emitLines = function* (): Generator<string> {
    let newlineIndex = buffer.indexOf('\n');
    while (newlineIndex >= 0) {
      const line = buffer.slice(0, newlineIndex).replace(/\r$/, '');
      buffer = buffer.slice(newlineIndex + 1);
      if (line.startsWith('data:')) yield line.slice(5).trim();
      newlineIndex = buffer.indexOf('\n');
    }
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    yield* emitLines();
  }
  buffer += decoder.decode();
  if (buffer.startsWith('data:')) yield buffer.slice(5).trim();
}
