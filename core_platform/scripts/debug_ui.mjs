import { chromium } from 'playwright';
import { pathToFileURL } from 'node:url';
import * as path from 'node:path';

const ui = pathToFileURL(path.resolve('dist-ui/index.html')).href;
const browser = await chromium.launch();
const page = await browser.newPage();
page.on('console', (m) => console.log('[console]', m.type(), m.text().slice(0, 400)));
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 600)));
page.on('requestfailed', (r) => console.log('[reqfail]', r.url().slice(-90), r.failure()?.errorText));
await page.goto(ui);
await page.waitForTimeout(2500);
const html = await page.content();
console.log('body length:', html.length);
console.log('root empty?', (html.match(/<div id="root"><\/div>/) ?? ['rendered']).length === 2);
await browser.close();
