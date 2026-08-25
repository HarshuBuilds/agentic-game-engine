import { estimateTokens } from '../token_estimator.js';
import { calcCost } from '../pricing_matrix.js';
import { LLMProviderError, LLMProviderInterface, type FetchLike, type FetchResponseLike } from '../provider_interface.js';
import { ModelCapability, ModelTier, type ChatMessage, type LLMRequest, type LLMResponse, type ModelMetadata, type StreamChunk } from '../types.js';

const VISION_PATTERN = /(llava|vision|bakllava|minicpm-v|moondream)/i;

interface OllamaTagsResponse {
  models?: Array<{ name?: string; model?: string; details?: { family?: string } }>;
}

interface OllamaChatResponse {
  message?: {
    role?: string;
    content?: string;
    tool_calls?: Array<{ function?: { name?: string; arguments?: unknown } }>;
  };
  prompt_eval_count?: number;
  eval_count?: number;
  done?: boolean;
}

async function* ndjsonLines(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newlineIndex = buffer.indexOf('\n');
    while (newlineIndex >= 0) {
      const line = buffer.slice(0, newlineIndex).trim();
      buffer = buffer.slice(newlineIndex + 1);
      if (line.length > 0) yield line;
      newlineIndex = buffer.indexOf('\n');
    }
  }
  buffer += decoder.decode();
  const tail = buffer.trim();
  if (tail.length > 0) yield tail;
}

export class OllamaProvider extends LLMProviderInterface {
  private readonly baseURL: string;
  private readonly fetchImpl: FetchLike;
  private discovered: ModelMetadata[] = [];
  private discoveryPromise: Promise<ModelMetadata[]> | null = null;

  constructor(baseUrl: string | undefined = 'http://127.0.0.1:11434', fetchImpl: FetchLike = fetch) {
    super();
    this.baseURL = baseUrl.replace(/\/$/, '');
    this.fetchImpl = fetchImpl;
  }

  get providerName(): string {
    return 'ollama';
  }

  supportedModels(): ModelMetadata[] {
    return this.discovered;
  }

  isConfigured(): boolean {
    return true;
  }

  async discoverModels(): Promise<ModelMetadata[]> {
    if (!this.discoveryPromise) {
      this.discoveryPromise = this.fetchImpl(`${this.baseURL}/api/tags`, { method: 'GET' })
        .then(async (response) => {
          if (!response.ok) throw new LLMProviderError(`[ollama] tags request failed (${response.status})`, { retryable: true });
          const payload = (await response.json()) as OllamaTagsResponse;
          this.discovered = (payload.models ?? [])
            .map((entry) => entry.name ?? entry.model ?? '')
            .filter((name) => name.length > 0)
            .map((name) => ({
              id: name,
              label: name,
              tier: ModelTier.FAST_LOCAL,
              capabilities: VISION_PATTERN.test(name)
                ? [ModelCapability.TEXT_GENERATION, ModelCapability.VISION]
                : [ModelCapability.TEXT_GENERATION],
              context_window: 8192,
              input_per_1k_usd: 0,
              output_per_1k_usd: 0,
              provider: 'ollama',
            }));
          return this.discovered;
        })
        .catch((error) => {
          this.discoveryPromise = null;
          throw error instanceof LLMProviderError ? error : new LLMProviderError(`[ollama] discovery failed: ${String(error)}`, { retryable: true });
        });
    }
    return this.discoveryPromise;
  }

  async isAvailable(): Promise<boolean> {
    try {
      const response = await this.fetchImpl(`${this.baseURL}/api/tags`, { method: 'GET', signal: AbortSignal.timeout(1000) });
      return response.ok;
    } catch {
      return false;
    }
  }

  private buildBody(request: LLMRequest, modelId: string, stream: boolean): Record<string, unknown> {
    const options: Record<string, unknown> = {};
    if (request.temperature !== undefined) options.temperature = request.temperature;
    if (request.max_tokens !== undefined) options.num_predict = request.max_tokens;
    const body: Record<string, unknown> = {
      model: modelId,
      messages: request.messages.map((m: ChatMessage) => ({ role: m.role, content: m.content })),
      stream,
      ...(Object.keys(options).length > 0 ? { options } : {}),
    };
    if (request.tools?.length) {
      body.tools = request.tools.map((tool) => ({
        type: 'function',
        function: { name: tool.name, description: tool.description, parameters: tool.parameters },
      }));
    }
    return body;
  }

  private async post(body: Record<string, unknown>): Promise<FetchResponseLike> {
    let response: FetchResponseLike;
    try {
      response = await this.fetchImpl(`${this.baseURL}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch (error) {
      throw new LLMProviderError(`[ollama] network error: ${String(error)}`, { retryable: true });
    }
    if (!response.ok) {
      const text = await response.text();
      throw new LLMProviderError(`[ollama] ${response.status}: ${text}`, {
        retryable: response.status === 429 || response.status >= 500,
        status: response.status,
      });
    }
    return response;
  }

  private toUsage(modelId: string, payload: OllamaChatResponse, request: LLMRequest, content: string) {
    const promptTokens = payload.prompt_eval_count ?? estimateTokens(request.messages);
    const completionTokens = payload.eval_count ?? estimateTokens(content);
    return {
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: promptTokens + completionTokens,
      estimated_cost_usd: calcCost(modelId, promptTokens, completionTokens),
    };
  }

  async generate(request: LLMRequest, modelId: string): Promise<LLMResponse> {
    const response = await this.post(this.buildBody(request, modelId, false));
    const payload = (await response.json()) as OllamaChatResponse;
    const message = payload.message ?? {};
    const content = message.content ?? '';
    const toolCalls = (message.tool_calls ?? []).map((call, index) => ({
      id: `call_${index}`,
      name: call.function?.name ?? '',
      arguments: typeof call.function?.arguments === 'string' ? call.function.arguments : JSON.stringify(call.function?.arguments ?? {}),
    }));
    return {
      content,
      ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
      usage: this.toUsage(modelId, payload, request, content),
      model_used: modelId,
      provider: 'ollama',
    };
  }

  async *generateStream(request: LLMRequest, modelId: string): AsyncGenerator<StreamChunk> {
    const response = await this.post(this.buildBody(request, modelId, true));
    if (!response.body) throw new LLMProviderError('[ollama] empty stream body', { retryable: false });
    for await (const line of ndjsonLines(response.body)) {
      try {
        const event = JSON.parse(line) as OllamaChatResponse;
        const delta = event.message?.content ?? '';
        if (delta.length > 0) yield { delta, done: false };
        if (event.done) break;
      } catch {
        /* skip malformed frame */
      }
    }
    yield { delta: '', done: true };
  }
}
