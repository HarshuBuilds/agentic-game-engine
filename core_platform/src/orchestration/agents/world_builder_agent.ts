import { BaseAgent } from './base_agent.js';
import type { TaskAssignmentPayload } from '../protocol.js';

export interface LevelEntity {
  type: string;
  x: number;
  y: number;
}

export interface LevelLayout {
  width: number;
  height: number;
  tile_size: number;
  seed: number;
  ground: number[][];
  player_spawn: { x: number; y: number };
  entities: LevelEntity[];
}

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ADJECTIVES = ['forgotten', 'sunken', 'whispering', 'gilded', 'shattered', 'emerald', 'hollow'];
const PLACES = ['hollows', 'reach', 'expanse', 'vaults', 'marches', 'depths'];

export class WorldBuilderAgent extends BaseAgent {
  readonly role = 'world_builder';

  protected async performTask(payload: TaskAssignmentPayload): Promise<string[]> {
    const seed = hashString(`${payload.task_id}:${payload.description}`);
    const layout = buildLevelLayout(seed);
    const lore = buildLore(seed, payload);

    await this.runToolOk('fs_write_file', {
      path: 'design/level_01.json',
      content: `${JSON.stringify(layout, null, 2)}\n`,
    });
    await this.runToolOk('fs_write_file', { path: 'design/lore.md', content: lore });

    return ['design/level_01.json', 'design/lore.md'];
  }
}

export function buildLevelLayout(seed: number): LevelLayout {
  const rand = mulberry32(seed);
  const width = 48;
  const height = 16;
  const tileSize = 32;
  const ground: number[][] = Array.from({ length: height }, () => new Array<number>(width).fill(0));

  let surfaceY = 11;
  const surfaceHeights: number[] = [];
  for (let x = 0; x < width; x++) {
    const drift = rand();
    if (drift < 0.3 && surfaceY < 13) surfaceY += 1;
    else if (drift > 0.7 && surfaceY > 8) surfaceY -= 1;
    surfaceHeights.push(surfaceY);
    for (let y = surfaceY; y < height; y++) ground[y][x] = 1;
  }

  const platformTops: Array<{ x: number; y: number }> = [];
  let px = 6 + Math.floor(rand() * 4);
  while (px < width - 6) {
    const py = surfaceHeights[px] - (3 + Math.floor(rand() * 3));
    const span = 2 + Math.floor(rand() * 2);
    for (let dx = 0; dx <= span && px + dx < width; dx++) {
      if (py >= 1) ground[py][px + dx] = 2;
    }
    platformTops.push({ x: px + Math.floor(span / 2), y: py });
    px += span + 4 + Math.floor(rand() * 5);
  }

  const entities: LevelEntity[] = [];
  for (const top of platformTops) {
    entities.push({ type: 'coin', x: top.x * tileSize, y: (top.y - 1) * tileSize });
  }
  for (let x = 12; x < width - 4; x += 10 + Math.floor(rand() * 8)) {
    entities.push({ type: 'enemy', x: x * tileSize, y: (surfaceHeights[x] - 1) * tileSize });
  }

  return {
    width,
    height,
    tile_size: tileSize,
    seed,
    ground,
    player_spawn: { x: 2 * tileSize, y: (surfaceHeights[2] - 1) * tileSize },
    entities,
  };
}

function buildLore(seed: number, payload: TaskAssignmentPayload): string {
  const rand = mulberry32(seed ^ 0x9e3779b9);
  const place = `${ADJECTIVES[Math.floor(rand() * ADJECTIVES.length)]} ${PLACES[Math.floor(rand() * PLACES.length)]}`;
  const text = payload.description.toLowerCase();
  const threat = /enemy|monster|mob/.test(text) ? 'patrolling constructs' : 'wandering echoes';
  const prize = /coin|collect|pickup|star/.test(text) ? 'scattered coins of the old mint' : 'lost relics';
  return [
    `# Lore: The ${place}`,
    '',
    `Long before the first spawn point was carved, the ${place} thrived. Now only ${threat} keep their endless routes across the broken tiles.`,
    '',
    `Travellers brave enough to cross may gather the ${prize}, but the ground shifts where it should not, and every jump matters.`,
    '',
    '_Compiled by the World Builder from the project brief._',
    '',
  ].join('\n');
}
