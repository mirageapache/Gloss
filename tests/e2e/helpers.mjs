// 讀取彈窗狀態、找字的位置、模擬 Alt + 雙擊／拖曳。

// 透過 CDP 讀 closed shadow root 裡的彈窗（DevTools 看得到 closed root）
export async function popupState(page, frame = null) {
  // 讀到一半彈窗的外層元素被搬動（搬進或搬出 modal dialog）的話，剛拿到的 nodeId 會失效；重讀一次。
  for (let attempt = 0; ; attempt++) {
    try {
      return await readPopupState(page);
    } catch (error) {
      if (attempt >= 3 || !/Could not find node with given id/.test(String(error))) throw error;
    }
  }
}
async function readPopupState(page) {
  const cdp = await page.createCDPSession();
  try {
    const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
    const found = [];
    (function walk(n) {
      if (n.shadowRoots) for (const s of n.shadowRoots) found.push({ host: n, shadow: s });
      for (const c of n.children || []) walk(c);
      if (n.contentDocument) walk(n.contentDocument);
      if (n.shadowRoots) for (const s of n.shadowRoots) walk(s);
    })(root);
    const mine = found.filter((f) => JSON.stringify(f.shadow).includes('"panel"'));
    const out = [];
    for (const f of mine) {
      const panel = (function find(n) {
        if (n.attributes && n.attributes.includes('panel')) return n;
        for (const c of n.children || []) { const r = find(c); if (r) return r; }
        return null;
      })(f.shadow);
      // 先讀版面框、再讀內容：兩次讀取之間小視窗剛好顯示新結果的話，反過來讀會把舊的內容配上「已顯示」，
      // 等小視窗的測試就會拿到上一次 Lookup 的內容。
      let box = null;
      try { box = (await cdp.send('DOM.getBoxModel', { nodeId: panel.nodeId })).model; } catch {}
      const { outerHTML } = await cdp.send('DOM.getOuterHTML', { nodeId: panel.nodeId });
      const hidden = !box; // popover 關閉時 display: none，沒有版面框
      out.push({ hidden, html: outerHTML, box });
    }
    return out;
  } finally { await cdp.detach(); }
}
export const visible = (s) => s.filter((p) => !p.hidden);
export const textOf = (p) => p.html.replace(/<[^>]+>/g, '');

export async function center(page, selector, wordIndexFraction = 0.1) {
  return page.$eval(selector, (el, f) => {
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width * f, y: r.top + r.height / 2, left: r.left, right: r.right, top: r.top, bottom: r.bottom };
  }, wordIndexFraction);
}
// 某個字的中心點（視窗座標）
export async function wordPoint(target, selector, word) {
  return target.$eval(selector, (el, word) => {
    const node = [...el.childNodes].find((n) => n.nodeType === 3 && n.data.includes(word)) || el.querySelector('*').firstChild;
    const i = node.data.indexOf(word);
    const r = document.createRange(); r.setStart(node, i); r.setEnd(node, i + word.length);
    const b = r.getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  }, word);
}
export async function altDoubleClick(page, x, y) {
  await page.keyboard.down('Alt');
  await page.mouse.click(x, y, { count: 2 });
  await page.keyboard.up('Alt');
}
export async function altDrag(page, x1, y1, x2, y2) {
  await page.keyboard.down('Alt');
  await page.mouse.move(x1, y1); await page.mouse.down();
  await page.mouse.move((x1 + x2) / 2, y1, { steps: 4 }); await page.mouse.move(x2, y2, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up('Alt');
}


// 彈窗裡 class 含 className 的元素（透過 CDP 穿過 closed shadow root）。
// 回傳 [{ attributes: { 名稱: 值 }, center: { x, y } | null }]，center 是視窗座標，看不到的元素是 null。
export async function popupElements(page, className) {
  const cdp = await page.createCDPSession();
  try {
    const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
    const matches = [];
    (function walk(node, inPopup) {
      const attributes = {};
      for (let i = 0; i < (node.attributes?.length ?? 0); i += 2) attributes[node.attributes[i]] = node.attributes[i + 1];
      const classes = (attributes.class ?? '').split(/\s+/);
      const inside = inPopup || classes.includes('panel');
      if (inPopup && classes.includes(className)) matches.push({ nodeId: node.nodeId, attributes });
      for (const child of node.children ?? []) walk(child, inside);
      for (const shadow of node.shadowRoots ?? []) walk(shadow, inside);
      if (node.contentDocument) walk(node.contentDocument, false);
    })(root, false);
    const out = [];
    for (const { nodeId, attributes } of matches) {
      let center = null;
      try {
        const { border } = (await cdp.send('DOM.getBoxModel', { nodeId })).model;
        center = { x: (border[0] + border[2]) / 2, y: (border[1] + border[5]) / 2 };
      } catch {}
      out.push({ attributes, center });
    }
    return out;
  } finally { await cdp.detach(); }
}

// 在最上層 frame 的 content script 環境（isolated world）裡執行程式：回傳 evaluate(expression)。
// 網頁自己的環境看不到 content script 的全域變數，也換不掉它用的瀏覽器 API，所以要直接進到那個環境。
export async function contentWorld(page) {
  const cdp = await page.createCDPSession();
  const contexts = [];
  cdp.on('Runtime.executionContextCreated', (event) => contexts.push(event.context));
  await cdp.send('Runtime.enable'); // 已經存在的環境會在這時一次回報
  const { frameTree } = await cdp.send('Page.getFrameTree');
  const context = contexts.find((c) => c.origin.startsWith('chrome-extension://') && c.auxData?.frameId === frameTree.frame.id);
  if (!context) throw new Error('找不到 content script 的執行環境');
  return async (expression) => {
    const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', { contextId: context.id, expression, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
}

// 一段無聲的 WAV（8 kHz、16 位元、單聲道），回傳 base64。用來當作測試的發音錄音：解碼、播放都是真的，但不出聲。
export function silentWav(seconds = 0.3) {
  const samples = Math.round(8000 * seconds);
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + samples * 2, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); // fmt 區塊長度
  wav.writeUInt16LE(1, 20); // PCM
  wav.writeUInt16LE(1, 22); // 單聲道
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16000, 28); // 每秒位元組數
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(samples * 2, 40);
  return wav.toString('base64');
}

