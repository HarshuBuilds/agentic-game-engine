import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';
import { QueryExpander } from '../src/assets/query_expander.js';
import { magicType, assertMagic, isZip, sha256Hex, extractZip, SafeDownloader } from '../src/assets/downloader.js';
import { normalize, check, LicenseChecker } from '../src/assets/license_checker.js';
import { AssetImporter } from '../src/assets/importer.js';
import { ProvenanceLedger } from '../src/assets/ledger.js';
import { AcquisitionPipeline } from '../src/assets/acquisition_pipeline.js';
import { WebResearchAgent } from '../src/assets/research_agent.js';
import type { AssetFetchResponse, FetchImpl } from '../src/assets/types.js';

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'age-assets-'));
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function fakePng(): Buffer {
  const ihdr = Buffer.alloc(17);
  ihdr.writeUInt32BE(13, 0);
  ihdr.write('IHDR', 4, 'latin1');
  return Buffer.concat([PNG_SIGNATURE, ihdr, Buffer.alloc(4)]);
}

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buf) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

interface ZipEntrySpec {
  name: string;
  data: Buffer;
  deflate?: boolean;
}

function buildZip(entries: ZipEntrySpec[]): Buffer {
  const chunks: Buffer[] = [];
  for (const entry of entries) {
    const nameBytes = Buffer.from(entry.name, 'utf8');
    const payload = entry.deflate ? deflateRawSync(entry.data) : entry.data;
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0, 6);
    header.writeUInt16LE(entry.deflate ? 8 : 0, 8);
    header.writeUInt32LE(crc32(entry.data), 14);
    header.writeUInt32LE(payload.length, 18);
    header.writeUInt32LE(entry.data.length, 22);
    header.writeUInt16LE(nameBytes.length, 26);
    header.writeUInt16LE(0, 28);
    chunks.push(header, nameBytes, payload);
  }
  return Buffer.concat(chunks);
}

function makeResponse(body: unknown, status = 200, raw?: Buffer): AssetFetchResponse {
  const buffer = raw ?? Buffer.from(JSON.stringify(body), 'utf8');
  return {
    ok: status >= 200 && status < 400,
    status,
    headers: { get: (name: string) => (name.toLowerCase() === 'content-length' ? String(buffer.length) : null) },
    json: async () => JSON.parse(buffer.toString('utf8')),
    text: async () => buffer.toString('utf8'),
    arrayBuffer: async () => buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer,
  };
}

describe('QueryExpander', () => {
  it('expands offline into at least 3 queries', async () => {
    const expander = new QueryExpander();
    const queries = await expander.expand('medieval brick wall texture');
    expect(queries.length).toBeGreaterThanOrEqual(3);
    expect(queries.length).toBeLessThanOrEqual(5);
    expect(queries[0]).toBe('medieval brick wall texture');
    expect(new Set(queries.map((query) => query.toLowerCase())).size).toBe(queries.length);
  });

  it('uses an llm when provided and falls back on garbage output', async () => {
    const good = new QueryExpander(async () => JSON.stringify(['q1', 'q2', 'q3']));
    await expect(good.expand('rusty barrel')).resolves.toEqual(['q1', 'q2', 'q3']);
    const bad = new QueryExpander(async () => 'not json');
    const fallback = await bad.expand('cracked stone wall');
    expect(fallback.length).toBeGreaterThanOrEqual(3);
  });
});

describe('magic detection', () => {
  it('detects png signature', () => {
    expect(magicType(fakePng())).toBe('png');
    assertMagic(fakePng(), ['png', 'jpeg']);
  });

  it('detects zip, wav and text and rejects mismatches', () => {
    expect(magicType(buildZip([{ name: 'a.txt', data: Buffer.from('hi') }]))).toBe('zip');
    const wav = Buffer.concat([Buffer.from('RIFF', 'latin1'), Buffer.alloc(4), Buffer.from('WAVE', 'latin1')]);
    expect(magicType(wav)).toBe('wav');
    expect(magicType(Buffer.from('console.log("hi")\n'))).toBe('text');
    expect(isZip(buildZip([{ name: 'z.bin', data: Buffer.alloc(8) }]))).toBe(true);
    expect(() => assertMagic(fakePng(), 'wav')).toThrow(/magic mismatch/);
  });
});

