// Options 頁面的「字典詞庫」卡片：開啟頁面就自動匯入（或接著上次的進度），顯示進度。

import { IMPORT_PROGRESS_KEY } from '../background/ecdict-db.js';
import { importDictionary } from './ecdict-import.js';

const progress = document.getElementById('dictionary-progress');
const count = document.getElementById('dictionary-count');
const status = document.getElementById('dictionary-status');
const retryButton = document.getElementById('dictionary-retry');

const IMPORTING = '正在匯入詞庫，可以先關閉這個頁面，下次開啟時會接著匯入。';
const FALLBACK = '匯入完成前，單字與片語會改用翻譯。';

function showProgress(done, total) {
  progress.max = total;
  progress.value = done;
  count.textContent = `${done}／${total}`;
}

// status 是 live region：只在開始、完成、失敗時更新，每一步的進度只顯示在進度條旁，不念出來。
function showStatus(message, state = '') {
  if (status.textContent === message && status.dataset.state === state) return;
  status.textContent = message;
  status.dataset.state = state;
}

function failureMessage(error) {
  if (error?.name === 'QuotaExceededError') {
    return `磁碟空間不足，無法匯入詞庫。清出空間後再試一次。${FALLBACK}`;
  }
  return `匯入詞庫失敗，請再試一次。${FALLBACK}`;
}

async function run() {
  retryButton.hidden = true;
  try {
    const index = await importDictionary({
      onProgress: ({ done, total }) => {
        showProgress(done, total);
        if (done < total) showStatus(IMPORTING);
      },
    });
    showStatus(`詞庫已就緒，共 ${index.entryCount.toLocaleString('zh-TW')} 筆。`, 'saved');
  } catch (error) {
    console.error('[Gloss] 匯入詞庫失敗', error);
    showStatus(failureMessage(error), 'error');
    retryButton.hidden = false;
  }
}

// 另一個 Options 分頁正在匯入時，這個分頁在等鎖，進度從 storage 的變化得知。
chrome.storage.onChanged.addListener((changes, area) => {
  const latest = changes[IMPORT_PROGRESS_KEY]?.newValue;
  if (area !== 'local' || !latest) return;
  showProgress(latest.stepsDone, latest.total);
  if (latest.stepsDone < latest.total) showStatus(IMPORTING);
});

retryButton.addEventListener('click', () => {
  // 按鈕會在匯入時隱藏；焦點先移到狀態文字，鍵盤與螢幕報讀器使用者才不會失去位置。
  status.focus();
  run();
});
run();
