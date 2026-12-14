import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_CRITICAL_FILES,
  DEFAULT_UNSAFE_PATTERNS,
  loadPolicy,
  reviewAction,
  isCriticalPath,
} from '../src/security/autonomy_policy.js';
import { FileConflictTracker, lineDiff, tryAutoMerge } from '../src/security/conflict_tracker.js';
import { TaskCancellationManager } from '../src/security/cancellation.js';
import {
  BLOCKED_HOSTS,
  enforcePrivacy,
  PrivacyViolationError,
  scrubDeep,
  TelemetryAuditLog,
} from '../src/security/privacy.js';

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'age-security-'));
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('autonomy_policy cascade', () => {
  it('resolves precedence role > project > global per field', () => {
    const policy = loadPolicy({
      global: { mode: 'assisted', critical_files: ['global.txt'], unsafe_patterns: ['global-pattern'] },
      project: { mode: 'balanced', critical_files: ['project.txt'] },
      role: { mode: 'autonomous', critical_files: ['role.txt'] },
    });
    expect(policy.mode).toBe('autonomous');
    expect(policy.criticalFiles).toEqual(['role.txt']);
    expect(policy.unsafePatterns).toHaveLength(1);
    expect(policy.unsafePatterns[0].source).toBe('global-pattern');
  });

  it('falls back through layers and to defaults', () => {
    const partial = loadPolicy({
      global: { mode: 'assisted' },
      role: { unsafe_patterns: ['foo\\s+bar'] },
    });
    expect(partial.mode).toBe('assisted');
    expect(partial.criticalFiles).toEqual(DEFAULT_CRITICAL_FILES);
    expect(partial.unsafePatterns).toHaveLength(1);
    expect(partial.unsafePatterns[0].test('foo   bar')).toBe(true);

    const defaults = loadPolicy({});
    expect(defaults.mode).toBe('balanced');
    expect(defaults.criticalFiles).toContain('package.json');
    expect(defaults.criticalFiles).toContain('.github/workflows/**');
    expect(defaults.unsafePatterns).toEqual(DEFAULT_UNSAFE_PATTERNS);
  });
});

describe('reviewAction', () => {
  it('assisted mode requires approval for every write/exec tool but not read-only tools', () => {
    const policy = loadPolicy({ role: { mode: 'assisted' } });
    // Real registry ids must be recognised: this is the bug the audit found
    // (`write_file`/`run_command` never matched the actual tool ids).
    for (const toolId of ['fs_write_file', 'fs_delete', 'command_run', 'custom_tool_register', 'asset_download_url']) {
      const decision = reviewAction(policy, { toolId });
      expect(decision.allowed).toBe(true);
      expect(decision.needsApproval).toBe(true);
    }
    expect(reviewAction(policy, { toolId: 'fs_read_file' }).needsApproval).toBe(false);
    expect(reviewAction(policy, { toolId: 'web_fetch_url' }).needsApproval).toBe(false);
  });

  it('balanced mode flags critical file writes and unsafe commands only', () => {
    const policy = loadPolicy({ role: { mode: 'balanced' } });
    expect(reviewAction(policy, { toolId: 'fs_write_file', targetPath: '/repo/package.json' }).needsApproval).toBe(true);
    expect(reviewAction(policy, { toolId: 'command_run', command: 'npm install left-pad' }).needsApproval).toBe(true);
    expect(reviewAction(policy, { toolId: 'command_run', command: 'git push --force origin main' }).needsApproval).toBe(true);
    expect(reviewAction(policy, { toolId: 'fs_write_file', targetPath: '/repo/src/app.ts' }).needsApproval).toBe(false);
    expect(reviewAction(policy, { toolId: 'command_run', command: 'npm run test' }).needsApproval).toBe(false);
    expect(reviewAction(policy, { toolId: 'fs_read_file', targetPath: '/repo/.env' }).needsApproval).toBe(false);
  });

  it('autonomous mode skips approvals but still blocks destructive commands', () => {
    const policy = loadPolicy({ role: { mode: 'autonomous' } });
    const benign = reviewAction(policy, { toolId: 'fs_write_file', targetPath: '/repo/src/app.ts' });
    expect(benign.allowed).toBe(true);
    expect(benign.needsApproval).toBe(false);
    expect(reviewAction(policy, { toolId: 'fs_write_file', targetPath: '/repo/.env' }).allowed).toBe(true);

    const destructive = reviewAction(policy, { toolId: 'command_run', command: 'rm -rf /' });
    expect(destructive.allowed).toBe(false);
    expect(destructive.needsApproval).toBe(false);
    expect(destructive.reason).toMatch(/blocked even in autonomous mode/);
  });

  it('isCriticalPath matches plain basenames and ** globs', () => {
    expect(isCriticalPath(DEFAULT_CRITICAL_FILES, '/repo/package.json')).toBe(true);
    expect(isCriticalPath(DEFAULT_CRITICAL_FILES, 'C:\\repo\\.github\\workflows\\ci.yml')).toBe(true);
    expect(isCriticalPath(DEFAULT_CRITICAL_FILES, '.github/workflows/deploy/nested.yml')).toBe(true);
    expect(isCriticalPath(DEFAULT_CRITICAL_FILES, '/repo/src/app.ts')).toBe(false);
    expect(isCriticalPath(['logs/*.txt'], '/repo/logs/run.txt')).toBe(true);
    expect(isCriticalPath(['logs/*.txt'], '/repo/logs/nested/run.txt')).toBe(false);
  });
});

