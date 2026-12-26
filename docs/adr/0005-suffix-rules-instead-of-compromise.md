# 詞形還原的備援用字尾規則，不用 compromise

Word 先查建置時算好的候選 Lemma 表（`lemmas.json`，由 ECDICT 的 `exchange` 欄位與 `lemma.en.txt` 建立）。表裡沒有、ECDICT 也沒有原字時，原本計畫用 `compromise` 函式庫猜原形；改成在 `background/lemmatizer.js` 用幾條字尾規則（`-s`、`-es`、`-ies` → `-y`、`-ed`、`-d`、`-ing`、重複子音），而且**只採用 ECDICT 裡真的有的原形**，猜錯的寫法查不到詞條就自然被略過。

## Considered Options

- **compromise（原計畫）**：約 340 KB。MV3 的 service worker 不能動態 `import()`，只能在 worker 啟動時就載入；在 Node 實測載入約 300 ms，worker 每次被回收後的第一個 Lookup（包含翻譯）都要多等這段時間。拿約 6.7 萬字的英文技術文件實測，候選 Lemma 表已經涵蓋約 92% 的字；compromise 多救回的，扣掉所有格（查詢時本來就會去掉 `'s`）之後只剩十幾種（`accessors`、`lowercased`、`timestamps`、`regexes`…），而且會把縮寫猜錯（`dont` → do、`wasnt` → is）。
- **都不做**：最簡單，但上面那些規則變化的字會改用翻譯。

## Consequences

- 字尾規則救回的字和 compromise 大致相同，不增加載入時間，也不需要放第三方程式碼進 repo。
- 只處理規則變化；不規則變化（`went`、`mice`）靠候選 Lemma 表，表裡沒有就改用翻譯。
- 用字尾規則猜到的原形，回應裡標記 `guessed: true`，彈窗註明「依字尾推測的原形」。
