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
      const { outerHTML } = await cdp.send('DOM.getOuterHTML', { nodeId: panel.nodeId });
      let box = null;
      try { box = (await cdp.send('DOM.getBoxModel', { nodeId: panel.nodeId })).model; } catch {}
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
