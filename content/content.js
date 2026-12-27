// Content script（一般腳本，不是 ES module；在 popup-ui.js 之後載入）。
// 偵測 Trigger、送出 Lookup、把結果交給 GlossPopup 顯示。
// 階段 1 的 Trigger 寫死：按住 Alt／Option 的同時雙擊或拖曳選取。設定介面在階段 4。

(() => {
  // 雙擊時 mouseup 與 dblclick 會接連觸發；等這麼久再處理，兩個事件就合併成一次 Lookup。
  const TRIGGER_MERGE_MS = 50;
  // 回應超過這麼久才顯示「查詢中」，一般情況下不會閃一下。
  const LOADING_DELAY_MS = 300;

  let mergeTimer = null;
  // 目前這次 Lookup 的 ID。收到回應時 ID 不同就丟棄，避免舊結果蓋掉新結果。
  let currentRequestId = null;
  let requestCounter = 0;
  // 這次按下滑鼠之後選取範圍有沒有變過。沒變就不是「選取文字」的手勢
  // （例如按住 Alt 點按鈕），不能把原本就選著的文字再查一次。
  // selectionchange 比 mouseup、dblclick 晚到，所以要等合併的延遲過後才能讀這個值。
  let selectionChangedSinceMouseDown = false;
  // 這個 frame 是不是在 Excluded Site 上。content script 被注入之後清單才改變時會是 true，
  // 這時連連結點擊都不攔截，做到完全沒有反應。判斷一律由 background 做。
  let onExcludedSite = false;

  function isTriggerModifierHeld(event) {
    return event.altKey;
  }

  function hasEnglishLetter(text) {
    return /[A-Za-z]/.test(text);
  }

  function isPasswordFieldFocused() {
    const active = document.activeElement;
    return active instanceof HTMLInputElement && active.type === 'password';
  }

  // 小視窗的定位依據：
  //   rect()  回傳選取範圍目前在視窗中的位置，捲動時小視窗跟著移動。
  //           輸入框裡的選取沒有可用的範圍位置，改用滑鼠位置，只跟著頁面捲動。
  //   node    選取所在的節點。選取在網頁的 modal dialog 裡時，小視窗要放進那個 dialog 才點得到。
  function anchorFor(selection, pointer) {
    const range = selection.getRangeAt(0).cloneRange();
    const node = range.startContainer;
    const rect = range.getBoundingClientRect();
    if (rect.width > 0 || rect.height > 0) return { node, rect: () => range.getBoundingClientRect() };
    const { scrollX, scrollY } = window;
    return {
      node,
      rect: () => new DOMRect(pointer.x - (window.scrollX - scrollX), pointer.y - (window.scrollY - scrollY), 0, 0),
    };
  }

  // 關閉小視窗，並取消還沒送出或還在等回應的 Lookup。
  function closePopup() {
    clearTimeout(mergeTimer);
    currentRequestId = null;
    GlossPopup.hide();
  }

  // 送訊息給 background。擴充套件重新載入或停用後，舊分頁裡的 content script
  // 已經無法通訊，這時回傳 null。
  async function sendToBackground(message) {
    try {
      return await chrome.runtime.sendMessage({
        ...message,
        // background 用來檢查這個 frame 的每一層上層是不是 Excluded Site。
        ancestorOrigins: [...location.ancestorOrigins],
      });
    } catch (error) {
      console.warn('[Gloss] 無法與 background 通訊', error);
      return null;
    }
  }

  async function refreshExcludedState() {
    const response = await sendToBackground({ type: 'is-excluded' });
    onExcludedSite = response?.excluded === true;
    if (onExcludedSite) closePopup();
  }

  // 按下發音按鈕時，由小視窗呼叫：請 background 下載錄音，回傳音檔內容（base64）；拿不到就回傳 null。
  async function loadAudio(audio) {
    const response = await sendToBackground({ type: 'pronunciation', audio });
    return response?.ok ? response.data : null;
  }

  // 分段顯示的第二段（dev_plan.md 4.4）：小視窗已經顯示 ECDICT 的詞條，再補上 Free Dictionary 的內容。
  // 失敗、查不到都不處理，小視窗維持原狀。
  async function enrichDictionary(requestId, dictionary) {
    const words = dictionary.entries.map((entry) => entry.word);
    const response = await sendToBackground({ type: 'enrich', requestId, words });
    if (currentRequestId !== requestId) return;
    if (response?.ok) GlossPopup.addEnrichments(response.enrichments, { loadAudio });
  }

  async function startLookup(pointer) {
    const selection = window.getSelection();
    const text = selection?.toString().trim() ?? '';
    // 不含英文字母的選取不產生 Lookup，也不送出任何訊息。
    if (!selection || selection.rangeCount === 0 || !hasEnglishLetter(text)) return;
    if (!selectionChangedSinceMouseDown || isPasswordFieldFocused()) return;

    const anchor = anchorFor(selection, pointer);
    const requestId = `${Date.now()}-${++requestCounter}`;
    currentRequestId = requestId;
    GlossPopup.hide();

    const loadingTimer = setTimeout(() => {
      if (currentRequestId === requestId) GlossPopup.showLoading(anchor);
    }, LOADING_DELAY_MS);
    const response = await sendToBackground({ type: 'lookup', requestId, text });
    clearTimeout(loadingTimer);
    if (currentRequestId !== requestId) return;

    if (response === null) {
      GlossPopup.showError(anchor, 'Gloss 已重新載入或停用，請重新整理這個分頁');
    } else if (response?.ok && response.dictionary) {
      GlossPopup.showDictionary(anchor, response.dictionary);
      enrichDictionary(requestId, response.dictionary);
    } else if (response?.ok) {
      GlossPopup.showTranslation(anchor, response.translation, {
        dictionaryNotReady: response.dictionaryNotReady === true,
      });
    } else if (response?.error === 'translation-failed' || response?.error === 'internal') {
      GlossPopup.showError(anchor, '翻譯失敗');
    } else {
      // 'excluded' 或 'no-english'：完全沒有反應（也收起可能已經出現的「查詢中」）。
      // 不用 closePopup：它會取消剛剛才觸發、還在合併等待中的下一次 Lookup。
      currentRequestId = null;
      GlossPopup.hide();
      onExcludedSite = response?.error === 'excluded';
    }
  }

  function onTriggerGesture(event) {
    if (onExcludedSite || event.button !== 0 || !isTriggerModifierHeld(event)) return;
    if (GlossPopup.contains(event)) return;
    const pointer = { x: event.clientX, y: event.clientY };
    clearTimeout(mergeTimer);
    mergeTimer = setTimeout(() => startLookup(pointer), TRIGGER_MERGE_MS);
  }

  document.addEventListener('mouseup', onTriggerGesture, true);
  document.addEventListener('dblclick', onTriggerGesture, true);
  document.addEventListener('selectionchange', () => {
    selectionChangedSinceMouseDown = true;
  });

  // 按住修飾鍵點到連結時，攔截連結的預設行為（Option + 點擊會下載連結）。
  // 用 composedPath 找連結：連結在網頁自己的 shadow DOM 裡時，event.target 只會是外層元素。
  document.addEventListener(
    'click',
    (event) => {
      if (onExcludedSite || !isTriggerModifierHeld(event)) return;
      const onLink = event
        .composedPath()
        .some((node) => node instanceof Element && node.matches('a[href], area[href]'));
      if (onLink) event.preventDefault();
    },
    true,
  );

  // 點擊小視窗以外的地方或按 Esc 就關閉；還在等回應的 Lookup 也一併取消。
  document.addEventListener(
    'mousedown',
    (event) => {
      if (GlossPopup.contains(event)) return;
      selectionChangedSinceMouseDown = false;
      closePopup();
    },
    true,
  );
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Escape') closePopup();
    },
    true,
  );

  // 每個 frame 各有自己的 content script 與小視窗，點別的 frame 時這裡收不到 mousedown，
  // 要靠失去焦點來關閉。最上層頁面只在焦點移進 iframe 時關閉：
  // 切換到別的視窗或應用程式時保留小視窗，回來還看得到。iframe 分不出這兩種情況，一律關閉。
  window.addEventListener('blur', () => {
    if (window !== window.top) {
      closePopup();
      return;
    }
    setTimeout(() => {
      if (document.activeElement instanceof HTMLIFrameElement) closePopup();
    }, 0);
  });

  // Excluded Site 清單改變時重新確認。最上層頁面在注入當下一定不在清單內（excludeMatches），
  // 但 iframe 可能被內嵌在 Excluded Site 的頁面裡，所以 iframe 在載入時也要問一次。
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && 'excludedSites' in changes) refreshExcludedState();
  });
  if (window !== window.top) refreshExcludedState();
})();
