import { spawn, execFile, type ChildProcess, type SpawnOptions } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Express, Request, Response } from 'express';

export interface OpenCodeStatusResult {
  installed: boolean;
  bin_path: string | null;
  running: boolean;
  healthy: boolean;
  port: number;
  pid: number | null;
  uptime_ms: number;
  logs: string[];
  restarts: number;
  hint: string | null;
}

export interface OpenCodeRunResult {
  ok: boolean;
  output: string;
  exit_code: number | null;
}

export interface OpenCodeStartResult {
  ok: boolean;
  pid?: number | null;
  error?: string;
  hint?: string;
}

export interface OpenCodeDaemonOptions {
  env?: NodeJS.ProcessEnv;
  roots?: string[];
  resourcesPath?: string;
  fallbackConfigDir?: string;
  writeFile?: (filePath: string, data: string) => void;
  pathProbe?: (name: string) => Promise<string | null>;
}

const OPENCODE_PORT = 7431;
const LOG_LIMIT = 300;
const HEALTH_POLL_MS = 1000;
const HEALTH_TIMEOUT_MS = 60000;
const MAX_AUTO_RESTARTS = 3;
const RUN_TIMEOUT_MS = 120000;
const RUN_OUTPUT_LIMIT = 200000;

const FORK_SUBDIRS = [
  path.join('ide', 'packages', 'opencode', 'bin'),
  path.join('mods', 'opencode', 'packages', 'opencode', 'bin'),
];

// Bundled fork binary: dev → core_platform/resources/opencode/, packaged →
// process.resourcesPath/opencode/ (electron-builder extraResources, see
// electron-builder.yml). The compiled single-binary exe from the fork's
// dist/opencode-windows-x64/bin lands here.
const BUNDLED_SUBDIRS = [path.join('resources', 'opencode')];

type FetchLike = (url: string) => Promise<{ status: number }>;

const fetchImpl: FetchLike | undefined = (globalThis as { fetch?: FetchLike }).fetch;

function toMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function quoteForCmd(arg: string): string {
  return `"${arg.replace(/"/g, '""')}"`;
}

function parseArgs(spec: string): string[] {
  return spec.split(/\s+/).filter((part) => part.length > 0);
}

function rootsToProbe(): string[] {
  const roots: string[] = [];
  const cwd = process.cwd();
  roots.push(cwd, path.dirname(cwd));
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    roots.push(
      path.resolve(here, '../../../'), // dist/src/opencode -> core_platform
      path.resolve(here, '../../../../') // dist/src/opencode -> repo root
    );
  } catch {
    /* ignore */
  }
  return [...new Set(roots)];
}

export class OpenCodeDaemonManager {
  private child: ChildProcess | null = null;
  private healthy = false;
  private startedAt: number | null = null;
  private restarts = 0;
  private stopping = false;
  private healthTimer: NodeJS.Timeout | null = null;
  private healthDeadline = 0;
  private readonly logs: string[] = [];
  private pathProbeCache: { value: string | null; at: number } | null = null;
  private readonly options: OpenCodeDaemonOptions;

  constructor(options: OpenCodeDaemonOptions = {}) {
    this.options = options;
  }

  /* ------------------------------ binary lookup ----------------------------- */

  private probePath(name: string): Promise<string | null> {
    if (this.options.pathProbe) {
      return this.options.pathProbe(name);
    }
    const cached = this.pathProbeCache;
    if (cached && Date.now() - cached.at < 30000) {
      return Promise.resolve(cached.value ? cached.value : null);
    }
    const command = process.platform === 'win32' ? 'where' : 'which';
    return new Promise((resolve) => {
      execFile(command, [name], { windowsHide: true, timeout: 5000 }, (err, stdout) => {
        const value = err
          ? null
          : (String(stdout).split(/\r?\n/).find((line) => line.trim().length > 0)?.trim() ?? null);
        this.pathProbeCache = { value, at: Date.now() };
        resolve(value);
      });
    });
  }

