# Gloss（隨註）：英文單字／句子翻譯 Chrome 擴充套件開發計畫

> 用途：個人使用（非商業），以「開發人員模式」載入，不上架 Chrome 線上應用程式商店
> 平台：Google Chrome（Manifest V3），主要在 macOS 上使用
> 文件日期：2026-12（2026-12-02 依設計討論修訂）
> 相關文件：術語定義見 [GLOSSARY.md](GLOSSARY.md)；架構決策見 [docs/adr/](docs/adr/)

---

## 1. 專案目標

瀏覽英文網站時，透過使用者主動的 **Trigger（觸發）**——預設為按住 Alt／Option 鍵再雙擊或拖曳選取——產生一次 **Lookup（查詢）**：

- **Word（單字）**：顯示字典資訊，包含中文釋義、音標、發音、詞性、英文定義、例句、同義詞與詞形變化。
- **Phrase（片語，2～4 個字）**：先查字典，查不到再翻譯。
- **Passage（段落）**：顯示整段中文翻譯。
- **進階功能**：依 Context（語境）的 AI 解釋；把 Word 或 Passage 收錄成 **Note（筆記）**，送進另外開發的 **Notes System（英文筆記系統）**，在該系統上進行後續學習。

一般的選取（例如只是要複製文字）不會觸發任何查詢。所有中文輸出統一為**繁體中文（台灣用語）**。

### 難度評估

| 項目 | 評估 |
|---|---|
| 整體難度 | 初學到中等（需要基本的 HTML、CSS、JavaScript） |
| MVP 所需時間 | 約 1～2 天 |
| 完整版所需時間 | 約 2～3 週（利用零碎時間） |
| 主要技術門檻 | 擴充套件訊息傳遞、CORS、詞形還原、字典資料處理、PDF.js 整合 |

### 不在本專案範圍內

- **Notes System 本身**（API、資料庫、介面、複習功能）：另開 repo、另外設計。擴充套件和它之間只靠第 6 節的 Note 資料格式連接。詳見 [ADR 0001](docs/adr/0001-notes-owned-by-notes-system.md)。
- 擴充套件內的生字本頁面、CSV 匯出、間隔重複複習。

---

## 2. 技術架構

### 2.1 元件分工

| 元件 | 職責 |
|---|---|
| `manifest.json` | 宣告權限、背景腳本、快捷鍵 |
| Content Script | 依 Trigger 設定偵測操作，取得選取文字、位置與 Context，渲染浮動小視窗（Shadow DOM） |
| Background Service Worker | 動態註冊 content script（排除 Excluded Site）、分類 Lookup、查詢 ECDICT、呼叫字典與翻譯 API、快取、右鍵選單、送出 Pending Note |
| Options 頁面 | Trigger 設定、Excluded Site 清單、翻譯來源順序、API 金鑰、Notes System 連線設定、AI 模型 |
| PDF 檢視器頁面 | 內建 PDF.js，讓 PDF 論文裡也能觸發 Lookup |
| `chrome.storage` / IndexedDB | `storage.local` 存設定、金鑰與 Pending Note；`storage.session` 存查詢快取；IndexedDB 存 ECDICT 詞庫 |

### 2.2 資料流程

```
使用者操作（符合 Trigger 設定：預設 Alt／Option + 雙擊或拖曳選取；或右鍵選單、快捷鍵）
        │
        ▼
Content Script ── 取得選取文字、位置、Context（所在句子）
        │  chrome.runtime.sendMessage
        ▼
Background Service Worker ── 依內容分類 Lookup
   ├─ Word    → 詞形還原（最多 2 個候選 Lemma）→ ECDICT（本地，先回傳）
   │                                          → Free Dictionary API（線上，後補）
   ├─ Phrase  → 整串查 ECDICT → 查不到 → 翻譯
   └─ Passage → 截斷至 3,000 字元 → 翻譯來源清單（依序備援）
        │  回傳結果（可分段）
        ▼
Content Script 在選取位置旁渲染浮動小視窗
        │  使用者按「列入筆記」
        ▼
Background：寫入 Pending Note（storage.local）→ POST 到 Notes System → 成功才刪除
```

