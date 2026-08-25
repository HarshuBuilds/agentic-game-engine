import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { v4 as uuidv4 } from 'uuid';
import type {
  AcquisitionResult,
  AssetCandidate,
  AssetEventHandler,
  AssetLedgerEntry,
  AssetRequest,
  PipelineStats,
} from './types.js';
import { AssetRequestSchema, expectedMagicFor } from './types.js';
import { QueryExpander } from './query_expander.js';
import { WebResearchAgent, scoreCandidates } from './research_agent.js';
import { DEFAULT_LICENSE_POLICY, LicenseChecker } from './license_checker.js';
import { SafeDownloader, assertMagic, extractZip, isZip } from './downloader.js';
import { AssetImporter } from './importer.js';
import { ProvenanceLedger } from './ledger.js';

export interface AcquisitionPipelineDeps {
  expander?: QueryExpander;
  researcher?: WebResearchAgent;
  licenseChecker?: LicenseChecker;
  downloader?: SafeDownloader;
  importer?: AssetImporter;
  ledger?: ProvenanceLedger;
  onEvent?: AssetEventHandler;
}

export class AcquisitionPipeline {
  private readonly projectRoot: string;
  private readonly expander: QueryExpander;
  private readonly researcher: WebResearchAgent;
  private readonly licenseChecker: LicenseChecker;
  private readonly downloader: SafeDownloader;
  private readonly importer: AssetImporter;
  private readonly ledger: ProvenanceLedger;
  private readonly onEvent?: AssetEventHandler;
  private attempts = 0;
  private successes = 0;
  private failures = 0;

  constructor(deps: AcquisitionPipelineDeps, projectRoot: string) {
    this.projectRoot = path.resolve(projectRoot);
    this.expander = deps.expander ?? new QueryExpander();
    this.researcher = deps.researcher ?? new WebResearchAgent();
    this.licenseChecker = deps.licenseChecker ?? new LicenseChecker();
    this.downloader = deps.downloader ?? new SafeDownloader();
    this.importer = deps.importer ?? new AssetImporter();
    this.ledger =
      deps.ledger ??
      new ProvenanceLedger(path.join(this.projectRoot, 'assets', 'provenance_ledger.json'));
    this.onEvent = deps.onEvent;
  }

  stats(): PipelineStats {
    return { attempts: this.attempts, successes: this.successes, failures: this.failures };
  }

  async acquire(input: unknown): Promise<AcquisitionResult & { request_id?: string }> {
    const parsed = AssetRequestSchema.safeParse(input);
    if (!parsed.success) {
      this.failures += 1;
      return { status: 'failed', reasons: [parsed.error.message] };
    }
    const request: AssetRequest = parsed.data;
    const reasons: string[] = [];

    const queries = await this.expander.expand(request.prompt);
    const bySourceUrl = new Map<string, AssetCandidate>();
    for (const query of queries) {
      try {
        for (const candidate of await this.researcher.search({ asset_type: request.asset_type, prompt: query })) {
          if (!bySourceUrl.has(candidate.source_url)) bySourceUrl.set(candidate.source_url, candidate);
        }
      } catch (error) {
        reasons.push(`search failed for "${query}": ${errorMessage(error)}`);
      }
    }

    const policy = request.constraints?.required_license?.length
      ? {
          allowed: request.constraints.required_license.map((raw) => this.licenseChecker.normalize(raw)),
          blocked: DEFAULT_LICENSE_POLICY.blocked,
        }
      : undefined;
    const licensed = [...bySourceUrl.values()].filter(
      (candidate) => this.licenseChecker.check(candidate, policy).compatible,
    );
    if (licensed.length === 0) reasons.push('no candidates passed the license policy');

    for (const { candidate } of scoreCandidates(licensed, request)) {
      try {
        const result = await this.tryAcquire(candidate, request);
        this.successes += 1;
        this.onEvent?.('AssetReady', { request_id: request.request_id, path: result.path });
        return { ...result, request_id: request.request_id };
      } catch (error) {
        reasons.push(`${candidate.id}: ${errorMessage(error)}`);
      }
    }

    this.failures += 1;
    return { status: 'failed', reasons };
  }

  private async tryAcquire(candidate: AssetCandidate, request: AssetRequest): Promise<{ status: 'ready'; path: string; meta: string }> {
    const tmpDir = path.join(os.tmpdir(), `age-acquire-${uuidv4()}`);
    try {
      fs.mkdirSync(tmpDir, { recursive: true });
      this.attempts += 1;
      const download = await this.downloader.downloadTo(candidate.download_url, tmpDir);
      const buffer = fs.readFileSync(download.path);
      assertMagic(buffer, expectedMagicFor(request.asset_type));
      let srcPath = download.path;
      if (isZip(buffer)) {
        const extractedDir = path.join(tmpDir, 'extracted');
        const files = extractZip(download.path, extractedDir);
        if (files.length === 0) throw new Error('archive contained no usable files');
        srcPath = files[0];
      }
      const outDir = path.join(this.projectRoot, 'assets', 'external', candidate.id);
      const entry: AssetLedgerEntry = {
        asset_id: candidate.id,
        source_url: candidate.source_url,
        author: candidate.title,
        license: {
          type: this.licenseChecker.normalize(candidate.license_raw),
          requires_attribution: this.licenseChecker.normalize(candidate.license_raw) !== 'CC0',
        },
        sha256_hash: download.sha256,
        download_timestamp: new Date().toISOString(),
        local_path: outDir,
      };
      await this.ledger.append(entry);
      const metaPath = this.importer.importAsset(request.asset_type, srcPath, outDir, entry);
      const finalPath = path.join(outDir, path.basename(srcPath));
      return { status: 'ready', path: finalPath, meta: metaPath };
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