  private fileCandidates(): string[] {
    const baseNames = ['opencode', 'opencode.exe', 'opencode.cmd'];
    const out: string[] = [];
    const env = this.options.env ?? process.env;
    const envBin = env.AGE_OPENCODE_BIN;
    if (envBin && envBin.trim().length > 0) {
      out.push(envBin.trim());
      if (!path.extname(envBin)) {
        out.push(`${envBin.trim()}.exe`, `${envBin.trim()}.cmd`);
      }
    }
    // Packaged Electron: process.resourcesPath/opencode/
    const packaged =
      this.options.resourcesPath !== undefined
        ? this.options.resourcesPath
        : (process as unknown as { resourcesPath?: string }).resourcesPath;
    if (packaged) {
      for (const name of baseNames) out.push(path.join(packaged, 'opencode', name));
    }
    const roots = this.options.roots ?? rootsToProbe();
    for (const root of roots) {
      for (const dir of BUNDLED_SUBDIRS) {
        for (const name of baseNames) out.push(path.join(root, dir, name));
      }
      for (const dir of FORK_SUBDIRS) {
        for (const name of baseNames) out.push(path.join(root, dir, name));
      }
    }
    return [...new Set(out)];
  }

  async resolveBinary(): Promise<string | null> {
    for (const candidate of this.fileCandidates()) {
      try {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
      } catch {
        /* keep probing */
      }
    }
    return this.probePath('opencode');
  }

  private forkDirFor(bin: string): string {
    const parent = path.dirname(bin);
    if (path.basename(parent).toLowerCase() === 'bin') return path.dirname(parent);
    return parent;
  }

  private isNodeScript(bin: string): boolean {
    if (path.extname(bin) !== '') return false;
    try {
      const fd = fs.openSync(bin, 'r');
      try {
        const buf = Buffer.alloc(2);
        const read = fs.readSync(fd, buf, 0, 2, 0);
        return !(read >= 2 && buf.toString('ascii', 0, 2) === 'MZ');
      } finally {
        fs.closeSync(fd);
      }
    } catch {
      return true; // unreadable bare file: most likely a node script
    }
  }

  private spawnCli(bin: string, args: string[], options: SpawnOptions): ChildProcess {
    const ext = path.extname(bin).toLowerCase();
    if (ext === '.cmd' || ext === '.bat') {
      return spawn('cmd.exe', ['/d', '/s', '/c', `"${bin} ${args.map(quoteForCmd).join(' ')}"`], {
        windowsVerbatimArguments: true,
        ...options,
      });
    }
    if (this.isNodeScript(bin)) {
      return spawn(process.execPath, [bin, ...args], options);
    }
    return spawn(bin, args, options);
  }

  /* --------------------------------- logging -------------------------------- */

  private pushLog(line: string, stream: string): void {
    for (const part of line.split(/\r?\n/)) {
      if (part.length === 0) continue;
      this.logs.push(`[${stream}] ${part}`);
      if (this.logs.length > LOG_LIMIT) this.logs.splice(0, this.logs.length - LOG_LIMIT);
    }
  }

  /* ---------------------------------- health -------------------------------- */

  private async ping(): Promise<boolean> {
    if (!fetchImpl) return false;
    try {
      const res = await fetchImpl(`http://127.0.0.1:${OPENCODE_PORT}/`);
      return res.status > 0; // any HTTP response counts as healthy
    } catch {
      return false;
    }
  }

  private startHealthPolling(): void {
    this.stopHealthPolling();
    this.healthDeadline = Date.now() + HEALTH_TIMEOUT_MS;
    this.healthTimer = setInterval(() => {
      void this.ping().then((ok) => {
        if (ok) {
          this.healthy = true;
          this.stopHealthPolling();
          return;
        }
        if (Date.now() > this.healthDeadline) this.stopHealthPolling();
      });
    }, HEALTH_POLL_MS);
    this.healthTimer.unref?.();
  }

  private stopHealthPolling(): void {
    if (this.healthTimer) {
      clearInterval(this.healthTimer);
      this.healthTimer = null;
    }
  }

  /* ----------------------------- lifecycle control --------------------------- */

  /**
   * Write opencode.json with the age-godot MCP endpoint into `dir`.
   * Preserves any existing fields in opencode.json.
   */
  private writeConfigFile(dir: string, url: string): string {
    const configPath = path.join(dir, 'opencode.json');
    let config: Record<string, unknown> = {};
    try {
      config = JSON.parse(fs.readFileSync(configPath, 'utf8')) as Record<string, unknown>;
    } catch {
      /* no existing config */
    }
    const mcp = { ...(config['mcp'] as Record<string, unknown> | undefined) };
    mcp['age-godot'] = { type: 'remote', url, enabled: true, oauth: false, timeout: 20000 };
    config['mcp'] = mcp;
    fs.mkdirSync(dir, { recursive: true });
    const serialized = JSON.stringify(config, null, 2);
    if (this.options.writeFile) {
      this.options.writeFile(configPath, serialized);
    } else {
      fs.writeFileSync(configPath, serialized, 'utf8');
    }
    return configPath;
  }

