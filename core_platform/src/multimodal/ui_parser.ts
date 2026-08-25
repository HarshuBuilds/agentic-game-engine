import type { UIElement, UINode } from './types.js';

const COLOR_TOLERANCE = 12;
const MIN_RUN_LENGTH = 4;
const MIN_BAND_ROWS = 3;

interface Run {
  start: number;
  end: number;
}

interface Band {
  x0: number;
  x1: number;
  firstY: number;
  lastY: number;
  rows: number;
}

type Rgb = [number, number, number];

function backgroundColor(rgba: Uint8Array, width: number, height: number): Rgb {
  const counts = new Map<number, number>();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      const key = (rgba[o] << 16) | (rgba[o + 1] << 8) | rgba[o + 2];
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  let bestKey = 0;
  let bestCount = -1;
  for (const [key, count] of counts) {
    if (count > bestCount) {
      bestCount = count;
      bestKey = key;
    }
  }
  return [(bestKey >> 16) & 255, (bestKey >> 8) & 255, bestKey & 255];
}

function isForeground(rgba: Uint8Array, o: number, bg: Rgb): boolean {
  return (
    Math.abs(rgba[o] - bg[0]) > COLOR_TOLERANCE ||
    Math.abs(rgba[o + 1] - bg[1]) > COLOR_TOLERANCE ||
    Math.abs(rgba[o + 2] - bg[2]) > COLOR_TOLERANCE
  );
}

function classify(box: UIElement, imgW: number, imgH: number): UIElement['type'] {
  if (box.height <= Math.max(12, Math.floor(imgH * 0.08)) && box.width >= box.height * 2) return 'text';
  if (box.width <= imgW * 0.45 && box.height <= imgH * 0.35) return 'button';
  return 'panel';
}

export function parseUILayout(rgba: Uint8Array, width: number, height: number): UIElement[] {
  const bg = backgroundColor(rgba, width, height);
  const closed: Band[] = [];
  let open: Band[] = [];

  for (let y = 0; y < height; y++) {
    const runs: Run[] = [];
    let runStart = -1;
    for (let x = 0; x < width; x++) {
      const fg = isForeground(rgba, (y * width + x) * 4, bg);
      if (fg && runStart < 0) runStart = x;
      const rowEnd = !fg || x === width - 1;
      if (runStart >= 0 && rowEnd) {
        const end = fg ? x + 1 : x;
        if (end - runStart >= MIN_RUN_LENGTH) runs.push({ start: runStart, end });
        runStart = -1;
      }
    }

    const survivors: Band[] = [];
    for (const band of open) {
      const touches =
        band.lastY === y - 1 && runs.some((r) => r.start < band.x1 && r.end > band.x0);
      if (touches) survivors.push(band);
      else closed.push(band);
    }
    for (const run of runs) {
      const host = survivors.find((b) => run.start < b.x1 && run.end > b.x0);
      if (host) {
        host.x0 = Math.min(host.x0, run.start);
        host.x1 = Math.max(host.x1, run.end);
        host.lastY = y;
        host.rows++;
      } else {
        survivors.push({ x0: run.start, x1: run.end, firstY: y, lastY: y, rows: 1 });
      }
    }
    open = survivors;
  }
  closed.push(...open);

  const elements: UIElement[] = [];
  for (const band of closed) {
    if (band.rows < MIN_BAND_ROWS) continue;
    const box: UIElement = {
      type: 'panel',
      x: band.x0,
      y: band.firstY,
      width: band.x1 - band.x0,
      height: band.lastY - band.firstY + 1,
    };
    box.type = classify(box, width, height);
    elements.push(box);
  }
  return elements.sort((a, b) => a.y - b.y || a.x - b.x);
}

function contains(outer: UIElement, inner: UIElement): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height &&
    inner.width * inner.height < outer.width * outer.height
  );
}

export function buildHierarchy(elements: UIElement[]): UINode[] {
  const sorted = [...elements].sort(
    (a, b) => b.width * b.height - a.width * a.height || a.y - b.y || a.x - b.x,
  );
  const nodes: UINode[] = sorted.map((element) => ({ element, children: [] }));
  const roots: UINode[] = [];

  const insert = (node: UINode, targets: UINode[]): boolean => {
    for (const target of targets) {
      if (contains(target.element, node.element)) {
        if (!insert(node, target.children)) target.children.push(node);
        return true;
      }
    }
    return false;
  };

  for (const node of nodes) {
    if (!insert(node, roots)) roots.push(node);
  }
  return roots;
}

export function serializeUI(tree: UINode[]): string {
  const lines: string[] = [];
  const walk = (nodes: UINode[], depth: number): void => {
    for (const node of nodes) {
      const el = node.element;
      const label = el.label ? ` "${el.label}"` : '';
      lines.push(
        `${'  '.repeat(depth)}- ${el.type} (${el.x},${el.y}) ${el.width}x${el.height}${label}`,
      );
      walk(node.children, depth + 1);
    }
  };
  walk(tree, 0);
  return lines.join('\n');
}
