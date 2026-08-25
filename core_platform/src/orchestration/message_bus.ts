export type TopicHandler = (msg: unknown, topic: string) => void | Promise<void>;

export interface IMessageBroker {
  publish(topic: string, msg: unknown): void | Promise<void>;
  subscribe(topic: string, handler: TopicHandler): () => void;
}

interface Subscription {
  handler: TopicHandler;
}

export class InMemoryEventBus implements IMessageBroker {
  private subscriptions = new Map<string, Subscription[]>();

  subscribe(topic: string, handler: TopicHandler): () => void {
    let list = this.subscriptions.get(topic);
    if (!list) {
      list = [];
      this.subscriptions.set(topic, list);
    }
    const sub: Subscription = { handler };
    list.push(sub);
    return () => {
      const current = this.subscriptions.get(topic);
      if (!current) return;
      const idx = current.indexOf(sub);
      if (idx >= 0) current.splice(idx, 1);
      if (current.length === 0) this.subscriptions.delete(topic);
    };
  }

  async publish(topic: string, msg: unknown): Promise<void> {
    const exact = this.subscriptions.get(topic) ?? [];
    const wildcard = topic === '*' ? [] : this.subscriptions.get('*') ?? [];
    const targets = [...exact, ...wildcard];
    for (const { handler } of targets) {
      try {
        await handler(msg, topic);
      } catch {
        // delivery isolation: a failing handler must not affect others
      }
    }
  }

  listenerCount(topic?: string): number {
    if (topic !== undefined) return (this.subscriptions.get(topic) ?? []).length;
    let total = 0;
    for (const list of this.subscriptions.values()) total += list.length;
    return total;
  }
}
