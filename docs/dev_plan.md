# Gloss（隨註）：英文單字／句子翻譯 Chrome 擴充套件開發計畫

> 用途：個人使用（非商業），以「開發人員模式」載入，不上架 Chrome 線上應用程式商店
> 平台：Google Chrome（Manifest V3），主要在 macOS 上使用
> 文件日期：2026-12（2026-12-02 依設計討論修訂；同日依計畫審查再修訂）
> 相關文件：術語定義見 [GLOSSARY.md](GLOSSARY.md)；架構決策見 [adr/](adr/)

---

## 1. 專案目標

瀏覽英文網站時，透過使用者主動的 **Trigger（觸發）**——預設為按住 Alt／Option 鍵再雙擊或拖曳選取——產生一次 **Lookup（查詢）**：

- **Word（單字）**：顯示字典資訊，包含中文釋義、音標、發音、詞性、英文定義、例句、同義詞與詞形變化。
- **Phrase（片語，2～4 個字）**：先查字典，查不到再翻譯。
- **Passage（段落）**：顯示整段中文翻譯。
- **列入筆記**：把 Word、Phrase 或 Passage 收錄成 **Note（筆記）**，送進另外開發的 **Notes System（英文筆記系統）**，在該系統上進行後續學習。
- **進階功能**：依 Context（語境）的 AI 解釋；在 PDF 論文中查詢。

一般的選取（例如只是要複製文字）不會觸發任何查詢；不含英文字母的選取也不會產生 Lookup。所有中文輸出統一為**繁體中文（台灣用語）**。

### 難度評估

| 項目 | 評估 |
|---|---|
| 整體難度 | 初學到中等（需要基本的 HTML、CSS、JavaScript） |
| MVP 所需時間 | 約 0.5～1 天（階段 0 + 階段 1） |
| 完整版所需時間 | 約 2～3 週（利用零碎時間；各階段合計約 8～13 個工作天） |
| 主要技術門檻 | 擴充套件訊息傳遞、CORS、詞形還原、字典資料處理、PDF.js 整合 |

### 不在本專案範圍內

- **Notes System 本身**（API、資料庫、介面、複習功能）：另開 repo、另外設計。擴充套件和它之間只靠第 6 節的 Note 資料格式連接。詳見 [ADR 0001](adr/0001-notes-owned-by-notes-system.md)。
- 擴充套件內的生字本頁面、CSV 匯出、間隔重複複習。

---

## 2. 技術架構

### 2.1 元件分工

| 元件 | 職責 |
|---|---|
| `manifest.json` | 宣告權限、背景腳本、快捷鍵 |
| Content Script | 依 Trigger 設定偵測操作，取得選取文字、位置與 Context，渲染浮動小視窗（Shadow DOM） |
| Background Service Worker | 動態註冊 content script（排除 Excluded Site）、**每次請求再檢查一次 Excluded Site**、分類 Lookup、查詢 ECDICT、呼叫字典與翻譯 API、快取、右鍵選單、快捷鍵、送出 Pending Note |
| Options 頁面 | Trigger 設定、Excluded Site 清單、ECDICT 詞庫匯入（含進度）、翻譯來源順序、API 金鑰、Notes System 連線設定與 Pending Note 狀態、AI 模型 |
| PDF 檢視器頁面 | 內建 PDF.js 預建檢視器，讓 PDF 論文裡也能觸發 Lookup |
| `chrome.storage` / IndexedDB | `storage.local` 存設定、金鑰與 Pending Note；`storage.session` 存查詢快取；IndexedDB 存 ECDICT 詞庫、詞形反查表與匯入進度 |

### 2.2 資料流程

```
使用者操作（符合 Trigger 設定：預設 Alt／Option + 雙擊或拖曳選取）
   ※ 右鍵選單、快捷鍵：Background 先檢查 Excluded Site，
     再用 tabs.sendMessage 通知 Content Script，之後流程相同
        │
        ▼
Content Script ── 取得選取文字、位置、Context（所在句子），產生 requestId
        │  ① lookup 訊息
        ▼
Background Service Worker ── 檢查 Excluded Site → 依內容分類 Lookup
   ├─ Word    → 詞形還原（最多 2 個候選 Lemma）→ ECDICT（本地）
   ├─ Phrase  → 整串查 ECDICT → 查不到 → 翻譯
   └─ Passage → 截斷至 3,000 字元 → 翻譯來源清單（依序備援）
        │  回應 ①
        ▼
Content Script 在選取位置旁渲染浮動小視窗
        │  ② enrich 訊息（只有查到字典的 Word／Phrase）
        ▼
Background ── Free Dictionary API（英文定義、例句、同義詞、錄音的出處）
        │  回應 ②（失敗就回空值）
        ▼
Content Script 把補充內容加進小視窗（requestId 不是目前這次查詢的回應一律丟棄）
        │  使用者按某個詞條的發音按鈕，而且該詞條有錄音
        │  ③ pronunciation 訊息
        ▼
Background ── 下載錄音（Wikimedia Commons，備援是 Free Dictionary 的音檔網址）
        │  回應 ③（音檔內容；失敗就改用語音合成）
        ▼
Content Script 用 Web Audio 播放
        │  使用者按某個詞條的「列入筆記」
        ▼
Background：寫入 Pending Note（storage.local）→ POST 到 Notes System → 成功才刪除
```

### 2.3 專案檔案結構

```
gloss/
├── manifest.json
├── background/
│   ├── service-worker.js      # 訊息路由、content script 動態註冊、右鍵選單、快捷鍵、圖示點擊
│   ├── excluded.js            # Excluded Site 清單正規化、比對、轉成 excludeMatches
│   ├── classify.js            # Lookup 分類：Word / Phrase / Passage
│   ├── dictionary.js          # ECDICT 查詢
│   ├── free-dictionary.js     # Free Dictionary API：查詢與整理回應
│   ├── enrich.js              # enrich 訊息：補上 Free Dictionary 的內容
│   ├── pronunciation.js       # pronunciation 訊息：下載發音錄音（見 ADR 0006）
│   ├── ecdict-db.js           # ECDICT 的 IndexedDB（Options 頁面匯入、service worker 查詢共用）
│   ├── lemmatizer.js          # 詞形還原的備援：字尾規則（見 4.3、ADR 0005）
│   ├── translation/
│   │   ├── index.js           # 翻譯來源清單與依序備援
│   │   ├── google-gtx.js      # Google 非官方端點
│   │   ├── deepl.js
│   │   └── llm.js
│   ├── tw-usage.js            # 台灣用語轉換：依對照表做最長比對替換（見 3.3）
│   ├── ai-explain.js          # AI 依上下文解釋（Claude）
│   ├── notes-outbox.js        # Pending Note 暫存與送出
│   └── cache.js               # 查詢快取
├── shared/
│   └── anchor-tokens.js       # 設計 token（取自 Anchor UI；小視窗與 Options 共用，見 ADR 0003）
├── content/
│   ├── popup-ui.js            # 浮動小視窗（Shadow DOM，樣式寫在檔案裡）、位置計算
│   └── content.js             # Trigger 偵測、連結點擊攔截、Context 擷取
├── options/
│   ├── options.html
│   ├── apply-tokens.js        # 把設計 token 套到 :root（同步載入，避免閃爍）
│   ├── options.js
│   └── ecdict-import.js       # 分批匯入詞庫到 IndexedDB（可續傳）
├── pdf-viewer/
│   ├── pdfjs/                 # PDF.js 官方預建檢視器（放進 repo）
│   └── viewer-glue.js         # 下載 PDF、交給檢視器開啟、PDF 專用的 Context 擷取
├── data/
│   ├── tw-phrases.json        # 台灣用語對照表（人工維護，不是產生的；見 3.3）
│   └── ecdict/                # 由建置腳本產生
│       ├── index.json         # 版本、分片清單、詞條總數
│       ├── part-000.json …    # 詞條分片（每片數 MB）
│       └── lemmas.json        # 詞形反查表
├── scripts/
│   └── build-ecdict.py        # ECDICT CSV → 繁體轉換與台灣用語轉換、刪欄位、建立詞形反查表、輸出分片
├── tests/
│   ├── *.test.mjs             # 單元測試（node --test "tests/*.test.mjs"，沒有相依套件）
│   ├── invariants.test.mjs    # 架構約束的靜態檢查（manifest、不靜態 import JSON、沒有簡體字…）
│   └── e2e/                   # 瀏覽器端測試（puppeteer-core 驅動本機 Chrome，只在本機執行）
├── .github/workflows/ci.yml   # PR 與推送到 main 時執行單元測試
└── icons/
```