### 2.3 專案檔案結構

```
gloss/
├── manifest.json
├── background/
│   ├── service-worker.js      # 訊息路由、content script 動態註冊、右鍵選單、快捷鍵
│   ├── classify.js            # Lookup 分類：Word / Phrase / Passage
│   ├── dictionary.js          # ECDICT 查詢、Free Dictionary API
│   ├── lemmatizer.js          # 詞形還原（候選 Lemma）
│   ├── translation/
│   │   ├── index.js           # 翻譯來源清單與依序備援
│   │   ├── google-gtx.js      # Google 非官方端點
│   │   ├── deepl.js
│   │   └── llm.js
│   ├── ai-explain.js          # AI 依上下文解釋（Claude）
│   ├── notes-outbox.js        # Pending Note 暫存與送出
│   └── cache.js               # 查詢快取
├── content/
│   ├── content.js             # Trigger 偵測、連結點擊攔截、位置計算、Context 擷取
│   ├── popup-ui.js            # 浮動小視窗（Shadow DOM）
│   └── popup.css
├── options/
│   ├── options.html
│   └── options.js
├── pdf-viewer/                # 內建 PDF.js 檢視器
│   ├── viewer.html
│   └── viewer.js
├── data/
│   └── ecdict.json            # 由建置腳本產生（繁體、刪減欄位）
├── scripts/
│   └── build-ecdict.py        # ECDICT CSV → 繁體轉換、刪欄位、建立詞形反查表、輸出 JSON
└── icons/
```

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
  },
  "web_accessible_resources": [{
    "resources": ["content/popup.css"],
    "matches": ["<all_urls>"]
  }]
}
```

說明：

- **沒有靜態的 `content_scripts`**。content script 由 service worker 透過 `chrome.scripting.registerContentScripts()` 動態註冊（`matches: ["<all_urls>"]`、`allFrames: true`、`runAt: "document_idle"`），並把 Excluded Site 清單轉成 `excludeMatches`。使用者修改清單時重新註冊，讓 Excluded Site 上**根本不注入**任何程式。
- `host_permissions: ["<all_urls>"]` 動態註冊 content script 時需要它；它也涵蓋翻譯與字典 API、使用者自訂的 Notes System 網址，以及 PDF 檢視器下載任意網址的 PDF。
- `action`：在 PDF 分頁按擴充套件圖示，就用內建檢視器開啟同一份 PDF。
- `commands`：快捷鍵可在 `chrome://extensions/shortcuts` 修改，不需要自己做設定畫面。

---

## 3. 資料來源

### 3.1 單字（字典）

| 來源 | 提供內容 | 中文 | 費用與限制 | 角色 |
|---|---|---|---|---|
| **ECDICT**（GitHub 開源英漢詞庫） | 音標、詞性、中文釋義、英文釋義、詞形變化、考試標籤 | ✅（簡體，建置時轉成繁體） | 免費、離線 | **主要來源** |
| **Free Dictionary API**（dictionaryapi.dev） | 音標、真人發音音檔、英文定義、例句、同義詞、反義詞 | ❌ | 免費、不用金鑰 | **補充來源** |
| Merriam-Webster API | 權威釋義、發音音檔、同義詞典 | ❌ | 非商業用途免費，需金鑰，有每日上限 | 選用 |
| Datamuse API | 同義詞、相關詞 | ❌ | 免費 | 選用（補同義詞） |
| LLM（Claude） | 依 Context 解釋、專業術語說明 | ✅ | 付費 | 按鈕觸發 |

**ECDICT 的處理方式**（`build-ecdict.py`）：

- **不依詞頻篩選**：只保留有中文釋義的詞條，並刪掉不需要的欄位，先求覆蓋率（研究文獻常有低頻字）。由腳本輸出實測大小，超過約 60 MB 才考慮篩選。
- **繁體轉換**：中文欄位用 OpenCC 的 `s2twp` 設定（簡體 → 台灣正體，含台灣慣用詞）一次轉好，執行時不需要轉換。
- **詞形反查表**：由 ECDICT 的 `exchange` 欄位與 `lemma.en.txt` 建立「變化形 → 候選 Lemma」對照表，一併輸出。

