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
    /* 發音按鈕：比照 Anchor UI 的 icon-button（ghost、sm）。 */
    .speak {
      flex: none;
      align-self: center;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      box-sizing: border-box;
      width: 28px;
      height: 28px;
      /* 比一行文字（26px）高一點，用負邊距讓標題列不被撐高 */
      margin: -1px 0;
      padding: 0;
      border: 1px solid transparent;
      border-radius: var(--radius-sm);
      background: transparent;
      color: var(--color-text-secondary);
      cursor: pointer;
      transition:
        background-color var(--transition-base),
        border-color var(--transition-base),
        color var(--transition-base);
    }
    .speak:hover,
    .speak.is-speaking {
      background: var(--color-brand-dim);
      border-color: var(--color-brand-border);
      color: var(--color-brand-text);
    }
    .speak:focus-visible {
      outline: 2px solid var(--color-brand-500);
      outline-offset: 2px;
      box-shadow: 0 0 0 4px color-mix(in srgb, var(--color-brand-500) 25%, transparent);
    }
    .speak svg {
      width: 14px;
      height: 14px;
      pointer-events: none;
    }
    @media (prefers-reduced-motion: reduce) {
      .speak {
        transition: none;
      }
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
    /* Free Dictionary 補上的英文定義與例句（enrich）。字級小一級，和上面的中文釋義區隔。 */
    .definitions {
      margin-top: var(--space-sm);
      font-size: var(--text-sm);
      line-height: var(--leading-normal);
    }
    .definition-group + .definition-group {
      margin-top: var(--space-xs);
    }
    .definitions ol {
      margin: 0;
      padding: 0 0 0 1.5em;
    }
    /* 只有一條定義時不編號 */
    .definitions ol.single {
      padding-left: 0;
      list-style: none;
    }
    .definitions li {
      overflow-wrap: anywhere;
    }
    .definitions li + li {
      margin-top: var(--space-xs);
    }
    .example {
      color: var(--color-text-secondary);
    }
    .synonyms,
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

  // 小視窗裡的滑鼠與鍵盤事件不往網頁傳。網頁常用「點在 dialog 的範圍外就關閉」這類寫法，
  // 而小視窗多半畫在 dialog 的範圍外，按發音按鈕會被當成點了外面。
  // content.js 的監聽器在 document 的 capture 階段，比這裡早，不受影響。
  const CONTAINED_EVENTS = ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'keydown', 'keyup'];

  let host = null;
  let panel = null;
  // 定位依據，由 content.js 提供：
  //   rect()  回傳選取範圍目前在視窗中的位置（DOMRect）。捲動或縮放視窗時重新呼叫，小視窗跟著移動。
  //   node    選取所在的節點，用來判斷小視窗要放在網頁的哪裡（見 containerFor）。
  let anchor = null;
  let repositionFrame = 0;
  // 目前顯示的字典詞條，依畫面上的順序（showDictionary 建立，顯示別的內容或關閉時清空）：
  //   { word, senses, phonetic, button, audio, buffer, enriched }
  //   audio   錄音的出處（enrich 回應裡的 audio），沒有錄音或播放失敗過就是 null，改用語音合成
  //   buffer  解碼好的錄音，再按一次不必重新下載
  let entryViews = [];
  // 「ECDICT」那個來源標示，補上 Free Dictionary 的內容之後要改寫。
  let dictionarySource = null;
  // 下載錄音用的函式，由 content.js 提供（小視窗自己不和 background 通訊）。
  let loadAudio = null;
  // 正在念的那一句。要留著參考：Chrome 會在念完之前回收沒有人參考的 utterance，end 事件就不會觸發。
  let utterance = null;
  // 剛取消了正在念的語音合成時，等被取消的那一句回報結束的 Promise（見 stopSpeaking）。
  let cancelling = null;
  // 正在播放的錄音：{ context, source }。
  let playing = null;
  // 顯示成作用中的發音按鈕，同一時間最多一顆。
  let activeButton = null;
  // 最近一次按下發音按鈕的編號，以及是否已經等過語音清單載入（見 voicesReady）。
  let speakRequest = 0;
  let voicesWaited = false;

  // 小視窗的外層元素要放在哪裡。平常放在 <html> 底下；選取在網頁的下列元素裡時，放進最靠近選取的那一個：
  //   modal <dialog>：dialog 以外的元素都是 inert，小視窗就算畫在最上層也點不到、捲不動。
  //   開著的 popover（auto、hint）與 <dialog closedby="any">：點在它們外面，瀏覽器會把它們關掉（light dismiss）。
  //     這是瀏覽器自己做的，不是網頁的事件監聽器，小視窗擋下事件也沒用；按發音按鈕會把網頁的 popover 關掉。
  //     popover="manual" 與其他非 modal 的 dialog 不會這樣關閉，不必搬。
  // 往上找時要穿過網頁自己的 shadow root（ShadowRoot 沒有 parentNode，改走 host）。
  function keepsOpenOnlyWhenClickedInside(element) {
    if (element.matches('dialog:modal')) return true;
    if (element.matches('dialog[open]') && element.getAttribute('closedby')?.toLowerCase() === 'any') return true;
    return element.matches('[popover]:popover-open') && element.popover !== 'manual';
  }

  function containerFor(node) {
    for (let current = node; current; current = current.parentNode ?? current.host) {
      if (current.nodeType === Node.ELEMENT_NODE && keepsOpenOnlyWhenClickedInside(current)) return current;
    }
    return document.documentElement;
  }

  function ensureHost(container) {
    if (host?.isConnected) {
      // 搬動會讓開著的小視窗關閉，show() 接著會再打開，順序也因此回到網頁的 dialog 或 popover 的上面。
      if (host.parentNode !== container) container.append(host);
      return;
    }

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
    for (const type of CONTAINED_EVENTS) {
      panel.addEventListener(type, (event) => event.stopPropagation());
    }

    shadow.append(panel);
    container.append(host);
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

  // 24×24 的線條圖示（和 Anchor UI 的圖示同一種畫法）。shapes: [[標籤名稱, 屬性], …]
  function strokeIcon(shapes) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    const attributes = {
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '2',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    };
    for (const [name, value] of Object.entries(attributes)) svg.setAttribute(name, value);
    for (const [tag, shapeAttributes] of shapes) {
      const shape = document.createElementNS(ns, tag);
      for (const [name, value] of Object.entries(shapeAttributes)) shape.setAttribute(name, value);
      svg.append(shape);
    }
    return svg;
  }

  // macOS 內建的特效語音（唱歌、鐘聲、機器人等）。它們和正常語音一樣是本機的 en-US 語音，
  // Web Speech API 沒有欄位可以分辨，只能靠名稱；不排到後面的話，照字母順序會先挑到 Albert。
  const NOVELTY_VOICES = new Set([
    'Albert', 'Bad News', 'Bahh', 'Bells', 'Boing', 'Bubbles', 'Cellos', 'Deranged', 'Good News', 'Hysterical',
    'Jester', 'Organ', 'Pipe Organ', 'Superstar', 'Trinoids', 'Whisper', 'Wobble', 'Zarvox',
  ]);
  // 條件相同時優先用的語音，依序。Samantha 是 macOS 內建的美式英文語音；其他的要使用者自己下載才有。
  const PREFERRED_VOICES = ['Samantha', 'Ava', 'Allison', 'Evan', 'Nathan', 'Susan', 'Zoe', 'Tom', 'Alex'];
  // 語音清單還沒載入時，最多等這麼久（毫秒）。
  const VOICE_WAIT_MS = 500;
  // 錄音要開始播放時，最多等音訊輸出啟動這麼久（毫秒）。待機中的藍牙耳機大約要 1 秒。
  const AUDIO_START_WAIT_MS = 1500;
  // 取消語音合成之後，最多等被取消的那一句回報結束這麼久（毫秒）。
  const CANCEL_WAIT_MS = 250;
  // 發音按鈕的提示文字：有錄音可播時註明，讓使用者知道聽到的是錄音還是語音合成。
  const SPEAK_TITLE = '播放發音';
  const RECORDING_TITLE = '播放發音（真人錄音）';

  // 念英文用的語音：本機的優先於遠端的，其次正常語音優先於特效語音、美式英文優先、PREFERRED_VOICES 裡排前面的優先。
  // 遠端語音（Chrome 內建的「Google US English」等）會把要念的字送到 Google 的語音服務，
  // 只在沒有本機英文語音時才用（例如只裝了中文語音的 Windows）；不指定的話，預設語音是中文的電腦會用中文語音念英文。
  // 沒挑到就交給瀏覽器依 lang 決定。
  function englishVoice() {
    // 高音質版本的名稱後面帶括號，例如「Samantha (Enhanced)」「Eddy (英文（美國）)」。
    const baseName = (voice) => voice.name.replace(/\s*[(（].*$/, '');
    const rank = (voice) => {
      const preferred = PREFERRED_VOICES.indexOf(baseName(voice));
      return (
        (voice.localService ? 0 : 1000) +
        (NOVELTY_VOICES.has(baseName(voice)) ? 100 : 0) +
        (/^en[-_]US$/i.test(voice.lang) ? 0 : 50) +
        (preferred === -1 ? PREFERRED_VOICES.length : preferred)
      );
    };
    const voices = speechSynthesis.getVoices().filter((voice) => /^en\b/i.test(voice.lang));
    return voices.sort((a, b) => rank(a) - rank(b))[0] ?? null;
  }

  // 語音清單是非同步載入的，第一次呼叫 getVoices() 可能是空的（speakButton 會先呼叫一次讓它開始載入）。
  // 清單還是空的就等 voiceschanged，否則第一次會用瀏覽器預設的語音念、之後才換成挑到的語音，前後聲音不一樣。
  // 只等一次：等過還是空的，就是這個環境沒有語音清單，之後不再讓每次按下都多等。
  function voicesReady() {
    if (voicesWaited || speechSynthesis.getVoices().length > 0) return null;
    return new Promise((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        speechSynthesis.removeEventListener('voiceschanged', finish);
        voicesWaited = true;
        resolve();
      };
      const timer = setTimeout(finish, VOICE_WAIT_MS);
      speechSynthesis.addEventListener('voiceschanged', finish);
    });
  }

  function setActiveButton(button) {
    if (activeButton !== button) activeButton?.classList.remove('is-speaking');
    activeButton = button;
    button?.classList.add('is-speaking');
  }

  // 停掉正在念的語音合成與正在播放的錄音。
  function stopSpeaking() {
    // 只在自己的那一句還在念（或還在排隊）時才 cancel：它會連網頁自己正在念的語音一起停掉，
    // 而關閉小視窗時也會走到這裡（使用者只是在網頁上點了一下）。
    // 沒有在念時呼叫 cancel 也不行：緊接著的 speak 有時會被一起取消。
    if (utterance && (speechSynthesis.speaking || speechSynthesis.pending)) {
      const previous = utterance;
      speechSynthesis.cancel();
      // 取消之後也不能馬上念下一句：上一句還在排隊（按下去了但還沒開始念）時，Chrome 會把緊接著的 speak 一起丟掉，
      // 不念也不回報任何事件。等上一句回報結束（被取消會收到 error）再念；收不到就等一下子。
      cancelling = new Promise((resolve) => {
        const timer = setTimeout(resolve, CANCEL_WAIT_MS);
        const settled = () => {
          clearTimeout(timer);
          resolve();
        };
        previous.addEventListener('end', settled);
        previous.addEventListener('error', settled);
      });
    }
    if (playing) {
      const { context, source } = playing;
      playing = null;
      source.onended = null;
      source.stop();
      context.close();
    }
    setActiveButton(null);
  }

  // 用語音合成念出 text。念的時候 button 顯示成作用中。request 是這次按下的編號（見 pronounce）。
  async function speak(text, button, request) {
    // 等語音清單載入、等剛被取消的上一句結束。等的時候又按了別的發音按鈕或關了小視窗：不念。
    for (const waiting of [voicesReady(), cancelling]) {
      if (!waiting) continue;
      await waiting;
      if (request !== speakRequest) return;
    }
    cancelling = null;

    const next = new SpeechSynthesisUtterance(text);
    next.lang = 'en-US';
    const voice = englishVoice();
    if (voice) next.voice = voice;
    const finish = () => {
      if (request === speakRequest) setActiveButton(null);
      if (utterance === next) utterance = null;
    };
    next.addEventListener('start', () => {
      if (request === speakRequest) setActiveButton(button);
    });
    next.addEventListener('end', finish);
    next.addEventListener('error', (event) => {
      finish();
      // 被下一句打斷不算錯誤。
      if (event.error !== 'interrupted' && event.error !== 'canceled') {
        console.warn('[Gloss] 語音合成失敗', event.error);
      }
    });
    utterance = next;
    speechSynthesis.speak(next);
  }

  // 播放 view 的錄音（ADR 0006）。開始播放就回傳 true，否則回傳 false，由呼叫端改用語音合成：
  //   拿不到錄音或解碼失敗：這個詞條之後都用語音合成，不再嘗試。
  //   音訊輸出沒有及時啟動（網頁不允許播放、輸出裝置還沒醒）：只有這一次用語音合成，錄音留著下次再試。
  // 錄音由 background 下載，這裡用 Web Audio 解碼播放，不用 <audio>：網頁的內容安全政策（media-src）
  // 管的是用網址載入的媒體，擋不到已經在記憶體裡的音檔內容，所以在 GitHub 這類網站上也播得出來。
  async function playRecording(view, request) {
    // 下載要一點時間，先讓按鈕有反應。
    setActiveButton(view.button);
    const giveUp = (context, error) => {
      context?.close();
      if (request === speakRequest) setActiveButton(null);
      console.warn('[Gloss] 無法播放錄音，改用語音合成', error);
      return false;
    };

    let context = null;
    let started = null;
    try {
      context = new AudioContext();
      // 下載的同時就讓音訊輸出開始啟動。網頁不允許播放聲音時這個 Promise 不會完成。
      started = context.resume().catch(() => {});
      if (!view.buffer) {
        const data = await loadAudio(view.audio);
        if (!data) throw new Error('沒有可用的錄音');
        const bytes = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
        view.buffer = await context.decodeAudioData(bytes.buffer);
      }
    } catch (error) {
      view.audio = null;
      view.button.title = SPEAK_TITLE;
      return giveUp(context, error);
    }

    await Promise.race([started, new Promise((resolve) => setTimeout(resolve, AUDIO_START_WAIT_MS))]);
    // 等的時候又按了別的發音按鈕或關了小視窗：錄音留著下次用，這次不播。
    if (request !== speakRequest) {
      context.close();
      return false;
    }
    if (context.state !== 'running') return giveUp(context, new Error('音訊輸出沒有啟動'));

    const source = context.createBufferSource();
    source.buffer = view.buffer;
    source.connect(context.destination);
    source.onended = () => {
      if (playing?.source !== source) return;
      playing = null;
      context.close();
      setActiveButton(null);
    };
    playing = { context, source };
    source.start();
    return true;
  }

  // 小視窗關閉或改顯示別的內容時：正在念的停掉，還在下載、還在等的也作廢（編號對不上就不會念出來），
  // 否則關掉小視窗之後，或在另一個字的小視窗上，會聽到上一個字。
  function silence() {
    speakRequest += 1;
    stopSpeaking();
  }

  // 按下發音按鈕（dev_plan.md 4.4）：有錄音就播放錄音，沒有或播放失敗就用語音合成念出 Lemma。
  async function pronounce(view) {
    const request = ++speakRequest;
    stopSpeaking();
    if (view.audio && loadAudio && (await playRecording(view, request))) return;
    if (request === speakRequest) speak(view.word, view.button, request);
  }

  function speakButton(view) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'speak';
    button.title = SPEAK_TITLE;
    button.setAttribute('aria-label', `播放 ${view.word} 的發音`);
    button.append(
      strokeIcon([
        ['polygon', { points: '11 5 6 9 2 9 2 15 6 15 11 19 11 5' }],
        ['path', { d: 'M15.54 8.46a5 5 0 0 1 0 7.07' }],
        ['path', { d: 'M19.07 4.93a10 10 0 0 1 0 14.14' }],
      ]),
    );
    speechSynthesis.getVoices(); // 讓語音清單開始載入，按下去的時候才挑得到英文語音
    // 按下時不搶走焦點，網頁上的選取與輸入焦點維持原狀（鍵盤仍可用 Tab 移到按鈕上）。
    button.addEventListener('mousedown', (event) => event.preventDefault());
    button.addEventListener('click', () => pronounce(view));
    return button;
  }

  // entry: { word, phonetic, senses: [{ pos, text }], inflections }
  // 回傳 { node, view }：node 是畫面上的詞條，view 是之後補上 Free Dictionary 的內容與播放發音要用的資料（見 entryViews）。
  function entryBlock(entry) {
    const node = block('entry', '');
    const headword = block('headword', '');
    const view = { word: entry.word, senses: null, phonetic: null, button: null, audio: null, buffer: null, enriched: false };
    headword.append(english('word', entry.word));
    if (entry.phonetic) {
      view.phonetic = english('phonetic', `/${entry.phonetic}/`);
      headword.append(view.phonetic);
    }
    if ('speechSynthesis' in window) {
      view.button = speakButton(view);
      headword.append(view.button);
    }
    view.senses = document.createElement('ul');
    view.senses.className = 'senses';
    for (const sense of entry.senses) {
      const item = document.createElement('li');
      if (sense.pos) item.append(english('pos', sense.pos));
      item.append(sense.text);
      view.senses.append(item);
    }
    node.append(headword, view.senses);
    if (entry.inflections.length > 0) {
      const inflections = block('inflections', '變化：');
      inflections.append(english('', entry.inflections.join(' / ')));
      node.append(inflections);
    }
    return { node, view };
  }

  // 英文定義與例句：依詞性分組。meanings: [{ pos, definitions: [{ text, example? }] }]
  function definitionsBlock(meanings) {
    const node = block('definitions', '');
    node.lang = 'en';
    for (const meaning of meanings) {
      const group = block('definition-group', '');
      if (meaning.pos) group.append(english('pos', meaning.pos));
      const items = document.createElement('ol');
      if (meaning.definitions.length === 1) items.className = 'single';
      for (const definition of meaning.definitions) {
        const item = document.createElement('li');
        item.append(definition.text);
        if (definition.example) item.append(block('example', `“${definition.example}”`));
        items.append(item);
      }
      group.append(items);
      node.append(group);
    }
    return node;
  }

  // 把 Free Dictionary 的補充內容加進已經顯示的詞條（欄位見 background/free-dictionary.js 的 parseFreeDictionary）。
  // 加在中文釋義之後、詞形變化之前；已經在畫面上的東西不動，使用者正在看的位置、按鈕的狀態都不受影響。
  function enrichEntry(view, enrichment) {
    view.enriched = true;
    const added = [];
    if (enrichment.meanings.length > 0) added.push(definitionsBlock(enrichment.meanings));
    if (enrichment.synonyms.length > 0) {
      const synonyms = block('synonyms', '同義詞：');
      synonyms.append(english('', enrichment.synonyms.join(', ')));
      added.push(synonyms);
    }
    view.senses.after(...added);
    // ECDICT 沒有音標的詞條補上音標。
    if (!view.phonetic && enrichment.phonetic) {
      view.phonetic = english('phonetic', `/${enrichment.phonetic}/`);
      view.senses.parentNode.querySelector('.word').after(view.phonetic);
    }
    if (enrichment.audio && view.button) {
      view.audio = enrichment.audio;
      view.button.title = RECORDING_TITLE;
    }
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
    const rect = anchor.rect();
    // 選取的節點被網頁重新渲染或隱藏時，範圍會變成全 0；這時維持原本的位置，不跳到左上角。
    if (rect.x === 0 && rect.y === 0 && rect.width === 0 && rect.height === 0) return;
    // quirks mode 下 documentElement 的大小是整份文件，scrollingElement 才是視窗（扣掉捲軸）。
    const viewport = document.scrollingElement ?? document.documentElement;
    const { clientWidth: width, clientHeight: height } = viewport;
    const { offsetWidth: panelWidth, offsetHeight: panelHeight } = panel;

    let left = rect.left;
    let top = rect.bottom + GAP_PX;
    const roomBelow = height - rect.bottom - GAP_PX * 2;
    const roomAbove = rect.top - GAP_PX * 2;
    const above = panelHeight > roomBelow && roomAbove > roomBelow;
    if (above) top = rect.top - GAP_PX - panelHeight;
    // 縮放動畫從靠近選取範圍的那一邊展開（比照 Anchor UI 的 popover）
    panel.style.transformOrigin = above ? 'bottom left' : 'top left';

    if (isInViewport(rect, width, height)) {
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
      if (anchor) place();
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

  function show(target, nodes) {
    ensureHost(containerFor(target.node));
    panel.replaceChildren(...nodes);
    silence();
    entryViews = [];
    dictionarySource = null;
    anchor = target;
    if (!panel.matches(':popover-open')) {
      panel.showPopover();
      startFollowing();
    }
    place();
  }

  // 各個 show… 的 target 是定位依據（見 anchor）。
  return {
    // 回應比較慢時才顯示，避免一般情況下閃一下。Word 查詞庫、Passage 翻譯都用同一個字樣。
    showLoading(target) {
      const status = document.createElement('div');
      status.className = 'status loading';
      status.setAttribute('role', 'status');
      const spinner = document.createElement('progress');
      spinner.className = 'spinner';
      spinner.setAttribute('aria-hidden', 'true'); // 旁邊的文字已經說明狀態，不重複朗讀
      status.append(spinner, '查詢中…');
      show(target, [status]);
    },

    // translation: { text, source, truncated }
    // dictionaryNotReady：Word 或 Phrase 因為詞庫還沒匯入完成而改用翻譯。
    showTranslation(target, translation, { dictionaryNotReady = false } = {}) {
      const meta = block('meta', '');
      meta.append(block('source', SOURCE_LABELS[translation.source] ?? translation.source));
      if (translation.truncated) {
        meta.append(block('note', '僅翻譯前 3,000 字'));
      }
      if (dictionaryNotReady) {
        meta.append(block('note', '詞庫尚未匯入完成'));
      }
      show(target, [block('translation', translation.text), meta]);
    },

    // dictionary: { query, entries, guessed }（見 background/dictionary.js 的 findEntries）
    showDictionary(target, dictionary) {
      const meta = block('meta', '');
      const source = block('source', 'ECDICT');
      meta.append(source);
      const lemmatized = dictionary.entries.some((entry) => entry.word.toLowerCase() !== dictionary.query.toLowerCase());
      if (lemmatized) {
        const query = block('note', '查詢：');
        query.append(english('', dictionary.query));
        meta.append(query);
      }
      if (dictionary.guessed) {
        meta.append(block('note', '依字尾推測的原形'));
      }
      const blocks = dictionary.entries.map(entryBlock);
      show(target, [...blocks.map(({ node }) => node), meta]);
      entryViews = blocks.map(({ view }) => view);
      dictionarySource = source;
    },

    // 分段顯示的第二段：把 enrich 回應的補充內容加進 showDictionary 顯示的詞條。
    // enrichments 的順序與詞條相同，查不到的是 null。loader(audio) 回傳錄音內容（base64）的 Promise，拿不到就是 null。
    // 小視窗已經關閉或改顯示別的內容時不做任何事。
    addEnrichments(enrichments, { loadAudio: loader = null } = {}) {
      if (!Array.isArray(enrichments)) return;
      let added = false;
      entryViews.forEach((view, index) => {
        const enrichment = enrichments[index];
        if (!enrichment || view.enriched) return;
        enrichEntry(view, enrichment);
        added = true;
      });
      if (!added) return;
      loadAudio = loader;
      dictionarySource.textContent = 'ECDICT、Free Dictionary';
      // 內容變多了，重新定位（下方放不下時改放上方）。
      place();
    },

    showError(target, message) {
      const status = block('status error', '');
      status.setAttribute('role', 'alert');
      status.append(errorIcon(), message);
      show(target, [status]);
    },

    hide() {
      anchor = null;
      silence();
      entryViews = [];
      dictionarySource = null;
      stopFollowing();
      if (panel?.matches(':popover-open')) panel.hidePopover();
      // 放進網頁 dialog 裡的外層元素不留在那裡（多一個子元素可能影響網頁的 :last-child 之類的樣式）。
      if (host?.isConnected && host.parentNode !== document.documentElement) {
        document.documentElement.append(host);
      }
    },

    // 事件是否發生在小視窗裡面。closed shadow root 外面看到的 target 是外層元素。
    contains(event) {
      return host !== null && event.composedPath().includes(host);
    },
  };
})();
