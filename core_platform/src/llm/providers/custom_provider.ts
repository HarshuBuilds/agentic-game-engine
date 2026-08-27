// AGENTIC_ENGINE_MOD — user-configurable OpenAI-compatible custom provider.
import { OpenAIProvider } from './openai_provider.js';
import {
  ModelCapability,
  ModelTier,
  type ModelMetadata,
  type LLMRequest,
  type LLMResponse,
  type StreamChunk,
} from '../types.js';
import type { FetchLike } from '../provider_interface.js';

export interface CustomProviderDeps {
  baseUrlGetter: () => string | null | undefined;
  apiKeyGetter: () => string | null | undefined;
  modelNameGetter?: () => string | null | undefined;
  fetchImpl?: FetchLike;
}

const DEFAULT_MODEL_NAME = 'custom-chat';

export class CustomProvider extends OpenAIProvider {
  private readonly baseUrlGetter: () => string | null | undefined;
  private readonly customApiKey: () => string | null | undefined;
  private readonly modelNameGetter?: () => string | null | undefined;
  private readonly customFetch: FetchLike;

  constructor(deps: CustomProviderDeps) {
    const initialBase = deps.baseUrlGetter() ?? 'https://api.openai.com/v1';
    super(initialBase, deps.apiKeyGetter, deps.fetchImpl);
    this.baseUrlGetter = deps.baseUrlGetter;
    this.customApiKey = deps.apiKeyGetter;
    this.modelNameGetter = deps.modelNameGetter;
    this.customFetch = deps.fetchImpl ?? fetch;
  }

  override get providerName(): string {
    return 'custom';
  }

  override supportedModels(): ModelMetadata[] {
    const id = this.modelNameGetter?.() || DEFAULT_MODEL_NAME;
    return [
      {
        id,
        label: `Custom (${id})`,
        tier: ModelTier.FAST_CLOUD,
        capabilities: [
          ModelCapability.TEXT_GENERATION,
          ModelCapability.JSON_MODE,
          ModelCapability.TOOL_CALLING,
          ModelCapability.VISION,
        ],
        context_window: 128_000,
        input_per_1k_usd: 0,
        output_per_1k_usd: 0,
        provider: 'custom',
      },
    ];
  }

  override isConfigured(): boolean {
    return Boolean(this.customApiKey());
  }

  override async isAvailable(): Promise<boolean> {
    return this.isConfigured();
  }

  // Refresh base URL from getter right before each call (base may be set later).
  override async generate(request: LLMRequest, modelId: string): Promise<LLMResponse> {
    const fresh = new OpenAIProvider(this.baseUrlGetter() ?? undefined, this.customApiKey, this.customFetch);
    return fresh.generate(request, modelId || this.modelNameGetter?.() || DEFAULT_MODEL_NAME);
  }

  override async *generateStream(request: LLMRequest, modelId: string): AsyncGenerator<StreamChunk> {
    const fresh = new OpenAIProvider(this.baseUrlGetter() ?? undefined, this.customApiKey, this.customFetch);
    yield* fresh.generateStream(request, modelId || this.modelNameGetter?.() || DEFAULT_MODEL_NAME);
  }
}