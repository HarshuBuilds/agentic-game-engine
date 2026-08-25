import { estimateTokens } from '../token_estimator.js';
import { calcCost } from '../pricing_matrix.js';
import {
  iterateSSEData,
  LLMProviderError,
  LLMProviderInterface,
  type FetchLike,
  type FetchResponseLike,
} from '../provider_interface.js';
import { ModelCapability, ModelTier, type ChatMessage, type LLMRequest, type LLMResponse, type ModelMetadata, type StreamChunk, type ToolCall } from '../types.js';

const MODELS: ModelMetadata[] = [
  {
    id: 'gpt-4o',
    label: 'GPT-4o',
    tier: ModelTier.REASONING,
    capabilities: [ModelCapability.TEXT_GENERATION, ModelCapability.JSON_MODE, ModelCapability.VISION, ModelCapability.TOOL_CALLING],
    context_window: 128_000,
    input_per_1k_usd: 0.0025,
    output_per_1k_usd: 0.01,
    provider: 'openai',
  },
  {
    id: 'gpt-4o-mini',
    label: 'GPT-4o mini',
    tier: ModelTier.FAST_CLOUD,
    capabilities: [ModelCapability.TEXT_GENERATION, ModelCapability.JSON_MODE, ModelCapability.VISION, ModelCapability.TOOL_CALLING],
    context_window: 128_000,
    input_per_1k_usd: 0.00015,
    output_per_1k_usd: 0.0006,
    provider: 'openai',
  },
  {
    id: 'o1',
    label: 'OpenAI o1',
    tier: ModelTier.HEAVY_REASONING,
    capabilities: [ModelCapability.TEXT_GENERATION],
    context_window: 200_000,
    input_per_1k_usd: 0.015,
    output_per_1k_usd: 0.06,
    provider: 'openai',
  },
  {
    id: 'o3-mini',
    label: 'OpenAI o3-mini',
    tier: ModelTier.HEAVY_REASONING,
    capabilities: [ModelCapability.TEXT_GENERATION],
    context_window: 200_000,
    input_per_1k_usd: 0.0011,
    output_per_1k_usd: 0.0044,
    provider: 'openai',
  },
];

interface OpenAIChatCompletionResponse {
  choices?: Array<{
    message?: {
      content?: string | null;
      tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: string } }>;
    };
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
}

export class OpenAIProvider extends LLMProviderInterface {
  private readonly baseURL: string;
  private readonly apiKeyGetter: () => string | null | undefined;
  private readonly fetchImpl: FetchLike;

  constructor(baseURL: string | undefined, apiKeyGetter: () => string | null | undefined, fetchImpl: FetchLike = fetch) {
    super();
    this.baseURL = (baseURL ?? 'https://api.openai.com/v1').replace(/\/$/, '');
    this.apiKeyGetter = apiKeyGetter;
    this.fetchImpl = fetchImpl;
  }

  get providerName(): string {
    return 'openai';
  }

  supportedModels(): ModelMetadata[] {
    return MODELS;
  }

  isConfigured(): boolean {
    return Boolean(this.apiKeyGetter());
  }

  async isAvailable(): Promise<boolean> {
    return this.isConfigured();
  }

  private buildBody(request: LLMRequest, modelId: string, stream: boolean): Record<string, unknown> {
    const isOSeries = modelId.startsWith('o');
    const body: Record<string, unknown> = {
      model: modelId,
      messages: request.messages.map((m: ChatMessage) => ({ role: m.role, content: m.content })),
      stream,
    };
    if (!isOSeries && request.temperature !== undefined) body.temperature = request.temperature;
    if (request.max_tokens !== undefined) {
      if (isOSeries) body.max_completion_tokens = request.max_tokens;
      else body.max_tokens = request.max_tokens;
    }
    if (request.tools?.length) {
      body.tools = request.tools.map((tool) => ({
        type: 'function',
        function: { name: tool.name, description: tool.description, parameters: tool.parameters },
      }));
      body.tool_choice = 'auto';
    }
    if (request.response_format) body.response_format = request.response_format;
    return body;
  }

  private async post(body: Record<string, unknown>): Promise<FetchResponseLike> {
    const apiKey = this.apiKeyGetter();
    if (!apiKey) throw new LLMProviderError('[openai] API key not configured', { retryable: false });
    let response: FetchResponseLike;
    try {
      response = await this.fetchImpl(`${this.baseURL}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(body),
      });
    } catch (error) {
      throw new LLMProviderError(`[openai] network error: ${String(error)}`, { retryable: true });
    }
    if (!response.ok) {
      const text = await response.text();
      let message = text;
      try {
        const parsed = JSON.parse(text) as { error?: { message?: string } };
        if (parsed.error?.message) message = parsed.error.message;
      } catch {
        /* keep raw body */
      }
      throw new LLMProviderError(`[openai] ${response.status}: ${message}`, {
        retryable: response.status === 429 || response.status >= 500,
        status: response.status,
      });
    }
    return response;
  }

  async generate(request: LLMRequest, modelId: string): Promise<LLMResponse> {
    const response = await this.post(this.buildBody(request, modelId, false));
    const payload = (await response.json()) as OpenAIChatCompletionResponse;
    const choice = payload.choices?.[0]?.message;
    const content = choice?.content ?? '';
    const toolCalls: ToolCall[] = (choice?.tool_calls ?? []).map((call, index) => ({
      id: call.id ?? `call_${index}`,
      name: call.function?.name ?? '',
      arguments: call.function?.arguments ?? '{}',
    }));
    const promptTokens = payload.usage?.prompt_tokens ?? estimateTokens(request.messages);
    const completionTokens = payload.usage?.completion_tokens ?? estimateTokens(content);
    const totalTokens = payload.usage?.total_tokens ?? promptTokens + completionTokens;
    return {
      content,
      ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
      usage: {
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        total_tokens: totalTokens,
        estimated_cost_usd: calcCost(modelId, promptTokens, completionTokens),
      },
      model_used: modelId,
      provider: 'openai',
    };
  }

  async *generateStream(request: LLMRequest, modelId: string): AsyncGenerator<StreamChunk> {
    const response = await this.post(this.buildBody(request, modelId, true));
    if (!response.body) throw new LLMProviderError('[openai] empty stream body', { retryable: false });
    for await (const payload of iterateSSEData(response.body)) {
      if (payload === '[DONE]') break;
      try {
        const event = JSON.parse(payload) as OpenAIChatCompletionResponse & { choices?: Array<{ delta?: { content?: string | null } }> };
        const delta = event.choices?.[0]?.delta?.content;
        if (typeof delta === 'string' && delta.length > 0) yield { delta, done: false };
      } catch {
        /* skip malformed frame */
      }
    }
    yield { delta: '', done: true };
  }
}
