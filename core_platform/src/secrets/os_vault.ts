import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const VAULT_FILE_NAME = 'secrets.vault';
const STATIC_SALT_MATERIAL = 'AGE_VAULT_SALT';

interface VaultFileFormat {
  iv: string;
  salt?: string;
  tag: string;
  data: string;
}

function defaultVaultDirectory(): string {
  if (process.platform === 'win32' && process.env.APPDATA) {
    return path.join(process.env.APPDATA, 'AgenticGameEngine');
  }
  return path.join(os.homedir(), '.config', 'AgenticGameEngine');
}

export class OSSecretsVault {
  private readonly filePath: string;
  private readonly entries: Map<string, string> = new Map();
  private loaded = false;

  constructor(baseDir?: string) {
    const dir = baseDir ?? defaultVaultDirectory();
    this.filePath = path.join(dir, VAULT_FILE_NAME);
    fs.mkdirSync(dir, { recursive: true });
  }

  get vaultPath(): string {
    return this.filePath;
  }

  setSecret(key: string, value: string): void {
    this.ensureLoaded();
    this.entries.set(key, value);
    this.persist();
  }

  getSecret(key: string): string | null {
    this.ensureLoaded();
    return this.entries.get(key) ?? null;
  }

  deleteSecret(key: string): boolean {
    this.ensureLoaded();
    const existed = this.entries.delete(key);
    if (existed) this.persist();
    return existed;
  }

  listKeys(): string[] {
    this.ensureLoaded();
    return [...this.entries.keys()].sort();
  }

  private masterMaterial(): string {
    return `${os.hostname()}::${os.userInfo().username}::${STATIC_SALT_MATERIAL}`;
  }

  private deriveKey(salt: Buffer): Buffer {
    return scryptSync(this.masterMaterial(), salt, 32);
  }

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    if (!fs.existsSync(this.filePath)) return;
    let parsed: VaultFileFormat;
    try {
      parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as VaultFileFormat;
    } catch (error) {
      throw new Error(`Secrets vault is not valid JSON: ${String(error)}`);
    }
    const salt = parsed.salt ? Buffer.from(parsed.salt, 'base64') : Buffer.from(STATIC_SALT_MATERIAL, 'utf8');
    const key = this.deriveKey(salt);
    let plaintext: string;
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(parsed.iv, 'base64'));
      decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'));
      plaintext = Buffer.concat([
        decipher.update(Buffer.from(parsed.data, 'base64')),
        decipher.final(),
      ]).toString('utf8');
    } catch {
      throw new Error('Secrets vault failed integrity check (wrong machine or tampered file)');
    }
    const records = JSON.parse(plaintext) as Record<string, string>;
    for (const [k, v] of Object.entries(records)) {
      this.entries.set(k, v);
    }
  }

  private persist(): void {
    const salt = randomBytes(16);
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.deriveKey(salt), iv);
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(Object.fromEntries(this.entries)), 'utf8'), cipher.final()]);
    const payload: VaultFileFormat = {
      iv: iv.toString('base64'),
      salt: salt.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
      data: encrypted.toString('base64'),
    };
    const tmpPath = `${this.filePath}.tmp.${randomBytes(4).toString('hex')}`;
    fs.writeFileSync(tmpPath, JSON.stringify(payload), 'utf8');
    fs.renameSync(tmpPath, this.filePath);
  }
}
