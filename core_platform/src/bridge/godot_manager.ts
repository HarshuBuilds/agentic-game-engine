import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import {
  ProcessLauncher,
  GodotProcess,
  type LaunchMode,
  type GodotLogEvent,
} from './process_manager.js';
import { JsonRpcWebSocketClient } from './rpc_client.js';
import { GodotSceneAPI } from './godot_scene_api.js';
import { ShadowSceneTree, type ContextSnapshot, type DumpNode } from './context_tracker.js';

export interface ManagerOptions {
  port?: number;
  token?: string;
  launcher?: ProcessLauncher;
  clientFactory?: (url: string, token: string) => JsonRpcWebSocketClient;
  waitTimeoutMs?: number;
  retryDelayMs?: number;
}

export interface AttachSettings {
  mode?: LaunchMode;
  exePath?: string;
  extraArgs?: string[];
}

export interface AttachResult {
  pid: number | undefined;
  port: number;
}

interface DumpResponse {
  scene_path?: string;
  root: DumpNode | null;
}

const sleep = (ms: number): Promise<void> =>
  new Promise(resolve => setTimeout(resolve, ms));

export class GodotBridgeManager extends EventEmitter {
  private readonly port: number;
  private readonly token: string;
  private readonly launcher: ProcessLauncher;
  private readonly waitTimeoutMs: number;
  private readonly retryDelayMs: number;
  private readonly clientFactory: (
    url: string,
    token: string
  ) => JsonRpcWebSocketClient;
  private client: JsonRpcWebSocketClient | null = null;
  private process: GodotProcess | null = null;
  private sceneApi: GodotSceneAPI | null = null;
  private readonly tracker = new ShadowSceneTree();
  private attachedProject: string | null = null;

  constructor(options: ManagerOptions = {}) {
    super();
    this.port = options.port ?? 9743;
    this.token = options.token ?? randomUUID();
    this.launcher = options.launcher ?? new ProcessLauncher();
    // First attach on a fresh project runs Godot's import step (10-30s+)
    // before the bridge socket exists, so keep a generous deadline.
    this.waitTimeoutMs = options.waitTimeoutMs ?? 45000;
    this.retryDelayMs = options.retryDelayMs ?? 400;
    this.clientFactory =
      options.clientFactory ??
      ((url, token) => new JsonRpcWebSocketClient());
  }

  get_port(): number {
    return this.port;
  }

  get_token(): string {
    return this.token;
  }

  is_attached(): boolean {
    return this.attachedProject !== null;
  }

  get_attached_project(): string | null {
    return this.attachedProject;
  }

  get_scene_api(): GodotSceneAPI {
    if (!this.sceneApi) throw new Error('GodotBridgeManager is not attached');
    return this.sceneApi;
  }

  /** Scene API or null when nothing is attached (used by lazily-bound engine tools). */
  get scene(): GodotSceneAPI | null {
    return this.sceneApi;
  }

  get_context(): ContextSnapshot {
    return this.tracker.getContext();
  }

  async attachToProject(
    projectPath: string,
    settings: AttachSettings = {}
  ): Promise<AttachResult> {
    if (this.process || this.client) throw new Error('already attached');
    this.tracker.reset();
    const proc = this.launcher.launch({
      mode: settings.mode ?? 'headless_editor',
      projectPath,
      exePath: settings.exePath,
      extraArgs: settings.extraArgs,
      env: {
        AGE_BRIDGE_PORT: String(this.port),
        AGE_BRIDGE_TOKEN: this.token,
      },
    });
    this.process = proc;
    const client = this.clientFactory(
      `ws://127.0.0.1:${this.port}`,
      this.token
    );
    this.client = client;
    this._wireEvents(client);
    try {
      await this._waitForBridge(client);
      const dump = (await client.request('Scene.DumpTree', {}, 15000)) as DumpResponse;
      this.tracker.applyDump(dump.root, dump.scene_path ?? '');
    } catch (err) {
      await this._cleanupFailedAttach();
      throw err instanceof Error ? err : new Error(String(err));
    }
    this.sceneApi = new GodotSceneAPI(client);
    this.attachedProject = projectPath;
    return { pid: proc.get_pid(), port: this.port };
  }

