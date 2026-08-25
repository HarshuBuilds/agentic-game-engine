import type {
  AuditEntry,
  JobRecord,
  LlmBudgets,
  LlmGeneratePayload,
  LlmGenerationResult,
  LlmModelInfo,
  LlmUsageResponse,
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
 * Typed REST client for the Agentic Engine desktop backend.
 * Endpoint groups: projects, preferences, llm, secrets, tools, index/search,
 * jobs (loop + orchestration) and security.
 */
export class DesktopApi {
  protected readonly baseUrl: string = resolveBaseUrl();

  protected async request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const { method = 'GET', body } = options;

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
}

export const desktopApi = new DesktopApi();