describe('SafeDownloader', () => {
  it('writes downloaded bytes to disk with correct sha256', async () => {
    const png = fakePng();
    const fetchImpl: FetchImpl = async () => makeResponse(null, 200, png);
    const downloader = new SafeDownloader(fetchImpl, { maxBytes: 1_000_000 });
    const destDir = path.join(tmpDir, 'downloads');
    const result = await downloader.downloadTo('https://cdn.example.com/pics/stone_wall.png', destDir);
    expect(fs.readFileSync(result.path)).toEqual(png);
    expect(result.bytes).toBe(png.length);
    expect(result.sha256).toBe(sha256Hex(png));
    expect(result.sha256).toBe(createHash('sha256').update(png).digest('hex'));
  });

  it('rejects downloads exceeding maxBytes', async () => {
    const fetchImpl: FetchImpl = async () => makeResponse(null, 200, Buffer.alloc(64));
    const downloader = new SafeDownloader(fetchImpl, { maxBytes: 10 });
    await expect(downloader.downloadTo('https://cdn.example.com/big.bin', path.join(tmpDir, 'd2'))).rejects.toThrow(/maxBytes/);
  });
});

describe('extractZip', () => {
  it('extracts stored and deflated entries', () => {
    const png = fakePng();
    const notes = Buffer.from('hello archive');
    const zipPath = path.join(tmpDir, 'bundle.zip');
    fs.writeFileSync(zipPath, buildZip([
      { name: 'textures/texture.png', data: png },
      { name: 'notes.txt', data: notes, deflate: true },
    ]));
    const outDir = path.join(tmpDir, 'out');
    const written = extractZip(zipPath, outDir);
    expect(written).toHaveLength(2);
    expect(fs.readFileSync(path.join(outDir, 'textures', 'texture.png'))).toEqual(png);
    expect(fs.readFileSync(path.join(outDir, 'notes.txt')).toString()).toBe('hello archive');
  });

  it('rejects unsafe ../ entry names', () => {
    const evil = path.join(tmpDir, 'evil.zip');
    fs.writeFileSync(evil, buildZip([{ name: '../evil.txt', data: Buffer.from('nope') }]));
    expect(() => extractZip(evil, path.join(tmpDir, 'out2'))).toThrow(/unsafe zip entry/);
    expect(fs.existsSync(path.join(tmpDir, 'evil.txt'))).toBe(false);
  });
});

describe('license checker', () => {
  it('normalizes aliases to canonical names', () => {
    expect(normalize('Creative Commons Zero')).toBe('CC0');
    expect(normalize('cc0 1.0')).toBe('CC0');
    expect(normalize('CC-BY')).toBe('CC-BY 4.0');
    expect(normalize('Attribution')).toBe('CC-BY 4.0');
    expect(normalize('GPL-3.0')).toBe('GPL');
    expect(normalize('CC BY-SA')).toBe('CC-BY-SA 4.0');
  });

  it('blocks GPL and allows CC0 by default policy', () => {
    expect(check({ license_raw: 'GNU General Public License v3' }).compatible).toBe(false);
    expect(check({ license_raw: 'https://creativecommons.org/publicdomain/zero/1.0/' })).toEqual({
      compatible: true,
      type: 'CC0',
    });
    const checker = new LicenseChecker();
    expect(checker.check({ license_raw: 'MIT' }).compatible).toBe(true);
    expect(checker.check({ license_raw: 'GPL-2.0' }).type).toBe('GPL');
  });
});

