# Module 4: LLM Provider Abstraction & Gateway
## Detailed Specification

### 1. Introduction
The LLM Provider Abstraction & Gateway module serves as the centralized communication hub for all Large Language Model interactions within the Agentic Game Engine. It decouples the engine's core logic from specific AI vendors (OpenAI, Anthropic, Gemini, local models), providing a unified interface, intelligent routing, cost control, and secure credential management.

### 2. Architectural Decisions
*   **Provider Agnostic Interface:** All interactions with LLMs will happen through a standardized `LLMProviderInterface`. This allows seamlessly swapping or upgrading models without changing agent logic.
*   **Intelligent Gateway/Router:** A central gateway service that routes requests based on task complexity, cost constraints, model availability, and latency requirements.
*   **Local-First / Hybrid Capability:** Native support for local AI via Ollama to enable offline capabilities, reduce latency for simple tasks, and ensure privacy for sensitive data.
*   **OS-Native Secrets Management:** Credentials (API keys) are never hardcoded or stored in plain text configuration files. The engine integrates with OS-level secure keystores (e.g., Windows Credential Manager, macOS Keychain, Linux Secret Service).
*   **Token & Cost Accounting:** Every request is metered. The gateway tracks token usage and estimates costs to enforce budgets at the agent, session, and global levels.

### 3. Core Components & Data Structures

#### 3.1 Data Structures

```python
from enum import Enum
from typing import List, Dict, Any, Optional
from pydantic import BaseModel

class ModelCapability(Enum):
    TEXT_GENERATION = "text_generation"
    JSON_MODE = "json_mode"
    VISION = "vision"
    TOOL_CALLING = "tool_calling"
    EMBEDDINGS = "embeddings"

class ModelTier(Enum):
    FAST_LOCAL = 1      # e.g., Llama3 8B via Ollama
    FAST_CLOUD = 2      # e.g., GPT-3.5, Haiku, Gemini Flash
    REASONING = 3       # e.g., GPT-4o, Claude 3.5 Sonnet
    HEAVY_REASONING = 4 # e.g., Claude 3 Opus, o1-preview

class LLMRequest(BaseModel):
    messages: List[Dict[str, str]]
    temperature: float = 0.7
    max_tokens: Optional[int] = None
    required_capabilities: List[ModelCapability] = []
    preferred_tier: Optional[ModelTier] = None
    tools: Optional[List[Dict[str, Any]]] = None
    response_format: Optional[Dict[str, str]] = None # e.g., {"type": "json_object"}

class TokenUsage(BaseModel):
    prompt_tokens: int
    completion_tokens: int
    total_tokens: int
    estimated_cost_usd: float

class LLMResponse(BaseModel):
    content: str
    tool_calls: Optional[List[Dict[str, Any]]] = None
    usage: TokenUsage
    model_used: str
    provider: str
```

#### 3.2 LLMProviderInterface

The base abstraction that all provider implementations must inherit from.

```python
from abc import ABC, abstractmethod

class LLMProviderInterface(ABC):
    @property
    @abstractmethod
    def provider_name(self) -> str:
        pass

    @property
    @abstractmethod
    def supported_models(self) -> Dict[str, Dict[str, Any]]:
        # Returns model names and their capabilities/pricing
        pass

    @abstractmethod
    async def generate(self, request: LLMRequest, model_id: str) -> LLMResponse:
        pass

    @abstractmethod
    async def generate_stream(self, request: LLMRequest, model_id: str):
        # Async generator for streaming responses
        pass
```

### 4. Detailed Component Procedures

#### 4.1 Intelligent Model Routing
The Gateway is responsible for selecting the optimal model for a given `LLMRequest` if a specific model isn't hard-requested.

