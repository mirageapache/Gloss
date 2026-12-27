// 發音按鈕（沒有錄音可播的情況；有錄音時見 enrich.mjs）：每個詞條一顆、用語音合成念出 Lemma
// （en-US，有本機英文語音就用本機的，不挑特效語音）；按下時不搶焦點、事件不傳給網頁；
// 選取在網頁的 modal dialog 裡時，小視窗放進 dialog 才點得到，關閉後搬回原處。
import { launch, startServer, sw, check, done, sleep, shot } from './lib.mjs';
import { popupState, popupElements, contentWorld, visible, textOf, wordPoint, altDoubleClick, stubEnrichSources } from './helpers.mjs';

const { srv, port } = await startServer();
const { browser, swErrors } = await launch({ dictionary: 'import' });
try {
  // Free Dictionary 一律回答查不到：每個詞條都沒有錄音，按下去用的是語音合成。
  await stubEnrichSources(await sw(browser));
  const page = await browser.newPage();
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  await page.setViewport({ width: 1000, height: 800, deviceScaleFactor: 2 });
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await page.goto(`http://127.0.0.1:${port}/`);
  await sleep(600);

  // 記錄 content script 交給語音合成的內容。音量設成 0，真的念出來但不出聲，才測得到 start／end 之後的狀態。
  const inContentScript = await contentWorld(page);
  await inContentScript(`
    globalThis.__spoken = [];
    globalThis.__speechEvents = [];
    globalThis.__speechLog = [];
    const realSpeak = speechSynthesis.speak.bind(speechSynthesis);
    speechSynthesis.speak = (utterance) => {
      utterance.volume = 0;
      __spoken.push({ text: utterance.text, lang: utterance.lang, voice: utterance.voice?.name ?? null, local: utterance.voice?.localService ?? null });
      for (const type of ['start', 'end']) utterance.addEventListener(type, () => { __speechEvents.push(type); __speechLog.push(type + ':' + utterance.text); });
      utterance.addEventListener('error', (event) => { __speechEvents.push('error:' + event.error); __speechLog.push('error:' + utterance.text); });
      realSpeak(utterance);
    };
  `);
  const spoken = () => inContentScript('__spoken');
  const speechEvents = () => inContentScript('__speechEvents');
  // 網頁自己的監聽器（冒泡階段）不該收到小視窗裡的點擊
  await page.evaluate(() => { window.__pageClicks = 0; document.addEventListener('click', () => { window.__pageClicks++; }); });

  const lookup = async (selector, word) => {
    await page.mouse.click(900, 780);
    await sleep(300);
    const c = await wordPoint(page, selector, word);
    await altDoubleClick(page, c.x, c.y);
    for (let i = 0; i < 60; i++) {
      const p = visible(await popupState(page))[0];
      if (p && textOf(p).includes('ECDICT')) return p;
      await sleep(50);
    }
    return visible(await popupState(page))[0];
  };

  console.log('button');
  let p = await lookup('#p1', 'prescribed');
  const entryCount = (p?.html.match(/class="entry"/g) ?? []).length;
  let buttons = await popupElements(page, 'speak');
  check('one button per entry', entryCount === 2 && buttons.length === 2, `${entryCount} entries, ${buttons.length} buttons`);
  check('button is labelled with the Lemma', buttons[0]?.attributes['aria-label'] === '播放 prescribe 的發音' && buttons[0]?.attributes.type === 'button', JSON.stringify(buttons[0]?.attributes));
  await page.screenshot({ path: shot('pronunciation-button.png'), clip: { x: p.box.border[0] - 16, y: p.box.border[1] - 60, width: p.box.width + 32, height: p.box.height + 76 } });

  console.log('speech');
  await page.evaluate(() => { window.__pageClicks = 0; });
  await page.mouse.click(buttons[0].center.x, buttons[0].center.y);
  // 語音清單還沒載入時，會先等它載入（最多 500 ms）才念
  let said = [];
  for (let i = 0; i < 20 && said.length === 0; i++) {
    await sleep(50);
    said = await spoken();
  }
  check('click speaks the Lemma in en-US', said.length === 1 && said[0].text === 'prescribe' && said[0].lang === 'en-US', JSON.stringify(said));
  // Windows 上雙擊會連後面的空格一起選
  const untouched = await page.evaluate(() => ({ selection: getSelection().toString().trim(), focus: document.activeElement?.tagName }));
  check('popup stays open, selection and focus untouched', visible(await popupState(page)).length === 1 && untouched.selection === 'prescribed' && untouched.focus === 'BODY', JSON.stringify(untouched));
  check('page listeners do not see the click', (await page.evaluate(() => window.__pageClicks)) === 0);
  // 真的語音引擎：有的話，念的時候按鈕是作用中，念完恢復。沒有語音可用的環境只記錄，不算失敗。
  let sawSpeaking = false;
  let events = [];
  for (let i = 0; i < 100; i++) {
    const [button] = await popupElements(page, 'speak');
    if (button?.attributes.class.includes('is-speaking')) sawSpeaking = true;
    events = await speechEvents();
    if (events.some((e) => e === 'end' || e.startsWith('error'))) break;
    await sleep(50);
  }
  console.log(`    voice: ${said[0]?.voice ?? '(browser default)'}; events: ${events.join(', ') || '(none)'}`);
  if (events.includes('start')) {
    await sleep(100);
    const [button] = await popupElements(page, 'speak');
    check('button is active while speaking, back to normal after', sawSpeaking && events.includes('end') && !button.attributes.class.includes('is-speaking'), `${sawSpeaking} ${events} ${button.attributes.class}`);
  } else {
    console.log('    這個環境沒有可用的語音引擎，略過念出來之後的檢查');
  }
  buttons = await popupElements(page, 'speak');
  await page.mouse.click(buttons[1].center.x, buttons[1].center.y);
  await sleep(100);
  said = await spoken();
  check('second entry speaks its own word', said.length === 2 && said[1].text === 'prescribed', JSON.stringify(said));
  // 語音的挑選：有英文語音就一定用英文的，有本機的英文語音就用本機的。
  // puppeteer 啟動的 Chrome 沒有 Google 的遠端語音；只裝中文語音的 Windows 上這裡沒有英文語音可挑，檢查不到。
  const voices = await inContentScript(`speechSynthesis.getVoices().map((v) => ({ name: v.name, lang: v.lang, local: v.localService }))`);
  const english = voices.filter((v) => /^en\b/i.test(v.lang));
  const used = voices.find((v) => v.name === said[1]?.voice) ?? null;
  console.log(`    English voices here: ${english.map((v) => v.name).join('; ') || '(none)'}; used: ${used?.name ?? '(browser default)'}`);
  check('picks an English voice when there is one, a local one when possible', english.length === 0 ? used === null : /^en\b/i.test(used?.lang ?? '') && used.local === english.some((v) => v.local), JSON.stringify(used));
  // macOS 的特效語音和正常語音一樣是本機的 en-US 語音，照字母順序 Albert 排第一個；有正常的英文語音時不能挑到它們。
  const novelty = new Set(['Albert', 'Bad News', 'Bahh', 'Bells', 'Boing', 'Bubbles', 'Cellos', 'Deranged', 'Good News', 'Hysterical', 'Jester', 'Organ', 'Pipe Organ', 'Superstar', 'Trinoids', 'Whisper', 'Wobble', 'Zarvox']);
  const isNovelty = (v) => novelty.has(v.name.replace(/\s*[(（].*$/, ''));
  const normalLocal = english.filter((v) => v.local === english.some((e) => e.local) && !isNovelty(v));
  check('does not pick a novelty voice when a normal one exists', normalLocal.length === 0 || (used !== null && !isNovelty(used)), JSON.stringify(used));
  if (english.some((v) => v.name === 'Samantha' && v.local)) check('prefers Samantha on macOS', used?.name === 'Samantha', JSON.stringify(used));
  // 第一次按下時語音清單可能還沒載入；等它載入再念，前後兩次才會是同一個語音。
  check('first and second click use the same voice', said[0]?.voice === said[1]?.voice, `${said[0]?.voice} / ${said[1]?.voice}`);

  console.log('pressing quickly');
  // 第一個字還沒開始念就按第二顆：取消之後馬上念的話，Chrome 會把第二句一起丟掉，之後幾次也都沒聲音
  if (events.includes('start')) {
    const rounds = [];
    for (let round = 0; round < 4; round++) {
      await inContentScript('__speechLog.length = 0');
      await page.mouse.click(buttons[0].center.x, buttons[0].center.y);
      await sleep(15);
      await page.mouse.click(buttons[1].center.x, buttons[1].center.y);
      let log = [];
      for (let i = 0; i < 60; i++) {
        log = await inContentScript('__speechLog');
        if (log.includes('end:prescribed')) break;
        await sleep(50);
      }
      rounds.push(log);
    }
    check('the last pressed entry is always spoken', rounds.every((log) => log.includes('start:prescribed') && log.includes('end:prescribed') && !log.includes('end:prescribe')), JSON.stringify(rounds));
    const [first, second] = await popupElements(page, 'speak');
    check('no button is left active', !first.attributes.class.includes('is-speaking') && !second.attributes.class.includes('is-speaking'));

    // 網頁自己在念的語音：關閉小視窗（使用者在網頁上點一下）不能把它停掉
    await page.evaluate(() => {
      window.__pageSpeech = [];
      const utterance = new SpeechSynthesisUtterance('one two three four five six seven eight nine ten eleven twelve');
      utterance.volume = 0;
      utterance.lang = 'en-US';
      for (const type of ['start', 'end', 'error']) utterance.addEventListener(type, (event) => window.__pageSpeech.push(type + (event.error ? ':' + event.error : '')));
      window.__pageUtterance = utterance;
      speechSynthesis.speak(utterance);
    });
    for (let i = 0; i < 40 && !(await page.evaluate(() => window.__pageSpeech)).includes('start'); i++) await sleep(50);
    await page.mouse.click(900, 780);
    await sleep(400);
    const pageSpeech = await page.evaluate(() => window.__pageSpeech);
    check("closing the popup leaves the page's own speech alone", visible(await popupState(page)).length === 0 && pageSpeech.includes('start') && !pageSpeech.some((e) => e.startsWith('error')), JSON.stringify(pageSpeech));
    await page.evaluate(() => speechSynthesis.cancel());
    await sleep(300);
  }

  console.log('modal dialog on the page');
  await page.mouse.click(900, 780);
  await page.evaluate(() => {
    const d = document.createElement('dialog');
    d.id = 'dlg';
    d.innerHTML = '<p id="dp">The patient has hypertension and diabetes.</p>';
    // 矮的 dialog：小視窗會畫在它的範圍外
    d.style.cssText = 'width:400px;padding:4px;margin-top:120px';
    d.firstChild.style.margin = '0';
    // 常見的寫法：點在 dialog 的範圍外就關閉
    d.addEventListener('click', (event) => {
      const r = d.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) d.close();
    });
    document.body.append(d);
    d.showModal();
  });
  await sleep(200);
  const dialogState = () => page.evaluate(() => { const d = document.getElementById('dlg'); return { open: d.open, children: d.children.length }; });
  const inDialog = async (word) => {
    const c = await wordPoint(page, '#dp', word);
    await altDoubleClick(page, c.x, c.y);
    for (let i = 0; i < 60; i++) {
      const s = visible(await popupState(page))[0];
      if (s && textOf(s).includes('ECDICT')) return s;
      await sleep(50);
    }
    return null;
  };
  p = await inDialog('hypertension');
  check('popup shown for a selection inside the dialog', !!p, JSON.stringify(await dialogState()));
  check('popup host is inside the dialog while shown', (await dialogState()).children === 2, JSON.stringify(await dialogState()));
  buttons = await popupElements(page, 'speak');
  const before = (await spoken()).length;
  // 按鈕在 dialog 的範圍外也要按得到，而且不會觸發「點外面就關閉」
  const dialogBox = await page.evaluate(() => { const r = document.getElementById('dlg').getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; });
  check('the button is outside the dialog box', buttons[0].center.y > dialogBox.bottom || buttons[0].center.y < dialogBox.top, `button y ${Math.round(buttons[0].center.y)}, dialog ${Math.round(dialogBox.top)}–${Math.round(dialogBox.bottom)}`);
  await page.mouse.click(buttons[0].center.x, buttons[0].center.y);
  await sleep(150);
  said = await spoken();
  check('button is clickable inside a modal dialog', said.length === before + 1 && said.at(-1).text === 'hypertension', JSON.stringify(said));
  check('dialog stays open after the click', (await dialogState()).open === true);
  await page.screenshot({ path: shot('pronunciation-dialog.png') });
  // 點 dialog 裡面的其他地方：小視窗關閉，外層元素搬回原處
  const other = await wordPoint(page, '#dp', 'patient');
  await page.mouse.click(other.x, other.y);
  await sleep(300);
  check('closing the popup moves the host back out of the dialog', visible(await popupState(page)).length === 0 && (await dialogState()).children === 1 && (await dialogState()).open, JSON.stringify(await dialogState()));
  p = await inDialog('diabetes');
  check('second Lookup in the dialog works', !!p && (await dialogState()).children === 2);
  await page.evaluate(() => document.getElementById('dlg').close());
  await page.mouse.click(900, 780);
  await sleep(300);
  p = await lookup('#p1', 'antibiotics');
  check('after the dialog closes, the popup works on the page again', !!p && (await dialogState()).children === 1, JSON.stringify(await dialogState()));

  console.log('popover and light-dismiss dialog on the page');
  // 瀏覽器會在點到外面時關掉這兩種元素（light dismiss）；小視窗要放進它們裡面，按發音按鈕才不會把它們關掉
  const lookupIn = async (selector, word) => {
    const c = await wordPoint(page, selector, word);
    await altDoubleClick(page, c.x, c.y);
    for (let i = 0; i < 60; i++) {
      const s = visible(await popupState(page))[0];
      if (s && textOf(s).includes('ECDICT')) return s;
      await sleep(50);
    }
    return null;
  };
  await page.mouse.click(900, 780);
  await page.evaluate(() => {
    const pop = document.createElement('div');
    pop.id = 'pop';
    pop.popover = 'auto';
    pop.innerHTML = '<p id="pp" style="margin:0">Chronic hypertension needs treatment.</p>';
    pop.style.cssText = 'margin:120px auto auto 40px;padding:4px;width:400px';
    document.body.append(pop);
    pop.showPopover();
  });
  await sleep(200);
  const popoverState = () => page.evaluate(() => { const e = document.getElementById('pop'); return { open: e.matches(':popover-open'), children: e.children.length }; });
  p = await lookupIn('#pp', 'hypertension');
  check('popup shown for a selection inside a page popover', !!p && (await popoverState()).open, JSON.stringify(await popoverState()));
  check('popup host is inside the popover while shown', (await popoverState()).children === 2, JSON.stringify(await popoverState()));
  buttons = await popupElements(page, 'speak');
  const popoverBox = await page.evaluate(() => { const r = document.getElementById('pop').getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; });
  let spokenBefore = (await spoken()).length;
  await page.mouse.click(buttons[0].center.x, buttons[0].center.y);
  await sleep(300);
  check('speak button outside the popover box works and keeps the popover open', (buttons[0].center.y > popoverBox.bottom || buttons[0].center.y < popoverBox.top) && (await spoken()).length === spokenBefore + 1 && (await popoverState()).open, JSON.stringify([await popoverState(), buttons[0].center, popoverBox]));
  const inside = await wordPoint(page, '#pp', 'Chronic');
  await page.mouse.click(inside.x, inside.y);
  await sleep(300);
  check('closing the popup moves the host back out of the popover', visible(await popupState(page)).length === 0 && (await popoverState()).children === 1 && (await popoverState()).open, JSON.stringify(await popoverState()));
  await page.evaluate(() => document.getElementById('pop').remove());

  if (await page.evaluate(() => 'closedBy' in HTMLDialogElement.prototype)) {
    await page.evaluate(() => {
      const d = document.createElement('dialog');
      d.id = 'dlg2';
      d.setAttribute('closedby', 'any');
      d.innerHTML = '<p id="dp2" style="margin:0">The patient has diabetes.</p>';
      d.style.cssText = 'margin:120px auto auto 40px;padding:4px;width:400px';
      document.body.append(d);
      d.show();
    });
    await sleep(200);
    const dialog2 = () => page.evaluate(() => { const d = document.getElementById('dlg2'); return { open: d.open, children: d.children.length }; });
    p = await lookupIn('#dp2', 'diabetes');
    check('popup host is inside a non-modal closedby="any" dialog', !!p && (await dialog2()).children === 2 && (await dialog2()).open, JSON.stringify(await dialog2()));
    buttons = await popupElements(page, 'speak');
    spokenBefore = (await spoken()).length;
    await page.mouse.click(buttons[0].center.x, buttons[0].center.y);
    await sleep(300);
    check('speak button keeps the closedby="any" dialog open', (await spoken()).length === spokenBefore + 1 && (await dialog2()).open, JSON.stringify(await dialog2()));
    await page.evaluate(() => document.getElementById('dlg2').remove());
  } else {
    console.log('    這個 Chrome 不支援 <dialog closedby>，略過');
  }
  await page.mouse.click(900, 780);
  await sleep(300);

  check('no page errors', pageErrors.length === 0, JSON.stringify(pageErrors));
  check('no SW errors', swErrors.length === 0, JSON.stringify(swErrors));
} finally {
  await browser.close();
  srv.close();
}
done();
