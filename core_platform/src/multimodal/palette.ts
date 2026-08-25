import type { BrightnessStats } from './types.js';

const MAX_SAMPLES = 8192;
const KMEANS_ITERATIONS = 12;

interface Point {
  r: number;
  g: number;
  b: number;
}

function collectSamples(rgba: Uint8Array): Point[] {
  const total = Math.floor(rgba.length / 4);
  if (total <= 0) return [];
  const stride = Math.max(1, Math.ceil(total / MAX_SAMPLES));
  const samples: Point[] = [];
  for (let i = 0; i < total; i += stride) {
    const o = i * 4;
    if (rgba[o + 3] < 8) continue;
    samples.push({ r: rgba[o], g: rgba[o + 1], b: rgba[o + 2] });
  }
  return samples;
}

function dist2(a: Point, b: Point): number {
  const dr = a.r - b.r;
  const dg = a.g - b.g;
  const db = a.b - b.b;
  return dr * dr + dg * dg + db * db;
}

function toHex(p: Point): string {
  const h = (v: number) => v.toString(16).padStart(2, '0');
  return `#${h(p.r)}${h(p.g)}${h(p.b)}`;
}

export function hexToRgb(hex: string): Point {
  const body = hex.replace('#', '');
  return {
    r: parseInt(body.slice(0, 2), 16),
    g: parseInt(body.slice(2, 4), 16),
    b: parseInt(body.slice(4, 6), 16),
  };
}

function lumaOf(p: Point): number {
  return 0.2126 * p.r + 0.7152 * p.g + 0.0722 * p.b;
}

export function extractPalette(rgba: Uint8Array, k = 5): string[] {
  const samples = collectSamples(rgba);
  if (samples.length === 0) return [];
  const clusters = Math.max(1, Math.min(k, samples.length));

  const centroids: Point[] = [samples[0]];
  while (centroids.length < clusters) {
    let best = samples[0];
    let bestScore = -1;
    for (const s of samples) {
      let minD = Infinity;
      for (const c of centroids) minD = Math.min(minD, dist2(s, c));
      if (minD > bestScore) {
        bestScore = minD;
        best = s;
      }
    }
    if (bestScore <= 0) break;
    centroids.push(best);
  }

  for (let iter = 0; iter < KMEANS_ITERATIONS; iter++) {
    const sums = centroids.map(() => ({ r: 0, g: 0, b: 0, n: 0 }));
    for (const s of samples) {
      let bi = 0;
      let bd = Infinity;
      for (let ci = 0; ci < centroids.length; ci++) {
        const d = dist2(s, centroids[ci]);
        if (d < bd) {
          bd = d;
          bi = ci;
        }
      }
      const acc = sums[bi];
      acc.r += s.r;
      acc.g += s.g;
      acc.b += s.b;
      acc.n++;
    }
    let moved = false;
    for (let ci = 0; ci < centroids.length; ci++) {
      if (sums[ci].n > 0) {
        const next = {
          r: Math.round(sums[ci].r / sums[ci].n),
          g: Math.round(sums[ci].g / sums[ci].n),
          b: Math.round(sums[ci].b / sums[ci].n),
        };
        if (dist2(next, centroids[ci]) > 0) moved = true;
        centroids[ci] = next;
      } else {
        let far = samples[0];
        let fd = -1;
        for (const s of samples) {
          let minD = Infinity;
          for (let cj = 0; cj < centroids.length; cj++) minD = Math.min(minD, dist2(s, centroids[cj]));
          if (minD > fd) {
            fd = minD;
            far = s;
          }
        }
        centroids[ci] = { ...far };
        moved = true;
      }
    }
    if (!moved && iter > 0) break;
  }

  const counts = new Array<number>(centroids.length).fill(0);
  for (const s of samples) {
    let bi = 0;
    let bd = Infinity;
    for (let ci = 0; ci < centroids.length; ci++) {
      const d = dist2(s, centroids[ci]);
      if (d < bd) {
        bd = d;
        bi = ci;
      }
    }
    counts[bi]++;
  }

  return centroids
    .map((c, i) => ({ hex: toHex(c), count: counts[i] }))
    .sort((a, b) => b.count - a.count || (a.hex < b.hex ? -1 : 1))
    .map((entry) => entry.hex);
}

export function brightnessStats(rgba: Uint8Array): BrightnessStats {
  const total = Math.floor(rgba.length / 4);
  let sumLuma = 0;
  let sumLumaSq = 0;
  let sumSat = 0;
  let n = 0;
  for (let i = 0; i < total; i++) {
    const o = i * 4;
    if (rgba[o + 3] < 8) continue;
    const r = rgba[o];
    const g = rgba[o + 1];
    const b = rgba[o + 2];
    const luma = lumaOf({ r, g, b });
    sumLuma += luma;
    sumLumaSq += luma * luma;
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    sumSat += mx === 0 ? 0 : (mx - mn) / mx;
    n++;
  }
  if (n === 0) return { mean_brightness: 0, std_brightness: 0, mean_saturation: 0 };
  const mean = sumLuma / n;
  const variance = Math.max(0, sumLumaSq / n - mean * mean);
  return { mean_brightness: mean, std_brightness: Math.sqrt(variance), mean_saturation: sumSat / n };
}

export function styleTags(palette: string[], stats: BrightnessStats): string[] {
  const tags: string[] = [];
  const paletteLuma = palette.length
    ? palette.reduce((acc, hex) => acc + lumaOf(hexToRgb(hex)), 0) / palette.length
    : stats.mean_brightness;
  const effectiveBrightness = Math.min(stats.mean_brightness, paletteLuma);
  if (effectiveBrightness < 85) tags.push('dark_palette');
  if (stats.std_brightness > 60) tags.push('high_contrast');
  if (stats.mean_saturation < 0.28 && stats.mean_brightness > 150) tags.push('pastel');
  if (stats.mean_saturation > 0.45) tags.push('vibrant');
  return tags;
}