  /**
   * AGE Godot MCP endpoint (resolved lazily at spawn time — the engine HTTP
   * port is known by then). Written into the daemon cwd as opencode.json,
   * falling back to a writable directory when cwd is read-only (e.g. a
   * packaged Electron resources/opencode folder).
   */
  mcpUrl: (() => string | null) | null = null;

  writeMcpConfig(cwd: string): { configPath: string; usedFallback: boolean } | null {
    const url = this.mcpUrl?.();
    if (!url) return null;
    try {
      const configPath = this.writeConfigFile(cwd, url);
      this.pushLog(`mcp: wrote ${url} -> ${configPath}`, 'sys');
      return { configPath, usedFallback: false };
    } catch (err) {
      this.pushLog(
        `mcp: cwd config write failed (${toMessage(err)}), trying fallback`,
        'sys'
      );
      const fallbackDir =
        this.options.fallbackConfigDir ?? path.join(os.tmpdir(), 'age-opencode');
      try {
        const configPath = this.writeConfigFile(fallbackDir, url);
        this.pushLog(`mcp: wrote fallback ${url} -> ${configPath}`, 'sys');
        return { configPath, usedFallback: true };
      } catch (fallbackErr) {
        this.pushLog(`mcp: config write failed: ${toMessage(fallbackErr)}`, 'err');
        return null;
      }
    }
  }

  private buildSpawnEnv(cwd: string): NodeJS.ProcessEnv {
    const baseEnv = { ...(this.options.env ?? process.env) };
    const written = this.writeMcpConfig(cwd);
    if (written?.usedFallback && !baseEnv.OPENCODE_CONFIG) {
      baseEnv.OPENCODE_CONFIG = written.configPath;
    }
    return baseEnv;
  }

  private spawnDaemon(bin: string): void {
    const envSource = this.options.env ?? process.env;
    const argsSpec = envSource.AGE_OPENCODE_ARGS?.trim();
    const args =
      argsSpec && argsSpec.length > 0
        ? parseArgs(argsSpec)
        : ['serve', '--port', String(OPENCODE_PORT), '--hostname', '127.0.0.1'];
    const cwd = this.forkDirFor(bin);
    const env = this.buildSpawnEnv(cwd);
    const child = this.spawnCli(bin, args, {
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.child = child;
    this.startedAt = Date.now();
    this.healthy = false;
    if (child.stdout) {
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => this.pushLog(chunk, 'out'));
    }
    if (child.stderr) {
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (chunk: string) => this.pushLog(chunk, 'err'));
    }
    child.on('error', (err) => {
      this.pushLog(`spawn error: ${err.message}`, 'sys');
    });
    child.on('exit', (code, signal) => {
      this.pushLog(`daemon exited (code=${code ?? 'null'}, signal=${signal ?? 'null'})`, 'sys');
      this.healthy = false;
      this.stopHealthPolling();
      if (this.child === child) this.child = null;
      if (this.stopping || this.restarts >= MAX_AUTO_RESTARTS) return;
      // Auto-restart on unexpected exit (bounded).
      this.restarts += 1;
      setTimeout(() => {
        if (this.stopping || this.child) return;
        this.pushLog(`auto-restart ${this.restarts}/${MAX_AUTO_RESTARTS}`, 'sys');
        this.spawnDaemon(bin);
      }, 1500).unref?.();
    });
    this.startHealthPolling();
  }

  async start(): Promise<OpenCodeStartResult> {
    if (this.isRunning()) return { ok: true, pid: this.pid() };
    this.stopping = false;
    this.restarts = 0;
    const bin = await this.resolveBinary();
    if (!bin) {
      return {
        ok: false,
        error: 'OpenCode CLI not found',
        hint: 'Set AGE_OPENCODE_BIN to the forked opencode binary, or drop the fork build at ide/packages/opencode/bin/opencode.',
      };
    }
    this.spawnDaemon(bin);
    return { ok: true, pid: this.pid() };
  }

