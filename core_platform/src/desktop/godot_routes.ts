import type { Express, Request, Response } from 'express';
import { GodotBridgeManager } from '../bridge/godot_manager.js';
import type { GodotSceneAPI } from '../bridge/godot_scene_api.js';
import type { GodotLogEvent, LaunchMode } from '../bridge/process_manager.js';

export interface GodotRoutesDeps {
  db?: unknown;
  projects?: unknown;
  /** Shared bridge manager (e.g. for the MCP routes to reuse the same attach). */
  manager?: GodotBridgeManager;
}

export interface GodotFrameRecord {
  fps?: unknown;
  frame?: unknown;
  t: number;
  [key: string]: unknown;
}

const LOG_LIMIT = 300;
const FPS_HISTORY_LIMIT = 90;
const ENGINE_INFO_TIMEOUT_MS = 5000;

interface FrameSample {
  t: number;
  fps: number;
}

function toMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function parseFps(payload: Record<string, unknown>): number | null {
  const raw = payload['fps'];
  const n = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(n) ? n : null;
}

function resolveProjectPath(deps: GodotRoutesDeps, projectId: string): string | null {
  try {
    const projects = deps.projects as
      | { getAllProjects?: () => Array<{ project_id?: string; id?: string; path?: string }> }
      | undefined;
    const all = projects?.getAllProjects?.() ?? [];
    const hit = all.find((p) => p.project_id === projectId || p.id === projectId);
    if (hit && typeof hit.path === 'string' && hit.path.length > 0) return hit.path;
  } catch {
    /* fall through to raw db */
  }
  try {
    const db = (deps.db as { db?: { prepare?: (sql: string) => { get?: (id: string) => unknown } } })
      ?.db;
    const row = db
      ?.prepare?.('SELECT path FROM projects WHERE project_id = ?')
      ?.get?.(projectId) as { path?: unknown } | undefined;
    if (row && typeof row.path === 'string' && row.path.length > 0) return row.path;
  } catch {
    /* ignore */
  }
  return null;
}

/**
 * Live Godot bridge HTTP surface: attach/detach the Agentic-modified Godot
 * binary, stream logs + frame stats and drive the scene via JSON-RPC passthrough.
 */
