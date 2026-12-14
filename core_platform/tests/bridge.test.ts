import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import * as wsModule from 'ws';
import type { WebSocket, WebSocketServer } from 'ws';
import {
  LogScraper,
  ProcessLauncher,
} from '../src/bridge/process_manager.js';
import {
  JsonRpcWebSocketClient,
  RpcError,
} from '../src/bridge/rpc_client.js';
import { ShadowSceneTree } from '../src/bridge/context_tracker.js';
import {
  GodotSceneAPI,
  type RpcTransport,
} from '../src/bridge/godot_scene_api.js';

interface WsModuleShape {
  WebSocketServer: new (
    options: { port?: number; host?: string },
    cb?: () => void
  ) => WebSocketServer;
}

const { WebSocketServer: WsServer } =
  wsModule as unknown as WsModuleShape;

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'age-bridge-test-'));

afterAll(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe('ProcessLauncher.buildArgs', () => {
  const launcher = new ProcessLauncher();

  it('builds headless_editor args', () => {
    expect(launcher.buildArgs('headless_editor', 'C:/proj')).toEqual([
      '--headless',
      '--editor',
      '--path',
      'C:/proj',
    ]);
  });

  it('builds headless_game args', () => {
    expect(launcher.buildArgs('headless_game', 'C:/proj')).toEqual([
      '--headless',
      '--path',
      'C:/proj',
    ]);
  });

  it('builds windowed_game args', () => {
    expect(launcher.buildArgs('windowed_game', 'C:/proj')).toEqual([
      '--path',
      'C:/proj',
      '--resolution',
      '1280x720',
    ]);
  });

  it('appends extra args', () => {
    expect(
      launcher.buildArgs('headless_game', 'C:/proj', ['--quit-after', '3'])
    ).toEqual(['--headless', '--path', 'C:/proj', '--quit-after', '3']);
  });
});

describe('ProcessLauncher.resolveExecutable', () => {
  it('prefers GODOT_BIN_PATH from env', () => {
    const fake = path.join(tmpRoot, 'Godot_env_override.exe');
    fs.writeFileSync(fake, '');
    const launcher = new ProcessLauncher({
      env: { GODOT_BIN_PATH: fake },
      searchDirs: [],
    });
    expect(launcher.resolveExecutable()).toBe(path.resolve(fake));
  });

  it('uses configuredPath when env is absent', () => {
    const fake = path.join(tmpRoot, 'Godot_configured.exe');
    fs.writeFileSync(fake, '');
    const launcher = new ProcessLauncher({ env: {}, searchDirs: [] });
    expect(launcher.resolveExecutable(fake)).toBe(path.resolve(fake));
  });

  it('throws an informative error listing what was checked', () => {
    const missingDir = path.join(tmpRoot, `no-godot-here-${Date.now()}`);
    const launcher = new ProcessLauncher({
      env: {},
      searchDirs: [missingDir],
      bundledCandidates: [],
    });
    expect(() => launcher.resolveExecutable()).toThrow(/GODOT_BIN_PATH/);
    try {
      launcher.resolveExecutable();
      throw new Error('expected resolveExecutable to throw');
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      expect(message).toContain(missingDir);
      expect(message).toContain('No Godot executable found');
    }
  });

  it('prioritizes GodotAGE over vanilla Godot across win32, darwin, and linux', () => {
    for (const [platform, arch, ageRel, vanillaRel] of [
      ['win32', 'x64', 'GodotAGE_v4.7.2_win64.exe', 'Godot_v4.3-stable_win64.exe'],
      ['darwin', 'arm64', path.join('GodotAGE.app', 'Contents', 'MacOS', 'GodotAGE'), path.join('Godot.app', 'Contents', 'MacOS', 'Godot')],
      ['darwin', 'x64', 'GodotAGE_v4.7.2_macos.x86_64', 'Godot_v4.3-stable_macos.universal'],
      ['linux', 'x64', 'GodotAGE_v4.7.2_linux.x86_64', 'Godot_v4.3-stable_linux.x86_64'],
      ['linux', 'arm64', 'GodotAGE_v4.7.2_linux.arm64', 'Godot'],
    ] as const) {
      const names = ProcessLauncher.bundledBinaryNames(platform, arch);
      expect(names.indexOf(ageRel)).toBeGreaterThanOrEqual(0);
      expect(names.indexOf(vanillaRel)).toBeGreaterThan(names.indexOf(ageRel));

      const resRoot = fs.mkdtempSync(path.join(tmpRoot, `res-${platform}-${arch}-`));
      const godotDir = path.join(resRoot, 'godot');
      const vanillaPath = path.join(godotDir, vanillaRel);
      const agePath = path.join(godotDir, ageRel);
      fs.mkdirSync(path.dirname(vanillaPath), { recursive: true });
      fs.mkdirSync(path.dirname(agePath), { recursive: true });
      fs.writeFileSync(vanillaPath, '');

      const launcher = new ProcessLauncher({
        env: {},
        searchDirs: [],
        platform,
        arch,
        resourcesPath: resRoot,
      });
      expect(launcher.resolveExecutable()).toBe(path.resolve(vanillaPath));

      fs.writeFileSync(agePath, '');
      expect(launcher.resolveExecutable()).toBe(path.resolve(agePath));
    }
  });
});

describe('LogScraper.parseLine', () => {
  it('parses error lines', () => {
    const event = LogScraper.parseLine(
      'SCRIPT ERROR: Parse Error: Unexpected end of expression.'
    );
    expect(event.level).toBe('error');
    expect(event.message).toContain('SCRIPT ERROR');
    expect(typeof event.timestamp).toBe('number');
    expect(event.source).toBe('stdout');
  });

  it('parses warning lines', () => {
    const event = LogScraper.parseLine('WARNING: Unused parameter "delta".');
    expect(event.level).toBe('warning');
  });

  it('parses plain info and godot header lines', () => {
    expect(LogScraper.parseLine('Godot Engine v4.3.stable').level).toBe('info');
    expect(LogScraper.parseLine('Loading scene res://main.tscn').level).toBe(
      'info'
    );
  });

  it('records the source stream', () => {
    const event = LogScraper.parseLine('ERROR: bad thing', 'stderr');
    expect(event.source).toBe('stderr');
    expect(event.level).toBe('error');
  });

  it('emits events through feed and collects them', () => {
    const scraper = new LogScraper();
    const seen: string[] = [];
    scraper.on('log', e => {
      if (e instanceof Object && 'level' in e) seen.push((e as { level: string }).level);
    });
    scraper.feed('WARNING: a\nERROR: b\nfine\n', 'stdout');
    expect(seen).toEqual(['warning', 'error', 'info']);
    expect(scraper.getEvents()).toHaveLength(3);
  });
});

describe('JsonRpcWebSocketClient', () => {
  let wss: WebSocketServer;
  let port: number;

  function broadcast(text: string): void {
    for (const client of wss.clients) {
      if (client.readyState === 1) client.send(text);
    }
  }

  beforeAll(async () => {
    await new Promise<void>(resolve => {
      wss = new WsServer({ port: 0, host: '127.0.0.1' }, resolve);
    });
    port = (wss.address() as AddressInfo).port;
    wss.on('connection', sock => {
      sock.on('message', (data, isBinary) => {
        if (isBinary) return;
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(data));
        } catch {
          return;
        }
        if (msg['type'] === 'auth') return;
        if (msg['method'] === 'echo') {
          sock.send(
            JSON.stringify({
              jsonrpc: '2.0',
              id: msg['id'],
              result: { echoed: msg['params'] ?? null },
            })
          );
        }
        if (msg['method'] === 'fail.me') {
          sock.send(
            JSON.stringify({
              jsonrpc: '2.0',
              id: msg['id'],
              error: { code: -32601, message: 'method not found' },
            })
          );
        }
      });
    });
  }, 10000);

  afterAll(async () => {
    await new Promise<void>((resolve, reject) =>
      wss.close(err => (err ? reject(err) : resolve()))
    );
  });

  it('roundtrips requests queued before connect', async () => {
    const client = new JsonRpcWebSocketClient();
    const queued = client.request('echo', { hello: 'world' }, 5000);
    expect(client.isConnected()).toBe(false);
    await client.connect(`ws://127.0.0.1:${port}`);
    await expect(queued).resolves.toEqual({ echoed: { hello: 'world' } });
    await expect(
      client.request('echo', { n: 2 }, 5000)
    ).resolves.toEqual({ echoed: { n: 2 } });
    client.close();
  });

  it('rejects with RpcError on server error responses', async () => {
    const client = new JsonRpcWebSocketClient();
    await client.connect(`ws://127.0.0.1:${port}`);
    const error: RpcError = await client
      .request('fail.me', {}, 5000)
      .then(
        () => {
          throw new Error('expected rejection');
        },
        e => e
      );
    expect(error).toBeInstanceOf(RpcError);
    expect(error.code).toBe(-32601);
    expect(error.message).toBe('method not found');
    client.close();
  });

  it('rejects pending calls with a timeout against a silent server', async () => {
    const client = new JsonRpcWebSocketClient();
    await client.connect(`ws://127.0.0.1:${port}`);
    const outcome: { ok: true } | { ok: false; err: unknown } =
      await client.request('silent.never', {}, 150).then(
        () => ({ ok: true as const }),
        (err: unknown) => ({ ok: false as const, err })
      );
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.err).toBeInstanceOf(RpcError);
      expect((outcome.err as RpcError).code).toBe(-32001);
      expect((outcome.err as RpcError).message).toContain('timed out');
    }
    client.close();
  });

  it('routes notification messages without id to registered handlers', async () => {
    const client = new JsonRpcWebSocketClient();
    await client.connect(`ws://127.0.0.1:${port}`);
    const got: Array<Record<string, unknown>> = [];
    const off = client.onEvent<{ x: number }>('Test.Notify', p => got.push(p));
    broadcast(JSON.stringify({ jsonrpc: '2.0', method: 'Test.Notify', params: { x: 42 } }));
    const start = Date.now();
    while (got.length === 0 && Date.now() - start < 2000) {
      await new Promise(r => setTimeout(r, 20));
    }
    off();
    expect(got).toEqual([{ x: 42 }]);
    client.close();
  });

  it('rejects in-flight requests when the socket drops mid-call', async () => {
    const slow = new WsServer({ port: 0, host: '127.0.0.1' });
    await new Promise<void>(resolve => slow.once('listening', resolve));
    const slowPort = (slow.address() as AddressInfo).port;
    let serverSock: WebSocket | null = null;
    slow.on('connection', (sock: WebSocket) => {
      serverSock = sock;
    });
    const client = new JsonRpcWebSocketClient();
    await client.connect(`ws://127.0.0.1:${slowPort}`);
    const call = client.request('never.answered', {}, 10000);
    const dropAt = Date.now();
    serverSock!.close();
    const outcome: { ok: true } | { ok: false; err: unknown } = await call.then(
      () => ({ ok: true as const }),
      (err: unknown) => ({ ok: false as const, err })
    );
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.err).toBeInstanceOf(RpcError);
      expect(Date.now() - dropAt).toBeLessThan(9000);
    }
    client.close();
    await new Promise<void>(resolve => slow.close(() => resolve()));
  });
});

