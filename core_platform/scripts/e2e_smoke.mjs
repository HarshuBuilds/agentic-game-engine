import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { existsSync, statSync } from 'node:fs';

const here = resolve(fileURLToPath(import.meta.url), '..', '..');
const tmp = mkdtempSync(join(tmpdir(), 'age-e2e-'));
const mod = await import(pathToFileURL(join(here, 'dist', 'src', 'index.js')).href);
const o = new mod.AgenticPlatformOrchestrator({ dataDir: tmp, port: 0 });
await o.start();
const base = 'http://127.0.0.1:' + o.server.port;

const api = async (p, body) => {
  const r = await fetch(base + p, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  return r.json();
};

const projDir = join(tmp, 'Neon');
const created = await api('/api/projects', { name: 'Neon Drift', path: projDir, templateId: 'platformer_2d' });
const pid = created.project?.project_id;
console.log('1) project created:', pid ? 'YES' : 'NO');

const loop = await api('/api/loop/run', { project_id: pid, prompt: 'add a coin pickup with gravity', phase_timeout_ms: 15000 });
const lid = loop.loop_id;
console.log('2) loop started:', lid ? 'YES' : 'NO');

let job;
for (let i = 0; i < 60; i++) {
  await new Promise((r) => setTimeout(r, 500));
  job = await api('/api/jobs/' + lid);
  if (job.status !== 'running') break;
}
console.log('3) loop status:', job.status);

const gen = await api('/api/tools/asset_placeholder/execute', { inputs: { name: 'coin', kind: 'image', color: '#ffcc00' }, workspace_root: projDir, approved: true });
const pngPath = join(projDir, 'assets', 'external', 'coin.png');
console.log('4) asset placeholder ok:', gen.ok ? 'YES' : 'NO', existsSync(pngPath) ? `(png ${statSync(pngPath).size}B)` : '(no file)');

const tools = await api('/api/tools');
console.log('5) tools registered:', tools.tools.length);

await o.stop();
process.exit(0);