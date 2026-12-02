// Options 頁面：目前只有 Excluded Site 清單。

import { loadExcludedSites, parseExcludedSites, saveExcludedSites } from '../background/excluded.js';

const textarea = document.getElementById('excluded-sites');
const saveButton = document.getElementById('save');
const status = document.getElementById('status');
const invalidList = document.getElementById('invalid');

function showStatus(message, isError = false) {
  status.textContent = message;
  status.classList.toggle('error', isError);
}

function showInvalidLines(lines) {
  invalidList.replaceChildren(
    ...lines.map((line) => {
      const item = document.createElement('li');
      item.textContent = line;
      return item;
    }),
  );
  invalidList.hidden = lines.length === 0;
}

async function save() {
  const { sites, invalid } = parseExcludedSites(textarea.value);
  showInvalidLines(invalid);
  if (invalid.length > 0) {
    // 有任何一行無法辨識就整份不儲存：悄悄略過一筆，使用者會以為那個網站已經被排除。
    showStatus('尚未儲存：下列幾行不是有效的網域或 IPv4 位址，請修正後再儲存。', true);
    return;
  }
  await saveExcludedSites(sites);
  textarea.value = sites.join('\n');
  showStatus(`已儲存，共 ${sites.length} 筆。`);
}

textarea.value = (await loadExcludedSites()).join('\n');
textarea.addEventListener('input', () => showStatus(''));
saveButton.addEventListener('click', () => {
  save().catch((error) => {
    console.error('[Gloss] 儲存 Excluded Site 清單失敗', error);
    showStatus('儲存失敗，請再試一次。', true);
  });
});
