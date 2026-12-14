import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

export type GodotLogLevel = 'error' | 'warning' | 'info';
export type GodotStream = 'stdout' | 'stderr';

export interface GodotLogEvent {
  level: GodotLogLevel;
  message: string;
  timestamp: number;
  source: GodotStream;
}

export class LogScraper extends EventEmitter {
  private readonly events: GodotLogEvent[] = [];

  static parseLine(line: string, source: GodotStream = 'stdout'): GodotLogEvent {
    const message = line.replace(/\r$/, '');
    let level: GodotLogLevel = 'info';
    if (/SCRIPT\s+ERROR|\bERROR\b/i.test(message)) level = 'error';
    else if (/\bWARNING\b/i.test(message)) level = 'warning';
    return { level, message, timestamp: Date.now(), source };
  }

  attach(child: ChildProcess): void {
    if (child.stdout) {
      const rlOut = createInterface({ input: child.stdout });
      rlOut.on('line', line => this.feedLine(line, 'stdout'));
    }
    if (child.stderr) {
      const rlErr = createInterface({ input: child.stderr });
      rlErr.on('line', line => this.feedLine(line, 'stderr'));
    }
  }

  feedLine(line: string, source: GodotStream): GodotLogEvent {
    const event = LogScraper.parseLine(line, source);
    this.events.push(event);
    this.emit('log', event);
    return event;
  }

  feed(chunk: string, source: GodotStream): GodotLogEvent[] {
    const produced: GodotLogEvent[] = [];
    for (const line of chunk.split(/\r?\n/)) {
      if (line.length === 0) continue;
      produced.push(this.feedLine(line, source));
    }
    return produced;
  }

  getEvents(): GodotLogEvent[] {
    return [...this.events];
  }
}

export type GodotProcessStatus = 'starting' | 'running' | 'stopped' | 'crashed';

export type LogCallback = (event: GodotLogEvent) => void;

export class GodotProcess {
  private readonly child: ChildProcess;
  private readonly scraper = new LogScraper();
  private status: GodotProcessStatus = 'starting';
  private exitCodeValue: number | null = null;
  private readonly startTime = Date.now();
  private readonly logCallbacks = new Set<LogCallback>();
  readonly pid: number | undefined;

  constructor(child: ChildProcess) {
    this.child = child;
    this.pid = child.pid;
    if (child.pid !== undefined) this.status = 'running';
    child.once('spawn', () => {
      if (this.status === 'starting') this.status = 'running';
    });
    child.once('exit', code => {
      this.exitCodeValue = code ?? null;
      this.status = (code ?? -1) === 0 ? 'stopped' : 'crashed';
    });
    child.once('error', () => {
      if (this.status === 'starting') this.status = 'crashed';
    });
    this.scraper.on('log', event => {
      for (const cb of this.logCallbacks) cb(event);
    });
    this.scraper.attach(child);
  }

  is_running(): boolean {
    return (
      (this.status === 'running' || this.status === 'starting') &&
      this.child.exitCode === null &&
      this.exitCodeValue === null
    );
  }

  get_status(): GodotProcessStatus {
    return this.status;
  }

  get_pid(): number | undefined {
    return this.pid;
  }

  get_exit_code(): number | null {
    return this.exitCodeValue ?? this.child.exitCode ?? null;
  }

  get_uptime_ms(): number {
    return Date.now() - this.startTime;
  }

  get_log_events(): GodotLogEvent[] {
    return this.scraper.getEvents();
  }

  onLog(cb: LogCallback): () => void {
    this.logCallbacks.add(cb);
    return () => {
      this.logCallbacks.delete(cb);
    };
  }

  private _hardKill(pid: number): void {
    try {
      if (process.platform === 'win32') {
        spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
          stdio: 'ignore',
          windowsHide: true,
        });
      } else {
        this.child.kill('SIGKILL');
      }
    } catch {
      /* already gone */
    }
  }

  async kill(force = false): Promise<void> {
    if (!this.is_running() || this.pid === undefined) return;
    const pid = this.pid;
    await new Promise<void>(resolve => {
      let settled = false;
      let graceTimer: NodeJS.Timeout | null = null;
      const finish = (): void => {
        if (settled) return;
        settled = true;
        if (graceTimer) clearTimeout(graceTimer);
        resolve();
      };
      this.child.once('exit', finish);
      if (force) {
        this._hardKill(pid);
        setTimeout(finish, 250).unref?.();
      } else {
        try {
          if (process.platform === 'win32') {
            spawn('taskkill', ['/PID', String(pid), '/T'], {
              stdio: 'ignore',
              windowsHide: true,
            });
          } else {
            this.child.kill('SIGTERM');
          }
        } catch {
          /* already gone */
        }
        graceTimer = setTimeout(() => {
          if (!this.is_running()) {
            finish();
            return;
          }
          this._hardKill(pid);
          setTimeout(finish, 250).unref?.();
        }, 5000);
      }
      if (!this.is_running()) finish();
    });
  }
}

