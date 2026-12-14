import { pathToFileURL } from 'node:url';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { EngineDatabase } from './db/database.js';
import { PreferencesRepository } from './db/preferences_repository.js';
import { ProjectRepository } from './db/project_repository.js';
import { TemplateManager } from './templates/template_manager.js';
import { DesktopServer } from './desktop/server.js';
import { registerApiExtensions } from './desktop/api_extensions.js';

export interface OrchestratorOptions {
  dbPath?: string;
  port?: number;
  dataDir?: string;
}

export class AgenticPlatformOrchestrator {
  readonly database: EngineDatabase;
  readonly preferences: PreferencesRepository;
  readonly projects: ProjectRepository;
  readonly server: DesktopServer;
  readonly dataDir: string;

  constructor(options: OrchestratorOptions = {}) {
    this.dataDir = options.dataDir ?? (process.platform === 'win32'
      ? path.join(process.env.APPDATA ?? os.tmpdir(), 'AgenticGameEngine')
      : path.join(os.homedir(), '.config', 'AgenticGameEngine'));
    fs.mkdirSync(this.dataDir, { recursive: true });
    this.database = new EngineDatabase(options.dbPath);
    this.preferences = new PreferencesRepository(this.database.db);
    this.projects = new ProjectRepository(this.database.db);
    this.server = new DesktopServer({
      db: this.database,
      preferences: this.preferences,
      projects: this.projects,
      templates: TemplateManager,
      port: options.port,
    });
    registerApiExtensions(this.server.app, {
      db: this.database,
      preferences: this.preferences,
      projects: this.projects,
      dataDir: this.dataDir,
      // Lazy: routes are registered before `listen()`, so the port is only
      // known once the server is up. Without this getter the OpenCode MCP
      // endpoint (`/mcp`) was never written into opencode.json.
      port: () => this.server.port,
    });
  }

  start(): Promise<number> {
    return this.server.start();
  }

  async stop(): Promise<void> {
    await this.server.stop();
    this.database.close();
  }
}

function isDirectRun(): boolean {
  const entryPath = process.argv[1];
  if (!entryPath) return false;
  try {
    return import.meta.url === pathToFileURL(entryPath).href;
  } catch {
    return false;
  }
}

if (isDirectRun()) {
  const parsedPort = Number.parseInt(process.env.PORT ?? '', 10);
  const port = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 7420;
  const orchestrator = new AgenticPlatformOrchestrator({ port });
  orchestrator
    .start()
    .then((actualPort) => {
      console.log(`AGE Hub listening on http://127.0.0.1:${actualPort}`);
    })
    .catch((error) => {
      console.error('Failed to start AGE Hub:', error);
      process.exitCode = 1;
    });
}
