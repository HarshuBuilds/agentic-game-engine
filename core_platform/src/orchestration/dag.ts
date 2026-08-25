export type TaskStatus = 'PENDING' | 'READY' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED' | 'BLOCKED';

export interface TaskNode {
  task_id: string;
  module: string;
  description: string;
  dependencies: string[];
  status: TaskStatus;
  assigned_agent?: string;
  deliverables: string[];
  priority?: number;
}

export interface TaskInput {
  task_id: string;
  module: string;
  description: string;
  dependencies?: string[];
  status?: TaskStatus;
  assigned_agent?: string;
  deliverables?: string[];
  priority?: number;
}

export interface GraphSnapshot {
  version: number;
  nodes: TaskNode[];
}

export interface GraphStats {
  total: number;
  pending: number;
  ready: number;
  in_progress: number;
  completed: number;
  failed: number;
  blocked: number;
}

export class CycleDetectedError extends Error {
  constructor(public readonly cycleNodes: string[]) {
    super(`Cycle detected involving nodes: ${cycleNodes.join(' -> ')}`);
    this.name = 'CycleDetectedError';
  }
}

export class UnknownTaskError extends Error {
  constructor(taskId: string) {
    super(`Unknown task: ${taskId}`);
    this.name = 'UnknownTaskError';
  }
}

const DEFAULT_PRIORITY = 100;

export class TaskGraph {
  private nodes = new Map<string, TaskNode>();

  addTask(input: TaskInput): TaskNode {
    if (this.nodes.has(input.task_id)) {
      throw new Error(`Duplicate task id: ${input.task_id}`);
    }
    const dependencies = [...new Set(input.dependencies ?? [])];
    const parentsAlreadyDone =
      dependencies.length > 0 && dependencies.every((d) => this.nodes.get(d)?.status === 'COMPLETED');
    const node: TaskNode = {
      task_id: input.task_id,
      module: input.module,
      description: input.description,
      dependencies,
      status:
        input.status ??
        (dependencies.length === 0 || parentsAlreadyDone ? 'READY' : 'PENDING'),
      assigned_agent: input.assigned_agent,
      deliverables: input.deliverables ?? [],
      priority: input.priority,
    };
    this.nodes.set(node.task_id, node);
    return node;
  }

  get(taskId: string): TaskNode | undefined {
    return this.nodes.get(taskId);
  }

  require(taskId: string): TaskNode {
    const node = this.nodes.get(taskId);
    if (!node) throw new UnknownTaskError(taskId);
    return node;
  }

  allTasks(): TaskNode[] {
    return [...this.nodes.values()];
  }

  has(taskId: string): boolean {
    return this.nodes.has(taskId);
  }

  addDependency(from: string, to: string): void {
    if (!this.nodes.has(from)) throw new UnknownTaskError(from);
    if (!this.nodes.has(to)) throw new UnknownTaskError(to);
    if (from === to) throw new CycleDetectedError([from]);
    const target = this.nodes.get(to)!;
    if (target.dependencies.includes(from)) return;

    // Kahn's algorithm over the graph plus the candidate edge.
    const indegree = new Map<string, number>();
    for (const node of this.nodes.values()) indegree.set(node.task_id, node.dependencies.length);
    indegree.set(to, (indegree.get(to) ?? 0) + 1);

    const dependentsCache = new Map<string, string[]>();
    for (const node of this.nodes.values()) {
      for (const dep of node.dependencies) {
        const list = dependentsCache.get(dep) ?? [];
        list.push(node.task_id);
        dependentsCache.set(dep, list);
      }
    }
    const fromDependents = dependentsCache.get(from) ?? [];
    fromDependents.push(to);
    dependentsCache.set(from, fromDependents);

    const queue: string[] = [];
    for (const [id, deg] of indegree) {
      if (deg === 0) queue.push(id);
    }
    let processed = 0;
    while (queue.length > 0) {
      const id = queue.shift()!;
      processed++;
      for (const childId of dependentsCache.get(id) ?? []) {
        const next = (indegree.get(childId) ?? 0) - 1;
        indegree.set(childId, next);
        if (next === 0) queue.push(childId);
      }
    }

    if (processed < this.nodes.size) {
      const cyclic = [...indegree.entries()].filter(([, deg]) => deg > 0).map(([id]) => id);
      throw new CycleDetectedError(cyclic);
    }

    target.dependencies.push(from);
    if (target.status === 'READY') target.status = 'PENDING';
  }

