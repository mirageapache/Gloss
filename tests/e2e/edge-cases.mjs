import { launch, startServer, check, done, sleep, shot } from './lib.mjs';
import { popupState, visible, textOf, wordPoint, altDoubleClick } from './helpers.mjs';
const { srv, port } = await startServer();

console.log('strict CSP page');
{
  const { browser } = await launch();
  try {
    await sleep(1000);
    const page = await browser.newPage(); await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    await page.setViewport({ width: 1000, height: 800 });
    const errs = []; page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    await page.goto(`http://127.0.0.1:${port}/csp`);
    await sleep(600);
    const c = await wordPoint(page, '#p1', 'antibiotics');
    await altDoubleClick(page, c.x, c.y);
    let st = []; for (let i = 0; i < 40 && visible(st).length === 0; i++) { await sleep(50); st = await popupState(page); }
    await sleep(300);
    st = await popupState(page);
    const p = visible(st)[0];
    console.log('   ', p && textOf(p), p?.html.slice(0, 120), JSON.stringify(p?.box?.border), errs);
    check('popup shown under strict CSP', !!p);
    check('stylesheet applied (panel not left hidden, has padding)', p && !p.html.includes('visibility') && p.box.padding[0] - p.box.border[0] >= 1 && p.box.content[0] - p.box.padding[0] === 16, JSON.stringify(p?.box));
    await page.screenshot({ path: shot('popup-csp.png') });

    console.log('popup near viewport edges');
    await page.goto(`http://127.0.0.1:${port}/`); await sleep(500);
    await page.evaluate(() => { const p = document.createElement('p'); p.id = 'edge'; p.style.cssText = 'position:fixed;right:4px;bottom:4px;margin:0'; p.textContent = 'hypertension'; document.body.append(p); });
    const e = await wordPoint(page, '#edge', 'hypertension');
    await altDoubleClick(page, e.x, e.y);
    st = []; for (let i = 0; i < 40 && visible(st).length === 0; i++) { await sleep(50); st = await popupState(page); }
    await sleep(200); st = await popupState(page);
    const b = visible(st)[0]?.box.border;
    check('popup stays inside viewport at bottom-right corner', b && b[2] <= 1000 && b[5] <= 800 && b[0] >= 0 && b[1] >= 0, JSON.stringify(b));


    console.log('scrolled page');
    await page.keyboard.press('Escape');
    await page.evaluate(() => { document.getElementById('edge').remove(); window.scrollTo(0, 300); });
    await sleep(200);
    await page.evaluate(() => { const p = document.createElement('p'); p.id = 'low'; p.textContent = 'metformin treatment'; document.querySelector('div').before(p); p.scrollIntoView({ block: 'center' }); });
    await sleep(200);
    const l = await wordPoint(page, '#low', 'metformin');
    await altDoubleClick(page, l.x, l.y);
    st = []; for (let i = 0; i < 40 && visible(st).length === 0; i++) { await sleep(50); st = await popupState(page); }
    await sleep(200); st = await popupState(page);
    const sr = await page.evaluate(() => { const r = getSelection().getRangeAt(0).getBoundingClientRect(); return { left: r.left, bottom: r.bottom, sy: scrollY }; });
    const lb = visible(st)[0]?.box.border;
    check('popup follows selection on a scrolled page', lb && Math.abs(lb[1] - (sr.bottom + 8)) < 3 && Math.abs(lb[0] - sr.left) < 3 && sr.sy > 0, JSON.stringify({ lb, sr }));
  } finally { await browser.close().catch(() => {}); }
}

console.log('Google unreachable → 翻譯失敗');
{
  const { browser } = await launch({ args: ['--host-resolver-rules=MAP translate.googleapis.com 127.0.0.1:9'], dictionary: 'skip' });
  try {
    await sleep(1000);
    const page = await browser.newPage(); await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    await page.setViewport({ width: 1000, height: 800 });
    await page.goto(`http://127.0.0.1:${port}/`);
    await sleep(600);
    const c = await wordPoint(page, '#p1', 'antibiotics');
    await altDoubleClick(page, c.x, c.y);
    let st = []; for (let i = 0; i < 60 && visible(st).length === 0; i++) { await sleep(50); st = await popupState(page); }
    const p = visible(st)[0];
    check('failure popup says 翻譯失敗', p && textOf(p) === '翻譯失敗' && p.html.includes('status error'), p?.html);
    await sleep(200);
    await page.screenshot({ path: shot('popup-error.png') });
  } finally { await browser.close().catch(() => {}); }
}
srv.close();
done();