本專案**不使用打包工具**，因此：

- MV3 不能載入遠端程式碼，PDF.js 直接放進 repo。
- Background 是 ES module（`"type": "module"`），可以用 `import`。但不要用 `import … with { type: 'json' }` 匯入 JSON：service worker 閒置被回收後會重新啟動失敗，所有訊息都收不到。擴充套件內的資料檔一律在第一次用到時用 `fetch` 讀取。
- Content script 不能是 ES module：`shared/anchor-tokens.js`、`popup-ui.js` 和 `content.js` 是一般腳本，註冊時依這個順序列在 `js` 陣列裡，共用同一個全域範圍。

### 2.4 `manifest.json` 草稿

```json
{
  "manifest_version": 3,
  "name": "Gloss",
  "version": "0.1.0",
  "permissions": ["storage", "unlimitedStorage", "scripting", "contextMenus", "alarms"],
  "host_permissions": ["<all_urls>"],
  "background": { "service_worker": "background/service-worker.js", "type": "module" },
  "action": { "default_title": "Gloss" },
  "options_page": "options/options.html",
  "commands": {
    "lookup-selection": {
      "suggested_key": { "default": "Alt+Shift+T" },
      "description": "查詢目前選取的文字"
    }
  }
}
```

說明：

- **沒有靜態的 `content_scripts`**。content script 由 service worker 透過 `chrome.scripting` 動態註冊（`matches: ["<all_urls>"]`、`allFrames: true`、`runAt: "document_idle"`），並把 Excluded Site 清單轉成 `excludeMatches`，讓 Excluded Site 上**根本不注入**任何程式。
- **註冊只在兩個時機做**：`runtime.onInstalled`，以及使用者修改 Excluded Site 清單時。動態註冊預設會跨瀏覽器工作階段保留，service worker 每次醒來都重新註冊會因 ID 重複而出錯；所以一律先 `getRegisteredContentScripts()`，已存在就用 `updateContentScripts()`，不存在才 `registerContentScripts()`。
- **註冊只影響之後載入的頁面**。安裝前就開著的分頁要重新整理才有 content script；修改清單前就開著的分頁仍留有 content script，所以 background 還要再檢查一次（見 4.6）。
- `host_permissions: ["<all_urls>"]` 動態註冊 content script 時需要它；它也涵蓋翻譯與字典 API、使用者自訂的 Notes System 網址，以及 PDF 檢視器下載任意網址的 PDF。
- `action`：在 PDF 分頁按擴充套件圖示，就用內建檢視器開啟同一份 PDF；在其他分頁則開啟 Options 頁面（見階段 5）。
- `commands`：快捷鍵可在 `chrome://extensions/shortcuts` 修改，不需要自己做設定畫面。
- **沒有 `web_accessible_resources`**。小視窗的樣式寫在 `popup-ui.js` 裡，用 `adoptedStyleSheets` 套用到 Shadow DOM，不另外載入 CSS 檔：開放檔案給網頁讀取會讓任何網頁偵測到這個擴充套件，而且樣式載入失敗時小視窗會顯示不出來。
- 上面是完整版的草稿；實際的 `manifest.json` 只宣告目前用到的權限，其餘（`unlimitedStorage`、`contextMenus`、`alarms`、`commands`）在第一次用到的階段加入。

---

## 3. 資料來源

### 3.1 單字（字典）

| 來源 | 提供內容 | 中文 | 費用與限制 | 角色 |
|---|---|---|---|---|
| **ECDICT**（GitHub 開源英漢詞庫） | 音標、詞性、中文釋義、英文釋義、詞形變化、考試標籤 | ✅（簡體，建置時轉成繁體） | 免費、離線 | **主要來源** |
| **Free Dictionary API**（dictionaryapi.dev） | 音標、真人發音錄音的出處、英文定義、例句、同義詞、反義詞 | ❌ | 免費、不用金鑰 | **補充來源** |
| **Wikimedia Commons** | 真人發音錄音的檔案（Free Dictionary 註明的出處） | ❌ | 免費、不用金鑰 | 按下發音按鈕時才下載（見 4.4） |
| Merriam-Webster API | 權威釋義、發音音檔、同義詞典 | ❌ | 非商業用途免費，需金鑰，有每日上限 | 選用 |
| Datamuse API | 同義詞、相關詞 | ❌ | 免費 | 選用（補同義詞） |
| LLM（Claude） | 依 Context 解釋、專業術語說明 | ✅ | 付費 | 按鈕觸發 |

**ECDICT 的處理方式**（`build-ecdict.py`）：

- **不依詞頻篩選**：只保留有中文釋義的詞條，並刪掉不需要的欄位，先求覆蓋率（研究文獻常有低頻字）。保留的欄位是音標、中文釋義、詞形變化（`exchange`）與詞頻；英文釋義不保留（佔 14 MB），由 Free Dictionary API 補上（見 4.4）。由腳本輸出實測大小，超過約 60 MB 才考慮篩選。
- **保留詞頻欄位**（`frq`，沒有時用 `bnc`）：候選 Lemma 排序要用（見 4.3）。
- **繁體轉換**：中文欄位先用 OpenCC 的 `s2tw` 設定（簡體 → 台灣正體，**只轉字形**），再套用台灣用語對照表（見 3.3），建置時一次轉好，執行時不需要轉換。**不用 `s2twp`**：它內建的用語詞庫會把 `程序` 改成「程式」、`循環` 改成「迴圈」、`文件` 改成「檔案」，查 procedure、circulation、document 時會顯示錯的釋義。
- **詞形反查表**：由 ECDICT 的 `exchange` 欄位與 `lemma.en.txt` 建立「變化形 → 候選 Lemma」對照表，輸出成 `lemmas.json`。
- **分片輸出**：詞條切成每片數 MB 的 `part-NNN.json`，並產生 `index.json`（版本、分片清單、詞條總數），讓匯入可以分批進行並從中斷處續傳。
- **輸出放進 repo**：`data/ecdict/` 跟著程式碼一起提交，clone 下來就能用，不需要在每台電腦上執行腳本（見 ADR 0004）。

**詞庫匯入**（`options/ecdict-import.js`）：

