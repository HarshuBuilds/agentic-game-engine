// AGENTIC_ENGINE_MOD — expanded tool suite for agents beyond the basics.
import fs from 'node:fs';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { spawn } from 'node:child_process';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { z } from 'zod';
import type { ITool, ToolCategory, RiskLevel, ToolContext, ToolResult } from '../types.js';
import type { CustomToolStep } from './custom_tool_store.js';
import { PolicyEngine } from '../sandbox/policy.js';
import { magicType, sha256Hex } from '../../assets/downloader.js';
import { CustomToolStore, loadPersistedCustomTools, specToTool } from './custom_tool_store.js';
import { getToolRegistry } from '../tool_registry.js';

/** Hard cap for any single remote download. */
export const MAX_DOWNLOAD_BYTES = 32 * 1024 * 1024;
/** Hard cap for text returned to an agent. */
export const MAX_FETCH_CHARS = 60_000;

/* ----------------------------- small encoders ----------------------------- */

export function makePng(width: number, height: number, rgba: Uint8Array): Buffer {
  const rows: Buffer[] = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * 4);
    row[0] = 0;
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      row[1 + x * 4] = rgba[o];
      row[1 + x * 4 + 1] = rgba[o + 1];
      row[1 + x * 4 + 2] = rgba[o + 2];
      row[1 + x * 4 + 3] = rgba[o + 3];
    }
    rows.push(row);
  }
  const raw = Buffer.concat(rows);
  const chunk = (type: string, data: Buffer): Buffer => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const typeBuf = Buffer.from(type, 'ascii');
    const crcInput = Buffer.concat([typeBuf, data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(crcInput) >>> 0);
    return Buffer.concat([len, typeBuf, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  const idat = deflateSync(raw);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function crc32(buf: Buffer): number {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c;
}

export function makeWavSine(freqHz: number, seconds: number, sampleRate = 44100): Buffer {
  const n = Math.floor(sampleRate * seconds);
  const data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const v = Math.round(Math.sin((2 * Math.PI * freqHz * i) / sampleRate) * 8000);
    data.writeInt16LE(v, i * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

/* ------------------------------- helpers ---------------------------------- */

function resolveScoped(ctx: ToolContext, inputPath: string) {
  const root = path.resolve(ctx.workspace_root || process.cwd());
  const engine = new PolicyEngine(root);
  const abs = path.resolve(root, inputPath);
  const rel = path.relative(root, abs);
  const within = rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  return { root, engine, abs, within };
}

function scopedPath(inputPath: string | undefined, fallback: string): string {
  if (inputPath && inputPath.trim().length > 0) return inputPath;
  return fallback;
}

function fail(message: string): ToolResult {
  return { ok: false, error: { message } };
}

/* ------------------------------ network guard ------------------------------ */

const privateV4: Array<[string, number]> = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

function ipv4ToInt(ip: string): number {
  return ip.split('.').reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
}

/** True for loopback / link-local / private / reserved addresses (SSRF targets). */
export function isPrivateAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) {
    const value = ipv4ToInt(ip);
    return privateV4.some(([base, bits]) => {
      const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
      return (value & mask) === (ipv4ToInt(base) & mask);
    });
  }
  if (family === 6) {
    const lower = ip.toLowerCase();
    if (lower === '::' || lower === '::1') return true;
    if (lower.startsWith('fe80') || lower.startsWith('fc') || lower.startsWith('fd')) return true;
    // IPv4-mapped (::ffff:127.0.0.1)
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateAddress(mapped[1]);
    return false;
  }
  return false;
}

/**
 * Rejects non-HTTP(S) schemes and any URL that resolves to a loopback,
 * link-local, private or otherwise reserved address. Checked on the parsed
 * hostname *and* on the resolved address list so DNS rebinding tricks that use
 * a public name for a private A record are caught too.
 */
export async function assertPublicUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`invalid URL: ${rawUrl}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`blocked URL scheme '${parsed.protocol}' (only http/https allowed)`);
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (host.toLowerCase() === 'localhost' || host.toLowerCase().endsWith('.localhost')) {
    throw new Error(`blocked URL: '${parsed.hostname}' resolves to this machine`);
  }
  if (isIP(host) !== 0) {
    if (isPrivateAddress(host)) throw new Error(`blocked URL: '${host}' is a private/loopback address`);
    return parsed;
  }
  let addresses: Array<{ address: string }>;
  try {
    addresses = await lookup(host, { all: true });
  } catch (err) {
    throw new Error(`DNS lookup failed for '${host}': ${err instanceof Error ? err.message : String(err)}`);
  }
  for (const { address } of addresses) {
    if (isPrivateAddress(address)) {
      throw new Error(`blocked URL: '${host}' resolves to private address ${address}`);
    }
  }
  return parsed;
}

/** Reads a response body with a hard byte cap; aborts streaming past the cap. */
export async function readCapped(
  res: { headers: { get(name: string): string | null }; body: ReadableStream<Uint8Array> | null },
  cap: number,
): Promise<Buffer> {
  const declared = Number(res.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > cap) {
    throw new Error(`response too large (${declared} bytes > ${cap} byte limit)`);
  }
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > cap) {
      await reader.cancel().catch(() => undefined);
      throw new Error(`response exceeded ${cap} byte limit`);
    }
    parts.push(value);
  }
  return Buffer.concat(parts.map((p) => Buffer.from(p)), total);
}

function writeScoped(ctx: ToolContext, inputPath: string, data: Buffer | string): ToolResult {
  const { abs, within } = resolveScoped(ctx, inputPath);
  if (!within) return fail(`path '${inputPath}' escapes workspace root`);
  try {
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, data);
    return { ok: true, output: { path: abs, bytes: Buffer.byteLength(data) } };
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
}

function hexColor(hex: string): [number, number, number, number] {
  const h = hex.replace('#', '');
  if (h.length < 6) return [128, 128, 128, 255];
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 255];
}

/* ------------------------------- tool set ---------------------------------- */

export function createUtilityTools(deps: { workspaceRoot?: string } = {}): ITool[] {
  const root = deps.workspaceRoot || process.cwd();

  const webFetchUrl: ITool = {
    tool_id: 'web_fetch_url',
    name: 'Fetch Web URL',
    description: 'Fetches and returns the text content of a URL (web surfing).',
    category: 'communication',
    risk_level: 'LOW',
    inputs: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
    zodSchema: z.object({ url: z.string().url() }),
    outputs: { type: 'object', properties: { ok: { type: 'boolean' }, body: { type: 'string' } } },
    execution_timeout_ms: 30_000,
    async execute(inputs, ctx): Promise<ToolResult> {
      const { url } = inputs as { url: string };
      const signal = ctx?.signal;
      try {
        await assertPublicUrl(url);
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 25000);
        signal?.addEventListener('abort', () => ctrl.abort(), { once: true });
        try {
          const r = await fetch(url, { signal: ctrl.signal, redirect: 'follow' });
          const buf = await readCapped(r, MAX_FETCH_CHARS);
          return { ok: true, output: { ok: r.ok, status: r.status, body: buf.toString('utf8') } };
        } finally {
          clearTimeout(timer);
        }
      } catch (err) {
        return fail(`web fetch failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  };

  const commandRun: ITool = {
    tool_id: 'command_run',
    name: 'Run Command',
    description: 'Runs an allow-listed command inside the agent workspace and captures output.',
    category: 'system',
    risk_level: 'MEDIUM',
    inputs: {
      type: 'object',
      properties: { command: { type: 'string', description: 'Single command (no shell operators) with args' } },
      required: ['command'],
    },
    zodSchema: z.object({ command: z.string().min(1) }),
    outputs: { type: 'object', properties: { exit_code: { type: 'number' }, stdout: { type: 'string' }, stderr: { type: 'string' } } },
    execution_timeout_ms: 45_000,
    async execute(inputs, ctx): Promise<ToolResult> {
      const { command } = inputs as { command: string };
      const dangerous = /[;&|>`\n\r]|\brm\s+-rf\b|\bdel\s+\/[sq]\b/i;
      if (dangerous.test(command)) return fail('command contains disallowed shell operators');
      const parts = command.trim().split(/\s+/);
      const bin = parts[0];
      if (!bin) return fail('empty command');
      // Only real build/lint/engine executables — the interpreter escape hatches
      // (`node -e`, `python -c`, `npx <pkg>`, arbitrary `npm exec`) are refused
      // because they turn an allow-listed binary into arbitrary code execution.
      const ALLOWED_BIN = /^(g?make|godot|tsc|dotnet|cargo|git)$/i;
      const binName = bin.replace(/\.(exe|cmd|bat)$/i, '');
      if (!ALLOWED_BIN.test(binName)) {
        return fail(`command '${bin}' not allowed (whitelist: make, godot, tsc, dotnet, cargo, git)`);
      }
      if (/^(node|python3?|npm|npx|pip|pip3)$/i.test(binName)) return fail('interpreter binaries are not allowed');
      if (binName === 'git' && parts.slice(1).some((a) => /^(-c|--exec-path|--upload-pack|--receive-pack)$/i.test(a))) {
        return fail('git option overrides are not allowed');
      }
      // Commands run in the agent's workspace, not the server's launch directory.
      const cwd = path.resolve(ctx?.workspace_root || root);
      if (!fs.existsSync(cwd)) return fail(`workspace does not exist: ${cwd}`);
      const engine = new PolicyEngine(cwd);
      const decision = engine.checkCommand({ level: 4 }, command);
      if (!decision.allowed) return fail(`policy denied: ${decision.reason ?? 'command not permitted'}`);
      return new Promise((resolvePromise) => {
        const child = spawn(bin, parts.slice(1), { cwd, shell: false, windowsHide: true });
        let stdout = '';
        let stderr = '';
        const cap = 50_000;
        child.stdout?.on('data', (d: Buffer) => { if (stdout.length < cap) stdout += d.toString(); });
        child.stderr?.on('data', (d: Buffer) => { if (stderr.length < cap) stderr += d.toString(); });
        const timer = setTimeout(() => child.kill(), 40000);
        child.on('error', (err) => { clearTimeout(timer); resolvePromise(fail(`spawn error: ${err.message}`)); });
        child.on('close', (code) => {
          clearTimeout(timer);
          resolvePromise({ ok: code === 0, output: { exit_code: code ?? -1, stdout, stderr } });
        });
      });
    },
  };

  const scriptSyntaxCheck: ITool = {
    tool_id: 'script_syntax_check',
    name: 'Syntax Check Script',
    description: 'Checks a GDScript/JS file for balanced delimiters and required declarations.',
    category: 'code',
    risk_level: 'LOW',
    inputs: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    zodSchema: z.object({ path: z.string().min(1) }),
    outputs: { type: 'object', properties: { path: { type: 'string' }, valid: { type: 'boolean' }, issues: { type: 'array' } } },
    execution_timeout_ms: 10_000,
    async execute(inputs, ctx: ToolContext): Promise<ToolResult> {
      const { path: p } = inputs as { path: string };
      const s = resolveScoped(ctx, p);
      if (!s.within) return fail('path escapes workspace');
      let content: string;
      try {
        content = fs.readFileSync(s.abs, 'utf8');
      } catch (err) {
        return fail(String(err));
      }
      const issues: string[] = [];
      const opens = (content.match(/\(/g) ?? []).length - (content.match(/\)/g) ?? []).length;
      const braces = (content.match(/\{/g) ?? []).length - (content.match(/\}/g) ?? []).length;
      const brackets = (content.match(/\[/g) ?? []).length - (content.match(/\]/g) ?? []).length;
      if (opens !== 0) issues.push(`unbalanced parentheses (${opens})`);
      if (braces !== 0) issues.push(`unbalanced braces (${braces})`);
      if (brackets !== 0) issues.push(`unbalanced brackets (${brackets})`);
      if (p.endsWith('.gd') && !/\bfunc\b/.test(content)) issues.push('GDScript has no "func" declaration');
      if (p.endsWith('.gd') && !/^extends\b/m.test(content)) issues.push('GDScript missing "extends"');
      return { ok: true, output: { path: p, valid: issues.length === 0, issues } };
    },
  };

  const todoScan: ITool = {
    tool_id: 'todo_scan',
    name: 'Scan TODOs',
    description: 'Scans the workspace for TODO/FIXME/HACK comments in source files.',
    category: 'code',
    risk_level: 'LOW',
    inputs: { type: 'object', properties: { path: { type: 'string', description: 'Optional subdir' } } },
    zodSchema: z.object({ path: z.string().optional().default('.') }),
    outputs: { type: 'object', properties: { results: { type: 'array' } } },
    execution_timeout_ms: 20_000,
    async execute(inputs, ctx: ToolContext): Promise<ToolResult> {
      const { path: sub } = inputs as { path?: string };
      const s = resolveScoped(ctx, sub || '.');
      if (!s.within) return fail('path escapes workspace');
      const results: Array<{ file: string; line: number; text: string }> = [];
      const stack = [s.abs];
      const skip = new Set(['node_modules', '.git', '.godot', 'dist', 'dist-ui', '.agentic_engine_vcs']);
      while (stack.length > 0) {
        const dir = stack.pop() as string;
        let entries: fs.Dirent[];
        try {
          entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch {
          continue;
        }
        for (const e of entries) {
          const full = path.join(dir, e.name);
          if (e.isDirectory()) {
            if (!skip.has(e.name) && !e.name.startsWith('.')) stack.push(full);
          } else if (/\.(gd|ts|js|py|md|cs|gdscript)$/i.test(e.name)) {
            const lines = fs.readFileSync(full, 'utf8').split(/\r?\n/);
            lines.forEach((line, i) => {
              const m = line.match(/TODO|FIXME|HACK/);
              if (m) results.push({ file: path.relative(root, full).replace(/\\/g, '/'), line: i + 1, text: line.trim() });
            });
          }
        }
      }
      return { ok: true, output: { results, count: results.length } };
    },
  };

  const gddDraft: ITool = {
    tool_id: 'gdd_draft',
    name: 'Draft Game Design Doc',
    description: 'Writes a Game Design Document markdown from a one-line concept.',
    category: 'code',
    risk_level: 'MEDIUM',
    inputs: {
      type: 'object',
      properties: {
        concept: { type: 'string' },
        path: { type: 'string', description: 'Output path (default docs/gdd.md)' },
      },
      required: ['concept'],
    },
    zodSchema: z.object({ concept: z.string().min(1), path: z.string().optional().default('docs/gdd.md') }),
    outputs: { type: 'object', properties: { path: { type: 'string' }, bytes: { type: 'number' } } },
    execution_timeout_ms: 10_000,
    async execute(inputs, ctx: ToolContext): Promise<ToolResult> {
      const { concept, path: out } = inputs as { concept: string; path?: string };
      const doc = `# Game Design Document

## Elevator pitch
${concept}

## Core pillars
1. \`TBD placeholder — expand from concept\`
2. Player clarity first
3. Fun over fidelity

## Primary mechanics
- Movement
- Interaction
- Feedback loop

## MVP scope
- Single playable level
- Core loop demonstrated
- Placeholder assets (generated)

## Milestones
1. Prototype
2. Vertical slice
3. Content pass
4. Polish
`;
      return writeScoped(ctx, scopedPath(out, 'docs/gdd.md'), doc);
    },
  };

  const levelTilemap: ITool = {
    tool_id: 'level_tilemap',
    name: 'Generate Tilemap',
    description: 'Generates a deterministic tilemap JSON (grid) for a level.',
    category: 'game_engine',
    risk_level: 'MEDIUM',
    inputs: {
      type: 'object',
      properties: {
        width: { type: 'number' },
        height: { type: 'number' },
        seed: { type: 'number' },
        path: { type: 'string', description: 'Output path (default assets/levels/level_01.json)' },
      },
    },
    zodSchema: z.object({ width: z.number().int().min(8).max(256).default(32), height: z.number().int().min(8).max(256).default(18), seed: z.number().int().default(1), path: z.string().optional().default('assets/levels/level_01.json') }),
    outputs: { type: 'object', properties: { path: { type: 'string' }, cells: { type: 'number' } } },
    execution_timeout_ms: 15_000,
    async execute(inputs, ctx: ToolContext): Promise<ToolResult> {
      const { width, height, seed, path: out } = inputs as { width: number; height: number; seed: number; path?: string };
      // Deterministic PRNG (mulberry32)
      const rng = (() => {
        let a = seed >>> 0;
        return () => {
          a |= 0; a = (a + 0x6d2b79f5) | 0;
          let t = Math.imul(a ^ (a >>> 15), 1 | a);
          t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
          return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
      })();
      const grid: number[][] = [];
      for (let y = 0; y < height; y++) {
        const row: number[] = [];
        for (let x = 0; x < width; x++) {
          let tile = 0;
          if (y === height - 1 || y === height - 2) tile = 1; // ground
          else if (y === 0 || y === 1) tile = 2; // ceiling/sky border
          else if (x === 0 || x === width - 1) tile = 1; // walls
          else if (rng() < 0.015) tile = 3; // platform
          row.push(tile);
        }
        grid.push(row);
      }
      const payload = { version: 1, tile_size: 16, width, height, seed, grid, legend: { 0: 'empty', 1: 'solid', 2: 'deco', 3: 'platform' } };
      return writeScoped(ctx, scopedPath(out, 'assets/levels/level_01.json'), JSON.stringify(payload, null, 2));
    },
  };

  const imagePlaceholder: ITool = {
    tool_id: 'image_placeholder',
    name: 'Generate Image Placeholder',
    description: 'Writes a solid-color PNG placeholder for a sprite/texture.',
    category: 'game_engine',
    risk_level: 'MEDIUM',
    inputs: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        color: { type: 'string', description: 'Hex color, e.g. #ff00ff' },
        width: { type: 'number' },
        height: { type: 'number' },
      },
      required: ['path'],
    },
    zodSchema: z.object({ path: z.string().min(1), color: z.string().regex(/^#?[0-9a-fA-F]{6}$/).default('#6366f1'), width: z.number().int().min(1).max(1024).default(64), height: z.number().int().min(1).max(1024).default(64) }),
    outputs: { type: 'object', properties: { path: { type: 'string' }, bytes: { type: 'number' } } },
    execution_timeout_ms: 15_000,
    async execute(inputs, ctx: ToolContext): Promise<ToolResult> {
      const { path: out, color, width, height } = inputs as { path: string; color: string; width: number; height: number };
      const [r, g, b, a] = hexColor(color);
      const px = Buffer.alloc(width * height * 4);
      for (let i = 0; i < width * height; i++) {
        px[i * 4] = r; px[i * 4 + 1] = g; px[i * 4 + 2] = b; px[i * 4 + 3] = a;
      }
      return writeScoped(ctx, out, makePng(width, height, px));
    },
  };

  const textureChecker: ITool = {
    tool_id: 'texture_checker',
    name: 'Generate Checker Texture',
    description: 'Writes a checkerboard PNG texture (useful as a placeholder).',
    category: 'game_engine',
    risk_level: 'MEDIUM',
    inputs: { type: 'object', properties: { path: { type: 'string' }, size: { type: 'number' }, cell: { type: 'number' } } },
    zodSchema: z.object({ path: z.string().min(1).default('assets/textures/checker.png'), size: z.number().int().min(4).max(1024).default(128), cell: z.number().int().min(2).max(64).default(16) }),
    outputs: { type: 'object', properties: { path: { type: 'string' }, bytes: { type: 'number' } } },
    execution_timeout_ms: 15_000,
    async execute(inputs, ctx: ToolContext): Promise<ToolResult> {
      const { path: out, size, cell } = inputs as { path: string; size: number; cell: number };
      const px = Buffer.alloc(size * size * 4);
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const on = Math.floor(x / cell) % 2 === Math.floor(y / cell) % 2;
          const o = (y * size + x) * 4;
          px[o] = on ? 190 : 90; px[o + 1] = on ? 120 : 60; px[o + 2] = on ? 255 : 120; px[o + 3] = 255;
        }
      }
      return writeScoped(ctx, out, makePng(size, size, px));
    },
  };

  const audioNote: ITool = {
    tool_id: 'audio_note',
    name: 'Generate Audio Tone',
    description: 'Writes a short sine-tone WAV file (placeholder SFX/music).',
    category: 'game_engine',
    risk_level: 'MEDIUM',
    inputs: { type: 'object', properties: { path: { type: 'string' }, freq: { type: 'number' }, seconds: { type: 'number' } } },
    zodSchema: z.object({ path: z.string().min(1).default('assets/audio/tone.wav'), freq: z.number().min(20).max(20000).default(440), seconds: z.number().min(0.05).max(20).default(1) }),
    outputs: { type: 'object', properties: { path: { type: 'string' }, bytes: { type: 'number' } } },
    execution_timeout_ms: 15_000,
    async execute(inputs, ctx: ToolContext): Promise<ToolResult> {
      const { path: out, freq, seconds } = inputs as { path: string; freq: number; seconds: number };
      return writeScoped(ctx, out, makeWavSine(freq, seconds));
    },
  };

  const npcArchetype: ITool = {
    tool_id: 'npc_archetype',
    name: 'Generate NPC Archetype',
    description: 'Writes a deterministic NPC archetype config JSON.',
    category: 'game_engine',
    risk_level: 'MEDIUM',
    inputs: { type: 'object', properties: { path: { type: 'string' }, name: { type: 'string' }, role: { type: 'string' } } },
    zodSchema: z.object({ path: z.string().optional().default('assets/npc/archetype.json'), name: z.string().min(1).default('Villager'), role: z.string().default('villager') }),
    outputs: { type: 'object', properties: { path: { type: 'string' } } },
    execution_timeout_ms: 10_000,
    async execute(inputs, ctx: ToolContext): Promise<ToolResult> {
      const { path: out, name, role } = inputs as { path: string; name: string; role: string };
      let seed = 0;
      for (const ch of name) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
      const stats = {
        health: 50 + (seed % 50),
        energy: 40 + (seed % 60),
        sociability: 30 + ((seed >>> 3) % 70),
      };
      const facts = role === 'guard' ? ['Patrols the gate.', 'Keeps the peace.'] : role === 'merchant' ? ['Sells wares.', 'Travels between towns.'] : ['Likes the weather here.', 'Knows local gossip.'];
      return writeScoped(ctx, out || 'assets/npc/archetype.json', JSON.stringify({ name, role, seed, stats, initial_facts: facts }, null, 2));
    },
  };

  const assetList: ITool = {
    tool_id: 'asset_list_external',
    name: 'List External Assets',
    description: 'Lists imported/placeholder assets in assets/external.',
    category: 'game_engine',
    risk_level: 'LOW',
    inputs: { type: 'object', properties: {} },
    zodSchema: z.object({}),
    outputs: { type: 'object', properties: { assets: { type: 'array' } } },
    execution_timeout_ms: 10_000,
    async execute(_inputs, ctx: ToolContext): Promise<ToolResult> {
      const s = resolveScoped(ctx, 'assets/external');
      if (!s.within) return fail('invalid path');
      if (!fs.existsSync(s.abs)) return { ok: true, output: { assets: [] } };
      const assets = fs.readdirSync(s.abs).map((n) => ({ name: n }));
      return { ok: true, output: { assets } };
    },
  };

  const assetPlaceholder: ITool = {
    tool_id: 'asset_placeholder',
    name: 'Create Placeholder Asset',
    description: 'Creates a placeholder asset (PNG/WAV) inside assets/external for the agent to reference.',
    category: 'game_engine',
    risk_level: 'MEDIUM',
    inputs: {
      type: 'object',
      properties: { name: { type: 'string' }, kind: { type: 'string', enum: ['image', 'audio'] }, color: { type: 'string' }, freq: { type: 'number' } },
      required: ['name'],
    },
    zodSchema: z.object({ name: z.string().min(1), kind: z.enum(['image', 'audio']).default('image'), color: z.string().regex(/^#?[0-9a-fA-F]{6}$/).default('#8b5cf6'), freq: z.number().default(440) }),
    outputs: { type: 'object', properties: { path: { type: 'string' } } },
    execution_timeout_ms: 15_000,
    async execute(inputs, ctx: ToolContext): Promise<ToolResult> {
      const { name, kind, color, freq } = inputs as { name: string; kind: 'image' | 'audio'; color: string; freq: number };
      const safe = name.replace(/[^a-zA-Z0-9_-]/g, '_');
      const [r, g, b, a] = hexColor(color);
      const px = Buffer.alloc(64 * 64 * 4);
      for (let i = 0; i < 64 * 64; i++) { px[i * 4] = r; px[i * 4 + 1] = g; px[i * 4 + 2] = b; px[i * 4 + 3] = a; }
      const out = kind === 'audio' ? `assets/external/${safe}.wav` : `assets/external/${safe}.png`;
      const data = kind === 'audio' ? makeWavSine(freq, 1) : makePng(64, 64, px);
      return writeScoped(ctx, out, data);
    },
  };

  const promiseRunner: ITool = {
    tool_id: 'promise_resolve',
    name: 'Resolve Promise (test)',
    description: 'Internal: echoes a value (used by orchestration tests).',
    category: 'system',
    risk_level: 'LOW',
    inputs: { type: 'object', properties: { value: { type: 'string' } } },
    zodSchema: z.object({ value: z.string().default('ok') }),
    outputs: { type: 'object', properties: { value: { type: 'string' } } },
    execution_timeout_ms: 5_000,
    async execute(inputs, _ctx): Promise<ToolResult> {
      return { ok: true, output: { value: (inputs as { value?: string }).value ?? 'ok' } };
    },
  };

  const webSearch: ITool = {
    tool_id: 'web_search',
    name: 'Web Search',
    description: 'Searches the web (DuckDuckGo lite) and returns top result titles and URLs.',
    category: 'communication',
    risk_level: 'LOW',
    inputs: { type: 'object', properties: { query: { type: 'string' }, n: { type: 'number' } }, required: ['query'] },
    zodSchema: z.object({ query: z.string().min(2), n: z.number().int().min(1).max(10).default(5) }),
    outputs: { type: 'object', properties: { results: { type: 'array' } } },
    execution_timeout_ms: 30_000,
    async execute(inputs, ctx): Promise<ToolResult> {
      const { query, n } = inputs as { query: string; n: number };
      try {
        const url = `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`;
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 25000);
        ctx?.signal?.addEventListener('abort', () => ctrl.abort(), { once: true });
        const r = await fetch(url, { signal: ctrl.signal, headers: { 'user-agent': 'Mozilla/5.0' } });
        const html = (await readCapped(r, 2 * 1024 * 1024)).toString('utf8');
        clearTimeout(timer);
        // Parse results from the lite HTML layout.
        const results: Array<{ title: string; url: string }> = [];
        const linkRe = /<a[^>]+class="result-link"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
        let m: RegExpExecArray | null;
        while ((m = linkRe.exec(html)) && results.length < n) {
          const title = m[2].replace(/<[^>]+>/g, '').trim();
          if (title) results.push({ title, url: m[1] });
        }
        if (results.length === 0) {
          // Fallback: pull any external links.
          const anyLink = /<a[^>]+href="(http[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
          while ((m = anyLink.exec(html)) && results.length < n) {
            const title = m[2].replace(/<[^>]+>/g, '').trim();
            if (title && !m[1].includes('duckduckgo.com')) results.push({ title, url: m[1] });
          }
        }
        return { ok: true, output: { query, results } };
      } catch (err) {
        return fail(`web search failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  };

const assetDownloadUrl: ITool = {
    tool_id: 'asset_download_url',
    name: 'Download Asset from URL',
    description: 'Downloads an asset (image/audio/model) from a web URL, validates it by magic bytes, and saves it into assets/external for use in the game.',
    category: 'game_engine',
    risk_level: 'MEDIUM',
    inputs: {
      type: 'object',
      properties: {
        url: { type: 'string' },
        name: { type: 'string', description: 'Output file name (without extension unless you want to keep it)' },
      },
      required: ['url'],
    },
    zodSchema: z.object({ url: z.string().url(), name: z.string().min(1).default('downloaded') }),
    outputs: { type: 'object', properties: { path: { type: 'string' }, type: { type: 'string' }, bytes: { type: 'number' } } },
    execution_timeout_ms: 60_000,
    async execute(inputs, ctx: ToolContext): Promise<ToolResult> {
      const { url, name } = inputs as { url: string; name: string };
      try {
        await assertPublicUrl(url);
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 55000);
        ctx?.signal?.addEventListener('abort', () => ctrl.abort(), { once: true });
        const r = await fetch(url, { signal: ctrl.signal, redirect: 'follow' });
        if (!r.ok) {
          clearTimeout(timer);
          return fail(`download failed: HTTP ${r.status}`);
        }
        const buf = await readCapped(r, MAX_DOWNLOAD_BYTES);
        clearTimeout(timer);
        const kind = magicType(buf);
        const ALLOWED = new Set(['png', 'jpeg', 'gif', 'wav', 'ogg', 'glb']);
        if (!ALLOWED.has(kind)) return fail(`unrecognized/unsupported content type '${kind}' (allowed: ${[...ALLOWED].join(', ')}) — refusing to save`);
        const safeName = name.replace(/[^a-zA-Z0-9_-]/g, '_');
        const safeKind = kind === 'jpeg' ? 'jpg' : kind;
        const outPath = `assets/external/${safeName}.${safeKind}`;
        const { abs, within } = resolveScoped(ctx, outPath);
        if (!within) return fail('path escapes workspace');
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, buf);
        // small provenance + meta record
        const meta = { source_url: url, sha256: sha256Hex(buf), size: buf.length, downloaded_at: new Date().toISOString() };
        fs.writeFileSync(path.join(path.dirname(abs), `${safeName}.meta.json`), JSON.stringify(meta, null, 2));
        return { ok: true, output: { path: outPath, type: kind, bytes: buf.length } };
      } catch (err) {
        return fail(`asset download failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  };

const customToolRegister: ITool = {
    tool_id: 'custom_tool_register',
    name: 'Register Custom Tool/Skill',
    description:
      'Registers a reusable declarative tool/skill and persists it (reloaded on every start). Provide ordered steps: read_file, list_dir, write_file, http_get or value. Paths are workspace-relative; `{{input_name}}` placeholders are filled from the call inputs.',
    category: 'system',
    risk_level: 'HIGH',
    requires_approval: true,
    inputs: {
      type: 'object',
      properties: {
        tool_id: { type: 'string', description: 'Lowercase id, e.g. my_cool_tool' },
        name: { type: 'string' },
        description: { type: 'string' },
        category: { type: 'string', enum: ['filesystem', 'game_engine', 'code', 'communication', 'system'] },
        risk_level: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] },
        steps: { type: 'array', description: 'Ordered declarative steps' },
      },
      required: ['tool_id', 'description', 'steps'],
    },
    zodSchema: z.object({
      tool_id: z.string().regex(/^[a-z0-9_]{1,64}$/),
      name: z.string().optional(),
      description: z.string().min(1),
      category: z.enum(['filesystem', 'game_engine', 'code', 'communication', 'system']).optional(),
      risk_level: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).optional(),
      steps: z
        .array(
          z.discriminatedUnion('op', [
            z.object({ op: z.literal('read_file'), path: z.string().min(1) }),
            z.object({ op: z.literal('list_dir'), path: z.string().min(1) }),
            z.object({ op: z.literal('write_file'), path: z.string().min(1), content: z.string() }),
            z.object({ op: z.literal('http_get'), url: z.string().url() }),
            z.object({ op: z.literal('value'), value: z.string() }),
          ]),
        )
        .min(1)
        .max(32),
    }),
    outputs: { type: 'object', properties: { tool_id: { type: 'string' }, persisted: { type: 'boolean' }, total_tools: { type: 'number' } } },
    execution_timeout_ms: 10_000,
    async execute(inputs, ctx: ToolContext): Promise<ToolResult> {
      const src = inputs as {
        tool_id: string;
        name?: string;
        description: string;
        category?: ToolCategory;
        risk_level?: RiskLevel;
        steps: CustomToolStep[];
      };
      const spec = {
        tool_id: src.tool_id,
        name: src.name,
        description: src.description,
        category: src.category,
        risk_level: src.risk_level,
        steps: src.steps,
      };
      try {
        const registry = getToolRegistry();
        const newTool = specToTool(spec);
        if (registry.get(newTool.tool_id)) registry.unregister(newTool.tool_id);
        registry.register(newTool);
        const store = new CustomToolStore(ctx.workspace_root || process.cwd());
        store.add(spec);
        return { ok: true, output: { tool_id: newTool.tool_id, persisted: true, total_tools: registry.list().length } };
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  };

  return [
    webFetchUrl,
    webSearch,
    assetDownloadUrl,
    commandRun,
    scriptSyntaxCheck,
    todoScan,
    gddDraft,
    levelTilemap,
    imagePlaceholder,
    textureChecker,
    audioNote,
    npcArchetype,
    assetList,
    assetPlaceholder,
    customToolRegister,
  ];
}

/** Loads `.agentic_tools.json` from `workspaceRoot` into the shared registry (startup path). */
export function registerPersistedCustomTools(workspaceRoot: string): number {
  return loadPersistedCustomTools(workspaceRoot, getToolRegistry());
}