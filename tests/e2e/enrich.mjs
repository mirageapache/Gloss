// 分段顯示的第二段（enrich）與真人錄音：ECDICT 的詞條先顯示，Free Dictionary 的英文定義、例句、同義詞後補；
// 發音按鈕有錄音時播放錄音（由 background 下載，用 Web Audio 播放），沒有或失敗時改用語音合成。
// 前半用替身回答 Free Dictionary 與 Wikimedia Commons 的請求；最後一段真的連到這兩個服務。
import { launch, startServer, sw, check, done, sleep, shot } from './lib.mjs';
import { popupState, popupElements, contentWorld, visible, textOf, wordPoint, altDoubleClick, altDrag, silentWav, stubEnrichSources } from './helpers.mjs';

const AUDIO = 'https://api.dictionaryapi.dev/media/pronunciations/en/';
const COMMONS = 'https://commons.wikimedia.org/w/index.php?curid=';
const ENTRIES = {
  prescribe: [{
    word: 'prescribe',
    phonetic: '/pɹɪˈskɹaɪb/',
    phonetics: [{ text: '/pɹɪˈskɹaɪb/', audio: `${AUDIO}prescribe-us.mp3`, sourceUrl: `${COMMONS}9028859` }],
    meanings: [{
      partOfSpeech: 'verb',
      definitions: [
        { definition: 'To order a drug for use by a particular patient.', example: 'The doctor prescribed aspirin.', synonyms: [] },
        { definition: 'To specify by writing as a required procedure.', synonyms: ['dictate'] },
        { definition: 'A third definition that must not be shown.', synonyms: [] },
      ],
      synonyms: ['order', 'recommend'],
    }],
  }],
  // 沒有錄音的字
  hypertension: [{ word: 'hypertension', phonetics: [], meanings: [{ partOfSpeech: 'noun', definitions: [{ definition: 'Abnormally high blood pressure.' }], synonyms: ['high blood pressure'] }] }],
};