- 匯入在 **Options 頁面**執行，不在 service worker 裡做（service worker 隨時可能被回收，也沒有畫面可以顯示進度）。安裝後自動開啟 Options 頁面並開始匯入；更新擴充套件後詞庫版本變了，也會自動開啟。
- 一次匯入一步（一個分片，最後是候選 Lemma 表）。進度（詞庫版本、已完成的步數）存在 IndexedDB，和這一步的資料在**同一個交易**裡寫入，資料庫被清掉時進度也跟著不見，兩者不會不一致；頁面被關掉後，下次開啟從中斷處繼續。`storage.local` 只用來把進度通知給其他 Options 分頁。
- 多個 Options 分頁同時開著時，用 Web Locks 讓同一時間只有一個分頁在匯入。
- 匯入完成前，Word 與 Phrase 一律退回翻譯，並在彈窗註明「詞庫尚未匯入完成」。

### 3.2 段落與片語（翻譯）

翻譯來源是一份**有順序的清單**（在 Options 設定）：前一個來源失敗就自動改用下一個，彈窗角落會標出實際用了哪個來源。

「失敗」的定義：網路錯誤、HTTP 狀態碼不是 2xx、逾時（8 秒）、回應不是預期的格式（例如 Google 端點被限速時回傳的驗證頁面）。

| 來源 | 費用 | 備註 | 建議階段 |
|---|---|---|---|
| Google 非官方端點（`client=gtx`、`tl=zh-TW`） | 免費 | 不用金鑰，但可能失效或被限速 | 階段 1 |
| DeepL API Free（目標語言 `ZH-HANT`） | 每月 50 萬字元免費 | 品質佳，需註冊 | 階段 4（第二順位備援） |
| Microsoft Translator | 每月 200 萬字元免費 | 需 Azure 帳號 | 備選 |
| LLM API（Claude） | 依用量計費 | 最懂上下文；prompt 指定繁體中文（台灣用語） | 階段 6 |

> 每個翻譯來源都實作同一個介面 `translate(text, targetLang)`，新增或切換來源時不需要改動其他程式碼。
> Passage 上限 **3,000 字元**，超過的部分截斷，並在彈窗註明「僅翻譯前 3,000 字」。
> 不論來自哪個翻譯來源，譯文顯示前都先套用台灣用語對照表（見 3.3）。

### 3.3 台灣用語轉換

`tl=zh-TW` 只保證輸出繁體字，用詞不一定是台灣用語（實測：「用戶資訊」、「優化演算法」）；ECDICT 經 `s2tw` 轉換後也會留下「軟件」、「視頻」、「默認」、「阿司匹林」這類大陸用語。兩者共用同一份**台灣用語對照表** `data/tw-phrases.json`：

- **只收沒有歧義的詞條**：初始內容從 OpenCC 的台灣用語詞庫（`TWPhrases.txt`，約 1,000 條）挑選，**排除在台灣也是正確用語、只是意思不同的詞**。例如 `程序`（手術程序）、`循環`（血液循環）、`局部`（局部麻醉）、`參數`、`項目`、`社區`、`文件`、`支持`、`對象`、`計算機`（台灣指計算器）都不收。直接套用整份詞庫會把「局部麻醉」變成「區域性麻醉」、「血液循環」變成「血液迴圈」。
- **格式**：`{ "軟件": "軟體", "用戶": "使用者", … }`，key 與 value 都是繁體字形。
- **套用方式**：由左到右做最長比對替換（`tw-usage.js`），不需要把 OpenCC 放進 repo。`build-ecdict.py` 在 `s2tw` 之後用同一份表、同樣的規則轉換。
- **比對不看詞的邊界**：替換是單純的字串比對，key 可能橫跨兩個相鄰的詞。`接口` 會改壞「直**接口**服」、`在線` 會改壞「**在線**上」、`顯存` 會改壞「明**顯存**在」，這類 key 即使本身沒有歧義也不收。
- **保護詞條**：key 與 value 相同的詞條代表「整串原樣保留」，用來保護裡面較短的 key。例如收了 `內存 → 記憶體` 就要加上 `內存在 → 內存在`（「體內存在」），收了 `算法 → 演算法` 就要加上 `演算法 → 演算法`（否則已經正確的「演算法」會變成「演演算法」）。`tests/tw-usage.test.mjs` 會檢查每個 value 再轉換一次不會改變。
- **維護**：使用時看到大陸用語就把它加進表裡；改了表之後要重跑 `build-ecdict.py` 並重新匯入詞庫，ECDICT 的釋義才會更新。

決策理由見 [ADR 0002](adr/0002-taiwan-usage-curated-phrase-table.md)。

---

## 4. 設計規則

### 4.1 Trigger（觸發）

在 Options 設定，預設值如下：

| 設定 | 選項 | 預設 |
|---|---|---|
| 修飾鍵 | Alt／Option、Shift、Cmd／Win、無 | Alt／Option |
| 手勢 | 雙擊、拖曳選取（可分別勾選） | 兩者皆啟用 |

- 修飾鍵選「無」，就等於「選取即觸發」；這時**輸入框、文字區塊與可編輯區域（`input`、`textarea`、`contenteditable`）裡的選取不觸發**，避免打字、改稿時一直跳出彈窗。
- **在 macOS 上不提供 Ctrl**：Ctrl + 點擊在 Mac 上等於按右鍵，雙擊會跳出右鍵選單，拖曳也無法選取文字。
- **連結點擊攔截**：只要按住設定的修飾鍵，點到連結裡的文字時，一律 `preventDefault()` 連結的預設行為（Option 是下載、Cmd 是開新分頁、Shift 是開新視窗）。
- **Shift 與 Cmd 有副作用**，Options 要在選項旁註明，建議維持預設的 Alt／Option：
  - Shift + 點擊在瀏覽器裡原本是「把選取範圍延伸到這裡」，所以 Shift + 拖曳常常不是從按下的位置開始選取。
  - 選 Cmd 之後，「Cmd + 點擊在新分頁開啟連結」在所有網站上都會失效。
- 雙擊時 `dblclick` 和 `mouseup` 都會觸發，要合併成一次 Lookup，避免重複查詢。
- **右鍵選單**「翻譯選取文字」與**快捷鍵**也算 Trigger，產生的 Lookup 完全相同。這兩者由 background 接收：先檢查 Excluded Site（見 4.6），再用 `tabs.sendMessage` 通知該分頁的 content script（右鍵選單帶 `frameId`；快捷鍵送給所有 frame，由有選取文字的那個 frame 處理），由 content script 自己取得選取文字、位置與 Context 後走一般流程。分頁裡沒有 content script 時（無法注入的頁面、安裝前就開著的分頁）安靜地不做任何事。

### 4.2 Lookup 分類（只看內容，不看觸發方式）

先把選取文字去除前後空白、把連續空白合併成一個，再以空白切成「字」；只有標點的片段（例如單獨的破折號、引號）不算一個字。**不含任何英文字母（A–Z、a–z）的選取不產生 Lookup**，例如純中文或純數字。

| 種類 | 條件 | 處理 |
|---|---|---|
| Word | 1 個字 | 詞形還原 → 查字典；查無資料 → 翻譯 |
| Phrase | 2～4 個字 | 整串查 ECDICT（例如 `take off`）→ 查不到 → 翻譯 |
| Passage | 5 個字以上 | 截斷至 3,000 字元 → 翻譯 |

Word 的細節：