export type LaunchMode = 'headless_editor' | 'windowed_editor' | 'headless_game' | 'windowed_game';

export interface LauncherOptions {
  searchDirs?: string[];
  env?: NodeJS.ProcessEnv;
  bundledCandidates?: string[];
  platform?: NodeJS.Platform;
  arch?: string;
  resourcesPath?: string;
}

export interface LaunchConfig {
  mode: LaunchMode;
  projectPath: string;
  exePath?: string;
  extraArgs?: string[];
  env?: Record<string, string>;
}

export class ProcessLauncher {
  private readonly options: LauncherOptions;

  constructor(options: LauncherOptions = {}) {
    this.options = options;
  }

  static defaultSearchDirs(): string[] {
    if (process.platform === 'win32') {
      const programFiles =
        process.env['ProgramFiles'] ?? 'C:\\Program Files';
      const userProfile = process.env['USERPROFILE'] ?? '';
      const localAppData =
        process.env['LOCALAPPDATA'] ??
        path.join(userProfile, 'AppData', 'Local');
      return [programFiles, path.join(localAppData, 'Programs')];
    }
    return ['/usr/local/bin', '/usr/bin', '/opt'];
  }

  private _searchDirs(): string[] {
    return this.options.searchDirs ?? ProcessLauncher.defaultSearchDirs();
  }

  buildArgs(mode: LaunchMode, projectPath: string, extra?: string[]): string[] {
    let base: string[];
    switch (mode) {
      case 'headless_editor':
        base = ['--headless', '--editor', '--path', projectPath];
        break;
      case 'windowed_editor':
        // Full Godot editor UI: devs work normally, the bridge is still live.
        base = ['--editor', '--path', projectPath];
        break;
      case 'headless_game':
        base = ['--headless', '--path', projectPath];
        break;
      case 'windowed_game':
        base = ['--path', projectPath, '--resolution', '1280x720'];
        break;
      default:
        throw new Error(`unknown launch mode: ${String(mode)}`);
    }
    return [...base, ...(extra ?? [])];
  }

  private _isExecutableFile(candidate: string): boolean {
    try {
      return existsSync(candidate) && statSync(candidate).isFile();
    } catch {
      return false;
    }
  }

