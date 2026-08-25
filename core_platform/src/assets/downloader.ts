import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import type { DownloadResult, FetchImpl } from './types.js';

const LOCAL_FILE_HEADER_SIGNATURE = 0x04034b50;
const METHOD_STORED = 0;
const METHOD_DEFLATE = 8;
const MAX_ENTRY_BYTES = 50 * 1024 * 1024;
const MAX_TOTAL_UNCOMPRESSED_BYTES = 200 * 1024 * 1024;

export function sha256Hex(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

export function magicType(buf: Buffer): string {
  if (buf.length >= 4) {
    const head = buf.subarray(0, 4);
    if (head.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return 'png';
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
    const ascii4 = buf.toString('latin1', 0, 4);
    if (ascii4 === 'GIF8') return 'gif';
    if (ascii4 === 'RIFF' && buf.length >= 12 && buf.toString('latin1', 8, 12) === 'WAVE') return 'wav';
    if (ascii4 === 'OggS') return 'ogg';
    if (ascii4 === 'PK\u0003\u0004') return 'zip';
    if (ascii4 === 'glTF') return 'glb';
  }
  let printable = buf.length > 0;
  for (const byte of buf) {
    if ((byte >= 0x20 && byte <= 0x7e) || byte === 0x09 || byte === 0x0a || byte === 0x0d) continue;
    printable = false;
    break;
  }
  return printable ? 'text' : 'binary';
}

export function assertMagic(buf: Buffer, expected: string | string[]): void {
  const allowed = Array.isArray(expected) ? expected : [expected];
  const actual = magicType(buf);
  if (!allowed.includes(actual)) {
    throw new Error(`file magic mismatch: expected ${allowed.join('|')} but detected ${actual}`);
  }
}

export function isZip(buf: Buffer): boolean {
  return magicType(buf) === 'zip';
}

function sanitizeEntryName(name: string): string {
  const normalized = name.replace(/\\/g, '/');
  if (/^\/|^[a-zA-Z]:/.test(normalized)) {
    throw new Error(`unsafe zip entry name: ${name}`);
  }
  for (const segment of normalized.split('/')) {
    if (segment === '..' || segment === '') {
      throw new Error(`unsafe zip entry name: ${name}`);
    }
  }
  return normalized;
}

export function extractZip(zipPath: string, destDir: string): string[] {
  const archive = fs.readFileSync(zipPath);
  fs.mkdirSync(destDir, { recursive: true });
  const written: string[] = [];
  let totalUncompressed = 0;
  let offset = 0;
  while (offset + 30 <= archive.length) {
    if (archive.readUInt32LE(offset) !== LOCAL_FILE_HEADER_SIGNATURE) break;
    const method = archive.readUInt16LE(offset + 8);
    const compressedSize = archive.readUInt32LE(offset + 18);
    const uncompressedSize = archive.readUInt32LE(offset + 22);
    const nameLength = archive.readUInt16LE(offset + 26);
    const extraLength = archive.readUInt16LE(offset + 28);
    const dataStart = offset + 30 + nameLength + extraLength;
    if (dataStart + compressedSize > archive.length) break;
    offset = dataStart + compressedSize;
    if (!Number.isFinite(compressedSize) || compressedSize === 0) continue;
    const entryName = sanitizeEntryName(archive.toString('utf8', dataStart - extraLength - nameLength, dataStart - extraLength));
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MAX_TOTAL_UNCOMPRESSED_BYTES) {
      throw new Error('zip exceeds total uncompressed size limit of 200MB');
    }
    if (uncompressedSize > MAX_ENTRY_BYTES) continue;
    const payload = archive.subarray(dataStart, dataStart + compressedSize);
    let contents: Buffer;
    if (method === METHOD_STORED) {
      contents = Buffer.from(payload);
    } else if (method === METHOD_DEFLATE) {
      contents = inflateRawSync(payload);
    } else {
      continue;
    }
    const outPath = path.join(destDir, ...entryName.split('/'));
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, contents);
    written.push(outPath);
  }
  return written;
}

export class SafeDownloader {
  private readonly fetchImpl: FetchImpl;
  private readonly maxBytes: number;

  constructor(fetchImpl: FetchImpl = fetch, opts?: { maxBytes?: number }) {
    this.fetchImpl = fetchImpl;
    this.maxBytes = opts?.maxBytes ?? 5_000_000;
  }

  async downloadTo(url: string, destDir: string): Promise<DownloadResult> {
    fs.mkdirSync(destDir, { recursive: true });
    const response = await this.fetchImpl(url);
    if (!response.ok) {
      throw new Error(`download failed with status ${response.status} for ${url}`);
    }
    const declaredLength = Number(response.headers.get('content-length') ?? '0');
    if (Number.isFinite(declaredLength) && declaredLength > this.maxBytes) {
      throw new Error(`download exceeds maxBytes limit (${declaredLength} > ${this.maxBytes})`);
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > this.maxBytes) {
      throw new Error(`download exceeds maxBytes limit (${buffer.length} > ${this.maxBytes})`);
    }
    let fileName: string;
    try {
      fileName = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() ?? '');
    } catch {
      fileName = '';
    }
    const safeName = path.basename(fileName).replace(/[^\w.\-]+/g, '_').replace(/^\.+/, '') || 'download.bin';
    const targetPath = path.join(destDir, safeName);
    fs.writeFileSync(targetPath, buffer);
    return { path: targetPath, bytes: buffer.length, sha256: sha256Hex(buffer) };
  }

  extractZip(zipPath: string, destDir: string): string[] {
    return extractZip(zipPath, destDir);
  }
}