  async stop(): Promise<{ ok: boolean }> {
    this.stopping = true;
    this.stopHealthPolling();
    this.healthy = false;
    const child = this.child;
    this.child = null;
    if (!child || child.exitCode !== null) {
      this.stopping = false;
      return { ok: true };
    }
    await new Promise<void>((resolve) => {
      const finish = (): void => {
        resolve();
      };
      child.once('exit', finish);
      try {
        if (process.platform === 'win32' && child.pid !== undefined) {
          spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
            stdio: 'ignore',
            windowsHide: true,
          });
        } else {
          child.kill('SIGTERM');
        }
      } catch {
        /* already gone */
      }
      setTimeout(() => {
        try {
          if (child.exitCode === null) child.kill('SIGKILL');
        } catch {
          /* already gone */
        }
        finish();
      }, 2000).unref?.();
    });
    this.stopping = false;
    return { ok: true };
  }

  isRunning(): boolean {
    return this.child !== null && this.child.exitCode === null;
  }

  private pid(): number | null {
    return this.child?.pid ?? null;
  }

  async status(): Promise<OpenCodeStatusResult> {
    const bin = await this.resolveBinary();
    return {
      installed: bin !== null,
      bin_path: bin,
      running: this.isRunning(),
      healthy: this.healthy,
      port: OPENCODE_PORT,
      pid: this.pid(),
      uptime_ms: this.isRunning() && this.startedAt ? Date.now() - this.startedAt : 0,
      logs: this.logs.slice(-100),
      restarts: this.restarts,
      hint:
        bin === null
          ? 'Forked OpenCode CLI not found. Set AGE_OPENCODE_BIN or place a build at ide/packages/opencode/bin/opencode.'
          : null,
    };
  }

  /* --------------------------------- run mode -------------------------------- */

  async runPrompt(prompt: string, cwd?: string): Promise<OpenCodeRunResult> {
    const bin = await this.resolveBinary();
    if (!bin) {
      return {
        ok: false,
        output:
          'OpenCode CLI not found. Set AGE_OPENCODE_BIN or place a build at ide/packages/opencode/bin/opencode.',
        exit_code: null,
      };
    }
    const trimmed = prompt.trim();
    const workdir = cwd && cwd.trim().length > 0 ? cwd.trim() : this.forkDirFor(bin);
    const env = this.buildSpawnEnv(workdir);
    return new Promise<OpenCodeRunResult>((resolve) => {
      let output = '';
      let settled = false;
      const child = this.spawnCli(
        bin,
        ['run', trimmed],
        {
          cwd: workdir,
          env,
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
        }
      );
      const collect = (chunk: string): void => {
        if (output.length < RUN_OUTPUT_LIMIT) output += chunk;
      };
      if (child.stdout) {
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', collect);
      }
      if (child.stderr) {
        child.stderr.setEncoding('utf8');
        child.stderr.on('data', collect);
      }
      const finish = (exitCode: number | null): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ ok: exitCode === 0, output, exit_code: exitCode });
      };
      const timer = setTimeout(() => {
        try {
          if (process.platform === 'win32' && child.pid !== undefined) {
            spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
              stdio: 'ignore',
              windowsHide: true,
            });
          } else {
            child.kill('SIGKILL');
          }
        } catch {
          /* already gone */
        }
        finish(null);
      }, RUN_TIMEOUT_MS);
      timer.unref?.();
      child.on('error', (err) => {
        output += `\n[spawn error] ${err.message}`;
        finish(-1);
      });
      child.on('exit', (code) => finish(code ?? null));
    });
  }
}

/** Registers the /api/opencode HTTP surface (daemon status/start/stop/run). */
export function registerOpenCodeRoutes(
  app: Express,
  deps: { mcpUrl?: () => string | null } = {},
): void {
  const daemon = new OpenCodeDaemonManager();
  daemon.mcpUrl = deps.mcpUrl ?? null;

  app.get('/api/opencode/status', async (_req: Request, res: Response) => {
    try {
      res.json(await daemon.status());
    } catch (err) {
      res.status(500).json({ error: toMessage(err) });
    }
  });

  app.post('/api/opencode/start', async (_req: Request, res: Response) => {
    try {
      res.json(await daemon.start());
    } catch (err) {
      res.json({ ok: false, error: toMessage(err) });
    }
  });

  app.post('/api/opencode/stop', async (_req: Request, res: Response) => {
    try {
      res.json(await daemon.stop());
    } catch (err) {
      res.json({ ok: false, error: toMessage(err) });
    }
  });

  app.post('/api/opencode/run', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const prompt = typeof body.prompt === 'string' ? body.prompt : '';
    if (prompt.trim().length === 0) {
      res.status(400).json({ error: 'prompt is required' });
      return;
    }
    try {
      res.json(await daemon.runPrompt(prompt));
    } catch (err) {
      res.json({ ok: false, output: toMessage(err), exit_code: null });
    }
  });
}