// 換掉 service worker 的 fetch：Free Dictionary 與 Wikimedia Commons 的請求由測試回答，其他請求照常送出。
// 回傳 { set(config), calls() }。config：
//   entries   { 字: Free Dictionary 的回應（陣列） }，沒列到的字回應 404（查不到）
//   audio     發音錄音的內容（base64）；null 表示 Commons 與 Free Dictionary 都下載不到
//   delay     Free Dictionary 回應前等多久（毫秒）
//   audioDelay  下載錄音前等多久（毫秒）
//   passthrough  true 表示全部照常送出（真的連到這兩個服務）
// calls() 回傳到目前為止被攔下的請求：[{ kind: 'entries' | 'commons-api' | 'commons-file' | 'fd-audio', detail }]
// service worker 重新啟動後替身就不見了；launch() 預設讓 DevTools 連著 worker，它不會閒置停止。
export async function stubEnrichSources(worker, initial = {}) {
  const set = (config) => worker.evaluate((config) => {
    globalThis.__enrichStub.config = { entries: {}, audio: null, delay: 0, audioDelay: 0, passthrough: false, ...config };
  }, config);
  await worker.evaluate(() => {
    const stub = (globalThis.__enrichStub = { config: {}, calls: [] });
    const realFetch = globalThis.fetch;
    const bytes = (base64) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    globalThis.fetch = async (input, ...rest) => {
      const url = String(input);
      const { entries, audio, delay, audioDelay, passthrough } = stub.config;
      const kind =
        url.startsWith('https://api.dictionaryapi.dev/api/v2/entries/en/') ? 'entries'
        : url.startsWith('https://commons.wikimedia.org/w/api.php') ? 'commons-api'
        : url.startsWith('https://upload.wikimedia.org/') ? 'commons-file'
        : url.startsWith('https://api.dictionaryapi.dev/media/') ? 'fd-audio'
        : null;
      if (!kind) return realFetch(input, ...rest);
      const detail = kind === 'entries' ? decodeURIComponent(url.split('/').pop()) : url;
      stub.calls.push({ kind, detail });
      if (passthrough) return realFetch(input, ...rest);
      if (kind === 'entries') {
        if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
        return Object.hasOwn(entries, detail)
          ? new Response(JSON.stringify(entries[detail]), { headers: { 'content-type': 'application/json' } })
          : new Response(JSON.stringify({ title: 'No Definitions Found' }), { status: 404 });
      }
      if (audioDelay && kind !== 'commons-file') await new Promise((resolve) => setTimeout(resolve, audioDelay));
      if (!audio || kind === 'fd-audio') return new Response('<html>404</html>', { status: 404, headers: { 'content-type': 'text/html' } });
      if (kind === 'commons-api') {
        const info = { url: 'https://upload.wikimedia.org/wikipedia/commons/test/En-us-test.wav', mime: 'audio/wav', size: bytes(audio).length };
        return new Response(JSON.stringify({ query: { pages: [{ imageinfo: [info] }] } }));
      }
      return new Response(bytes(audio), { headers: { 'content-type': 'audio/wav' } });
    };
  });
  await set(initial);
  return { set, calls: () => worker.evaluate(() => globalThis.__enrichStub.calls) };
}
