import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { OSSecretsVault } from '../src/secrets/os_vault.js';
import { SecretsManager } from '../src/secrets/secrets_manager.js';

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'age-secrets-'));
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('OSSecretsVault', () => {
  it('roundtrips secrets and persists across instances', () => {
    const first = new OSSecretsVault(tmpDir);
    first.setSecret('openai_api_key', 'sk-proj-abcdefgh3a9f');
    first.setSecret('gemini_api_key', 'AIzaSyTestKeyValue01');

    const second = new OSSecretsVault(tmpDir);
    expect(second.getSecret('openai_api_key')).toBe('sk-proj-abcdefgh3a9f');
    expect(second.getSecret('gemini_api_key')).toBe('AIzaSyTestKeyValue01');
  });

  it('stores an encrypted file that does not contain plaintext', () => {
    const vault = new OSSecretsVault(tmpDir);
    const secretValue = 'sk-supersecretvalue123456';
    vault.setSecret('openai_api_key', secretValue);
    const raw = fs.readFileSync(path.join(tmpDir, 'secrets.vault'), 'utf8');
    expect(raw).not.toContain(secretValue);
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual(['data', 'iv', 'salt', 'tag']);
  });

  it('lists keys sorted and deletes secrets', () => {
    const vault = new OSSecretsVault(tmpDir);
    vault.setSecret('zebra_key', '1');
    vault.setSecret('alpha_key', '2');
    expect(vault.listKeys()).toEqual(['alpha_key', 'zebra_key']);

    expect(vault.deleteSecret('zebra_key')).toBe(true);
    expect(vault.deleteSecret('zebra_key')).toBe(false);
    expect(new OSSecretsVault(tmpDir).listKeys()).toEqual(['alpha_key']);
    expect(vault.getSecret('zebra_key')).toBeNull();
  });

  it('throws on tampered vault file (GCM integrity)', () => {
    const vault = new OSSecretsVault(tmpDir);
    vault.setSecret('openai_api_key', 'sk-tamper-test-value');
    const filePath = path.join(tmpDir, 'secrets.vault');
    const payload = JSON.parse(fs.readFileSync(filePath, 'utf8')) as { data: string; iv: string; salt: string; tag: string };
    const corrupted = Buffer.from(payload.data, 'base64');
    corrupted[0] ^= 0xff;
    payload.data = corrupted.toString('base64');
    fs.writeFileSync(filePath, JSON.stringify(payload));

    expect(() => new OSSecretsVault(tmpDir).getSecret('openai_api_key')).toThrow(/integrity/i);
  });
});

describe('SecretsManager', () => {
  it('falls back to environment variables when vault is empty', () => {
    const previous = process.env.OPENAI_API_KEY;
    process.env.OPENAI_API_KEY = 'sk-envfallback987654';
    try {
      const manager = new SecretsManager(tmpDir);
      expect(manager.getSecret('openai_api_key')).toBe('sk-envfallback987654');
      const status = manager.getSecretStatus().find((entry) => entry.key === 'openai_api_key');
      expect(status?.configured).toBe(true);
      expect(status?.source).toBe('env');
      expect(status?.preview).toBe('sk-e...7654');
    } finally {
      if (previous === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = previous;
    }
  });

  it('vault value wins over environment fallback', () => {
    const previous = process.env.ANTHROPIC_API_KEY;
    process.env.ANTHROPIC_API_KEY = 'sk-ant-envvalue1234';
    try {
      const manager = new SecretsManager(tmpDir);
      manager.setSecret('anthropic_api_key', 'sk-ant-vaultvalue5678');
      expect(manager.getSecret('anthropic_api_key')).toBe('sk-ant-vaultvalue5678');
      const status = manager.getSecretStatus().find((entry) => entry.key === 'anthropic_api_key');
      expect(status?.source).toBe('vault');
    } finally {
      if (previous === undefined) delete process.env.ANTHROPIC_API_KEY;
      else process.env.ANTHROPIC_API_KEY = previous;
    }
  });

  it('reports masked previews in sk-p...3a9f style', () => {
    const manager = new SecretsManager(tmpDir);
    manager.setSecret('gemini_api_key', 'AIzaSyLongGeminiKey3a9f');
    const status = manager.getSecretStatus().find((entry) => entry.key === 'gemini_api_key');
    expect(status?.preview).toBe('AIza...3a9f');

    const missing = manager.getSecretStatus().find((entry) => entry.key === 'ollama_base_url');
    expect(missing?.configured).toBe(false);
    expect(missing?.preview).toBeNull();
  });

  it('deletes secrets so env fallback is consulted again', () => {
    const previous = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = 'env-only-key-1234567890';
    try {
      const manager = new SecretsManager(tmpDir);
      manager.setSecret('gemini_api_key', 'vault-only-key-0987654321');
      expect(manager.getSecret('gemini_api_key')).toBe('vault-only-key-0987654321');
      manager.deleteSecret('gemini_api_key');
      expect(manager.getSecret('gemini_api_key')).toBe('env-only-key-1234567890');
    } finally {
      if (previous === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = previous;
    }
  });

  it('accepts an injected vault instance and lists known keys', () => {
    const vault = new OSSecretsVault(tmpDir);
    const manager = new SecretsManager(vault);
    const keys = manager.listKeys();
    expect(keys).toEqual(expect.arrayContaining(['openai_api_key', 'anthropic_api_key', 'gemini_api_key', 'ollama_base_url']));
  });
});