describe('ProvenanceLedger', () => {
  it('appends serialized entries and finds by id', async () => {
    const ledgerPath = path.join(tmpDir, 'ledger.json');
    const ledger = new ProvenanceLedger(ledgerPath);
    const base = {
      source_url: 'https://example.com/a',
      license: { type: 'CC0', requires_attribution: false },
      sha256_hash: 'abc',
      download_timestamp: '2026-01-01T00:00:00.000Z',
      local_path: '/tmp/a',
    };
    await Promise.all([
      ledger.append({ asset_id: 'one', ...base }),
      ledger.append({ asset_id: 'two', ...base }),
      ledger.append({ asset_id: 'three', ...base }),
    ]);
    const entries = ledger.list();
    expect(entries.map((entry) => entry.asset_id)).toEqual(['one', 'two', 'three']);
    expect(JSON.parse(fs.readFileSync(ledgerPath, 'utf8'))).toHaveLength(3);
    expect(ledger.findById('two')?.source_url).toBe('https://example.com/a');
    expect(ledger.findById('missing')).toBeNull();
  });
});

describe('AssetImporter', () => {
  it('copies the binary and writes asset_meta.json', () => {
    const src = path.join(tmpDir, 'rock.glb');
    fs.writeFileSync(src, Buffer.from('glTFfake-model-bytes'));
    const outDir = path.join(tmpDir, 'assets', 'external', 'rock');
    const metaPath = new AssetImporter().importAsset(
      '3d_model',
      src,
      outDir,
      {
        asset_id: 'rock',
        source_url: 'https://example.com/rock',
        author: 'Jane Doe',
        license: { type: 'CC-BY 4.0', requires_attribution: true },
        sha256_hash: 'deadbeef',
        download_timestamp: '2026-01-01T00:00:00.000Z',
        local_path: outDir,
      },
    );
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as Record<string, unknown>;
    expect(meta.schema).toBe('age.asset_meta');
    expect(meta.needs_conversion).toBe(false);
    expect(meta.format).toBe('glb');
    expect(meta.license_attribution).toContain('Jane Doe');
    expect(fs.readFileSync(path.join(outDir, 'rock.glb')).toString()).toContain('glTFfake');
  });

  it('flags conversion needed for non-glb models', () => {
    const src = path.join(tmpDir, 'mesh.fbx');
    fs.writeFileSync(src, Buffer.from([0x00, 0xff]));
    const metaPath = new AssetImporter().importAsset(
      '3d_model',
      src,
      path.join(tmpDir, 'conv'),
      {
        asset_id: 'm',
        source_url: 's',
        license: { type: 'CC0', requires_attribution: false },
        sha256_hash: 'h',
        download_timestamp: 't',
        local_path: 'p',
      },
    );
    expect((JSON.parse(fs.readFileSync(metaPath, 'utf8')) as Record<string, unknown>).needs_conversion).toBe(true);
  });
});

function polyHavenBody(entries: Record<string, { name: string; tags: string[]; url: string }>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(entries).map(([id, entry]) => [
      id,
      { name: entry.name, tags: entry.tags, files: { glTF: { url: entry.url }, Blend: { url: `${entry.url}.blend` } } },
    ]),
  );
}

