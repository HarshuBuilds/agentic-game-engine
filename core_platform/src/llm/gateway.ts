import { BudgetExceededError, CostTracker } from './cost_tracker.js';
import { calcCost } from './pricing_matrix.js';
import { estimateTokens } from './token_estimator.js';
import { LLMProviderError, type LLMProviderInterface } from './provider_interface.js';
import { Router, NoLocalProviderError, type ModelSelection } from './router.js';
import type { ModelMetadata, LLMRequest, LLMResponse, StreamChunk } from './types.js';
import type { SecretsManager } from '../secrets/secrets_manager.js';

export interface GatewayOptions {
  retry_base_delay_ms?: number;
  max_attempts_per_candidate?: number;
}

const DEFAULT_RETRY_BASE_DELAY_MS = 250;
const DEFAULT_MAX_ATTEMPTS = 3;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class LLMGateway {
  private readonly providers: LLMProviderInterface[] = [];
  private readonly router = new Router();
  private readonly costTracker?: CostTracker;
  private readonly secrets?: SecretsManager;
  private readonly options: GatewayOptions;

  constructor(
    providers: LLMProviderInterface[] = [],
    costTracker?: CostTracker,
    secrets?: SecretsManager,
    options: GatewayOptions = {},
  ) {
    for (const provider of providers) this.registerProvider(provider);
    this.costTracker = costTracker;
    this.secrets = secrets;
    this.options = options;
  }

  registerProvider(provider: LLMProviderInterface): void {
    this.providers.push(provider);
  }

  async listAvailableModels(): Promise<ModelMetadata[]> {
    const models: ModelMetadata[] = [];
    for (const provider of this.providers) {
      if (!provider.isConfigured()) continue;
      if (!(await provider.isAvailable())) continue;
      if (provider.providerName === 'ollama') {
        const discoverable = provider as { discoverModels?: () => Promise<ModelMetadata[]> };
        await discoverable.discoverModels?.().catch(() => undefined);
      }
      models.push(...provider.supportedModels());
    }
    return models;
  }

  private scopeProviders(request: LLMRequest): LLMProviderInterface[] {
    if (!request.offlineOnly && !request.privacyStrict) return this.providers;
    const localOnly = this.providers.filter((provider) => provider.providerName === 'ollama');
    return localOnly.length > 0 ? localOnly : this.providers;
  }

  private enforceBudget(): void {
    if (!this.costTracker) return;
    const check = this.costTracker.checkBudget();
    if (!check.allowed) throw new BudgetExceededError(check.total_spend, check.limit);
  }

  private logSuccess(candidate: ModelSelection, response: Pick<LLMResponse, 'usage' | 'model_used' | 'provider'>, request: LLMRequest): void {
    if (!this.costTracker) return;
    this.costTracker.logUsage({
      provider: response.provider,
      model: response.model_used || candidate.model.id,
      prompt_tokens: response.usage.prompt_tokens,
      completion_tokens: response.usage.completion_tokens,
      total_tokens: response.usage.total_tokens,
      cost_usd: calcCost(response.model_used || candidate.model.id, response.usage.prompt_tokens, response.usage.completion_tokens),
      session_id: request.session_id ?? null,
      agent_id: request.agent_id ?? null,
    });
  }

  private backoffDelayMs(attempt: number): number {
    const base = this.options.retry_base_delay_ms ?? DEFAULT_RETRY_BASE_DELAY_MS;
    return base * 2 ** attempt + Math.random() * base * 0.3;
  }

  private isRetryable(error: unknown): boolean {
    return error instanceof LLMProviderError && error.retryable;
  }

  async generate(request: LLMRequest): Promise<LLMResponse> {
    const scopedProviders = this.scopeProviders(request);
    const candidates = await this.router.selectModel(request, scopedProviders);
    this.enforceBudget();

    const maxAttempts = this.options.max_attempts_per_candidate ?? DEFAULT_MAX_ATTEMPTS;
    let lastError: unknown;
    for (const candidate of candidates) {
      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        try {
          const response = await candidate.provider.generate(request, candidate.model.id);
          this.logSuccess(candidate, response, request);
          return response;
        } catch (error) {
          lastError = error;
          if (!this.isRetryable(error) || attempt === maxAttempts - 1) break;
          await delay(this.backoffDelayMs(attempt));
        }
      }
    }
    throw lastError instanceof Error ? lastError : new Error('All LLM providers failed');
  }

  async *generateStream(request: LLMRequest): AsyncGenerator<StreamChunk> {
    const scopedProviders = this.scopeProviders(request);
    const candidates = await this.router.selectModel(request, scopedProviders);
    this.enforceBudget();

    const maxAttempts = this.options.max_attempts_per_candidate ?? DEFAULT_MAX_ATTEMPTS;
    let lastError: unknown;
    for (const candidate of candidates) {
      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        let emittedAnyChunk = false;
        let accumulated = '';
        try {
          for await (const chunk of candidate.provider.generateStream(request, candidate.model.id)) {
            accumulated += chunk.delta;
            emittedAnyChunk = true;
            yield chunk;
          }
          this.logSuccess(
            candidate,
            {
              provider: candidate.provider.providerName,
              model_used: candidate.model.id,
              usage: {
                prompt_tokens: estimateTokens(request.messages),
                completion_tokens: estimateTokens(accumulated),
                total_tokens: estimateTokens(request.messages) + estimateTokens(accumulated),
                estimated_cost_usd: calcCost(candidate.model.id, estimateTokens(request.messages), estimateTokens(accumulated)),
              },
            },
            request,
          );
          return;
        } catch (error) {
          lastError = error;
          if (emittedAnyChunk) throw error instanceof Error ? error : new Error(String(error));
          if (!this.isRetryable(error) || attempt === maxAttempts - 1) break;
          await delay(this.backoffDelayMs(attempt));
        }
      }
    }
    throw lastError instanceof Error ? lastError : new Error('All LLM providers failed');
  }
}
