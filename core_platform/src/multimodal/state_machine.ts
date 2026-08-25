import type { FSMResult, FSMThresholds, MotionState, TrackSample } from './types.js';

const DEFAULT_THRESHOLDS: FSMThresholds = { speedEps: 8, vyUp: 20, vyDown: -20 };

function velocities(track: TrackSample[]): { vUp: number[]; vx: number[] } {
  const n = track.length;
  const vUp: number[] = new Array<number>(n);
  const vx: number[] = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const prev = Math.max(0, i - 1);
    const next = Math.min(n - 1, i + 1);
    const span = track[next].t - track[prev].t;
    if (span > 0) {
      vUp[i] = -(track[next].y - track[prev].y) / span;
      vx[i] = (track[next].x - track[prev].x) / span;
    } else {
      vUp[i] = 0;
      vx[i] = 0;
    }
  }
  return { vUp, vx };
}

export function synthesizeFSM(
  track: TrackSample[],
  thresholds: Partial<FSMThresholds> = {},
): FSMResult {
  const th: FSMThresholds = {
    speedEps: thresholds.speedEps ?? DEFAULT_THRESHOLDS.speedEps,
    vyUp: thresholds.vyUp ?? DEFAULT_THRESHOLDS.vyUp,
    vyDown: thresholds.vyDown ?? DEFAULT_THRESHOLDS.vyDown,
  };
  if (track.length === 0) return { states: ['Idle'], transitions: [], initial: 'Idle' };

  const n = track.length;
  const { vUp, vx } = velocities(track);
  const labels: MotionState[] = new Array<MotionState>(n);

  let i = 0;
  while (i < n) {
    if (vUp[i] >= th.vyUp) {
      let j = i;
      while (j < n && vUp[j] > th.vyDown) j++;
      const fallStart = Math.min(j, n - 1);
      let k = fallStart;
      while (k < n && Math.abs(vUp[k]) > th.speedEps) k++;
      const airEnd = k >= n ? n - 1 : k - 1;
      for (let m = i; m <= airEnd; m++) labels[m] = vUp[m] > 0 ? 'Jump' : 'Fall';
      i = airEnd + 1;
    } else {
      labels[i] = Math.abs(vx[i]) > th.speedEps ? 'Walk' : 'Idle';
      i++;
    }
  }

  const states: MotionState[] = [];
  for (const label of labels) {
    if (states.length === 0 || states[states.length - 1] !== label) states.push(label);
  }

  const counts = new Map<string, number>();
  for (let s = 1; s < n; s++) {
    const from = labels[s - 1];
    const to = labels[s];
    if (from === to) continue;
    const key = `${from}>${to}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const transitions: FSMResult['transitions'] = [];
  for (const [key, count] of counts) {
    const sep = key.indexOf('>');
    transitions.push({
      from: key.slice(0, sep) as MotionState,
      to: key.slice(sep + 1) as MotionState,
      count,
    });
  }

  return { states, transitions, initial: labels[0] };
}