describe('AcquisitionPipeline', () => {
  function buildPipeline(fetchImpl: FetchImpl, projectRoot: string, events: Array<{ event: string; payload: unknown }> = []) {
    const researcher = new WebResearchAgent(fetchImpl);
    return new AcquisitionPipeline(
      {
        expander: new QueryExpander(),
        researcher,
        licenseChecker: new LicenseChecker(),
        downloader: new SafeDownloader(fetchImpl, { maxBytes: 5_000_000 }),
        importer: new AssetImporter(),
        ledger: new ProvenanceLedger(path.join(projectRoot, 'provenance_ledger.json')),
        onEvent: (event, payload) => events.push({ event, payload }),
      },
      projectRoot,
    );
  }

  it('runs end-to-end: research, unzip, ledger, import, emit AssetReady', async () => {
    const zipBytes = buildZip([{ name: 'texture.png', data: fakePng() }]);
    const fetchImpl: FetchImpl = async (url) => {
      if (url.startsWith('https://polyhaven.com/api/assets/textures')) {
        return makeResponse(
          polyHavenBody({
            stone_wall: {
              name: 'Stone Wall by Alice',
              tags: ['stone', 'wall', 'cracked'],
              url: 'https://cdn.polyhaven.example/stone_wall.zip',
            },
          }),
        );
      }
      if (url === 'https://cdn.polyhaven.example/stone_wall.zip') {
        return makeResponse(null, 200, zipBytes);
      }
      return makeResponse({ error: 'not found' }, 404);
    };
    const projectRoot = path.join(tmpDir, 'project');
    fs.mkdirSync(projectRoot, { recursive: true });
    const events: Array<{ event: string; payload: unknown }> = [];
    const pipeline = buildPipeline(fetchImpl, projectRoot, events);

    const result = await pipeline.acquire({
      request_id: 'r1',
      asset_type: 'texture',
      prompt: 'cracked stone wall',
    });

    expect(result.status).toBe('ready');
    if (result.status !== 'ready') return;
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ event: 'AssetReady', payload: { request_id: 'r1' } });
    expect(fs.existsSync(result.path)).toBe(true);
    expect(path.basename(result.path)).toBe('texture.png');
    expect(fs.existsSync(result.meta)).toBe(true);
    const meta = JSON.parse(fs.readFileSync(result.meta, 'utf8')) as Record<string, unknown>;
    expect(meta.schema).toBe('age.asset_meta');
    expect(String(meta.license_attribution)).toContain('Alice');
    expect(fs.statSync(result.path).size).toBe(fakePng().length);
    const stats = pipeline.stats();
    expect(stats.successes).toBe(1);

    const ledger = new ProvenanceLedger(path.join(projectRoot, 'provenance_ledger.json'));
    const entries = ledger.list();
    expect(entries).toHaveLength(1);
    expect(entries[0].asset_id).toBe('stone_wall');
    expect(entries[0].sha256_hash).toBe(sha256Hex(zipBytes));
    expect(entries[0].license.type).toBe('CC0');
  });

  it('falls back to the next candidate when the first download 404s', async () => {
    const png = fakePng();
    const fetchImpl: FetchImpl = async (url) => {
      if (url.startsWith('https://polyhaven.com/api/assets/textures')) {
        return makeResponse(
          polyHavenBody({
            broken_asset: { name: 'Broken', tags: ['cracked', 'stone', 'wall'], url: 'https://cdn.example/broken.png' },
            good_asset: { name: 'Good Stone Wall', tags: ['stone', 'wall'], url: 'https://cdn.example/good.png' },
          }),
        );
      }
      if (url === 'https://cdn.example/broken.png') return makeResponse({ error: 'gone' }, 404);
      if (url === 'https://cdn.example/good.png') return makeResponse(null, 200, png);
      return makeResponse({}, 404);
    };
    const projectRoot = path.join(tmpDir, 'project2');
    fs.mkdirSync(projectRoot, { recursive: true });
    const pipeline = buildPipeline(fetchImpl, projectRoot);

    const result = await pipeline.acquire({ request_id: 'r2', asset_type: 'texture', prompt: 'cracked stone wall' });

    expect(result.status).toBe('ready');
    if (result.status !== 'ready') return;
    expect(result.path).toContain(path.join('assets', 'external', 'good_asset'));
    const stats = pipeline.stats();
    expect(stats.attempts).toBe(2);
    expect(stats.successes).toBe(1);
    const entries = new ProvenanceLedger(path.join(projectRoot, 'provenance_ledger.json')).list();
    expect(entries.map((entry) => entry.asset_id)).toEqual(['good_asset']);
  });
});
