import type { BaseAgent } from './agents/base_agent.js';

const MODULE_ROLE_RULES: Array<{ pattern: RegExp; role: string }> = [
  { pattern: /qa|test/, role: 'qa_agent' },
  { pattern: /world|level|terrain|map|lore/, role: 'world_builder' },
  { pattern: /asset|art|visual|sprite|texture|svg/, role: 'asset_generator' },
  { pattern: /design|narrative|gdd|story|director/, role: 'director' },
];

export interface AgentListing {
  role: string;
  agent_id: string;
}

export class AgentRegistry {
  private byRole = new Map<string, BaseAgent>();

  register(role: string, agent: BaseAgent): void {
    this.byRole.set(role, agent);
  }

  get(role: string): BaseAgent | undefined {
    return this.byRole.get(role);
  }

  has(role: string): boolean {
    return this.byRole.has(role);
  }

  unregister(role: string): boolean {
    return this.byRole.delete(role);
  }

  listAgents(): AgentListing[] {
    return [...this.byRole.entries()].map(([role, agent]) => ({ role, agent_id: agent.agentId }));
  }

  resolveForModule(module: string): string {
    const m = module.toLowerCase();
    for (const rule of MODULE_ROLE_RULES) {
      if (rule.pattern.test(m)) return rule.role;
    }
    // mechanics, ui, code, save systems and anything unknown default to the coder
    return 'coder';
  }
}
