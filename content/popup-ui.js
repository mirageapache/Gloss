// 浮動小視窗。放在 closed Shadow DOM 裡，網站的 CSS 影響不到它，網站的腳本也讀不到內容。
// 一般腳本（不是 ES module）：與 content.js 共用同一個全域範圍，所以只對外留下 GlossPopup 一個名稱。

const GlossPopup = (() => {
  const GAP_PX = 8; // 小視窗與選取範圍、視窗邊緣之間的距離

  const SOURCE_LABELS = { google: 'Google 翻譯' };

  // 樣式直接寫在這裡，用 adoptedStyleSheets 套用，不另外載入 CSS 檔：
  // 不必把檔案開放給網頁讀取（web_accessible_resources 會讓任何網頁偵測到這個擴充套件），
  // 沒有載入完成前的空窗，擴充套件重新載入後舊分頁也還能顯示提示。
  //
  // 小視窗是 popover，顯示時進入 top layer：網頁的 <dialog> 或全螢幕元素蓋不住它，
  // 也不受網頁 z-index 與 overflow 影響。顏色跟著系統的深色／淺色設定。
  const STYLES = `
    .panel {
      --surface: light-dark(#ffffff, #232327);
      --text: light-dark(#1d1d21, #ececf1);
      --muted: light-dark(#6b6b76, #a1a1ac);
      --border: light-dark(rgb(0 0 0 / 10%), rgb(255 255 255 / 12%));
      --accent: light-dark(#2563eb, #8ab4ff);
      --track: light-dark(rgb(0 0 0 / 10%), rgb(255 255 255 / 16%));
      --danger: light-dark(#b42318, #ff9b8f);
      --shadow: light-dark(rgb(15 15 30 / 14%), rgb(0 0 0 / 50%));

      color-scheme: light dark;
      position: fixed;
      inset: auto;
      margin: 0;
      box-sizing: border-box;
      width: max-content;
      min-width: 120px;
      /* 百分比以視窗扣掉捲軸後的大小計算（100vw 會含捲軸寬度） */
      max-width: min(420px, calc(100% - 16px));
      max-height: min(360px, 60%);
      overflow-y: auto;
      overscroll-behavior: contain;
      scrollbar-width: thin;
      scrollbar-color: var(--muted) transparent;
      padding: 12px 16px;
      border: 1px solid var(--border);
      border-radius: 12px;
      background: var(--surface);
      color: var(--text);
      box-shadow:
        0 1px 2px var(--shadow),
        0 12px 32px -8px var(--shadow);
      font: 15px/1.65 system-ui, -apple-system, "PingFang TC", "Noto Sans TC", "Microsoft JhengHei", sans-serif;
      text-align: left;
      -webkit-font-smoothing: antialiased;

      opacity: 0;
      transition-property: opacity, translate, display, overlay;
      transition-duration: 140ms;
      transition-timing-function: ease-out;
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
        translate: 0 4px;
      }
      .panel:popover-open {
        translate: 0 0;
        @starting-style {
          translate: 0 4px;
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

    .meta {
      display: flex;
      flex-wrap: wrap;
      gap: 4px 10px;
      margin-top: 8px;
      padding-top: 8px;
      border-top: 1px solid var(--border);
      color: var(--muted);
      font-size: 12px;
      line-height: 1.4;
    }

    .status {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .status.loading {
      color: var(--muted);
    }
    .status.error {
      color: var(--danger);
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
      border: 2px solid var(--track);
      border-top-color: var(--accent);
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

    shadow.append(panel);
    document.documentElement.append(host);
  }

  function block(className, text) {
    const node = document.createElement('div');
    node.className = className;
    node.textContent = text;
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
    if (panelHeight > roomBelow && roomAbove > roomBelow) {
      top = anchor.top - GAP_PX - panelHeight;
    }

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
    // 回應比較慢時才顯示，避免一般情況下閃一下。
    showLoading(anchor) {
      const status = document.createElement('div');
      status.className = 'status loading';
      status.setAttribute('role', 'status');
      const spinner = document.createElement('progress');
      spinner.className = 'spinner';
      spinner.setAttribute('aria-hidden', 'true'); // 旁邊的文字已經說明狀態，不重複朗讀
      status.append(spinner, '翻譯中…');
      show(anchor, [status]);
    },

    // translation: { text, source, truncated }
    showTranslation(anchor, translation) {
      const meta = block('meta', '');
      meta.append(block('source', SOURCE_LABELS[translation.source] ?? translation.source));
      if (translation.truncated) {
        meta.append(block('note', '僅翻譯前 3,000 字'));
      }
      show(anchor, [block('translation', translation.text), meta]);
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
