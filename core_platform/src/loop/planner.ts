import type { Intent } from './intent_parser.js';

export interface Component {
  name: string;
  type: 'script' | 'scene' | 'asset' | 'config';
  path: string;
  summary: string;
}

export interface TDD {
  components: Component[];
}

export interface ImplementationTask {
  id: string;
  type: 'Code' | 'Asset' | 'Config';
  description: string;
  target_file: string;
  dependencies: string[];
}

const PLATFORMER_SET: Component[] = [
  { name: 'MainScene', type: 'scene', path: 'scenes/main.tscn', summary: 'Primary level scene wiring player, coins and enemies.' },
  { name: 'PlayerController', type: 'script', path: 'scripts/player.gd', summary: 'CharacterBody2D movement, gravity and jump.' },
  { name: 'EnemyPatrol', type: 'script', path: 'scripts/enemy.gd', summary: 'Patrolling enemy between two points.' },
  { name: 'CoinPickup', type: 'script', path: 'scripts/coin.gd', summary: 'Collectible Area2D emitting collected signal.' },
  { name: 'HUD', type: 'script', path: 'scripts/hud.gd', summary: 'Score display CanvasLayer.' },
];

const GENERIC_SET: Component[] = [
  { name: 'MainScene', type: 'scene', path: 'scenes/main.tscn', summary: 'Primary scene.' },
  { name: 'GameLogic', type: 'script', path: 'scripts/game.gd', summary: 'Core game loop logic.' },
  { name: 'HUD', type: 'script', path: 'scripts/hud.gd', summary: 'UI overlay.' },
];

export class Planner {
  design(intent: Intent): TDD {
    if (intent.game_type === 'platformer') return { components: PLATFORMER_SET };
    return { components: GENERIC_SET };
  }

  generateTasks(tdd: TDD): ImplementationTask[] {
    const tasks: ImplementationTask[] = [];
    let prevConfig: string | null = null;
    let prevScene: string | null = null;
    tdd.components.forEach((c, i) => {
      const id = `tsk_${String(i).padStart(4, '0')}`;
      const deps: string[] = [];
      if (c.type !== 'config' && prevConfig) deps.push(prevConfig);
      if (c.type === 'asset' && prevScene) deps.push(prevScene);
      tasks.push({
        id,
        type: c.type === 'script' ? 'Code' : c.type === 'config' ? 'Config' : 'Asset',
        description: c.summary,
        target_file: c.path,
        dependencies: [...deps],
      });
      if (c.type === 'config') prevConfig = id;
      if (c.type === 'scene') prevScene = id;
    });
    return topologicalSort(tasks);
  }
}

export function topologicalSort(tasks: ImplementationTask[]): ImplementationTask[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const indeg = new Map(tasks.map((t) => [t.id, 0]));
  const dependents = new Map<string, string[]>();
  for (const t of tasks) {
    for (const d of t.dependencies) {
      if (!byId.has(d)) continue;
      indeg.set(t.id, (indeg.get(t.id) ?? 0) + 1);
      dependents.set(d, [...(dependents.get(d) ?? []), t.id]);
    }
  }
  const queue = tasks.filter((t) => (indeg.get(t.id) ?? 0) === 0).map((t) => t.id);
  const out: ImplementationTask[] = [];
  while (queue.length > 0) {
    const id = queue.shift() as string;
    out.push(byId.get(id) as ImplementationTask);
    for (const dep of dependents.get(id) ?? []) {
      indeg.set(dep, (indeg.get(dep) ?? 1) - 1);
      if ((indeg.get(dep) ?? 0) === 0) queue.push(dep);
    }
  }
  if (out.length !== tasks.length) throw new Error('Cyclic dependencies in task list');
  return out;
}