- 一個字可以包含內部的撇號、連字號、句點與數字，所以 `don't`、`well-being`、`e.g.`、`COVID-19` 都是 Word。
- 查字典前先去掉前後的引號、括號、逗號等標點，再依序嘗試：**去掉結尾句點 → 原樣 → 全部轉小寫**（處理句尾的字與句首大寫的字；結尾的句點多半是句號，先去掉，句尾的 `in.`、`No.` 才不會查到「英寸」、「號碼」這類縮寫詞條；`e.g.`、`U.S.` 這類字中間也有句點的縮寫則先試原樣），所有格（`doctor's`）最後再試去掉 `'s`。`C++`、`.NET`、`-ing` 這類字本身的符號保留；彎引號的撇號換成直撇號。Phrase 整串查 ECDICT 時也用同樣的寫法。都查不到才進入詞形還原與翻譯。

### 4.3 詞形還原（Lemma）

- 由詞形反查表取得**候選 Lemma，最多顯示 2 個**。例如 `leaves` 的候選是 leaf 與 leave，`saw` 的候選是 saw 與 see。
- **候選的組成**：反查表列出的 Lemma；原字本身如果也是原形（在 ECDICT 有自己的詞形變化，或沒有 `0:` 原形標記），或釋義裡有自己的形容詞、副詞意思（`a.`、`adj.`、`adv.`），也算一個候選。例如 `left` 的候選是 leave 與 left（左邊的），`used` 是 use 與 used（二手的）。名詞意思不算，否則 `doctors` 這類複數會重複列出自己。
- **排序**：依 ECDICT 詞頻由高到低（詞頻排名用 `frq`，沒有時用 `bnc`；沒有詞頻的排最後，同名次依字母），取前 2 個。
- **在建置時算好**：`build-ecdict.py` 把每個字的候選（已排序、最多 2 個）寫進 `lemmas.json`，key 是小寫的字，比對不分大小寫（`polished` 的候選是只有大寫詞條的 `Polish`）。不在表裡的字，候選就是它自己。判斷原形時不算指回自己的變化形（`prescribed` 的 `d:prescribed`）。
- `lemma.en.txt` 只用來補 ECDICT 沒有標出原形的字；字本身在 ECDICT 是原形時不採用，否則會出現 `they → it`、`princess → princes` 這類錯誤的候選。
- 不硬選一個；要判斷語境中是哪一個意思，交給 AI 解釋。每個候選在彈窗裡是獨立的詞條，各有自己的「列入筆記」按鈕（見第 6 節）。
- 反查表裡沒有的字，先查原字；原字也查不到，才用字尾規則（`-s`、`-es`、`-ies` → `-y`、`-ed`、`-d`、`-ing`、重複子音）猜原形，只採用 ECDICT 裡有的原形，彈窗註明「依字尾推測的原形」；都查不到就退回翻譯。不用 `compromise`：service worker 啟動時就得載入它，實測多救回的字和字尾規則差不多（見 ADR 0005）。

### 4.4 Word 彈窗分段顯示

1. ECDICT 結果（中文釋義、音標、詞性、詞形變化）**立即顯示**（`lookup` 訊息的回應）。
2. Free Dictionary API 的英文定義、例句、同義詞、錄音的出處由第二個訊息（`enrich`）取得，載入後**再補上**；失敗就安靜地省略，不影響已顯示的內容。
   - `enrich` 訊息帶的是各詞條的 Lemma（最多 2 個），每個各查一次；background 再確認一次它們是 Word 或 Phrase，Passage 無論如何都不送到 Free Dictionary。
   - 補在中文釋義之後、詞形變化之前；已經在畫面上的東西不動。小視窗放不下整份內容，每個詞條最多 4 個詞性、每個詞性 2 條定義、6 個同義詞。
   - ECDICT 沒有音標的詞條，用 Free Dictionary 的音標補上。來源標示改成「ECDICT、Free Dictionary」。
   - 內容變多後重新定位：原本在選取範圍下方、現在放不下時，改放到上方。
3. 詞性取自中文釋義開頭的 `n.`、`v.`、`a.` 等標記（ECDICT 的 `pos` 欄位在保留的詞條裡都是空的）。
4. 發音：每個詞條的音標旁有一顆發音按鈕，念的是該詞條的 Lemma。優先播放真人錄音；沒有錄音、或下載、解碼、播放失敗時，改用 `speechSynthesis`（語言設為 `en-US`），同一個小視窗裡這個詞條之後也都用語音合成。錄音的出處來自 `enrich`，在那之前一律用語音合成。按鈕的提示文字在有錄音時是「播放發音（真人錄音）」。
   - **錄音由 background 下載、content script 用 Web Audio 播放**（見 [ADR 0006](adr/0006-recordings-via-background-and-web-audio.md)）：按下按鈕時才送 `pronunciation` 訊息，background 回傳音檔內容。不在網頁裡用網址載入音檔，所以網站的內容安全政策擋不到，請求也不會帶上網頁的來源。
   - **檔案取自 Wikimedia Commons**：Free Dictionary 回應裡的音檔網址（`api.dictionaryapi.dev/media/…`）在 2026 年 12 月實測全部回應 404；它同時註明錄音出自 Commons 的哪個檔案頁面，先向 Commons 的 API 查出檔案網址再下載。Free Dictionary 的音檔網址留作備援。
   - 有多段錄音時，先挑有註明 Commons 出處的（沒有出處的目前下載不到），其次美式優先，再來是英式、澳洲。
   - 下載有 4 秒的期限（各個出處共用），超過就改用語音合成。background 只連 Commons 與 Free Dictionary 這兩個出處，不跟著轉址走。
   - 音訊輸出沒有及時啟動（例如待機中的藍牙耳機，最多等 1.5 秒）時，只有這一次改用語音合成，錄音留著下次再播。
   - 小視窗關閉或改顯示別的內容時，正在念的停掉，還在下載的也不再播放。只取消自己念的那一句：網頁自己正在念的語音不受影響。
   - 念到一半（或還沒開始念）又按另一顆時，等被取消的那一句回報結束再念下一句；取消之後馬上念的話，Chrome 會把新的那一句一起丟掉。
5. 語音合成用的語音：**本機的英文語音優先**（美式優先），沒有才用遠端的英文語音。遠端語音（Chrome 內建的「Google US English」等）會把要念的字送到 Google 的語音服務；只裝了中文語音的 Windows 沒有本機英文語音，會走這條路。不指定語音的話，預設語音是中文的電腦會用中文語音念英文。macOS 內建本機英文語音。本機的 `en-US` 語音裡混有 macOS 的特效語音（Albert、Bells、Zarvox 等），API 沒有欄位可以分辨，照名稱排到正常語音之後，並優先用 Samantha。語音清單是非同步載入的：按下時清單還是空的就先等 `voiceschanged`（最多 500 ms）再念，前後才會是同一個語音。

### 4.5 Context（語境）擷取

1. 找出選取範圍（`Range`）起點所在的區塊元素，取出它的文字。
2. 算出選取起點在這段文字裡的**字元位移**。
3. 用 `Intl.Segmenter`（`granularity: "sentence"`）切句，取**涵蓋該位移**的那一句。

不用「找出包含選取文字的句子」這種字串比對：同一個字在同一段出現兩次時會取錯句。

Passage 的 Context 就是它自己。AI 解釋與 Note 都會用到 Context。PDF 檢視器的文字層結構不同，擷取方式見階段 5。

### 4.6 Excluded Site（排除網站）

