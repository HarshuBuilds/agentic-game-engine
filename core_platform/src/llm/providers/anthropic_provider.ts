import { estimateTokens } from '../token_estimator.js';
import { calcCost } from '../pricing_matrix.js';
import {
  iterateSSEData,
  LLMProviderError,
  LLMProviderInterface,
  type FetchLike,
  type FetchResponseLike,
} from '../provider_interface.js';
import { ModelCapability, ModelTier, type LLMRequest, type LLMResponse, type ModelMetadata, type StreamChunk, type ToolCall } from '../types.js';

const MODELS: ModelMetadata[] = [
  {
    id: 'claude-3-5-sonnet',
    label: 'Claude 3.5 Sonnet',
    tier: ModelTier.REASONING,
    capabilities: [ModelCapability.TEXT_GENERATION, ModelCapability.JSON_MODE, ModelCapability.VISION, ModelCapability.TOOL_CALLING],
    context_window: 200_000,
    input_per_1k_usd: 0.003,
    output_per_1k_usd: 0.015,
    provider: 'anthropic',
  },
  {
    id: 'claude-3-5-haiku',
    label: 'Claude 3.5 Haiku',
    tier: ModelTier.FAST_CLOUD,
    capabilities: [ModelCapability.TEXT_GENERATION, ModelCapability.JSON_MODE, ModelCapability.VISION, ModelCapability.TOOL_CALLING],
    context_window: 200_000,
    input_per_1k_usd: 0.0008,
    output_per_1k_usd: 0.004,
    provider: 'anthropic',
  },
  {
    id: 'claude-3-opus',
    label: 'Claude 3 Opus',
    tier: ModelTier.HEAVY_REASONING,
    capabilities: [ModelCapability.TEXT_GENERATION, ModelCapability.VISION, ModelCapability.TOOL_CALLING],
    context_window: 200_000,
    input_per_1k_usd: 0.015,
    output_per_1k_usd: 0.075,
    provider: 'anthropic',
  },
];

interface AnthropicMessagesResponse {
  content?: Array<{ type?: string; text?: string; id?: string; name?: string; input?: unknown }>;
  usage?: { input_tokens?: number; output_tokens?: number };
}

export class AnthropicProvider extends LLMProviderInterface {
  private readonly baseURL: string;
  private readonly apiKeyGetter: () => string | null | undefined;
  private readonly fetchImpl: FetchLike;

  constructor(apiKeyGetter: () => string | null | undefined, baseURL = 'https://api.anthropic.com/v1', fetchImpl: FetchLike = fetch) {
    super();
    this.baseURL = baseURL.replace(/\/$/, '');
    this.apiKeyGetter = apiKeyGetter;
    this.fetchImpl = fetchImpl;
  }

  get providerName(): string {
    return 'anthropic';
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
    const system = request.messages
      .filter((message) => message.role === 'system')
      .map((message) => message.content)
      .join('\n\n');
    const body: Record<string, unknown> = {
      model: modelId,
      max_tokens: request.max_tokens ?? 1024,
      messages: request.messages
        .filter((message) => message.role !== 'system')
        .map((message) => ({ role: message.role, content: message.content })),
      stream,
    };
    if (system.length > 0) body.system = system;
    if (request.temperature !== undefined) body.temperature = request.temperature;
    if (request.tools?.length) {
      body.tools = request.tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        input_schema: tool.parameters,
      }));
    }
    return body;
  }

  private async post(body: Record<string, unknown>): Promise<FetchResponseLike> {
    const apiKey = this.apiKeyGetter();
    if (!apiKey) throw new LLMProviderError('[anthropic] API key not configured', { retryable: false });
    let response: FetchResponseLike;
    try {
      response = await this.fetchImpl(`${this.baseURL}/messages`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify(body),
      });
    } catch (error) {
      throw new LLMProviderError(`[anthropic] network error: ${String(error)}`, { retryable: true });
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
      throw new LLMProviderError(`[anthropic] ${response.status}: ${message}`, {
        retryable: response.status === 429 || response.status >= 500,
        status: response.status,
      });
    }
    return response;
  }

  private toUsage(modelId: string, payload: AnthropicMessagesResponse, request: LLMRequest, content: string) {
    const promptTokens = payload.usage?.input_tokens ?? estimateTokens(request.messages);
    const completionTokens = payload.usage?.output_tokens ?? estimateTokens(content);
    return {
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: promptTokens + completionTokens,
      estimated_cost_usd: calcCost(modelId, promptTokens, completionTokens),
    };
  }

  async generate(request: LLMRequest, modelId: string): Promise<LLMResponse> {
    const response = await this.post(this.buildBody(request, modelId, false));
    const payload = (await response.json()) as AnthropicMessagesResponse;
    const blocks = payload.content ?? [];
    const content = blocks
      .filter((block) => block.type === 'text')
      .map((block) => block.text ?? '')
      .join('');
    const toolCalls: ToolCall[] = blocks
      .filter((block) => block.type === 'tool_use')
      .map((block, index) => ({
        id: block.id ?? `call_${index}`,
        name: block.name ?? '',
        arguments: typeof block.input === 'string' ? block.input : JSON.stringify(block.input ?? {}),
      }));
    return {
      content,
      ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
      usage: this.toUsage(modelId, payload, request, content),
      model_used: modelId,
      provider: 'anthropic',
    };
  }

  async *generateStream(request: LLMRequest, modelId: string): AsyncGenerator<StreamChunk> {
    const response = await this.post(this.buildBody(request, modelId, true));
    if (!response.body) throw new LLMProviderError('[anthropic] empty stream body', { retryable: false });
    for await (const payload of iterateSSEData(response.body)) {
      try {
        const event = JSON.parse(payload) as { type?: string; delta?: { text?: string } };
        if (event.type === 'content_block_delta' && event.delta?.text) yield { delta: event.delta.text, done: false };
        else if (event.type === 'message_stop') break;
      } catch {
        /* skip malformed frame */
      }
    }
    yield { delta: '', done: true };
  }
}
