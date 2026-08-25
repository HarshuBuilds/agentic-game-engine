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

const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

const MODELS: ModelMetadata[] = [
  {
    id: 'gemini-2.0-flash',
    label: 'Gemini 2.0 Flash',
    tier: ModelTier.FAST_CLOUD,
    capabilities: [ModelCapability.TEXT_GENERATION, ModelCapability.JSON_MODE, ModelCapability.VISION],
    context_window: 1_048_576,
    input_per_1k_usd: 0.0001,
    output_per_1k_usd: 0.0004,
    provider: 'gemini',
  },
  {
    id: 'gemini-1.5-pro',
    label: 'Gemini 1.5 Pro',
    tier: ModelTier.REASONING,
    capabilities: [ModelCapability.TEXT_GENERATION, ModelCapability.JSON_MODE, ModelCapability.VISION, ModelCapability.TOOL_CALLING],
    context_window: 1_048_576,
    input_per_1k_usd: 0.00125,
    output_per_1k_usd: 0.005,
    provider: 'gemini',
  },
];

interface GeminiGenerateResponse {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string; functionCall?: { name?: string; args?: unknown } }> };
  }>;
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number };
}

export class GeminiProvider extends LLMProviderInterface {
  private readonly apiKeyGetter: () => string | null | undefined;
  private readonly fetchImpl: FetchLike;

  constructor(apiKeyGetter: () => string | null | undefined, fetchImpl: FetchLike = fetch) {
    super();
    this.apiKeyGetter = apiKeyGetter;
    this.fetchImpl = fetchImpl;
  }

  get providerName(): string {
    return 'gemini';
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

  private buildBody(request: LLMRequest) {
    const contents = request.messages
      .filter((message) => message.role !== 'system')
      .map((message) => ({
        role: message.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: message.content }],
      }));
    const body: Record<string, unknown> = { contents };
    const systemText = request.messages
      .filter((message) => message.role === 'system')
      .map((message) => message.content)
      .join('\n\n');
    if (systemText.length > 0) body.systemInstruction = { parts: [{ text: systemText }] };
    const generationConfig: Record<string, unknown> = {};
    if (request.temperature !== undefined) generationConfig.temperature = request.temperature;
    if (request.max_tokens !== undefined) generationConfig.maxOutputTokens = request.max_tokens;
    if (request.response_format?.type === 'json_object') generationConfig.responseMimeType = 'application/json';
    if (Object.keys(generationConfig).length > 0) body.generationConfig = generationConfig;
    if (request.tools?.length) {
      body.tools = [
        {
          functionDeclarations: request.tools.map((tool) => ({
            name: tool.name,
            description: tool.description,
            parameters: tool.parameters,
          })),
        },
      ];
    }
    return body;
  }

  private async post(path: string, body: Record<string, unknown>): Promise<FetchResponseLike> {
    const apiKey = this.apiKeyGetter();
    if (!apiKey) throw new LLMProviderError('[gemini] API key not configured', { retryable: false });
    const separator = path.includes('?') ? '&' : '?';
    let response: FetchResponseLike;
    try {
      response = await this.fetchImpl(`${BASE_URL}/${path}${separator}key=${encodeURIComponent(apiKey)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch (error) {
      throw new LLMProviderError(`[gemini] network error: ${String(error)}`, { retryable: true });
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
      throw new LLMProviderError(`[gemini] ${response.status}: ${message}`, {
        retryable: response.status === 429 || response.status >= 500,
        status: response.status,
      });
    }
    return response;
  }

  private extract(payload: GeminiGenerateResponse): { content: string; toolCalls: ToolCall[] } {
    const parts = payload.candidates?.[0]?.content?.parts ?? [];
    const content = parts
      .map((part) => part.text ?? '')
      .filter((text) => text.length > 0)
      .join('');
    const toolCalls: ToolCall[] = parts
      .filter((part) => part.functionCall)
      .map((part, index) => ({
        id: `call_${index}`,
        name: part.functionCall?.name ?? '',
        arguments: JSON.stringify(part.functionCall?.args ?? {}),
      }));
    return { content, toolCalls };
  }

  private toUsage(modelId: string, payload: GeminiGenerateResponse, request: LLMRequest, content: string) {
    const promptTokens = payload.usageMetadata?.promptTokenCount ?? estimateTokens(request.messages);
    const completionTokens = payload.usageMetadata?.candidatesTokenCount ?? estimateTokens(content);
    return {
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: payload.usageMetadata?.totalTokenCount ?? promptTokens + completionTokens,
      estimated_cost_usd: calcCost(modelId, promptTokens, completionTokens),
    };
  }

  async generate(request: LLMRequest, modelId: string): Promise<LLMResponse> {
    const response = await this.post(`models/${modelId}:generateContent`, this.buildBody(request));
    const payload = (await response.json()) as GeminiGenerateResponse;
    const { content, toolCalls } = this.extract(payload);
    return {
      content,
      ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
      usage: this.toUsage(modelId, payload, request, content),
      model_used: modelId,
      provider: 'gemini',
    };
  }

  async *generateStream(request: LLMRequest, modelId: string): AsyncGenerator<StreamChunk> {
    const response = await this.post(`models/${modelId}:streamGenerateContent?alt=sse`, this.buildBody(request));
    if (!response.body) throw new LLMProviderError('[gemini] empty stream body', { retryable: false });
    for await (const payload of iterateSSEData(response.body)) {
      try {
        const event = JSON.parse(payload) as GeminiGenerateResponse;
        for (const part of event.candidates?.[0]?.content?.parts ?? []) {
          if (part.text) yield { delta: part.text, done: false };
        }
      } catch {
        /* skip malformed frame */
      }
    }
    yield { delta: '', done: true };
  }
}
