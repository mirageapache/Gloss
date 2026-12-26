import { launch, startServer, sw, check, done, sleep } from './lib.mjs';
import { popupState, visible, wordPoint, altDoubleClick } from './helpers.mjs';
const { srv, port } = await startServer();
const { browser } = await launch({ dictionary: 'skip' }); // 用送給 Google 的請求數確認 Lookup 次數：單字一定要走翻譯
try {
  const worker = await sw(browser);
  await sleep(1000);
  await worker.evaluate(() => { globalThis.__fetches = 0; const f = fetch; globalThis.fetch = (...a) => { if (String(a[0]).includes('googleapis')) globalThis.__fetches++; return f(...a); }; });
  const fetches = () => worker.evaluate(() => globalThis.__fetches);
  const page = await browser.newPage(); await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await page.setViewport({ width: 1000, height: 800 });
  await page.goto(`http://127.0.0.1:${port}/`);
  await sleep(600);
  await page.evaluate(() => {
    window.__prevented = [];
    document.addEventListener('click', (e) => window.__prevented.push(e.defaultPrevented));
    const b = document.createElement('button'); b.id = 'btn'; b.textContent = 'Press'; b.style.cssText = 'position:fixed;right:20px;bottom:20px';
    document.body.append(b);
    const pw = document.createElement('input'); pw.type = 'password'; pw.id = 'pw'; pw.value = 'secret password'; pw.style.cssText = 'position:fixed;left:20px;bottom:20px;width:200px';
    document.body.append(pw);
    const h = document.createElement('div'); h.id = 'sh'; h.style.cssText = 'position:fixed;left:300px;bottom:20px';
    h.attachShadow({ mode: 'open' }).innerHTML = '<a href="javascript:void 0">shadowlink</a>';
    document.body.append(h);
  });
  const lastPrevented = () => page.evaluate(() => window.__prevented.at(-1));
  const altClick = async (sel) => { const b = await (await page.$(sel)).boundingBox(); await page.keyboard.down('Alt'); await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); await page.keyboard.up('Alt'); };
  const popupCount = async () => visible(await popupState(page)).length;
  const waitPopup = async () => { for (let i = 0; i < 40; i++) { if (await popupCount()) return true; await sleep(50); } return false; };

  console.log('stale selection');
  const c = await wordPoint(page, '#p1', 'prescribed');
  await altDoubleClick(page, c.x, c.y);
  check('baseline popup', await waitPopup());
  await page.keyboard.press('Escape');
  const n1 = await fetches();
  await altClick('#btn');
  await sleep(900);
  check('selection still there', (await page.evaluate(() => getSelection().toString())).includes('prescribed'));
  check('Alt+click on a button with unchanged selection: no popup, no request', (await popupCount()) === 0 && (await fetches()) === n1, `${await fetches()} vs ${n1}`);

  console.log('shadow DOM link');
  await altClick('#sh');
  check('Alt+click on link inside page shadow DOM is prevented', (await lastPrevented()) === true);

  console.log('password field');
  const n2 = await fetches();
  const pb = await (await page.$('#pw')).boundingBox();
  await altDoubleClick(page, pb.x + 30, pb.y + pb.height / 2);
  await sleep(900);
  check('password field: no popup, no request', (await popupCount()) === 0 && (await fetches()) === n2);

  console.log('list change on an already-injected tab');
  await altClick('#link'); 
  check('before exclusion: Alt+click on link prevented', (await lastPrevented()) === true);
  await worker.evaluate(() => chrome.storage.local.set({ excludedSites: ['127.0.0.1'] }));
  await sleep(700);
  const n3 = await fetches();
  await page.evaluate(() => document.querySelector('#link').addEventListener('click', (e) => { window.__sawDefault = !e.defaultPrevented; e.preventDefault(); }));
  await altClick('#link');
  check('excluded: Alt+click on link NOT intercepted by Gloss', (await page.evaluate(() => window.__sawDefault)) === true);
  await altDoubleClick(page, c.x, c.y);
  await sleep(900);
  check('excluded: no popup, no request', (await popupCount()) === 0 && (await fetches()) === n3);
  await worker.evaluate(() => chrome.storage.local.set({ excludedSites: [] }));
  await sleep(700);
  await page.mouse.click(600, 600);
  await altDoubleClick(page, c.x, c.y);
  check('removed from list: popup works again without refresh', await waitPopup());
  await page.keyboard.press('Escape'); // 小視窗可能蓋住連結
  await page.evaluate(() => { window.__sawDefault = undefined; });
  await altClick('#link');
  check('removed from list: link intercepted again', (await page.evaluate(() => window.__sawDefault)) === false);
} finally { await browser.close(); srv.close(); }
done();
