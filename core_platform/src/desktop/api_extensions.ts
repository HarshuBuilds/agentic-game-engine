import type { Express, Request, Response, NextFunction } from 'express';
import { randomUUID } from 'node:crypto';
import type { EngineDatabase } from '../db/database.js';
import type { PreferencesRepository } from '../db/preferences_repository.js';
import type { ProjectRepository } from '../db/project_repository.js';
import { SecretsManager } from '../secrets/secrets_manager.js';
import { OSSecretsVault } from '../secrets/os_vault.js';
import { LLMGateway } from '../llm/gateway.js';
import type { LLMRequest } from '../llm/types.js';
import { CostTracker } from '../llm/cost_tracker.js';
import { OllamaProvider } from '../llm/providers/ollama_provider.js';
import { OpenAIProvider } from '../llm/providers/openai_provider.js';
import { AnthropicProvider } from '../llm/providers/anthropic_provider.js';
import { GeminiProvider } from '../llm/providers/gemini_provider.js';
import { CustomProvider } from '../llm/providers/custom_provider.js';
import { getToolRegistry } from '../context/tool_registry.js';
import { registerDefaultTools } from '../context/register_default_tools.js';
import { registerPersistedCustomTools } from '../context/tools/utility_tools.js';
import { ProjectIndexer } from '../context/indexer/project_indexer.js';
import { KnowledgeGraph } from '../context/knowledge_graph.js';
import { Orchestrator } from '../orchestration/orchestrator.js';
import {
  AutonomousLoop,
  IntentParser,
  Planner,
  CodeGenAgent,
  SimulatedBuildRunner,
  HeadlessSimGameRunner,
  GodotBuildRunner,
  HeadlessGodotRunner,
  DebuggerAgent,
  QualityGateValidator,
} from '../loop/all.js';
import { ProcessLauncher } from '../bridge/process_manager.js';
import { loadPolicy, reviewAction } from '../security/autonomy_policy.js';
import { applyLoopbackCors } from '../security/origin_guard.js';
import { PrivacyControllerTelemetry } from './telemetry_service.js';
import { registerGodotRoutes } from './godot_routes.js';
import { registerMcpRoutes } from './mcp_routes.js';
import { GodotBridgeManager } from '../bridge/godot_manager.js';
import { registerOpenCodeRoutes } from '../opencode/daemon.js';

export interface PlatformContext {
  db: EngineDatabase;
  preferences: PreferencesRepository;
  projects: ProjectRepository;
  dataDir: string;
}

interface JobRecord {
  id: string;
  kind: 'loop' | 'orchestrate';
  status: 'running' | 'completed' | 'escalated' | 'failed';
  startedAt: string;
  result?: unknown;
  error?: string;
}

/** Autonomy mode → sandbox level handed to the tool registry / PolicyEngine. */
export const SANDBOX_LEVEL_FOR_MODE = {
  assisted: 4 as const,
  balanced: 5 as const,
  autonomous: 5 as const,
};

/** Finished jobs are kept for a while so the UI can still read them, then dropped. */
const JOB_RETENTION_MS = 15 * 60_000;
const MAX_JOBS = 200;

function pruneJobs(jobs: Map<string, JobRecord>): void {
  const now = Date.now();
  for (const [id, job] of jobs) {
    if (job.status === 'running') continue;
    const age = now - Date.parse(job.startedAt);
    if (Number.isFinite(age) && age > JOB_RETENTION_MS) jobs.delete(id);
  }
  // Never let the map grow past the cap: drop the oldest finished entries.
  if (jobs.size <= MAX_JOBS) return;
  const finished = [...jobs.values()]
    .filter((j) => j.status !== 'running')
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  for (const job of finished) {
    if (jobs.size <= MAX_JOBS) break;
    jobs.delete(job.id);
  }
}

/** Loopback-only CORS: this server has no auth, so no web origin may call it. */
function cors(req: Request, res: Response, next: NextFunction): void {
  if (!applyLoopbackCors(req.headers.origin, (name, value) => res.setHeader(name, value))) {
    res.status(403).json({ error: `cross-origin request from '${req.headers.origin}' is not allowed` });
    return;
  }
  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
    return;
  }
  next();
}

