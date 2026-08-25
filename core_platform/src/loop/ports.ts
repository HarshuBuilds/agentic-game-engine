export interface ChatMsg {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LLMClient {
  complete(messages: ChatMsg[]): Promise<string>;
}

export interface BuildResult {
  success: boolean;
  logs: string;
  warnings: number;
  errors: number;
  duration_ms: number;
}

export interface BuildRunner {
  build(projectRoot: string): Promise<BuildResult>;
}

export interface GameRunResult {
  exit_code: number;
  logs: string;
  duration_ms: number;
}

export interface GameRunner {
  run(projectRoot: string): Promise<GameRunResult>;
}

export interface VisionReport {
  anomalies: string[];
}

export interface VisionAnalyzer {
  analyze(frame: Buffer): Promise<VisionReport>;
}