export function registerGodotRoutes(app: Express, deps: GodotRoutesDeps = {}): void {
  let manager: GodotBridgeManager | null = null;
  let detachUnsubLog: (() => void) | null = null;
  let attachedAt = 0;
  let lastPid: number | null = null;
  let lastError: string | null = null;
  let engineInfo: unknown = null;
  let engineInfoError: string | null = null;
  let latestFrame: GodotFrameRecord | null = null;
  const logs: GodotLogEvent[] = [];
  const fpsHistory: FrameSample[] = [];

  const getManager = (): GodotBridgeManager => {
    if (manager) return manager;
    if (deps.manager) {
      manager = deps.manager;
      manager.onFrame((payload) => {
        const record: GodotFrameRecord = { t: Date.now(), ...(payload ?? {}) };
        latestFrame = record;
        const fps = parseFps(record);
        if (fps !== null) {
          fpsHistory.push({ t: record.t, fps });
          if (fpsHistory.length > FPS_HISTORY_LIMIT) {
            fpsHistory.splice(0, fpsHistory.length - FPS_HISTORY_LIMIT);
          }
        }
      });
      return manager;
    }
    manager = new GodotBridgeManager();
    manager.onFrame((payload) => {
      const record: GodotFrameRecord = { t: Date.now(), ...(payload ?? {}) };
      latestFrame = record;
      const fps = parseFps(record);
      if (fps !== null) {
        fpsHistory.push({ t: record.t, fps });
        if (fpsHistory.length > FPS_HISTORY_LIMIT) {
          fpsHistory.splice(0, fpsHistory.length - FPS_HISTORY_LIMIT);
        }
      }
    });
    return manager;
  };

  const pushLog = (event: GodotLogEvent): void => {
    logs.push(event);
    if (logs.length > LOG_LIMIT) logs.splice(0, logs.length - LOG_LIMIT);
  };

  // Re-subscribed after every successful attach: the manager spawns a fresh
  // process per attach, so log streaming must be re-wired each time.
  const wireLogSubscription = (): void => {
    detachUnsubLog?.();
    detachUnsubLog = null;
    try {
      detachUnsubLog = getManager().onLog(pushLog);
    } catch {
      /* process not spawned yet; retry on next attach */
    }
  };

  const requireSceneApi = (res: Response): GodotSceneAPI | null => {
    if (!getManager().is_attached()) {
      res.status(409).json({ error: 'Godot bridge is not attached' });
      return null;
    }
    try {
      return getManager().get_scene_api();
    } catch (err) {
      res.status(409).json({ error: toMessage(err) });
      return null;
    }
  };

  app.post('/api/godot/attach', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    let projectPath =
      typeof body.project_path === 'string' && body.project_path.trim().length > 0
        ? body.project_path.trim()
        : '';
    const projectId = typeof body.project_id === 'string' ? body.project_id.trim() : '';
    if (!projectPath && projectId) projectPath = resolveProjectPath(deps, projectId) ?? '';
    if (!projectPath) {
      res.status(400).json({ ok: false, error: 'project_path or project_id is required' });
      return;
    }
    const rawMode = typeof body.mode === 'string' && body.mode.length > 0 ? body.mode : 'windowed_game';
    const mode: LaunchMode = (
      ['headless_editor', 'windowed_editor', 'headless_game', 'windowed_game'] as const
    ).includes(rawMode as LaunchMode)
      ? (rawMode as LaunchMode)
      : 'windowed_game';
    try {
      // New session: drop stale frame telemetry from any previous attach.
      latestFrame = null;
      fpsHistory.length = 0;
      engineInfoError = null;
      const result = await getManager().attachToProject(projectPath, { mode });
      lastPid = result.pid ?? null;
      attachedAt = Date.now();
      wireLogSubscription();
      try {
        engineInfo = await getManager().get_scene_api().callRaw('Engine.Info', {}, ENGINE_INFO_TIMEOUT_MS);
        engineInfoError = null;
      } catch (err) {
        engineInfo = null;
        engineInfoError = toMessage(err);
      }
      lastError = null;
      res.json({
        ok: true,
        pid: result.pid ?? null,
        port: result.port,
        mode,
        engine_info: engineInfo,
        engine_info_error: engineInfoError,
      });
    } catch (err) {
      const message = toMessage(err);
      lastError = message;
      detachUnsubLog?.();
      detachUnsubLog = null;
      res.json({
        ok: false,
        error: message,
        hint:
          'Attach requires the Agentic-modified Godot binary (age_bridge); the vanilla editor binary does not expose the bridge port.',
      });
    }
  });

  app.post('/api/godot/detach', async (_req: Request, res: Response) => {
    try {
      detachUnsubLog?.();
      detachUnsubLog = null;
      await getManager().detach();
      lastPid = null;
      attachedAt = 0;
      res.json({ ok: true });
    } catch (err) {
      lastError = toMessage(err);
      res.json({ ok: false, error: lastError });
    }
  });

  app.get('/api/godot/status', (_req: Request, res: Response) => {
    const mgr = getManager();
    const attached = mgr.is_attached();
    res.json({
      attached,
      project: mgr.get_attached_project(),
      port: mgr.get_port(),
      pid: attached ? lastPid : null,
      uptime_ms: attached && attachedAt > 0 ? Date.now() - attachedAt : 0,
      process_status: attached ? 'running' : 'stopped',
      latest_frame: latestFrame,
      fps_history: fpsHistory,
      log_count: logs.length,
      last_error: lastError,
      engine_info: engineInfo,
    });
  });

  app.get('/api/godot/logs', (_req: Request, res: Response) => {
    res.json({ events: logs });
  });

  app.get('/api/godot/tree', async (_req: Request, res: Response) => {
    const api = requireSceneApi(res);
    if (!api) return;
    try {
      res.json(await api.getSceneTree());
    } catch (err) {
      res.status(502).json({ error: toMessage(err) });
    }
  });

  app.get('/api/godot/context', async (_req: Request, res: Response) => {
    const api = requireSceneApi(res);
    if (!api) return;
    try {
      res.json(await api.getContext());
    } catch (err) {
      res.status(502).json({ error: toMessage(err) });
    }
  });

  app.get('/api/godot/selection', async (_req: Request, res: Response) => {
    const api = requireSceneApi(res);
    if (!api) return;
    try {
      res.json({ paths: await api.getSelection() });
    } catch (err) {
      res.status(502).json({ error: toMessage(err) });
    }
  });

  app.post('/api/godot/node/add', async (req: Request, res: Response) => {
    const api = requireSceneApi(res);
    if (!api) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const parent = String(body.parent ?? '.');
    const type = String(body.type ?? '');
    const name = String(body.name ?? '');
    if (!type || !name) {
      res.status(400).json({ error: 'type and name are required' });
      return;
    }
    try {
      const path = await api.addChild(parent, type, name);
      res.json({ ok: true, path });
    } catch (err) {
      res.status(502).json({ ok: false, error: toMessage(err) });
    }
  });

  app.post('/api/godot/node/remove', async (req: Request, res: Response) => {
    const api = requireSceneApi(res);
    if (!api) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const path = String(body.path ?? '');
    if (!path) {
      res.status(400).json({ error: 'path is required' });
      return;
    }
    try {
      await api.removeNode(path);
      res.json({ ok: true });
    } catch (err) {
      res.status(502).json({ ok: false, error: toMessage(err) });
    }
  });

  app.post('/api/godot/node/property', async (req: Request, res: Response) => {
    const api = requireSceneApi(res);
    if (!api) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const path = String(body.path ?? '');
    const property = String(body.property ?? '');
    if (!path || !property) {
      res.status(400).json({ error: 'path and property are required' });
      return;
    }
    try {
      await api.setProperty(path, property, body.value);
      res.json({ ok: true });
    } catch (err) {
      res.status(502).json({ ok: false, error: toMessage(err) });
    }
  });

  app.post('/api/godot/node/call', async (req: Request, res: Response) => {
    const api = requireSceneApi(res);
    if (!api) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const path = String(body.path ?? '');
    const method = String(body.method ?? '');
    if (!path || !method) {
      res.status(400).json({ error: 'path and method are required' });
      return;
    }
    const args = Array.isArray(body.args) ? body.args : [];
    try {
      const result = await api.callMethod(path, method, args);
      res.json({ ok: true, result });
    } catch (err) {
      res.status(502).json({ ok: false, error: toMessage(err) });
    }
  });

  app.post('/api/godot/input', async (req: Request, res: Response) => {
    const api = requireSceneApi(res);
    if (!api) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const events = Array.isArray(body.events) ? body.events : [];
    try {
      await api.injectInput(events as Parameters<typeof api.injectInput>[0]);
      res.json({ ok: true });
    } catch (err) {
      res.status(502).json({ ok: false, error: toMessage(err) });
    }
  });

  app.post('/api/godot/scene/open', async (req: Request, res: Response) => {
    const api = requireSceneApi(res);
    if (!api) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const path = String(body.path ?? '');
    if (!path) {
      res.status(400).json({ error: 'path is required' });
      return;
    }
    try {
      await api.openScene(path);
      res.json({ ok: true });
    } catch (err) {
      res.status(502).json({ ok: false, error: toMessage(err) });
    }
  });

  app.post('/api/godot/scene/save', async (req: Request, res: Response) => {
    const api = requireSceneApi(res);
    if (!api) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const path = typeof body.path === 'string' && body.path.length > 0 ? body.path : undefined;
    try {
      await api.saveScene(path);
      res.json({ ok: true });
    } catch (err) {
      res.status(502).json({ ok: false, error: toMessage(err) });
    }
  });
}
