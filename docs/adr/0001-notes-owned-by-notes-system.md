# 筆記由獨立的 Notes System 擁有，擴充套件只暫存與送出

擴充套件不自己保存生字本：使用者按下「列入筆記」時，擴充套件把 Note（含 Context 與 Snapshot）寫成本地的 Pending Note，再透過 API 送到另外開發的 Notes System，送出成功才從本地刪除。合併重複單字、瀏覽、複習等學習功能全部屬於 Notes System。這樣做是因為使用者要的是一個能長期累積、跨裝置使用的英文筆記系統，而不是綁在單一瀏覽器裡的清單；擴充套件只是收集入口之一。

## Considered Options

- **生字本存在 `chrome.storage.local`，擴充套件內建瀏覽頁與 CSV 匯出**：原計畫的做法，最簡單，但資料困在單一瀏覽器，之後要搬到 Notes System 還得做匯出與匯入。
- **等 Notes System 完成才做收錄功能**：會延後擴充套件的使用時間，也浪費這段期間能累積的筆記。

## Consequences

- 擴充套件與 Notes System 之間只靠 Note 的資料格式相連（`id`、`schemaVersion`、`kind`、`text`、`lemma`、`context`、`url`、`pageTitle`、`capturedAt`、`snapshot`），修改這個格式需要兩邊一起改；不相容的修改要把 `schemaVersion` 加一。
- 「送出成功才刪除」代表同一筆 Note 可能被送出不只一次（POST 成功但回應遺失時）。因此每筆 Note 帶有擴充套件產生的 `id`，Notes System 收到已存在的 `id` 時必須回報成功且不新增第二筆。
- 擴充套件不判斷重複，同一個字收錄多次就送出多筆 Note（各有不同的 `id`），由 Notes System 依 `lemma` 合併。
- 收錄功能不必等 Notes System 完成：開發順序上排在字典模式之後、體驗優化之前，這段期間的 Note 留在本地佇列。
- 原計畫的生字本頁面（`vocab/`）與 CSV 匯出不再屬於擴充套件。
