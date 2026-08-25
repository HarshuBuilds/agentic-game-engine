import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { IngestJobSchema } from './types.js';
import type { IngestJob, IngestKind, UIElement, UINode } from './types.js';
import { brightnessStats, extractPalette, styleTags } from './palette.js';
import { buildHierarchy, parseUILayout } from './ui_parser.js';

export interface ImageAnalysis {
  palette_hex: string[];
  style_tags: string[];
  ui_elements: UIElement[];
  ui_tree: UINode[];
}

export function processImage(buffer: Uint8Array, width: number, height: number): ImageAnalysis {
  const palette_hex = extractPalette(buffer, 5);
  const stats = brightnessStats(buffer);
  const ui_elements = parseUILayout(buffer, width, height);
  return {
    palette_hex,
    style_tags: styleTags(palette_hex, stats),
    ui_elements,
    ui_tree: buildHierarchy(ui_elements),
  };
}

export type AnalysisHandler = (job: IngestJob) => Promise<unknown>;

export type JobStatusState = 'pending' | 'completed' | 'failed';

export interface StoredJob {
  job: IngestJob;
  status: JobStatusState;
  error?: string;
  submitted_at: string;
}

const fallbackHandler: AnalysisHandler = async (job) => ({
  job_id: job.job_id,
  kind: job.kind,
  analyzed: false,
});

function isSafeSegment(value: string): boolean {
  return value.length > 0 && !value.includes('/') && !value.includes('\\') && !value.includes('..');
}

async function writeJson(file: string, data: unknown): Promise<void> {
  await fsp.writeFile(file, JSON.stringify(data, null, 2), 'utf8');
}

export class IngestService {
  readonly storageRoot: string;
  private readonly handlers: Record<IngestKind, AnalysisHandler>;

  constructor(
    storageRoot: string,
    handlers: Partial<Record<IngestKind, AnalysisHandler>> = {},
  ) {
    this.storageRoot = storageRoot;
    this.handlers = {
      image: handlers.image ?? fallbackHandler,
      video: handlers.video ?? fallbackHandler,
      document: handlers.document ?? fallbackHandler,
    };
    fs.mkdirSync(storageRoot, { recursive: true });
  }

  async submit(input: IngestJob): Promise<StoredJob> {
    const job = IngestJobSchema.parse(input);
    const dir = path.join(this.storageRoot, job.sessions_id);
    await fsp.mkdir(dir, { recursive: true });

    const record: StoredJob = {
      job,
      status: 'pending',
      submitted_at: new Date().toISOString(),
    };
    const jobFile = path.join(dir, `${job.job_id}.json`);
    await writeJson(jobFile, record);

    try {
      const result = await this.handlers[job.kind](job);
      await writeJson(path.join(dir, `${job.job_id}.result.json`), result);
      record.status = 'completed';
    } catch (err) {
      record.status = 'failed';
      record.error = err instanceof Error ? err.message : String(err);
    }
    await writeJson(jobFile, record);
    return record;
  }

  private locate(jobId: string): string | null {
    if (!isSafeSegment(jobId)) return null;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(this.storageRoot, { withFileTypes: true });
    } catch {
      return null;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const file = path.join(this.storageRoot, entry.name, `${jobId}.json`);
      if (fs.existsSync(file)) return file;
    }
    return null;
  }

  status(jobId: string): StoredJob | null {
    const file = this.locate(jobId);
    if (!file) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8')) as StoredJob;
  }

  results(jobId: string): unknown {
    const file = this.locate(jobId);
    if (!file) throw new Error(`Unknown job: ${jobId}`);
    const resultFile = file.replace(/\.json$/, '.result.json');
    if (!fs.existsSync(resultFile)) throw new Error(`No result for job: ${jobId}`);
    return JSON.parse(fs.readFileSync(resultFile, 'utf8'));
  }
}
