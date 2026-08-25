import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { brightnessStats, extractPalette, styleTags } from '../src/multimodal/palette.js';
import { buildHierarchy, parseUILayout, serializeUI } from '../src/multimodal/ui_parser.js';
import { inferPhysics } from '../src/multimodal/physics_inference.js';
import { synthesizeFSM } from '../src/multimodal/state_machine.js';
import { GDDSynthesizer } from '../src/multimodal/gdd_synthesizer.js';
import { IngestService, processImage } from '../src/multimodal/ingest_service.js';
import { DEFAULT_PHYSICS, GDDSchema } from '../src/multimodal/types.js';
import type { TrackSample } from '../src/multimodal/types.js';

type Rgb = [number, number, number];

const W = 64;
const H = 48;
const BG: Rgb = [22, 42, 66];
const WHITE: Rgb = [245, 245, 245];
const BAND = { x0: 6, y0: 10, x1: 58, y1: 18 };

function hexOf(c: Rgb): string {
  const h = (v: number) => v.toString(16).padStart(2, '0');
  return `#${h(c[0])}${h(c[1])}${h(c[2])}`;
}

function makeBuffer(bg: Rgb): Uint8Array {
  const buf = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    buf[i * 4] = bg[0];
    buf[i * 4 + 1] = bg[1];
    buf[i * 4 + 2] = bg[2];
    buf[i * 4 + 3] = 255;
  }
  return buf;
}

function fillRect(buf: Uint8Array, x0: number, y0: number, x1: number, y1: number, color: Rgb): void {
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const o = (y * W + x) * 4;
      buf[o] = color[0];
      buf[o + 1] = color[1];
      buf[o + 2] = color[2];
      buf[o + 3] = 255;
    }
  }
}

function bandBuffer(bg: Rgb, fg: Rgb): Uint8Array {
  const buf = makeBuffer(bg);
  fillRect(buf, BAND.x0, BAND.y0, BAND.x1, BAND.y1, fg);
  return buf;
}

function projectileTrack(): TrackSample[] {
  const gTruth = 9.82;
  const v0m = 3;
  const speedM = 1.2;
  const mps = 0.01;
  const v0px = v0m / mps;
  const gpx = gTruth / mps;
  const speedPx = speedM / mps;
  const T = (2 * v0px) / gpx;
  const dt = 1 / 30;
  const track: TrackSample[] = [];
  for (let t = 0; t <= T + 1e-9; t += dt) {
    const heightPx = v0px * t - 0.5 * gpx * t * t;
    track.push({ t, x: speedPx * t, y: 500 - heightPx });
  }
  return track;
}

function walkJumpWalkTrack(): TrackSample[] {
  const fps = 30;
  const dt = 1 / fps;
  const walkSpeed = 90;
  const jumpV0 = 240;
  const jumpG = 900;
  const segments: Array<{ dur: number; kind: 'idle' | 'walk' | 'air' }> = [
    { dur: 0.5, kind: 'idle' },
    { dur: 0.5, kind: 'walk' },
    { dur: (2 * jumpV0) / jumpG, kind: 'air' },
    { dur: 0.6, kind: 'walk' },
    { dur: 0.5, kind: 'idle' },
  ];
  const out: TrackSample[] = [];
  let x = 0;
  for (const seg of segments) {
    const steps = Math.round(seg.dur * fps);
    for (let s = 0; s < steps; s++) {
      const localT = s * dt;
      if (seg.kind !== 'idle') x += walkSpeed * dt;
      let y = 500;
      if (seg.kind === 'air') {
        y = 500 - (jumpV0 * localT - 0.5 * jumpG * localT * localT);
      }
      out.push({ t: out.length * dt, x, y });
    }
  }
  return out;
}

