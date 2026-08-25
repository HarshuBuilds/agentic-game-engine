import type { z } from 'zod';

export type ToolCategory =
  | 'filesystem'
  | 'game_engine'
  | 'code'
  | 'communication'
  | 'system';

export type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export interface JsonSchemaLike {
  type?: string;
  description?: string;
  properties?: Record<string, JsonSchemaLike>;
  required?: string[];
  items?: JsonSchemaLike;
  enum?: string[];
}

export interface PermissionPolicy {
  level: 1 | 2 | 3 | 4 | 5;
}

export interface ApprovalRequest {
  tool_id: string;
  inputs: unknown;
  risk_level: RiskLevel;
}

export interface ToolContext {
  agent_id: string;
  session_id: string;
  workspace_root: string;
  requestApproval?: (info: ApprovalRequest) => Promise<boolean>;
  sandbox?: PermissionPolicy;
  signal?: AbortSignal;
}

export interface ToolError {
  message: string;
  schema_expected?: string;
}

export interface ToolResult {
  ok: boolean;
  output?: unknown;
  error?: ToolError;
}

export interface ITool {
  tool_id: string;
  name: string;
  description: string;
  category: ToolCategory;
  risk_level: RiskLevel;
  inputs: JsonSchemaLike;
  zodSchema?: z.ZodTypeAny;
  outputs: JsonSchemaLike;
  execution_timeout_ms: number;
  requires_approval?: boolean;
  execute(inputs: unknown, ctx: ToolContext): Promise<ToolResult>;
}

export interface AuditEntry {
  ts: number;
  tool_id: string;
  agent_id: string;
  session_id: string;
  ok: boolean;
  duration_ms: number;
  stage: 'gate' | 'validate' | 'approval' | 'execute' | 'complete';
  error?: string;
}
