import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const __filename = fileURLToPath(import.meta.url);
const realRoot = path.resolve(path.dirname(__filename), '..');
const outDir = path.resolve(realRoot, '..', 'docs', 'dev');
fs.mkdirSync(outDir, { recursive: true });
const distUi = path.join(realRoot, 'dist-ui');

function mimeFor(ext) {
  return ({ '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' }[ext] ?? 'application/octet-stream');
}

function startStatic(dir, port = 7498) {
  const srv = http.createServer((req, res) => {
    let p = decodeURIComponent((req.url ?? '/').split('?')[0]);
    if (p === '/') p = '/index.html';
    const file = path.join(dir, p);
    if (!file.startsWith(dir)) { res.writeHead(403); res.end(); return; }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'Content-Type': mimeFor(path.extname(file)), 'Access-Control-Allow-Origin': '*' });
      res.end(data);
    });
  });
  return new Promise((resolve) => srv.listen(port, '127.0.0.1', () => resolve(srv)));
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'age-shot-'));
const backendModule = await import(pathToFileURL(path.join(realRoot, 'dist', 'src', 'index.js')).href);
const { AgenticPlatformOrchestrator } = backendModule;
const orchestrator = new AgenticPlatformOrchestrator({ port: 7420, dbPath: path.join(tmp, 'hub.db'), dataDir: tmp });
const port = await orchestrator.start();
console.log('backend on', port);

const uiServer = await startStatic(distUi, 7498);
console.log('static on http://127.0.0.1:7498');

const seed = async (name, templateId) => {
  const dir = path.join(tmp, name.replace(/\s+/g, '_'));
  fs.mkdirSync(dir, { recursive: true });
  await fetch(`http://127.0.0.1:${port}/api/projects`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, path: dir, templateId }),
  }).then(r => r.json()).then(j => console.log('seed', name, j.project?.project_id ?? j.error));
};
await seed('Neon Drift', 'platformer_2d');
await seed('Skyward Ruins', 'sandbox_3d');

const browser = await chromium.launch();
async function shot(name, fn) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('console', m => { if (m.type() === 'error') console.log('[page]', m.text().slice(0, 300)); });
  await page.goto('http://127.0.0.1:7498/index.html');
  await page.waitForTimeout(1500);
  if (fn) await fn(page);
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(outDir, name), fullPage: false });
  await page.close();
  console.log('captured', name);
}

await shot('01_hub_projects.png');
await shot('02_new_project_modal.png', async (page) => {
  const btn = page.getByRole('button', { name: /\+? *New Project/ }).first();
  if (await btn.count() > 0) await btn.click();
  await page.waitForTimeout(800);
});
await shot('03_agent_console.png', async (page) => {
  const tab = page.getByText('Agent Console').first();
  if (await tab.count() > 0) await tab.click();
  await page.waitForTimeout(1000);
});
await shot('04_security.png', async (page) => {
  const tab = page.getByText('Security').first();
  if (await tab.count() > 0) await tab.click();
  await page.waitForTimeout(800);
});
await shot('05_settings_llm.png', async (page) => {
  const tab = page.getByText('Settings').first();
  if (await tab.count() > 0) await tab.click();
  await page.waitForTimeout(600);
  const llm = page.getByText('LLM').first();
  if (await llm.count() > 0) await llm.click();
  await page.waitForTimeout(800);
});

await browser.close();
uiServer.close();
await orchestrator.stop();
console.log('screenshots written to', outDir);
