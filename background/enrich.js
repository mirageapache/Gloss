// 處理 enrich 訊息：小視窗已經顯示 ECDICT 的詞條之後，向 Free Dictionary 取得補充內容（dev_plan.md 4.4）。
// 補充內容可有可無：查不到或失敗時該詞條回空值，小視窗維持原狀。

import { classifyLookup } from './classify.js';
import { fetchEnrichment } from './free-dictionary.js';
import { hasEnglishLetter, normalizeSelection } from './lookup.js';

// 一次 Lookup 最多顯示 2 個候選 Lemma（dev_plan.md 4.3）。
export const MAX_ENRICH_WORDS = 2;

// 只有 Word 與 Phrase 會送到 Free Dictionary（dev_plan.md 第 7 節的隱私對策）。
// content script 送來的是 lookup 回應裡各詞條的 Lemma；這裡再確認一次，Passage 無論如何都不送出去。
function validWords(words) {
  if (!Array.isArray(words) || words.length === 0 || words.length > MAX_ENRICH_WORDS) return null;
  const normalized = words.map(normalizeSelection);
  const valid = normalized.every((word) => hasEnglishLetter(word) && classifyLookup(word) !== 'passage');
  return valid ? normalized : null;
}

// enrich 訊息：{ type: 'enrich', requestId, words: [Lemma, …] }，words 依小視窗裡詞條的順序。
// 回應：
//   { ok: true, enrichments: [補充內容 | null, …] }  順序與 words 相同；內容的欄位見 free-dictionary.js 的 parseFreeDictionary
//   { ok: false, error: 'invalid' }                  words 不是 1～2 個 Word 或 Phrase
//   'excluded'、'internal' 由 service-worker.js 回應（同 lookup）。
// dependencies 只給測試替換用。
export async function handleEnrich(message, dependencies = { fetchEnrichment }) {
  const words = validWords(message.words);
  if (!words) {
    return { ok: false, error: 'invalid' };
  }
  const enrichments = await Promise.all(
    words.map((word) =>
      dependencies.fetchEnrichment(word).catch((error) => {
        console.warn('[Gloss] 查詢 Free Dictionary 失敗', error);
        return null;
      }),
    ),
  );
  return { ok: true, enrichments };
}
