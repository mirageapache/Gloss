// 完整流程：Alt + 雙擊／拖曳 → 彈窗。真的呼叫 Google。
import { launch, startServer, sw, check, done, sleep, shot } from './lib.mjs';

import { popupState, visible, textOf, center, wordPoint, altDoubleClick, altDrag } from './helpers.mjs';

const { srv, port, hits } = await startServer();
const { browser, swErrors } = await launch({ dictionary: 'skip' }); // 用送給 Google 的請求數確認 Lookup 次數：單字一定要走翻譯
try {
  const worker = await sw(browser);
  await sleep(800);
  const page = await browser.newPage(); await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await page.setViewport({ width: 1000, height: 800 });
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  // 計算 lookup 訊息數：包住 background 的 fetch 次數
  await worker.evaluate(() => { globalThis.__fetches = 0; const f = fetch; globalThis.fetch = (...a) => { if (String(a[0]).includes('googleapis')) globalThis.__fetches++; return f(...a); }; });
  const fetches = () => worker.evaluate(() => globalThis.__fetches);

  await page.goto(`http://127.0.0.1:${port}/`);
  await sleep(600);

  console.log('trigger');
  // 沒按 Alt 的雙擊與拖曳：不觸發
  let c = { ...(await center(page, '#p1')), ...(await wordPoint(page, '#p1', 'prescribed')) };
  await page.mouse.click(c.x, c.y, { count: 2 });
  await sleep(900);
  check('double-click without Alt: no popup', visible(await popupState(page)).length === 0);
  check('double-click without Alt: no request', (await fetches()) === 0);
  await page.mouse.move(c.left + 5, c.y); await page.mouse.down(); await page.mouse.move(c.left + 300, c.y, { steps: 5 }); await page.mouse.up();
  await sleep(900);
  check('drag without Alt: no popup, no request', visible(await popupState(page)).length === 0 && (await fetches()) === 0);

  // Alt + 雙擊：一次查詢
  const t0 = Date.now();
  await altDoubleClick(page, c.x, c.y);
  let st = [];
  for (let i = 0; i < 40 && visible(st).length === 0; i++) { await sleep(50); st = await popupState(page); }
  const elapsed = Date.now() - t0;
  const sel = await page.evaluate(() => getSelection().toString());
  check('Alt+double-click shows popup', visible(st).length === 1, JSON.stringify(st).slice(0, 300));
  console.log(`    selected "${sel}" → "${visible(st)[0] && textOf(visible(st)[0])}" in ${elapsed}ms`);
  check('popup within 1.5s', elapsed < 1500, elapsed + 'ms');
  check('popup has CJK text', /[一-鿿]/.test(textOf(visible(st)[0] || { html: '' })));
  await sleep(500);
  check('Alt+double-click sends exactly one request', (await fetches()) === 1, String(await fetches()));
  // 位置：在選取範圍下方
  const selRect = await page.evaluate(() => { const r = getSelection().getRangeAt(0).getBoundingClientRect(); return { left: r.left, bottom: r.bottom }; });
  const box = visible(st)[0].box;
  check('popup placed just below the selection', box && Math.abs(box.border[1] - (selRect.bottom + 8)) < 3 && Math.abs(box.border[0] - selRect.left) < 3, JSON.stringify({ box: box?.border, selRect }));
  await page.screenshot({ path: shot('popup-word.png') });

  // 點彈窗裡面：不關閉
  await page.mouse.click(box.border[0] + 10, box.border[1] + 10);
  await sleep(200);
  check('click inside popup keeps it open', visible(await popupState(page)).length === 1);
  // Esc 關閉
  await page.keyboard.press('Escape');
  await sleep(150);
  check('Esc closes popup', visible(await popupState(page)).length === 0);

  // Alt + 拖曳：查整句
  c = await center(page, '#p1');
  await altDrag(page, c.left + 2, c.top + 14, c.left + 420, c.top + 14);
  st = []; for (let i = 0; i < 40 && visible(st).length === 0; i++) { await sleep(50); st = await popupState(page); }
  console.log(`    drag selected "${await page.evaluate(() => getSelection().toString())}" → "${visible(st)[0] && textOf(visible(st)[0])}"`);
  check('Alt+drag shows popup', visible(st).length === 1);
  await page.screenshot({ path: shot('popup-passage.png') });
  // 點空白處關閉
  await page.mouse.click(900, 700);
  await sleep(150);
  check('click outside closes popup', visible(await popupState(page)).length === 0);

  console.log('no English letters');
  let before = await fetches();
  c = await center(page, '#zh', 0.3);
  await altDrag(page, c.left + 2, c.y, c.left + 200, c.y);
  await sleep(900);
  check('Chinese-only selection: no popup, no request', visible(await popupState(page)).length === 0 && (await fetches()) === before);
  c = await wordPoint(page, '#num', '12345');
  await altDoubleClick(page, c.x, c.y);
  await sleep(900);
  check('digits-only selection: no popup, no request', visible(await popupState(page)).length === 0 && (await fetches()) === before);

  console.log('link interception');
  const hitsBefore = hits.length;
  c = await wordPoint(page, '#link', 'article');
  await altDoubleClick(page, c.x, c.y);
  st = []; for (let i = 0; i < 40 && visible(st).length === 0; i++) { await sleep(50); st = await popupState(page); }
  check('Alt+double-click on link text: popup', visible(st).length === 1);
  check('Alt+double-click on link: no navigation, no download', page.url().endsWith(`:${port}/`) && !hits.slice(hitsBefore).some((u) => u.includes('other')), JSON.stringify(hits.slice(hitsBefore)));
  await page.keyboard.press('Escape');
  // 沒按 Alt 的連結照常運作
  await page.click('#link');
  await sleep(500);
  check('plain click on link still navigates', page.url().includes('other.html'));
  await page.goBack(); await sleep(600);
  check('back to article', page.url().endsWith(`:${port}/`));

  console.log('stale responses');
  // 連續快速查兩次：只顯示第二次的結果
  const p1 = await wordPoint(page, '#p1', 'antibiotics');
  const h = await wordPoint(page, '#h', 'Hypertension');
  await altDoubleClick(page, p1.x, p1.y);
  await sleep(60);
  await altDoubleClick(page, h.x, h.y);
  const sel2 = await page.evaluate(() => getSelection().toString());
  await sleep(1500);
  st = visible(await popupState(page));
  const expected = await page.evaluate(async () => 0); // placeholder
  console.log(`    second selection "${sel2}" → popup "${st[0] && textOf(st[0])}"`);
  check('only one popup after two quick lookups', st.length === 1);
  check('popup is for the second selection (高血壓)', st[0] && textOf(st[0]).includes('高血壓'), st[0] && textOf(st[0]));
  await page.keyboard.press('Escape');

  console.log('iframe');
  await page.goto(`http://127.0.0.1:${port}/`); await sleep(600);
  let frame; for (let i = 0; i < 40 && !frame; i++) { frame = page.frames().find((f) => f.url().includes('frame.html')); if (!frame) await sleep(100); }
  await frame.waitForSelector('#fp');
  const fo = await page.$eval('#frame', (el) => { const r = el.getBoundingClientRect(); return { x: r.left + el.clientLeft, y: r.top + el.clientTop }; });
  const fw = await wordPoint(frame, '#fp', 'improves');
  before = await fetches();
  await altDoubleClick(page, fo.x + fw.x, fo.y + fw.y);
  await sleep(1500);
  st = visible(await popupState(page));
  console.log(`    iframe popup: "${st[0] && textOf(st[0])}"`);
  check('lookup works inside iframe', st.length === 1 && (await fetches()) === before + 1);
  await page.screenshot({ path: shot('popup-iframe.png') });
  await page.mouse.click(900, 700);
  await sleep(300);
  check('clicking the outer page closes the popup inside the iframe', visible(await popupState(page)).length === 0);
  // 反過來：外層頁面的彈窗，點進 iframe 時關閉
  c = await wordPoint(page, '#p1', 'prescribed');
  await altDoubleClick(page, c.x, c.y);
  st = []; for (let i = 0; i < 40 && visible(st).length === 0; i++) { await sleep(50); st = await popupState(page); }
  check('(sanity) outer popup open', visible(st).length === 1);
  await page.mouse.click(fo.x + 300, fo.y + 150);
  await sleep(300);
  check('clicking inside the iframe closes the outer popup', visible(await popupState(page)).length === 0);
  await page.mouse.click(900, 700);

  console.log('long passage');
  await page.evaluate(() => { const p = document.createElement('p'); p.id = 'long'; p.textContent = 'The doctor prescribed antibiotics for the infection. '.repeat(70); document.body.prepend(p); const r = document.createRange(); r.selectNodeContents(p); getSelection().removeAllRanges(); getSelection().addRange(r); });
  // 用 Alt + mouseup 觸發（選取已經存在；在選取範圍內放開滑鼠不會改變選取）
  await page.evaluate(() => document.getElementById('long').dispatchEvent(new MouseEvent('mouseup', { bubbles: true, altKey: true, button: 0, clientX: 100, clientY: 100 })));
  st = []; for (let i = 0; i < 100 && visible(st).length === 0; i++) { await sleep(50); st = await popupState(page); }
  check('long passage shows truncation note', visible(st)[0] && visible(st)[0].html.includes('僅翻譯前 3,000 字'), visible(st)[0]?.html.slice(-200));
  await page.screenshot({ path: shot('popup-long.png') });
  await page.keyboard.press('Escape');
  await page.evaluate(() => document.getElementById('long').remove());

  console.log('Excluded Site: tab already open');
  // 把已經開著的網站加進清單：不重新整理也查不出東西
  await worker.evaluate(() => chrome.storage.local.set({ excludedSites: ['127.0.0.1'] }));
  await sleep(500);
  before = await fetches();
  c = await wordPoint(page, '#p1', 'prescribed');
  await altDoubleClick(page, c.x, c.y);
  await sleep(1200);
  check('(sanity) word got selected', (await page.evaluate(() => getSelection().toString().trim())) === 'prescribed');
  check('already-open excluded tab: no popup', visible(await popupState(page)).length === 0);
  check('already-open excluded tab: nothing sent to Google', (await fetches()) === before);

  // 上層是 Excluded Site、iframe 不是：localhost 頁面內嵌 127.0.0.1?? 反過來測：排除 localhost，頁面用 localhost 開，iframe 指到 127.0.0.1
  await worker.evaluate(() => chrome.storage.local.set({ excludedSites: ['localhost'] }));
  await sleep(500);
  const page2 = await browser.newPage(); await page2.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await page2.setViewport({ width: 1000, height: 800 });
  await page2.goto(`http://localhost:${port}/`);
  await page2.evaluate((port) => { document.getElementById('frame').src = `http://127.0.0.1:${port}/frame.html`; }, port);
  await sleep(1000);
  let frame2; for (let i = 0; i < 40 && !frame2; i++) { frame2 = page2.frames().find((f) => f.url().includes('127.0.0.1')); if (!frame2) await sleep(100); }
  await frame2.waitForSelector('#fp');
  const fo2 = await page2.$eval('#frame', (el) => { const r = el.getBoundingClientRect(); return { x: r.left + el.clientLeft, y: r.top + el.clientTop }; });
  const fw2 = await wordPoint(frame2, '#fp', 'improves');
  before = await fetches();
  await altDoubleClick(page2, fo2.x + fw2.x, fo2.y + fw2.y);
  check('(sanity) word in nested frame got selected', (await frame2.evaluate(() => getSelection().toString().trim())) === 'improves');
  await sleep(1200);
  check('non-excluded iframe inside excluded page: no popup', visible(await popupState(page2)).length === 0);
  check('non-excluded iframe inside excluded page: nothing sent', (await fetches()) === before);
  await page2.close();

  // 移出清單後恢復
  await worker.evaluate(() => chrome.storage.local.set({ excludedSites: [] }));
  await sleep(500);
  await page.bringToFront();
  c = await wordPoint(page, '#p1', 'prescribed');
  await altDoubleClick(page, c.x, c.y);
  st = []; for (let i = 0; i < 40 && visible(st).length === 0; i++) { await sleep(50); st = await popupState(page); }
  check('after removing from list: works again', visible(st).length === 1);

  check('no page errors', pageErrors.length === 0, JSON.stringify(pageErrors));
  check('no SW errors', swErrors.length === 0, JSON.stringify(swErrors));
} finally { await browser.close().catch(() => {}); srv.close(); }
done();
