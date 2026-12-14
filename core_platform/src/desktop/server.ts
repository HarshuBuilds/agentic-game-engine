import { spawn } from 'node:child_process';
import type { Server } from 'node:http';
import express, {
  type Express,
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
} from 'express';
import type { EngineDatabase } from '../db/database.js';
import type { PreferencesRepository, UserPreferences } from '../db/preferences_repository.js';
import type { ProjectRepository, ProjectRow, ProjectWithStatus, RecentFileRow } from '../db/project_repository.js';
import { TemplateManager, type TemplateMeta } from '../templates/template_manager.js';
import { revealInExplorer } from '../os/explorer_service.js';
import { moveToTrash } from '../os/trash_service.js';
import { isLoopbackOrigin } from '../security/origin_guard.js';

export interface DesktopServerDependencies {
  db: EngineDatabase;
  preferences: PreferencesRepository;
  projects: ProjectRepository;
  templates?: typeof TemplateManager;
  port?: number;
}

type SqlRow = Record<string, null | number | bigint | string | Uint8Array>;

function asyncWrap(handler: (req: Request, res: Response) => Promise<void> | void): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(handler(req, res)).catch(next);
  };
}

function browseFolderWindows(): Promise<string | null> {
  const script = [
    'Add-Type -AssemblyName System.Windows.Forms | Out-Null',
    '$dialog = New-Object System.Windows.Forms.FolderBrowserDialog',
    '$null = $dialog.ShowDialog()',
    'if ($dialog.SelectedPath) { Write-Output $dialog.SelectedPath }',
  ].join('; ');
  return new Promise((resolve) => {
    let output = '';
    let settled = false;
    const settle = (value: string | null) => {
      if (!settled) {
        settled = true;
        resolve(value);
      }
    };
    try {
      const child = spawn('powershell.exe', ['-NoProfile', '-STA', '-Command', script]);
      child.stdout.on('data', (chunk) => {
        output += String(chunk);
      });
      child.on('error', () => settle(null));
      child.on('close', () => settle(output.trim().length > 0 ? output.trim().split(/\r?\n/)[0] : null));
    } catch {
      settle(null);
    }
  });
}

export class DesktopServer {
  private dependencies: Required<Pick<DesktopServerDependencies, 'db' | 'preferences' | 'projects'>> &
    DesktopServerDependencies;
  private application: Express;
  private httpServer?: Server;
  private listeningPort: number;

  constructor(deps: DesktopServerDependencies) {
    this.dependencies = deps;
    this.listeningPort = deps.port ?? 0;
    this.application = express();
    this.application.use((req: Request, res: Response, next: NextFunction) => {
      // Loopback-only CORS: the API has no authentication, so a wildcard would
      // let any page in any browser on this machine drive tools/processes/
      // secrets. Same-origin and Electron IPC requests send no Origin header.
      const origin = req.headers.origin;
      if (typeof origin === 'string' && origin.length > 0) {
        if (!isLoopbackOrigin(origin)) {
          res.status(403).json({ error: `cross-origin request from '${origin}' is not allowed` });
          return;
        }
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
        res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      }
      if (req.method === 'OPTIONS') { res.sendStatus(204); return; }
      next();
    });
    this.application.use(express.json());
    this.registerRoutes();
    this.application.use(
      (error: unknown, _req: Request, res: Response, _next: NextFunction) => {
        const message = error instanceof Error ? error.message : String(error);
        res.status(500).json({ error: message });
      }
    );
  }

  get app(): Express {
    return this.application;
  }

  get port(): number {
    return this.listeningPort;
  }

  private getProjectPath(projectId: string): string | undefined {
    const row = this.dependencies.db.db
      .prepare('SELECT path FROM projects WHERE project_id = ?')
      .get(projectId) as SqlRow | undefined;
    if (!row || row.path === null || row.path === undefined) return undefined;
    return String(row.path);
  }