1.  **Capability Filtering:** Filter the pool of available models based on `request.required_capabilities` (e.g., if `JSON_MODE` is required, exclude models that don't support it).
2.  **Tier Matching:** If `preferred_tier` is specified, select the best available model within that tier.
3.  **Fallback Logic:** If the primary model fails (timeout, API error, rate limit), the gateway automatically falls back to the next available model in the same tier, or degrades gracefully to a lower tier if configured to do so.
4.  **Load Balancing (Local):** For local models (Ollama), check GPU VRAM usage and queue depth before routing heavy requests.

#### 4.2 Local AI Integration (Ollama)
*   **Discovery:** On startup, the Gateway pings the local Ollama instance (`http://localhost:11434/api/tags`) to discover downloaded models.
*   **Mapping:** Maps Ollama model tags (e.g., `llama3:8b`) to internal engine tiers (`FAST_LOCAL`).
*   **Execution:** Translates the `LLMRequest` into Ollama's REST API format. Handles streaming and context window management specifically for local context limits.

#### 4.3 OS-Native Secrets Management
Instead of `.env` files for API keys, the engine uses a Secrets Manager utility.
*   **Implementation:** Utilizes cross-platform libraries (e.g., `keyring` in Python).
*   **Retrieval:** When a provider is initialized (e.g., `OpenAIProvider`), it requests the key via `secrets_manager.get_secret("openai_api_key")`.
*   **Setup UI/CLI:** A dedicated CLI command or Setup UI prompts the user to enter keys securely upon first launch, storing them in the OS credential vault.

#### 4.4 Token & Cost Controls
*   **Token Counting:** For local estimation before sending, use lightweight tokenizers (like `tiktoken` for OpenAI, or character-heuristics for local models).
*   **Cost Calculation:** The Gateway maintains a pricing matrix (cost per 1k prompt/completion tokens) updated via configuration.
*   **Budget Enforcement:** 
    *   **Agent Budget:** Limits how much a specific NPC/Agent can spend per session.
    *   **Global Budget:** A hard kill-switch. If total session cost exceeds $X, the gateway halts all cloud requests and forces routing to `FAST_LOCAL` models or pauses the simulation.
*   **Logging:** Every `LLMResponse.usage` is logged to a local SQLite database for analytics and billing review.

### 5. Task Breakdowns

#### Phase 1: Core Abstractions & Secrets
*   [ ] **Task 1.1:** Implement OS-Native Secrets Manager wrapper (Windows Credential Manager, macOS Keychain, Linux Secret Service).
*   [ ] **Task 1.2:** Define Pydantic models (`LLMRequest`, `LLMResponse`, `TokenUsage`, Enums).
*   [ ] **Task 1.3:** Create the abstract `LLMProviderInterface`.

#### Phase 2: Provider Implementations
*   [ ] **Task 2.1:** Implement `OpenAIProvider` (GPT-3.5, GPT-4o) handling tools, vision, and JSON mode.
*   [ ] **Task 2.2:** Implement `AnthropicProvider` (Claude 3 family).
*   [ ] **Task 2.3:** Implement `OllamaProvider` for local models, including dynamic model discovery on localhost.

#### Phase 3: The API Gateway & Router
*   [ ] **Task 3.1:** Build the `LLMGateway` class that initializes and holds references to all active providers.
*   [ ] **Task 3.2:** Implement the Intelligent Routing logic (capability filtering, tier selection).
*   [ ] **Task 3.3:** Implement Fallback and Retry mechanisms with exponential backoff.

#### Phase 4: Metering & Cost Control
*   [ ] **Task 4.1:** Create the `CostTracker` service backed by SQLite to record token usage.
*   [ ] **Task 4.2:** Implement budget enforcement logic within the `LLMGateway.generate()` method (pre-flight checks).
*   [ ] **Task 4.3:** Create CLI tools/API endpoints to report current usage and configure budgets.

### 6. Security Considerations
*   API keys must NEVER be logged to console or log files.
*   When falling back from a Cloud model to a Local model, ensure no data privacy loss, but when falling back from Local to Cloud, verify that the data being sent doesn't violate user privacy settings (e.g., "Offline Mode Only" flags).
