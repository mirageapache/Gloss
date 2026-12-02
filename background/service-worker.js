// Background service worker：content script 動態註冊。
// service worker 隨時會被回收，這裡不保存任何需要跨事件存活的狀態。

import { EXCLUDED_SITES_KEY, loadExcludedSites, toExcludeMatches } from './excluded.js';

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
