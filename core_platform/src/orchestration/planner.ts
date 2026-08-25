import { z } from 'zod';
import { TaskGraph } from './dag.js';
import type { LLMClient } from './agents/base_agent.js';

export interface PlannedTask {
  id: string;
  module: string;
  description: string;
  dependencies: string[];
  deliverables: string[];
}

export const PlannedPlanSchema = z.object({
  tasks: z
    .array(
      z.object({
        id: z.string().min(1),
        module: z.string().min(1),
        description: z.string().default(''),
        dependencies: z.array(z.string()).default([]),
        deliverables: z.array(z.string()).default([]),
      }),
    )
    .min(1),
});

const PLANNER_SYSTEM_PROMPT = [
  'You are a technical game project planner.',
  'Given a game brief, respond with STRICT JSON only (no prose, no code fences) matching:',
  '{"tasks":[{"id":"snake_case_id","module":"design|world|mechanics|assets|ui|qa","description":"what to build","dependencies":["other_task_ids"],"deliverables":["relative/file.paths"]}]}',
  'Follow the standard flow: design (GDD) first, then world, mechanics, assets, ui, and always end with qa tasks that depend on every deliverable-producing task.',
].join(' ');

export class Planner {
  constructor(private llmClient?: LLMClient) {}

  async decompose(prompt: string, projectContext: Record<string, unknown> = {}): Promise<TaskGraph> {
    let planned = this.llmClient ? await this.tryLlmDecompose(prompt, projectContext).catch(() => null) : null;
    if (!planned || planned.length === 0) {
      planned = new OfflinePlanner().plan(prompt);
    }
    return buildTaskGraph(planned);
  }

  private async tryLlmDecompose(prompt: string, projectContext: Record<string, unknown>): Promise<PlannedTask[] | null> {
    if (!this.llmClient) return null;
    const raw = await this.llmClient.complete(
      [
        { role: 'system', content: PLANNER_SYSTEM_PROMPT },
        { role: 'user', content: `Brief: ${prompt}\nContext: ${JSON.stringify(projectContext)}` },
      ],
      { temperature: 0.2 },
    );
    const jsonText = extractJsonObject(raw);
    if (!jsonText) return null;
    const parsed: unknown = JSON.parse(jsonText);
    const result = PlannedPlanSchema.safeParse(parsed);
    if (!result.success) return null;
    return normalizeTasks(result.data.tasks);
  }
}

