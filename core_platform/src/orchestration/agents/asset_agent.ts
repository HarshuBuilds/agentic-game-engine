import { BaseAgent } from './base_agent.js';
import type { TaskAssignmentPayload } from '../protocol.js';

export interface SpriteSpec {
  id: string;
  kind: 'player' | 'enemy' | 'coin' | 'heart' | 'tile';
  path: string;
  size: { width: number; height: number };
}

export interface ManifestEntry {
  id: string;
  kind: string;
  path: string;
  size: { width: number; height: number };
  palette: { primary: string; dark: string; accent: string };
}

export interface AssetManifest {
  generated_at: string;
  sprites: ManifestEntry[];
}

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function hslToHex(h: number, s: number, l: number): string {
  const sn = s / 100;
  const ln = l / 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = sn * Math.min(ln, 1 - ln);
  const f = (n: number) => ln - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const toHex = (v: number) => Math.round(255 * v).toString(16).padStart(2, '0');
  return `#${toHex(f(0))}${toHex(f(8))}${toHex(f(4))}`;
}

interface Palette {
  primary: string;
  dark: string;
  accent: string;
}

function paletteFor(seedSource: string): Palette {
  const hue = hashString(seedSource) % 360;
  return {
    primary: hslToHex(hue, 72, 55),
    dark: hslToHex(hue, 62, 32),
    accent: hslToHex((hue + 42) % 360, 80, 62),
  };
}

const SPRITE_LIBRARY: Record<SpriteSpec['kind'], { size: number; body: (p: Palette) => string }> = {
  player: {
    size: 32,
    body: (p) => `<rect x="10" y="8" width="12" height="18" rx="3" fill="${p.primary}"/><circle cx="16" cy="7" r="5" fill="${p.accent}"/><rect x="8" y="24" width="6" height="4" fill="${p.dark}"/><rect x="18" y="24" width="6" height="4" fill="${p.dark}"/>`,
  },
  enemy: {
    size: 32,
    body: (p) => `<rect x="6" y="10" width="20" height="14" rx="2" fill="${p.primary}"/><circle cx="12" cy="16" r="2" fill="#111111"/><circle cx="20" cy="16" r="2" fill="#111111"/><rect x="6" y="22" width="20" height="3" fill="${p.dark}"/>`,
  },
  coin: {
    size: 16,
    body: (p) => `<circle cx="8" cy="8" r="6" fill="${p.primary}" stroke="${p.dark}" stroke-width="1.5"/><circle cx="8" cy="8" r="2.5" fill="${p.accent}"/>`,
  },
  heart: {
    size: 16,
    body: (p) => `<path d="M8 13 L2 7 A3 3 0 0 1 8 4 A3 3 0 0 1 14 7 Z" fill="${p.primary}"/>`,
  },
  tile: {
    size: 16,
    body: (p) => `<rect x="0" y="0" width="16" height="16" fill="${p.primary}"/><rect x="0" y="12" width="16" height="4" fill="${p.dark}"/><rect x="3" y="3" width="3" height="3" fill="${p.accent}"/>`,
  },
};

function renderSvg(kind: SpriteSpec['kind'], palette: Palette): string {
  const lib = SPRITE_LIBRARY[kind];
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${lib.size}" height="${lib.size}" viewBox="0 0 ${lib.size} ${lib.size}">`,
    `  ${lib.body(palette)}`,
    '</svg>',
    '',
  ].join('\n');
}

export class AssetGeneratorAgent extends BaseAgent {
  readonly role = 'asset_generator';

  protected async performTask(payload: TaskAssignmentPayload): Promise<string[]> {
    const text = payload.description.toLowerCase();
    const wanted: SpriteSpec['kind'][] = [];
    if (/player|hero|character|platformer|rpg|shooter/.test(text)) wanted.push('player');
    if (/enemy|monster|mob|combat/.test(text)) wanted.push('enemy');
    if (/coin|collect|pickup|star/.test(text)) wanted.push('coin');
    if (/health|life|heart/.test(text)) wanted.push('heart');
    if (/tile|terrain|level|world/.test(text)) wanted.push('tile');
    if (wanted.length === 0) wanted.push('player', 'coin');

    const manifestPath = 'assets/manifest.json';
    let manifest: AssetManifest = { generated_at: new Date().toISOString(), sprites: [] };
    const existing = await this.runTool('fs_read_file', { path: manifestPath });
    if (existing.ok) {
      try {
        const parsed = JSON.parse(extractText(existing.output) ?? '{}') as Partial<AssetManifest>;
        if (Array.isArray(parsed.sprites)) manifest.sprites = parsed.sprites.filter((s) => Boolean(s && s.id && s.path));
        if (typeof parsed.generated_at === 'string') manifest.generated_at = parsed.generated_at;
      } catch {
        // start a fresh manifest when the previous one is unreadable
      }
    }

    const artifacts: string[] = [];
    for (const kind of wanted) {
      const id = `${kind}_placeholder`;
      const relPath = `assets/generated/${id}.svg`;
      const palette = paletteFor(`${payload.task_id}:${kind}`);
      await this.runToolOk('fs_write_file', { path: relPath, content: renderSvg(kind, palette) });
      manifest.sprites = manifest.sprites.filter((s) => s.id !== id);
      manifest.sprites.push({
        id,
        kind,
        path: relPath,
        size: { width: SPRITE_LIBRARY[kind].size, height: SPRITE_LIBRARY[kind].size },
        palette,
      });
      artifacts.push(relPath);
    }

    await this.runToolOk('fs_write_file', {
      path: manifestPath,
      content: `${JSON.stringify(manifest, null, 2)}\n`,
    });
    artifacts.push(manifestPath);
    return artifacts;
  }
}

function extractText(output: unknown): string | null {
  if (typeof output === 'string') return output;
  if (output && typeof output === 'object' && 'content' in output) {
    const value = (output as Record<string, unknown>).content;
    if (typeof value === 'string') return value;
  }
  return null;
}
