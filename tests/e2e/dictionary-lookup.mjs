// Word 與 Phrase 查 ECDICT（詞庫匯入完成後）：候選 Lemma、標點與大小寫、字尾規則、Phrase 整串查、
// 查不到或詞庫未完成時改用翻譯；彈窗顯示詞條。
import { launch, startServer, sw, check, done, sleep, shot } from './lib.mjs';
import { popupState, visible, textOf, wordPoint, altDoubleClick } from './helpers.mjs';

const { srv, port } = await startServer();
const { browser, extId, swErrors } = await launch({ dictionary: 'import' });
try {
  const worker = await sw(browser);
  // 記錄 service worker 送出的翻譯請求：查到詞庫時不該有
  await worker.evaluate(() => {
    globalThis.__translateCalls = 0;
    const realFetch = globalThis.fetch;
    globalThis.fetch = (url, ...rest) => {
      if (String(url).includes('translate.googleapis.com')) globalThis.__translateCalls++;
      return realFetch(url, ...rest);
    };
  });
  const translateCalls = () => worker.evaluate(() => globalThis.__translateCalls);

  const ext = await browser.newPage();
  await ext.goto(`chrome-extension://${extId}/options/options.html`);
  const send = (text) => ext.evaluate((text) => chrome.runtime.sendMessage({ type: 'lookup', requestId: 'r', text }), text);
  const words = (r) => r?.dictionary?.entries.map((e) => e.word);

  console.log('background');
  let r = await send('prescribed');
  check('prescribed → prescribe (and its own adjective entry)', words(r)?.[0] === 'prescribe' && r.dictionary.query === 'prescribed', JSON.stringify(words(r)));
  const prescribe = r.dictionary.entries[0];
  check('entry has phonetic, senses with pos, inflections', prescribe.phonetic && prescribe.senses[0].pos === 'v.' && prescribe.senses[0].text.includes('開處方') && prescribe.inflections.includes('prescribing'), JSON.stringify(prescribe));
  check('leaves → leave, leaf', JSON.stringify(words(await send('leaves'))) === '["leave","leaf"]');
  check('left → leave, left', JSON.stringify(words(await send('left'))) === '["leave","left"]');
  r = await send('Hypertension.');
  check('sentence-initial capital and period', JSON.stringify(words(r)) === '["hypertension"]' && r.dictionary.query === 'Hypertension', JSON.stringify(r.dictionary));
  check("possessive doctor's → doctor", JSON.stringify(words(await send('doctor’s'))) === '["doctor"]');
  check('quoted e.g. keeps its periods', JSON.stringify(words(await send('“e.g.”'))) === '["e.g."]');
  check('case-insensitive key: polishes → Polish', JSON.stringify(words(await send('polishes'))) === '["Polish"]');
  r = await send('in.');
  check('sentence-final in. is the preposition, not 英寸', JSON.stringify(words(r)) === '["in"]', JSON.stringify(words(r)));
  r = await send('accessors');
  check('suffix rule: accessors → accessor (guessed)', JSON.stringify(words(r)) === '["accessor"]' && r.dictionary.guessed === true, JSON.stringify(r));
  r = await send('Take off,');
  check('phrase looked up whole', JSON.stringify(words(r)) === '["take off"]' && r.dictionary.query === 'Take off', JSON.stringify(r.dictionary));
  check('dictionary hits sent nothing to Google', (await translateCalls()) === 0);
  r = await send('args');
  check('suffix rule ignores abbreviation Arg', !words(r)?.includes('Arg'), JSON.stringify(words(r)));

  r = await send('xyzzyq');
  check('unknown word falls back to translation', r?.ok === true && r.translation?.source === 'google' && !r.dictionaryNotReady, JSON.stringify(r));
  r = await send('took offs');
  check('unknown phrase falls back to translation', r?.ok === true && !!r.translation, JSON.stringify(r));
  r = await send('The doctor prescribed antibiotics for the infection.');
  check('passage is translated', r?.ok === true && !!r.translation);

  console.log('popup');
  const page = await browser.newPage();
  await page.setViewport({ width: 1000, height: 800, deviceScaleFactor: 2 });
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.evaluate(() => { document.getElementById('p2').textContent = 'The leaves fell and the doctor left early.'; });
  await sleep(600);
  const popupFor = async (selector, word) => {
    await page.keyboard.press('Escape');
    await page.mouse.click(900, 780);
    await sleep(300);
    const c = await wordPoint(page, selector, word);
    await altDoubleClick(page, c.x, c.y);
    for (let i = 0; i < 60; i++) {
      const p = visible(await popupState(page))[0];
      if (p && /[一-鿿]/.test(textOf(p)) && !textOf(p).includes('查詢中')) return p;
      await sleep(50);
    }
    return visible(await popupState(page))[0];
  };
  let p = await popupFor('#p1', 'prescribed');
  check('popup shows the entry', p && textOf(p).includes('prescribe') && textOf(p).includes('開處方') && textOf(p).includes('ECDICT'), p && textOf(p));
  check('popup shows inflections', p && textOf(p).includes('變化：'));
  check('popup content is tagged zh-Hant-TW, English parts en', p && /class="panel"[^>]*lang="zh-Hant-TW"|lang="zh-Hant-TW"[^>]*class="panel"/.test(p.html) && p.html.includes('<span class="word" lang="en">prescribe</span>'), p && p.html.slice(0, 200));
  p = await popupFor('#p2', 'leaves');
  check('popup shows two candidate entries', p && (p.html.match(/class="entry"/g) ?? []).length === 2 && textOf(p).includes('查詢：leaves'), p && textOf(p));
  await page.screenshot({ path: shot('dictionary-popup-light.png'), clip: { x: p.box.border[0] - 16, y: p.box.border[1] - 60, width: p.box.width + 32, height: p.box.height + 76 } });
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'dark' }]);
  await sleep(200);
  await page.screenshot({ path: shot('dictionary-popup-dark.png'), clip: { x: p.box.border[0] - 16, y: p.box.border[1] - 60, width: p.box.width + 32, height: p.box.height + 76 } });
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);

  console.log('dictionary not ready');
  // 假裝詞庫是舊版本：Word 改用翻譯，彈窗註明
  await worker.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('gloss-ecdict');
    open.onsuccess = () => {
      const tx = open.result.transaction('meta', 'readwrite');
      tx.objectStore('meta').put({ version: 'old', stepsDone: 1 }, 'import');
      tx.oncomplete = () => { open.result.close(); resolve(); };
      tx.onabort = () => reject(tx.error);
    };
  }));
  r = await send('prescribed');
  check('not ready → translation with dictionaryNotReady', r?.ok === true && !!r.translation && r.dictionaryNotReady === true, JSON.stringify(r));
  p = await popupFor('#p1', 'antibiotics');
  check('popup notes 詞庫尚未匯入完成', p && textOf(p).includes('詞庫尚未匯入完成') && textOf(p).includes('Google 翻譯'), p && textOf(p));
  check('no SW errors', swErrors.length === 0, JSON.stringify(swErrors));
} finally {
  await browser.close();
  srv.close();
}
done();