export function extractJsonObject(raw: string): string | null {
  const unfenced = raw.replace(/```[a-zA-Z]*\s*/g, '');
  const start = unfenced.indexOf('{');
  const end = unfenced.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  return unfenced.slice(start, end + 1);
}

function normalizeTasks(tasks: Array<{ id: string; module: string; description?: string; dependencies?: string[]; deliverables?: string[] }>): PlannedTask[] {
  const seen = new Set<string>();
  const out: PlannedTask[] = [];
  for (const t of tasks) {
    const id = t.id.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      module: t.module.trim() || 'mechanics',
      description: t.description ?? '',
      dependencies: (t.dependencies ?? []).map((d) => d.trim()).filter((d) => d && d !== id),
      deliverables: t.deliverables ?? [],
    });
  }
  const ids = new Set(out.map((t) => t.id));
  for (const t of out) {
    t.dependencies = [...new Set(t.dependencies)].filter((d) => ids.has(d));
  }
  return out;
}

export function buildTaskGraph(planned: PlannedTask[]): TaskGraph {
  const graph = new TaskGraph();
  for (const task of planned) {
    graph.addTask({
      task_id: task.id,
      module: task.module,
      description: task.description,
      dependencies: [],
      deliverables: task.deliverables,
    });
  }
  for (const task of planned) {
    for (const dep of task.dependencies) {
      try {
        graph.addDependency(dep, task.id);
      } catch {
        // skip edges that would introduce cycles or reference missing nodes
      }
    }
  }
  return graph;
}

interface DetectedFeatures {
  genre: 'platformer' | 'rpg' | 'shooter' | 'generic';
  coins: boolean;
  enemies: boolean;
  menu: boolean;
  settings: boolean;
  saveSystem: boolean;
}

function detectFeatures(prompt: string): DetectedFeatures {
  const text = prompt.toLowerCase();
  return {
    genre: /platformer|jump/.test(text)
      ? 'platformer'
      : /shooter|shoot|bullet/.test(text)
        ? 'shooter'
        : /rpg|quest|inventory/.test(text)
          ? 'rpg'
          : 'generic',
    coins: /coin|collect|pickup|star|gem/.test(text),
    enemies: /enem(?:y|ies)|monster|mobs?|combat|slime/.test(text),
    menu: /\bmenu\b|main menu/.test(text),
    settings: /settings|options/.test(text),
    saveSystem: /save|persist|checkpoint/.test(text),
  };
}

export class OfflinePlanner {
  plan(prompt: string): PlannedTask[] {
    const f = detectFeatures(prompt);
    const brief = prompt.trim();
    const tasks: PlannedTask[] = [];

    tasks.push({
      id: 'gdd_design',
      module: 'design',
      description: `Write the Game Design Document for the project: ${brief}`,
      dependencies: [],
      deliverables: ['design/gdd.md'],
    });

    tasks.push({
      id: 'world_layout',
      module: 'world',
      description: `Generate the level layout, terrain grid and lore blurb for: ${brief}`,
      dependencies: ['gdd_design'],
      deliverables: ['design/level_01.json', 'design/lore.md'],
    });

    tasks.push({
      id: 'player_controller',
      module: 'mechanics',
      description:
        f.genre === 'platformer'
          ? 'Implement platformer player movement: run, jump and gravity in scripts/player.gd'
          : 'Implement player movement controller in scripts/player.gd',
      dependencies: ['gdd_design'],
      deliverables: ['scripts/player.gd'],
    });

    if (f.coins) {
      tasks.push({
        id: 'pickup_collection',
        module: 'mechanics',
        description: 'Add coin collection handling to the player controller: coin detection, counter signal and respawn',
        dependencies: ['player_controller'],
        deliverables: ['scripts/player.gd'],
      });
    }

    if (f.enemies) {
      tasks.push({
        id: 'enemy_ai',
        module: 'mechanics',
        description: 'Implement patrolling enemy behaviour with wall flips and contact damage in scripts/enemy.gd',
        dependencies: ['player_controller'],
        deliverables: ['scripts/enemy.gd'],
      });
    }

    if (f.saveSystem) {
      tasks.push({
        id: 'save_system',
        module: 'mechanics',
        description: 'Implement save and load of game state as JSON in scripts/save_system.gd',
        dependencies: ['gdd_design'],
        deliverables: ['scripts/save_system.gd'],
      });
    }

    if (f.menu) {
      tasks.push({
        id: 'main_menu_ui',
        module: 'ui',
        description: 'Build the main menu scene script with play and quit actions in scripts/main_menu.gd',
        dependencies: ['gdd_design'],
        deliverables: ['scripts/main_menu.gd'],
      });
    }

    if (f.settings) {
      tasks.push({
        id: 'settings_menu_ui',
        module: 'ui',
        description: 'Build the settings screen script exposing audio volume controls in scripts/settings_menu.gd',
        dependencies: ['gdd_design'],
        deliverables: ['scripts/settings_menu.gd'],
      });
    }

    const assetKinds: string[] = ['player'];
    if (f.enemies) assetKinds.push('enemy');
    if (f.coins) assetKinds.push('coin');
    tasks.push({
      id: 'asset_generation',
      module: 'assets',
      description: `Generate placeholder SVG sprites (${assetKinds.join(', ')}) and the asset manifest`,
      dependencies: ['world_layout'],
      deliverables: ['assets/manifest.json', ...assetKinds.map((k) => `assets/generated/${k}_placeholder.svg`)],
    });

    const producerIds = tasks.map((t) => t.id);
    tasks.push({
      id: 'qa_final_test',
      module: 'qa',
      description:
        'Run QA lint over all produced scripts, designs and assets; write reports/qa_report.md; report any defects found',
      dependencies: producerIds.filter((id) => id !== 'qa_final_test'),
      deliverables: ['reports/qa_report.md'],
    });

    return tasks;
  }
}
