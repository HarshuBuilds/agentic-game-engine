import { spawn } from 'node:child_process';

export function revealInExplorer(p: string): void {
  try {
    if (process.platform === 'win32') {
      const child = spawn('explorer.exe', ['/select,', p], { detached: true, stdio: 'ignore' });
      child.unref();
    } else if (process.platform === 'darwin') {
      const child = spawn('open', ['-R', p], { detached: true, stdio: 'ignore' });
      child.unref();
    } else {
      const child = spawn('xdg-open', [p], { detached: true, stdio: 'ignore' });
      child.unref();
    }
  } catch (error) {
    console.warn('revealInExplorer failed:', error);
  }
}