### 3.2 段落與片語（翻譯）

翻譯來源是一份**有順序的清單**（在 Options 設定）：前一個來源失敗（錯誤、逾時、被限速）就自動改用下一個，彈窗角落會標出實際用了哪個來源。

| 來源 | 費用 | 備註 | 建議階段 |
|---|---|---|---|
| Google 非官方端點（`client=gtx`、`tl=zh-TW`） | 免費 | 不用金鑰，但可能失效或被限速 | 階段 1 |
| DeepL API Free（目標語言 `ZH-HANT`） | 每月 50 萬字元免費 | 品質佳，需註冊 | 階段 3（第二順位備援） |
| Microsoft Translator | 每月 200 萬字元免費 | 需 Azure 帳號 | 備選 |
| LLM API（Claude） | 依用量計費 | 最懂上下文；prompt 指定繁體中文（台灣用語） | 階段 4 |

> 每個翻譯來源都實作同一個介面 `translate(text, targetLang)`，新增或切換來源時不需要改動其他程式碼。
> Passage 上限 **3,000 字元**，超過的部分截斷，並在彈窗註明「僅翻譯前 3,000 字」。

---

## 4. 設計規則

### 4.1 Trigger（觸發）

在 Options 設定，預設值如下：

| 設定 | 選項 | 預設 |
|---|---|---|
| 修飾鍵 | Alt／Option、Shift、Cmd／Win、無 | Alt／Option |
| 手勢 | 雙擊、拖曳選取（可分別勾選） | 兩者皆啟用 |

- 修飾鍵選「無」，就等於「選取即觸發」。
- **在 macOS 上不提供 Ctrl**：Ctrl + 點擊在 Mac 上等於按右鍵，雙擊會跳出右鍵選單，拖曳也無法選取文字。
- **連結點擊攔截**：只要按住設定的修飾鍵，點到連結裡的文字時，一律 `preventDefault()` 連結的預設行為（Option 是下載、Cmd 是開新分頁、Shift 是開新視窗）。
- 雙擊時 `dblclick` 和 `mouseup` 都會觸發，要合併成一次 Lookup，避免重複查詢。
- **右鍵選單**「翻譯選取文字」與**快捷鍵**也算 Trigger，產生的 Lookup 完全相同。

### 4.2 Lookup 分類（只看內容，不看觸發方式）

| 種類 | 條件 | 處理 |
|---|---|---|
| Word | 去除前後標點後是單一英文字 | 詞形還原 → 查字典；查無資料 → 翻譯 |
| Phrase | 2～4 個字 | 整串查 ECDICT（例如 `take off`）→ 查不到 → 翻譯 |
| Passage | 其他 | 截斷至 3,000 字元 → 翻譯 |

### 4.3 詞形還原（Lemma）

- 由詞形反查表取得**候選 Lemma，最多顯示 2 個**，依序排列（例如 `leaves` → leaf、leave；`saw` → saw、see）。
- 不硬選一個；要判斷語境中是哪一個意思，交給 AI 解釋。
- 反查表查不到時，用 `compromise` 函式庫備援；還是查不到就直接查原字，最後退回翻譯。

### 4.4 Word 彈窗分段顯示

1. ECDICT 結果（中文釋義、音標、詞性、詞形變化）**立即顯示**。
2. Free Dictionary API 的英文定義、例句、同義詞、音檔載入後**再補上**；失敗就安靜地省略，不影響已顯示的內容。
3. 發音：優先播放音檔，沒有音檔時改用 `speechSynthesis`。

### 4.5 Context（語境）擷取

Content script 從選取範圍所在的區塊元素取出文字，用 `Intl.Segmenter`（`granularity: "sentence"`）切句，找出包含選取文字的那一句。Passage 的 Context 就是它自己。AI 解釋與 Note 都會用到 Context。

### 4.6 Excluded Site（排除網站）

- Options 裡可編輯的網域清單，比對**網域本身與所有子網域**；預設放入院內網域。
- 在 Excluded Site 上**完全停用**：不注入 content script，連本地 ECDICT 查詢也不做。只做本地查詢不夠，因為按下「列入筆記」一樣會把 Context 送出去。

