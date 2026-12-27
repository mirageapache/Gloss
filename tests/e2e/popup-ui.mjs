import { launch, startServer, sw, check, done, sleep, shot } from './lib.mjs';
import { popupState, visible, textOf, wordPoint, altDoubleClick } from './helpers.mjs';
const { srv, port } = await startServer();
const { browser } = await launch({ dictionary: 'skip' }); // 單字走翻譯：測的是譯文的外觀
const capture = async (page, name, box) => {
  const pad = 40;
  const clip = box ? { x: Math.max(0, box[0] - pad), y: Math.max(0, box[1] - pad - 40), width: box[2] - box[0] + pad * 2, height: box[5] - box[1] + pad * 2 + 40 } : undefined;
  await page.screenshot({ path: shot(`ui-${name}.png`), clip });
};
const waitText = async (page, pred, n = 60) => { let st = []; for (let i = 0; i < n; i++) { st = visible(await popupState(page)); if (st[0] && pred(textOf(st[0]))) return st[0]; await sleep(50); } return st[0]; };
try {
  const worker = await sw(browser);
  await sleep(1000);
  const page = await browser.newPage();
  await page.setViewport({ width: 1000, height: 800, deviceScaleFactor: 2 });
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await page.goto(`http://127.0.0.1:${port}/`);
  await sleep(600);
  const trig = async (sel, word) => { await page.keyboard.press('Escape'); await page.mouse.click(900, 780); await sleep(300); /* 等淡出結束 */ const c = await wordPoint(page, sel, word); await altDoubleClick(page, c.x, c.y); return c; };

  console.log('light / dark');
  await trig('#p1', 'prescribed');
  let p = await waitText(page, (t) => /[一-鿿]/.test(t) && !t.includes('查詢中'));
  check('translation shows source label', p && textOf(p).includes('Google 翻譯'), p && textOf(p));
  await capture(page, 'light', p.box.border);
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'dark' }]);
  await sleep(200);
  await capture(page, 'dark', p.box.border);
  const bg = async () => { const cdp = await page.createCDPSession(); try {
      const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
      const { nodeIds } = await cdp.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: '*' });
      let id = null; (function find(n) { if (!id && n.attributes?.includes('panel')) id = n.nodeId; for (const c of [...(n.children || []), ...(n.shadowRoots || [])]) find(c); })(root);
      const { computedStyle } = await cdp.send('CSS.getComputedStyleForNode', { nodeId: id }).catch(async () => { await cdp.send('CSS.enable'); return cdp.send('CSS.getComputedStyleForNode', { nodeId: id }); });
      return computedStyle.find((s) => s.name === 'background-color').value; } finally { await cdp.detach(); } };
  await page.evaluate(() => 0);
  const cdpDom = await page.createCDPSession(); await cdpDom.send('DOM.enable'); await cdpDom.send('CSS.enable'); await cdpDom.detach();
  const darkBg = await bg();
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'light' }]);
  await sleep(200);
  const lightBg = await bg();
  check('dark mode changes the surface color', darkBg !== lightBg && lightBg === 'rgb(255, 255, 255)', `${lightBg} / ${darkBg}`);

  console.log('scroll follows the selection');
  await page.evaluate(() => { document.body.style.minHeight = '3000px'; });
  await trig('#p1', 'prescribed');
  p = await waitText(page, (t) => t.includes('Google'));
  const before = p.box.border[1];
  await page.evaluate(() => window.scrollBy(0, 60));
  await sleep(150);
  p = visible(await popupState(page))[0];
  const sel = await page.evaluate(() => getSelection().getRangeAt(0).getBoundingClientRect().bottom);
  check('popup moved with the page', p && Math.abs(p.box.border[1] - before + 60) < 2 && Math.abs(p.box.border[1] - (sel + 8)) < 2, `${before} → ${p?.box.border[1]}, sel ${sel}`);
  await page.evaluate(() => window.scrollTo(0, 0));

  console.log('selected node removed by the page');
  await page.evaluate(() => { const e = document.createElement('p'); e.id = 'gone'; e.textContent = 'temporary hypertension note'; document.querySelector('#p1').after(e); });
  await trig('#gone', 'hypertension');
  p = await waitText(page, (t) => t.includes('Google'));
  const kept = p.box.border.slice(0, 2);
  await page.evaluate(() => { document.getElementById('gone').remove(); window.scrollBy(0, 1); });
  await sleep(200);
  p = visible(await popupState(page))[0];
  check('popup keeps its position instead of jumping to the corner', p && Math.abs(p.box.border[0] - kept[0]) < 2 && Math.abs(p.box.border[1] - kept[1]) < 2, `${kept} → ${p?.box.border.slice(0, 2)}`);
  await page.evaluate(() => window.scrollTo(0, 0));

  console.log('flip above near the bottom');
  await page.evaluate(() => { const e = document.createElement('p'); e.id = 'bottom'; e.style.cssText = 'position:fixed;left:300px;bottom:6px;margin:0'; e.textContent = 'hypertension'; document.body.append(e); });
  await trig('#bottom', 'hypertension');
  p = await waitText(page, (t) => t.includes('Google'));
  const wb = await page.evaluate(() => getSelection().getRangeAt(0).getBoundingClientRect().top);
  check('popup placed above the selection', p && p.box.border[5] <= wb - 7 && p.box.border[1] >= 0, `${JSON.stringify(p?.box.border)} word top ${wb}`);
  await page.evaluate(() => document.getElementById('bottom').remove());

  console.log('loading state');
  await worker.evaluate(() => { const f = fetch; globalThis.fetch = async (...a) => { if (String(a[0]).includes('googleapis')) await new Promise((r) => setTimeout(r, 1500)); return f(...a); }; });
  await trig('#p1', 'antibiotics');
  await sleep(700);
  p = visible(await popupState(page))[0];
  check('slow response shows 查詢中…', p && textOf(p) === '查詢中…', p && textOf(p));
  if (p) await capture(page, 'loading', p.box.border);
  p = await waitText(page, (t) => t.includes('Google'), 80);
  check('then the translation replaces it', !!p);
  await worker.evaluate(() => { globalThis.fetch = () => Promise.reject(new TypeError('offline')); });
  await trig('#p1', 'infection');
  p = await waitText(page, (t) => t.includes('翻譯失敗'));
  check('error state', !!p);
  if (p) await capture(page, 'error', p.box.border);
  await worker.evaluate(() => { delete globalThis.fetch; });

  console.log('modal dialog on the page');
  await page.keyboard.press('Escape');
  await page.evaluate(() => { const d = document.createElement('dialog'); d.id = 'dlg'; d.innerHTML = '<p id="dp">The patient has hypertension and diabetes.</p>'; d.style.cssText = 'width:400px'; document.body.append(d); d.showModal(); });
  await sleep(200);
  await page.mouse.click(5, 5); // 不關 dialog（點 backdrop 不會關）
  const dc = await wordPoint(page, '#dp', 'hypertension');
  await altDoubleClick(page, dc.x, dc.y);
  p = await waitText(page, (t) => /[一-鿿]/.test(t) && !t.includes('查詢中'), 80);
  check('popup shown while a modal dialog is open', !!p, p && textOf(p));
  if (p) {
    const cx = (p.box.border[0] + p.box.border[2]) / 2, cy = (p.box.border[1] + p.box.border[5]) / 2;
    const cdp = await page.createCDPSession();
    await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
    const hit = await cdp.send('DOM.getNodeForLocation', { x: Math.round(cx), y: Math.round(cy), includeUserAgentShadowDOM: true });
    const { node } = await cdp.send('DOM.describeNode', { backendNodeId: hit.backendNodeId });
    await cdp.detach();
    // 小視窗的外層元素放進了 dialog，所以不是 inert：hit test 打到的是小視窗的內容，不是穿過去打到 backdrop。
    check('popup inside a modal dialog is not inert', /translation|meta|source|note|panel/.test((node.attributes ?? []).join(' ')), `hit test at popup center → ${node.nodeName} ${JSON.stringify(node.attributes)}`);
    await capture(page, 'dialog', [0, 0, 1000, 0, 1000, 800, 0, 800].map((v, i) => v));
  }
} finally { await browser.close(); srv.close(); }
done();
