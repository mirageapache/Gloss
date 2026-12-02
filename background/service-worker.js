// Background service worker：content script 動態註冊、訊息路由。
// service worker 隨時會被回收，這裡不保存任何需要跨事件存活的狀態。

import { EXCLUDED_SITES_KEY, isExcluded, loadExcludedSites, toExcludeMatches } from './excluded.js';
import { handleLookup } from './lookup.js';

const CONTENT_SCRIPT_ID = 'gloss-content';

// 動態註冊會跨瀏覽器工作階段保留，重複註冊同一個 ID 會出錯，
// 所以先查詢：已存在就更新，不存在才註冊。
// Excluded Site 清單轉成 excludeMatches，讓這些網站上根本不注入。
async function applyContentScriptRegistration() {
  const script = {
    id: CONTENT_SCRIPT_ID,
    js: ['content/content.js'],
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

chrome.runtime.onInstalled.addListener(({ reason }) => {
  syncContentScripts();
  if (reason === chrome.runtime.OnInstalledReason.INSTALL) {
    // 剛安裝時清單是空的，開啟 Options 頁面提示使用者先填入 Excluded Site。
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

// 一個訊息只有一個回應。Excluded Site 的第二層防護在這裡：
// 修改清單前就開著的分頁仍留有 content script，所以每個訊息都要再檢查
// 來源 frame、所在分頁，以及兩者之間的每一層 frame（Excluded Site 的頁面可能內嵌別的網站）。
async function respondToLookup(message, sender) {
  try {
    if (await isExcluded(sender.url, sender.tab?.url, ...ancestorOriginsOf(message))) {
      return { ok: false, error: 'excluded' };
    }
    return await handleLookup(message);
  } catch (error) {
    console.error('[Gloss] 處理 Lookup 失敗', error);
    return { ok: false, error: 'internal' };
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'lookup') return false;
  respondToLookup(message, sender).then(sendResponse);
  return true; // 非同步回應
});