---

## 5. 開發階段

### 階段 0：環境準備（約 0.5 小時）

- [ ] 建立專案資料夾與 `manifest.json`
- [ ] 準備圖示
- [ ] 在 `chrome://extensions` 開啟開發人員模式，載入未封裝的擴充功能
- [ ] 確認 content script 能透過 `registerContentScripts` 注入（在 console 印出 log）

### 階段 1：MVP — Alt + 選取即翻譯（約 0.5～1 天）

- [ ] Content script 監聽 `dblclick` 與 `mouseup`，**只在按住 Alt／Option 時**以 `window.getSelection()` 取得文字（先寫死預設 Trigger，設定介面留到階段 3）
- [ ] 合併雙擊產生的 `dblclick` 與 `mouseup`，只觸發一次
- [ ] 按住 Alt／Option 點到連結文字時，攔截連結的預設行為
- [ ] 用 `getBoundingClientRect()` 計算位置，顯示浮動小視窗
- [ ] Content script 與 background 之間的訊息傳遞（`sendMessage` / `onMessage`）
- [ ] Background 呼叫 Google 非官方端點（`tl=zh-TW`）並回傳翻譯；Passage 上限 3,000 字元
- [ ] 點擊空白處或按 Esc 關閉小視窗
- [ ] **Excluded Site**：最簡版 Options 頁面可編輯清單，依清單產生 `excludeMatches` 並重新註冊 content script（翻譯從 MVP 起就會把文字送到 Google，所以隱私防護不能延後）

**驗收標準**：在任一英文網站按住 Option 選取文字，0.5～1 秒內在旁邊顯示繁體中文翻譯；沒按 Option 的選取不觸發；在 Excluded Site 上完全沒有反應。

### 階段 2：單字字典模式（約 1～2 天）

- [ ] Lookup 分類：Word / Phrase / Passage（見 4.2）
- [ ] 撰寫 `build-ecdict.py`：
  - [ ] 只保留有中文釋義的詞條，刪掉不需要的欄位，不依詞頻篩選
  - [ ] 用 OpenCC `s2twp` 把中文欄位轉成繁體
  - [ ] 由 `exchange` 欄位與 `lemma.en.txt` 建立詞形反查表
  - [ ] 輸出 JSON 並印出實測大小（超過約 60 MB 再討論是否篩選）
- [ ] 首次啟動時將詞庫匯入 IndexedDB（顯示匯入進度）
- [ ] 詞形還原：候選 Lemma 最多 2 個（見 4.3）
- [ ] Phrase 先整串查 ECDICT，查不到再翻譯
- [ ] Word 彈窗分段顯示：ECDICT 立即顯示，Free Dictionary API 後補（見 4.4）
- [ ] 發音：優先播放音檔，沒有音檔時改用 `speechSynthesis`
- [ ] 查無資料時退回翻譯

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

**驗收標準**：按住 Option 雙擊變化形單字（例如 `prescribed`），能正確顯示原形的繁體中文字典資訊與發音；`leaves` 會顯示 leaf 與 leave 兩個詞條。

### 階段 3：使用體驗優化（約 2～3 天）

- [ ] 以 **Shadow DOM** 包裝小視窗，隔離網站 CSS
- [ ] 小視窗位置自動避開視窗邊界
- [ ] **Trigger 設定**：修飾鍵（Alt／Option、Shift、Cmd／Win、無；macOS 不提供 Ctrl）與手勢（雙擊、拖曳選取）（見 4.1）
- [ ] **右鍵選單**「翻譯選取文字」（`chrome.contextMenus`）
- [ ] **快捷鍵**（`commands`）
- [ ] **翻譯來源清單與依序備援**；彈窗標示實際使用的來源；加入 DeepL 作為第二順位
- [ ] 查詢快取（記憶體 + `chrome.storage.session`），減少重複呼叫 API
- [ ] 載入中與錯誤狀態的提示
- [ ] Options 頁面：Trigger、Excluded Site、翻譯來源順序、API 金鑰
- [ ] 深色模式
- [ ] **PDF.js 檢視器**：在 PDF 分頁按擴充套件圖示，就用內建檢視器開啟同一份 PDF，在裡面一樣可以觸發 Lookup
  - 本機 PDF（`file://`）需要在擴充功能詳細資料中開啟「允許存取檔案網址」

