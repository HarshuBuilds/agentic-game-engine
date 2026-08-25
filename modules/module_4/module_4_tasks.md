# Module 4: LLM Provider Abstraction & Gateway - Execution Checklist

## Phase 1: Core Abstractions & Secrets

### Task 1.1: Implement OS-Native Secrets Manager wrapper
- [ ] Create `core_platform/src/secrets/types.ts` and `core_platform/src/secrets/os_vault.ts`.
- [ ] Implement `OSSecretsVault` class using AES-256-GCM secure encrypted vault with machine-derived derivation and AppData isolation, plus environment variable fallbacks (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, etc.).
- [ ] Create `SecretsManager` class with `setSecret`, `getSecret`, `deleteSecret`, and safe preview masking (`getSecretStatus`).
- [ ] Add error handling for locked or missing key stores.
- [ ] Create CLI command (`agy secrets set <key> <value>`) and Desktop Settings UI (`LLMSettings.tsx`) for setting and clearing API keys.
- [ ] Write unit tests (`secrets_manager.test.ts`) covering persistence, encryption on disk, masking, and retrieval.

### Task 1.2: Define Core Models & Schemas
- [ ] Create `core_platform/src/llm/types.ts`.
- [ ] Define `ModelCapability(Enum)`: `TEXT_GENERATION`, `JSON_MODE`, `VISION`, `TOOL_CALLING`, `EMBEDDINGS`.
- [ ] Define `ModelTier(Enum)`: `FAST_LOCAL` (1), `FAST_CLOUD` (2), `REASONING` (3), `HEAVY_REASONING` (4).
- [ ] Implement `LLMRequest` interface with messages, tools, response formats, tiers, capabilities, and privacy flags.
- [ ] Implement `TokenUsage`, `LLMResponse`, `StreamChunk`, `ModelMetadata`, `BudgetConfig`, and `UsageLogEntry`.
- [ ] Implement `TokenEstimator` (`token_estimator.ts`) and `PricingCalculator` (`pricing_matrix.ts`).

### Task 1.3: Create abstract LLMProviderInterface
- [ ] Create `core_platform/src/llm/provider_interface.ts` containing `LLMProviderInterface(ABC)`.
- [ ] Define properties: `providerName`, `supportedModels`, `isConfigured()`, `isAvailable()`.
- [ ] Define async methods: `generate(request, modelId)` and `generateStream(request, modelId)`.

## Phase 2: Provider Implementations

### Task 2.1: Implement OpenAIProvider & OpenAI-Compatible Provider
- [ ] Create `core_platform/src/llm/providers/openai_provider.ts`.
- [ ] Support official OpenAI API and any OpenAI-compatible custom `openai_base_url` (OpenRouter, Azure, vLLM, etc.).
- [ ] Support GPT-4o, GPT-4o-mini, o1, o3-mini models, tools, structured JSON mode, and multimodal vision.
- [ ] Implement async streaming via Server-Sent Events (SSE).
- [ ] Implement token usage extraction, pricing calculation, and standardized error handling.

### Task 2.2: Implement AnthropicProvider
- [ ] Create `core_platform/src/llm/providers/anthropic_provider.ts`.
- [ ] Support Claude 3.5 Sonnet, Claude 3.5 Haiku, Claude 3 Opus.
- [ ] Format system prompts, user/assistant turns, and tool definitions for Anthropic Messages API.
- [ ] Implement async streaming and token usage cost calculation.

### Task 2.3: Implement Google Gemini Provider & Ollama Local Provider
- [ ] Create `core_platform/src/llm/providers/gemini_provider.ts` for Gemini 2.0 Flash and 1.5 Pro.
- [ ] Create `core_platform/src/llm/providers/ollama_provider.ts` for local offline models on `http://127.0.0.1:11434` with dynamic model discovery (`/api/tags`) and $0.00 cost tracking.

## Phase 3: The API Gateway & Router

### Task 3.1: Build the LLMGateway class
- [ ] Create `core_platform/src/llm/gateway.ts`.
- [ ] Initialize and manage active providers with dynamic availability checks.
- [ ] Integrate with `CostTracker` and `SecretsManager`.

### Task 3.2: Implement Intelligent Routing logic
- [ ] Create `core_platform/src/llm/router.ts`.
- [ ] **Capability Filtering**: Filter candidate models for required capabilities (vision, JSON mode, tools).
- [ ] **Tier Selection**: Match `preferred_tier` or nearest available tier.
- [ ] **Cost-based Tiebreaking**: Sort and prioritize lowest estimated cost models.
- [ ] **Strict Offline Privacy**: When `offlineOnly` or `privacyStrict` is flagged, strictly route to local providers without cloud leakage.

### Task 3.3: Implement Fallback and Retry mechanisms
- [ ] Exponential backoff retry loop with jitter for transient errors (HTTP 429, 500, 502, 503, 504).
- [ ] Multi-candidate fallback: automatically cascade from primary model to fallback candidates upon exhaustion of retries.
- [ ] Unified streaming across providers.

## Phase 4: Metering & Cost Control

### Task 4.1: Create CostTracker service
- [ ] Create `core_platform/src/llm/cost_tracker.ts`.
- [ ] Add `llm_usage_logs` and `llm_budgets` tables and indexes to SQLite schema (`schema.ts`).
- [ ] Implement `logUsage` to record token counts, provider, model, and calculated USD cost.
- [ ] Implement `getUsageSummary` and `getRecentLogs`.

### Task 4.2: Implement budget enforcement logic
- [ ] Integrate `checkBudget` into `LLMGateway.generate()` and `generateStream()`.
- [ ] Default to unrestricted (unlimited tokens) mode unless a custom limit is explicitly set and enabled by user.
- [ ] Provide budget reset API and pre-flight blocking when active limit is reached.

### Task 4.3: Create CLI tools & Desktop Server APIs
- [ ] Create `core_platform/src/cli/cli.ts` (`npm run agy models`, `npm run agy secrets`, `npm run agy budget`, `npm run agy usage`).
- [ ] Add `/api/llm/models`, `/api/llm/generate`, `/api/llm/stream`, `/api/llm/usage`, `/api/llm/budgets`, `/api/secrets/*` endpoints to `DesktopServer`.
- [ ] Build React UI components (`LLMSettings.tsx`, `BudgetMonitor.tsx`) integrated into `SettingsView.tsx`.

## Security & Verification
- [ ] **Audit Logs**: Verified that secrets and PII messages are never printed in plain text diagnostic logs.
- [ ] **API Key Audit**: Secrets are masked with preview (e.g. `sk-p...3a9f`) in UI and API status responses.
- [ ] **Local Fallback Privacy**: Unit test verified ensuring strict offline privacy never routes to cloud.
- [ ] **Automated Test Suite**: All 21 test files (82 tests) passing in Vitest; TypeScript builds cleanly (`npm run build` & `npm run ui:build`).

