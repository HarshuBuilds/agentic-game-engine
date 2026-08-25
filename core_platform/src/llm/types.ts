export enum ModelCapability {
  TEXT_GENERATION = 'TEXT_GENERATION',
  JSON_MODE = 'JSON_MODE',
  VISION = 'VISION',
  TOOL_CALLING = 'TOOL_CALLING',
  EMBEDDINGS = 'EMBEDDINGS',
}

export enum ModelTier {
  FAST_LOCAL = 1,
  FAST_CLOUD = 2,
  REASONING = 3,
  HEAVY_REASONING = 4,
}

export type ChatRole = 'system' | 'user' | 'assistant' | 'tool';

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

export interface ToolDef {
  name: string;
  description?: string;
  parameters: Record<string, unknown>;
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface LLMRequest {
  messages: ChatMessage[];
  temperature?: number;
  max_tokens?: number;
  required_capabilities?: ModelCapability[];
  preferred_tier?: ModelTier;
  tools?: ToolDef[];
  response_format?: { type: string };
  offlineOnly?: boolean;
  privacyStrict?: boolean;
  model?: string;
  session_id?: string | null;
  agent_id?: string | null;
}

export interface TokenUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  estimated_cost_usd: number;
}

export interface LLMResponse {
  content: string;
  tool_calls?: ToolCall[];
  usage: TokenUsage;
  model_used: string;
  provider: string;
}

export interface StreamChunk {
  delta: string;
  done: boolean;
}

export interface ModelMetadata {
  id: string;
  label: string;
  tier: ModelTier;
  capabilities: ModelCapability[];
  context_window: number;
  input_per_1k_usd: number;
  output_per_1k_usd: number;
  provider: string;
}