- Options 裡的清單，每一筆是**網域或 IPv4 位址**（院內系統常只有 IP；不支援 IPv6）。介面是一個輸入框加上下方的清單，每一筆都有移除按鈕；新增與移除立即生效，最近一次變更可以復原。一次可以輸入多筆（空白或逗號分隔），加入時正規化：去掉協定、路徑與連接埠；只要有一筆無法辨識（含打錯的協定），整批都不加入並指出是哪幾筆。網域比對**本身與所有子網域**；IP 位址完全相符才算。
- **預設清單是空的**，不把院內網域寫進程式碼（repo 可能公開）。安裝後自動開啟 Options 頁面，最上方提示先填入院內網域。
- 在 Excluded Site 上**完全停用**，連本地 ECDICT 查詢也不做。只做本地查詢不夠，因為按下「列入筆記」一樣會把 Context 送出去。

**兩層防護，缺一不可**：

1. **不注入**：清單轉成 `excludeMatches`，Excluded Site 上沒有 content script。
2. **Background 每次都再檢查**：`excluded.js` 提供 `isExcluded(url)`，下列每個入口都要先呼叫，命中就直接結束、不送出任何資料：
   - content script 傳來的所有訊息（`lookup`、`enrich`、`pronunciation`、列入筆記、AI 解釋）：檢查訊息來源 frame 的網址**與**所在分頁的網址，以及兩者之間每一層 frame 的來源（content script 把 `location.ancestorOrigins` 放在訊息裡）。Excluded Site 的頁面可能內嵌別的網站的 iframe，這個 iframe 本身不在清單內，但它是 Excluded Site 頁面的一部分。
   - 右鍵選單、快捷鍵：檢查分頁與 frame 的網址。
   - 按擴充套件圖示開啟 PDF：檢查 PDF 的原始網址。
   - PDF 檢視器裡傳來的訊息：檢查的是 **PDF 的原始網址**，不是檢視器自己的 `chrome-extension://` 網址。

第 2 層是必要的，因為：右鍵選單與快捷鍵不靠 content script；修改清單前就開著的分頁仍留有 content script；PDF 檢視器是擴充套件自己的頁面，`excludeMatches` 管不到。

已經注入的 content script 在清單改變時（以及 iframe 載入時）會用 `is-excluded` 訊息問 background 自己是不是在 Excluded Site 上；是的話連「按住修飾鍵點連結」都不再攔截，做到完全沒有反應。是否排除一律由 background 判斷，content script 不自己比對清單。

### 4.7 訊息與快取

- **一個請求只有一個回應**：`sendMessage` 的 `sendResponse` 只能呼叫一次，所以分段顯示用兩個訊息（`lookup`、`enrich`），不是一個訊息回兩次。非同步處理的 `onMessage` 監聽器要 `return true`。按下發音按鈕時下載錄音是第三個訊息（`pronunciation`），不帶 requestId：它的回應只交給被按下的那顆按鈕。
- **requestId**：content script 為每次 Lookup 產生一個 ID 並帶在所有訊息上；收到回應時，ID 不是目前這次 Lookup 的就丟棄，避免連續查詢時舊結果蓋掉新結果。
- **查詢快取**：存在 `chrome.storage.session`（上限約 10 MB），key 是「種類 + 正規化後的文字」。只快取成功的結果；最多保留 300 筆，超過就刪掉最舊的。

---

## 5. 開發階段

### 階段 0：環境準備（約 0.5 小時）

- [x] 建立專案資料夾與 `manifest.json`
- [x] 準備圖示
- [x] 在 `chrome://extensions` 開啟開發人員模式，載入未封裝的擴充功能
- [x] 確認 content script 能透過動態註冊注入（在 console 印出 log），而且 service worker 重新啟動後不會因重複註冊而出錯

### 階段 1：MVP — Alt + 選取即翻譯（約 0.5～1 天）

- [x] Content script 監聽 `dblclick` 與 `mouseup`，**只在按住 Alt／Option 時**以 `window.getSelection()` 取得文字（先寫死預設 Trigger，設定介面留到階段 4）
- [x] 合併雙擊產生的 `dblclick` 與 `mouseup`，只觸發一次
- [x] 按住 Alt／Option 點到連結文字時，攔截連結的預設行為
- [x] 不含英文字母的選取不產生 Lookup
- [x] 用 `getBoundingClientRect()` 計算位置，顯示浮動小視窗；小視窗**從一開始就放在 Shadow DOM 裡**（之後再搬成本較高）
- [x] Content script 與 background 之間的訊息傳遞，含 requestId（見 4.7）
- [x] Background 呼叫 Google 非官方端點（`tl=zh-TW`）並回傳翻譯；Passage 上限 3,000 字元
- [x] Google 端點失敗時（定義見 3.2，含回傳驗證頁面），彈窗顯示「翻譯失敗」；階段 4 加入翻譯來源清單前，沒有備援來源
- [x] 台灣用語轉換（見 3.3）：建立 `data/tw-phrases.json` 初版與 `tw-usage.js`，譯文顯示前先套用
- [x] 點擊空白處或按 Esc 關閉小視窗
- [x] **Excluded Site**（翻譯從 MVP 起就會把文字送到 Google，所以隱私防護不能延後）：
  - [x] 最簡版 Options 頁面可編輯清單（網域或 IP），安裝後自動開啟並提示填寫
  - [x] 依清單產生 `excludeMatches` 並更新 content script 註冊
  - [x] Background 收到訊息時用 `isExcluded()` 再檢查一次（見 4.6）

**驗收標準**：在任一英文網站按住 Option 選取文字，0.5～1 秒內在旁邊顯示繁體中文翻譯；沒按 Option 的選取不觸發；在 Excluded Site 上完全沒有反應；把一個**已經開著**的網站加進清單後，不重新整理也查不出東西。

### 階段 2：單字字典模式（約 1～2 天）

- [x] Lookup 分類：Word / Phrase / Passage（見 4.2）
- [x] 撰寫 `build-ecdict.py`（實測 770,238 筆、53 MB，不需篩選）：
  - [x] 只保留有中文釋義的詞條，刪掉不需要的欄位（保留詞頻），不依詞頻篩選
  - [x] 用 OpenCC `s2tw` 把中文欄位轉成繁體，再套用 `data/tw-phrases.json`（見 3.1、3.3）
  - [x] 由 `exchange` 欄位與 `lemma.en.txt` 建立詞形反查表
  - [x] 輸出分片與 `index.json`，並印出實測大小（超過約 60 MB 再討論是否篩選）
  - [x] 附上 ECDICT 的 MIT 授權聲明（見 ADR 0004）
- [x] 在 Options 頁面分批匯入詞庫到 IndexedDB：顯示進度、可續傳；匯入完成前退回翻譯（見 3.1）
- [x] 詞形還原：候選 Lemma 最多 2 個，依詞頻排序（見 4.3）
- [x] Phrase 先整串查 ECDICT，查不到再翻譯
- [x] Word 彈窗分段顯示：`lookup` 回應先顯示 ECDICT，`enrich` 回應後補 Free Dictionary（見 4.4）
- [x] 發音（見 4.4）：
  - [x] 每個詞條一顆發音按鈕，用 `speechSynthesis` 念出 Lemma
  - [x] 選取在網頁的 modal `<dialog>` 裡時，按鈕也按得到（見第 7 節）
  - [x] 有錄音時優先播放錄音，失敗再改用 `speechSynthesis`（錄音的出處來自 `enrich`，由 background 下載，見 ADR 0006）
- [x] 查無資料時退回翻譯

**小視窗呈現範例**：

```
prescribe  /prɪˈskraɪb/  🔊
─────────────────────────
v. 開處方；規定，指定
  1. (of a medical practitioner) advise and authorize the use of a medicine
     e.g. "The doctor prescribed antibiotics."
同義詞：order, recommend, dictate
變化：prescribed / prescribing / prescribes
[AI 依上下文解釋]  [列入筆記]
```