  async detach(): Promise<void> {
    const client = this.client;
    const proc = this.process;
    this.client = null;
    this.process = null;
    this.sceneApi = null;
    this.attachedProject = null;
    if (client) {
      try {
        await client.request('Engine.Shutdown', {}, 2500);
      } catch {
        /* bridge may already be gone; fall through to kill */
      }
      client.close();
    }
    if (proc) {
      try {
        await proc.kill(false);
      } catch {
        /* ignore */
      }
    }
  }

  onLog(cb: (event: GodotLogEvent) => void): () => void {
    if (!this.process) throw new Error('not attached; no process to stream');
    return this.process.onLog(cb);
  }

  onFrame(cb: (payload: Record<string, unknown>) => void): () => void {
    this.on('frame', cb);
    return () => {
      this.off('frame', cb);
    };
  }

  private _wireEvents(client: JsonRpcWebSocketClient): void {
    client.onEvent('Scene.NodeAdded', params => {
      const p = params as Record<string, unknown>;
      this.tracker.applyEvent({
        type: 'node_added',
        path: String(p['path'] ?? ''),
        parent: String(p['parent'] ?? '.'),
        name: String(p['name'] ?? ''),
        cls: String(p['class'] ?? 'Node'),
        properties:
          p['properties'] !== null && typeof p['properties'] === 'object'
            ? (p['properties'] as Record<string, unknown>)
            : undefined,
      });
    });
    client.onEvent('Scene.NodeRemoved', params => {
      const p = params as Record<string, unknown>;
      this.tracker.applyEvent({
        type: 'node_removed',
        path: String(p['path'] ?? ''),
      });
    });
    client.onEvent('Scene.NodeRenamed', params => {
      const p = params as Record<string, unknown>;
      this.tracker.applyEvent({
        type: 'node_renamed',
        old_path: String(p['old_path'] ?? ''),
        path: String(p['new_path'] ?? p['path'] ?? ''),
        name: String(p['name'] ?? ''),
      });
    });
    client.onEvent('Editor.SelectionChanged', params => {
      const p = params as Record<string, unknown>;
      const paths = Array.isArray(p['paths']) ? p['paths'].map(String) : [];
      this.tracker.applyEvent({ type: 'selection_changed', paths });
    });
    client.onEvent('Node.PropertyChanged', params => {
      const p = params as Record<string, unknown>;
      this.tracker.applyEvent({
        type: 'property_changed',
        path: String(p['path'] ?? ''),
        property: String(p['property'] ?? ''),
        value: p['value'],
      });
    });
    client.onEvent('Viewport.Frame', params => {
      this.emit('frame', params);
    });
  }

  private _attemptOnce(
    client: JsonRpcWebSocketClient,
    timeoutMs: number
  ): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(`connect attempt timed out after ${timeoutMs} ms`));
      }, timeoutMs);
      timer.unref?.();
      const onConnect = (): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        cleanup();
        resolve();
      };
      const onDead = (): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        cleanup();
        reject(new Error('bridge client gave up connecting'));
      };
      const cleanup = (): void => {
        client.removeListener('connect', onConnect);
        client.removeListener('dead', onDead);
      };
      client.once('connect', onConnect);
      client.once('dead', onDead);
      void client
        .connect(`ws://127.0.0.1:${this.port}`, { token: this.token })
        .then(() => {
          onConnect();
        })
        .catch(() => {
          /* handled via dead/timeout listeners */
        });
    });
  }

  private async _waitForBridge(client: JsonRpcWebSocketClient): Promise<void> {
    const deadline = Date.now() + this.waitTimeoutMs;
    let lastError: Error = new Error('unknown');
    while (Date.now() < deadline) {
      try {
        await this._attemptOnce(client, Math.min(2500, deadline - Date.now()));
        if (client.isConnected()) return;
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
      }
      await sleep(Math.min(this.retryDelayMs, Math.max(50, deadline - Date.now())));
    }
    throw new Error(
      `timed out waiting for AGE bridge WebSocket on port ${this.port}: ${lastError.message}`
    );
  }

  private async _cleanupFailedAttach(): Promise<void> {
    const client = this.client;
    const proc = this.process;
    this.client = null;
    this.process = null;
    this.sceneApi = null;
    this.attachedProject = null;
    if (client) {
      try {
        await client.request('Engine.Shutdown', {}, 1000);
      } catch {
        /* ignore */
      }
      client.close();
    }
    if (proc) {
      try {
        await proc.kill(true);
      } catch {
        /* ignore */
      }
    }
  }
}
