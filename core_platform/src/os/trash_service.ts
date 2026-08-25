import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const TRASH_DIR_NAME = '.agentic_trash';

function runPowerShell(command: string): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const settle = (value: boolean) => {
      if (!settled) {
        settled = true;
        resolve(value);
      }
    };
    try {
      const child = spawn('powershell.exe', ['-NoProfile', '-Command', command], { stdio: 'ignore' });
      child.on('error', () => settle(false));
      child.on('close', (code) => settle(code === 0));
    } catch {
      settle(false);
    }
  });
}

function recycleViaWindows(targetPath: string, isDirectory: boolean): Promise<boolean> {
  const escaped = targetPath.replace(/'/g, "''");
  const method = isDirectory ? 'DeleteDirectory' : 'DeleteFile';
  const command =
    `Add-Type -AssemblyName Microsoft.VisualBasic; ` +
    `[Microsoft.VisualBasic.FileIO.FileSystem]::${method}('${escaped}','OnlyErrorDialogs','SendToRecycleBin')`;
  return runPowerShell(command);
}

function uniqueTrashDestination(trashDir: string, baseName: string): string {
  let candidate = path.join(trashDir, baseName);
  if (!fs.existsSync(candidate)) return candidate;
  const extension = path.extname(baseName);
  const stem = baseName.slice(0, baseName.length - extension.length);
  for (let attempt = 1; attempt < 1000; attempt += 1) {
    candidate = path.join(trashDir, `${stem}_${Date.now()}_${attempt}${extension}`);
    if (!fs.existsSync(candidate)) return candidate;
  }
  throw new Error(`Could not find free trash destination for ${baseName}`);
}

export async function moveToTrash(p: string): Promise<boolean> {
  let stats: fs.Stats;
  try {
    stats = fs.statSync(p);
  } catch {
    return false;
  }

  if (process.platform === 'win32') {
    const recycled = await recycleViaWindows(p, stats.isDirectory());
    if (recycled) return true;
  }

  try {
    const trashDir = path.join(path.dirname(p), TRASH_DIR_NAME);
    fs.mkdirSync(trashDir, { recursive: true });
    const destination = uniqueTrashDestination(trashDir, path.basename(p));
    fs.renameSync(p, destination);
    return true;
  } catch (error) {
    console.warn(`moveToTrash failed for ${p}:`, error);
    return false;
  }
}
