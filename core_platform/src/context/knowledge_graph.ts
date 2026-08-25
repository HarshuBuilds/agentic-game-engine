export type NodeType = 'Actor' | 'Item' | 'Location' | 'Faction' | 'Quest' | 'Concept';

export type EdgeType =
  | 'LOCATED_IN'
  | 'OWNS'
  | 'EQUIPPED'
  | 'ALLIED_WITH'
  | 'HOSTILE_TO'
  | 'REQUIRES'
  | 'KNOWS_ABOUT';

export interface KGNode {
  id: string;
  type: NodeType;
  name: string;
  props: Record<string, unknown>;
}

export interface KGEdge {
  id: number;
  from: string;
  to: string;
  type: EdgeType;
  props: Record<string, unknown>;
}

export interface QueryPattern {
  nodeType?: NodeType;
  edgeType?: EdgeType;
  filters?: Record<string, unknown>;
}

export interface QueryResult {
  nodes: KGNode[];
  edges: KGEdge[];
}

export interface Neighborhood {
  nodes: KGNode[];
  edges: KGEdge[];
}

interface GraphDump {
  nodes: Array<Pick<KGNode, 'id' | 'type' | 'name'> & { props?: Record<string, unknown> }>;
  edges: Array<Pick<KGEdge, 'from' | 'to' | 'type'> & { props?: Record<string, unknown> }>;
}

export interface EngineEvent {
  type: string;
  payload: Record<string, unknown>;
}

function str(payload: Record<string, unknown>, key: string): string {
  const value = payload[key];
  return typeof value === 'string' ? value : String(value ?? '');
}

function propsEqual(props: Record<string, unknown>, filters: Record<string, unknown>): boolean {
  for (const [key, expected] of Object.entries(filters)) {
    if (JSON.stringify(props[key]) !== JSON.stringify(expected)) return false;
  }
  return true;
}

export class KnowledgeGraph {
  private nodes = new Map<string, KGNode>();
  private edges: KGEdge[] = [];
  private nextEdgeId = 1;

  addNode(
    type: NodeType,
    id: string,
    props: Record<string, unknown> = {}
  ): KGNode {
    const existing = this.nodes.get(id);
    if (existing) {
      existing.props = { ...existing.props, ...props };
      if (typeof props.name === 'string') existing.name = props.name;
      return existing;
    }
    const node: KGNode = {
      id,
      type,
      name: typeof props.name === 'string' ? props.name : id,
      props: { ...props },
    };
    this.nodes.set(id, node);
    return node;
  }

  addEdge(
    type: EdgeType,
    from: string,
    to: string,
    props: Record<string, unknown> = {}
  ): KGEdge {
    const duplicate = this.edges.find(
      (e) => e.type === type && e.from === from && e.to === to
    );
    if (duplicate && Object.keys(props).length === 0) return duplicate;
    const edge: KGEdge = {
      id: this.nextEdgeId++,
      from,
      to,
      type,
      props: { ...props },
    };
    this.edges.push(edge);
    return edge;
  }

  removeEdge(typeOrId: EdgeType | number, from?: string, to?: string): boolean {
    if (typeof typeOrId === 'number') {
      const idx = this.edges.findIndex((e) => e.id === typeOrId);
      if (idx === -1) return false;
      this.edges.splice(idx, 1);
      return true;
    }
    const before = this.edges.length;
    this.edges = this.edges.filter(
      (e) => !(e.type === typeOrId && e.from === from && e.to === to)
    );
    return this.edges.length < before;
  }

  getNode(id: string): KGNode | undefined {
    return this.nodes.get(id);
  }

  moveActor(actorId: string, toLocationId: string): void {
    this.addNode('Actor', actorId);
    this.addNode('Location', toLocationId);
    this.edges = this.edges.filter(
      (e) => !(e.type === 'LOCATED_IN' && e.from === actorId)
    );
    this.addEdge('LOCATED_IN', actorId, toLocationId);
  }

  query(pattern: QueryPattern = {}): QueryResult {
    let edges = pattern.edgeType
      ? this.edges.filter((e) => e.type === pattern.edgeType)
      : [...this.edges];

    let candidates = [...this.nodes.values()];
    if (pattern.nodeType || pattern.filters) {
      candidates = candidates.filter(
        (n) =>
          (!pattern.nodeType || n.type === pattern.nodeType) &&
          (!pattern.filters || propsEqual(n.props, pattern.filters))
      );
    }

    if (pattern.edgeType) {
      const endpointIds = new Set<string>();
      for (const e of edges) {
        endpointIds.add(e.from);
        endpointIds.add(e.to);
      }
      candidates = candidates.filter((n) => endpointIds.has(n.id));
    }

    return { nodes: candidates, edges };
  }