const { srv, port } = await startServer();
const { browser, extId, swErrors } = await launch({ dictionary: 'import' });
try {
  const worker = await sw(browser);
  const sources = await stubEnrichSources(worker, { entries: ENTRIES, audio: silentWav() });
  const callsOf = async (kind) => (await sources.calls()).filter((call) => call.kind === kind);

  const ext = await browser.newPage();
  await ext.goto(`chrome-extension://${extId}/options/options.html`);
  const send = (message) => ext.evaluate((message) => chrome.runtime.sendMessage(message), message);

  console.log('background');
  let r = await send({ type: 'enrich', requestId: 'r', words: ['prescribe', 'prescribed'] });
  check('enrich answers one item per word, null when not found', r?.ok === true && r.enrichments.length === 2 && r.enrichments[1] === null, JSON.stringify(r));
  const enrichment = r.enrichments[0];
  check('definitions are limited to 2 per part of speech, with example', enrichment?.meanings.length === 1 && enrichment.meanings[0].pos === 'v.' && enrichment.meanings[0].definitions.length === 2 && enrichment.meanings[0].definitions[0].example === 'The doctor prescribed aspirin.', JSON.stringify(enrichment?.meanings));
  check('synonyms merged', JSON.stringify(enrichment?.synonyms) === '["order","recommend","dictate"]', JSON.stringify(enrichment?.synonyms));
  check('audio names its Commons source', enrichment?.audio?.commonsPageId === 9028859 && enrichment.audio.url === `${AUDIO}prescribe-us.mp3`, JSON.stringify(enrichment?.audio));
  check('one Free Dictionary request per word', JSON.stringify((await callsOf('entries')).map((c) => c.detail)) === '["prescribe","prescribed"]', JSON.stringify(await sources.calls()));
  r = await send({ type: 'enrich', requestId: 'r', words: ['The doctor prescribed antibiotics for the infection'] });
  check('a Passage is refused and never sent', r?.ok === false && r.error === 'invalid' && (await callsOf('entries')).length === 2, JSON.stringify(r));
  r = await send({ type: 'pronunciation', audio: enrichment.audio });
  check('pronunciation returns the recording as base64', r?.ok === true && r.data === silentWav(), JSON.stringify(r).slice(0, 120));
  check('recording came from Commons (API, then file)', (await callsOf('commons-api')).length === 1 && (await callsOf('commons-file')).length === 1 && (await callsOf('fd-audio')).length === 0, JSON.stringify(await sources.calls()));
  r = await send({ type: 'pronunciation', audio: { url: 'https://example.com/a.mp3' } });
  check('pronunciation refuses other hosts', r?.ok === false && r.error === 'invalid', JSON.stringify(r));

  console.log('popup: staged display');
  const page = await browser.newPage();
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  await page.setViewport({ width: 1000, height: 800, deviceScaleFactor: 2 });
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await page.goto(`http://127.0.0.1:${port}/`);
  await sleep(600);

  // 記錄 content script 播放的錄音與交給語音合成的內容（語音合成的音量設成 0）。
  const spy = `
    globalThis.__recordings = [];
    globalThis.__spoken = [];
    globalThis.__stops = 0;
    // __blockAudio 設成 true：音訊輸出一直沒有啟動（例如輸出裝置還沒醒）
    globalThis.__blockAudio = false;
    const RealAudioContext = AudioContext;
    globalThis.AudioContext = class extends RealAudioContext {
      get state() { return __blockAudio ? 'suspended' : super.state; }
      resume() { return __blockAudio ? new Promise(() => {}) : super.resume(); }
    };
    const realStop = AudioBufferSourceNode.prototype.stop;
    AudioBufferSourceNode.prototype.stop = function (...args) { __stops++; return realStop.apply(this, args); };
    const realStart = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      __recordings.push({ duration: this.buffer.duration, state: this.context.state });
      return realStart.apply(this, args);
    };
    const realSpeak = speechSynthesis.speak.bind(speechSynthesis);
    speechSynthesis.speak = (utterance) => { utterance.volume = 0; __spoken.push(utterance.text); realSpeak(utterance); };
  `;
  let inContentScript = await contentWorld(page);
  await inContentScript(spy);
  const recordings = () => inContentScript('__recordings');
  const spoken = () => inContentScript('__spoken');

  const trigger = async (target, selector, word) => {
    await target.keyboard.press('Escape');
    await target.mouse.click(900, 780);
    await sleep(300);
    const c = await wordPoint(target, selector, word);
    await altDoubleClick(target, c.x, c.y);
  };
  const popupWhen = async (target, condition) => {
    for (let i = 0; i < 80; i++) {
      const p = visible(await popupState(target))[0];
      if (p && condition(textOf(p), p)) return p;
      await sleep(50);
    }
    return visible(await popupState(target))[0] ?? null;
  };
  const definitionsOf = (p) => (p?.html.match(/class="definitions"/g) ?? []).length;

  await sources.set({ entries: ENTRIES, audio: silentWav(), delay: 700 });
  await trigger(page, '#p1', 'prescribed');
  let p = await popupWhen(page, (text) => text.includes('ECDICT'));
  check('ECDICT entry is shown before Free Dictionary answers', p && textOf(p).includes('開處方') && definitionsOf(p) === 0 && !textOf(p).includes('Free Dictionary'), p && textOf(p));
  const before = p?.box;
  let buttons = await popupElements(page, 'speak');
  check('before enrich the button promises speech synthesis only', buttons[0]?.attributes.title === '播放發音', JSON.stringify(buttons[0]?.attributes));
  p = await popupWhen(page, (text) => text.includes('Free Dictionary'));
  let text = p ? textOf(p) : '';
  check('definitions and example are added', text.includes('To order a drug for use by a particular patient.') && text.includes('“The doctor prescribed aspirin.”') && text.includes('To specify by writing'), text);
  check('only the first 2 definitions are shown', !text.includes('A third definition'), text);
  check('synonyms are added', text.includes('同義詞：order, recommend, dictate'), text);
  check('source line names both sources', text.includes('ECDICT、Free Dictionary'), text);
  check('only the entry Free Dictionary knows is enriched', definitionsOf(p) === 1 && (p.html.match(/class="entry"/g) ?? []).length === 2, p?.html);
  check('added content sits between senses and inflections', /class="senses".*class="definitions".*class="synonyms".*class="inflections"/s.test(p?.html ?? ''), p?.html);
  check('English definitions are tagged lang="en"', /class="definitions" lang="en"/.test(p?.html ?? ''), p?.html.slice(0, 300));
  check('popup keeps its left edge and stays inside the viewport', p && before && Math.abs(p.box.border[0] - before.border[0]) < 1 && p.box.border[1] >= 0 && p.box.border[5] <= 800, JSON.stringify([before?.border, p?.box.border]));
  buttons = await popupElements(page, 'speak');
  check('button says a recording is available, only where there is one', buttons[0]?.attributes.title === '播放發音（真人錄音）' && buttons[1]?.attributes.title === '播放發音', JSON.stringify(buttons.map((b) => b.attributes.title)));
  await page.screenshot({ path: shot('enrich-popup-light.png'), clip: { x: p.box.border[0] - 16, y: Math.max(0, p.box.border[1] - 60), width: p.box.width + 32, height: p.box.height + 76 } });
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'dark' }]);
  await sleep(200);
  await page.screenshot({ path: shot('enrich-popup-dark.png'), clip: { x: p.box.border[0] - 16, y: Math.max(0, p.box.border[1] - 60), width: p.box.width + 32, height: p.box.height + 76 } });
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);

  console.log('popup: recording');
  await page.mouse.click(buttons[0].center.x, buttons[0].center.y);
  let sawActive = false;
  for (let i = 0; i < 40; i++) {
    const [button] = await popupElements(page, 'speak');
    if (button?.attributes.class.includes('is-speaking')) sawActive = true;
    if (sawActive && !button?.attributes.class.includes('is-speaking')) break;
    await sleep(50);
  }
  let played = await recordings();
  check('click plays the recording', played.length === 1 && played[0].state === 'running' && Math.abs(played[0].duration - 0.3) < 0.05, JSON.stringify(played));
  check('speech synthesis is not used when the recording plays', (await spoken()).length === 0, JSON.stringify(await spoken()));
  check('button is active while playing, back to normal after', sawActive && !(await popupElements(page, 'speak'))[0].attributes.class.includes('is-speaking'));
  const untouched = await page.evaluate(() => ({ selection: getSelection().toString().trim(), focus: document.activeElement?.tagName }));
  check('popup stays open, selection and focus untouched', visible(await popupState(page)).length === 1 && untouched.selection === 'prescribed' && untouched.focus === 'BODY', JSON.stringify(untouched));
  const downloads = (await callsOf('commons-file')).length;
  await page.mouse.click(buttons[0].center.x, buttons[0].center.y);
  await sleep(600);
  played = await recordings();
  check('second click replays without downloading again', played.length === 2 && (await callsOf('commons-file')).length === downloads, JSON.stringify(played));
  // 沒有錄音的詞條（prescribed 的形容詞詞條）用語音合成
  await page.mouse.click(buttons[1].center.x, buttons[1].center.y);
  await sleep(800);
  check('entry without a recording uses speech synthesis', JSON.stringify(await spoken()) === '["prescribed"]' && (await recordings()).length === 2, JSON.stringify(await spoken()));

  console.log('popup: recording unavailable');
  await sources.set({ entries: ENTRIES, audio: null });
  await trigger(page, '#p1', 'prescribed');
  p = await popupWhen(page, (t) => t.includes('Free Dictionary'));
  buttons = await popupElements(page, 'speak');
  const spokenBefore = (await spoken()).length;
  await page.mouse.click(buttons[0].center.x, buttons[0].center.y);
  for (let i = 0; i < 40 && (await spoken()).length === spokenBefore; i++) await sleep(50);
  check('download fails → speech synthesis speaks the Lemma', (await spoken()).at(-1) === 'prescribe' && (await spoken()).length === spokenBefore + 1 && (await recordings()).length === 2, JSON.stringify(await spoken()));
  check('both sources were tried', (await callsOf('fd-audio')).length === 1, JSON.stringify(await sources.calls()));
  // 等語音合成念完
  for (let i = 0; i < 60; i++) {
    buttons = await popupElements(page, 'speak');
    if (!buttons[0].attributes.class.includes('is-speaking')) break;
    await sleep(50);
  }
  check('button no longer promises a recording, and is not stuck active', buttons[0].attributes.title === '播放發音' && !buttons[0].attributes.class.includes('is-speaking'), JSON.stringify(buttons[0].attributes));
  const failedDownloads = (await callsOf('commons-api')).length;
  await page.mouse.click(buttons[0].center.x, buttons[0].center.y);
  for (let i = 0; i < 40 && (await spoken()).length < spokenBefore + 2; i++) await sleep(50);
  check('after a failure the entry goes straight to speech synthesis', (await spoken()).length === spokenBefore + 2 && (await callsOf('commons-api')).length === failedDownloads, JSON.stringify(await spoken()));

  console.log('popup: closing while a recording loads or plays');
  const openPrescribed = async () => {
    await trigger(page, '#p1', 'prescribed');
    await popupWhen(page, (t) => t.includes('Free Dictionary'));
    return popupElements(page, 'speak');
  };
  const heard = async () => ({ recordings: (await recordings()).length, spoken: (await spoken()).length });
  await sources.set({ entries: ENTRIES, audio: silentWav(), audioDelay: 700 });
  buttons = await openPrescribed();
  let heardBefore = await heard();
  await page.mouse.click(buttons[0].center.x, buttons[0].center.y);
  await sleep(150);
  await page.keyboard.press('Escape');
  await sleep(1400);
  check('popup closed while the recording downloads: nothing is heard afterwards', JSON.stringify(await heard()) === JSON.stringify(heardBefore), JSON.stringify([heardBefore, await heard()]));
  buttons = await openPrescribed();
  await page.mouse.click(buttons[0].center.x, buttons[0].center.y);
  await sleep(150);
  await trigger(page, '#p1', 'antibiotics');
  await popupWhen(page, (t) => t.includes('抗生素'));
  await sleep(1400);
  check('another Lookup while the recording downloads: the old word is not heard', JSON.stringify(await heard()) === JSON.stringify(heardBefore), JSON.stringify([heardBefore, await heard()]));
  await sources.set({ entries: ENTRIES, audio: silentWav(3) });
  buttons = await openPrescribed();
  const stopsBefore = await inContentScript('__stops');
  await page.mouse.click(buttons[0].center.x, buttons[0].center.y);
  for (let i = 0; i < 40 && (await recordings()).length === heardBefore.recordings; i++) await sleep(50);
  await sleep(200);
  await page.keyboard.press('Escape');
  await sleep(200);
  check('popup closed while the recording plays: playback stops', (await recordings()).length === heardBefore.recordings + 1 && (await inContentScript('__stops')) === stopsBefore + 1, JSON.stringify([await recordings(), await inContentScript('__stops')]));

  console.log('popup: audio output slow to start');
  await sources.set({ entries: ENTRIES, audio: silentWav() });
  buttons = await openPrescribed();
  heardBefore = await heard();
  await inContentScript('__blockAudio = true');
  await page.mouse.click(buttons[0].center.x, buttons[0].center.y);
  for (let i = 0; i < 60 && (await spoken()).length === heardBefore.spoken; i++) await sleep(50);
  check('output not started in time → speech synthesis this once', (await spoken()).at(-1) === 'prescribe' && (await spoken()).length === heardBefore.spoken + 1 && (await recordings()).length === heardBefore.recordings, JSON.stringify(await heard()));
  for (let i = 0; i < 60 && (await popupElements(page, 'speak'))[0].attributes.class.includes('is-speaking'); i++) await sleep(50);
  buttons = await popupElements(page, 'speak');
  check('the recording is kept for the next press', buttons[0].attributes.title === '播放發音（真人錄音）', JSON.stringify(buttons[0].attributes));
  await inContentScript('__blockAudio = false');
  const downloadsBefore = (await callsOf('commons-file')).length;
  await page.mouse.click(buttons[0].center.x, buttons[0].center.y);
  for (let i = 0; i < 40 && (await recordings()).length === heardBefore.recordings; i++) await sleep(50);
  check('next press plays the recording, without downloading again', (await recordings()).length === heardBefore.recordings + 1 && (await spoken()).length === heardBefore.spoken + 1 && (await callsOf('commons-file')).length === downloadsBefore, JSON.stringify(await heard()));
  await sleep(500);

  console.log('popup: stale and missing answers');
  // 還在等 prescribed 的補充內容時改查別的字：遲到的回應不能加到新的小視窗上
  await sources.set({ entries: ENTRIES, audio: silentWav(), delay: 900 });
  await trigger(page, '#p1', 'prescribed');
  await popupWhen(page, (t) => t.includes('開處方'));
  await sources.set({ entries: {}, audio: null, delay: 0 });
  await trigger(page, '#p1', 'antibiotics');
  p = await popupWhen(page, (t) => t.includes('抗生素'));
  await sleep(1200);
  p = visible(await popupState(page))[0];
  check('late enrich answer for the previous Lookup is dropped', p && textOf(p).includes('抗生素') && definitionsOf(p) === 0 && !textOf(p).includes('Free Dictionary'), p && textOf(p));
  check('not found at Free Dictionary: popup unchanged, no error', p && !/失敗|錯誤/.test(textOf(p)) && textOf(p).includes('ECDICT'), p && textOf(p));
  // 補充內容回來之前就關掉小視窗
  await sources.set({ entries: ENTRIES, audio: silentWav(), delay: 600 });
  await trigger(page, '#p1', 'prescribed');
  await popupWhen(page, (t) => t.includes('開處方'));
  await page.keyboard.press('Escape');
  await sleep(1000);
  check('closing before the answer arrives keeps the popup closed', visible(await popupState(page)).length === 0);
  // 翻譯（Passage）不送 enrich
  await sources.set({ entries: ENTRIES, audio: silentWav() });
  const entriesBefore = (await callsOf('entries')).length;
  await page.keyboard.press('Escape');
  await page.mouse.click(900, 780);
  await sleep(300);
  const from = await wordPoint(page, '#p1', 'doctor');
  const to = await wordPoint(page, '#p1', 'infection');
  await altDrag(page, from.x, from.y, to.x, to.y);
  p = await popupWhen(page, (t) => t.includes('Google 翻譯'));
  await sleep(500);
  check('a translated Passage sends nothing to Free Dictionary', p && textOf(p).includes('Google 翻譯') && (await callsOf('entries')).length === entriesBefore, JSON.stringify(await sources.calls()));

  console.log('popup: no phonetic in ECDICT, tall content');
  // 靠近視窗底部的字：補上內容後放不下，改放到上方
  await page.evaluate(() => {
    const low = document.createElement('p');
    low.id = 'low';
    low.textContent = 'Chronic hypertension needs treatment.';
    low.style.cssText = 'position:fixed;left:40px;top:600px;margin:0';
    document.body.append(low);
  });
  const tall = { hypertension: [{ word: 'hypertension', phonetics: [], meanings: ['noun', 'verb', 'adjective'].map((partOfSpeech) => ({ partOfSpeech, definitions: [{ definition: 'A long definition that takes room. '.repeat(4) }, { definition: 'Another long definition. '.repeat(4) }] })) }] };
  await sources.set({ entries: tall, audio: null, delay: 500 });
  await trigger(page, '#low', 'hypertension');
  p = await popupWhen(page, (t) => t.includes('ECDICT'));
  const wordBox = await page.$eval('#low', (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; });
  const fitsBelow = p && p.box.border[1] >= wordBox.bottom;
  p = await popupWhen(page, (t) => t.includes('Free Dictionary'));
  check('taller popup moves above the selection instead of covering it', fitsBelow && p && p.box.border[5] <= wordBox.top && p.box.border[1] >= 0, JSON.stringify([wordBox, p?.box.border]));
  await page.screenshot({ path: shot('enrich-popup-above.png') });

  console.log('strict CSP page');
  // 網頁的內容安全政策不准載入任何媒體：錄音是 background 下載、用 Web Audio 播放的，照樣播得出來
  const strict = await browser.newPage();
  await strict.setViewport({ width: 1000, height: 800, deviceScaleFactor: 2 });
  await strict.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await strict.goto(`http://127.0.0.1:${port}/csp`);
  await sleep(600);
  const cspViolations = [];
  strict.on('console', (message) => { if (/Content Security Policy/i.test(message.text())) cspViolations.push(message.text()); });
  const inStrict = await contentWorld(strict);
  await inStrict(spy);
  await sources.set({ entries: ENTRIES, audio: silentWav() });
  await trigger(strict, '#p1', 'prescribed');
  p = await popupWhen(strict, (t) => t.includes('Free Dictionary'));
  buttons = await popupElements(strict, 'speak');
  await strict.mouse.click(buttons[0].center.x, buttons[0].center.y);
  for (let i = 0; i < 40 && (await inStrict('__recordings')).length === 0 && (await inStrict('__spoken')).length === 0; i++) await sleep(50);
  check('recording plays on a page whose CSP blocks all media', (await inStrict('__recordings')).length === 1 && (await inStrict('__spoken')).length === 0, JSON.stringify([await inStrict('__recordings'), await inStrict('__spoken')]));
  check('no CSP violation reported', cspViolations.length === 0, JSON.stringify(cspViolations));
  await strict.close();

  console.log('Excluded Site');
  // 開著的分頁的網站被加進清單：留在分頁裡的 content script 再送 enrich、pronunciation 也不會有任何請求送出去
  await page.bringToFront();
  inContentScript = await contentWorld(page);
  const stubbedCalls = (await sources.calls()).length;
  await worker.evaluate(() => chrome.storage.local.set({ excludedSites: ['127.0.0.1'] }));
  await sleep(600);
  r = await inContentScript(`chrome.runtime.sendMessage({ type: 'enrich', requestId: 'x', words: ['prescribe'], ancestorOrigins: [] })`);
  check('enrich from an Excluded Site is refused', r?.ok === false && r.error === 'excluded', JSON.stringify(r));
  r = await inContentScript(`chrome.runtime.sendMessage({ type: 'pronunciation', audio: ${JSON.stringify(enrichment.audio)}, ancestorOrigins: [] })`);
  check('pronunciation from an Excluded Site is refused', r?.ok === false && r.error === 'excluded', JSON.stringify(r));
  check('nothing was sent for the Excluded Site', (await sources.calls()).length === stubbedCalls, JSON.stringify((await sources.calls()).slice(stubbedCalls)));
  await worker.evaluate(() => chrome.storage.local.set({ excludedSites: [] }));
  await sleep(600);

  console.log('real services');
  // 真的連到 Free Dictionary 與 Wikimedia Commons：回應的格式還是程式預期的樣子，錄音下載得到
  await sources.set({ passthrough: true });
  r = await send({ type: 'enrich', requestId: 'r', words: ['leaf', 'take off'] });
  const leaf = r?.enrichments?.[0];
  check('Free Dictionary: leaf has definitions, phonetic and a recording with a Commons source', r?.ok === true && leaf?.meanings.length > 0 && leaf.meanings[0].definitions[0].text.length > 0 && !!leaf.phonetic && Number.isInteger(leaf.audio?.commonsPageId), JSON.stringify(leaf));
  check('Free Dictionary: Phrase take off has definitions', r?.enrichments?.[1]?.meanings.length > 0, JSON.stringify(r?.enrichments?.[1]));
  console.log(`    leaf: ${leaf?.meanings.map((m) => `${m.pos} ×${m.definitions.length}`).join(', ')}; audio ${JSON.stringify(leaf?.audio)}`);
  r = leaf?.audio ? await send({ type: 'pronunciation', audio: leaf.audio }) : null;
  check('Commons: the recording downloads', r?.ok === true && r.data.length > 1000, JSON.stringify(r).slice(0, 160));
  // 真的錄音（Ogg）在 content script 裡解碼得了
  const decoded = r?.ok ? await inContentScript(`(async () => {
    const context = new AudioContext();
    const bytes = Uint8Array.from(atob(${JSON.stringify(r.data)}), (c) => c.charCodeAt(0));
    const buffer = await context.decodeAudioData(bytes.buffer);
    await context.close();
    return buffer.duration;
  })()`) : 0;
  check('the real recording decodes in the content script', decoded > 0.1 && decoded < 10, String(decoded));
  console.log(`    recording: ${r?.ok ? Math.round(r.data.length * 0.75 / 1024) : 0} KB, ${decoded.toFixed(2)} s; requests: ${(await sources.calls()).slice(-4).map((c) => c.kind).join(', ')}`);

  check('no page errors', pageErrors.length === 0, JSON.stringify(pageErrors));
  check('no SW errors', swErrors.length === 0, JSON.stringify(swErrors));
} finally {
  await browser.close();
  srv.close();
}
done();
