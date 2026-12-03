// 處理一次 Lookup。階段 1 不分類，所有 Lookup 都直接翻譯；
// Word / Phrase / Passage 的分類與字典查詢在階段 2 加入。

import { translateToTaiwanChinese } from './translation/index.js';

export const PASSAGE_CHAR_LIMIT = 3000;

// 看不見的字元：軟連字號（排版斷字用）、零寬空格與零寬連接符、BOM。網頁與 PDF 常夾帶，
// 不去掉的話，夾著軟連字號的 wellbeing 查不到字典，夾著零寬空格的 take off 會被當成一個字。
const INVISIBLE = /[\u00AD\u200B-\u200D\u2060\uFEFF]/g;

// 去掉看不見的字元，去除前後空白，把連續空白（含換行）合併成一個空格。
export function normalizeSelection(text) {
  return typeof text === 'string' ? text.replace(INVISIBLE, '').replace(/\s+/g, ' ').trim() : '';
}

// 不含任何英文字母的選取不產生 Lookup。
export function hasEnglishLetter(text) {
  return /[A-Za-z]/.test(text);
}

// 截斷到字元上限。不把一個字元（surrogate pair）切成兩半。
export function truncatePassage(text) {
  if (text.length <= PASSAGE_CHAR_LIMIT) {
    return { text, truncated: false };
  }
  let end = PASSAGE_CHAR_LIMIT;
  const lastCodeUnit = text.charCodeAt(end - 1);
  if (lastCodeUnit >= 0xd800 && lastCodeUnit <= 0xdbff) end -= 1;
  return { text: text.slice(0, end), truncated: true };
}

// lookup 訊息的回應：
//   成功 { ok: true, translation: { text, source, truncated } }
//   失敗 { ok: false, error }，error 是下列之一：
//     'no-english'          選取文字不含英文字母
//     'translation-failed'  Translation Source 失敗
//     'excluded'            來源是 Excluded Site（由 service-worker.js 在呼叫這裡之前回應）
//     'internal'            未預期的錯誤（同上，由 service-worker.js 回應）
// content script 對 'no-english' 與 'excluded' 完全沒有反應。
export async function handleLookup(message) {
  const selection = normalizeSelection(message.text);
  if (!hasEnglishLetter(selection)) {
    return { ok: false, error: 'no-english' };
  }

  const { text, truncated } = truncatePassage(selection);
  try {
    const translation = await translateToTaiwanChinese(text);
    return { ok: true, translation: { ...translation, truncated } };
  } catch (error) {
    console.warn('[Gloss] 翻譯失敗', error);
    return { ok: false, error: 'translation-failed' };
  }
}
