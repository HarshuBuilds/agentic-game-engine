/**
 * Generated TypeScript interfaces from bridge/proto/vision_service.proto
 * DO NOT EDIT MANUALLY - Authoritative source is bridge/proto/vision_service.proto
 */

export interface BoundingBox {
  xMin: number;
  yMin: number;
  xMax: number;
  yMax: number;
  confidence: number;
  label: string;
}

export interface FrameAnalysisRequest {
  imageData: Uint8Array;
  imageFormat: "PNG" | "JPEG" | "RAW" | string;
  width: number;
  height: number;
  prompt?: string;
  targetClasses?: string[];
}

export interface DetectedObject {
  className: string;
  confidence: number;
  box: BoundingBox;
  attributes?: Record<string, string>;
}

export interface FrameAnalysisResponse {
  detectedObjects: DetectedObject[];
  sceneSummary: string;
  anomalyWarnings: string[];
  analysisDurationMs: number;
}

export interface VisualDiffRequest {
  baselineImage: Uint8Array;
  candidateImage: Uint8Array;
  toleranceThreshold: number;
}

export interface VisualDiffResponse {
  isMatch: boolean;
  similarityScore: number;
  diffHeatmapImage?: Uint8Array;
  visualDiscrepancies: string[];
}

export interface HealthCheckRequest {}

export interface HealthCheckResponse {
  isHealthy: boolean;
  version: string;
  device: string;
}

export interface IVisionServiceClient {
  analyzeFrame(request: FrameAnalysisRequest): Promise<FrameAnalysisResponse>;
  computeVisualDiff(request: VisualDiffRequest): Promise<VisualDiffResponse>;
  checkHealth(): Promise<HealthCheckResponse>;
}
