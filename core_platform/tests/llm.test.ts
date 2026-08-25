import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EngineDatabase } from '../src/db/database.js';
import { OSSecretsVault } from '../src/secrets/os_vault.js';
import { SecretsManager } from '../src/secrets/secrets_manager.js';
import { OpenAIProvider } from '../src/llm/providers/openai_provider.js';
import { AnthropicProvider } from '../src/llm/providers/anthropic_provider.js';
import { GeminiProvider } from '../src/llm/providers/gemini_provider.js';
import { OllamaProvider } from '../src/llm/providers/ollama_provider.js';
import { Router, NoLocalProviderError } from '../src/llm/router.js';
import { CostTracker, BudgetExceededError, type UsageLogEntry } from '../src/llm/cost_tracker.js';
import { LLMGateway } from '../src/llm/gateway.js';
import { estimateTokens } from '../src/llm/token_estimator.js';
import { calcCost } from '../src/llm/pricing_matrix.js';
import type { FetchLike, FetchResponseLike } from '../src/llm/provider_interface.js';
import { ModelCapability, ModelTier, type LLMRequest } from '../src/llm/types.js';

let tmpDir: string;
let engine: EngineDatabase;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'age-llm-'));
  engine = new EngineDatabase(path.join(tmpDir, 'engine.db'));
});

afterEach(() => {
  engine.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function jsonResponse(payload: unknown, status = 200): FetchResponseLike {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: 'test',
    json: async () => payload,
    text: async () => JSON.stringify(payload),
    body: null,
  };
}

function chunkedResponse(chunks: string[]): FetchResponseLike {
  const encoder = new TextEncoder();
  let index = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index < chunks.length) controller.enqueue(encoder.encode(chunks[index]));
      index += 1;
      if (index >= chunks.length) controller.close();
    },
  });
  return { ok: true, status: 200, statusText: 'test', json: async () => ({}), text: async () => '', body };
}

class RecordingFetch {
  readonly calls: Array<{ url: string; init?: RequestInit }> = [];
  readonly fn: FetchLike;

  constructor(handler: (url: string, init?: RequestInit) => FetchResponseLike | Promise<FetchResponseLike>) {
    this.fn = async (url, init) => {
      this.calls.push({ url, init });
      return await handler(url, init);
    };
  }

  bodies(): Array<Record<string, unknown>> {
    return this.calls.map((call) => JSON.parse(String(call.init?.body ?? '{}')) as Record<string, unknown>);
  }
}

const keyGetter = () => 'sk-test-key';

function makeRequest(overrides: Partial<LLMRequest> = {}): LLMRequest {
  return { messages: [{ role: 'user', content: 'Write a short quest hook' }], ...overrides };
}

describe('token estimator', () => {
  it('estimates roughly chars/4 for strings', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('a'.repeat(40))).toBe(10);
    expect(estimateTokens('abcdefgh')).toBe(2);
  });

  it('estimates messages with per-message overhead', () => {
    const messages = [
      { role: 'system' as const, content: 'x'.repeat(20) },
      { role: 'user' as const, content: 'y'.repeat(8) },
    ];
    expect(estimateTokens(messages)).toBe(4 + 5 + 4 + 2);
  });
});

describe('pricing matrix', () => {
  it('computes cost from per-1k rates', () => {
    expect(calcCost('gpt-4o', 1000, 1000)).toBeCloseTo(0.0025 + 0.01, 9);
    expect(calcCost('gpt-4o-mini', 1000, 1000)).toBeCloseTo(0.00015 + 0.0006, 9);
    expect(calcCost('claude-3-opus', 2000, 1000)).toBeCloseTo(0.03 + 0.075, 9);
  });

  it('charges zero for local and unknown models', () => {
    expect(calcCost('llama3.1:8b', 5000, 5000)).toBe(0);
    expect(calcCost('totally-unknown-model', 1000, 1000)).toBe(0);
  });

  it('matches prefixed model ids like dated claude versions', () => {
    expect(calcCost('claude-3-5-haiku-20241022', 1000, 0)).toBeCloseTo(0.0008, 9);
  });
});

