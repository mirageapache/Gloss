// 浮動小視窗。放在 closed Shadow DOM 裡，網站的 CSS 影響不到它，網站的腳本也讀不到內容。
// 一般腳本（不是 ES module）：與 content.js 共用同一個全域範圍，所以只對外留下 GlossPopup 一個名稱。

const GlossPopup = (() => {
  const GAP_PX = 8; // 小視窗與選取範圍、視窗邊緣之間的距離

  // 樣式直接寫在這裡，用 adoptedStyleSheets 套用，不另外載入 CSS 檔：
  // 不必把檔案開放給網頁讀取（web_accessible_resources 會讓任何網頁偵測到這個擴充套件），
  // 沒有載入完成前的空窗，擴充套件重新載入後舊分頁也還能顯示提示。
  const STYLES = `
    .panel {
      position: absolute;
      box-sizing: border-box;
      width: max-content;
      max-width: min(420px, calc(100vw - 16px));
      max-height: 320px;
      overflow-y: auto;
      padding: 10px 14px;
      border: 1px solid #d4d4d8;
      border-radius: 8px;
      background: #ffffff;
      color: #18181b;
      box-shadow: 0 6px 24px rgb(0 0 0 / 18%);
      font: 15px/1.6 system-ui, "PingFang TC", "Microsoft JhengHei", sans-serif;
      text-align: left;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    .panel[hidden] { display: none; }
    .note { margin-top: 6px; color: #71717a; font-size: 12px; }
    .error { color: #b91c1c; }
  `;

  let host = null;
  let panel = null;

  function ensureHost() {
    if (host?.isConnected) return;

    host = document.createElement('div');
    // 外層元素不佔版面；all: initial 擋掉網站對 div 設定的樣式。
    host.style.cssText = 'all: initial; position: absolute; top: 0; left: 0; z-index: 2147483647;';
    const shadow = host.attachShadow({ mode: 'closed' });

    const sheet = new CSSStyleSheet();
    sheet.replaceSync(STYLES);
    shadow.adoptedStyleSheets = [sheet];

    panel = document.createElement('div');
    panel.className = 'panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Gloss');

    shadow.append(panel);
    document.documentElement.append(host);
  }

  function textBlock(className, text) {
    const node = document.createElement('div');
    node.className = className;
    node.textContent = text;
    return node;
  }

  // 放在選取範圍下方、靠左對齊；超出視窗右邊或下緣就往回移，讓整個小視窗留在畫面內。
  // 完整的邊界避讓（例如改放到選取範圍上方）在階段 4。
  function place(anchorRect) {
    const { clientWidth, clientHeight } = document.documentElement;
    const clamp = (value, max) => Math.max(GAP_PX, Math.min(value, max));
    const left = clamp(anchorRect.left, clientWidth - panel.offsetWidth - GAP_PX);
    const top = clamp(anchorRect.bottom + GAP_PX, clientHeight - panel.offsetHeight - GAP_PX);
    panel.style.left = `${left + window.scrollX}px`;
    panel.style.top = `${top + window.scrollY}px`;
  }

  function show(anchorRect, blocks) {
    ensureHost();
    panel.replaceChildren(...blocks);
    panel.hidden = false;
    place(anchorRect);
  }

  return {
    // translation: { text, source, truncated }
    showTranslation(anchorRect, translation) {
      const blocks = [textBlock('translation', translation.text)];
      if (translation.truncated) {
        blocks.push(textBlock('note', '僅翻譯前 3,000 字'));
      }
      show(anchorRect, blocks);
    },

    showError(anchorRect, message) {
      show(anchorRect, [textBlock('error', message)]);
    },

    hide() {
      if (panel) panel.hidden = true;
    },

    // 事件是否發生在小視窗裡面。closed shadow root 外面看到的 target 是外層元素。
    contains(event) {
      return host !== null && event.composedPath().includes(host);
    },
  };
})();
