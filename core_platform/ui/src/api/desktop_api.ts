import type {
  AuditEntry,
  GodotLogsResult,
  GodotStatus,
  GodotTreeResult,
  JobRecord,
  LlmBudgets,
  LlmGeneratePayload,
  LlmGenerationResult,
  LlmModelInfo,
  LlmUsageResponse,
  OpenCodeRunResult,
  OpenCodeStatus,
  Preferences,
  ProjectRecord,
  SearchHit,
  SecretKey,
  SecretsStatus,
  SecurityMode,
  SecurityPolicy,
  TemplateInfo,
  ToolExecutePayload,
  ToolExecuteResponse,
  ToolInfo,
} from '../types';

declare global {
  interface Window {
    __AGE_API__?: string;
    engine?: {
      invoke: (
        method: string,
        path: string,
        body?: unknown,
      ) => Promise<{ status: number; json: unknown }>;
    };
  }
}

function resolveBaseUrl(): string {
  if (typeof window !== 'undefined' && window.__AGE_API__) {
    return window.__AGE_API__.replace(/\/$/, '');
  }
  return 'http://127.0.0.1:7420';
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
}

export interface CreateProjectPayload {
  name: string;
  path: string;
  templateId: string;
  description?: string;
  engineVersion?: string;
}

export type UpdateProjectPatch = Partial<
  Pick<ProjectRecord, 'name' | 'description' | 'is_favorite'>
>;

/**
 * Typed client for the Agentic Engine.
 * In the packaged app it talks to the in-process engine via an IPC bridge
 * (window.engine — no HTTP backend, no port). In dev web it falls back to
 * fetching the local platform server.
 */
export class DesktopApi {
  private readonly baseUrl: string = resolveBaseUrl();
  private get useIpc(): boolean {
    return typeof window !== 'undefined' && !!window.engine;
  }

  protected async request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const { method = 'GET', body } = options;

