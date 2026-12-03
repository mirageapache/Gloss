import { launch, sw, check, done, sleep, shot } from './lib.mjs';
const { browser } = await launch();
try {
  const worker = await sw(browser);
  const t = await browser.waitForTarget((t) => t.url().includes('options/options.html'), { timeout: 8000 });
  const page = await t.page();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.setViewport({ width: 900, height: 900, deviceScaleFactor: 2 });
  await page.reload(); await page.waitForSelector('#new-site'); await sleep(300);

  const stored = async () => (await worker.evaluate(() => chrome.storage.local.get('excludedSites'))).excludedSites;
  const shown = () => page.$$eval('#site-list .site', (els) => els.map((e) => e.textContent));
  const state = () => page.evaluate(() => ({
    status: document.getElementById('status').textContent,
    st: document.getElementById('status').dataset.state,
    undo: !document.getElementById('undo').hidden,
    focused: document.activeElement.id || document.activeElement.dataset.site || document.activeElement.tagName,
    count: document.getElementById('count').textContent,
    emptyShown: !document.getElementById('empty').hidden,
    listShown: !document.getElementById('site-list').hidden,
  }));
  async function add(text, { button = false } = {}) {
    await page.$eval('#new-site', (e) => { e.value = ''; });
    await page.type('#new-site', text);
    if (button) await page.click('#add-form button[type=submit]');
    else await page.keyboard.press('Enter');
    await sleep(250);
  }

  check('version footer', (await page.$eval('#version', (e) => e.textContent)).startsWith('Gloss 0.'));
  check('icon loaded', await page.$eval('header img', (i) => i.complete && i.naturalWidth > 0));
  let s = await state();
  check('empty state', s.emptyShown && !s.listShown && s.count === '0', JSON.stringify(s));
  await page.screenshot({ path: shot('opt-empty.png'), fullPage: true });

  // 空白送出
  await add('   ');
  check('blank input: error', (await page.$eval('#add-error', (e) => e.textContent)) === '請輸入網域或 IPv4 位址。');

  // 有無效項目：整批不加，錯誤接上 aria，焦點留在輸入框
  await add('Example.org http:/typo.org');
  const inv = await page.evaluate(() => ({
    err: document.getElementById('add-error').textContent,
    hidden: document.getElementById('add-error').textContent === '',
    role: document.getElementById('add-error').getAttribute('role'),
    ai: document.getElementById('new-site').getAttribute('aria-invalid'),
    db: document.getElementById('new-site').getAttribute('aria-describedby'),
    focused: document.activeElement.id,
    value: document.getElementById('new-site').value,
  }));
  check('invalid: error, aria wired, focus kept, input kept', !inv.hidden && inv.role === 'alert' && inv.err.includes('http:/typo.org') && !inv.err.includes('Example') && inv.ai === 'true' && inv.db === 'add-error add-hint' && inv.focused === 'new-site' && inv.value === 'Example.org http:/typo.org', JSON.stringify(inv));
  check('invalid: nothing stored', (await stored()) === undefined);
  await page.screenshot({ path: shot('opt-invalid.png'), fullPage: true });
  await page.keyboard.type('x');
  check('typing clears error', await page.evaluate(() => document.getElementById('add-error').textContent === '' && document.getElementById('new-site').getAttribute('aria-invalid') === 'false' && document.getElementById('new-site').getAttribute('aria-describedby') === 'add-hint'));

  // 用按鈕加入兩筆
  await add('Example.org, 10.1.2.3:8080/path', { button: true });
  s = await state();
  check('added via button', JSON.stringify(await stored()) === '["example.org","10.1.2.3"]' && JSON.stringify(await shown()) === '["example.org","10.1.2.3"]', JSON.stringify(await stored()));
  check('add: status, undo, count, focus, input cleared', s.status === '已加入 example.org、10.1.2.3。' && s.st === 'saved' && s.undo && s.count === '2' && s.focused === 'new-site' && (await page.$eval('#new-site', (e) => e.value)) === '', JSON.stringify(s));
  check('kind labels', JSON.stringify(await page.$$eval('#site-list .kind', (els) => els.map((e) => e.textContent))) === '["網域（含子網域）","IP 位址"]');
  check('remove buttons labelled', JSON.stringify(await page.$$eval('#site-list .remove', (els) => els.map((e) => e.getAttribute('aria-label')))) === '["移除 example.org","移除 10.1.2.3"]');

  // 重複
  await add('https://example.org/x');
  s = await state();
  check('duplicate: message, no undo, nothing changed', s.status === 'example.org 已經在清單裡。' && !s.undo && JSON.stringify(await stored()) === '["example.org","10.1.2.3"]', JSON.stringify(s));
  await add('c.org example.org');
  s = await state();
  check('partial duplicate', s.status === '已加入 c.org。example.org 已經在清單裡。' && s.undo, JSON.stringify(s));

  // 復原加入
  await page.click('#undo'); await sleep(250);
  s = await state();
  check('undo add', JSON.stringify(await stored()) === '["example.org","10.1.2.3"]' && s.status === '已復原。' && !s.undo && s.focused === 'new-site', JSON.stringify(s));

  // 多筆，移除中間一筆
  await add(Array.from({ length: 6 }, (_, i) => `site${i}.example.com`).join(' '));
  await page.click('#site-list .remove[data-site="10.1.2.3"]'); await sleep(250);
  s = await state();
  check('remove: stored, status, undo, focus moves to next item', !(await stored()).includes('10.1.2.3') && s.status === '已移除 10.1.2.3。' && s.undo && s.focused === 'site0.example.com', JSON.stringify(s));
  await page.click('#undo'); await sleep(250);
  check('undo remove focuses restored item', (await state()).focused === '10.1.2.3', JSON.stringify(await state()));
  check('undo remove restores original position', JSON.stringify((await stored()).slice(0, 3)) === '["example.org","10.1.2.3","site0.example.com"]', JSON.stringify(await stored()));

  // 鍵盤：在最後一筆按 Enter 移除，焦點到上一筆
  await page.focus('#site-list .remove[data-site="site5.example.com"]');
  await page.keyboard.press('Enter'); await sleep(250);
  s = await state();
  check('keyboard remove last: focus previous', s.focused === 'site4.example.com' && !(await stored()).includes('site5.example.com'), JSON.stringify(s));
  // 焦點在 X 上時按空白鍵連續移除
  await page.keyboard.press('Space'); await sleep(250);
  s = await state();
  check('space removes, focus moves again', s.focused === 'site3.example.com' && !(await stored()).includes('site4.example.com'), JSON.stringify(s));

  // 連點兩個 X：兩筆都要移除
  await page.evaluate(() => {
    document.querySelector('#site-list .remove[data-site="site0.example.com"]').click();
    document.querySelector('#site-list .remove[data-site="site1.example.com"]').click();
  });
  await sleep(400);
  check('rapid removes both applied', JSON.stringify(await stored()) === '["example.org","10.1.2.3","site2.example.com","site3.example.com"]', JSON.stringify(await stored()));
  check('list matches storage', JSON.stringify(await shown()) === JSON.stringify(await stored()));

  // 快速按兩次 Enter：只加入一次，「復原」仍在
  await page.$eval('#new-site', (e) => { e.value = 'twice.example'; });
  await page.focus('#new-site');
  await page.keyboard.press('Enter'); await page.keyboard.press('Enter'); await sleep(300);
  s = await state();
  check('double Enter: added once, undo kept', s.status === '已加入 twice.example。' && s.undo && (await stored()).filter((x) => x === 'twice.example').length === 1, JSON.stringify(s));
  // 復原前另一個分頁已經改回去
  await worker.evaluate(async () => { const { excludedSites } = await chrome.storage.local.get('excludedSites'); await chrome.storage.local.set({ excludedSites: excludedSites.filter((x) => x !== 'twice.example') }); });
  await sleep(200);
  await page.click('#undo'); await sleep(250);
  s = await state();
  check('undo with nothing to change', s.status === '清單已經是復原後的樣子，沒有變動。' && !s.undo, JSON.stringify(s));
  // 移除時焦點不會先跳到輸入框（只在 X 之間移動）
  await page.evaluate(() => { window.__focusLog = []; document.addEventListener('focusin', (e) => window.__focusLog.push(e.target.id || e.target.dataset.site), true); });
  await page.focus('#site-list .remove[data-site="site2.example.com"]');
  await page.keyboard.press('Enter'); await sleep(400);
  const log = await page.evaluate(() => window.__focusLog);
  check('remove: focus never detours to input', !log.includes('new-site') && log.at(-1) === 'site3.example.com', JSON.stringify(log));
  await page.click('#undo'); await sleep(250);

  // 其他分頁改了清單
  await worker.evaluate(() => chrome.storage.local.set({ excludedSites: ['ext.example'] }));
  await sleep(300);
  check('external change re-renders', JSON.stringify(await shown()) === '["ext.example"]');

  // 移除最後一筆：焦點回到輸入框，顯示空狀態
  await page.click('#site-list .remove'); await sleep(250);
  s = await state();
  check('remove only item: empty state, focus input', s.emptyShown && !s.listShown && s.count === '0' && s.focused === 'new-site' && JSON.stringify(await stored()) === '[]', JSON.stringify(s));

  // 截圖
  await add('example.org 10.1.2.3 intranet.example.com');
  await page.click('#site-list .remove[data-site="10.1.2.3"]'); await sleep(250);
  await page.mouse.move(0, 0);
  await page.screenshot({ path: shot('opt-list.png'), fullPage: true });
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
  await page.hover('#site-list .remove'); await sleep(200);
  await page.screenshot({ path: shot('opt-dark.png'), fullPage: true });
  check('no page errors', errors.length === 0, errors.join('\n'));
} finally { await browser.close(); }
done();
