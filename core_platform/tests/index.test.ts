import { describe, it, expect } from "vitest";
import { AgenticPlatformOrchestrator } from "../src/index.js";
import { CommandStatus } from "../../bridge/generated/ts/agent_engine.js";

describe("AgenticPlatformOrchestrator", () => {
  it("initializes with default configuration", async () => {
    const orchestrator = new AgenticPlatformOrchestrator();
    const config = orchestrator.getConfig();

    expect(config.engineIpcPort).toBe(50051);
    expect(config.aiServicePort).toBe(50052);
    expect(orchestrator.getProcessManager()).toBeDefined();
    expect(orchestrator.getEngineBridge()).toBeDefined();
    expect(orchestrator.getVisionClient()).toBeDefined();

    await orchestrator.initialize();
    await orchestrator.shutdown();
  });

  it("can send commands via EngineBridgeClient", async () => {
    const orchestrator = new AgenticPlatformOrchestrator();
    const bridge = orchestrator.getEngineBridge();

    const response = await bridge.sendCommand({
      commandId: "cmd-001",
      actionType: "SPAWN_ENTITY",
      payload: new Uint8Array(),
      timestampUtcMs: Date.now(),
    });

    expect(response.commandId).toBe("cmd-001");
    expect(response.status).toBe(CommandStatus.COMMAND_STATUS_SUCCESS);
  });

  it("can retrieve engine state", async () => {
    const orchestrator = new AgenticPlatformOrchestrator();
    const bridge = orchestrator.getEngineBridge();

    const state = await bridge.getEngineState();
    expect(state.metrics?.fps).toBe(60.0);
    expect(state.isPaused).toBe(false);
  });

  it("can query vision service health", async () => {
    const orchestrator = new AgenticPlatformOrchestrator();
    const vision = orchestrator.getVisionClient();

    const health = await vision.checkHealth();
    expect(health.isHealthy).toBe(true);
    expect(health.version).toBe("1.0.0");
  });
});
