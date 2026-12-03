# 介面採用 Anchor UI 的設計 token，複製一份到 `shared/anchor-tokens.js`

使用者有自己開發的元件庫 Anchor UI（https://github.com/mirageapache/Anchor_UI），用在自己的各個專案裡，Gloss 的介面也用同一套設計系統。Gloss 不能直接安裝 Anchor UI：沒有打包工具，小視窗必須放在 closed Shadow DOM 裡、樣式寫在程式裡（不能開放 CSS 檔給網頁讀取），Anchor UI 的元件又是 Lit 寫的 Web Component。所以只取設計 token，複製到 `shared/anchor-tokens.js`，元件的外觀依 Anchor UI 對應元件的樣式自己寫。

## Considered Options

- **安裝 `@anchor-ui/core` 並使用它的元件**：需要打包或放進整個 Lit 執行環境；而且 content script 的隔離環境裡 `customElements` 是 `null`，根本無法註冊 Web Component。
- **放進 Anchor UI 編譯好的 `styles.css`**：小視窗不能載入 CSS 檔（見 `content/popup-ui.js` 的說明），而且整份樣式遠超過需要。
- **Gloss 自己定義一套顏色**：與使用者其他專案的外觀不一致。

## Consequences

- `shared/anchor-tokens.js` 是一般腳本，對外只留下 `GlossTokens`。content script 依序載入它、`popup-ui.js`、`content.js`；Options 頁面用 `<script>` 載入，再由 `options/apply-tokens.js` 套到 `:root`。
- token 的名稱與數值和 Anchor UI 相同（字型除外，見下），只收 Gloss 用到的部分，檔案開頭記錄來源 commit。Anchor UI 調整配色時，要手動同步這個檔案。
- 與 Anchor UI 的差異：
  - 深色模式跟著系統設定（`prefers-color-scheme`），不用 `[data-theme="dark"]`。
  - `--font-ui` 補上中文字型；`--font-mono` 補上 Windows 的 Consolas。
  - 小視窗比 popover 元件放大一級（`text-base`、`leading-relaxed`、較大的內距與寬度），因為要閱讀譯文與字典內容。
  - Options 的卡片內距比 card 元件大（24px）、標題用 `text-base`：card 元件是給列表用的小卡片，這裡是整頁的設定區塊。
- 新增介面時用這些 token，外觀比照 Anchor UI 對應的元件（小視窗對應 popover，Options 對應 card、input、primary 按鈕）。