describe('palette', () => {
  it('ranks the background color first via deterministic k-means', () => {
    const palette = extractPalette(bandBuffer(BG, WHITE), 3);
    expect(palette.length).toBeGreaterThanOrEqual(2);
    expect(palette[0]).toBe(hexOf(BG));
    expect(palette.every((hex) => /^#[0-9a-f]{6}$/.test(hex))).toBe(true);
  });

  it('emits heuristic style tags', () => {
    const darkBuf = bandBuffer([10, 10, 12], WHITE);
    const darkTags = styleTags(extractPalette(darkBuf, 2), brightnessStats(darkBuf));
    expect(darkTags).toContain('dark_palette');
    expect(darkTags).toContain('high_contrast');

    const pastelBuf = bandBuffer([230, 220, 235], [210, 225, 205]);
    const pastelTags = styleTags(extractPalette(pastelBuf, 2), brightnessStats(pastelBuf));
    expect(pastelTags).toContain('pastel');

    const vibrantBuf = bandBuffer([200, 30, 40], [30, 60, 200]);
    const vibrantTags = styleTags(extractPalette(vibrantBuf, 2), brightnessStats(vibrantBuf));
    expect(vibrantTags).toContain('vibrant');
  });
});

describe('ui parser', () => {
  it('detects a white band as a ui box over the dominant background', () => {
    const elements = parseUILayout(bandBuffer(BG, WHITE), W, H);
    expect(elements.length).toBeGreaterThanOrEqual(1);
    const band = elements.find((el) => el.width >= 40 && el.y <= BAND.y0 && el.height >= 6);
    expect(band).toBeDefined();
    if (band) {
      expect(band.x).toBe(BAND.x0);
      expect(band.y).toBe(BAND.y0);
      expect(band.width).toBe(BAND.x1 - BAND.x0);
      expect(band.height).toBe(BAND.y1 - BAND.y0);
    }
    const blank = parseUILayout(makeBuffer(BG), W, H);
    expect(blank).toHaveLength(0);
  });

  it('builds a containment hierarchy and serializes it', () => {
    const panel = { type: 'panel' as const, x: 0, y: 0, width: 64, height: 48 };
    const text = { type: 'text' as const, x: 6, y: 10, width: 52, height: 8 };
    const tree = buildHierarchy([text, panel]);
    expect(tree).toHaveLength(1);
    expect(tree[0].element.type).toBe('panel');
    expect(tree[0].children).toHaveLength(1);
    expect(tree[0].children[0].element).toEqual(text);
    const serialized = serializeUI(tree);
    expect(serialized).toContain('- panel (0,0) 64x48');
    expect(serialized).toContain('  - text (6,10) 52x8');
  });
});

describe('physics inference', () => {
  it('recovers gravity and jump velocity from a synthetic projectile within 10%', () => {
    const result = inferPhysics(projectileTrack(), { fps: 30 });
    expect(result.gravity).toBeGreaterThan(9.82 * 0.9);
    expect(result.gravity).toBeLessThan(9.82 * 1.1);
    expect(result.jump_velocity).toBeLessThan(0);
    expect(result.jump_velocity).toBeGreaterThan(-3 * 1.1);
    expect(result.jump_velocity).toBeLessThan(-3 * 0.9);
    expect(result.speed).toBeGreaterThan(1.2 * 0.9);
    expect(result.speed).toBeLessThan(1.2 * 1.1);
    expect(result.unit_height_px).toBe(180);
  });

  it('falls back to defaults when no airborne phase exists', () => {
    const flat: TrackSample[] = [];
    for (let i = 0; i < 20; i++) {
      flat.push({ t: i / 30, x: 50 * (i / 30), y: 100 });
    }
    const result = inferPhysics(flat, { fps: 30 });
    expect(result).toEqual(DEFAULT_PHYSICS);
  });
});

describe('state machine synthesis', () => {
  it('classifies idle-walk-jump-walk-idle with counted transitions', () => {
    const fsm = synthesizeFSM(walkJumpWalkTrack());
    expect(fsm.initial).toBe('Idle');
    expect(fsm.states).toEqual(['Idle', 'Walk', 'Jump', 'Fall', 'Walk', 'Idle']);
    const counts = new Map(fsm.transitions.map((tr) => [`${tr.from}->${tr.to}`, tr.count]));
    for (const edge of ['Idle->Walk', 'Walk->Jump', 'Jump->Fall', 'Fall->Walk']) {
      expect(counts.get(edge)).toBeGreaterThan(0);
    }
  });
});

describe('gdd synthesizer', () => {
  const synth = new GDDSynthesizer();

  it('combines analysis results into a schema-valid GDD', () => {
    const elements = parseUILayout(bandBuffer(BG, WHITE), W, H);
    const gdd = synth.combine({
      paletteResult: { palette_hex: [hexOf(BG)], style_tags: ['dark_palette'] },
      uiTree: buildHierarchy(elements),
      physics: inferPhysics(projectileTrack(), { fps: 30 }),
      fsm: synthesizeFSM(walkJumpWalkTrack()),
    });
    expect(GDDSchema.parse(gdd)).toBeDefined();
    expect(Object.keys(gdd)).toEqual(
      expect.arrayContaining(['schema', 'version', 'environment', 'ui_layouts', 'physics', 'characters']),
    );
    expect(gdd.schema).toBe('age.gdd');
    expect(gdd.version).toBe(1);
    expect(gdd.physics?.gravity).toBeCloseTo(9.8, 0);
  });

  it('omits absent optional groups and generates numeric prompts', () => {
    const bare = synth.combine({});
    expect(Object.keys(bare)).toEqual(['schema', 'version']);

    const prompts = synth.contextualPrompts(
      synth.combine({
        paletteResult: { palette_hex: [hexOf(BG)], style_tags: ['dark_palette'] },
        physics: { gravity: 9.8, jump_velocity: -4, speed: 5, unit_height_px: 180 },
        fsm: { states: ['Idle', 'Walk'], transitions: [], initial: 'Idle' },
        uiTree: buildHierarchy([{ type: 'button', x: 10, y: 20, width: 20, height: 10 }]),
      }),
    );
    expect(prompts.some((p) => p.includes('gravity=9.8'))).toBe(true);
    expect(prompts.some((p) => p.includes('jump velocity=-4'))).toBe(true);
    expect(prompts.some((p) => p.startsWith("UI layout 'main'"))).toBe(true);
    expect(prompts.some((p) => p.includes(`palette ${hexOf(BG)}`))).toBe(true);
    expect(synth.contextualPrompts(synth.combine({}))).toHaveLength(0);
  });
});

describe('ingest service', () => {
  it('persists jobs, routes handlers, and returns results', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'age-mm-'));
    try {
      const buf = bandBuffer(BG, WHITE);
      const service = new IngestService(tmpDir, {
        image: async () => ({ ok: true, analysis: processImage(buf, W, H) }),
      });
      const record = await service.submit({
        job_id: 'job-1',
        sessions_id: 'sess-1',
        kind: 'image',
        uri: 'file:///screen.raw',
        size_bytes: buf.length,
      });
      expect(record.status).toBe('completed');
      expect(fs.existsSync(path.join(tmpDir, 'sess-1', 'job-1.json'))).toBe(true);
      expect(service.status('job-1')?.status).toBe('completed');

      const result = service.results('job-1') as {
        ok: boolean;
        analysis: { palette_hex: string[]; ui_elements: unknown[]; style_tags: string[] };
      };
      expect(result.ok).toBe(true);
      expect(result.analysis.palette_hex[0]).toBe(hexOf(BG));
      expect(result.analysis.ui_elements.length).toBeGreaterThanOrEqual(1);

      const docRecord = await service.submit({
        job_id: 'job-2',
        sessions_id: 'sess-1',
        kind: 'document',
        uri: 'file:///notes.txt',
        size_bytes: 128,
      });
      expect(docRecord.status).toBe('completed');
      expect(service.results('job-2')).toMatchObject({ analyzed: false });

      expect(service.status('missing-job')).toBeNull();
      expect(() => service.results('missing-job')).toThrow();
      await expect(
        service.submit({
          job_id: '',
          sessions_id: 'sess-1',
          kind: 'image',
          uri: 'x',
          size_bytes: -1,
        }),
      ).rejects.toThrow();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