### 階段 4：加值功能（選做，約 3～5 天）

- [ ] **列入筆記**（詳見第 6 節與 [ADR 0001](docs/adr/0001-notes-owned-by-notes-system.md)）
  - [ ] 彈窗上的「列入筆記」按鈕，Word、Phrase、Passage 都適用
  - [ ] Context 擷取（見 4.5）
  - [ ] Pending Note 暫存佇列：寫入 `chrome.storage.local`，送出成功才刪除
  - [ ] 送出時機：按下按鈕時、瀏覽器啟動時、`chrome.alarms` 每 5 分鐘重試
  - [ ] Options：Notes System 網址與存取權杖；未設定時 Note 會一直保留在佇列裡
  - [ ] Options 顯示目前 Pending Note 數量
- [ ] **AI 依上下文解釋**：將「選取文字 + Context」送給 Claude，解釋它在該語境中的意思，並在有多個候選 Lemma 時判斷是哪一個
  - 預設模型 `claude-haiku-5-5`，可在 Options 切換
  - 從瀏覽器直接呼叫 Anthropic API 需要加上 `anthropic-dangerous-direct-browser-access: true` 標頭（金鑰只存在本機，適用於個人使用）
  - 只在按下按鈕時才呼叫，以控制費用
- [ ] 翻譯來源清單可加入 LLM

---

## 6. 與 Notes System 的介面

擴充套件只負責**收集與送出**；合併重複單字、瀏覽、複習等功能都屬於 Notes System（另開 repo、另外設計）。

- 每按一次「列入筆記」就送出**一筆獨立的 Note**。擴充套件不判斷重複，同一個字收錄多次時由 Notes System 依 `lemma` 合併。
- 送出方式：`POST` 到 Options 設定的 Notes System 網址，以 `Authorization: Bearer <token>` 驗證。實際的端點路徑與回應格式，在設計 Notes System 時再定案。

**Note 資料格式**：

```json
{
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
| `kind` | `word` / `phrase` / `passage` |
| `text` | 使用者原本選取的文字 |
| `lemma` | 只有 Word 有；有多個候選時用第一個 |
| `context` | 所在的那一句；Passage 是它自己 |
| `url`、`pageTitle`、`capturedAt` | 來源網頁與收錄時間 |
| `snapshot` | 收錄當下彈窗顯示的內容：Word／Phrase 是音標、詞性、中文釋義；Passage 是譯文（`zh`）與翻譯來源 |

---

## 7. 技術風險與注意事項

| 項目 | 說明 | 對策 |
|---|---|---|
| CORS | 在 content script 直接 `fetch` 外部 API 容易被擋 | 一律在 background 呼叫，並在 `host_permissions` 宣告 |
| 隱私 | 選取的文字會送到 Google、DeepL、Claude、Notes System | Trigger 需要使用者主動操作；Excluded Site 完全不注入 |
| 修飾鍵衝突 | macOS 上 Ctrl + 點擊等於右鍵；各修飾鍵點連結都有預設行為 | macOS 不提供 Ctrl；按住修飾鍵時攔截連結的預設行為 |
| 詞形變化 | 變化形查不到字典 | 詞形反查表 → `compromise` → 原字 → 翻譯 |
| 一字多個原形 | `leaves`、`saw` 等無法在沒有語境下判斷 | 列出最多 2 個候選；需要時交給 AI 解釋 |
| 簡繁體 | ECDICT 是簡體中文 | 建置時用 OpenCC `s2twp` 轉換；翻譯 API 指定繁體 |
| 詞庫體積 | 不依詞頻篩選，體積較大 | 刪減欄位、存 IndexedDB、`unlimitedStorage`；以實測大小決定是否篩選 |
| Service Worker 休眠 | MV3 的 background 會被回收，全域變數會消失 | 狀態存進 storage；Pending Note 靠 `chrome.alarms` 定期重試 |
| 網站樣式衝突 | 網站的 CSS 會影響小視窗 | 使用 Shadow DOM |
| PDF 論文 | Chrome 內建 PDF 檢視器無法注入 content script | 內建 PDF.js 檢視器 |
| 無法注入的頁面 | `chrome://`、Chrome 線上應用程式商店 | 屬正常限制 |
| iframe 內容 | 預設不會注入 | 註冊時設定 `allFrames: true` |
| 非官方 Google 端點 | 可能失效或被限速 | 翻譯來源清單自動備援到 DeepL |
| 長段落 | GET 網址過長會失敗，付費 API 成本增加 | Passage 上限 3,000 字元並告知使用者 |
| Notes System 尚未完成或連不上 | 收錄的 Note 可能遺失 | Pending Note 先存本地，送出成功才刪除 |
| API 金鑰安全 | 個人使用風險低 | 存在 `chrome.storage.local`，勿寫死在程式碼或上傳到公開 repo |
| 專業術語 | 一般字典收錄不足 | 不依詞頻篩選 ECDICT；由 LLM 補充 |