  private registerRoutes(): void {
    const app = this.application;

    app.get('/api/health', (_req: Request, res: Response) => {
      res.json({ status: 'ok' });
    });

    app.get('/api/projects', (_req: Request, res: Response) => {
      const projects: ProjectWithStatus[] = this.dependencies.projects.getAllProjects();
      res.json({ projects });
    });

    app.post(
      '/api/projects',
      asyncWrap(async (req: Request, res: Response) => {
        const body = (req.body ?? {}) as Record<string, unknown>;
        const name = typeof body.name === 'string' ? body.name.trim() : '';
        const projectPath = typeof body.path === 'string' ? body.path.trim() : '';
        const templateId = typeof body.templateId === 'string' ? body.templateId : '';
        if (!name || !projectPath) {
          res.status(400).json({ error: 'name and path are required and must be non-empty strings' });
          return;
        }
        try {
          const templates =
            this.dependencies.templates ?? TemplateManager;
          templates.scaffoldTemplate(templateId, projectPath, name);
          const engineVersion = typeof body.engineVersion === 'string' && body.engineVersion ? body.engineVersion : '4.7';
          const description = typeof body.description === 'string' ? body.description : null;
          const project: ProjectRow = this.dependencies.projects.createProject({
            name,
            path: projectPath,
            templateUsed: templateId || null,
            engineVersion,
            description,
          });
          res.status(201).json({ project });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          res.status(400).json({ error: message });
        }
      })
    );

    app.patch(
      '/api/projects/:id',
      asyncWrap(async (req: Request, res: Response) => {
        const body = (req.body ?? {}) as Record<string, unknown>;
        const patch: {
          name?: string;
          description?: string | null;
          is_favorite?: boolean;
          engine_version?: string;
        } = {};
        if (typeof body.name === 'string') patch.name = body.name;
        if ('description' in body) {
          patch.description = body.description === null ? null : String(body.description);
        }
        if ('is_favorite' in body) patch.is_favorite = Boolean(body.is_favorite);
        if (typeof body.engine_version === 'string') patch.engine_version = body.engine_version;
        const project = this.dependencies.projects.updateProject(req.params.id, patch);
        if (!project) {
          res.status(404).json({ error: `Project not found: ${req.params.id}` });
          return;
        }
        res.json({ project });
      })
    );

    app.delete(
      '/api/projects/:id',
      asyncWrap(async (req: Request, res: Response) => {
        const projectPath = this.getProjectPath(req.params.id);
        if (projectPath && req.query.deleteFiles === '1') {
          await moveToTrash(projectPath);
        }
        this.dependencies.projects.deleteProjectRecord(req.params.id);
        res.json({ ok: true });
      })
    );

    app.get('/api/projects/:id/recent', (req: Request, res: Response) => {
      const limitParam = Number.parseInt(String(req.query.limit ?? ''), 10);
      const limit = Number.isFinite(limitParam) && limitParam > 0 ? limitParam : 10;
      const files: RecentFileRow[] = this.dependencies.projects.getRecentFiles(req.params.id, limit);
      res.json({ files });
    });

    app.post('/api/projects/:id/touch', (req: Request, res: Response) => {
      this.dependencies.projects.touchProject(req.params.id);
      res.json({ ok: true });
    });

    app.get('/api/preferences', (_req: Request, res: Response) => {
      const preferences: UserPreferences = this.dependencies.preferences.getPreferences();
      res.json({ preferences });
    });

    app.put('/api/preferences', (req: Request, res: Response) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const preferences = this.dependencies.preferences.updatePreferences({
        theme: typeof body.theme === 'string' ? body.theme : undefined,
        default_project_path:
          'default_project_path' in body
            ? body.default_project_path === null
              ? null
              : String(body.default_project_path)
            : undefined,
        auto_save: 'auto_save' in body ? Boolean(body.auto_save) : undefined,
        telemetry_enabled: 'telemetry_enabled' in body ? Boolean(body.telemetry_enabled) : undefined,
      });
      res.json({ preferences });
    });

    app.get('/api/templates', (_req: Request, res: Response) => {
      const templates: TemplateMeta[] = TemplateManager.listTemplates().map((meta) => ({
        template_id: meta.template_id,
        name: meta.name,
        description: meta.description,
        category: meta.category,
      }));
      res.json({ templates });
    });

    app.post(
      '/api/dialog/browse-folder',
      asyncWrap(async (_req: Request, res: Response) => {
        let selected: string | null = null;
        if (process.platform === 'win32') {
          selected = await browseFolderWindows();
        }
        res.json({ path: selected });
      })
    );

    app.post('/api/projects/:id/reveal', (req: Request, res: Response) => {
      const projectPath = this.getProjectPath(req.params.id);
      if (!projectPath) {
        res.status(404).json({ error: `Project not found: ${req.params.id}` });
        return;
      }
      revealInExplorer(projectPath);
      res.json({ ok: true });
    });
  }

  start(): Promise<number> {
    return new Promise((resolve, reject) => {
      if (this.httpServer) {
        resolve(this.listeningPort);
        return;
      }
      const server = this.application.listen(this.listeningPort, () => {
        const address = server.address();
        if (address !== null && typeof address === 'object') {
          this.listeningPort = address.port;
        }
        resolve(this.listeningPort);
      });
      server.once('error', reject);
      this.httpServer = server;
    });
  }

  stop(): Promise<void> {
    return new Promise((resolve, reject) => {
      const server = this.httpServer;
      if (!server) {
        resolve();
        return;
      }
      this.httpServer = undefined;
      server.close((error) => {
        if (error) reject(error);
        else resolve();
      });
    });
  }
}
