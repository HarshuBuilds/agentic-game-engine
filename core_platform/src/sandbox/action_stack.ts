import { promises as fsp } from 'node:fs';
import path from 'node:path';

export interface ActionStackEntry {
  actionId: string;
  label: string;
  commitHash: string;
  branch?: string;
  timestamp: string;
  undone?: boolean;
}

export class AIActionStack {
  private readonly filePath: string;
  private entries: ActionStackEntry[] | null = null;

  constructor(filePath: string) {
    this.filePath = filePath;
  }

  private async load(): Promise<ActionStackEntry[]> {
    if (this.entries) return this.entries;
    try {
      const raw = await fsp.readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as { entries?: ActionStackEntry[] };
      this.entries = Array.isArray(parsed.entries) ? parsed.entries : [];
    } catch {
      this.entries = [];
    }
    return this.entries;
  }

  private async persist(entries: ActionStackEntry[]): Promise<void> {
    await fsp.mkdir(path.dirname(this.filePath), { recursive: true });
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    await fsp.writeFile(tmpPath, `${JSON.stringify({ entries }, null, 2)}\n`, 'utf8');
    await fsp.rename(tmpPath, this.filePath);
  }

  async push(entry: ActionStackEntry): Promise<void> {
    const entries = await this.load();
    entries.push({ ...entry });
    await this.persist(entries);
  }

  async pop(): Promise<ActionStackEntry | undefined> {
    const entries = await this.load();
    const entry = entries.pop();
    if (entry) {
      await this.persist(entries);
      return entry;
    }
    return undefined;
  }

  async peek(): Promise<ActionStackEntry | undefined> {
    const entries = await this.load();
    if (entries.length === 0) return undefined;
    return { ...entries[entries.length - 1] };
  }

  async list(): Promise<ActionStackEntry[]> {
    const entries = await this.load();
    return [...entries].reverse();
  }

  async markUndone(actionId: string): Promise<boolean> {
    const entries = await this.load();
    const entry = entries.find((e) => e.actionId === actionId);
    if (!entry) return false;
    entry.undone = true;
    await this.persist(entries);
    return true;
  }
}

export function createForProject(projectRoot: string): AIActionStack {
  return new AIActionStack(path.join(path.resolve(projectRoot), '.agentic_engine_vcs', 'action_stack.json'));
}