describe('FileConflictTracker', () => {
  it('detects external modification between trackRead and write', () => {
    const file = path.join(tmpDir, 'app.txt');
    fs.writeFileSync(file, 'alpha\nbeta\ngamma\n');
    const tracker = new FileConflictTracker();
    tracker.trackRead('t1', file, 'alpha\nbeta\ngamma\n');

    fs.writeFileSync(file, 'alpha\nBETA!\ngamma\nextra\n');
    const result = tracker.checkBeforeWrite('t1', file, 'alpha\nbeta\ngamma\nedited-by-agent\n');
    expect(result.conflict).toBe(true);
    expect(result.currentDiskContent).toContain('BETA!');

    const diff = lineDiff('alpha\nbeta\ngamma\n', result.currentDiskContent ?? '');
    expect(diff.length).toBeGreaterThan(0);
    expect(diff).toContain('@@');

    tracker.trackRead('t1', file, 'alpha\nBETA!\ngamma\nextra\n');
    expect(tracker.checkBeforeWrite('t1', file, 'anything').conflict).toBe(false);
  });

  it('returns no conflict for untracked paths or untouched files', () => {
    const file = path.join(tmpDir, 'untouched.txt');
    fs.writeFileSync(file, 'same\n');
    const tracker = new FileConflictTracker();
    expect(tracker.checkBeforeWrite('tx', file, 'x').conflict).toBe(false);
    tracker.trackRead('tx', file, 'same\n');
    expect(tracker.checkBeforeWrite('tx', file, 'next').conflict).toBe(false);
  });

  it('tryAutoMerge merges disjoint edits and rejects overlapping ones', () => {
    const base = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'].join('\n');
    const theirs = base.replace('one', 'one-theirs');
    const mine = base.replace('eight', 'eight-mine');

    const merged = tryAutoMerge(theirs, mine, base);
    expect(merged).not.toBeNull();
    expect(merged).toContain('one-theirs');
    expect(merged).toContain('eight-mine');
    expect(merged).toContain('four\nfive\nsix\nseven');
    expect(merged?.split('\n')).toHaveLength(10);

    expect(tryAutoMerge(base.replace('three', 'X'), base.replace('three', 'Y'), base)).toBeNull();
  });
});

describe('TaskCancellationManager', () => {
  it('kills registered child processes on cancel', async () => {
    const manager = new TaskCancellationManager();
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    manager.register('task-kill', [child]);
    const summary = await manager.cancel('task-kill');
    expect(summary.killed).toBeGreaterThanOrEqual(1);
    expect(child.exitCode !== null || child.signalCode !== null).toBe(true);
    await manager.cancel('unknown-task');
  }, 10000);

  it('snapshots files before write and rollback restores overwritten content', () => {
    const root = tmpDir;
    const sub = path.join(root, 'sub');
    fs.mkdirSync(sub, { recursive: true });
    const plain = path.join(root, 'hello.txt');
    const nested = path.join(sub, 'data.txt');
    fs.writeFileSync(plain, 'version-1');
    fs.writeFileSync(nested, 'nested-1');

    const manager = new TaskCancellationManager();
    const count = manager.snapshotBefore('task-snap', root, [plain, nested, path.join(root, 'missing.txt')]);
    expect(count).toBe(2);

    fs.writeFileSync(plain, 'version-2-overwritten');
    fs.rmSync(nested);

    const restored = manager.rollback('task-snap', root);
    expect(restored).toBe(2);
    expect(fs.readFileSync(plain, 'utf8')).toBe('version-1');
    expect(fs.readFileSync(nested, 'utf8')).toBe('nested-1');
    expect(fs.existsSync(path.join(root, '.agentic_snapshots', 'task-snap'))).toBe(false);
  });

  it('cleans up temp files ignoring missing ones and finalizes transcripts', () => {
    const manager = new TaskCancellationManager();
    const tempA = path.join(tmpDir, 'tmp-a.log');
    const tempB = path.join(tmpDir, 'tmp-b.log');
    fs.writeFileSync(tempA, 'a');
    fs.writeFileSync(tempB, 'b');
    expect(manager.cleanupTemp('task-tmp', [tempA, tempB])).toBe(2);
    expect(fs.existsSync(tempA)).toBe(false);
    expect(manager.cleanupTemp('task-tmp', [tempA, tempB])).toBe(0);

    const transcript = path.join(tmpDir, 'transcripts', 'task-tmp.jsonl');
    manager.finalizeTranscript(transcript, 'cancelled', 'step-4');
    manager.finalizeTranscript(transcript, 'completed', 'step-9');
    const lines = fs.readFileSync(transcript, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ event: 'task_finalized', status: 'cancelled', lastStep: 'step-4' });
    expect(lines[1]).toMatchObject({ event: 'task_finalized', status: 'completed', lastStep: 'step-9' });
    expect(typeof lines[0].ts).toBe('string');
  });
});

