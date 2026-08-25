import type { AssetType, LlmFn } from './types.js';

interface SynonymGroup {
  match: RegExp;
  assetType: AssetType;
  terms: string[];
}

const SYNONYM_GROUPS: SynonymGroup[] = [
  {
    match: /\b(3d|model|mesh|prop|character|vehicle|weapon|building|scenery)\b/i,
    assetType: '3d_model',
    terms: ['low poly game model', 'free 3d mesh', 'game ready model'],
  },
  {
    match: /\b(texture|material|surface|pattern|tileable|seamless)\b/i,
    assetType: 'texture',
    terms: ['seamless texture', 'tiling material map', 'free pbr texture'],
  },
  {
    match: /\b(audio|sound|sfx|music|ambient|footstep|voice)\b/i,
    assetType: 'audio',
    terms: ['sound effect', 'free audio loop', 'game sfx'],
  },
  {
    match: /\b(script|code|shader|plugin|gdscript)\b/i,
    assetType: 'script',
    terms: ['open source script', 'shader snippet', 'game code module'],
  },
];

function inferAssetType(prompt: string): AssetType {
  for (const group of SYNONYM_GROUPS) {
    if (group.match.test(prompt)) return group.assetType;
  }
  return 'texture';
}

export class QueryExpander {
  private readonly llm?: LlmFn;

  constructor(llm?: LlmFn) {
    this.llm = llm;
  }

  async expand(prompt: string): Promise<string[]> {
    const trimmed = prompt.trim();
    if (trimmed.length === 0) throw new Error('prompt must not be empty');
    if (this.llm) {
      try {
        return await this.expandWithLlm(trimmed);
      } catch {
        // fall through to offline expansion
      }
    }
    return this.expandOffline(trimmed);
  }

  private async expandWithLlm(prompt: string): Promise<string[]> {
    if (!this.llm) throw new Error('no llm configured');
    const raw = await this.llm(
      `Rewrite this game asset search as 3 to 5 short web search queries. ` +
        `Reply with a JSON array of strings only. Prompt: ${prompt}`,
    );
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) throw new Error('llm response was not an array');
    const queries = parsed
      .filter((entry): entry is string => typeof entry === 'string')
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0)
      .slice(0, 5);
    if (queries.length < 3) throw new Error('llm produced fewer than 3 queries');
    return queries;
  }

  expandOffline(prompt: string): string[] {
    const lower = prompt.toLowerCase();
    const group =
      SYNONYM_GROUPS.find((candidate) => candidate.match.test(lower)) ??
      ({ terms: ['game asset', 'royalty free asset', 'open license download'] } as SynonymGroup);
    const queries = [
      prompt,
      `${prompt} ${group.terms[0]}`,
      `${prompt} ${group.terms[1]}`,
      `${prompt} free download`,
      `${prompt} ${group.terms[2]}`,
    ];
    const seen = new Set<string>();
    const unique: string[] = [];
    for (const query of queries) {
      const key = query.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push(query);
      if (unique.length === 5) break;
    }
    while (unique.length < 3) {
      unique.push(`${unique[0]} alternative`);
    }
    return unique;
  }

  inferType(prompt: string): AssetType {
    return inferAssetType(prompt);
  }
}
