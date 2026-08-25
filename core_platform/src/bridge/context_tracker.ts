export interface DumpNode {
  name: string;
  class?: string;
  path?: string;
  properties?: Record<string, unknown>;
  children?: DumpNode[];
}

export type BridgeEvent =
  | {
      type: 'node_added';
      path: string;
      parent: string;
      name: string;
      cls: string;
      properties?: Record<string, unknown>;
    }
  | { type: 'node_removed'; path: string }
  | { type: 'node_renamed'; old_path: string; path: string; name: string }
  | { type: 'selection_changed'; paths: string[] }
  | { type: 'property_changed'; path: string; property: string; value: unknown };

export type BridgeEventType = BridgeEvent['type'];

export interface ChangeRecord {
  type: BridgeEventType;
  path: string | null;
  at: number;
}

export interface SerializedNode {
  name: string;
  class: string;
  path: string;
  properties: Record<string, unknown>;
  children: SerializedNode[];
}

export interface ContextSnapshot {
  scene_path: string;
  tree: SerializedNode | null;
  selection: string[];
  recent_changes: ChangeRecord[];
}

interface ShadowNode {
  name: string;
  cls: string;
  path: string;
  parentPath: string | null;
  properties: Record<string, unknown>;
  children: ShadowNode[];
}

const RING_CAPACITY = 50;

export class ShadowSceneTree {
  private root: ShadowNode | null = null;
  private readonly index = new Map<string, ShadowNode>();
  private scenePath = '';
  private readonly selection: string[] = [];
  private readonly changes: ChangeRecord[] = [];

  reset(): void {
    this.root = null;
    this.index.clear();
    this.scenePath = '';
    this.selection.length = 0;
    this.changes.length = 0;
  }

  setScenePath(path: string): void {
    this.scenePath = path;
  }

  applyDump(dump: DumpNode | null | undefined, scenePath?: string): void {
    if (scenePath !== undefined) this.scenePath = scenePath;
    this.root = null;
    this.index.clear();
    if (!dump) return;
    const build = (node: DumpNode, parentPath: string | null): ShadowNode => {
      const ownPath =
        node.path ?? (parentPath === null ? '.' : `${parentPath}/${node.name}`);
      const shadow: ShadowNode = {
        name: node.name,
        cls: node.class ?? 'Node',
        path: ownPath,
        parentPath,
        properties: { ...(node.properties ?? {}) },
        children: [],
      };
      this.index.set(ownPath, shadow);
      for (const child of node.children ?? []) {
        shadow.children.push(build(child, ownPath));
      }
      return shadow;
    };
    this.root = build(dump, null);
  }

  applyEvent(event: BridgeEvent): void {
    switch (event.type) {
      case 'node_added':
        this._applyNodeAdded(event);
        break;
      case 'node_removed':
        this._applyNodeRemoved(event);
        break;
      case 'node_renamed':
        this._applyNodeRenamed(event);
        break;
      case 'selection_changed':
        this.selection.splice(0, this.selection.length, ...event.paths);
        break;
      case 'property_changed':
        this._applyPropertyChanged(event);
        break;
    }
    this._record(event);
  }

  getContext(): ContextSnapshot {
    return {
      scene_path: this.scenePath,
      tree: this.root ? this._serialize(this.root) : null,
      selection: [...this.selection],
      recent_changes: [...this.changes],
    };
  }

  private _record(event: BridgeEvent): void {
    let path: string | null = null;
    if ('paths' in event && Array.isArray(event.paths)) {
      path = typeof event.paths[0] === 'string' ? event.paths[0] : null;
    } else if ('path' in event && typeof event.path === 'string') {
      path = event.path;
    } else if ('old_path' in event) {
      path = event.old_path;
    }
    this.changes.push({ type: event.type, path, at: Date.now() });
    while (this.changes.length > RING_CAPACITY) this.changes.shift();
  }

  private _applyNodeAdded(
    event: Extract<BridgeEvent, { type: 'node_added' }>
  ): void {
    const isRootParent = event.parent === '.' || event.parent === '/root';
    const parent = isRootParent
      ? this.root
      : this.index.get(event.parent) ?? null;
    const node: ShadowNode = {
      name: event.name,
      cls: event.cls,
      path: event.path,
      parentPath: isRootParent ? null : event.parent,
      properties: { ...(event.properties ?? {}) },
      children: [],
    };
    if (isRootParent && !this.root) this.root = node;
    else if (parent) parent.children.push(node);
    this.index.set(event.path, node);
  }

  private _subtree(node: ShadowNode): ShadowNode[] {
    const out: ShadowNode[] = [];
    const stack: ShadowNode[] = [node];
    while (stack.length > 0) {
      const current = stack.pop()!;
      out.push(current);
      stack.push(...current.children);
    }
    return out;
  }

  private _applyNodeRemoved(
    event: Extract<BridgeEvent, { type: 'node_removed' }>
  ): void {
    const node = this.index.get(event.path);
    if (!node) return;
    for (const doomed of this._subtree(node)) {
      this.index.delete(doomed.path);
    }
    if (node.parentPath === null || !this.index.has(node.parentPath)) {
      if (this.root === node) this.root = null;
    } else {
      const parent = this.index.get(node.parentPath)!;
      parent.children = parent.children.filter(child => child !== node);
    }
    if (this.root === node) this.root = null;
  }

  private _applyNodeRenamed(
    event: Extract<BridgeEvent, { type: 'node_renamed' }>
  ): void {
    const node = this.index.get(event.old_path);
    if (!node) return;
    for (const member of this._subtree(node)) {
      this.index.delete(member.path);
      member.path =
        member === node
          ? event.path
          : event.path + member.path.slice(event.old_path.length);
      this.index.set(member.path, member);
    }
    node.name = event.name;
  }

  private _applyPropertyChanged(
    event: Extract<BridgeEvent, { type: 'property_changed' }>
  ): void {
    const node = this.index.get(event.path);
    if (!node) return;
    node.properties[event.property] = event.value;
  }

  private _serialize(node: ShadowNode): SerializedNode {
    return {
      name: node.name,
      class: node.cls,
      path: node.path,
      properties: { ...node.properties },
      children: node.children.map(child => this._serialize(child)),
    };
  }
}