  findShortestPath(startId: string, targetType: NodeType): string[] | null {
    const start = this.nodes.get(startId);
    if (!start) return null;
    if (start.type === targetType) return [startId];

    const prev = new Map<string, string>();
    const queue: string[] = [startId];
    const visited = new Set<string>([startId]);

    while (queue.length > 0) {
      const currentId = queue.shift()!;
      for (const neighborId of this.neighborsOf(currentId)) {
        if (visited.has(neighborId)) continue;
        visited.add(neighborId);
        prev.set(neighborId, currentId);
        const neighbor = this.nodes.get(neighborId);
        if (neighbor && neighbor.type === targetType) {
          return reconstruct(prev, neighborId);
        }
        queue.push(neighborId);
      }
    }
    return null;
  }

  neighborhood(nodeId: string, radius: number = 2): Neighborhood {
    const start = this.nodes.get(nodeId);
    if (!start) return { nodes: [], edges: [] };
    const visited = new Set<string>([nodeId]);
    let frontier = [nodeId];
    for (let depth = 0; depth < radius; depth++) {
      const next: string[] = [];
      for (const currentId of frontier) {
        for (const neighborId of this.neighborsOf(currentId)) {
          if (visited.has(neighborId)) continue;
          visited.add(neighborId);
          next.push(neighborId);
        }
      }
      frontier = next;
      if (frontier.length === 0) break;
    }
    const nodes = [...visited]
      .map((id) => this.nodes.get(id))
      .filter((n): n is KGNode => n !== undefined);
    const edges = this.edges.filter(
      (e) => visited.has(e.from) && visited.has(e.to)
    );
    return { nodes, edges };
  }

  serialize(): string {
    const dump: GraphDump = {
      nodes: [...this.nodes.values()].map((n) => ({
        id: n.id,
        type: n.type,
        name: n.name,
        props: n.props,
      })),
      edges: this.edges.map((e) => ({
        from: e.from,
        to: e.to,
        type: e.type,
        props: e.props,
      })),
    };
    return JSON.stringify(dump);
  }

  deserialize(raw: string): void {
    const dump = JSON.parse(raw) as GraphDump;
    this.nodes.clear();
    this.edges = [];
    this.nextEdgeId = 1;
    for (const node of dump.nodes) {
      this.addNode(node.type, node.id, node.props ?? {});
      this.nodes.get(node.id)!.name = node.name;
    }
    for (const edge of dump.edges) {
      this.addEdge(edge.type, edge.from, edge.to, edge.props ?? {});
    }
  }

  applyEngineEvent(evt: EngineEvent): boolean {
    const p = evt.payload ?? {};
    switch (evt.type) {
      case 'actor_moved':
        this.moveActor(str(p, 'actor'), str(p, 'to_location'));
        return true;
      case 'item_equipped': {
        this.addNode('Actor', str(p, 'actor'));
        this.addNode('Item', str(p, 'item'));
        this.addEdge('EQUIPPED', str(p, 'actor'), str(p, 'item'));
        return true;
      }
      case 'item_unequipped':
        return this.removeEdge('EQUIPPED', str(p, 'actor'), str(p, 'item'));
      case 'item_picked_up': {
        this.addNode('Actor', str(p, 'actor'));
        this.addNode('Item', str(p, 'item'));
        this.addEdge('OWNS', str(p, 'actor'), str(p, 'item'));
        return true;
      }
      case 'item_dropped':
        return this.removeEdge('OWNS', str(p, 'actor'), str(p, 'item'));
      case 'faction_allied': {
        this.addNode('Faction', str(p, 'faction_a'));
        this.addNode('Faction', str(p, 'faction_b'));
        this.addEdge('ALLIED_WITH', str(p, 'faction_a'), str(p, 'faction_b'));
        return true;
      }
      case 'faction_hostile': {
        this.addNode('Faction', str(p, 'faction_a'));
        this.addNode('Faction', str(p, 'faction_b'));
        this.addEdge('HOSTILE_TO', str(p, 'faction_a'), str(p, 'faction_b'));
        return true;
      }
      case 'quest_started': {
        this.addNode('Actor', str(p, 'actor'));
        this.addNode('Quest', str(p, 'quest'));
        this.addEdge('KNOWS_ABOUT', str(p, 'actor'), str(p, 'quest'));
        return true;
      }
      case 'node_removed': {
        const id = str(p, 'id');
        if (!this.nodes.has(id)) return false;
        this.nodes.delete(id);
        this.edges = this.edges.filter((e) => e.from !== id && e.to !== id);
        return true;
      }
      default:
        return false;
    }
  }

  private neighborsOf(id: string): string[] {
    const out: string[] = [];
    for (const e of this.edges) {
      if (e.from === id) out.push(e.to);
      else if (e.to === id) out.push(e.from);
    }
    return out;
  }
}

function reconstruct(prev: Map<string, string>, endId: string): string[] {
  const path: string[] = [endId];
  let cursor = endId;
  while (prev.has(cursor)) {
    cursor = prev.get(cursor)!;
    path.unshift(cursor);
  }
  return path;
}
