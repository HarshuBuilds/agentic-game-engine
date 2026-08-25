export interface PricePoint {
  input_per_1k_usd: number;
  output_per_1k_usd: number;
}

export const PRICING: Record<string, PricePoint> = {
  'gpt-4o': { input_per_1k_usd: 0.0025, output_per_1k_usd: 0.01 },
  'gpt-4o-mini': { input_per_1k_usd: 0.00015, output_per_1k_usd: 0.0006 },
  o1: { input_per_1k_usd: 0.015, output_per_1k_usd: 0.06 },
  'o3-mini': { input_per_1k_usd: 0.0011, output_per_1k_usd: 0.0044 },
  'claude-3-5-sonnet': { input_per_1k_usd: 0.003, output_per_1k_usd: 0.015 },
  'claude-3-5-haiku': { input_per_1k_usd: 0.0008, output_per_1k_usd: 0.004 },
  'claude-3-opus': { input_per_1k_usd: 0.015, output_per_1k_usd: 0.075 },
  'gemini-2.0-flash': { input_per_1k_usd: 0.0001, output_per_1k_usd: 0.0004 },
  'gemini-1.5-pro': { input_per_1k_usd: 0.00125, output_per_1k_usd: 0.005 },
  local: { input_per_1k_usd: 0, output_per_1k_usd: 0 },
};

export function lookupPricing(modelId: string): PricePoint {
  const exact = PRICING[modelId];
  if (exact) return exact;
  const prefixMatch = Object.keys(PRICING).find((key) => key !== 'local' && modelId.startsWith(key));
  return prefixMatch ? PRICING[prefixMatch] : PRICING.local;
}

export function calcCost(modelId: string, promptTokens: number, completionTokens: number): number {
  const price = lookupPricing(modelId);
  const cost = (promptTokens / 1000) * price.input_per_1k_usd + (completionTokens / 1000) * price.output_per_1k_usd;
  return Math.round(cost * 1_000_000) / 1_000_000;
}