describe('privacy enforcement', () => {
  it('throws PrivacyViolationError for cloud providers under privacy mode', () => {
    expect(() => enforcePrivacy({ provider: 'openai', model: 'gpt-4o' }, true)).toThrow(PrivacyViolationError);
    expect(() => enforcePrivacy({ provider: 'anthropic' }, true)).toThrow(PrivacyViolationError);
    expect(() => enforcePrivacy({ provider: 'ollama', model: 'llama3' }, true)).not.toThrow();
    expect(() => enforcePrivacy({ provider: 'openai' }, false)).not.toThrow();
    expect(() =>
      enforcePrivacy({ provider: 'ollama', baseUrl: 'https://api.openai.com/v1' }, true),
    ).toThrow(PrivacyViolationError);
    try {
      enforcePrivacy({ provider: 'openai' }, true);
      expect.unreachable();
    } catch (error) {
      expect((error as Error).name).toBe('PrivacyViolationError');
    }
    expect(BLOCKED_HOSTS).toContain('api.anthropic.com');
  });

  it('scrubDeep redacts secrets and IPs, drops sensitive keys, masks project root', () => {
    const projectRoot = tmpDir;
    const payload = {
      ip: '10.1.2.3',
      ipv6: '2001:db8:3333:4444:5555:6666:7777:8888',
      loopback: '::1',
      openaiKey: `sk-${'x'.repeat(24)}`,
      groqKey: `gsk_${'y'.repeat(24)}`,
      geminiKey: `AIza${'z'.repeat(32)}`,
      messages: [{ role: 'user' }],
      prompt: 'secret prompt',
      nested: { code: 'drop me too', note: `source at ${projectRoot}\\src\\index.ts via ::1` },
      keep: { depth: 3 },
    };
    const scrubbed = scrubDeep(payload, projectRoot) as typeof payload;
    expect(scrubbed.ip).toBe('[REDACTED_IP]');
    expect(scrubbed.ipv6).toBe('[REDACTED_IP]');
    expect(scrubbed.loopback).toBe('[REDACTED_IP]');
    expect(scrubbed.openaiKey).toBe('[REDACTED_KEY]');
    expect(scrubbed.groqKey).toBe('[REDACTED_KEY]');
    expect(scrubbed.geminiKey).toBe('[REDACTED_KEY]');
    expect('messages' in scrubbed).toBe(false);
    expect('prompt' in scrubbed).toBe(false);
    expect('code' in scrubbed.nested).toBe(false);
    expect(scrubbed.nested.note).toContain('<project_root>');
    expect(scrubbed.nested.note).not.toContain(projectRoot);
    expect(scrubbed.nested.note).not.toContain('::1');
    expect(scrubbed.keep).toEqual({ depth: 3 });
    expect(payload.messages).toEqual([{ role: 'user' }]);
  });

  it('TelemetryAuditLog appends jsonl and reads recent entries back', () => {
    const log = new TelemetryAuditLog(path.join(tmpDir, 'audit', 'telemetry.jsonl'));
    expect(log.readRecent(5)).toEqual([]);
    log.append('llm_call', { provider: 'ollama', model: 'llama3' });
    log.append('tool_use', { tool: 'write_file' });
    log.append('error', { message: 'boom' });

    const recentTwo = log.readRecent(2);
    expect(recentTwo).toHaveLength(2);
    expect(recentTwo[0].event).toBe('tool_use');
    expect(recentTwo[1].event).toBe('error');
    expect(recentTwo[1].payload).toEqual({ message: 'boom' });
    expect(typeof recentTwo[0].ts).toBe('string');

    const recentAll = log.readRecent(10);
    expect(recentAll).toHaveLength(3);
    expect(recentAll[0].payload).toEqual({ provider: 'ollama', model: 'llama3' });
  });
});