describe('router', () => {
  it('prefers gpt-4o-mini over gpt-4o on FAST_CLOUD tier and cost', async () => {
    const openai = new OpenAIProvider(undefined, keyGetter);
    const selections = await new Router().selectModel(makeRequest({ preferred_tier: ModelTier.FAST_CLOUD }), [openai]);
    expect(selections[0].model.id).toBe('gpt-4o-mini');
    expect(selections[selections.length - 1].model.id).toBe('o1');
    expect(selections.map((s) => s.model.id)).toEqual(expect.arrayContaining(['gpt-4o', 'o3-mini']));
  });

  it('capability filter excludes models lacking VISION', async () => {
    const providers = [new OpenAIProvider(undefined, keyGetter), new AnthropicProvider(keyGetter)];
    const selections = await new Router().selectModel(
      makeRequest({ required_capabilities: [ModelCapability.VISION] }),
      providers,
    );
    const ids = selections.map((s) => s.model.id);
    expect(ids).not.toContain('o1');
    expect(ids).not.toContain('o3-mini');
    expect(ids).toEqual(expect.arrayContaining(['gpt-4o', 'gpt-4o-mini', 'claude-3-5-sonnet', 'claude-3-opus']));
  });

  it('explicit model override restricts to that model only', async () => {
    const providers = [new OpenAIProvider(undefined, keyGetter), new AnthropicProvider(keyGetter)];
    const selections = await new Router().selectModel(makeRequest({ model: 'claude-3-opus' }), providers);
    expect(selections).toHaveLength(1);
    expect(selections[0].provider.providerName).toBe('anthropic');
  });

  it('offlineOnly throws NoLocalProviderError when ollama is unavailable', async () => {
    const deadOllama = new OllamaProvider('http://127.0.0.1:1', async () => {
      throw new TypeError('connect ECONNREFUSED');
    });
    const providers = [new OpenAIProvider(undefined, keyGetter), deadOllama];
    await expect(new Router().selectModel(makeRequest({ offlineOnly: true }), providers)).rejects.toThrow(NoLocalProviderError);
  });
});

