# Gloss（隨註）

個人用的 Chrome 擴充套件：在瀏覽英文網頁時，對使用者主動觸發的文字提供繁體中文（台灣用語）的字典資訊或翻譯，並可把內容送進另一個獨立的英文筆記系統。

## Language

### 查詢

**Trigger（觸發）**:
使用者設定的、會開始一次 Lookup 的操作；預設是按住修飾鍵（Alt／Option）的同時雙擊或拖曳選取文字。不符合 Trigger 的一般選取（例如只是要複製文字）不會產生 Lookup。
_Avoid_: 選取即翻譯、自動觸發

**Lookup（查詢）**:
由一次 Trigger 產生、針對一段被選取文字的查詢；它的種類只由文字內容決定，與觸發手勢無關。
_Avoid_: 翻譯請求、搜尋

**Word（單字）**:
內容為單一英文字的 Lookup，先還原成 Lemma 再查字典。
_Avoid_: 詞、term

**Phrase（片語）**:
內容為 2～4 個字的 Lookup，先以整串查字典，查不到才翻譯。
_Avoid_: 詞組、慣用語

**Passage（段落）**:
不屬於 Word 或 Phrase 的 Lookup，一律直接翻譯。
_Avoid_: 句子、sentence、長文

**Lemma（原形）**:
一個字在字典中的詞條形式，例如 `prescribed` 的 Lemma 是 `prescribe`。一個字可能有多個候選 Lemma（`leaves` → leaf、leave）。
_Avoid_: 詞根、root、base word

**Context（語境）**:
被選取文字在網頁上所在的那一句；Passage 的 Context 就是它自己。
_Avoid_: 原句、例句、surrounding text

**Translation Source（翻譯來源）**:
提供 Passage（及查不到字典的 Phrase）譯文的外部服務；使用者設定一份有順序的清單，前一個失敗就改用下一個。
_Avoid_: 翻譯引擎、provider、translator

### 隱私

**Excluded Site（排除網站）**:
使用者指定的網域（含其所有子網域）；擴充套件在這些網域上完全停用，連本地查詢也不做，避免敏感內容（例如院內系統）離開頁面。
_Avoid_: 黑名單、blocklist

### 筆記

**Notes System（英文筆記系統）**:
與擴充套件分開開發的獨立系統，負責保存並呈現使用者收錄的單字與段落，供後續學習使用。
_Avoid_: 生字本、vocab book、單字本

**Note（筆記）**:
使用者從 Lookup 結果中按下收錄後，送進 Notes System 的一筆內容。每按一次就是一筆獨立的 Note，同一個字收錄多次時由 Notes System 負責合併。
_Avoid_: 收藏、bookmark、生字

**Snapshot（快照）**:
Note 中保存的、收錄當下彈窗顯示的查詢結果（中文釋義、音標、詞性或譯文）。
_Avoid_: 快取、cache、查詢結果

**Pending Note（待送筆記）**:
已經在擴充套件本地保存、但尚未被 Notes System 成功接收的 Note。
_Avoid_: 草稿、離線筆記、queue item
