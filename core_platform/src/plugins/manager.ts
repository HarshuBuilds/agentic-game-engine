// SPDX-License-Identifier: Apache-2.0
export interface AgenticPlugin {
  getName(): string;
  getVersion(): string;
  onEnable(ctx: { appDataDir: string }): Promise<void> | void;
  onDisable(): Promise<void> | void;
  onTick?(delta: number): void;
}
export class PluginManager {
  private plugins = new Map<string, AgenticPlugin>();
  async load(plugin: AgenticPlugin, ctx: { appDataDir: string }): Promise<void> {
    const id = plugin.getName();
    if (this.plugins.has(id)) throw new Error(`Plugin already loaded: ${id}`);
    await plugin.onEnable(ctx);
    this.plugins.set(id, plugin);
  }
  async unload(name: string): Promise<void> {
    const p = this.plugins.get(name);
    if (!p) return;
    await p.onDisable();
    this.plugins.delete(name);
  }
  list(): string[] { return [...this.plugins.keys()]; }
  tick(delta: number): void { for (const p of this.plugins.values()) p.onTick?.(delta); }
}
