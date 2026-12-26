# 轉換好的 ECDICT 詞庫放進 repo

`build-ecdict.py` 把 ECDICT 轉成繁體、套用台灣用語、切成分片，輸出到 `data/ecdict/`。這些產生出來的檔案直接放進 git repo：clone 下來、在 `chrome://extensions` 載入未封裝項目就能使用字典功能，macOS 與 Windows 都不需要另外安裝 Python、OpenCC，也不用下載 ECDICT 原始檔。

## Considered Options

- **不放進 repo，每台電腦自己產生**：repo 保持精簡，但每台要用的電腦都要先準備 Python 環境、下載 ECDICT 原始檔並執行腳本，字典功能才會有資料；沒有產生時，設定頁無法匯入詞庫，單字一律退回翻譯。
- **Git LFS**：repo 本身不變大，但 clone 的電腦要先安裝 LFS，沒裝時拿到的是指標檔，匯入會失敗；免費額度的儲存與流量也有限。
- **放在 GitHub Release 的附件**：repo 不變大，但要多寫下載、驗證與版本對應的流程，對個人使用的擴充功能來說太複雜。

## Consequences

- repo 會變大，之後每次重新產生詞庫，git 歷史會再增加同樣的大小。實際大小由 `build-ecdict.py` 印出；超過約 60 MB 時先依 dev_plan.md 3.1 討論是否篩選詞條。詞庫只在修改轉換規則或 `tw-phrases.json` 時才需要重新產生，頻率很低。
- `data/ecdict/` 是產生的檔案，不手動編輯；要修改內容就改 `build-ecdict.py` 或 `tw-phrases.json` 後重新產生。`.gitattributes` 把它標成二進位（`-text -diff`），git 不轉換換行、不顯示差異。
- ECDICT 是 MIT 授權，repo 要附上它的授權聲明。
- 單元測試不解析 ECDICT 分片（每片數 MB），只檢查 `index.json`（見 `tests/invariants.test.mjs`）。
