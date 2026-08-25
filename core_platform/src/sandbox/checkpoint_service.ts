import type { VCSManager } from './vcs_manager.js';
import type { AIActionStack, ActionStackEntry } from './action_stack.js';

export interface TimelineItem {
  kind: 'checkpoint' | 'action';
  date: string;
  hash?: string;
  subject?: string;
  actionId?: string;
  label?: string;
}

export interface UndoResult {
  undone: ActionStackEntry;
  method: 'revert' | 'reset';
}

export class CheckpointService {
  constructor(private readonly vcs: VCSManager, private readonly stack: AIActionStack) {}

  async beforeLargeOperation<T>(label: string, fn: () => Promise<T>): Promise<T> {
    const hash = await this.vcs.createCheckpoint(label);
    await this.stack.push({
      actionId: `${label}_${hash.slice(0, 7)}`,
      label,
      commitHash: hash,
      timestamp: new Date().toISOString(),
    });
    try {
      return await fn();
    } catch (error) {
      await this.vcs.restoreCheckpoint(hash);
      throw error;
    }
  }

  async aiUndo(): Promise<UndoResult> {
    const entry = await this.stack.peek();
    if (!entry) {
      throw new Error('No actions to undo');
    }
    const head = await this.vcs.headHash();
    let ancestor = false;
    try {
      await this.vcs.raw('merge-base', '--is-ancestor', entry.commitHash, 'HEAD');
      ancestor = true;
    } catch {
      ancestor = false;
    }
    let method: 'revert' | 'reset';
    if (head !== entry.commitHash && ancestor) {
      await this.vcs.revertCommit(entry.commitHash);
      method = 'revert';
    } else {
      await this.vcs.resetHard(entry.commitHash);
      method = 'reset';
    }
    await this.stack.markUndone(entry.actionId);
    await this.stack.pop();
    return { undone: entry, method };
  }

  async timeline(): Promise<TimelineItem[]> {
    const [checkpoints, actions] = await Promise.all([this.vcs.listCheckpoints(), this.stack.list()]);
    const items: TimelineItem[] = [
      ...checkpoints.map((cp) => ({ kind: 'checkpoint' as const, date: cp.date, hash: cp.hash, subject: cp.subject })),
      ...actions.map((a) => ({ kind: 'action' as const, date: a.timestamp, actionId: a.actionId, label: a.label })),
    ];
    return items.sort((a, b) => b.date.localeCompare(a.date));
  }
}
