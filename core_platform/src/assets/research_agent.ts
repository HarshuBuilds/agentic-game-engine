import type { AssetCandidate, AssetRequest, FetchImpl } from './types.js';
import { normalize } from './license_checker.js';

export interface ResearchKeys {
  sketchfab?: string;
  freesound?: string;
}

interface PolyHavenFileEntry {
  url?: string;
}

interface PolyHavenAsset {
  name?: string;
  tags?: unknown;
  files?: Record<string, PolyHavenFileEntry>;
}

interface SketchfabResult {
  uid?: string;
  name?: string;
  viewerUrl?: string;
  license?: { slug?: string } | string;
}

interface FreesoundResult {
  id?: number | string;
  name?: string;
  previews?: Record<string, string>;
  license?: string;
  username?: string;
}

const MAX_CANDIDATES_PER_PROVIDER = 25;

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function tagList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === 'string');
}

function pickPolyHavenFile(files: Record<string, PolyHavenFileEntry> | undefined): PolyHavenFileEntry | undefined {
  if (!files) return undefined;
  const preferred =
    Object.entries(files).find(([key]) => key === 'glTF') ??
    Object.entries(files).find(([key]) => key === '2k') ??
    Object.entries(files).find(([, value]) => typeof value?.url === 'string');
  return preferred?.[1];
}

export function scoreCandidates(
  candidates: AssetCandidate[],
  request: Pick<AssetRequest, 'prompt'>,
): Array<{ candidate: AssetCandidate; score: number }> {
  const tokens = new Set((request.prompt.toLowerCase().match(/[a-z0-9]+/g) ?? []));
  const scored = candidates.map((candidate) => {
    const normalizedLicense = normalize(candidate.license_raw);
    const licenseScore = normalizedLicense === 'CC0' ? 1.0 : normalizedLicense === 'CC-BY 4.0' ? 0.7 : 0.2;
    const overlap = candidate.tags.filter((tag) => tokens.has(tag.toLowerCase())).length;
    return { candidate, score: licenseScore + overlap * 0.5 };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 10);
}

export class WebResearchAgent {
  private readonly fetchImpl: FetchImpl;
  private readonly keys: ResearchKeys;

  constructor(fetchImpl: FetchImpl = fetch, keys: ResearchKeys = {}) {
    this.fetchImpl = fetchImpl;
    this.keys = keys;
  }

  async search(request: Pick<AssetRequest, 'asset_type' | 'prompt'>): Promise<AssetCandidate[]> {
    const candidates: AssetCandidate[] = [];
    const push = async (provider: () => Promise<AssetCandidate[]>): Promise<void> => {
      try {
        candidates.push(...(await provider()));
      } catch {
        // provider failures degrade to fewer candidates
      }
    };
    const assetType = request.asset_type;
    if (assetType === '3d_model' || assetType === 'texture') {
      await push(() => this.searchPolyHaven(assetType));
    }
    if (this.keys.sketchfab && request.asset_type === '3d_model') {
      await push(() => this.searchSketchfab(request.prompt));
    }
    if (this.keys.freesound && request.asset_type === 'audio') {
      await push(() => this.searchFreesound(request.prompt));
    }
    if (candidates.length === 0) {
      await push(() => this.searchOpenGameArt(request.prompt));
    }
    return candidates;
  }

  private async getJson(url: string, init?: RequestInit): Promise<unknown> {
    const response = await this.fetchImpl(url, init);
    if (!response.ok) throw new Error(`request failed (${response.status}) for ${url}`);
    return response.json();
  }

  private async searchPolyHaven(assetType: '3d_model' | 'texture'): Promise<AssetCandidate[]> {
    const category = assetType === 'texture' ? 'textures' : 'models';
    const payload = await this.getJson(`https://polyhaven.com/api/assets/${category}`);
    if (typeof payload !== 'object' || payload === null) return [];
    const candidates: AssetCandidate[] = [];
    for (const [id, raw] of Object.entries(payload as Record<string, unknown>)) {
      if (candidates.length >= MAX_CANDIDATES_PER_PROVIDER) break;
      const asset = raw as PolyHavenAsset;
      const file = pickPolyHavenFile(asset.files);
      if (!file?.url) continue;
      candidates.push({
        id,
        source_url: `https://polyhaven.com/a/${id}`,
        title: asString(asset.name) || id,
        license_raw: 'CC0',
        download_url: file.url,
        tags: tagList(asset.tags),
        provider: 'polyhaven',
      });
    }
    return candidates;
  }

  private async searchOpenGameArt(query: string): Promise<AssetCandidate[]> {
    const response = await this.fetchImpl(`https://opengameart.org/`);
    if (!response.ok) throw new Error(`opengameart request failed (${response.status})`);
    const html = await response.text();
    const pattern = /href="(\/content\/[^"#?]+)"[^>]*>((?:[^<]|<(?!\/a>))+)</g;
    const candidates: AssetCandidate[] = [];
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(html)) !== null && candidates.length < MAX_CANDIDATES_PER_PROVIDER) {
      const href = match[1];
      const title = match[2].replace(/<[^>]+>/g, '').trim();
      if (title.length === 0) continue;
      const slug = href.split('/').pop() ?? href;
      candidates.push({
        id: slug,
        source_url: `https://opengameart.org${href}`,
        title,
        license_raw: 'UNKNOWN',
        download_url: `https://opengameart.org${href}`,
        tags: query.toLowerCase().split(/\s+/).filter(Boolean),
        provider: 'opengameart',
      });
    }
    return candidates;
  }

  private async searchSketchfab(query: string): Promise<AssetCandidate[]> {
    const url =
      `https://api.sketchfab.com/v3/search?type=models&q=${encodeURIComponent(query)}&downloadable=true&count=24`;
    const payload = await this.getJson(url, {
      headers: { Authorization: `Token ${this.keys.sketchfab ?? ''}` },
    });
    const results = (payload as { results?: SketchfabResult[] }).results ?? [];
    return results
      .filter((entry) => entry.uid && entry.viewerUrl)
      .map((entry) => ({
        id: entry.uid as string,
        source_url: entry.viewerUrl as string,
        title: entry.name ?? (entry.uid as string),
        license_raw: typeof entry.license === 'string' ? entry.license : (entry.license?.slug ?? 'UNKNOWN'),
        download_url: entry.viewerUrl as string,
        tags: query.toLowerCase().split(/\s+/).filter(Boolean),
        provider: 'sketchfab',
      }));
  }

  private async searchFreesound(query: string): Promise<AssetCandidate[]> {
    const fields = 'id,name,previews,license,username';
    const url = `https://freesound.org/apiv2/search/text/?query=${encodeURIComponent(query)}&fields=${fields}&token=${this.keys.freesound ?? ''}`;
    const payload = await this.getJson(url);
    const results = (payload as { results?: FreesoundResult[] }).results ?? [];
    return results
      .filter((entry) => entry.previews && entry.id !== undefined)
      .map((entry) => ({
        id: String(entry.id),
        source_url: `https://freesound.org/s/${entry.id}/`,
        title: entry.name ?? String(entry.id),
        license_raw: entry.license ?? 'UNKNOWN',
        download_url: entry.previews?.['preview-hq-mp3'] ?? Object.values(entry.previews ?? {})[0] ?? '',
        tags: [entry.username ?? '', ...query.toLowerCase().split(/\s+/)].filter(Boolean),
        provider: 'freesound',
      }))
      .filter((candidate) => candidate.download_url.length > 0);
  }
}
