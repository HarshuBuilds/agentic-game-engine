import { afterAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { OpenCodeDaemonManager } from '../src/opencode/daemon.js';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'age-opencode-test-'));

afterAll(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe('OpenCodeDaemonManager.resolveBinary', () => {
  it('prefers AGE_OPENCODE_BIN over bundled and fork candidates', async () => {
    const dir = fs.mkdtempSync(path.join(tmpRoot, 'env-'));
    const envBin = path.join(dir, 'custom-opencode.exe');
    const bundledBin = path.join(dir, 'resources', 'opencode', 'opencode.exe');
    fs.mkdirSync(path.dirname(bundledBin), { recursive: true });
    fs.writeFileSync(envBin, '');
    fs.writeFileSync(bundledBin, '');

    const mgr = new OpenCodeDaemonManager({
      env: { AGE_OPENCODE_BIN: envBin },
      resourcesPath: path.join(dir, 'resources'),
      roots: [dir],
      pathProbe: async () => null,
    });
    expect(await mgr.resolveBinary()).toBe(envBin);
  });

  it('prioritizes ide/packages/opencode/bin over legacy mods/opencode/packages/opencode/bin', async () => {
    const root = fs.mkdtempSync(path.join(tmpRoot, 'fork-order-'));
    const modsBin = path.join(root, 'mods', 'opencode', 'packages', 'opencode', 'bin', 'opencode');
    const ideBin = path.join(root, 'ide', 'packages', 'opencode', 'bin', 'opencode');
    fs.mkdirSync(path.dirname(modsBin), { recursive: true });
    fs.mkdirSync(path.dirname(ideBin), { recursive: true });
    fs.writeFileSync(modsBin, '');

    const mgr = new OpenCodeDaemonManager({
      env: {},
      resourcesPath: '',
      roots: [root],
      pathProbe: async () => null,
    });
    expect(await mgr.resolveBinary()).toBe(modsBin);

    fs.writeFileSync(ideBin, '');
    expect(await mgr.resolveBinary()).toBe(ideBin);
  });

  it('falls back to PATH probe when no file candidate exists', async () => {
    const mgr = new OpenCodeDaemonManager({
      env: {},
      resourcesPath: '',
      roots: [path.join(tmpRoot, 'empty-root')],
      pathProbe: async (name) => `/usr/local/bin/${name}`,
    });
    expect(await mgr.resolveBinary()).toBe('/usr/local/bin/opencode');
  });
});

describe('OpenCodeDaemonManager.writeMcpConfig', () => {
  it('writes mcp.age-godot into cwd opencode.json while preserving existing keys', () => {
    const cwd = fs.mkdtempSync(path.join(tmpRoot, 'cwd-write-'));
    const configPath = path.join(cwd, 'opencode.json');
    fs.writeFileSync(configPath, JSON.stringify({ model: 'gpt-5', mcp: { other: { enabled: true } } }), 'utf8');

    const mgr = new OpenCodeDaemonManager({ env: {} });
    mgr.mcpUrl = () => 'http://127.0.0.1:7420/mcp';

    const result = mgr.writeMcpConfig(cwd);
    expect(result).toEqual({ configPath, usedFallback: false });

    const written = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
      model: string;
      mcp: Record<string, { url?: string; enabled?: boolean }>;
    };
    expect(written.model).toBe('gpt-5');
    expect(written.mcp.other).toEqual({ enabled: true });
    expect(written.mcp['age-godot']?.url).toBe('http://127.0.0.1:7420/mcp');
    expect(written.mcp['age-godot']?.enabled).toBe(true);
  });

  it('falls back to a writable directory when cwd is read-only', () => {
    const roDir = fs.mkdtempSync(path.join(tmpRoot, 'ro-cwd-'));
    const fallbackDir = fs.mkdtempSync(path.join(tmpRoot, 'fallback-'));
    const mgr = new OpenCodeDaemonManager({
      env: {},
      fallbackConfigDir: fallbackDir,
      writeFile: (filePath, data) => {
        if (filePath.startsWith(roDir)) {
          throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
        }
        fs.writeFileSync(filePath, data, 'utf8');
      },
    });
    mgr.mcpUrl = () => 'http://127.0.0.1:7420/mcp';

    const result = mgr.writeMcpConfig(roDir);
    const expectedPath = path.join(fallbackDir, 'opencode.json');
    expect(result).toEqual({ configPath: expectedPath, usedFallback: true });
    expect(fs.existsSync(expectedPath)).toBe(true);
    const written = JSON.parse(fs.readFileSync(expectedPath, 'utf8')) as {
      mcp: Record<string, { url?: string }>;
    };
    expect(written.mcp['age-godot']?.url).toBe('http://127.0.0.1:7420/mcp');
  });

  it('returns null when mcpUrl is not set', () => {
    const cwd = fs.mkdtempSync(path.join(tmpRoot, 'no-mcp-'));
    const mgr = new OpenCodeDaemonManager({ env: {} });
    expect(mgr.writeMcpConfig(cwd)).toBeNull();
  });
});
