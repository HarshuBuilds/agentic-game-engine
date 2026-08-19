# Module 4: LLM Provider Abstraction & Gateway - Execution Checklist

## Phase 1: Core Abstractions & Secrets

### Task 1.1: Implement OS-Native Secrets Manager wrapper
- [ ] Install `keyring` package (`pip install keyring`).
- [ ] Create `secrets_manager.py` utility module.
- [ ] Implement `SecretsManager` class with `set_secret(service, username, password)` and `get_secret(service, username)` methods using `keyring` library.
- [ ] Add error handling for cases where the OS keyring is locked or inaccessible.
- [ ] Create a CLI utility/script (`setup_secrets.py`) to interactively prompt the user for API keys (OpenAI, Anthropic) and securely store them via the `SecretsManager`. Ensure input is masked using `getpass`.
- [ ] Write unit tests mocking the `keyring` backend to ensure proper get/set behavior.

### Task 1.2: Define Pydantic models
- [ ] Create `models.py` in the module directory.
- [ ] Define `ModelCapability(Enum)` with values: `TEXT_GENERATION`, `JSON_MODE`, `VISION`, `TOOL_CALLING`, `EMBEDDINGS`.
- [ ] Define `ModelTier(Enum)` with values: `FAST_LOCAL` (1), `FAST_CLOUD` (2), `REASONING` (3), `HEAVY_REASONING` (4).
- [ ] Implement `LLMRequest(BaseModel)` with fields:
  - `messages: List[Dict[str, str]]`
  - `temperature: float = 0.7`
  - `max_tokens: Optional[int] = None`
  - `required_capabilities: List[ModelCapability] = Field(default_factory=list)`
  - `preferred_tier: Optional[ModelTier] = None`
  - `tools: Optional[List[Dict[str, Any]]] = None`
  - `response_format: Optional[Dict[str, str]] = None`
- [ ] Implement `TokenUsage(BaseModel)` with fields: `prompt_tokens: int`, `completion_tokens: int`, `total_tokens: int`, `estimated_cost_usd: float`.
- [ ] Implement `LLMResponse(BaseModel)` with fields: `content: str`, `tool_calls: Optional[List[Dict[str, Any]]]`, `usage: TokenUsage`, `model_used: str`, `provider: str`.

### Task 1.3: Create the abstract LLMProviderInterface
- [ ] Create `provider_interface.py` containing `LLMProviderInterface(ABC)`.
- [ ] Define abstract properties: `provider_name` (returns `str`) and `supported_models` (returns `Dict[str, Dict[str, Any]]`).
- [ ] Define abstract async method: `generate(self, request: LLMRequest, model_id: str) -> LLMResponse`.
- [ ] Define abstract async method: `generate_stream(self, request: LLMRequest, model_id: str)` to yield chunks of responses.

## Phase 2: Provider Implementations

### Task 2.1: Implement OpenAIProvider
- [ ] Create `openai_provider.py`.
- [ ] Install `openai` package (`pip install openai`).
- [ ] Initialize `OpenAI` async client, fetching the API key via `SecretsManager.get_secret("openai_api_key")`.
- [ ] Implement `supported_models` mapping models (e.g., `gpt-3.5-turbo`, `gpt-4o`) to their tiers, capabilities (JSON mode, tools, vision), and pricing (cost per 1k prompt/completion tokens).
- [ ] Implement `generate` method:
  - Map `LLMRequest` parameters to OpenAI's expected format.
  - Handle `tools` and `response_format`.
  - Extract `usage` from the OpenAI response, calculate `estimated_cost_usd` based on the pricing map, and construct the `LLMResponse`.
- [ ] Implement `generate_stream` using OpenAI's asynchronous streaming API, accumulating token usage if possible.
- [ ] Implement robust error handling (RateLimitError, AuthenticationError, APIError) raising standardized internal exceptions.

### Task 2.2: Implement AnthropicProvider
- [ ] Create `anthropic_provider.py`.
- [ ] Install `anthropic` package (`pip install anthropic`).
- [ ] Initialize `Anthropic` async client, fetching API key via `SecretsManager`.
- [ ] Implement `supported_models` mapping models (e.g., `claude-3-haiku-20240307`, `claude-3-5-sonnet-20240620`) to tiers, capabilities, and pricing.
- [ ] Implement `generate` method:
  - Convert generic `messages` format to Anthropic's specific format (system messages separate from user/assistant messages).
  - Handle Claude's specific tool-calling formats.
  - Construct `LLMResponse` and calculate `estimated_cost_usd`.
- [ ] Implement `generate_stream` mapping Anthropic stream events to unified chunk structures.
- [ ] Implement standardized error handling for Anthropic API exceptions.