---

## 8. 時程總覽

| 階段 | 內容 | 預估時間 | 優先度 |
|---|---|---|---|
| 0 | 環境準備 | 0.5 小時 | 必要 |
| 1 | MVP：Alt + 選取即翻譯、Excluded Site | 0.5～1 天 | 必要 |
| 2 | 單字字典模式 | 1～2 天 | 必要 |
| 3 | 使用體驗優化、Trigger 設定、翻譯備援、PDF 檢視器 | 2～3 天 | 建議 |
| 4 | 列入筆記、AI 解釋 | 3～5 天 | 選做 |

---

## 9. 測試清單

- [ ] 一般新聞網站（如 BBC、NYTimes）
- [ ] 學術或醫學網站（如 PubMed、NEJM）
- [ ] 樣式複雜的網站（如 GitHub、Medium）
- [ ] 含 iframe 的頁面
- [ ] **Trigger**：沒按修飾鍵的選取不觸發；雙擊只觸發一次；按住 Option 雙擊連結文字不會下載、不會跳頁
- [ ] **Trigger 設定**：切換成 Shift、Cmd、無，以及只勾選雙擊或只勾選拖曳
- [ ] 右鍵選單與快捷鍵
- [ ] **Excluded Site**：網域本身與子網域都完全沒有反應；修改清單後立即生效
- [ ] 變化形單字：`ran`、`children`、`better`、`studies`
- [ ] 多個候選原形：`leaves`、`saw`
- [ ] 片語與縮寫：`take off`、`don't`、`e.g.`
- [ ] 專有名詞與醫學術語：`hypertension`、`metformin`
- [ ] 中文輸出皆為繁體台灣用語（例如「軟體」而非「软件」）
- [ ] 長段落選取：超過 3,000 字元時截斷並顯示提示
- [ ] 翻譯備援：讓 Google 端點失敗時，自動改用 DeepL 並標示來源
- [ ] 斷網時：ECDICT 仍可離線查詢；Free Dictionary 區塊安靜省略
- [ ] PDF：線上 PDF 與本機 PDF 都能在內建檢視器中觸發 Lookup
- [ ] 列入筆記：Notes System 未設定或斷線時，Note 留在佇列；恢復後自動送出並從佇列刪除

---

## 10. 參考資源

- Chrome Extensions 官方文件（Manifest V3）：https://developer.chrome.com/docs/extensions
- `chrome.scripting.registerContentScripts`：https://developer.chrome.com/docs/extensions/reference/api/scripting
- ECDICT 開源英漢詞庫：https://github.com/skywind3000/ECDICT
- OpenCC（簡繁轉換）：https://github.com/BYVoid/OpenCC
- Free Dictionary API：https://dictionaryapi.dev
- DeepL API：https://www.deepl.com/pro-api
- Anthropic API（Claude）：https://docs.anthropic.com
- PDF.js：https://mozilla.github.io/pdf.js/
- Merriam-Webster Developer Center：https://dictionaryapi.com
- Datamuse API：https://www.datamuse.com/api
- compromise（NLP 函式庫）：https://github.com/spencermountain/compromise
