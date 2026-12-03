// Options 頁面：目前只有 Excluded Site 清單。

import { loadExcludedSites, parseExcludedSites, saveExcludedSites } from '../background/excluded.js';

const textarea = document.getElementById('excluded-sites');
const saveButton = document.getElementById('save');
const status = document.getElementById('status');
const invalidBox = document.getElementById('invalid-box');
const invalidList = document.getElementById('invalid');

// 說明文字的 ID 寫在 HTML 裡；錯誤說明顯示時才另外加上。
const baseDescribedBy = textarea.getAttribute('aria-describedby');
// 最後一次儲存（或載入）的清單內容，用來判斷有沒有尚未儲存的變更。
let savedText = '';

// state：'saved'、'error'、'dirty' 或空字串
function showStatus(message, state = '') {
  status.textContent = message;
  status.dataset.state = state;
}

// 標出無效的行。錯誤說明只在顯示時才列進 aria-describedby，否則螢幕閱讀器會念出隱藏的內容。
function showInvalidLines(lines) {
  invalidList.replaceChildren(
    ...lines.map((line) => {
      const item = document.createElement('li');
      item.textContent = line;
      return item;
    }),
  );
  const hasInvalid = lines.length > 0;
  invalidBox.hidden = !hasInvalid;
  textarea.setAttribute('aria-invalid', String(hasInvalid));
  textarea.setAttribute('aria-describedby', hasInvalid ? `${baseDescribedBy} invalid-box` : baseDescribedBy);
}

async function save() {
  const { sites, invalid } = parseExcludedSites(textarea.value);
  showInvalidLines(invalid);
  if (invalid.length > 0) {
    // 有任何一行無法辨識就整份不儲存：悄悄略過一筆，使用者會以為那個網站已經被排除。
    showStatus('尚未儲存：請修正下方列出的幾行後再儲存。', 'error');
    textarea.focus();
    return;
  }
  await saveExcludedSites(sites);
  savedText = sites.join('\n');
  textarea.value = savedText;
  showStatus(`已儲存，共 ${sites.length} 筆。`, 'saved');
}

savedText = (await loadExcludedSites()).join('\n');
textarea.value = savedText;
document.getElementById('version').textContent = `Gloss ${chrome.runtime.getManifest().version}`;

textarea.addEventListener('input', () => {
  const dirty = textarea.value !== savedText;
  const message = dirty ? '有尚未儲存的變更。' : '';
  // 內容沒變就不重寫：status 是 live region，重寫會讓螢幕閱讀器每打一個字就念一次。
  if (status.textContent !== message) showStatus(message, dirty ? 'dirty' : '');
});
saveButton.addEventListener('click', () => {
  save().catch((error) => {
    console.error('[Gloss] 儲存 Excluded Site 清單失敗', error);
    showStatus('儲存失敗，請再試一次。', 'error');
  });
});
