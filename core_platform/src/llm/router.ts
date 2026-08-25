import { calcCost } from './pricing_matrix.js';
import { estimateTokens } from './token_estimator.js';
import type { LLMProviderInterface } from './provider_interface.js';
import { ModelCapability, ModelTier, type LLMRequest, type ModelMetadata } from './types.js';

export class NoLocalProviderError extends Error {
  constructor(message = 'No local provider available for offline/privacy-restricted request') {
    super(message);
    this.name = 'NoLocalProviderError';
  }
}

export class NoCapableModelError extends Error {
  constructor(required: ModelCapability[] = [], modelOverride?: string) {
    const reason = modelOverride
      ? `no provider offers explicit model '${modelOverride}'`
      : `no models satisfy required capabilities [${required.join(', ')}]`;
    super(`Model selection failed: ${reason}`);
    this.name = 'NoCapableModelError';
  }
}

export interface ModelSelection {
  provider: LLMProviderInterface;
  model: ModelMetadata;
}

interface ScoredSelection extends ModelSelection {
  tierDistance: number;
  estimatedCostUsd: number;
}

const ASSUMED_COMPLETION_TOKENS = 256;

export class Router {
  async selectModel(request: LLMRequest, providers: LLMProviderInterface[]): Promise<ModelSelection[]> {
    let pool = providers;
    if (request.offlineOnly || request.privacyStrict) {
      pool = [];
      for (const provider of providers) {
        if (provider.providerName !== 'ollama') continue;
        if (await provider.isAvailable()) pool.push(provider);
      }
      if (pool.length === 0) throw new NoLocalProviderError();
    }

    const required = request.required_capabilities ?? [];
    const scored: ScoredSelection[] = [];
    for (const provider of pool) {
      for (const model of provider.supportedModels()) {
        if (!required.every((capability) => model.capabilities.includes(capability))) continue;
        if (request.model && model.id !== request.model) continue;
        const tierDistance = request.preferred_tier !== undefined ? Math.abs(model.tier - request.preferred_tier) : 0;
        const estimatedCostUsd = calcCost(
          model.id,
          estimateTokens(request.messages),
          request.max_tokens ?? ASSUMED_COMPLETION_TOKENS,
        );
        scored.push({ provider, model, tierDistance, estimatedCostUsd });
      }
    }

    if (scored.length === 0) throw new NoCapableModelError(required, request.model);

    scored.sort(
      (a, b) =>
        a.tierDistance - b.tierDistance ||
        a.estimatedCostUsd - b.estimatedCostUsd ||
        a.model.id.localeCompare(b.model.id),
    );
    return scored.map(({ provider, model }) => ({ provider, model }));
  }
}