describe('providers', () => {
  it('openai generate parses choices, tool calls and usage', async () => {
    const recorder = new RecordingFetch(() =>
      jsonResponse({
        choices: [
          {
            message: {
              content: 'The lighthouse flickers.',
              tool_calls: [{ id: 'call_1', function: { name: 'spawn_npc', arguments: '{"name":"Ferryman"}' } }],
            },
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      }),
    );
    const provider = new OpenAIProvider(undefined, keyGetter, recorder.fn);
    const response = await provider.generate(makeRequest({ tools: [{ name: 'spawn_npc', parameters: {} }] }), 'gpt-4o');
    expect(response.content).toBe('The lighthouse flickers.');
    expect(response.tool_calls?.[0]).toEqual({ id: 'call_1', name: 'spawn_npc', arguments: '{"name":"Ferryman"}' });
    expect(response.usage.prompt_tokens).toBe(10);
    expect(response.usage.total_tokens).toBe(15);
    expect(response.usage.estimated_cost_usd).toBeCloseTo(calcCost('gpt-4o', 10, 5), 9);
    expect(recorder.calls[0].url).toBe('https://api.openai.com/v1/chat/completions');
    expect(recorder.calls[0].init?.headers).toMatchObject({ authorization: 'Bearer sk-test-key' });
  });

  it('anthropic moves system to top-level param and maps usage fields', async () => {
    const recorder = new RecordingFetch(() =>
      jsonResponse({
        content: [
          { type: 'text', text: 'A storm rolls in.' },
          { type: 'tool_use', id: 'toolu_1', name: 'roll_dice', input: { sides: 20 } },
        ],
        usage: { input_tokens: 7, output_tokens: 3 },
      }),
    );
    const provider = new AnthropicProvider(keyGetter, undefined, recorder.fn);
    const request = makeRequest({
      messages: [
        { role: 'system', content: 'You are the game master' },
        { role: 'user', content: 'Set the scene' },
      ],
    });
    const response = await provider.generate(request, 'claude-3-5-sonnet');
    expect(response.content).toBe('A storm rolls in.');
    expect(response.usage.prompt_tokens).toBe(7);
    expect(response.usage.completion_tokens).toBe(3);
    const body = recorder.bodies()[0];
    expect(body.system).toBe('You are the game master');
    expect(JSON.stringify(body.messages)).not.toContain('game master');
    expect(recorder.calls[0].init?.headers).toMatchObject({ 'x-api-key': 'sk-test-key', 'anthropic-version': '2023-06-01' });
  });

  it('gemini generate parses parts and usageMetadata', async () => {
    const recorder = new RecordingFetch(() =>
      jsonResponse({
        candidates: [{ content: { parts: [{ text: 'Gemini greets you' }] } }],
        usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 4, totalTokenCount: 13 },
      }),
    );
    const provider = new GeminiProvider(keyGetter, recorder.fn);
    const response = await provider.generate(makeRequest(), 'gemini-2.0-flash');
    expect(response.content).toBe('Gemini greets you');
    expect(response.usage.prompt_tokens).toBe(9);
    expect(response.usage.completion_tokens).toBe(4);
    expect(response.usage.estimated_cost_usd).toBeCloseTo(calcCost('gemini-2.0-flash', 9, 4), 9);
    expect(recorder.calls[0].url).toContain(':generateContent?key=');
  });

  it('ollama discovers models as FAST_LOCAL with zero cost', async () => {
    const recorder = new RecordingFetch((url) => {
      if (String(url).endsWith('/api/tags')) {
        return jsonResponse({ models: [{ name: 'llama3.1:8b' }, { name: 'llava:13b' }] });
      }
      return jsonResponse({ error: 'unexpected' });
    });
    const provider = new OllamaProvider('http://127.0.0.1:11434', recorder.fn);
    const models = await provider.discoverModels();
    expect(models.map((model) => model.id)).toEqual(['llama3.1:8b', 'llava:13b']);
    expect(provider.supportedModels().every((model) => model.tier === ModelTier.FAST_LOCAL)).toBe(true);
    expect(provider.supportedModels().every((model) => model.input_per_1k_usd === 0)).toBe(true);
    expect(models.find((model) => model.id === 'llava:13b')?.capabilities).toContain(ModelCapability.VISION);

    expect(await provider.isAvailable()).toBe(true);
  });

  it('ollama isAvailable returns false within timeout when server unreachable', async () => {
    const provider = new OllamaProvider('http://127.0.0.1:1', async () => {
      throw new TypeError('connect ECONNREFUSED');
    });
    expect(await provider.isAvailable()).toBe(false);
  });

  it('openai stream parses SSE frames split across chunk boundaries', async () => {
    const recorder = new RecordingFetch(() =>
      chunkedResponse([
        'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\nda',
        'ta: {"choices":[{"delta":{"content":"lo"}}]}\n\ndata: {"choi',
        'ces":[{"delta":{}}]}\n\n',
        'data: [DONE]\n\n',
      ]),
    );
    const provider = new OpenAIProvider(undefined, keyGetter, recorder.fn);
    const chunks = [];
    for await (const chunk of provider.generateStream(makeRequest(), 'gpt-4o-mini')) chunks.push(chunk);
    expect(chunks[chunks.length - 1].done).toBe(true);
    expect(chunks.filter((chunk) => !chunk.done).map((chunk) => chunk.delta).join('')).toBe('Hello');
    expect(recorder.bodies()[0].stream).toBe(true);
  });

  it('ollama chat streams NDJSON deltas', async () => {
    const recorder = new RecordingFetch(() =>
      chunkedResponse([
        '{"message":{"content":"he"},"done":false}\n',
        '{"message":{"content":"y"},"done":false}\n{"message":{"content":"!"},"done":true,"eval_count":4,"prompt_eval_count":9}\n',
      ]),
    );
    const provider = new OllamaProvider('http://127.0.0.1:11434', recorder.fn);
    const chunks = [];
    for await (const chunk of provider.generateStream(makeRequest(), 'llama3.1:8b')) chunks.push(chunk);
    expect(chunks[chunks.length - 1].done).toBe(true);
    expect(chunks.map((chunk) => chunk.delta).join('')).toBe('hey!');
  });
});

describe('cost tracker', () => {
  it('logs usage, summarizes and lists recent entries', () => {
    const tracker = new CostTracker(engine);
    const entry: UsageLogEntry = {
      provider: 'openai',
      model: 'gpt-4o',
      prompt_tokens: 100,
      completion_tokens: 50,
      total_tokens: 150,
      cost_usd: 0.0075,
      session_id: 'sess-1',
      agent_id: 'agent-9',
    };
    tracker.logUsage(entry);
    tracker.logUsage({ ...entry, session_id: null, agent_id: null });

    const summary = tracker.getUsageSummary();
    expect(summary.requests).toBe(2);
    expect(summary.total_tokens).toBe(300);
    expect(summary.total_cost_usd).toBeCloseTo(0.015, 9);

    const recent = tracker.getRecentLogs(1);
    expect(recent).toHaveLength(1);
    expect(recent[0].model).toBe('gpt-4o');
    expect(recent[0].session_id).toBeNull();

    const sinceNow = tracker.getUsageSummary(new Date(Date.now() + 60_000));
    expect(sinceNow.requests).toBe(0);
  });

  it('budget check blocks when monthly spend reaches the limit', () => {
    const tracker = new CostTracker(engine);
    expect(tracker.checkBudget().allowed).toBe(true);

    tracker.setBudget({ enabled: true, monthly_limit_usd: 0.001 });
    expect(tracker.getBudget()).toEqual({ enabled: true, monthly_limit_usd: 0.001 });

    tracker.logUsage({
      provider: 'openai',
      model: 'gpt-4o',
      prompt_tokens: 400,
      completion_tokens: 400,
      total_tokens: 800,
      cost_usd: 5.0,
    });
    const check = tracker.checkBudget();
    expect(check.allowed).toBe(false);
    expect(check.total_spend).toBeCloseTo(5.0, 9);
    expect(check.limit).toBeCloseTo(0.001, 9);

    tracker.setBudget({ enabled: false, monthly_limit_usd: 0.001 });
    expect(tracker.checkBudget().allowed).toBe(true);
  });
});

describe('gateway', () => {
  it('retries retryable failures then succeeds', async () => {
    let attempts = 0;
    const recorder = new RecordingFetch(async () => {
      attempts += 1;
      if (attempts < 3) throw new TypeError('network hiccup');
      return jsonResponse({
        choices: [{ message: { content: 'hello from openai' } }],
        usage: { prompt_tokens: 6, completion_tokens: 3, total_tokens: 9 },
      });
    });
    const gateway = new LLMGateway([new OpenAIProvider(undefined, keyGetter, recorder.fn)], undefined, undefined, {
      retry_base_delay_ms: 1,
    });
    const response = await gateway.generate(makeRequest());
    expect(response.content).toBe('hello from openai');
    expect(attempts).toBe(3);
  });

  it('does not exhaust retries on non-retryable client errors', async () => {
    let openaiCalls = 0;
    const openaiRecorder = new RecordingFetch(async () => {
      openaiCalls += 1;
      return jsonResponse({ error: { message: 'bad request shape' } }, 400);
    });
    const anthropicRecorder = new RecordingFetch(() =>
      jsonResponse({ content: [{ type: 'text', text: 'hi from claude' }], usage: { input_tokens: 4, output_tokens: 2 } }),
    );
    const gateway = new LLMGateway(
      [new OpenAIProvider(undefined, keyGetter, openaiRecorder.fn), new AnthropicProvider(keyGetter, undefined, anthropicRecorder.fn)],
      undefined,
      undefined,
      { retry_base_delay_ms: 1 },
    );
    const response = await gateway.generate(makeRequest({ max_tokens: 32 }));
    expect(response.content).toBe('hi from claude');
    expect(openaiCalls).toBe(1);
    expect(openaiRecorder.bodies()[0].max_tokens).toBe(32);
  });

  it('cascades fallbacks after exhausting retries on the primary', async () => {
    const openaiRecorder = new RecordingFetch(() => jsonResponse({ error: { message: 'overloaded' } }, 503));
    const anthropicRecorder = new RecordingFetch(() =>
      jsonResponse({ content: [{ type: 'text', text: 'claude saved the day' }], usage: { input_tokens: 5, output_tokens: 5 } }),
    );
    const gateway = new LLMGateway(
      [new OpenAIProvider(undefined, keyGetter, openaiRecorder.fn), new AnthropicProvider(keyGetter, undefined, anthropicRecorder.fn)],
      undefined,
      undefined,
      { retry_base_delay_ms: 1 },
    );
    const response = await gateway.generate(makeRequest({ preferred_tier: ModelTier.REASONING }));
    expect(response.provider).toBe('anthropic');
    expect(openaiRecorder.calls).toHaveLength(3);
    expect(anthropicRecorder.calls).toHaveLength(1);
  });

  it('throws BudgetExceededError before calling any provider when budget exhausted', async () => {
    const tracker = new CostTracker(engine);
    tracker.setBudget({ enabled: true, monthly_limit_usd: 0.001 });
    tracker.logUsage({
      provider: 'openai',
      model: 'gpt-4o',
      prompt_tokens: 10_000,
      completion_tokens: 10_000,
      total_tokens: 20_000,
      cost_usd: 125,
    });
    const recorder = new RecordingFetch(() => jsonResponse({ choices: [] }));
    const gateway = new LLMGateway([new OpenAIProvider(undefined, keyGetter, recorder.fn)], tracker, undefined, {
      retry_base_delay_ms: 1,
    });
    await expect(gateway.generate(makeRequest())).rejects.toThrow(BudgetExceededError);
    expect(recorder.calls).toHaveLength(0);
  });

  it('routes by cost, logs usage after success and honors explicit model override', async () => {
    const tracker = new CostTracker(engine);
    const recorder = new RecordingFetch(() =>
      jsonResponse({
        choices: [{ message: { content: 'mini reply' } }],
        usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 },
      }),
    );
    const secrets = new SecretsManager(new OSSecretsVault(tmpDir));
    const gateway = new LLMGateway([new OpenAIProvider(undefined, keyGetter, recorder.fn)], tracker, secrets, {
      retry_base_delay_ms: 1,
    });
    const response = await gateway.generate(
      makeRequest({ preferred_tier: ModelTier.FAST_CLOUD, session_id: 'sess-42', agent_id: 'agent-7' }),
    );
    expect(response.model_used).toBe('gpt-4o-mini');
    expect(response.provider).toBe('openai');

    const logs = tracker.getRecentLogs(1);
    expect(logs[0].model).toBe('gpt-4o-mini');
    expect(logs[0].prompt_tokens).toBe(12);
    expect(logs[0].session_id).toBe('sess-42');
    expect(logs[0].agent_id).toBe('agent-7');
    expect(logs[0].cost_usd).toBeCloseTo(calcCost('gpt-4o-mini', 12, 8), 9);

    const override = await gateway.generate(makeRequest({ model: 'o1' }));
    expect(override.model_used).toBe('o1');
    const lastBody = recorder.bodies()[recorder.bodies().length - 1];
    expect(lastBody.model).toBe('o1');
  });

  it('offlineOnly strips cloud providers end-to-end and throws without a local server', async () => {
    const openaiRecorder = new RecordingFetch(() => jsonResponse({ choices: [{ message: { content: 'cloud leak' } }] }));
    const deadOllama = new OllamaProvider('http://127.0.0.1:1', async () => {
      throw new TypeError('connect ECONNREFUSED');
    });
    const gateway = new LLMGateway(
      [new OpenAIProvider(undefined, keyGetter, openaiRecorder.fn), deadOllama],
      undefined,
      undefined,
      { retry_base_delay_ms: 1 },
    );
    await expect(gateway.generate(makeRequest({ offlineOnly: true }))).rejects.toThrow(NoLocalProviderError);
    await expect(gateway.generate(makeRequest({ privacyStrict: true }))).rejects.toThrow(NoLocalProviderError);
    expect(openaiRecorder.calls).toHaveLength(0);
  });

  it('generateStream logs estimated usage at stream end', async () => {
    const tracker = new CostTracker(engine);
    const recorder = new RecordingFetch(() =>
      chunkedResponse(['data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n', 'data: {"choices":[{"delta":{"content":"lo"}}]}\n\n', 'data: [DONE]\n\n']),
    );
    const gateway = new LLMGateway([new OpenAIProvider(undefined, keyGetter, recorder.fn)], tracker, undefined, {
      retry_base_delay_ms: 1,
    });
    const pieces = [];
    for await (const chunk of gateway.generateStream(makeRequest())) pieces.push(chunk.delta);
    expect(pieces.join('')).toBe('Hello');

    const logs = tracker.getRecentLogs(1);
    expect(logs[0].provider).toBe('openai');
    expect(logs[0].completion_tokens).toBe(Math.ceil('Hello'.length / 4));
    expect(tracker.getUsageSummary().requests).toBe(1);
  });

  it('listAvailableModels skips unconfigured and unavailable providers', async () => {
    const deadOllama = new OllamaProvider('http://127.0.0.1:1', async () => {
      throw new TypeError('connect ECONNREFUSED');
    });
    const unconfiguredOpenai = new OpenAIProvider(undefined, () => null);
    const configuredAnthropic = new AnthropicProvider(keyGetter);
    const ollamaRecorder = new RecordingFetch(() => jsonResponse({ models: [{ name: 'qwen2.5:7b' }] }));
    const ollamaUp = new OllamaProvider('http://127.0.0.1:11434', ollamaRecorder.fn);

    const gateway = new LLMGateway([unconfiguredOpenai, configuredAnthropic, deadOllama, ollamaUp]);
    const models = await gateway.listAvailableModels();
    const ids = models.map((model) => model.id);
    expect(ids).toEqual(expect.arrayContaining(['claude-3-5-sonnet', 'qwen2.5:7b']));
    expect(ids.every((id) => !['gpt-4o', 'gpt-4o-mini', 'o1', 'o3-mini'].includes(id))).toBe(true);
  });
});