### Task 2.3: Implement OllamaProvider
- [ ] Create `ollama_provider.py`.
- [ ] Utilize `httpx` or `aiohttp` for async REST calls to `http://localhost:11434`.
- [ ] Implement dynamic model discovery in `__init__` or `supported_models`: hit `/api/tags`, fetch installed models, and heuristically map tags to internal tiers (e.g., `*8b*` -> `FAST_LOCAL`). Default capabilities appropriately (assume basic text gen, unless specific model signatures imply tools/JSON).
- [ ] Implement `generate` mapping `LLMRequest` to Ollama's `/api/chat` endpoint format.
- [ ] Implement `generate_stream` for `/api/chat` with `stream=True`.
- [ ] Ensure local usage calculation marks `estimated_cost_usd` as `0.0`.
- [ ] Add exception handling for connection refused (Ollama not running).

## Phase 3: The API Gateway & Router

### Task 3.1: Build the LLMGateway class
- [ ] Create `gateway.py` with `LLMGateway` class.
- [ ] Implement `__init__` to load active providers (`OpenAIProvider`, `AnthropicProvider`, `OllamaProvider`). Allow dynamic disabling of providers (e.g., if a key is missing, don't crash, just mark provider unavailable).
- [ ] Create a consolidated `available_models` registry that merges `supported_models` from all active providers.

### Task 3.2: Implement Intelligent Routing logic
- [ ] In `LLMGateway.generate(request: LLMRequest, force_model_id: str = None)`, implement the routing mechanism.
- [ ] **Capability Filtering**: If `force_model_id` is None, filter the `available_models` registry for models that possess all `request.required_capabilities`.
- [ ] **Tier Selection**: From the filtered models, select models that match `request.preferred_tier`. If none match, find the closest available tier.
- [ ] **Cost-based Tiebreaking**: If multiple models match the tier and capabilities, pick the one with the lowest estimated cost (based on pricing map).
- [ ] Add a privacy flag: if `request` requires offline execution, route STRICTLY to `OllamaProvider`.

### Task 3.3: Implement Fallback and Retry mechanisms
- [ ] Install/Use `tenacity` for retry logic (`pip install tenacity`).
- [ ] Wrap the provider's `generate` call in a retry loop.
- [ ] **Retry on Transient Errors**: For 429 Rate Limit or 5xx server errors, retry the *same* model with exponential backoff (e.g., up to 3 times).
- [ ] **Fallback Routing**: If retries exhausted or the error is persistent (e.g., model overloaded), catch the exception, and select the *next best* model from the routing list.
- [ ] Ensure `FAST_LOCAL` models are used as a final fallback if cloud providers are unreachable and capabilities allow.

## Phase 4: Metering & Cost Control

### Task 4.1: Create CostTracker service
- [ ] Create `cost_tracker.py`.
- [ ] Initialize an SQLite database (`usage_logs.db`) utilizing `aiosqlite` or `sqlalchemy` for async access.
- [ ] Create a table `usage_log`: `id` (PK), `timestamp`, `agent_id` (optional), `session_id`, `model_used`, `provider`, `prompt_tokens`, `completion_tokens`, `total_tokens`, `estimated_cost_usd`.
- [ ] Create a table `budgets`: `scope` (agent_id, session_id, or global), `limit_usd`, `current_spend_usd`.
- [ ] Implement `log_usage(response: LLMResponse, session_id: str, agent_id: str)` to async insert records and update `current_spend_usd` in `budgets`.

### Task 4.2: Implement budget enforcement logic
- [ ] Add `CostTracker` instance to `LLMGateway`.
- [ ] In `LLMGateway.generate()`, add a pre-flight check:
  - Query `CostTracker.check_budget(session_id, agent_id)`.
  - If `global` budget exceeded, raise `BudgetExceededError` or force `request.preferred_tier = FAST_LOCAL` depending on engine configuration.
  - If `agent` budget exceeded, block request and return an error response for that specific agent.
- [ ] For `generate_stream`, calculate and log usage *after* the stream completes by counting the yielded tokens.

### Task 4.3: Create CLI tools/API endpoints
- [ ] Create `cli.py` for gateway administration.
- [ ] Implement `agy usage show --session <id>` to query `CostTracker` and print a table of token usage and costs.
- [ ] Implement `agy budget set --scope <global|agent_id> --amount <usd>` to update the `budgets` table.
- [ ] Implement `agy models list` to print the consolidated model registry from the gateway, showing status (Online/Offline) and costs.

## Security & Verification
- [ ] **Audit Logs**: Review all logging calls to ensure `messages` content (which may contain PII) is NOT logged in plain text debug logs by default; only log usage metadata.
- [ ] **API Key Audit**: Verify no secrets are echoed in stack traces or exception messages from the providers.
- [ ] **Local Fallback Privacy**: Write a unit test ensuring that a request marked with `Privacy=Strict` is never routed to a cloud provider, even as a fallback.
