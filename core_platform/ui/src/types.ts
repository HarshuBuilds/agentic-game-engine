export interface TemplateInfo {
  template_id: string;
  name: string;
  description: string;
  category: string;
}

export interface ProjectRecord {
  project_id: string;
  name: string;
  description: string | null;
  path: string;
  template_used: string;
  engine_version: string;
  last_accessed: string;
  is_favorite: boolean;
  is_missing: boolean;
}

export interface Preferences {
  theme: string;
  default_project_path: string;
  auto_save: boolean;
}

export type ViewId =
  | 'projects'
  | 'templates'
  | 'agents'
  | 'engine'
  | 'learn'
  | 'settings'
  | 'security';

/* ----------------------------- Godot bridge ----------------------------- */

export interface GodotEngineInfo {
  name: string;
  version: string;
  is_agentic_build: boolean;
  bridge_version: string;
  bridge_port: number;
}

export interface GodotFrameSample {
  t: number;
  fps: number;
}

export interface GodotStatus {
  attached: boolean;
  project: string | null;
  port: number;
  pid: number | null;
  uptime_ms: number;
  process_status: string;
  latest_frame: { fps: number; frame: number } | null;
  fps_history: GodotFrameSample[];
  log_count: number;
  last_error: string | null;
  engine_info: GodotEngineInfo | null;
}

export interface GodotLogEntry {
  level: 'error' | 'warning' | 'info';
  message: string;
  timestamp: number;
  source: string;
}

export interface GodotLogsResult {
  events: GodotLogEntry[];
}

export interface GodotTreeNode {
  path: string;
  name: string;
  class: string;
  children: GodotTreeNode[];
}

export interface GodotTreeResult {
  scene_path?: string;
  root: GodotTreeNode | null;
}

/* ----------------------------- OpenCode daemon ----------------------------- */

export interface OpenCodeStatus {
  installed: boolean;
  bin_path: string | null;
  running: boolean;
  healthy: boolean;
  port: number;
  pid: number | null;
  uptime_ms: number;
  logs: string[];
  restarts: number;
  hint: string | null;
}

export interface OpenCodeRunResult {
  ok: boolean;
  output: string;
  exit_code: number | null;
}

/* ----------------------------- LLM providers ----------------------------- */

export type SecretKey =
  | 'openai_api_key'
  | 'anthropic_api_key'
  | 'gemini_api_key'
  | 'ollama_base_url'
  | 'custom_base_url'
  | 'custom_api_key'
  | 'custom_model_name';

export interface SecretStatusEntry {
  configured: boolean;
  preview?: string | null;
  /** Where the value comes from: the desktop vault or a process env variable. */
  source?: 'vault' | 'env' | null;
}

/**
 * The backend returns `{ status: SecretStatus[] }` — a *list* of per-key
 * entries. It used to be typed as a map here, so every `status?.status?.[key]`
 * lookup read `undefined` and every provider rendered "Not configured".
 */
export interface SecretsStatus {
  status: Array<SecretStatusEntry & { key: SecretKey }>;
  privacy: boolean;
  warning?: string;
}

export interface LlmModelInfo {
  id: string;
  label: string;
  tier: string;
  capabilities: string[];
  provider: string;
  input_per_1k_usd: number;
  output_per_1k_usd: number;
}

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LlmGeneratePayload {
  messages: LlmMessage[];
  offlineOnly?: boolean;
}

export interface LlmUsage {
  total_tokens?: number | null;
  estimated_cost_usd?: number | null;
}

export interface LlmGenerationResult {
  content: string;
  model_used: string;
  provider: string;
  usage: LlmUsage;
}

/** Mirrors `CostTracker.getUsageSummary()` on the backend (`requests`, not `request_count`). */
export interface LlmUsageSummary {
  requests?: number | null;
  prompt_tokens?: number | null;
  completion_tokens?: number | null;
  total_tokens?: number | null;
  total_cost_usd?: number | null;
}

export interface LlmUsageEntry {
  id?: number | null;
  ts?: string | null;
  provider?: string | null;
  model?: string | null;
  model_used?: string | null;
  prompt_tokens?: number | null;
  completion_tokens?: number | null;
  total_tokens?: number | null;
  tokens?: number | null;
  cost_usd?: number | null;
  estimated_cost_usd?: number | null;
  usage?: LlmUsage | null;
  session_id?: string | null;
  agent_id?: string | null;
}

export interface LlmUsageResponse {
  summary: LlmUsageSummary;
  recent: LlmUsageEntry[];
}

export interface LlmBudgets {
  enabled: boolean;
  monthly_limit_usd: number;
}

/* --------------------------------- Tools --------------------------------- */

export type ToolRiskLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export interface ToolInfo {
  tool_id: string;
  name: string;
  description: string;
  category: string;
  risk_level: ToolRiskLevel | string;
  execution_timeout_ms: number;
}

export interface ToolExecutePayload {
  inputs: Record<string, unknown>;
  workspace_root?: string;
  approved?: boolean;
}

export interface ToolApprovalPending {
  needs_approval: true;
  tool_id?: string;
  risk_level?: string;
  reason: string;
}

export interface ToolExecutionComplete {
  needs_approval?: false;
  ok: boolean;
  output?: unknown;
  error?: string | null;
}

export type ToolExecuteResponse = ToolApprovalPending | ToolExecutionComplete;

/* ------------------------------ Index/search ----------------------------- */

export interface SearchHit {
  path: string;
  score: number;
  snippet: string;
}

/* ---------------------------- Jobs / agent runs --------------------------- */

export type JobStatus = 'running' | 'completed' | 'escalated' | 'failed';

export interface JobRecord {
  id: string;
  kind: string;
  status: JobStatus;
  result?: unknown;
  error?: string | null;
}

/* -------------------------------- Security ------------------------------- */

export type SecurityMode = 'assisted' | 'balanced' | 'autonomous';

export interface SecurityPolicy {
  mode: SecurityMode | string;
  criticalFiles: string[];
  unsafePatterns: string[];
}

export interface AuditEntry {
  ts?: string | null;
  event?: string | null;
  payload?: unknown;
}
