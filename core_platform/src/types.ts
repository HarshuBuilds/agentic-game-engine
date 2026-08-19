/**
 * Core Platform Type Definitions
 */

export interface ProcessSpawnOptions {
  executablePath: string;
  args?: string[];
  cwd?: string;
  env?: Record<string, string>;
  detached?: boolean;
}

export interface ManagedProcess {
  name: string;
  pid?: number;
  isRunning: boolean;
  startTime?: Date;
  stop: () => Promise<void>;
}

export interface PlatformConfig {
  workspaceRoot: string;
  godotExecutablePath?: string;
  openCodeExecutablePath?: string;
  aiServiceHost: string;
  aiServicePort: number;
  engineIpcPort: number;
}
