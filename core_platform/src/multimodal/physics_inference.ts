import { DEFAULT_PHYSICS, DEFAULT_UNIT_HEIGHT_PX } from './types.js';
import type { PhysicsParams, TrackSample } from './types.js';

export interface InferPhysicsOptions {
  unitHeightPx?: number;
  fps?: number;
}

const METERS_PER_BODY_HEIGHT = 1.8;

function resolveTimes(track: TrackSample[], fps: number): number[] {
  const t = track.map((s) => s.t);
  const diffs: number[] = [];
  for (let i = 1; i < t.length; i++) diffs.push(t[i] - t[i - 1]);
  if (diffs.length === 0) return t;
  const sorted = [...diffs].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const frameLike =
    median > 0 && Math.abs(median - 1) < 1e-6 && t.every((v) => Number.isInteger(v));
  return frameLike ? t.map((v) => v / fps) : t;
}

function verticalVelocity(t: number[], y: number[]): number[] {
  const n = t.length;
  const v: number[] = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const prev = Math.max(0, i - 1);
    const next = Math.min(n - 1, i + 1);
    const span = t[next] - t[prev];
    v[i] = span > 0 ? (y[next] - y[prev]) / span : 0;
  }
  return v;
}

function smooth(values: number[]): number[] {
  const n = values.length;
  const out: number[] = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const prev = Math.max(0, i - 1);
    const next = Math.min(n - 1, i + 1);
    let sum = 0;
    for (let j = prev; j <= next; j++) sum += values[j];
    out[i] = sum / (next - prev + 1);
  }
  return out;
}

interface ParabolaFit {
  c0: number;
  c1: number;
  c2: number;
  uCenter: number;
}

function solve3(a: number[], b: number[]): number[] | null {
  const m = [
    [a[0], a[1], a[2], b[0]],
    [a[3], a[4], a[5], b[1]],
    [a[6], a[7], a[8], b[2]],
  ];
  for (let col = 0; col < 3; col++) {
    let pivot = col;
    for (let row = col + 1; row < 3; row++) {
      if (Math.abs(m[row][col]) > Math.abs(m[pivot][col])) pivot = row;
    }
    if (Math.abs(m[pivot][col]) < 1e-12) return null;
    const tmp = m[col];
    m[col] = m[pivot];
    m[pivot] = tmp;
    for (let row = 0; row < 3; row++) {
      if (row === col) continue;
      const factor = m[row][col] / m[col][col];
      for (let k = col; k <= 3; k++) m[row][k] -= factor * m[col][k];
    }
  }
  return [m[0][3] / m[0][0], m[1][3] / m[1][1], m[2][3] / m[2][2]];
}

function fitParabola(t: number[], y: number[]): ParabolaFit | null {
  const uCenter = (t[0] + t[t.length - 1]) / 2;
  let s0 = 0;
  let s1 = 0;
  let s2 = 0;
  let s3 = 0;
  let s4 = 0;
  let p0 = 0;
  let p1 = 0;
  let p2 = 0;
  for (let i = 0; i < t.length; i++) {
    const u = t[i] - uCenter;
    const u2 = u * u;
    s0 += 1;
    s1 += u;
    s2 += u2;
    s3 += u2 * u;
    s4 += u2 * u2;
    p0 += y[i];
    p1 += y[i] * u;
    p2 += y[i] * u2;
  }
  const solution = solve3([s0, s1, s2, s1, s2, s3, s2, s3, s4], [p0, p1, p2]);
  if (!solution) return null;
  return { c0: solution[0], c1: solution[1], c2: solution[2], uCenter };
}

function horizontalSlope(indices: number[], t: number[], x: number[]): number | null {
  let n = 0;
  let st = 0;
  let sx = 0;
  let stt = 0;
  let stx = 0;
  for (const i of indices) {
    n++;
    st += t[i];
    sx += x[i];
    stt += t[i] * t[i];
    stx += t[i] * x[i];
  }
  const denom = n * stt - st * st;
  if (Math.abs(denom) < 1e-12) return null;
  return (n * stx - st * sx) / denom;
}

export function inferPhysics(track: TrackSample[], opts: InferPhysicsOptions = {}): PhysicsParams {
  const unitHeightPx = opts.unitHeightPx ?? DEFAULT_UNIT_HEIGHT_PX;
  const defaults = (): PhysicsParams => ({ ...DEFAULT_PHYSICS, unit_height_px: unitHeightPx });
  if (track.length < 5) return defaults();

  const t = resolveTimes(track, opts.fps ?? 30);
  const vy = smooth(verticalVelocity(t, track.map((s) => s.y)));

  let vmax = 0;
  for (const v of vy) vmax = Math.max(vmax, Math.abs(v));
  const eps = 0.25 * vmax;
  if (!(eps > 0)) return defaults();

  let a = -1;
  for (let i = 0; i < vy.length; i++) {
    if (vy[i] <= -eps) {
      a = i;
      break;
    }
  }
  if (a < 0) return defaults();

  let b = -1;
  for (let i = vy.length - 1; i > a; i--) {
    if (vy[i] >= eps) {
      b = i;
      break;
    }
  }
  if (b < 0 || b - a < 3) return defaults();

  const fit = fitParabola(t.slice(a, b + 1), track.map((s) => s.y).slice(a, b + 1));
  if (!fit) return defaults();
  const gravityPx = 2 * fit.c2;
  const v0Px = fit.c1 + 2 * fit.c2 * (t[a] - fit.uCenter);
  if (!(gravityPx > 0) || !Number.isFinite(v0Px)) return defaults();

  const groundIdx: number[] = [];
  for (let i = 0; i < t.length; i++) {
    if (i < a || i > b) groundIdx.push(i);
  }
  const useIdx = groundIdx.length >= 2 ? groundIdx : t.map((_, i) => i);
  const slope = horizontalSlope(useIdx, t, track.map((s) => s.x));
  const mps = METERS_PER_BODY_HEIGHT / unitHeightPx;
  const speedPx = slope !== null ? Math.abs(slope) : DEFAULT_PHYSICS.speed / mps;

  return {
    gravity: gravityPx * mps,
    jump_velocity: v0Px * mps,
    speed: speedPx * mps,
    unit_height_px: unitHeightPx,
  };
}
