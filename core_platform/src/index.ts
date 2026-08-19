/**
 * Agentic Game Engine - Core Platform Entry Point
 * Desktop Runtime Orchestrator
 */

import { ProcessManager } from "./process_manager.js";
import { EngineBridgeClient, VisionServiceClient } from "./bridge_client.js";
import { PlatformConfig } from "./types.js";

export class AgenticPlatformOrchestrator {
  private config: PlatformConfig;
  private processManager: ProcessManager;
  private engineBridge: EngineBridgeClient;
  private visionClient: VisionServiceClient;

  constructor(config?: Partial<PlatformConfig>) {
    this.config = {
      workspaceRoot: config?.workspaceRoot || process.cwd(),
      aiServiceHost: config?.aiServiceHost || "localhost",
      aiServicePort: config?.aiServicePort || 50052,
      engineIpcPort: config?.engineIpcPort || 50051,
      godotExecutablePath: config?.godotExecutablePath,
      openCodeExecutablePath: config?.openCodeExecutablePath,
    };

    this.processManager = new ProcessManager();
    this.engineBridge = new EngineBridgeClient(`localhost:${this.config.engineIpcPort}`);
    this.visionClient = new VisionServiceClient(`localhost:${this.config.aiServicePort}`);
  }

  public getConfig(): PlatformConfig {
    return this.config;
  }

  public getProcessManager(): ProcessManager {
    return this.processManager;
  }

  public getEngineBridge(): EngineBridgeClient {
    return this.engineBridge;
  }

  public getVisionClient(): VisionServiceClient {
    return this.visionClient;
  }

  public async initialize(): Promise<void> {
    console.log("==> Initializing Agentic Game Engine Core Platform...");
    console.log(`  - Workspace: ${this.config.workspaceRoot}`);
    console.log(`  - Engine IPC Target: ${this.engineBridge.getTargetUrl()}`);
    console.log(`  - AI Vision Service: ${this.visionClient.getTargetUrl()}`);
  }

  public async shutdown(): Promise<void> {
    console.log("==> Shutting down Core Platform...");
    await this.processManager.stopAll();
    console.log("  [OK] All processes stopped.");
  }
}

// Standalone execution entrypoint
if (process.env.NODE_ENV !== "test" && typeof process.argv[1] === "string" && process.argv[1].endsWith("index.js")) {
  const orchestrator = new AgenticPlatformOrchestrator();
  orchestrator.initialize().catch((err) => {
    console.error("Fatal error during platform initialization:", err);
    process.exit(1);
  });
}

export * from "./types.js";
export * from "./process_manager.js";
export * from "./bridge_client.js";
