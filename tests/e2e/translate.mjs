// 從擴充套件自己的頁面送 lookup 訊息，驗證背景端的翻譯流程（真的呼叫 Google）。
import { launch, check, done, sleep } from './lib.mjs';

async function run(args, body) {
  const { browser, extId, swErrors } = await launch({ args });
  try {
    const page = await browser.newPage();
    await page.goto(`chrome-extension://${extId}/options/options.html`);
    await page.waitForSelector('#new-site');
    const send = (text) => page.evaluate(async (text) => {
      const t0 = performance.now();
      const response = await chrome.runtime.sendMessage({ type: 'lookup', requestId: 'r1', text });
      return { response, ms: Math.round(performance.now() - t0) };
    }, text);
    await body(send, swErrors, page);
  } finally { await browser.close().catch(() => {}); }
}

console.log('real network');
await run([], async (send, swErrors, page) => {
  let r = await send('The server stores user information in memory.');
  console.log('   ', JSON.stringify(r));
  check('translation ok', r.response?.ok === true && r.response.translation.source === 'google');
  check('Taiwan usage applied (使用者, not 用戶)', r.response?.translation?.text.includes('使用者') && !r.response.translation.text.includes('用戶'));
  check('not truncated', r.response?.translation?.truncated === false);
  check('first lookup under 2s', r.ms < 2000, r.ms + 'ms');

  for (const s of ['The surgery was performed under local anesthesia.', 'Exercise improves blood circulation.', 'The study followed the standard surgical procedure.']) {
    r = await send(s);
    console.log('   ', r.ms + 'ms', r.response?.translation?.text);
  }
  r = await send('The surgery was performed under local anesthesia.');
  check('局部麻醉 preserved', r.response?.translation?.text.includes('局部麻醉'), r.response?.translation?.text);

  r = await send('這是一段純中文的文字');
  check('no English letters → no-english', r.response?.ok === false && r.response.error === 'no-english', JSON.stringify(r));

  const long = 'The doctor prescribed antibiotics for the infection. '.repeat(80); // 4,240 字元
  r = await send(long);
  check('long passage translated and marked truncated', r.response?.ok === true && r.response.translation.truncated === true, JSON.stringify(r).slice(0, 200));
  console.log('    long passage', r.ms + 'ms, 譯文長度', r.response?.translation?.text.length);

  const other = await page.evaluate(() => chrome.runtime.sendMessage({ type: 'something-else' }).then((x) => String(x), (e) => 'rejected: ' + e.message));
  console.log('    unknown message type →', other);
  check('no SW errors', swErrors.length === 0, JSON.stringify(swErrors));
});

console.log('Google endpoint unreachable');
await run(['--host-resolver-rules=MAP translate.googleapis.com 127.0.0.1:9'], async (send) => {
  const r = await send('The server stores user information in memory.');
  console.log('   ', JSON.stringify(r));
  check('failure reported as translation-failed', r.response?.ok === false && r.response.error === 'translation-failed');
});
done();
