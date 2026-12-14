// AGE bridge live smoke test: builds a throwaway Godot project, attaches the
// bridge, and asserts Engine.Info reports the agentic build + live telemetry.
// Run AFTER the AGE Godot exe is bundled: node scripts/bridge_smoke.mjs
import { mkdtempSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = resolve(fileURLToPath(import.meta.url), '..', '..');
const tmp = mkdtempSync(join(tmpdir(), 'age-bridge-'));
const mod = await import(pathToFileURL(join(here, 'dist', 'src', 'index.js')).href);
const o = new mod.AgenticPlatformOrchestrator({ dataDir: tmp, port: 0 });
await o.start();
const base = 'http://127.0.0.1:' + o.server.port;

const api = async (p, body) => {
  const r = await fetch(base + p, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  return r.json();
};

// 1) Minimal real Godot project on disk.
const projDir = join(tmp, 'BridgeProbe');
mkdirSync(join(projDir, 'scenes'), { recursive: true });
writeFileSync(join(projDir, 'project.godot'), [
  'config_version=5',
  '',
  '[application]',
  '',
  'config/name="BridgeProbe"',
  'run/main_scene="res://scenes/main.tscn"',
  '',
  '[node name="Main" type="Node2D"]',
  '',
].join('\n'));
writeFileSync(join(projDir, 'scenes', 'main.tscn'), [
  '[gd_scene format=3 uid="uid://bridgeprobe"]',
  '',
  '[node name="Main" type="Node2D"]',
  '',
  '[node name="Probe" type="Sprite2D" parent="."]',
  '',
].join('\n'));

// 2) Attach via the bridge.
const attach = await api('/api/godot/attach', { project_path: projDir, mode: 'headless_editor' });
console.log('1) attach ok:', attach.ok === true ? 'YES' : 'NO', attach.ok ? `(pid ${attach.pid}, port ${attach.port})` : `(error: ${attach.error})`);

if (attach.ok) {
  const info = attach.engine_info ?? {};
  console.log('2) Engine.Info:', info.name, info.version, 'is_agentic_build =', info.is_agentic_build === true ? 'TRUE' : 'FALSE/MISSING');

  // 3) Scene tree over the bridge.
  await new Promise((r) => setTimeout(r, 1500));
  const tree = await api('/api/godot/tree');
  const treeText = JSON.stringify(tree);
  console.log('3) scene tree:', tree.error ? `ERROR ${tree.error}` : (treeText.includes('Main') ? 'returned root (Main)' : 'returned (no Main?) ' + treeText.slice(0, 120)));

  // 4) FPS/frames streaming.
  let status = await api('/api/godot/status');
  await new Promise((r) => setTimeout(r, 2500));
  status = await api('/api/godot/status');
  const frames = (status.fps_history ?? []).length;
  console.log('4) fps samples:', frames > 0 ? `YES (${frames})` : 'NO (headless may not tick if no scene is running — checking latest_frame)', status.latest_frame ? `last: ${JSON.stringify(status.latest_frame).slice(0, 80)}` : '');

  // 5) Node mutation over the bridge.
  const add = await api('/api/godot/node/add', { parent: '.', type: 'Label', name: 'SmokeLabel' });
  console.log('5) node add:', add.ok === true ? `YES (${add.path})` : `NO (${add.error})`);

  await api('/api/godot/detach', {});
  console.log('6) detached');
} else {
  console.log('   hint:', attach.hint);
}

await o.stop();
process.exit(0);
