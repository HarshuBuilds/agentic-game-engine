import type { LLMClient } from './ports.js';

export interface Intent {
  objectives: string[];
  constraints: string[];
  success_criteria: string[];
  game_type?: string;
}

const TYPE_PATTERNS: Array<[string, RegExp]> = [
  ['platformer', /\bplatformer\b|\bjump\s*and\s*run\b/i],
  ['rpg', /\brpg\b|\brole[\s-]?playing\b/i],
  ['topdown', /\btop[\s-]?down\b/i],
  ['shooter', /\bshooter\b|\bfps\b/i],
];

const NUMBER_PATTERNS: Array<[RegExp, (n: number) => string]> = [
  [/speed[^\d]{0,10}(\d+(?:\.\d+)?)/i, (n) => `speed=${n}`],
  [/jump[_ ]?(?:height|velocity)[^\d]{0,10}(\d+(?:\.\d+)?)/i, (n) => `jump_height=${n}`],
  [/\bjump[^\d]{0,10}(\d+(?:\.\d+)?)/i, (n) => `jump_velocity=${-Math.abs(n)}`],
];

function extractJsonBlock(text: string): string | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  return text.slice(start, end + 1);
}

export class IntentParser {
  constructor(private llm?: LLMClient) {}

  async parse(prompt: string): Promise<Intent> {
    if (this.llm) {
      try {
        const raw = await this.llm.complete([
          { role: 'system', content: 'Extract intent as strict JSON with keys objectives[], constraints[], success_criteria[], game_type. Output JSON only.' },
          { role: 'user', content: prompt },
        ]);
        const block = extractJsonBlock(raw);
        if (block) {
          const parsed = JSON.parse(block) as Partial<Intent>;
          return this.normalize(parsed, prompt);
        }
      } catch {
        // fall through to offline parsing
      }
    }
    return this.offlineParse(prompt);
  }

  private normalize(partial: Partial<Intent>, prompt: string): Intent {
    const base = this.offlineParse(prompt);
    return {
      objectives: partial.objectives?.length ? partial.objectives : base.objectives,
      constraints: partial.constraints?.length ? partial.constraints : base.constraints,
      success_criteria: partial.success_criteria?.length ? partial.success_criteria : base.success_criteria,
      game_type: partial.game_type ?? base.game_type,
    };
  }

  offlineParse(prompt: string): Intent {
    const constraints: string[] = [];
    for (const [rx, fmt] of NUMBER_PATTERNS) {
      const m = prompt.match(rx);
      if (m) constraints.push(fmt(parseFloat(m[1])));
    }
    let game_type: string | undefined;
    for (const [type, rx] of TYPE_PATTERNS) {
      if (rx.test(prompt)) {
        game_type = type;
        break;
      }
    }
    const objectives = [prompt.trim()];
    const success_criteria = ['project builds without errors', 'game runs headless without script exceptions'];
    if (game_type) success_criteria.push(`implements ${game_type} core mechanics`);
    return { objectives, constraints, success_criteria, game_type };
  }
}
