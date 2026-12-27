// Background service worker：content script 動態註冊、訊息路由。
// service worker 隨時會被回收，這裡不保存任何需要跨事件存活的狀態。

import { EXCLUDED_SITES_KEY, isExcluded, loadExcludedSites, toExcludeMatches } from './excluded.js';
import { handleLookup } from './lookup.js';
import { handleEnrich } from './enrich.js';
import { handlePronunciation } from './pronunciation.js';
import { isDictionaryReady } from './ecdict-db.js';

const CONTENT_SCRIPT_ID = 'gloss-content';

// 動態註冊會跨瀏覽器工作階段保留，重複註冊同一個 ID 會出錯，
// 所以先查詢：已存在就更新，不存在才註冊。
// Excluded Site 清單轉成 excludeMatches，讓這些網站上根本不注入。
async function applyContentScriptRegistration() {
  const script = {
    id: CONTENT_SCRIPT_ID,
    // 一般腳本，依序載入，共用同一個全域範圍。
    js: ['shared/anchor-tokens.js', 'content/popup-ui.js', 'content/content.js'],
    matches: ['<all_urls>'],
    // 清單清空時也要明確傳空陣列，否則更新時會保留舊的排除規則。
    excludeMatches: toExcludeMatches(await loadExcludedSites()),
    allFrames: true,
    runAt: 'document_idle',
  };
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [CONTENT_SCRIPT_ID] });
  if (existing.length > 0) {
    await chrome.scripting.updateContentScripts([script]);
  } else {
    await chrome.scripting.registerContentScripts([script]);
  }
}

// 清單連續修改時，用鎖讓每次同步依序執行；每次都重新讀取清單，最後生效的一定是最新的內容。
function syncContentScripts() {
  return navigator.locks
    .request('gloss-content-script-sync', applyContentScriptRegistration)
    .catch((error) => {
      console.error('[Gloss] content script 註冊失敗', error);
    });
}

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  syncContentScripts();
  if (reason === chrome.runtime.OnInstalledReason.INSTALL) {
    // 剛安裝時清單是空的，開啟 Options 頁面提示使用者先填入 Excluded Site；詞庫也在那裡匯入。
    chrome.runtime.openOptionsPage();
  } else if (reason === chrome.runtime.OnInstalledReason.UPDATE && !(await isDictionaryReady().catch(() => true))) {
    // 更新後詞庫版本變了（或上次沒匯入完）：開啟 Options 頁面重新匯入。
    chrome.runtime.openOptionsPage();
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && EXCLUDED_SITES_KEY in changes) {
    syncContentScripts();
  }
});

chrome.action.onClicked.addListener(() => {
  chrome.runtime.openOptionsPage();
});

// content script 回報的上層 frame 來源（location.ancestorOrigins）。
// 沙箱化的 frame 來源是字串 "null"，沒有網域可比對，略過。
function ancestorOriginsOf(message) {
  const origins = Array.isArray(message.ancestorOrigins) ? message.ancestorOrigins : [];
  return origins.filter((origin) => origin !== 'null');
}

// Excluded Site 的第二層防護：修改清單前就開著的分頁仍留有 content script，
// 所以每個訊息都要再檢查來源 frame、所在分頁，以及兩者之間的每一層 frame
// （Excluded Site 的頁面可能內嵌別的網站）。
function isSenderExcluded(message, sender) {
  return isExcluded(sender.url, sender.tab?.url, ...ancestorOriginsOf(message));
}

// 會把資料送出去的訊息一律包在這裡面：先檢查 Excluded Site，命中就直接回應、不呼叫 handler。
function unlessExcluded(handler) {
  return async (message, sender) => {
    if (await isSenderExcluded(message, sender)) {
      return { ok: false, error: 'excluded' };
    }
    return handler(message);
  };
}

// content script 用來確認自己是不是在 Excluded Site 上（清單改變後、iframe 載入時）。
async function respondToIsExcluded(message, sender) {
  return { excluded: await isSenderExcluded(message, sender) };
}

// 新增訊息時，除了 is-excluded 以外都要用 unlessExcluded 包起來（tests/invariants.test.mjs 會檢查）。
const MESSAGE_HANDLERS = {
  lookup: unlessExcluded(handleLookup),
  enrich: unlessExcluded(handleEnrich),
  pronunciation: unlessExcluded(handlePronunciation),
  'is-excluded': respondToIsExcluded,
};

// 一個訊息只有一個回應。處理失敗時也要回應，否則 content script 會一直等。
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const handler = Object.hasOwn(MESSAGE_HANDLERS, message?.type) ? MESSAGE_HANDLERS[message.type] : null;
  if (!handler) return false;
  handler(message, sender)
    .catch((error) => {
      console.error(`[Gloss] 處理 ${message.type} 訊息失敗`, error);
      return { ok: false, error: 'internal' };
    })
    .then(sendResponse);
  return true; // 非同步回應
});