  private _findExes(dir: string, depth: number): string[] {
    if (depth > 2 || !existsSync(dir)) return [];
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return [];
    }
    const out: string[] = [];
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...this._findExes(full, depth + 1));
      else if (entry.isFile() && entry.name.toLowerCase().endsWith('.exe'))
        out.push(full);
    }
    return out;
  }

  private _prefer(exes: string[]): string[] {
    const score = (p: string): number => {
      const lower = path.basename(p).toLowerCase();
      let s = 0;
      if (lower.includes('godotage')) s += 100; // Agentic-modified build wins over vanilla
      if (lower.includes('_console')) s += 10;
      if (lower.includes('server')) s += 20;
      if (lower.includes('debug')) s += 5;
      return s;
    };
    return [...exes].sort((a, b) => score(a) - score(b) || a.localeCompare(b));
  }

  static bundledBinaryNames(
    platform: NodeJS.Platform = process.platform,
    arch: string = process.arch,
  ): string[] {
    // AGENTIC_ENGINE_MOD — prioritize HarshuBuilds/godot (GodotAGE) binaries
    // over vanilla Godot binaries on every platform.
    if (platform === 'win32') {
      return [
        'GodotAGE_v4.7.2_win64.exe',
        'GodotAGE_v4.3.1_win64.exe',
        'GodotAGE.exe',
        'Godot_v4.3-stable_win64.exe',
        'Godot.exe',
      ];
    }
    if (platform === 'darwin') {
      const macArch = arch === 'x64' ? 'x86_64' : arch;
      return [
        path.join('GodotAGE.app', 'Contents', 'MacOS', 'GodotAGE'),
        path.join('GodotAGE.app', 'Contents', 'MacOS', 'Godot'),
        'GodotAGE_v4.7.2_macos.universal',
        `GodotAGE_v4.7.2_macos.${macArch}`,
        'GodotAGE_v4.3.1_macos.universal',
        'GodotAGE',
        path.join('Godot.app', 'Contents', 'MacOS', 'Godot'),
        'Godot_v4.3-stable_macos.universal',
        'Godot',
      ];
    }
    const linuxArch = arch === 'x64' ? 'x86_64' : arch;
    const candidates = [
      `GodotAGE_v4.7.2_linux.${linuxArch}`,
      'GodotAGE_v4.7.2_linux.x86_64',
      `GodotAGE_v4.3.1_linux.${linuxArch}`,
      'GodotAGE_v4.3.1_linux.x86_64',
      `GodotAGE_linux.${linuxArch}`,
      'GodotAGE',
      `Godot_v4.3-stable_linux.${linuxArch}`,
      'Godot_v4.3-stable_linux.x86_64',
      'Godot',
    ];
    return [...new Set(candidates)];
  }

  private _bundledCandidates(): string[] {
    if (this.options.bundledCandidates !== undefined) return this.options.bundledCandidates;
    const names = ProcessLauncher.bundledBinaryNames(
      this.options.platform ?? process.platform,
      this.options.arch ?? process.arch,
    );
    const dirs: string[] = [];
    // Packaged Electron: process.resourcesPath/godot/
    const packaged =
      this.options.resourcesPath ??
      (process as unknown as { resourcesPath?: string }).resourcesPath;
    if (packaged) {
      dirs.push(path.join(packaged, 'godot'));
    }
    // Dev layout: core_platform/resources/godot/ relative to this file (dist/src/bridge)
    try {
      const here = path.dirname(fileURLToPath(import.meta.url));
      dirs.push(path.join(here, '../../../resources/godot'));
      dirs.push(path.join(here, '../../../../core_platform/resources/godot'));
    } catch { /* ignore */ }
    // Fallback: cwd-relative
    dirs.push(path.resolve('core_platform/resources/godot'));
    dirs.push(path.resolve('resources/godot'));

    const out: string[] = [];
    for (const dir of dirs) {
      for (const name of names) {
        out.push(path.join(dir, name));
      }
    }
    return out;
  }

  private _scanForExe(): string | null {
    for (const dir of this._searchDirs()) {
      if (!existsSync(dir)) continue;
      let entries: string[];
      try {
        entries = readdirSync(dir);
      } catch {
        continue;
      }
      const godotDirs = entries
        .filter(name => /godot/i.test(name))
        .map(name => path.join(dir, name));
      for (const godotDir of godotDirs) {
        const exes = this._prefer(this._findExes(godotDir, 0));
        if (exes.length > 0) return exes[0]!;
      }
    }
    return null;
  }

  resolveExecutable(configuredPath?: string): string {
    const env = this.options.env ?? process.env;
    const checked: string[] = [];
    const envPath = env['GODOT_BIN_PATH'];
    if (envPath) checked.push(envPath);
    if (configuredPath) checked.push(configuredPath);
    // AGENTIC_ENGINE_MOD — bundled Godot shipped inside AGE app (one-place experience)
    checked.push(...this._bundledCandidates());
    for (const candidate of checked) {
      if (this._isExecutableFile(candidate)) return path.resolve(candidate);
    }
    const scanned = this._scanForExe();
    if (scanned) return scanned;
    throw new Error(
      `No Godot executable found. Set the GODOT_BIN_PATH environment variable or pass exePath pointing to the Godot editor binary. Checked env/config paths: ${
        checked.length > 0 ? checked.join(', ') : '(none set)'
      }. Scanned install locations: ${this._searchDirs().join(', ')}.`
    );
  }

  launch(config: LaunchConfig): GodotProcess {
    const exe = this.resolveExecutable(config.exePath);
    const args = [
      ...this.buildArgs(config.mode, config.projectPath),
      ...(config.extraArgs ?? []),
    ];
    const child = spawn(exe, args, {
      cwd: config.projectPath,
      env: { ...process.env, ...(config.env ?? {}) },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    return new GodotProcess(child);
  }
}
