import fs from 'node:fs';
import path from 'node:path';
import type { AssetLedgerEntry, AssetType } from './types.js';

function buildAttribution(entry: AssetLedgerEntry): string {
  const author = entry.author ?? 'Unknown author';
  const licenseUrl = entry.license.url ? ` (${entry.license.url})` : '';
  return `${author} — ${entry.license.type}${licenseUrl} — source: ${entry.source_url}`;
}

export class AssetImporter {
  importAsset(
    assetType: AssetType,
    srcPath: string,
    outDir: string,
    ledgerEntry: AssetLedgerEntry,
  ): string {
    if (!fs.existsSync(srcPath)) {
      throw new Error(`source asset does not exist: ${srcPath}`);
    }
    fs.mkdirSync(outDir, { recursive: true });
    const extension = path.extname(srcPath).toLowerCase();
    const destination = path.join(outDir, path.basename(srcPath));
    fs.copyFileSync(srcPath, destination);
    const format = extension.replace(/^\./, '');
    const needsConversion = assetType === '3d_model' && format !== 'glb' && format !== 'gltf';
    const meta = {
      schema: 'age.asset_meta',
      version: 1,
      asset_type: assetType,
      format,
      lods: [{ name: 'LOD0' }, { name: 'LOD1' }, { name: 'LOD2' }, { name: 'LOD3' }],
      aabb: { min: [0, 0, 0], max: [0, 0, 0] },
      needs_conversion: needsConversion,
      license_attribution: buildAttribution(ledgerEntry),
    };
    const metaPath = path.join(outDir, 'asset_meta.json');
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2) + '\n');
    return metaPath;
  }
}