有 2 個候選 Lemma 時，上面的區塊重複兩次，各有自己的「列入筆記」按鈕。

**驗收標準**：按住 Option 雙擊變化形單字（例如 `prescribed`），能正確顯示原形的繁體中文字典資訊與發音；`leaves` 會顯示 leaf 與 leave 兩個詞條；連續快速查兩個字，彈窗最後顯示的是第二個字的結果。

### 階段 3：列入筆記（約 1～2 天）

排在體驗優化之前：Notes System 還沒完成也能先收錄，Note 會留在本地佇列，不浪費這段期間能累積的筆記（見 [ADR 0001](adr/0001-notes-owned-by-notes-system.md)）。介面細節見第 6 節。

- [ ] Context 擷取（見 4.5）
- [ ] 彈窗上的「列入筆記」按鈕：Word、Phrase、Passage 都適用；多個候選 Lemma 時每個詞條各一顆
- [ ] 建立 Note：產生 `id`（`crypto.randomUUID()`）與 `schemaVersion`
- [ ] Pending Note 暫存：**一筆 Note 一個 key**（`note:<id>`）寫入 `chrome.storage.local`，送出成功才刪除
- [ ] 送出時機：按下按鈕時、瀏覽器啟動時、`chrome.alarms` 每 5 分鐘重試（service worker 啟動時確認 alarm 存在，不存在就重建）
- [ ] 用 `navigator.locks` 確保同一時間只有一個送出流程在跑
- [ ] 依回應分類處理：成功就刪除、暫時性錯誤留著重試、永久性錯誤標記為失敗並停止重試（見第 6 節）
- [ ] Options：Notes System 網址與存取權杖；未設定時 Note 會一直保留在佇列裡
- [ ] Options 顯示 Pending Note 數量，以及失敗的 Note（含錯誤訊息、「重送」與「刪除」按鈕）

**驗收標準**：Notes System 未設定時，收錄的 Note 留在佇列且數量正確；用一個假的接收端測試，恢復連線後自動送出並從佇列刪除；接收端回 401 時 Note 標記為失敗、不再每 5 分鐘重試。

### 階段 4：使用體驗優化（約 2～3 天）

- [x] 小視窗位置自動避開視窗邊界（下方放不下就改放上方；捲動時跟著選取範圍移動）
- [ ] **Trigger 設定**：修飾鍵（Alt／Option、Shift、Cmd／Win、無；macOS 不提供 Ctrl）與手勢（雙擊、拖曳選取），含 Shift／Cmd 的副作用說明與可編輯區域的排除（見 4.1）
- [ ] **右鍵選單**「翻譯選取文字」（`chrome.contextMenus`）
- [ ] **快捷鍵**（`commands`）
- [ ] **翻譯來源清單與依序備援**；彈窗標示實際使用的來源；加入 DeepL 作為第二順位
- [ ] 查詢快取（見 4.7）
- [x] 載入中與錯誤狀態的提示（回應超過 300 ms 才顯示「翻譯中」）
- [ ] Options 頁面：Trigger、翻譯來源順序、API 金鑰
- [x] 深色模式（小視窗跟著系統設定）

### 階段 5：PDF 檢視器（約 2～3 天）

- [ ] 把 **PDF.js 官方預建檢視器**放進 `pdf-viewer/pdfjs/`，不自己寫檢視器
- [ ] 按擴充套件圖示時判斷目前分頁是不是 PDF：網址路徑以 `.pdf` 結尾，或對該網址發 `HEAD` 請求得到 `Content-Type: application/pdf`（許多 PDF 網址不以 `.pdf` 結尾，例如 arXiv）。是就在同一個分頁開啟內建檢視器，不是就開啟 Options 頁面
- [ ] `viewer-glue.js` 自己下載 PDF（帶上 cookie，讓需要登入的期刊網站也能用）再交給檢視器開啟，避開預建檢視器對「不同來源檔案」的限制
- [ ] 檢視器頁面用 `<script>` 依序直接載入 `shared/anchor-tokens.js`、`popup-ui.js` 與 `content.js`（少了第一個，`popup-ui.js` 會出錯）：**動態註冊的 content script 不會注入擴充套件自己的頁面**
- [ ] Excluded Site 以 PDF 的原始網址比對（見 4.6）；Note 的 `url` 也記錄原始網址，不是 `chrome-extension://…`
- [ ] **PDF 專用的 Context 擷取**：PDF.js 的文字層是「一行一個元素」，4.5 的做法只會拿到一行。改成把該頁文字層的所有元素依序接成一段文字（行尾的連字號與下一行接起來），算出選取起點在其中的位移，再切句
- [ ] 選到被換行切開的字（`pre-` ／ `scribed`）時，接回完整的字再查
- [ ] 本機 PDF（`file://`）需要在擴充功能詳細資料中開啟「允許存取檔案網址」

**已知限制**：由表單送出（POST）才產生的 PDF、`blob:` 網址的 PDF 無法重新下載，不支援。

**驗收標準**：線上 PDF（含網址不以 `.pdf` 結尾的）與本機 PDF 都能在內建檢視器中觸發 Lookup；收錄的 Note 的 Context 是完整的一句，`url` 是 PDF 的原始網址。

### 階段 6：AI 解釋（選做，約 1～2 天）

- [ ] **AI 依上下文解釋**：將「選取文字 + Context」送給 Claude，解釋它在該語境中的意思，並在有多個候選 Lemma 時判斷是哪一個
  - 預設模型 `claude-haiku-5-5`，可在 Options 切換
  - 從瀏覽器直接呼叫 Anthropic API 需要加上 `anthropic-dangerous-direct-browser-access: true` 標頭（金鑰只存在本機，適用於個人使用）
  - 只在按下按鈕時才呼叫，以控制費用
- [ ] 翻譯來源清單可加入 LLM

---

## 6. 與 Notes System 的介面

擴充套件只負責**收集與送出**；合併重複單字、瀏覽、複習等功能都屬於 Notes System（另開 repo、另外設計）。

- 每按一次「列入筆記」就送出**一筆獨立的 Note**。擴充套件不判斷重複，同一個字收錄多次時由 Notes System 依 `lemma` 合併。
- 送出方式：`POST` 到 Options 設定的 Notes System 網址，以 `Authorization: Bearer <token>` 驗證。實際的端點路徑與回應內容，在設計 Notes System 時再定案；下面的 `id` 規則與狀態碼分類是兩邊都要遵守的約定。
- **`id` 讓重送不會產生重複**：POST 成功但回應遺失（斷線、service worker 在刪除前被回收）時，擴充套件會重送同一筆 Note。Notes System 收到已經存在的 `id` 時，必須回報成功且不新增第二筆。

**回應的處理方式**：

| 回應 | 意義 | 擴充套件的處理 |
|---|---|---|
| 2xx，或 409（`id` 已存在） | 已被接收 | 從佇列刪除 |
| 網路錯誤、逾時、408、429、5xx | 暫時性錯誤 | 留在佇列，下次重試 |
| 其他 4xx（例如 400 格式錯誤、401 權杖無效） | 永久性錯誤 | 標記為失敗並記下錯誤訊息，停止自動重試；在 Options 顯示，由使用者決定重送或刪除 |

**Note 資料格式**：

