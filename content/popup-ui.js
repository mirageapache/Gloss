// 浮動小視窗。放在 closed Shadow DOM 裡，網站的 CSS 影響不到它，網站的腳本也讀不到內容。
// 一般腳本（不是 ES module）：與 content.js 共用同一個全域範圍，所以只對外留下 GlossPopup 一個名稱。
// 必須在 shared/anchor-tokens.js 之後載入。

const GlossPopup = (() => {
  const GAP_PX = 8; // 小視窗與選取範圍、視窗邊緣之間的距離

  const SOURCE_LABELS = { google: 'Google 翻譯' };

  // 樣式直接寫在這裡，用 adoptedStyleSheets 套用，不另外載入 CSS 檔：
  // 不必把檔案開放給網頁讀取（web_accessible_resources 會讓任何網頁偵測到這個擴充套件），
  // 沒有載入完成前的空窗，擴充套件重新載入後舊分頁也還能顯示提示。
  //
  // 顏色、字型、圓角等 token 來自 GlossTokens（shared/anchor-tokens.js，Anchor UI 的設計系統），
  // 外觀比照 Anchor UI 的 popover 元件，但字級、行高、內距與寬度放大一級（text-base、leading-relaxed），
  // 因為這裡要閱讀譯文與字典內容，不是簡短的選單。token 定義在 .panel 上，網頁自己的 CSS 變數蓋不過去。
  //
  // 小視窗是 popover，顯示時進入 top layer：網頁的 <dialog> 或全螢幕元素蓋不住它，
  // 也不受網頁 z-index 與 overflow 影響。顏色跟著系統的深色／淺色設定。
  const STYLES = `
    ${GlossTokens.css('.panel')}

    .panel {
      position: fixed;
      inset: auto;
      margin: 0;
      box-sizing: border-box;
      width: max-content;
      min-width: 10rem;
      /* 百分比以視窗扣掉捲軸後的大小計算（100vw 會含捲軸寬度） */
      max-width: min(26rem, calc(100% - 16px));
      max-height: min(360px, 60%);
      overflow-y: auto;
      overscroll-behavior: contain;
      scrollbar-width: thin;
      scrollbar-color: var(--color-text-muted) transparent;
      padding: var(--space-ms) var(--space-md);
      border: 1px solid var(--color-border);
      border-radius: var(--radius-md);
      background-color: var(--color-base);
      color: var(--color-text-primary);
      box-shadow: var(--shadow-popover);
      font-family: var(--font-ui);
      font-size: var(--text-base);
      line-height: var(--leading-relaxed);
      text-align: left;
      -webkit-font-smoothing: antialiased;

      opacity: 0;
      transition-property: opacity, scale, display, overlay;
      transition-duration: 150ms;
      transition-timing-function: ease;
      transition-behavior: allow-discrete;
    }

    .panel:popover-open {
      opacity: 1;
      @starting-style {
        opacity: 0;
      }
    }

    @media (prefers-reduced-motion: no-preference) {
      .panel {
        scale: 0.95;
      }
      .panel:popover-open {
        scale: 1;
        @starting-style {
          scale: 0.95;
        }
      }
    }

    @media (prefers-reduced-motion: reduce) {
      .panel {
        transition-duration: 80ms;
      }
    }

    .translation {
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      text-wrap: pretty;
    }

    /* 字典詞條（ECDICT）。有 2 個候選 Lemma 時上下排列，用分隔線隔開。 */
    .entry + .entry {
      margin-top: var(--space-ms);
      padding-top: var(--space-ms);
      border-top: 1px solid var(--color-border);
    }
    .headword {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 0 var(--space-sm);
    }
    .word {
      font-weight: var(--weight-semibold);
      overflow-wrap: anywhere;
    }
    .phonetic {
      color: var(--color-text-secondary);
      font-size: var(--text-sm);
    }
    .senses {
      margin: var(--space-xs) 0 0;
      padding: 0;
      list-style: none;
    }
    .senses li {
      overflow-wrap: anywhere;
    }
    .pos {
      margin-right: var(--space-xs);
      color: var(--color-brand-text);
      font-weight: var(--weight-medium);
    }
    .inflections {
      margin-top: var(--space-xs);
      color: var(--color-text-secondary);
      font-size: var(--text-sm);
      overflow-wrap: anywhere;
    }

    .meta {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-xs) var(--space-ms);
      margin-top: var(--space-sm);
      padding-top: var(--space-sm);
      border-top: 1px solid var(--color-border);
      color: var(--color-text-muted);
      font-size: var(--text-xs);
      line-height: var(--leading-normal);
    }

    .status {
      display: flex;
      align-items: center;
      gap: var(--space-sm);
      font-size: var(--text-sm);
    }
    .status.loading {
      color: var(--color-text-secondary);
    }
    .status.error {
      color: var(--color-danger-text);
    }
    .status svg {
      flex: none;
      width: 16px;
      height: 16px;
    }

    .spinner {
      flex: none;
      appearance: none;
      box-sizing: border-box;
      width: 14px;
      height: 14px;
      margin: 0;
      border: 2px solid var(--color-border);
      border-top-color: var(--color-brand-500);
      border-radius: 50%;
      background: none;
      animation: spin 0.8s linear infinite;
    }
    .spinner::-webkit-progress-bar,
    .spinner::-webkit-progress-value {
      display: none;
      background: none;
    }
    @media (prefers-reduced-motion: reduce) {
      .spinner {
        animation-duration: 1.6s;
      }
    }
    @media (forced-colors: active) {
      .spinner {
        forced-color-adjust: none;
        border-color: Canvas;
        border-top-color: CanvasText;
      }
    }
    @keyframes spin {
      to {
        rotate: 1turn;
      }
    }
  `;

  let host = null;
  let panel = null;
  // 回傳定位依據目前在視窗中的位置（DOMRect）。捲動或縮放視窗時重新呼叫，小視窗跟著移動。
  let getAnchorRect = null;
  let repositionFrame = 0;

  function ensureHost() {
    if (host?.isConnected) return;

    host = document.createElement('div');
    // 外層元素不佔版面；all: initial 擋掉網站對 div 設定的樣式。
    host.style.cssText = 'all: initial; position: absolute; top: 0; left: 0;';
    const shadow = host.attachShadow({ mode: 'closed' });

    const sheet = new CSSStyleSheet();
    sheet.replaceSync(STYLES);
    shadow.adoptedStyleSheets = [sheet];

    panel = document.createElement('div');
    panel.className = 'panel';
    // manual：不用瀏覽器內建的點擊外部關閉，開關一律由 content.js 控制。
    panel.popover = 'manual';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Gloss');
    // 內容以繁體中文為主（英文的部分另外標 lang="en"）。不設的話會沿用網頁的語言，
    // 螢幕報讀器會用英文念中文，日文網頁上的中文也會顯示成日文字形。
    panel.lang = 'zh-Hant-TW';

    shadow.append(panel);
    document.documentElement.append(host);
  }

  function block(className, text) {
    const node = document.createElement('div');
    node.className = className;
    node.textContent = text;
    return node;
  }

  // 英文的部分標上 lang，螢幕報讀器才會用英文發音。
  function english(className, text) {
    const node = document.createElement('span');
    node.className = className;
    node.lang = 'en';
    node.textContent = text;
    return node;
  }

  // entry: { word, phonetic, senses: [{ pos, text }], inflections }
  function entryBlock(entry) {
    const node = block('entry', '');
    const headword = block('headword', '');
    headword.append(english('word', entry.word));
    if (entry.phonetic) headword.append(english('phonetic', `/${entry.phonetic}/`));
    const senses = document.createElement('ul');
    senses.className = 'senses';
    for (const sense of entry.senses) {
      const item = document.createElement('li');
      if (sense.pos) item.append(english('pos', sense.pos));
      item.append(sense.text);
      senses.append(item);
    }
    node.append(headword, senses);
    if (entry.inflections.length > 0) {
      const inflections = block('inflections', '變化：');
      inflections.append(english('', entry.inflections.join(' / ')));
      node.append(inflections);
    }
    return node;
  }

  function errorIcon() {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('aria-hidden', 'true');
    const circle = document.createElementNS(ns, 'circle');
    circle.setAttribute('cx', '8');
    circle.setAttribute('cy', '8');
    circle.setAttribute('r', '6.5');
    circle.setAttribute('fill', 'none');
    circle.setAttribute('stroke', 'currentColor');
    circle.setAttribute('stroke-width', '1.5');
    const mark = document.createElementNS(ns, 'path');
    mark.setAttribute('d', 'M8 4.5v4.5M8 11v.5');
    mark.setAttribute('stroke', 'currentColor');
    mark.setAttribute('stroke-width', '1.5');
    mark.setAttribute('stroke-linecap', 'round');
    svg.append(circle, mark);
    return svg;
  }

  function isInViewport(rect, width, height) {
    return rect.bottom > 0 && rect.top < height && rect.right > 0 && rect.left < width;
  }

  // 放在選取範圍下方、靠左對齊；下方放不下就改放上方，左右超出就往內移。
  // 選取範圍捲出畫面時不再夾在視窗邊緣，讓小視窗跟著捲走。
  function place() {
    const anchor = getAnchorRect();
    // 選取的節點被網頁重新渲染或隱藏時，範圍會變成全 0；這時維持原本的位置，不跳到左上角。
    if (anchor.x === 0 && anchor.y === 0 && anchor.width === 0 && anchor.height === 0) return;
    // quirks mode 下 documentElement 的大小是整份文件，scrollingElement 才是視窗（扣掉捲軸）。
    const viewport = document.scrollingElement ?? document.documentElement;
    const { clientWidth: width, clientHeight: height } = viewport;
    const { offsetWidth: panelWidth, offsetHeight: panelHeight } = panel;

    let left = anchor.left;
    let top = anchor.bottom + GAP_PX;
    const roomBelow = height - anchor.bottom - GAP_PX * 2;
    const roomAbove = anchor.top - GAP_PX * 2;
    const above = panelHeight > roomBelow && roomAbove > roomBelow;
    if (above) top = anchor.top - GAP_PX - panelHeight;
    // 縮放動畫從靠近選取範圍的那一邊展開（比照 Anchor UI 的 popover）
    panel.style.transformOrigin = above ? 'bottom left' : 'top left';

    if (isInViewport(anchor, width, height)) {
      left = Math.max(GAP_PX, Math.min(left, width - panelWidth - GAP_PX));
      top = Math.max(GAP_PX, Math.min(top, height - panelHeight - GAP_PX));
    }
    panel.style.left = `${left}px`;
    panel.style.top = `${top}px`;
  }

  function schedulePlace() {
    if (repositionFrame) return;
    repositionFrame = requestAnimationFrame(() => {
      repositionFrame = 0;
      if (getAnchorRect) place();
    });
  }

  function startFollowing() {
    // capture：頁面裡任何一個可捲動區塊捲動時都要重新定位（scroll 事件不會冒泡）。
    // 網頁自己 shadow DOM 裡的捲動不會傳到 document，這種情況小視窗不會跟著移動。
    document.addEventListener('scroll', schedulePlace, { capture: true, passive: true });
    window.addEventListener('resize', schedulePlace, { passive: true });
  }

  function stopFollowing() {
    document.removeEventListener('scroll', schedulePlace, { capture: true });
    window.removeEventListener('resize', schedulePlace);
    cancelAnimationFrame(repositionFrame);
    repositionFrame = 0;
  }

  // anchor：回傳定位依據目前位置的函式，見 getAnchorRect。
  function show(anchor, nodes) {
    ensureHost();
    panel.replaceChildren(...nodes);
    getAnchorRect = anchor;
    if (!panel.matches(':popover-open')) {
      panel.showPopover();
      startFollowing();
    }
    place();
  }

  return {
    // 回應比較慢時才顯示，避免一般情況下閃一下。Word 查詞庫、Passage 翻譯都用同一個字樣。
    showLoading(anchor) {
      const status = document.createElement('div');
      status.className = 'status loading';
      status.setAttribute('role', 'status');
      const spinner = document.createElement('progress');
      spinner.className = 'spinner';
      spinner.setAttribute('aria-hidden', 'true'); // 旁邊的文字已經說明狀態，不重複朗讀
      status.append(spinner, '查詢中…');
      show(anchor, [status]);
    },

    // translation: { text, source, truncated }
    // dictionaryNotReady：Word 或 Phrase 因為詞庫還沒匯入完成而改用翻譯。
    showTranslation(anchor, translation, { dictionaryNotReady = false } = {}) {
      const meta = block('meta', '');
      meta.append(block('source', SOURCE_LABELS[translation.source] ?? translation.source));
      if (translation.truncated) {
        meta.append(block('note', '僅翻譯前 3,000 字'));
      }
      if (dictionaryNotReady) {
        meta.append(block('note', '詞庫尚未匯入完成'));
      }
      show(anchor, [block('translation', translation.text), meta]);
    },

    // dictionary: { query, entries, guessed }（見 background/dictionary.js 的 findEntries）
    showDictionary(anchor, dictionary) {
      const meta = block('meta', '');
      meta.append(block('source', 'ECDICT'));
      const lemmatized = dictionary.entries.some((entry) => entry.word.toLowerCase() !== dictionary.query.toLowerCase());
      if (lemmatized) {
        const query = block('note', '查詢：');
        query.append(english('', dictionary.query));
        meta.append(query);
      }
      if (dictionary.guessed) {
        meta.append(block('note', '依字尾推測的原形'));
      }
      show(anchor, [...dictionary.entries.map(entryBlock), meta]);
    },

    showError(anchor, message) {
      const status = block('status error', '');
      status.setAttribute('role', 'alert');
      status.append(errorIcon(), message);
      show(anchor, [status]);
    },

    hide() {
      getAnchorRect = null;
      stopFollowing();
      if (panel?.matches(':popover-open')) panel.hidePopover();
    },

    // 事件是否發生在小視窗裡面。closed shadow root 外面看到的 target 是外層元素。
    contains(event) {
      return host !== null && event.composedPath().includes(host);
    },
  };
})();
