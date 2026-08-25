import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ArchetypeGenerator,
  ROLE_FACT_POOLS,
  ROLE_STAT_RANGES,
  ROLES,
  exportNpcGd,
  writeManifest,
} from '../src/npc/archetypes.js';
import type { ArchetypeDef } from '../src/npc/archetypes.js';

function sampleAll(gen: ArchetypeGenerator): Record<string, ArchetypeDef> {
  const out: Record<string, ArchetypeDef> = {};
  for (const role of ROLES) {
    for (const name of ['Marta', 'Bren', 'Sella']) {
      out[`${name}_${role}`] = gen.deriveArchetype(name, { role });
    }
  }
  return out;
}

describe('archetype generator', () => {
  it('is deterministic for the same seed', () => {
    const a = sampleAll(new ArchetypeGenerator(42));
    const b = sampleAll(new ArchetypeGenerator(42));
    expect(b).toEqual(a);
  });

  it('diverges across different seeds', () => {
    const a = sampleAll(new ArchetypeGenerator(1));
    const b = sampleAll(new ArchetypeGenerator(2));
    expect(JSON.stringify(b)).not.toBe(JSON.stringify(a));
  });

  it('keeps stats inside role bounds', () => {
    const gen = new ArchetypeGenerator(7);
    for (const role of ROLES) {
      for (let i = 0; i < 25; i++) {
        const arch = gen.deriveArchetype(`npc_${i}`, { role });
        const r = ROLE_STAT_RANGES[role];
        expect(arch.stats.health).toBeGreaterThanOrEqual(r.health.min);
        expect(arch.stats.health).toBeLessThanOrEqual(r.health.max);
        expect(arch.stats.energy).toBeGreaterThanOrEqual(r.energy.min);
        expect(arch.stats.energy).toBeLessThanOrEqual(r.energy.max);
        expect(arch.stats.sociability).toBeGreaterThanOrEqual(r.sociability.min);
        expect(arch.stats.sociability).toBeLessThanOrEqual(r.sociability.max);
      }
    }
  });

  it('picks 2-4 distinct facts from the role pool', () => {
    const gen = new ArchetypeGenerator(99);
    for (const role of ROLES) {
      for (let i = 0; i < 15; i++) {
        const arch = gen.deriveArchetype(`town_${i}`, { role });
        expect(arch.initial_facts.length).toBeGreaterThanOrEqual(2);
        expect(arch.initial_facts.length).toBeLessThanOrEqual(4);
        expect(new Set(arch.initial_facts).size).toBe(arch.initial_facts.length);
        for (const fact of arch.initial_facts) {
          expect(ROLE_FACT_POOLS[role]).toContain(fact);
        }
      }
    }
  });

  it('honors requested role and shifts stats with density', () => {
    const gen = new ArchetypeGenerator(5);
    const low = gen.deriveArchetype('Aldric', { role: 'guard', density: 0 });
    const high = gen.deriveArchetype('Aldric', { role: 'guard', density: 1 });
    expect(low.role).toBe('guard');
    expect(high.role).toBe('guard');
    expect(high.stats.sociability).toBeGreaterThanOrEqual(low.stats.sociability);
    expect(high.stats.energy).toBeLessThanOrEqual(low.stats.energy);
  });

  it('formats archetype ids and bounded visual seeds', () => {
    const gen = new ArchetypeGenerator(11);
    const arch = gen.deriveArchetype('Old Marta');
    expect(arch.archetype_id).toMatch(/^[a-z0-9_]+_[0-9a-f]{6}$/);
    expect(arch.visual_seed).toBeGreaterThanOrEqual(0);
    expect(arch.visual_seed).toBeLessThan(1000000);
  });

  it('exports a GDScript snippet referencing NPCBrain and exported values', () => {
    const gen = new ArchetypeGenerator(42);
    const arch = gen.deriveArchetype('Marta', { role: 'merchant' });
    const snippet = exportNpcGd(arch);
    expect(snippet).toContain('NPCBrain.new()');
    expect(snippet).toContain(`brain.npc_id = "${arch.archetype_id}"`);
    expect(snippet).toContain('"role": "merchant"');
    expect(snippet).toContain(`brain.visual_seed = ${arch.visual_seed}`);
    expect(snippet).toContain(`${arch.stats.health}.0`);
    for (const fact of arch.initial_facts) {
      expect(snippet).toContain(`learn_fact("${fact}"`);
    }
  });

  it('roundtrips a manifest through disk', () => {
    const gen = new ArchetypeGenerator(2024);
    const archs: ArchetypeDef[] = [
      gen.deriveArchetype('Marta', { role: 'villager' }),
      gen.deriveArchetype('Aldric', { role: 'guard', density: 0.7 }),
      gen.deriveArchetype('Otto', { role: 'merchant' }),
    ];
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'age-archetypes-'));
    try {
      const file = writeManifest(dir, archs);
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      expect(parsed.version).toBe(1);
      expect(parsed.count).toBe(3);
      expect(parsed.archetypes).toEqual(archs);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