    if (this.useIpc && window.engine) {
      let out: { status: number; json: unknown };
      try {
        out = await window.engine.invoke(method, path, body);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        throw new Error(`Engine call failed: ${message}`);
      }
      if (out.status >= 200 && out.status < 300) {
        return (out.json ?? {}) as T;
      }
      let message = `Request failed with status ${out.status}`;
      const data = out.json as { error?: unknown } | null;
      if (data && typeof data.error === 'string') {
        message = data.error;
      }
      throw new Error(message);
    }

    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new Error(
        `Could not reach the Agentic Engine backend at ${this.baseUrl}. Make sure the desktop service is running.`,
      );
    }

    if (!response.ok) {
      let message = `Request failed with status ${response.status}`;
      try {
        const data: unknown = await response.json();
        if (
          data !== null &&
          typeof data === 'object' &&
          'error' in data &&
          typeof (data as { error: unknown }).error === 'string'
        ) {
          message = (data as { error: string }).error;
        }
      } catch {
        // keep the generic status-based message
      }
      throw new Error(message);
    }

    return (await response.json()) as T;
  }

  /* ------------------------------ Core resources ----------------------------- */

  getHealth(): Promise<{ status: string }> {
    return this.request('/api/health');
  }

  listTemplates(): Promise<{ templates: TemplateInfo[] }> {
    return this.request('/api/templates');
  }

  getProjects(): Promise<{ projects: ProjectRecord[] }> {
    return this.request('/api/projects');
  }

  createProject(payload: CreateProjectPayload): Promise<{ project: ProjectRecord }> {
    return this.request('/api/projects', { method: 'POST', body: payload });
  }

  updateProject(id: string, patch: UpdateProjectPatch): Promise<{ project: ProjectRecord }> {
    return this.request(`/api/projects/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: patch,
    });
  }

  deleteProject(id: string, opts: { deleteFiles?: boolean } = {}): Promise<{ ok: boolean }> {
    const query = opts.deleteFiles ? '?deleteFiles=1' : '';
    return this.request(`/api/projects/${encodeURIComponent(id)}${query}`, {
      method: 'DELETE',
    });
  }

  touchProject(id: string): Promise<{ ok: boolean }> {
    return this.request(`/api/projects/${encodeURIComponent(id)}/touch`, { method: 'POST' });
  }

  revealProject(id: string): Promise<{ ok: boolean }> {
    return this.request(`/api/projects/${encodeURIComponent(id)}/reveal`, { method: 'POST' });
  }

  getPreferences(): Promise<{ preferences: Preferences }> {
    return this.request('/api/preferences');
  }

  updatePreferences(patch: Partial<Preferences>): Promise<{ preferences: Preferences }> {
    return this.request('/api/preferences', { method: 'PUT', body: patch });
  }

  browseFolder(): Promise<{ path: string | null }> {
    return this.request('/api/dialog/browse-folder', { method: 'POST' });
  }

  /* ----------------------------------- LLM ---------------------------------- */

  listLlmModels(): Promise<{ models: LlmModelInfo[] }> {
    return this.request('/api/llm/models');
  }

  generateLlmCompletion(payload: LlmGeneratePayload): Promise<LlmGenerationResult> {
    return this.request('/api/llm/generate', { method: 'POST', body: payload });
  }

  getLlmUsage(): Promise<LlmUsageResponse> {
    return this.request('/api/llm/usage');
  }

  getLlmBudgets(): Promise<LlmBudgets> {
    return this.request('/api/llm/budgets');
  }

  updateLlmBudgets(budgets: LlmBudgets): Promise<LlmBudgets> {
    return this.request('/api/llm/budgets', { method: 'PUT', body: budgets });
  }

  /* --------------------------------- Secrets -------------------------------- */

  getSecretsStatus(): Promise<SecretsStatus> {
    return this.request('/api/secrets/status');
  }

  saveSecret(key: SecretKey, value: string): Promise<{ ok?: boolean }> {
    return this.request(`/api/secrets/${encodeURIComponent(key)}`, {
      method: 'PUT',
      body: { value },
    });
  }

  clearSecret(key: SecretKey): Promise<{ ok?: boolean }> {
    return this.request(`/api/secrets/${encodeURIComponent(key)}`, { method: 'DELETE' });
  }

  /* ---------------------------------- Tools --------------------------------- */

  listTools(): Promise<{ tools: ToolInfo[] }> {
    return this.request('/api/tools');
  }

  executeTool(toolId: string, payload: ToolExecutePayload): Promise<ToolExecuteResponse> {
    return this.request(`/api/tools/${encodeURIComponent(toolId)}/execute`, {
      method: 'POST',
      body: payload,
    });
  }

  /* ------------------------------ Index / search ---------------------------- */

  reindexProject(projectPath: string): Promise<{ stats: unknown }> {
    return this.request('/api/index/reindex', {
      method: 'POST',
      body: { project_path: projectPath },
    });
  }

  searchProjectIndex(projectPath: string, query: string): Promise<{ results: SearchHit[] }> {
    const params = new URLSearchParams({ project: projectPath, q: query });
    return this.request(`/api/search?${params.toString()}`);
  }

  /* --------------------------- Loop / orchestration -------------------------- */

  runAutonomousLoop(payload: {
    project_id: string;
    prompt: string;
    phase_timeout_ms?: number;
  }): Promise<{ loop_id: string }> {
    return this.request('/api/loop/run', { method: 'POST', body: payload });
  }

  startOrchestration(payload: { project_id: string; prompt: string }): Promise<{ run_id: string }> {
    return this.request('/api/orchestrate/start', { method: 'POST', body: payload });
  }

  getJob(jobId: string): Promise<JobRecord> {
    return this.request(`/api/jobs/${encodeURIComponent(jobId)}`);
  }

  /* -------------------------------- Security -------------------------------- */

  getSecurityPolicy(): Promise<SecurityPolicy> {
    return this.request('/api/security/policy');
  }

  setSecurityMode(mode: SecurityMode): Promise<{ mode: SecurityMode }> {
    return this.request('/api/security/mode', { method: 'PUT', body: { mode } });
  }

  setPrivacy(enabled: boolean): Promise<{ privacy: boolean }> {
    return this.request('/api/security/privacy', { method: 'PUT', body: { enabled } });
  }

  getAuditLog(): Promise<{ entries: AuditEntry[] }> {
    return this.request('/api/security/audit');
  }

  /* -------------------------------- Godot bridge -------------------------------- */

  getGodotStatus(): Promise<GodotStatus> {
    return this.request('/api/godot/status');
  }

  attachGodot(payload: { project_id?: string; project_path?: string; mode?: string }): Promise<{ ok: boolean; error?: string }> {
    return this.request('/api/godot/attach', { method: 'POST', body: payload });
  }

  detachGodot(): Promise<{ ok: boolean }> {
    return this.request('/api/godot/detach', { method: 'POST' });
  }

  getGodotLogs(): Promise<GodotLogsResult> {
    return this.request('/api/godot/logs');
  }

  getGodotTree(): Promise<GodotTreeResult> {
    return this.request('/api/godot/tree');
  }

  godotNodeAdd(payload: { parent: string; type: string; name: string }): Promise<{ path: string }> {
    return this.request('/api/godot/node/add', { method: 'POST', body: payload });
  }

  godotNodeRemove(payload: { path: string }): Promise<{ ok: boolean }> {
    return this.request('/api/godot/node/remove', { method: 'POST', body: payload });
  }

  godotNodeProperty(payload: { path: string; property: string; value: unknown }): Promise<{ ok: boolean }> {
    return this.request('/api/godot/node/property', { method: 'POST', body: payload });
  }

  godotNodeCall(payload: { path: string; method: string; args: unknown[] }): Promise<{ result: unknown }> {
    return this.request('/api/godot/node/call', { method: 'POST', body: payload });
  }

  /* -------------------------------- OpenCode daemon -------------------------------- */

  getOpenCodeStatus(): Promise<OpenCodeStatus> {
    return this.request('/api/opencode/status');
  }

  startOpenCode(): Promise<{ ok: boolean; pid?: number | null; error?: string }> {
    return this.request('/api/opencode/start', { method: 'POST' });
  }

  stopOpenCode(): Promise<{ ok: boolean }> {
    return this.request('/api/opencode/stop', { method: 'POST' });
  }

  runOpenCode(payload: { prompt: string }): Promise<OpenCodeRunResult> {
    return this.request('/api/opencode/run', { method: 'POST', body: payload });
  }
}

export const desktopApi = new DesktopApi();
