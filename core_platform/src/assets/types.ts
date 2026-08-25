import { z } from 'zod';

export const AssetTypeSchema = z.enum(['3d_model', 'audio', 'texture', 'script']);
export type AssetType = z.infer<typeof AssetTypeSchema>;

export const AssetConstraintsSchema = z.object({
  max_polygons: z.number().int().positive().optional(),
  style: z.enum(['realistic', 'stylized', 'low_poly', 'pixel']).optional(),
  required_license: z.array(z.string()).optional(),
});
export type AssetConstraints = z.infer<typeof AssetConstraintsSchema>;

export const AssetRequestSchema = z.object({
  request_id: z.string().min(1),
  asset_type: AssetTypeSchema,
  prompt: z.string().min(1),
  constraints: AssetConstraintsSchema.optional(),
});
export type AssetRequest = z.infer<typeof AssetRequestSchema>;

export const AssetCandidateSchema = z.object({
  id: z.string(),
  source_url: z.string(),
  title: z.string(),
  license_raw: z.string(),
  download_url: z.string(),
  tags: z.array(z.string()),
  provider: z.string(),
});
export type AssetCandidate = z.infer<typeof AssetCandidateSchema>;

export const LicenseInfoSchema = z.object({
  type: z.string(),
  requires_attribution: z.boolean(),
  url: z.string().optional(),
});
export type LicenseInfo = z.infer<typeof LicenseInfoSchema>;

export const AssetLedgerEntrySchema = z.object({
  asset_id: z.string(),
  source_url: z.string(),
  author: z.string().optional(),
  license: LicenseInfoSchema,
  sha256_hash: z.string(),
  download_timestamp: z.string(),
  local_path: z.string(),
});
export type AssetLedgerEntry = z.infer<typeof AssetLedgerEntrySchema>;

export interface AssetFetchResponse {
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export type FetchImpl = (url: string, init?: RequestInit) => Promise<AssetFetchResponse>;

export type LlmFn = (prompt: string) => Promise<string>;

export interface LicensePolicy {
  allowed: string[];
  blocked: string[];
}

export interface LicenseCheckResult {
  compatible: boolean;
  type: string;
}

export interface DownloadResult {
  path: string;
  bytes: number;
  sha256: string;
}

export interface AcquisitionReady {
  status: 'ready';
  path: string;
  meta: string;
}

export interface AcquisitionFailed {
  status: 'failed';
  reasons: string[];
}

export type AcquisitionResult = AcquisitionReady | AcquisitionFailed;

export interface PipelineStats {
  attempts: number;
  successes: number;
  failures: number;
}

export type AssetEvent = 'AssetReady';

export type AssetEventHandler = (event: AssetEvent, payload: { request_id: string; path: string }) => void;

export function expectedMagicFor(assetType: AssetType): string[] {
  switch (assetType) {
    case '3d_model':
      return ['glb', 'zip'];
    case 'audio':
      return ['wav', 'ogg', 'zip'];
    case 'texture':
      return ['png', 'jpeg', 'gif', 'zip'];
    case 'script':
      return ['text', 'zip'];
  }
}