export function registerApiExtensions(
  app: Express,
  ctx: PlatformContext & { port?: () => number },
): Map<string, JobRecord> {
  app.use(cors);

  const vault = new OSSecretsVault(ctx.dataDir);
  const secrets = new SecretsManager(vault);
  const safeGet = (key: string): string | null => {
    try { return secrets.getSecret(key); } catch { return null; }
  };
  const costTracker = new CostTracker(ctx.db);
  const gateway = new LLMGateway(
    [
      // The Ollama base URL is user-configurable in settings; it used to be
      // hardcoded so a remote/port-shifted Ollama was never reachable.
      new OllamaProvider(safeGet('ollama_base_url') ?? undefined, undefined),
      new OpenAIProvider(undefined, () => safeGet('openai_api_key')),
      new AnthropicProvider(() => safeGet('anthropic_api_key'), undefined),
      new GeminiProvider(() => safeGet('gemini_api_key'), undefined),
      new CustomProvider({
        baseUrlGetter: () => safeGet('custom_base_url'),
        apiKeyGetter: () => safeGet('custom_api_key'),
        modelNameGetter: () => safeGet('custom_model_name') ?? undefined,
      }),
    ],
    costTracker
  );

  const registry = getToolRegistry();
  // Engine tools become reachable once a bridge manager exists; the shared
  // instance is created below, so `registerDefaultTools` receives a lazy scene
  // API that resolves at call time.
  const lateCtx: { manager?: GodotBridgeManager } = {};
  registerDefaultTools(
    {
      workspaceRoot: ctx.dataDir,
      sceneApi: {
        getContext: () => lateCtx.manager?.scene?.getContext() ?? Promise.reject(new Error('Godot engine not attached')),
        setProperty: (target: string, property: string, value: unknown) =>
          lateCtx.manager?.scene?.setProperty(target, property, value) ?? Promise.reject(new Error('Godot engine not attached')),
        addChild: (parent: string, type: string, name: string) =>
          lateCtx.manager?.scene?.addChild(parent, type, name) ?? Promise.reject(new Error('Godot engine not attached')),
      },
    },
    registry,
  );
  // Custom tools persisted in the data dir were written but never loaded, so
  // "usable after restart" was false.
  try {
    registerPersistedCustomTools(ctx.dataDir);
  } catch (err) {
    console.warn('[age] failed to load persisted custom tools:', err instanceof Error ? err.message : err);
  }

  const indexers = new Map<string, ProjectIndexer>();
  const graphs = new Map<string, KnowledgeGraph>();
  const jobs = new Map<string, JobRecord>();

  const telemetry = new PrivacyControllerTelemetry(ctx.dataDir);

  const llmClientAdapter = {
    complete: async (
      messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>
    ) => {
      // The old code passed the literal 'gateway', so privacy mode rejected
      // *every* call including the local Ollama ones it is meant to allow.
      const res = await gateway.generate({ messages, offlineOnly: telemetry.privacyMode });
      return res.content;
    },
  };

  const findProject = (id: string): { path: string } | null => {
    const all = ctx.projects.getAllProjects();
    const hit = all.find((p) => p.project_id === id);
    return hit ? { path: hit.path } : null;
  };

  // AGENTIC_ENGINE_MOD — bundled AGE Godot binary (age_bridge), or null when
  // nothing resolvable is present so callers can fall back to simulated runs.
  const resolveGodotBin = (): string | null => {
    try {
      return new ProcessLauncher().resolveExecutable();
    } catch {
      return null;
    }
  };

  app.get('/api/llm/models', async (_req, res) => {
    try {
      res.json({ models: await gateway.listAvailableModels() });
    } catch (err) {
      // Vault corruption must not crash the endpoint; quarantine count as no models available.
      res.json({ models: [], warning: (err as Error).message });
    }
  });

  app.post('/api/llm/generate', async (req, res) => {
    try {
      const body = (req.body ?? {}) as LLMRequest;
      // Privacy mode is enforced for HTTP callers too, not only for the
      // internal adapters: cloud providers are refused, local ones allowed.
      const request: LLMRequest = telemetry.privacyMode ? { ...body, offlineOnly: true } : body;
      res.json(await gateway.generate(request));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/llm/usage', (_req, res) => {
    res.json({ summary: costTracker.getUsageSummary(), recent: costTracker.getRecentLogs(50) });
  });

  app.get('/api/llm/budgets', (_req, res) => {
    res.json(costTracker.getBudget());
  });

  app.put('/api/llm/budgets', (req, res) => {
    costTracker.setBudget(req.body ?? {});
    res.json(costTracker.getBudget());
  });

  app.get('/api/secrets/status', (_req, res) => {
    try {
      res.json({ status: secrets.getSecretStatus(), privacy: telemetry.privacyMode });
    } catch (err) {
      res.status(200).json({ status: [], privacy: telemetry.privacyMode, warning: (err as Error).message });
    }
  });

  app.put('/api/secrets/:key', (req, res) => {
    secrets.setSecret(req.params.key, String(req.body?.value ?? ''));
    res.json({ ok: true });
  });

  app.delete('/api/secrets/:key', (req, res) => {
    secrets.deleteSecret(req.params.key);
    res.json({ ok: true });
  });

  app.get('/api/tools', (_req, res) => {
    res.json({
      tools: registry.list().map((t) => ({
        tool_id: t.tool_id,
        name: t.name,
        description: t.description,
        category: t.category,
        risk_level: t.risk_level,
        execution_timeout_ms: t.execution_timeout_ms,
      })),
    });
  });

  app.post('/api/tools/:id/execute', async (req, res) => {
    const tool = registry.get(req.params.id);
    if (!tool) {
      res.status(404).json({ error: `unknown tool '${req.params.id}'` });
      return;
    }
    const mode = telemetry.autonomyMode;
    const policy = loadPolicy({ global: { mode } });
    const targetPath = (req.body?.inputs?.path ?? req.body?.inputs?.workspace_root) as string | undefined;
    const command = req.body?.inputs?.command as string | undefined;
    const review = reviewAction(policy, { toolId: tool.tool_id, targetPath, command });
    if (!review.allowed) {
      res.status(403).json({ error: review.reason, needs_approval: false });
      return;
    }
    // A HIGH/CRITICAL tool or a policy hit needs explicit human approval from
    // this request. `approved: true` is the confirmation the UI's
    // "Approve & Run" sends; anything else is a 202 pending-approval answer.
    const needsHumanApproval = review.needsApproval || tool.requires_approval === true;
    if (needsHumanApproval && req.body?.approved !== true) {
      res.status(202).json({
        needs_approval: true,
        tool_id: tool.tool_id,
        risk_level: tool.risk_level,
        reason: review.reason,
      });
      return;
    }
    const agentId = String(req.body?.agent_id ?? 'desktop_user');
    const workspaceRoot = String(req.body?.workspace_root ?? ctx.dataDir);
    try {
      const result = await registry.executeTool(tool.tool_id, req.body?.inputs ?? {}, {
        agent_id: agentId,
        session_id: 'ui',
        workspace_root: workspaceRoot,
        // Confined to the workspace root unless the user asked for autonomy.
        sandbox: { level: SANDBOX_LEVEL_FOR_MODE[mode] },
        // The registry's own approval gate is satisfied by the same explicit
        // `approved` flag — never by an unconditional `true`, which would have
        // silently defeated `requires_approval` tools like custom_tool_register.
        requestApproval: async () => req.body?.approved === true,
      });
      telemetry.audit('tool_executed', {
        tool_id: tool.tool_id,
        ok: result.ok,
        mode,
        workspace_root: workspaceRoot,
        error: result.error?.message,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/index/reindex', (req, res) => {
    const projectPath = String(req.body?.project_path ?? '');
    if (!projectPath) {
      res.status(400).json({ error: 'project_path required' });
      return;
    }
    let indexer = indexers.get(projectPath);
    if (!indexer) {
      indexer = new ProjectIndexer(projectPath, ctx.db.db);
      indexers.set(projectPath, indexer);
    }
    try {
      indexer.reindexAll();
      res.json({ stats: indexer.stats() });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/search', async (req, res) => {
    const projectPath = String(req.query.project ?? '');
    const q = String(req.query.q ?? '');
    const indexer = indexers.get(projectPath);
    if (!indexer) {
      res.json({ results: [], note: 'index not built for this project' });
      return;
    }
    res.json({ results: await indexer.search(q, {}, 10) });
  });

  app.post('/api/graph/query', (req, res) => {
    const projectPath = String(req.body?.project ?? '');
    let graph = graphs.get(projectPath);
    if (!graph) {
      graph = new KnowledgeGraph();
      graphs.set(projectPath, graph);
    }
    res.json({ result: graph.query(req.body?.pattern ?? {}) });
  });

  app.post('/api/orchestrate/start', async (req, res) => {
    const projectId = String(req.body?.project_id ?? '');
    const prompt = String(req.body?.prompt ?? '');
    const row = findProject(projectId);
    if (!row || !prompt) {
      res.status(400).json({ error: 'project_id and prompt required' });
      return;
    }
    const orch = new Orchestrator({ llmClient: llmClientAdapter, pollIntervalMs: 100 });
    const job: JobRecord = { id: randomUUID(), kind: 'orchestrate', status: 'running', startedAt: new Date().toISOString() };
    pruneJobs(jobs);
    jobs.set(job.id, job);
    void (async () => {
      try {
        const graph = await orch.bootstrapFromPrompt(row.path, prompt);
        await orch.start();
        // A build legitimately takes minutes; the old 2-minute cap marked live
        // runs as failed and froze their snapshot mid-flight.
        await orch.waitForIdle(Number(req.body?.timeout_ms ?? 15 * 60_000));
        await orch.stop();
        job.status = 'completed';
        job.result = { stats: graph.stats(), snapshot: graph.toJSON() };
      } catch (e) {
        job.status = 'failed';
        job.error = (e as Error).message;
      } finally {
        void orch.stop().catch(() => undefined);
      }
    })();
    res.json({ run_id: job.id });
  });

  app.post('/api/loop/run', (req, res) => {
    const projectId = String(req.body?.project_id ?? '');
    const prompt = String(req.body?.prompt ?? '');
    const phaseTimeoutMs = Number(req.body?.phase_timeout_ms ?? 120000);
    const row = findProject(projectId);
    if (!row || !prompt) {
      res.status(400).json({ error: 'project_id and prompt required' });
      return;
    }
    // AGENTIC_ENGINE_MOD — real runners hit the bundled AGE Godot binary when
    // it can be resolved; simulated runners keep the loop usable without it.
    const godotBin = resolveGodotBin();
    const loop = new AutonomousLoop(
      {
        intentParser: new IntentParser(llmClientAdapter),
        planner: new Planner(),
        codegen: new CodeGenAgent(),
        buildRunner: godotBin ? new GodotBuildRunner(godotBin) : new SimulatedBuildRunner(),
        gameRunner: godotBin ? new HeadlessGodotRunner(godotBin) : new HeadlessSimGameRunner(),
        debuggerAgent: new DebuggerAgent(),
        qualityGate: new QualityGateValidator(),
      },
      { phaseTimeoutMs, onPhase: (ph, st) => telemetry.audit('loop_phase', { phase: ph, status: st }) }
    );
    const job: JobRecord = { id: randomUUID(), kind: 'loop', status: 'running', startedAt: new Date().toISOString() };
    pruneJobs(jobs);
    jobs.set(job.id, job);
    void loop
      .run(prompt, row.path)
      .then((r) => {
        job.status = r.status === 'completed' ? 'completed' : 'escalated';
        job.result = r;
      })
      .catch((e) => {
        job.status = 'failed';
        job.error = (e as Error).message;
      });
    res.json({ loop_id: job.id });
  });

  app.get('/api/jobs/:id', (req, res) => {
    const job = jobs.get(req.params.id);
    if (!job) {
      res.status(404).json({ error: 'unknown job' });
      return;
    }
    res.json(job);
  });

  app.get('/api/security/policy', (_req, res) => {
    res.json(loadPolicy({ global: { mode: telemetry.autonomyMode } }));
  });

  app.put('/api/security/mode', (req, res) => {
    const mode = String(req.body?.mode ?? 'balanced');
    if (!['assisted', 'balanced', 'autonomous'].includes(mode)) {
      res.status(400).json({ error: 'invalid mode' });
      return;
    }
    telemetry.setAutonomyMode(mode as 'assisted' | 'balanced' | 'autonomous');
    res.json({ mode });
  });

  app.put('/api/security/privacy', (req, res) => {
    telemetry.setPrivacyMode(Boolean(req.body?.enabled));
    res.json({ privacy: telemetry.privacyMode });
  });

  app.get('/api/security/audit', (_req, res) => {
    res.json({ entries: telemetry.readAudit(50) });
  });

  // One shared bridge manager: HTTP godot routes and the MCP endpoint attach to
  // the same engine instance.
  const sharedGodotManager = new GodotBridgeManager();
  lateCtx.manager = sharedGodotManager;
  registerGodotRoutes(app, { ...ctx, manager: sharedGodotManager });
  registerMcpRoutes(app, () => sharedGodotManager);
  registerOpenCodeRoutes(app, {
    // Resolved at daemon-spawn time (after listen); the orchestrator supplies
    // the lazy port getter because Express has no address() before listen.
    mcpUrl: () => {
      const port = ctx.port?.();
      if (!port || port <= 0) return null;
      return `http://127.0.0.1:${port}/mcp`;
    },
  });

  return jobs;
}
