/**
 * Generated TypeScript interfaces from bridge/proto/agent_engine.proto
 * DO NOT EDIT MANUALLY - Authoritative source is bridge/proto/agent_engine.proto
 */

export enum CommandStatus {
  COMMAND_STATUS_UNKNOWN = 0,
  COMMAND_STATUS_PENDING = 1,
  COMMAND_STATUS_SUCCESS = 2,
  COMMAND_STATUS_FAILED = 3,
  COMMAND_STATUS_TIMEOUT = 4,
}

export interface AgentCommand {
  commandId: string;
  actionType: string;
  payload: Uint8Array;
  timestampUtcMs: number;
  metadata?: Record<string, string>;
}

export interface CommandResponse {
  commandId: string;
  status: CommandStatus;
  message: string;
  resultPayload: Uint8Array;
  executionTimeUs: number;
}

export interface Vector3 {
  x: number;
  y: number;
  z: number;
}

export interface Quaternion {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface Transform3D {
  position?: Vector3;
  rotation?: Quaternion;
  scale?: Vector3;
}

export interface EntityProperty {
  key: string;
  typeName: string;
  valueString: string;
}

export interface EntityState {
  entityId: number;
  name: string;
  nodeType: string;
  nodePath: string;
  transform?: Transform3D;
  properties: EntityProperty[];
  childEntityIds: number[];
}

export interface SceneGraph {
  sceneName: string;
  sceneFilePath: string;
  rootEntityId: number;
  entities: EntityState[];
}

export interface EnginePerformanceMetrics {
  fps: number;
  processFrameTimeMs: number;
  physicsFrameTimeMs: number;
  memoryUsedBytes: number;
  drawCalls: number;
  objectCount: number;
}

export interface EngineState {
  timestamp: number;
  frameNumber: number;
  isPaused: boolean;
  metrics?: EnginePerformanceMetrics;
  entities: EntityState[];
  activeScene?: SceneGraph;
}

export interface FrameCaptureRequest {
  viewportName?: string;
  imageFormat: "PNG" | "JPEG" | "RAW_RGB" | string;
  targetWidth?: number;
  targetHeight?: number;
}

export interface FrameCaptureResponse {
  frameNumber: number;
  imageData: Uint8Array;
  imageFormat: string;
  width: number;
  height: number;
}

export interface IAgentOrchestratorClient {
  sendCommand(command: AgentCommand): Promise<CommandResponse>;
  getEngineState(): Promise<EngineState>;
  captureFrame(request: FrameCaptureRequest): Promise<FrameCaptureResponse>;
}