```json
{
  "id": "0b6f6c1e-8a53-4b7e-9d0a-3f4f6a2c9e11",
  "schemaVersion": 1,
  "kind": "word",
  "text": "prescribed",
  "lemma": "prescribe",
  "context": "The doctor prescribed antibiotics for the infection.",
  "url": "https://example.com/article",
  "pageTitle": "Example Article",
  "capturedAt": "2026-12-02T10:30:00+08:00",
  "snapshot": {
    "phonetic": "/prɪˈskraɪb/",
    "pos": "v.",
    "zh": "開處方；規定，指定"
  }
}
```

| 欄位 | 說明 |
|---|---|
| `id` | 擴充套件在收錄當下產生的 UUID；同一筆 Note 不論重送幾次都相同 |
| `schemaVersion` | Note 格式的版本，目前是 `1`；格式有不相容的修改時加一 |
| `kind` | `word` / `phrase` / `passage` |
| `text` | 使用者原本選取的文字 |
| `lemma` | 只有**查到字典的 Word** 有，值是使用者按下「列入筆記」的那個詞條的 Lemma；其他情況省略這個欄位 |
| `context` | 所在的那一句；Passage 是它自己 |
| `url`、`pageTitle`、`capturedAt` | 來源網頁與收錄時間（ISO 8601，含時區）；在 PDF 檢視器裡收錄時，`url` 是 PDF 的原始網址 |
| `snapshot` | 收錄當下彈窗顯示的內容，有兩種形狀（見下） |

`snapshot` 的兩種形狀，由「結果是查字典來的還是翻譯來的」決定，與 `kind` 無關：

| 情況 | `snapshot` 的內容 |
|---|---|
| 查到字典（Word、Phrase） | `phonetic`（音標）、`pos`（詞性）、`zh`（中文釋義） |
| 用翻譯（Passage，以及查不到字典的 Word、Phrase） | `zh`（譯文）、`source`（實際使用的翻譯來源） |

---

## 7. 技術風險與注意事項

| 項目 | 說明 | 對策 |
|---|---|---|
| CORS | 在 content script 直接 `fetch` 外部 API 容易被擋 | 一律在 background 呼叫，並在 `host_permissions` 宣告 |
| 隱私 | 選取的文字會送到 Google、Free Dictionary（只有查到字典的 Word、Phrase 的 Lemma）、DeepL、Claude、Notes System；按發音按鈕時，有錄音的詞條會向 Wikimedia Commons 下載錄音（看得出是哪個字），沒有錄音、也沒有本機英文語音的電腦會把 Lemma 送到 Google 的語音服務 | Trigger 需要使用者主動操作；Excluded Site 兩層防護（不注入 + background 再檢查）；語音合成優先用本機語音（見 4.4） |
| Excluded Site 被繞過 | 右鍵選單、快捷鍵、已開啟的分頁、PDF 檢視器都不受 `excludeMatches` 管 | Background 的每個入口都呼叫 `isExcluded()`（見 4.6） |
| 院內網域外洩 | 把預設清單寫進程式碼，repo 公開後等於公布院內網域 | 預設清單留空，安裝後提示使用者自己填 |
| 修飾鍵衝突 | macOS 上 Ctrl + 點擊等於右鍵；各修飾鍵點連結都有預設行為；Shift、Cmd 另有副作用 | macOS 不提供 Ctrl；按住修飾鍵時攔截連結的預設行為；Options 註明副作用，預設用 Alt／Option |
| 重複註冊 content script | 動態註冊會跨工作階段保留，重複註冊同一個 ID 會出錯 | 只在安裝與清單變更時處理；先查詢，已存在就更新 |
| 分段回傳 | 一個訊息只能回應一次；連續查詢時舊回應可能蓋掉新結果 | `lookup` 與 `enrich` 兩個訊息；用 requestId 丟棄過期的回應 |
| 詞形變化 | 變化形查不到字典 | 詞形反查表 → 原字 → 字尾規則 → 翻譯 |
| 一字多個原形 | `leaves`、`saw` 等無法在沒有語境下判斷 | 列出最多 2 個候選（依詞頻排序），各自可收錄；需要時交給 AI 解釋 |
| 簡繁體與台灣用語 | ECDICT 是簡體中文；翻譯 API 指定繁體也會出現大陸用語；OpenCC `s2twp` 的用語詞庫會把醫學與一般用語改錯（`局部麻醉` → `區域性麻醉`） | ECDICT 建置時用 `s2tw` 只轉字形；ECDICT 與譯文都套用人工挑選的台灣用語對照表（見 3.3） |
| 詞庫體積與匯入 | 不依詞頻篩選，體積較大；service worker 可能在匯入途中被回收 | 刪減欄位、分片、存 IndexedDB、`unlimitedStorage`；在 Options 頁面分批匯入並可續傳 |
| Service Worker 休眠 | MV3 的 background 會被回收，全域變數會消失 | 狀態存進 storage；Pending Note 靠 `chrome.alarms` 定期重試 |
| 網站樣式衝突 | 網站的 CSS 會影響小視窗；網頁的 `<dialog>`、全螢幕元素或 z-index 會蓋住小視窗 | 從階段 1 就使用 Shadow DOM；小視窗是 `popover`，顯示時進入 top layer（小視窗顯示之後才開啟的 dialog 或全螢幕元素仍會蓋住它，重新觸發即可） |
| 網頁開著 modal `<dialog>` | 小視窗畫在 dialog 上面，但 dialog 以外的元素（包括小視窗）都是 inert：看得到但無法點擊、捲動或選字 | 選取在 modal dialog 裡時，把小視窗的外層元素放進那個 dialog，關閉小視窗時搬回 `<html>` 底下（多一個子元素可能影響網頁的 `:last-child` 之類的樣式，所以不留在裡面） |
| 網頁的 popover 與 `<dialog closedby="any">` | 點在它們外面，瀏覽器會自動把它們關掉（light dismiss）；這不是網頁的事件監聽器，小視窗擋下事件也沒用，按發音按鈕會把網頁的 popover 關掉 | 選取在開著的 popover（`auto`、`hint`）或 `closedby="any"` 的 dialog 裡時，同樣把小視窗的外層元素放進去，關閉時搬回 |
| 小視窗的事件傳到網頁 | 網頁常用「點在 dialog 的範圍外就關閉」的寫法，小視窗多半畫在範圍外，按小視窗裡的按鈕會把網頁的 dialog 關掉；網頁的快捷鍵也可能被觸發 | 小視窗裡的滑鼠與鍵盤事件不往網頁傳（`stopPropagation`）；按鈕按下時不搶走焦點，網頁的選取維持原狀 |
| 網站內容安全政策 | 部分網站（例如 GitHub）會擋掉在頁面裡用網址載入的音檔 | 錄音由 background 下載，content script 用 Web Audio 播放已經在記憶體裡的內容，不受 `media-src` 限制（見 ADR 0006）；播放失敗就改用 `speechSynthesis` |
| Free Dictionary 的音檔失效 | API 回應裡的音檔網址全部回應 404（2026 年 12 月實測） | 改向錄音的出處 Wikimedia Commons 下載，原本的網址留作備援；都失敗就用語音合成 |
| PDF 論文 | Chrome 內建 PDF 檢視器無法注入 content script；文字層一行一個元素；不是所有 PDF 網址都看得出是 PDF | 內建 PDF.js 預建檢視器；PDF 專用的 Context 擷取；用 `HEAD` 請求確認類型 |
| 無法注入的頁面 | `chrome://`、Chrome 線上應用程式商店；安裝前就開著的分頁 | 屬正常限制；舊分頁重新整理即可 |
| iframe 內容 | 預設不會注入；彈窗畫在 iframe 裡面，小的 iframe 會把彈窗裁掉 | 註冊時設定 `allFrames: true`；彈窗被裁切列為已知限制 |
| 非官方 Google 端點 | 可能失效或被限速（有時回傳驗證頁面而不是錯誤碼） | 回應格式不符也算失敗；翻譯來源清單自動備援到 DeepL |
| 長段落 | GET 網址過長會失敗，付費 API 成本增加 | Passage 上限 3,000 字元並告知使用者 |
| Notes System 尚未完成或連不上 | 收錄的 Note 可能遺失 | Pending Note 先存本地，送出成功才刪除 |
| Note 重複送出 | POST 成功但回應遺失時會重送；多個送出時機可能同時執行 | Note 帶 `id`，由 Notes System 去重；用 `navigator.locks` 讓送出流程一次只跑一個 |
| Note 永遠送不出去 | 權杖錯誤或格式錯誤的 Note 會無限重試 | 永久性錯誤標記為失敗、停止重試，在 Options 顯示 |
| 查詢快取塞滿 | `storage.session` 上限約 10 MB | 最多 300 筆，超過刪最舊的 |
| API 金鑰安全 | 個人使用風險低 | 存在 `chrome.storage.local`，勿寫死在程式碼或上傳到公開 repo |
| 專業術語 | 一般字典收錄不足 | 不依詞頻篩選 ECDICT；由 LLM 補充 |

