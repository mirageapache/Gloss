// Background service worker：content script 動態註冊。
// service worker 隨時會被回收，這裡不保存任何需要跨事件存活的狀態。

const CONTENT_SCRIPT_ID = 'gloss-content';

// 動態註冊會跨瀏覽器工作階段保留，重複註冊同一個 ID 會出錯，
// 所以先查詢：已存在就更新，不存在才註冊。
async function applyContentScriptRegistration() {
  const script = {
    id: CONTENT_SCRIPT_ID,
    js: ['content/content.js'],
    matches: ['<all_urls>'],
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

chrome.runtime.onInstalled.addListener(() => {
  applyContentScriptRegistration().catch((error) => {
    console.error('[Gloss] content script 註冊失敗', error);
  });
});
