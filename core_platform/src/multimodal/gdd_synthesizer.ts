import { GDDSchema } from './types.js';
import type { FSMResult, GDD, PaletteResult, PhysicsParams, UIElement, UINode } from './types.js';

export interface CombineInput {
  paletteResult?: PaletteResult;
  uiTree?: UINode[];
  physics?: PhysicsParams;
  fsm?: FSMResult;
}

function flatten(tree: UINode[], out: UIElement[] = []): UIElement[] {
  for (const node of tree) {
    out.push(node.element);
    flatten(node.children, out);
  }
  return out;
}

export class GDDSynthesizer {
  combine(input: CombineInput): GDD {
    const partial: Record<string, unknown> = { schema: 'age.gdd', version: 1 };

    if (input.paletteResult) {
      const environment: Record<string, unknown> = {};
      if (input.paletteResult.palette_hex) environment.palette_hex = [...input.paletteResult.palette_hex];
      if (input.paletteResult.style_tags) environment.style_tags = [...input.paletteResult.style_tags];
      if (Object.keys(environment).length > 0) partial.environment = environment;
    }
    if (input.uiTree && input.uiTree.length > 0) {
      partial.ui_layouts = [{ name: 'main', elements: flatten(input.uiTree) }];
    }
    if (input.physics) {
      partial.physics = {
        gravity: input.physics.gravity,
        jump_velocity: input.physics.jump_velocity,
        speed: input.physics.speed,
      };
    }
    if (input.fsm) {
      partial.characters = [{ name: 'player', states: [...input.fsm.states] }];
    }

    return GDDSchema.parse(partial);
  }

  contextualPrompts(gdd: GDD): string[] {
    const prompts: string[] = [];

    if (gdd.physics) {
      const p = gdd.physics;
      prompts.push(
        `Implement character controller: gravity=${p.gravity} m/s2, jump velocity=${p.jump_velocity} m/s, move speed=${p.speed} m/s.`,
      );
    }
    if (gdd.ui_layouts) {
      for (const layout of gdd.ui_layouts) {
        const described = layout.elements
          .map((el) => `${el.type} @(${el.x},${el.y}) ${el.width}x${el.height}`)
          .join('; ');
        prompts.push(`UI layout '${layout.name}': ${layout.elements.length} elements: ${described}.`);
      }
    }
    if (gdd.environment) {
      const parts: string[] = [];
      if (gdd.environment.palette_hex?.length) {
        parts.push(`palette ${gdd.environment.palette_hex.join(', ')}`);
      }
      if (gdd.environment.style_tags?.length) {
        parts.push(`style tags: ${gdd.environment.style_tags.join(', ')}`);
      }
      if (parts.length > 0) prompts.push(`Art direction: ${parts.join('; ')}.`);
    }
    if (gdd.characters) {
      for (const character of gdd.characters) {
        const states = character.states?.length ? character.states.join(' -> ') : 'unspecified';
        prompts.push(`Character '${character.name}' supports states: ${states}.`);
      }
    }
    if (gdd.animations) {
      for (const animation of gdd.animations) {
        prompts.push(`Animation '${animation.name}' uses ${animation.frames} frames.`);
      }
    }

    return prompts;
  }
}
