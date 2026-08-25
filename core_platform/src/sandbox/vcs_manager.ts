import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const GIT_CONFIG_ARGS = ['-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false'];
const STAGE_ARGS = ['add', '-A', '-f', '--', '.', ':(exclude).agentic_engine_vcs'];

export interface CheckpointInfo {
  hash: string;
  subject: string;
  date: string;
}

export class VCSManager {
  readonly projectRoot: string;
  readonly gitDir: string;

  private baseBranch: string | null = null;
  private txBranch: string | null = null;

  constructor(projectRoot: string) {
    this.projectRoot = path.resolve(projectRoot);
    this.gitDir = path.join(this.projectRoot, '.agentic_engine_vcs');
  }

  private gitEnv(): NodeJS.ProcessEnv {
    return {
      ...process.env,
      GIT_DIR: this.gitDir,
      GIT_WORK_TREE: this.projectRoot,
      GIT_AUTHOR_NAME: 'AGE Bot',
      GIT_AUTHOR_EMAIL: 'age@localhost',
      GIT_COMMITTER_NAME: 'AGE Bot',
      GIT_COMMITTER_EMAIL: 'age@localhost',
    };
  }

  private async execGit(...args: string[]): Promise<string> {
    try {
      const { stdout } = await execFileAsync('git', [...GIT_CONFIG_ARGS, ...args], {
        cwd: this.projectRoot,
        env: this.gitEnv(),
        windowsHide: true,
        maxBuffer: 64 * 1024 * 1024,
      });
      return stdout.trim();
    } catch (error) {
      const err = error as { stderr?: string; stdout?: string; message?: string };
      const detail = (err.stderr || err.stdout || err.message || 'unknown git error').trim();
      throw new Error(`git ${args.join(' ')} failed: ${detail}`);
    }
  }

  async init(): Promise<void> {
    await fsp.mkdir(this.projectRoot, { recursive: true });
    await fsp.mkdir(this.gitDir, { recursive: true });
    if (!existsSync(path.join(this.gitDir, 'HEAD'))) {
      await this.execGit('init', '--quiet', this.gitDir);
    }
    const excludePath = path.join(this.gitDir, 'info', 'exclude');
    await fsp.mkdir(path.dirname(excludePath), { recursive: true });
    await fsp.writeFile(excludePath, '*\n!.gitignore\n', 'utf8');
  }

  async createCheckpoint(label: string): Promise<string> {
    await this.execGit(...STAGE_ARGS);
    await this.execGit('commit', '-m', `Auto-Checkpoint: ${label}`, '--allow-empty');
    return this.execGit('rev-parse', 'HEAD');
  }

  async restoreCheckpoint(hash: string): Promise<void> {
    await this.assertCommitExists(hash);
    await this.execGit('reset', '--hard', hash);
    await this.execGit('clean', '-fd');
  }

  private async assertCommitExists(hash: string): Promise<void> {
    try {
      await this.execGit('rev-parse', '--verify', '--quiet', `${hash}^{commit}`);
    } catch {
      throw new Error(`Unknown checkpoint hash: ${hash}`);
    }
  }

  async listCheckpoints(): Promise<CheckpointInfo[]> {
    let out: string;
    try {
      out = await this.execGit('log', '--format=%H|%s|%cI', '--reverse');
    } catch (error) {
      if (/does not have any commits yet|bad revision/i.test(String(error))) {
        return [];
      }
      throw error;
    }
    return out
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => {
        const first = line.indexOf('|');
        const second = line.indexOf('|', first + 1);
        return {
          hash: line.slice(0, first),
          subject: line.slice(first + 1, second),
          date: line.slice(second + 1),
        };
      })
      .reverse();
  }

  async beginTransaction(): Promise<string> {
    if (this.txBranch) {
      throw new Error(`Transaction already in progress: ${this.txBranch}`);
    }
    this.baseBranch = await this.detectBaseBranch();
    const branch = `agent_tx_${Date.now()}`;
    await this.execGit('checkout', '-b', branch);
    this.txBranch = branch;
    return branch;
  }

  private async detectBaseBranch(): Promise<string> {
    for (const candidate of ['main', 'master']) {
      try {
        await this.execGit('show-ref', '--verify', '--quiet', `refs/heads/${candidate}`);
        return candidate;
      } catch {
        continue;
      }
    }
    throw new Error('Base branch not found: expected main or master');
  }

  private requireTransaction(): { tx: string; base: string } {
    if (!this.txBranch || !this.baseBranch) {
      throw new Error('No active transaction: call beginTransaction first');
    }
    return { tx: this.txBranch, base: this.baseBranch };
  }

  async commitMicro(label: string): Promise<string> {
    await this.execGit(...STAGE_ARGS);
    await this.execGit('commit', '-m', label, '--allow-empty');
    return this.execGit('rev-parse', 'HEAD');
  }

  async approveTransaction(): Promise<string> {
    const { tx, base } = this.requireTransaction();
    await this.execGit('checkout', base);
    await this.execGit('merge', '--squash', tx);
    await this.execGit('commit', '-m', 'Agent transaction approved', '--allow-empty');
    await this.execGit('branch', '-D', tx);
    this.txBranch = null;
    this.baseBranch = null;
    return this.execGit('rev-parse', 'HEAD');
  }

  async rejectTransaction(): Promise<void> {
    const { tx, base } = this.requireTransaction();
    await this.execGit('checkout', base);
    await this.execGit('branch', '-D', tx);
    this.txBranch = null;
    this.baseBranch = null;
  }

  async revertCommit(hash: string): Promise<void> {
    await this.assertCommitExists(hash);
    await this.execGit('revert', '--no-edit', hash);
  }

  async resetHard(hash: string): Promise<void> {
    await this.assertCommitExists(hash);
    await this.execGit('reset', '--hard', hash);
    await this.execGit('clean', '-fd');
  }

  async currentBranch(): Promise<string> {
    return this.execGit('rev-parse', '--abbrev-ref', 'HEAD');
  }

  async headHash(): Promise<string> {
    return this.execGit('rev-parse', 'HEAD');
  }

  async raw(...args: string[]): Promise<string> {
    return this.execGit(...args);
  }
}
