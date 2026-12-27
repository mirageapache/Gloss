# 發音錄音由 background 下載、用 Web Audio 播放，檔案取自 Wikimedia Commons

發音按鈕優先播放真人錄音，沒有或失敗才用語音合成。原本計畫由 content script 直接播放 Free Dictionary 回應裡的音檔網址；改成：`enrich` 回應只帶錄音的出處，使用者按下按鈕時 content script 才送 `pronunciation` 訊息，由 background（`background/pronunciation.js`）下載後把音檔內容（base64）傳回來，content script 用 Web Audio（`AudioContext.decodeAudioData`）解碼播放。檔案先向 Wikimedia Commons 取得，Free Dictionary 自己的音檔網址只當備援。

原因有三個：

- **Free Dictionary 的音檔網址壞了**。2026 年 12 月實測，API 回應裡的 `https://api.dictionaryapi.dev/media/pronunciations/…` 全部回應 404（在 Chrome 裡直接開也是）。API 同時註明每段錄音出自 Commons 的哪個檔案頁面（`sourceUrl` 的 `curid`），向 Commons 的 API 查得到檔案網址，檔案也下載得到。
- **網頁的內容安全政策**。在網頁裡用網址載入媒體會被 `media-src` 擋掉（例如 GitHub）；已經在記憶體裡的音檔內容不受這條政策管，所以用 Web Audio 播放在這些網站上也有錄音。
- **不洩漏使用者在看哪個網站**。從網頁發出的請求會帶上網頁的來源（Referer）；由 background 下載就不會，也符合「所有網路請求都在 background」的原則。

## Considered Options

- **content script 用 `<audio>` 播放音檔網址（原計畫）**：最簡單，但目前的網址全部失效；就算恢復，嚴格的內容安全政策下還是只能退回語音合成，請求也會帶上網頁的來源。
- **offscreen document 播放**（原計畫列的後續方案）：能避開內容安全政策，但要多一個 `offscreen` 權限與一份頁面，還要管理它的生命週期；Web Audio 不需要這些。
- **`enrich` 時就把錄音一起下載回來**：按下去立刻有聲音，但大部分的 Lookup 不會按發音，每次都多下載一個檔案（兩個候選 Lemma 就是兩個）。
- **只用語音合成**：不必多連一個服務，但同形異音字與專有名詞的發音不可靠，也沒有真人發音。

## Consequences

- 多了一個會收到資料的服務：按下發音按鈕、而且該詞條有錄音時，Wikimedia Commons 會收到「要哪個檔案」的請求（看得出是哪個字）。不按就不送；Excluded Site 上兩層防護照舊。沒有 Context、沒有網址。
- 第一次按下要等下載（一個字約 5～50 KB，兩個請求），期間按鈕先顯示成作用中；解碼好的錄音留在小視窗裡，同一個小視窗再按一次不必重新下載。
- `pronunciation` 訊息只接受這兩個出處（Commons 的檔案頁面編號、Free Dictionary 的音檔網址），background 不會因為訊息內容去連別的主機：網址用解析後的主機與路徑比對，請求不跟著轉址走（`redirect: 'error'`）；Commons 回應的檔案網址也必須在 `upload.wikimedia.org`、類型是音檔、不超過 1 MB。
- 下載有 4 秒的期限，兩個出處共用。使用者按下按鈕後在等聲音，連線卡住時不能讓每個請求各自等到逾時。
- 錄音不一定是美式發音：先挑有註明 Commons 出處的，其中有美式的優先用，否則用英式或澳洲的；語音合成固定是 `en-US`，所以同一個小視窗裡兩個詞條的口音可能不同。
- 每段錄音的授權各自不同（多半是 CC BY-SA），Free Dictionary 的回應裡有註明；目前只在來源標示寫「Free Dictionary」，沒有逐筆標示錄音的作者。個人使用可以接受，要散布這個擴充套件時得補上。
- Free Dictionary 的音檔網址恢復後不必改程式：Commons 失敗時本來就會試它。
