import puppeteer from 'puppeteer-core';
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// repo 根目錄，也就是要載入的未封裝擴充套件。
export const EXT = fileURLToPath(new URL('../..', import.meta.url));

// 本機安裝的 Chrome（puppeteer-core 不下載瀏覽器）。其他位置用環境變數 CHROME_PATH 指定。
const DEFAULT_CHROME = {
  darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  win32: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  linux: '/usr/bin/google-chrome',
};
export const CHROME = process.env.CHROME_PATH || DEFAULT_CHROME[process.platform];

// 截圖存到 tests/e2e/screenshots/（不進版控），方便人工檢查畫面。
const SCREENSHOT_DIR = fileURLToPath(new URL('./screenshots/', import.meta.url));
export function shot(name) {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  return path.join(SCREENSHOT_DIR, name);
}

export const PAGE_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>Test Article</title>
<style>body{font:18px/1.6 Georgia;margin:40px;max-width:700px} p{all:revert}</style></head><body>
<h1 id="h">Hypertension treatment</h1>
<p id="p1">The doctor prescribed antibiotics for the infection. The server stores user information in memory.</p>
<p id="p2">Read the <a id="link" href="/other.html">linked article about medicine</a> for details.</p>
<p id="zh">這是一段純中文的文字，沒有任何英文字母。</p>
<p id="num">12345 67890</p>
<iframe id="frame" src="/frame.html" style="width:600px;height:200px"></iframe>
<div style="height:1500px"></div>
</body></html>`;
const FRAME_HTML = `<!doctype html><meta charset="utf-8"><p id="fp">Exercise improves blood circulation.</p>`;

export function startServer() {
  return new Promise((resolve) => {
    const hits = [];
    const srv = http.createServer((req, res) => {
      hits.push(req.url);
      res.setHeader('content-type', 'text/html; charset=utf-8');
      if (req.url.startsWith('/csp')) res.setHeader('content-security-policy', "default-src 'none'; style-src 'self'; img-src 'self'");
      if (req.url.startsWith('/frame.html')) res.end(FRAME_HTML);
      else if (req.url.startsWith('/other.html')) res.end('<!doctype html><title>Other</title><p>other page</p>');
      else res.end(PAGE_HTML);
    });
    // 只聽本機：不對區網開放，也不會觸發 macOS 防火牆的「允許連入連線」詢問
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port, hits }));
  });
}

// 測試用的 Chrome 設定檔都建在暫存資料夾，行程結束時一起刪掉（registration 會重複使用同一個設定檔重新啟動）。
const profiles = new Set();
process.on('exit', () => {
  for (const dir of profiles) {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // Chrome 剛關閉時 Windows 可能還鎖著檔案，刪不掉就留給系統清理
    }
  }
});

// watchWorker：監聽 service worker 的錯誤。這會讓 DevTools 連著 worker，使它不會閒置停止；
// 要測 worker 被 Chrome 停掉後的行為（cold-start）時設為 false。
// dictionary：安裝後 Options 頁面會自動開啟並匯入詞庫（約半分鐘），匯入完成前 Word 與 Phrase 改用翻譯。
//   'race'（預設）不處理，'skip' 立刻關掉 Options 頁面讓詞庫維持未完成（Word 一定走翻譯），
//   'import' 等到匯入完成才回傳（Word 一定查詞庫）。
export async function launch({ args = [], headless = true, userDataDir, watchWorker = true, protocolTimeout = 20000, dictionary = 'race' } = {}) {
  if (!userDataDir) {
    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gloss-e2e-'));
    profiles.add(userDataDir);
  }
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless,
    pipe: true,
    enableExtensions: [EXT],
    userDataDir,
    protocolTimeout,
    args: ['--no-first-run', '--no-default-browser-check', ...args],
  });
  const swTarget = await browser.waitForTarget(
    (t) => t.type() === 'service_worker' && t.url().includes('background/service-worker.js'), { timeout: 15000 });
  const extId = new URL(swTarget.url()).host;
  const swErrors = [];
  if (watchWorker) {
    const cdp = await swTarget.createCDPSession();
    await cdp.send('Runtime.enable');
    cdp.on('Runtime.exceptionThrown', (e) => swErrors.push(e.exceptionDetails.exception?.description || e.exceptionDetails.text));
    cdp.on('Runtime.consoleAPICalled', (e) => { if (e.type === 'error') swErrors.push(e.args.map((a) => a.value ?? a.description).join(' ')); });
  }
  if (dictionary !== 'race') {
    const options = await browser.waitForTarget((t) => t.url().startsWith(`chrome-extension://${extId}/options/options.html`), { timeout: 8000 });
    const page = await options.page();
    if (dictionary === 'skip') {
      await page.close();
    } else {
      // 自己輪詢：waitForFunction 是一個等到條件成立才回來的呼叫，會超過 protocolTimeout。
      const state = () => page.evaluate(() => document.getElementById('dictionary-status')?.dataset.state);
      for (let i = 0; i < 480 && (await state()) !== 'saved'; i++) await sleep(500);
      if ((await state()) !== 'saved') throw new Error(`詞庫匯入沒有完成：${await state()}`);
    }
  }
  return { browser, extId, swTarget, userDataDir, swErrors };
}

// 開一個新分頁載入 url，回傳注入的 content script 數量（頂層 frame 與 iframe 各算一個）。
export async function injectedCount(browser, url) {
  const page = await browser.newPage();
  const cdp = await page.createCDPSession();
  let n = 0;
  cdp.on('Runtime.executionContextCreated', (e) => { if (e.context.origin.startsWith('chrome-extension://')) n++; });
  await cdp.send('Runtime.enable');
  await page.goto(url);
  await sleep(700);
  await page.close();
  return n;
}

export async function sw(browser) {
  const t = await browser.waitForTarget(
    (t) => t.type() === 'service_worker' && t.url().includes('background/service-worker.js'), { timeout: 15000 });
  return t.worker();
}

let failed = 0;
export function check(name, cond, extra = '') {
  if (cond) console.log('  PASS', name);
  else { failed++; console.log('  FAIL', name, extra); }
}
export function done() { console.log(failed ? `\n${failed} FAILED` : '\nALL PASSED'); process.exitCode = failed ? 1 : 0; }
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