function makeDump() {
  return {
    name: 'Main',
    class: 'Node2D',
    path: '.',
    properties: { visible: true },
    children: [
      {
        name: 'World',
        class: 'Node2D',
        path: './World',
        properties: { position: { __t: 'Vector2', x: 10, y: 20 } },
        children: [
          {
            name: 'Enemy',
            class: 'CharacterBody2D',
            path: './World/Enemy',
            properties: {},
            children: [
              {
                name: 'Sprite',
                class: 'Sprite2D',
                path: './World/Enemy/Sprite',
                properties: {},
                children: [],
              },
            ],
          },
        ],
      },
    ],
  };
}

describe('ShadowSceneTree', () => {
  it('mirrors a dump into getContext snapshot', () => {
    const tracker = new ShadowSceneTree();
    tracker.applyDump(makeDump(), 'res://scenes/main.tscn');
    const ctx = tracker.getContext();
    expect(ctx.scene_path).toBe('res://scenes/main.tscn');
    expect(ctx.tree?.name).toBe('Main');
    expect(ctx.tree?.children[0]?.path).toBe('./World');
    expect(ctx.selection).toEqual([]);
    expect(ctx.recent_changes).toEqual([]);
  });

  it('applies node_added events', () => {
    const tracker = new ShadowSceneTree();
    tracker.applyDump(makeDump(), '');
    tracker.applyEvent({
      type: 'node_added',
      path: './World/HP',
      parent: './World',
      name: 'HP',
      cls: 'Label',
      properties: { text: '100' },
    });
    const ctx = tracker.getContext();
    const world = ctx.tree?.children[0];
    const hp = world?.children.find(n => n.name === 'HP');
    expect(hp?.class).toBe('Label');
    expect(hp?.properties['text']).toBe('100');
    expect(ctx.recent_changes[0]).toMatchObject({
      type: 'node_added',
      path: './World/HP',
    });
  });

  it('applies node_renamed events including subtree paths', () => {
    const tracker = new ShadowSceneTree();
    tracker.applyDump(makeDump(), '');
    tracker.applyEvent({
      type: 'node_renamed',
      old_path: './World/Enemy',
      path: './World/Foe',
      name: 'Foe',
    });
    const ctx = tracker.getContext();
    const world = ctx.tree?.children[0];
    const foe = world?.children.find(n => n.name === 'Foe');
    expect(foe?.path).toBe('./World/Foe');
    expect(foe?.children[0]?.path).toBe('./World/Foe/Sprite');
    expect(world?.children.some(n => n.name === 'Enemy')).toBe(false);
    expect(ctx.recent_changes[0]).toMatchObject({ type: 'node_renamed' });
  });

  it('applies node_removed events pruning the subtree index', () => {
    const tracker = new ShadowSceneTree();
    tracker.applyDump(makeDump(), '');
    tracker.applyEvent({ type: 'node_removed', path: './World/Enemy' });
    const ctx = tracker.getContext();
    const world = ctx.tree?.children[0];
    expect(world?.children.length).toBe(0);
    expect(ctx.recent_changes[0]).toMatchObject({
      type: 'node_removed',
      path: './World/Enemy',
    });
  });

  it('removing the root empties the tree', () => {
    const tracker = new ShadowSceneTree();
    tracker.applyDump(makeDump(), '');
    tracker.applyEvent({ type: 'node_removed', path: '.' });
    expect(tracker.getContext().tree).toBeNull();
  });

  it('tracks selection and property changes', () => {
    const tracker = new ShadowSceneTree();
    tracker.applyDump(makeDump(), '');
    tracker.applyEvent({ type: 'selection_changed', paths: ['./World'] });
    tracker.applyEvent({
      type: 'property_changed',
      path: './World',
      property: 'visible',
      value: false,
    });
    const ctx = tracker.getContext();
    expect(ctx.selection).toEqual(['./World']);
    expect(ctx.tree?.children[0]?.properties['visible']).toBe(false);
  });

  it('keeps the recent_changes ring buffer capped at 50', () => {
    const tracker = new ShadowSceneTree();
    tracker.applyDump(makeDump(), '');
    for (let i = 0; i < 60; i++) {
      tracker.applyEvent({
        type: 'selection_changed',
        paths: [`./n${i}`],
      });
    }
    const ctx = tracker.getContext();
    expect(ctx.recent_changes).toHaveLength(50);
    expect(ctx.recent_changes[0]?.path).toBe('./n10');
    expect(ctx.recent_changes[49]?.path).toBe('./n59');
  });
});

