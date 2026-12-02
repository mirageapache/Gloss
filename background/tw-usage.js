// 台灣用語轉換：依對照表由左到右做最長比對替換（dev_plan §3.3、ADR 0002）。
// 對照表 data/tw-phrases.json 是人工維護的，只收沒有歧義的詞條。
// key 與 value 相同的詞條是保護用的：整串原樣保留，避免裡面較短的 key 被替換
// （例如「海內存知己」保護裡面的「內存」）。

import phrases from '../data/tw-phrases.json' with { type: 'json' };

// 回傳一個轉換函式：在每個位置找最長的 key 替換，找不到就原樣保留一個字元。
// scripts/build-ecdict.py 是 Python，無法共用這段程式，要照這個規則另外實作一次。
export function createPhraseConverter(table) {
  const entries = new Map(Object.entries(table));
  const maxKeyLength = Math.max(0, ...[...entries.keys()].map((key) => key.length));

  return function convert(text) {
    let result = '';
    let index = 0;
    while (index < text.length) {
      let matchedLength = 0;
      for (let length = Math.min(maxKeyLength, text.length - index); length > 0; length--) {
        const replacement = entries.get(text.slice(index, index + length));
        if (replacement !== undefined) {
          result += replacement;
          matchedLength = length;
          break;
        }
      }
      if (matchedLength === 0) {
        result += text[index];
        matchedLength = 1;
      }
      index += matchedLength;
    }
    return result;
  };
}

export const toTaiwanUsage = createPhraseConverter(phrases);
