export interface RpcTransport {
  request(method: string, params?: unknown, timeoutMs?: number): Promise<unknown>;
}

export interface PropertyUpdate {
  path: string;
  property: string;
  value: unknown;
}

export type InjectedInputEvent =
  | {
      kind: 'mouse_button';
      x: number;
      y: number;
      button: number;
      pressed: boolean;
    }
  | { kind: 'mouse_motion'; x: number; y: number; relative_x?: number; relative_y?: number }
  | {
      kind: 'key';
      keycode: number;
      physical_keycode?: number;
      pressed: boolean;
      unicode?: number;
    };

export interface SceneDumpResult {
  scene_path?: string;
  root: unknown;
}

export interface EditorContextResult {
  scene_path?: string;
  selection?: string[];
  [key: string]: unknown;
}

const DEFAULT_TIMEOUT_MS = 10000;

export class GodotSceneAPI {
  private readonly transport: RpcTransport;

  constructor(transport: RpcTransport) {
    this.transport = transport;
  }

  private call<T>(
    method: string,
    params?: unknown,
    timeoutMs: number = DEFAULT_TIMEOUT_MS
  ): Promise<T> {
    return this.transport.request(method, params, timeoutMs) as Promise<T>;
  }

  openScene(path: string): Promise<void> {
    return this.call<void>('Scene.Open', { path });
  }

  /**
   * Raw passthrough for bridge RPC methods that have no dedicated wrapper
   * (e.g. `Engine.Info` exposed by the Agentic-modified Godot build).
   */
  callRaw(method: string, params?: unknown, timeoutMs?: number): Promise<unknown> {
    return this.transport.request(method, params, timeoutMs);
  }

  saveScene(path?: string): Promise<void> {
    return this.call<void>('Scene.Save', path !== undefined ? { path } : {});
  }

  async addChild(parent: string, type: string, name: string): Promise<string> {
    const result = await this.call<{ path: string }>('Node.AddChild', {
      parent,
      type,
      name,
    });
    return result.path;
  }

  removeNode(path: string): Promise<void> {
    return this.call<void>('Node.Remove', { path });
  }

  setProperty(path: string, property: string, value: unknown): Promise<void> {
    return this.call<void>('Node.SetProperty', { path, property, value });
  }

  async getProperty<T = unknown>(path: string, property: string): Promise<T> {
    const result = await this.call<{ value: T }>('Node.GetProperty', {
      path,
      property,
    });
    return result.value;
  }

  async callMethod<R = unknown>(
    path: string,
    method: string,
    args: unknown[] = []
  ): Promise<R> {
    const result = await this.call<{ result: R }>('Node.CallMethod', {
      path,
      method,
      args,
    });
    return result.result;
  }

  getSceneTree(): Promise<SceneDumpResult> {
    return this.call<SceneDumpResult>('Scene.DumpTree', {});
  }

  getContext(): Promise<EditorContextResult> {
    return this.call<EditorContextResult>('Editor.GetContext', {});
  }

  async getSelection(): Promise<string[]> {
    const result = await this.call<{ paths: string[] }>(
      'Editor.GetSelection',
      {}
    );
    return result.paths ?? [];
  }

  async setMany(updates: PropertyUpdate[]): Promise<void> {
    await Promise.all(
      updates.map(update =>
        this.setProperty(update.path, update.property, update.value)
      )
    );
  }

  injectInput(events: InjectedInputEvent[]): Promise<void> {
    return this.call<void>('Input.Inject', { events });
  }
}
