import { launch, startServer, sw, check, done, sleep, shot, injectedCount as injectedCountIn } from './lib.mjs';
const { srv, port } = await startServer();
const { browser, extId, swErrors } = await launch();

const injectedCount = (url) => injectedCountIn(browser, url);
const reg = async (worker) => (await worker.evaluate(() => chrome.scripting.getRegisteredContentScripts()))[0];

try {
  const worker = await sw(browser);
  const optTarget = await browser.waitForTarget((t) => t.url().includes('options/options.html'), { timeout: 8000 }).catch(() => null);
  check('options page opens automatically on install', !!optTarget);
  const opt = await optTarget.page();
  await opt.waitForSelector('#new-site');
  await sleep(300);
  await opt.screenshot({ path: shot('options.png') });
  check('list starts empty', (await opt.$eval('#count', (e) => e.textContent)) === '0' && !(await opt.$eval('#empty', (e) => e.hidden)));
  check('registration starts without exclusions', !((await reg(worker)).excludeMatches?.length));
  check('baseline: localhost is injected', (await injectedCount(`http://localhost:${port}/`)) === 2);

  // 有無效的項目：整批不加
  await opt.bringToFront();
  await opt.type('#new-site', 'https://LOCALHOST:8080/path bad! 10.9.8.7:8080');
  await opt.keyboard.press('Enter');
  await sleep(400);
  check('invalid entry blocks adding', (await opt.$eval('#add-error', (e) => e.textContent)) !== '');
  check('invalid entry is named', (await opt.$eval('#add-error', (e) => e.textContent)).includes('bad!'));
  let stored = await worker.evaluate(() => chrome.storage.local.get('excludedSites'));
  check('nothing stored yet', stored.excludedSites === undefined, JSON.stringify(stored));

  // 修正後加入
  await opt.$eval('#new-site', (e) => { e.value = ''; });
  await opt.type('#new-site', 'https://LOCALHOST:8080/path, 10.9.8.7:8080 localhost');
  await opt.keyboard.press('Enter');
  await sleep(600);
  stored = await worker.evaluate(() => chrome.storage.local.get('excludedSites'));
  check('normalized list stored', JSON.stringify(stored.excludedSites) === '["localhost","10.9.8.7"]', JSON.stringify(stored));
  check('list shows normalized entries', JSON.stringify(await opt.$$eval('#site-list .site', (els) => els.map((e) => e.textContent))) === '["localhost","10.9.8.7"]');
  check('status confirms add', (await opt.$eval('#status', (e) => e.textContent)) === '已加入 localhost、10.9.8.7。');
  check('error cleared, input emptied', (await opt.$eval('#add-error', (e) => e.textContent)) === '' && (await opt.$eval('#new-site', (e) => e.value)) === '');
  await opt.screenshot({ path: shot('options-saved.png') });
  const r = await reg(worker);
  check('registration has excludeMatches', JSON.stringify(r.excludeMatches) === '["*://*.localhost/*","*://10.9.8.7/*"]', JSON.stringify(r.excludeMatches));

  check('excluded domain: not injected (any port)', (await injectedCount(`http://localhost:${port}/`)) === 0);
  check('excluded subdomain: not injected', (await injectedCount(`http://sub.localhost:${port}/`)) === 0);
  check('other host: still injected', (await injectedCount(`http://127.0.0.1:${port}/`)) === 2);

  // IP 位址（含連接埠）
  await worker.evaluate(() => chrome.storage.local.set({ excludedSites: ['127.0.0.1'] }));
  await sleep(600);
  check('excluded IP with port: not injected', (await injectedCount(`http://127.0.0.1:${port}/`)) === 0);
  check('domain no longer excluded: injected', (await injectedCount(`http://localhost:${port}/`)) === 2);

  // 連續快速修改：最後生效的是最新內容
  await worker.evaluate(() => {
    chrome.storage.local.set({ excludedSites: ['a.example'] });
    chrome.storage.local.set({ excludedSites: ['b.example'] });
    chrome.storage.local.set({ excludedSites: ['c.example', 'd.example'] });
  });
  await sleep(1000);
  check('rapid changes: latest list wins', JSON.stringify((await reg(worker)).excludeMatches) === '["*://*.c.example/*","*://*.d.example/*"]', JSON.stringify((await reg(worker)).excludeMatches));

  // 清空清單：排除規則也要清掉
  await worker.evaluate(() => chrome.storage.local.set({ excludedSites: [] }));
  await sleep(600);
  check('emptied list clears excludeMatches', !((await reg(worker)).excludeMatches?.length), JSON.stringify((await reg(worker)).excludeMatches));
  check('after clearing: injected again', (await injectedCount(`http://127.0.0.1:${port}/`)) === 2);

  // 重新開啟 Options：顯示已儲存的清單
  await worker.evaluate(() => chrome.storage.local.set({ excludedSites: ['example.org'] }));
  const opt2 = await browser.newPage();
  await opt2.goto(`chrome-extension://${extId}/options/options.html`);
  await opt2.waitForSelector('#new-site');
  await sleep(300);
  check('options reloads stored list', JSON.stringify(await opt2.$$eval('#site-list .site', (els) => els.map((e) => e.textContent))) === '["example.org"]');
  // 開著的 Options 分頁跟著 storage 更新
  check('open options page follows storage', JSON.stringify(await opt.$$eval('#site-list .site', (els) => els.map((e) => e.textContent))) === '["example.org"]');
  check('no SW errors', swErrors.length === 0, JSON.stringify(swErrors));
} finally { await browser.close().catch(() => {}); srv.close(); }
done();
