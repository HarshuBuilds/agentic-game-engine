import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { VCSManager } from '../src/sandbox/vcs_manager.js';
import { AIActionStack, createForProject } from '../src/sandbox/action_stack.js';
import { CheckpointService } from '../src/sandbox/checkpoint_service.js';

const A_ORIG = 'alpha original\n';
const B_ORIG = 'beta original\n';
const A_EDITED = 'alpha edited\n';
const B_APPROVED = 'beta approved\n';

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'age-vcs-'));
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

async function makeProject(): Promise<{ root: string; vcs: VCSManager }> {
  const root = path.join(tmpDir, `proj-${Math.random().toString(36).slice(2, 8)}`);
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, 'a.txt'), A_ORIG, 'utf8');
  fs.writeFileSync(path.join(root, 'b.txt'), B_ORIG, 'utf8');
  const vcs = new VCSManager(root);
  await vcs.init();
  return { root, vcs };
}

function read(root: string, file: string): string {
  return fs.readFileSync(path.join(root, file), 'utf8');
}

async function listBranches(vcs: VCSManager): Promise<string[]> {
  return (await vcs.raw('branch', '--format=%(refname:short)'))
    .split(/\r?\n/)
    .map((b) => b.trim())
    .filter(Boolean);
}

describe('VCSManager', () => {
  it('creates checkpoints and lists them newest first', async () => {
    const { root, vcs } = await makeProject();
    await vcs.init();
    const v1Hash = await vcs.createCheckpoint('v1');
    fs.writeFileSync(path.join(root, 'a.txt'), A_EDITED, 'utf8');
    const v2Hash = await vcs.createCheckpoint('v2');

    expect(v1Hash).toMatch(/^[0-9a-f]{40}$/);
    expect(v2Hash).toMatch(/^[0-9a-f]{40}$/);

    const checkpoints = await vcs.listCheckpoints();
    expect(checkpoints.length).toBeGreaterThanOrEqual(2);
    expect(checkpoints[0].hash).toBe(v2Hash);
    expect(checkpoints[1].hash).toBe(v1Hash);
    expect(checkpoints[0].subject).toBe('Auto-Checkpoint: v2');
    expect(checkpoints[1].subject).toBe('Auto-Checkpoint: v1');
    expect(checkpoints[0].date).toBeTruthy();
  }, 60000);

  it('restores working tree content from an earlier checkpoint', async () => {
    const { root, vcs } = await makeProject();
    const v1Hash = await vcs.createCheckpoint('v1');
    fs.writeFileSync(path.join(root, 'a.txt'), A_EDITED, 'utf8');
    await vcs.createCheckpoint('v2');

    await vcs.restoreCheckpoint(v1Hash);
    expect(read(root, 'a.txt')).toBe(A_ORIG);
  }, 60000);

  it('rejects restoring an unknown hash with a clear error', async () => {
    const { vcs } = await makeProject();
    await vcs.createCheckpoint('only');
    await expect(vcs.restoreCheckpoint('deadbeefdeadbeefdeadbeefdeadbeefdeadbeef')).rejects.toThrow(
      /unknown checkpoint hash/i,
    );
  });

  it('rejectTransaction returns worktree to base state and deletes the branch', async () => {
    const { root, vcs } = await makeProject();
    await vcs.createCheckpoint('base');
    const baseBranches = await listBranches(vcs);
    const base = baseBranches.includes('main') ? 'main' : 'master';

    const tx = await vcs.beginTransaction();
    expect(tx).toMatch(/^agent_tx_\d+$/);
    expect(await vcs.currentBranch()).toBe(tx);

    fs.writeFileSync(path.join(root, 'b.txt'), 'beta tx wip\n', 'utf8');
    await vcs.commitMicro('wip');
    expect((await listBranches(vcs)).includes(tx)).toBe(true);

    await vcs.rejectTransaction();

    expect(read(root, 'b.txt')).toBe(B_ORIG);
    expect(await vcs.currentBranch()).toBe(base);
    expect((await listBranches(vcs)).includes(tx)).toBe(false);
  }, 60000);

  it('approveTransaction squashes micro commits into a single approved commit on base', async () => {
    const { root, vcs } = await makeProject();
    await vcs.createCheckpoint('base');
    const branchesBefore = await listBranches(vcs);
    const base = branchesBefore.includes('main') ? 'main' : 'master';
    const baseHead = await vcs.headHash();

    const tx = await vcs.beginTransaction();
    fs.writeFileSync(path.join(root, 'b.txt'), B_APPROVED, 'utf8');
    await vcs.commitMicro('feature work');

    const newHead = await vcs.approveTransaction();

    expect(newHead).toBe(await vcs.headHash());
    expect(await vcs.currentBranch()).toBe(base);
    expect(read(root, 'b.txt')).toBe(B_APPROVED);
    expect((await listBranches(vcs)).includes(tx)).toBe(false);

    const subjects = (await vcs.raw('log', '--format=%s')).split(/\r?\n/).filter(Boolean);
    expect(subjects.filter((s) => s === 'Agent transaction approved')).toHaveLength(1);
    expect(subjects.some((s) => s === 'feature work')).toBe(false);

    const commitCount = (await vcs.raw('rev-list', '--count', `${baseHead}..HEAD`)).trim();
    expect(commitCount).toBe('1');
  }, 60000);
});

