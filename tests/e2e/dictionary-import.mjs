// 字典詞庫匯入 IndexedDB：安裝後自動匯入、中斷後接著匯入、版本改變時從頭匯入、兩個分頁不重複匯入、失敗後重試。
import fs from 'node:fs';
import { launch, sw, check, done, sleep, shot, EXT } from './lib.mjs';

const index = JSON.parse(fs.readFileSync(new URL('data/ecdict/index.json', `file:///${EXT.replaceAll('\\', '/')}/`), 'utf8'));
const TOTAL_STEPS = index.parts.length + 1;

const { browser, extId } = await launch();
try {
  const worker = await sw(browser);
  const optionsUrl = `chrome-extension://${extId}/options/options.html`;
  const errors = [];
  const watch = (page) => {
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  };

  // 在 worker 裡記錄每次廣播的進度（stepsDone），用來確認從第幾步開始、有沒有重複匯入
  await worker.evaluate(() => {
    globalThis.__steps = [];
    chrome.storage.onChanged.addListener((changes) => {
      const state = changes.ecdictImport?.newValue;
      if (state) globalThis.__steps.push(state.stepsDone);
    });
  });
  const steps = () => worker.evaluate(() => globalThis.__steps.splice(0));
  // 匯入進度存在 IndexedDB 的 meta 存放區，和資料在同一個交易裡寫入。
  // 資料庫還不存在時不能由這裡建立（會建出沒有存放區的第 1 版，Options 頁面就不會再建立存放區），
  // 所以中止升級，當作還沒有進度。
  const meta = (value) => worker.evaluate((value) => new Promise((resolve, reject) => {
    const open = indexedDB.open('gloss-ecdict');
    open.onupgradeneeded = () => open.transaction.abort();
    open.onerror = (event) => {
      event.preventDefault();
      if (open.error?.name === 'AbortError' && value === undefined) resolve(null);
      else reject(open.error);
    };
    open.onsuccess = () => {
      const db = open.result;
      try {
        const tx = db.transaction('meta', value === undefined ? 'readonly' : 'readwrite');
        const req = value === undefined ? tx.objectStore('meta').get('import') : tx.objectStore('meta').put(value, 'import');
        tx.oncomplete = () => { db.close(); resolve(value === undefined ? req.result ?? null : undefined); };
        tx.onabort = () => { db.close(); reject(tx.error); };
      } catch (error) {
        db.close();
        reject(error);
      }
    };
  }), value);
  const state = () => meta();
  const complete = (s) => s?.version === index.version && s.stepsDone === TOTAL_STEPS;
  // 進度先寫進 IndexedDB，再廣播到 storage；卡片顯示「已就緒」時最後一次廣播已經送出。
  const readyShown = (p) => p.waitForFunction(() => document.getElementById('dictionary-status').dataset.state === 'saved', { timeout: 10000 });
  async function waitFor(predicate, seconds = 240) {
    for (let i = 0; i < seconds * 4; i++) {
      const s = await state();
      if (predicate(s)) return s;
      await sleep(250);
    }
    return state();
  }

  // 1. 安裝後 Options 頁面自動開啟並開始匯入
  const target = await browser.waitForTarget((t) => t.url().startsWith(optionsUrl), { timeout: 8000 });
  const page = await target.page();
  watch(page);
  await page.setViewport({ width: 900, height: 1100 });
  await waitFor((s) => s?.stepsDone >= 2 && !complete(s), 60);
  await page.screenshot({ path: shot('dictionary-importing.png'), fullPage: true });
  const started = Date.now();
  let s = await waitFor(complete);
  await readyShown(page);
  console.log(`    匯入完成，約 ${Math.round((Date.now() - started) / 1000)} 秒（不含截圖前的部分）`);
  check('first import completes', complete(s), JSON.stringify(s));
  check('first import writes every step once, in order', JSON.stringify(await steps()) === JSON.stringify([0, ...Array.from({ length: TOTAL_STEPS }, (_, i) => i + 1)]));
  await sleep(300);
  const ui = await page.evaluate(() => ({
    status: document.getElementById('dictionary-status').textContent,
    state: document.getElementById('dictionary-status').dataset.state,
    count: document.getElementById('dictionary-count').textContent,
    retry: !document.getElementById('dictionary-retry').hidden,
  }));
  check('UI shows ready with entry count', ui.status === `詞庫已就緒，共 ${index.entryCount.toLocaleString('zh-TW')} 筆。` && ui.state === 'saved' && ui.count === `${TOTAL_STEPS}／${TOTAL_STEPS}` && !ui.retry, JSON.stringify(ui));
  await page.screenshot({ path: shot('dictionary-ready.png'), fullPage: true });

  // 2. 資料內容：筆數、不分大小寫的 key、候選 Lemma
  const db = await page.evaluate(async () => {
    const open = indexedDB.open('gloss-ecdict');
    const conn = await new Promise((r, j) => { open.onsuccess = () => r(open.result); open.onerror = () => j(open.error); });
    const tx = conn.transaction(['entries', 'candidates']);
    const req = (r) => new Promise((ok) => { r.onsuccess = () => ok(r.result); });
    const out = {
      entries: await req(tx.objectStore('entries').count()),
      candidates: await req(tx.objectStore('candidates').count()),
      prescribe: await req(tx.objectStore('entries').get('prescribe')),
      polish: (await req(tx.objectStore('entries').get('polish')))?.word,
      leaves: await req(tx.objectStore('candidates').get('leaves')),
    };
    conn.close();
    const { isDictionaryReady } = await import('/background/ecdict-db.js');
    out.ready = await isDictionaryReady();
    return out;
  });
  check('entry count matches index', db.entries === index.entryCount, db.entries);
  check('candidate count matches index', db.candidates === index.lemmas.forms, db.candidates);
  check('entry content', db.prescribe?.word === 'prescribe' && db.prescribe.translation.includes('開處方') && db.prescribe.exchange.includes('d:prescribed'), JSON.stringify(db.prescribe));
  check('lowercase key finds capitalized entry', db.polish === 'Polish', db.polish);
  check('candidates for leaves', JSON.stringify(db.leaves) === '["leave","leaf"]', JSON.stringify(db.leaves));
  check('isDictionaryReady', db.ready === true);
  // service worker 與 Options 頁面共用同一個資料庫
  const fromWorker = await worker.evaluate(() => new Promise((resolve) => {
    const open = indexedDB.open('gloss-ecdict');
    open.onsuccess = () => {
      const r = open.result.transaction('entries').objectStore('entries').get('antibiotic');
      r.onsuccess = () => { open.result.close(); resolve(r.result?.translation); };
    };
  }));
  check('service worker reads the same database', fromWorker?.includes('抗生素'), fromWorker);

  // 3. 重新開啟 Options：已完成就不再匯入
  await page.reload();
  await sleep(1500);
  check('reopen after completion does not import again', (await steps()).length === 0);

  // 4. 中斷後接著匯入：假裝上次做到第 5 步
  await meta({ version: index.version, stepsDone: 5 });
  await steps();
  await page.reload();
  s = await waitFor(complete);
  await readyShown(page);
  const resumed = await steps();
  check('resume continues from step 6, never restarts', complete(s) && resumed[0] === 6 && !resumed.includes(0) && resumed.at(-1) === TOTAL_STEPS, JSON.stringify(resumed));

  // 5. 版本改變：從頭匯入；途中關閉頁面，再開啟時從中斷處繼續
  await meta({ version: 'old', stepsDone: TOTAL_STEPS });
  await steps();
  const readyWhileOld = await page.evaluate(async () => (await import('/background/ecdict-db.js')).isDictionaryReady());
  check('old version is not ready', readyWhileOld === false);
  await page.reload();
  s = await waitFor((s) => s?.version === index.version && s.stepsDone >= 3, 120);
  await page.close();
  await sleep(500);
  const interrupted = await state();
  const firstRun = await steps();
  check('version change restarts from 0', firstRun[0] === 0, JSON.stringify(firstRun));
  check('closing the page leaves an incomplete state', !complete(interrupted) && interrupted.stepsDone >= 3, JSON.stringify(interrupted));
  const page2 = await browser.newPage();
  watch(page2);
  await page2.goto(optionsUrl);
  s = await waitFor(complete);
  await readyShown(page2);
  const secondRun = await steps();
  check('reopen continues after the interruption', complete(s) && secondRun[0] === interrupted.stepsDone + 1 && !secondRun.includes(0), JSON.stringify({ interrupted: interrupted.stepsDone, secondRun }));

  // 6. 兩個 Options 分頁同時開：只匯入一次
  await meta({ version: 'old', stepsDone: TOTAL_STEPS });
  await steps();
  const page3 = await browser.newPage();
  watch(page3);
  await Promise.all([page2.reload(), page3.goto(optionsUrl)]);
  s = await waitFor(complete);
  await sleep(1500);
  const both = await steps();
  check('two tabs import once', JSON.stringify(both) === JSON.stringify([0, ...Array.from({ length: TOTAL_STEPS }, (_, i) => i + 1)]), JSON.stringify(both));
  const otherTab = await page3.evaluate(() => document.getElementById('dictionary-count').textContent);
  const firstTab = await page2.evaluate(() => document.getElementById('dictionary-count').textContent);
  check('both tabs show completion', otherTab === `${TOTAL_STEPS}／${TOTAL_STEPS}` && firstTab === otherTab, `${firstTab} / ${otherTab}`);

  await page3.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
  await page3.setViewport({ width: 900, height: 1100 });
  await page3.screenshot({ path: shot('dictionary-dark.png'), fullPage: true });
  await page2.close();
  await page3.close();

  // 7. 讀取分片失敗：顯示錯誤與重試按鈕，進度停在失敗前；按重試後從失敗的那一步繼續
  await meta({ version: 'old', stepsDone: TOTAL_STEPS });
  await steps();
  const failing = await browser.newPage();
  failing.on('pageerror', (e) => errors.push(String(e)));
  await failing.evaluateOnNewDocument(() => {
    const realFetch = window.fetch;
    window.__failPart = 'part-003.json';
    window.fetch = (url, ...rest) => (window.__failPart && String(url).endsWith(window.__failPart)
      ? Promise.reject(new TypeError('Failed to fetch'))
      : realFetch(url, ...rest));
  });
  await failing.goto(optionsUrl);
  await failing.waitForFunction(() => document.getElementById('dictionary-status').dataset.state === 'error', { timeout: 120000 });
  const failed = await failing.evaluate(() => ({
    status: document.getElementById('dictionary-status').textContent,
    retry: !document.getElementById('dictionary-retry').hidden,
  }));
  const afterFailure = await state();
  check('failure shows error and retry', failed.retry && failed.status === '匯入詞庫失敗，請再試一次。匯入完成前，單字與片語會改用翻譯。', JSON.stringify(failed));
  check('failure keeps progress before the failed step', afterFailure.version === index.version && afterFailure.stepsDone === 3, JSON.stringify(afterFailure));
  const readyAfterFailure = await failing.evaluate(async () => (await import('/background/ecdict-db.js')).isDictionaryReady());
  check('failed import is not ready', readyAfterFailure === false);
  await failing.screenshot({ path: shot('dictionary-error.png'), fullPage: true });
  await steps();
  await failing.evaluate(() => { window.__failPart = null; });
  await failing.focus('#dictionary-retry');
  await failing.keyboard.press('Enter');
  const focusAfterRetry = await failing.evaluate(() => document.activeElement?.id);
  check('retry moves focus to the status, not the body', focusAfterRetry === 'dictionary-status', focusAfterRetry);
  s = await waitFor(complete);
  await readyShown(failing);
  const retried = await steps();
  check('retry continues from the failed step', complete(s) && retried[0] === 4 && !retried.includes(0), JSON.stringify(retried));
  check('no page errors', errors.length === 0, errors.join('\n'));
} finally {
  await browser.close();
}
done();
