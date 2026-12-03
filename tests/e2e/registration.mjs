// content script 的動態註冊：只註冊一次、頂層與 iframe 都注入，重新啟動瀏覽器後不會重複註冊。
import { launch, startServer, sw, check, done, sleep, injectedCount } from './lib.mjs';
const { srv, port } = await startServer();
let { browser, userDataDir, swErrors } = await launch();
try {
  let worker = await sw(browser);
  await sleep(1000);
  let reg = await worker.evaluate(() => chrome.scripting.getRegisteredContentScripts());
  check('content script registered once', reg.length === 1 && reg[0].id === 'gloss-content', JSON.stringify(reg));
  check('allFrames + all_urls', reg[0]?.allFrames === true && reg[0]?.matches?.[0] === '<all_urls>');

  const injected = await injectedCount(browser, `http://127.0.0.1:${port}/`);
  check('injected in top frame and iframe', injected === 2, injected);

  check('no SW errors (first run)', swErrors.length === 0, JSON.stringify(swErrors));
  await browser.close();

  // 用同一個 profile 重新啟動瀏覽器：註冊仍在，重新載入擴充套件不出錯
  ({ browser, swErrors } = await launch({ userDataDir }));
  worker = await sw(browser);
  await sleep(1500);
  reg = await worker.evaluate(() => chrome.scripting.getRegisteredContentScripts());
  check('exactly one registration after browser restart', reg.length === 1, JSON.stringify(reg));
  check('no SW errors (second run)', swErrors.length === 0, JSON.stringify(swErrors));
  const injected2 = await injectedCount(browser, `http://127.0.0.1:${port}/`);
  check('still injected after restart', injected2 === 2, injected2);
} finally { await browser.close().catch(() => {}); srv.close(); }
done();
