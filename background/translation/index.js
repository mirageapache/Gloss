// 翻譯的入口。目前只有一個 Translation Source（Google）；
// 有順序的來源清單與依序備援在階段 4 加入。

import { toTaiwanUsage } from '../tw-usage.js';
import { translate as translateWithGoogle } from './google-gtx.js';

const TARGET_LANG = 'zh-TW';

// 回傳 { text, source }。不論來自哪個 Translation Source，譯文都先套用台灣用語對照表。
// 失敗時丟出例外。
export async function translateToTaiwanChinese(text) {
  const translated = await translateWithGoogle(text, TARGET_LANG);
  return { text: await toTaiwanUsage(translated), source: 'google' };
}