  leafTasks(): TaskNode[] {
    return this.allTasks().filter((n) => n.dependencies.length === 0);
  }

  readyTasks(): TaskNode[] {
    return this.allTasks()
      .filter((n) => n.status === 'READY')
      .sort((a, b) => {
        const pa = a.priority ?? DEFAULT_PRIORITY;
        const pb = b.priority ?? DEFAULT_PRIORITY;
        if (pa !== pb) return pa - pb;
        return 0;
      });
  }

  markInProgress(taskId: string, assignedAgent?: string): void {
    const node = this.require(taskId);
    if (assignedAgent !== undefined) node.assigned_agent = assignedAgent;
    node.status = 'IN_PROGRESS';
  }

  markCompleted(taskId: string): void {
    const node = this.require(taskId);
    node.status = 'COMPLETED';
    for (const other of this.nodes.values()) {
      if (other.status !== 'PENDING') continue;
      if (!other.dependencies.includes(taskId)) continue;
      const allDone = other.dependencies.every((d) => this.nodes.get(d)?.status === 'COMPLETED');
      if (allDone) other.status = 'READY';
    }
  }

  markFailed(taskId: string): void {
    this.require(taskId).status = 'FAILED';
    const visited = new Set<string>([taskId]);
    const frontier = [taskId];
    while (frontier.length > 0) {
      const current = frontier.shift()!;
      for (const other of this.nodes.values()) {
        if (visited.has(other.task_id)) continue;
        if (!other.dependencies.includes(current)) continue;
        visited.add(other.task_id);
        if (other.status === 'PENDING' || other.status === 'READY') {
          other.status = 'BLOCKED';
        }
        frontier.push(other.task_id);
      }
    }
  }

  setStatus(taskId: string, status: TaskStatus): void {
    this.require(taskId).status = status;
  }

  reset(): void {
    this.nodes.clear();
  }

  stats(): GraphStats {
    const stats: GraphStats = {
      total: 0,
      pending: 0,
      ready: 0,
      in_progress: 0,
      completed: 0,
      failed: 0,
      blocked: 0,
    };
    for (const node of this.nodes.values()) {
      stats.total++;
      switch (node.status) {
        case 'PENDING': stats.pending++; break;
        case 'READY': stats.ready++; break;
        case 'IN_PROGRESS': stats.in_progress++; break;
        case 'COMPLETED': stats.completed++; break;
        case 'FAILED': stats.failed++; break;
        case 'BLOCKED': stats.blocked++; break;
      }
    }
    return stats;
  }

  toJSON(): GraphSnapshot {
    return {
      version: 1,
      nodes: this.allTasks().map((n) => ({
        ...n,
        dependencies: [...n.dependencies],
        deliverables: [...n.deliverables],
      })),
    };
  }

  fromJSON(data: string | GraphSnapshot): void {
    let snapshot: GraphSnapshot;
    if (typeof data === 'string') {
      snapshot = JSON.parse(data) as GraphSnapshot;
    } else {
      snapshot = data;
    }
    this.reset();
    for (const raw of snapshot.nodes ?? []) {
      this.addTask({
        task_id: String(raw.task_id),
        module: String(raw.module),
        description: String(raw.description ?? ''),
        dependencies: Array.isArray(raw.dependencies) ? raw.dependencies.map(String) : [],
        status: (raw.status as TaskStatus | undefined) ?? undefined,
        assigned_agent: raw.assigned_agent,
        deliverables: Array.isArray(raw.deliverables) ? raw.deliverables.map(String) : [],
        priority: typeof raw.priority === 'number' ? raw.priority : undefined,
      });
    }
  }
}
