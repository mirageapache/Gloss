// Lookup 分類與字典查詢用的寫法（dev_plan.md 4.2）。只看選取的文字，不看觸發方式。
// 傳進來的文字已經過 normalizeSelection（去掉看不見的字元、連續空白合併成一個空格），並確認含有英文字母。

const PHRASE_MAX_WORDS = 4;

// 含有字母或數字才算一個字；單獨的破折號、引號等標點不算。
const HAS_WORD_CHARACTER = /[\p{L}\p{N}]/u;

// 回傳 'word'（1 個字）、'phrase'（2～4 個字）或 'passage'（5 個字以上）。
export function classifyLookup(selection) {
  const count = selection.split(' ').filter((token) => HAS_WORD_CHARACTER.test(token)).length;
  if (count <= 1) return 'word';
  if (count <= PHRASE_MAX_WORDS) return 'phrase';
  return 'passage';
}

// 只去掉包在外面的引號、括號與句讀（連同它們和字之間的空白，例如「— hello —」），
// 不去掉其他符號：C++、C#、.NET、-ing 的符號是字的一部分。
// 結尾的句點另外處理（e.g.、U.S. 這類縮寫本身就帶句點）。
const LEADING_PUNCTUATION = /^[\s'"“”«»‹›「『(\[{<¿¡—–]+/u;
const TRAILING_PUNCTUATION = /[\s'"“”«»‹›」』)\]}>,;:!?…—–]+$/u;

// Word 與 Phrase 查字典時依序嘗試的寫法（dev_plan.md 4.2）：
// 去掉結尾句點 → 原樣 → 全部轉小寫 → 去掉所有格的 's（doctor's）。
// 結尾的句點多半是句號，先試去掉的寫法，句尾的 in.、No. 才不會查到 in.（英寸）、No.（號碼）這類縮寫詞條；
// 字中間也有句點的縮寫（e.g.、U.S.）結尾的句點是字的一部分，先試原樣。
// 彎引號與修飾字母的撇號（don’t、donʼt）先換成 ECDICT 用的直撇號。沒有字母或數字時回傳空陣列。
export function dictionaryQueryForms(text) {
  const stripped = text
    .replace(/[‘’ʼ]/g, "'")
    .replace(LEADING_PUNCTUATION, '')
    .replace(TRAILING_PUNCTUATION, '');
  if (!HAS_WORD_CHARACTER.test(stripped)) return [];
  const withoutPeriod = stripped.replace(/\.+$/, '');
  const ordered = withoutPeriod.includes('.') ? [stripped, withoutPeriod] : [withoutPeriod, stripped];
  const forms = [...ordered, ...ordered.map((form) => form.toLowerCase())];
  if (/.'s$/i.test(withoutPeriod)) {
    const base = withoutPeriod.slice(0, -2);
    forms.push(base, base.toLowerCase());
  }
  return [...new Set(forms)];
}
