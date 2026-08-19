/**
 * Desktop Process Manager
 * Manages the lifecycle of child processes: Godot Engine, OpenCode/VSCode, and Python AI Services.
 */

import { spawn, ChildProcess } from "node:child_process";
import { ManagedProcess, ProcessSpawnOptions } from "./types.js";

export class ProcessManager {
  private processes: Map<string, { process: ChildProcess; managed: ManagedProcess }> = new Map();

  /**
   * Launch and track a child process.
   */
  public launchProcess(name: string, options: ProcessSpawnOptions): ManagedProcess {
    if (this.processes.has(name) && this.processes.get(name)?.managed.isRunning) {
      throw new Error(`Process '${name}' is already running with PID ${this.processes.get(name)?.managed.pid}`);
    }

    const child = spawn(options.executablePath, options.args ?? [], {
      cwd: options.cwd,
      env: { ...process.env, ...options.env },
      detached: options.detached ?? false,
      stdio: ["pipe", "pipe", "pipe"],
    });

    const managed: ManagedProcess = {
      name,
      pid: child.pid,
      isRunning: true,
      startTime: new Date(),
      stop: async () => {
        return new Promise<void>((resolve) => {
          if (!child.killed && child.pid) {
            child.kill("SIGTERM");
            setTimeout(() => {
              if (!child.killed) {
                child.kill("SIGKILL");
              }
              managed.isRunning = false;
              resolve();
            }, 2000);
          } else {
            managed.isRunning = false;
            resolve();
          }
        });
      },
    };

    child.on("exit", (code, signal) => {
      managed.isRunning = false;
      console.log(`[ProcessManager] Process '${name}' exited with code ${code}, signal ${signal}`);
    });

    child.on("error", (err) => {
      console.error(`[ProcessManager] Process '${name}' error:`, err);
    });

    this.processes.set(name, { process: child, managed });
    return managed;
  }

  /**
   * Retrieve a managed process by name.
   */
  public getProcess(name: string): ManagedProcess | undefined {
    return this.processes.get(name)?.managed;
  }

  /**
   * Stop all active managed processes gracefully.
   */
  public async stopAll(): Promise<void> {
    const promises: Promise<void>[] = [];
    for (const [, entry] of this.processes) {
      if (entry.managed.isRunning) {
        promises.push(entry.managed.stop());
      }
    }
    await Promise.all(promises);
    this.processes.clear();
  }
}