---

## 8. 時程總覽

| 階段 | 內容 | 預估時間 | 優先度 |
|---|---|---|---|
| 0 | 環境準備 | 0.5 小時 | 必要 |
| 1 | MVP：Alt + 選取即翻譯、Excluded Site | 0.5～1 天 | 必要 |
| 2 | 單字字典模式 | 1～2 天 | 必要 |
| 3 | 列入筆記 | 1～2 天 | 建議 |
| 4 | 使用體驗優化、Trigger 設定、翻譯備援 | 2～3 天 | 建議 |
| 5 | PDF 檢視器 | 2～3 天 | 建議 |
| 6 | AI 解釋、LLM 翻譯 | 1～2 天 | 選做 |

---

## 9. 測試清單

- [ ] 一般新聞網站（如 BBC、NYTimes）（階段 1 翻譯已驗證）
- [ ] 學術或醫學網站（如 PubMed、NEJM）（階段 1 翻譯已驗證）
- [ ] 樣式複雜的網站（如 GitHub、Medium）（階段 1 翻譯已驗證）
- [ ] 含 iframe 的頁面（階段 1 翻譯已驗證）
- [x] **Trigger**：沒按修飾鍵的選取不觸發；雙擊只觸發一次；按住 Option 雙擊連結文字不會下載、不會跳頁
- [ ] **Trigger 設定**：切換成 Shift、Cmd、無，以及只勾選雙擊或只勾選拖曳；修飾鍵為「無」時，輸入框裡的選取不觸發
- [ ] 右鍵選單與快捷鍵
- [ ] **Excluded Site**：
  - [x] 網域本身、子網域、IP 位址都完全沒有反應
  - [x] 把已經開著的分頁的網站加進清單，不重新整理也立即失效
  - [ ] 在 Excluded Site 上用右鍵選單與快捷鍵，不會送出任何請求（用開發人員工具的 Network 面板確認）
  - [ ] Excluded Site 上的 PDF 無法用內建檢視器查詢
  - [ ] Options 清單：用注音輸入法打字時按 Enter 選字不會送出；移除後按「復原」放回原位，焦點回到那一筆；開兩個 Options 分頁，一邊新增或移除，另一邊同步顯示
  - [ ] Options 清單用 VoiceOver 操作：輸入錯誤時會念出錯誤訊息，移除後焦點落在下一筆的移除按鈕
- [x] 重新啟動瀏覽器、重新載入擴充套件後，content script 仍正常注入且沒有重複註冊的錯誤
- [x] 不含英文字母的選取（純中文、純數字）不產生 Lookup
- [ ] 變化形單字：`ran`、`children`、`better`、`studies`
- [ ] 多個候選原形：`leaves`、`saw`；兩個詞條各自收錄時，Note 的 `lemma` 不同
- [ ] 片語與縮寫：`take off`、`don't`、`e.g.`、`well-being`、`COVID-19`
- [ ] 句首大寫的字（例如句首的 `Prescribed`）與句尾帶句點的字
- [ ] 同一個字在同一段出現兩次，分別查詢時 Context 是各自的那一句
- [x] 連續快速查兩個字，彈窗顯示的是第二個字的結果
- [ ] 專有名詞與醫學術語：`hypertension`、`metformin`
- [ ] 中文輸出皆為繁體台灣用語（例如「軟體」而非「软件」或「軟件」）：查 `software`、`video`、`aspirin` 的字典釋義，以及翻譯 "The server stores user information in memory."（階段 1 翻譯部分已驗證）
- [ ] 台灣用語轉換不改錯：翻譯 "The surgery was performed under local anesthesia."、"Exercise improves blood circulation."、"The study followed the standard surgical procedure."，譯文保留「局部麻醉」、「血液循環」、「手術程序」；查 `procedure`、`circulation`、`document` 的字典釋義保留「程序」、「循環」、「文件」（階段 1 翻譯部分已驗證）
- [x] 長段落選取：超過 3,000 字元時截斷並顯示提示
- [ ] 翻譯備援：讓 Google 端點失敗時，自動改用 DeepL 並標示來源
- [ ] 斷網時：ECDICT 仍可離線查詢；Free Dictionary 區塊安靜省略
- [ ] 詞庫匯入：匯入途中關掉 Options 頁面，再開啟時從中斷處繼續；匯入完成前查單字會退回翻譯
- [x] 發音：在 GitHub 上也能播放錄音（用自動化的 Chrome 在 github.com 上驗證：錄音有播放、沒有違反內容安全政策的訊息）；沒有錄音的字（例如 `metformin`）用語音合成
- [ ] PDF：線上 PDF（含網址不以 `.pdf` 結尾的）與本機 PDF 都能在內建檢視器中觸發 Lookup；Context 是完整的一句
- [ ] 列入筆記：
  - [ ] Notes System 未設定或斷線時，Note 留在佇列；恢復後自動送出並從佇列刪除
  - [ ] 接收端收下 Note 但不回應時，重送的 Note 帶相同的 `id`
  - [ ] 接收端回 401 時，Note 標記為失敗並停止重試，可在 Options 重送或刪除

---

## 10. 參考資源

- Chrome Extensions 官方文件（Manifest V3）：https://developer.chrome.com/docs/extensions
- `chrome.scripting.registerContentScripts`：https://developer.chrome.com/docs/extensions/reference/api/scripting
- ECDICT 開源英漢詞庫：https://github.com/skywind3000/ECDICT
- OpenCC（簡繁轉換）：https://github.com/BYVoid/OpenCC
- OpenCC 台灣用語詞庫（`tw-phrases.json` 的挑選來源）：https://github.com/BYVoid/OpenCC/blob/master/data/dictionary/TWPhrases.txt
- Free Dictionary API：https://dictionaryapi.dev
- Wikimedia Commons API（`prop=imageinfo`，由檔案頁面編號查檔案網址）：https://commons.wikimedia.org/w/api.php
- DeepL API：https://www.deepl.com/pro-api
- Anthropic API（Claude）：https://docs.anthropic.com
- PDF.js：https://mozilla.github.io/pdf.js/
- Merriam-Webster Developer Center：https://dictionaryapi.com
- Datamuse API：https://www.datamuse.com/api