class RecordingTransport implements RpcTransport {
  calls: Array<{ method: string; params: unknown }> = [];
  replies = new Map<string, unknown>();

  async request(method: string, params?: unknown): Promise<unknown> {
    this.calls.push({ method, params });
    if (this.replies.has(method)) return this.replies.get(method);
    return {};
  }
}

describe('GodotSceneAPI rpc mapping', () => {
  function setup(): { api: GodotSceneAPI; transport: RecordingTransport } {
    const transport = new RecordingTransport();
    return { api: new GodotSceneAPI(transport), transport };
  }

  it('maps scene methods to the documented RPC strings', async () => {
    const { api, transport } = setup();
    transport.replies.set('Node.AddChild', { path: './Icon' });
    transport.replies.set('Node.GetProperty', { value: 7 });
    transport.replies.set('Node.CallMethod', { result: 'done' });
    transport.replies.set('Editor.GetSelection', { paths: ['./Icon'] });
    transport.replies.set('Scene.DumpTree', { root: null, scene_path: '' });
    transport.replies.set('Editor.GetContext', { scene_path: '', selection: [] });

    await api.openScene('res://scenes/main.tscn');
    await api.saveScene();
    const childPath = await api.addChild('.', 'Sprite2D', 'Icon');
    await api.removeNode('./Icon');
    await api.setProperty('./Icon', 'visible', false);
    expect(await api.getProperty<number>('./Icon', 'z_index')).toBe(7);
    expect(await api.callMethod('./Icon', 'hide', [])).toBe('done');
    await api.getSceneTree();
    await api.getContext();
    expect(await api.getSelection()).toEqual(['./Icon']);
    await api.injectInput([
      { kind: 'mouse_button', x: 5, y: 6, button: 1, pressed: true },
    ]);

    const methods = transport.calls.map(c => c.method);
    expect(methods).toEqual([
      'Scene.Open',
      'Scene.Save',
      'Node.AddChild',
      'Node.Remove',
      'Node.SetProperty',
      'Node.GetProperty',
      'Node.CallMethod',
      'Scene.DumpTree',
      'Editor.GetContext',
      'Editor.GetSelection',
      'Input.Inject',
    ]);
    expect(childPath).toBe('./Icon');
    expect(transport.calls[2]!.params).toEqual({
      parent: '.',
      type: 'Sprite2D',
      name: 'Icon',
    });
    expect(transport.calls[10]!.params).toEqual({
      events: [{ kind: 'mouse_button', x: 5, y: 6, button: 1, pressed: true }],
    });
  });

  it('fans setMany out into Node.SetProperty calls', async () => {
    const { api, transport } = setup();
    await api.setMany([
      { path: './a', property: 'visible', value: true },
      { path: './b', property: 'position', value: { __t: 'Vector3', x: 1, y: 2, z: 3 } },
    ]);
    expect(transport.calls.map(c => c.method)).toEqual([
      'Node.SetProperty',
      'Node.SetProperty',
    ]);
    expect(transport.calls[1]!.params).toEqual({
      path: './b',
      property: 'position',
      value: { __t: 'Vector3', x: 1, y: 2, z: 3 },
    });
  });
});
