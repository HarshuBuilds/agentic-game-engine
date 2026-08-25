import fs from 'node:fs';
import path from 'node:path';

export interface ArchetypeStats {
  health: number;
  energy: number;
  sociability: number;
}

export interface ArchetypeDef {
  archetype_id: string;
  name: string;
  role?: string;
  stats: ArchetypeStats;
  initial_facts: string[];
  visual_seed: number;
}

export interface DensityContext {
  role?: string;
  density?: number;
}

export type Role = 'villager' | 'guard' | 'merchant';

export interface StatRange {
  min: number;
  max: number;
}

export const ROLES: readonly Role[] = ['villager', 'guard', 'merchant'] as const;

export const ROLE_STAT_RANGES: Record<
  Role,
  { health: StatRange; energy: StatRange; sociability: StatRange }
> = {
  villager: { health: { min: 60, max: 100 }, energy: { min: 40, max: 90 }, sociability: { min: 50, max: 100 } },
  guard: { health: { min: 80, max: 130 }, energy: { min: 50, max: 95 }, sociability: { min: 20, max: 70 } },
  merchant: { health: { min: 55, max: 90 }, energy: { min: 45, max: 85 }, sociability: { min: 60, max: 100 } },
};

export const ROLE_FACT_POOLS: Record<Role, readonly string[]> = {
  villager: [
    'knows the well schedule',
    'grows barley behind the chapel',
    'owes the miller three coins',
    'heard wolves near the north fence',
    'sings at the harvest festival',
    'repairs fences on sundays',
  ],
  guard: [
    'patrols the east gate at dusk',
    'reports to captain Veyra',
    'lost a spear in the last raid',
    'suspects the tinker of smuggling',
    'keeps keys to the armory',
    'is owed a drink by the ferryman',
  ],
  merchant: [
    'sells salted river fish',
    'buys iron from the mountain caravan',
    'haggles harder after sunset',
    'keeps the ledger under the counter',
    'owes guild taxes by spring',
    'trades rumors for coin',
  ],
};

function hash32(input: string): number {
  let h = 2166136261 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seedValue: number): () => number {
  let a = seedValue >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clampNum(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value));
}

function lerpRange(range: StatRange, t: number): number {
  return range.min + (range.max - range.min) * t;
}

function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return slug.length > 0 ? slug : 'npc';
}

export class ArchetypeGenerator {
  private readonly seed: number;

  constructor(seed: number) {
    this.seed = seed >>> 0;
  }

  deriveArchetype(baseName: string, densityContext: DensityContext = {}): ArchetypeDef {
    const role = this.resolveRole(baseName, densityContext.role);
    const rand = mulberry32(hash32(`${this.seed}|${baseName}|${role}`));
    const ranges = ROLE_STAT_RANGES[role];
    const density = clampNum(densityContext.density ?? 0.5, 0, 1);

    const health = Math.round(lerpRange(ranges.health, rand()));
    const energy = Math.round(
      clampNum(lerpRange(ranges.energy, rand()) - density * 8, ranges.energy.min, ranges.energy.max),
    );
    const sociability = Math.round(
      clampNum(lerpRange(ranges.sociability, rand()) + density * 10, ranges.sociability.min, ranges.sociability.max),
    );

    const pool = [...ROLE_FACT_POOLS[role]];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = pool[i];
      pool[i] = pool[j];
      pool[j] = tmp;
    }
    const factCount = 2 + Math.floor(rand() * 3);
    const initialFacts = pool.slice(0, factCount).sort();

    return {
      archetype_id: `${slugify(baseName)}_${hash32(`${this.seed}|id|${baseName}`).toString(16).padStart(6, '0').slice(0, 6)}`,
      name: baseName.trim(),
      role,
      stats: { health, energy, sociability },
      initial_facts: initialFacts,
      visual_seed: hash32(`${this.seed}|visual|${baseName}`) % 1000000,
    };
  }

  private resolveRole(baseName: string, requested?: string): Role {
    if (requested !== undefined && (ROLES as readonly string[]).includes(requested)) {
      return requested as Role;
    }
    return ROLES[hash32(`${this.seed}|role|${baseName}`) % ROLES.length];
  }
}

export function exportNpcGd(arch: ArchetypeDef): string {
  const q = (value: string): string => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  const role = arch.role ?? 'villager';
  const traits = `{"health": ${arch.stats.health}.0, "energy": ${arch.stats.energy}.0, "sociability": ${arch.stats.sociability}.0}`;
  const lines: string[] = [
    'var brain: NPCBrain = NPCBrain.new()',
    'brain.name = "NPCBrain"',
    `brain.npc_id = ${q(arch.archetype_id)}`,
    `brain.persona = {"name": ${q(arch.name)}, "role": ${q(role)}, "traits": ${traits}}`,
    `brain.visual_seed = ${arch.visual_seed}`,
    'add_child(brain)',
  ];
  for (const fact of arch.initial_facts) {
    lines.push(`brain.memory.learn_fact(${q(fact)}, 1.0)`);
  }
  return `${lines.join('\n')}\n`;
}

export interface ArchetypeManifest {
  version: number;
  count: number;
  archetypes: ArchetypeDef[];
}

export function writeManifest(dir: string, archs: readonly ArchetypeDef[]): string {
  fs.mkdirSync(dir, { recursive: true });
  const manifest: ArchetypeManifest = {
    version: 1,
    count: archs.length,
    archetypes: [...archs],
  };
  const file = path.join(dir, 'archetypes.json');
  fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return file;
}