describe('AIActionStack', () => {
  it('persists entries across instances at the same path', async () => {
    const stackPath = path.join(tmpDir, 'stack.json');
    const s1 = new AIActionStack(stackPath);
    await s1.push({ actionId: 'a1', label: 'L1', commitHash: 'h1', timestamp: '2026-01-01T00:00:00.000Z' });
    await s1.push({
      actionId: 'a2',
      label: 'L2',
      commitHash: 'h2',
      branch: 'agent_tx_123',
      timestamp: '2026-01-02T00:00:00.000Z',
    });

    const s2 = new AIActionStack(stackPath);
    const listed = await s2.list();
    expect(listed.map((e) => e.actionId)).toEqual(['a2', 'a1']);
    expect((await s2.peek())?.actionId).toBe('a2');
    expect((await s2.peek())?.branch).toBe('agent_tx_123');

    const popped = await s2.pop();
    expect(popped?.actionId).toBe('a2');

    const s3 = new AIActionStack(stackPath);
    expect((await s3.list()).map((e) => e.actionId)).toEqual(['a1']);
    await s3.markUndone('a1');

    const s4 = new AIActionStack(stackPath);
    expect((await s4.list())[0].undone).toBe(true);
  });

  it('createForProject stores the stack inside the hidden git dir', async () => {
    const { root } = await makeProject();
    const stack = createForProject(root);
    await stack.push({ actionId: 'x', label: 'XL', commitHash: 'hx', timestamp: '2026-01-01T00:00:00.000Z' });
    expect(fs.existsSync(path.join(root, '.agentic_engine_vcs', 'action_stack.json'))).toBe(true);
  });
});

describe('CheckpointService', () => {
  it('beforeLargeOperation keeps changes when fn succeeds', async () => {
    const { root, vcs } = await makeProject();
    await vcs.createCheckpoint('seed');
    const stack = createForProject(root);
    const service = new CheckpointService(vcs, stack);

    const result = await service.beforeLargeOperation('generate-levels', async () => {
      fs.writeFileSync(path.join(root, 'a.txt'), 'generated content\n', 'utf8');
      return 'ok-token';
    });

    expect(result).toBe('ok-token');
    expect(read(root, 'a.txt')).toBe('generated content\n');

    const entries = await stack.list();
    expect(entries).toHaveLength(1);
    const checkpointHash = (await vcs.listCheckpoints())[0].hash;
    expect(entries[0].actionId).toBe(`generate-levels_${checkpointHash.slice(0, 7)}`);

    const subjects = (await vcs.raw('log', '--format=%s')).split(/\r?\n/);
    expect(subjects).toContain('Auto-Checkpoint: generate-levels');
  }, 60000);

  it('beforeLargeOperation auto-restores when fn throws', async () => {
    const { root, vcs } = await makeProject();
    await vcs.createCheckpoint('seed');
    const service = new CheckpointService(vcs, createForProject(root));

    await expect(
      service.beforeLargeOperation('explode-op', async () => {
        fs.writeFileSync(path.join(root, 'a.txt'), 'corrupted\n', 'utf8');
        throw new Error('kaboom');
      }),
    ).rejects.toThrow(/kaboom/);

    expect(read(root, 'a.txt')).toBe(A_ORIG);
  }, 60000);

  it('aiUndo resets the last action and marks it undone', async () => {
    const { root, vcs } = await makeProject();
    await vcs.createCheckpoint('seed');
    const stack = createForProject(root);
    const service = new CheckpointService(vcs, stack);

    await service.beforeLargeOperation('op1', async () => {
      fs.writeFileSync(path.join(root, 'a.txt'), 'after op1\n', 'utf8');
    });
    expect(read(root, 'a.txt')).toBe('after op1\n');

    const result = await service.aiUndo();
    expect(result.method).toBe('reset');
    expect(result.undone.label).toBe('op1');
    expect(read(root, 'a.txt')).toBe(A_ORIG);

    expect((await stack.list())).toHaveLength(0);
    await expect(service.aiUndo()).rejects.toThrow(/no actions to undo/i);
  }, 60000);

  it('aiUndo reverts via git revert when later commits exist', async () => {
    const { root, vcs } = await makeProject();
    await vcs.createCheckpoint('seed');
    const stack = createForProject(root);
    const service = new CheckpointService(vcs, stack);

    await service.beforeLargeOperation('edit-alpha', async () => {
      fs.writeFileSync(path.join(root, 'a.txt'), A_EDITED, 'utf8');
    });
    await service.beforeLargeOperation('edit-beta', async () => {
      fs.writeFileSync(path.join(root, 'b.txt'), 'beta one\n', 'utf8');
    });
    await vcs.createCheckpoint('post-op');

    expect(read(root, 'a.txt')).toBe(A_EDITED);

    const result = await service.aiUndo();
    expect(result.method).toBe('revert');
    expect(result.undone.label).toBe('edit-beta');
    expect(read(root, 'a.txt')).toBe(A_ORIG);
    expect(read(root, 'b.txt')).toBe('beta one\n');

    const subjects = (await vcs.raw('log', '--format=%s')).split(/\r?\n/);
    expect(subjects.some((s) => s.startsWith('Revert "Auto-Checkpoint: edit-beta"'))).toBe(true);
  }, 60000);

  it('timeline merges checkpoints and actions sorted newest first', async () => {
    const { root, vcs } = await makeProject();
    await vcs.createCheckpoint('seed');
    const stack = createForProject(root);
    const service = new CheckpointService(vcs, stack);

    await service.beforeLargeOperation('timeline-op', async () => {
      fs.writeFileSync(path.join(root, 'a.txt'), A_EDITED, 'utf8');
    });

    const items = await service.timeline();
    expect(items.length).toBeGreaterThanOrEqual(3);
    expect(items.some((i) => i.kind === 'checkpoint' && i.subject === 'Auto-Checkpoint: timeline-op')).toBe(true);
    expect(items.some((i) => i.kind === 'action' && i.label === 'timeline-op')).toBe(true);
    for (let i = 0; i < items.length - 1; i += 1) {
      expect(items[i].date >= items[i + 1].date).toBe(true);
    }
  }, 60000);
});
