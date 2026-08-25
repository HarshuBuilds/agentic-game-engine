import fs from 'node:fs';
import path from 'node:path';
import type { AssetLedgerEntry } from './types.js';

export class ProvenanceLedger {
  private readonly filePath: string;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(filePath: string) {
    this.filePath = path.resolve(filePath);
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
  }

  private readAll(): AssetLedgerEntry[] {
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as AssetLedgerEntry[]) : [];
    } catch {
      return [];
    }
  }

  append(entry: AssetLedgerEntry): Promise<void> {
    const operation = this.chain.then(async () => {
      const entries = this.readAll();
      entries.push(entry);
      await fs.promises.writeFile(this.filePath, JSON.stringify(entries, null, 2) + '\n', 'utf8');
    });
    this.chain = operation.catch(() => undefined);
    return operation;
  }

  list(): AssetLedgerEntry[] {
    return [...this.readAll()];
  }

  findById(assetId: string): AssetLedgerEntry | null {
    return this.readAll().find((entry) => entry.asset_id === assetId) ?? null;
  }
}
