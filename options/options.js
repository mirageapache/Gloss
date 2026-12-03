// Options 頁面：目前只有 Excluded Site 清單。
// 新增與移除都立即寫入 chrome.storage.local；service worker 監聽這個值，重新註冊 content script。

import {
  EXCLUDED_SITES_KEY,
  isIpv4,
  loadExcludedSites,
  parseExcludedSites,
  saveExcludedSites,
} from '../background/excluded.js';

const form = document.getElementById('add-form');
const input = document.getElementById('new-site');
const addError = document.getElementById('add-error');
const list = document.getElementById('site-list');
const empty = document.getElementById('empty');
const count = document.getElementById('count');
const status = document.getElementById('status');
const undoButton = document.getElementById('undo');

// 說明文字的 ID 寫在 HTML 裡；錯誤訊息顯示時才另外加上。
const baseDescribedBy = input.getAttribute('aria-describedby');

// 最近一次變更的復原方式：change 傳入目前清單、回傳復原後的清單（不用變動時回傳 null），
// focusSite 是復原後要把焦點放上去的那一筆。沒有可以復原的變更時是 null。
let pendingUndo = null;

// 目前畫面上的清單與正在儲存的清單。自己儲存時 storage.onChanged 會在 set() 完成前就觸發，
// 這兩份都要略過，否則清單會先被重畫一次，焦點跑到輸入框。
let renderedKey = '';
const savingKeys = new Set();

// 變更依序執行：每次都先讀最新的清單再寫回，連點好幾個 X 也不會互相蓋掉。
let queue = Promise.resolve();
function update(change) {
  const run = queue.then(async () => {
    const next = change(await loadExcludedSites());
    if (!next) return next;
    const key = JSON.stringify(next);
    savingKeys.add(key);
    try {
      await saveExcludedSites(next);
    } finally {
      savingKeys.delete(key);
    }
    return next;
  });
  queue = run.catch(() => {});
  return run;
}

const X_ICON =
  '<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>';

function removeButtonFor(site) {
  return [...list.querySelectorAll('.remove')].find((button) => button.dataset.site === site);
}

// 重畫清單。focusSite 指定重畫後焦點要放在哪一筆的 X 上；沒指定時，焦點原本在哪一筆就放回哪一筆，
// 那一筆不見了（例如在另一個分頁被移除）就回到輸入框。
function render(sites, focusSite) {
  const focusedSite = list.contains(document.activeElement) ? document.activeElement.dataset.site : null;
  list.replaceChildren(
    ...sites.map((site) => {
      const item = document.createElement('li');

      const name = document.createElement('span');
      name.className = 'site';
      name.textContent = site;

      const kind = document.createElement('span');
      kind.className = 'kind';
      kind.textContent = isIpv4(site) ? 'IP 位址' : '網域（含子網域）';

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'remove';
      remove.dataset.site = site;
      remove.setAttribute('aria-label', `移除 ${site}`);
      remove.title = '移除';
      remove.innerHTML = X_ICON;

      item.append(name, kind, remove);
      return item;
    }),
  );
  list.hidden = sites.length === 0;
  empty.hidden = sites.length > 0;
  count.textContent = String(sites.length);
  renderedKey = JSON.stringify(sites);

  const target = focusSite ?? focusedSite;
  if (target) (removeButtonFor(target) ?? input).focus();
}

// state：'saved'、'error' 或空字串。undo 為 true 時一併顯示「復原」按鈕。
function showStatus(message, state = '', { undo = false } = {}) {
  status.textContent = message;
  status.dataset.state = state;
  undoButton.hidden = !undo;
  if (!undo) pendingUndo = null;
}

// 錯誤訊息放在 role="alert" 裡。先清空、稍後再填入：同一個錯誤連續出現時，螢幕閱讀器才會再念一次
// （按 Enter 送出時焦點一直在輸入框上，只改 aria-describedby 不會被念出來）。
let errorTimer;
function showFieldError(message) {
  clearTimeout(errorTimer);
  addError.textContent = '';
  input.setAttribute('aria-invalid', String(Boolean(message)));
  input.setAttribute('aria-describedby', message ? `add-error ${baseDescribedBy}` : baseDescribedBy);
  if (message) errorTimer = setTimeout(() => { addError.textContent = message; }, 100);
}

function joinSites(sites) {
  return sites.join('、');
}

function reportFailure(error) {
  console.error('[Gloss] 儲存 Excluded Site 清單失敗', error);
  showStatus('儲存失敗，請再試一次。', 'error');
}

async function addSites() {
  const text = input.value;
  const { sites: entered, invalid } = parseExcludedSites(text);
  if (invalid.length > 0) {
    // 只要有一筆無法辨識就整批不加：悄悄略過一筆，使用者會以為那個網站已經被排除。
    showFieldError(`無法辨識：${joinSites(invalid)}。請輸入網域或 IPv4 位址，這次沒有加入任何網站。`);
    input.focus();
    return;
  }
  if (entered.length === 0) {
    showFieldError('請輸入網域或 IPv4 位址。');
    input.focus();
    return;
  }
  showFieldError('');

  // 先清空輸入框再儲存：儲存完成前又按一次 Enter，不會把同樣的內容再送一次。
  input.value = '';
  let added = [];
  let existing = [];
  let next;
  try {
    next = await update((sites) => {
      added = entered.filter((site) => !sites.includes(site));
      existing = entered.filter((site) => sites.includes(site));
      return added.length > 0 ? [...sites, ...added] : null;
    });
  } catch (error) {
    if (!input.value) input.value = text;
    throw error;
  }
  if (next) render(next);
  input.focus();

  const parts = [];
  if (added.length > 0) parts.push(`已加入 ${joinSites(added)}。`);
  if (existing.length > 0) parts.push(`${joinSites(existing)} 已經在清單裡。`);
  if (added.length > 0) {
    const undone = added;
    pendingUndo = {
      change: (sites) => (sites.some((site) => undone.includes(site)) ? sites.filter((site) => !undone.includes(site)) : null),
      focusSite: null,
    };
    showStatus(parts.join(''), 'saved', { undo: true });
  } else {
    showStatus(parts.join(''));
  }
}

async function removeSite(site) {
  let index = -1;
  const next = await update((sites) => {
    index = sites.indexOf(site);
    return index === -1 ? null : sites.filter((s) => s !== site);
  });
  if (!next) {
    // 已經被其他分頁移除了
    render(await loadExcludedSites());
    return;
  }

  // 焦點移到同一位置的下一筆（沒有就上一筆），清單空了就回到輸入框。
  const focusSite = next[index] ?? next[index - 1];
  render(next, focusSite);
  if (!focusSite) input.focus();

  pendingUndo = {
    change: (current) => {
      if (current.includes(site)) return null;
      const restored = [...current];
      restored.splice(Math.min(index, restored.length), 0, site);
      return restored;
    },
    focusSite: site,
  };
  showStatus(`已移除 ${site}。`, 'saved', { undo: true });
}

async function undo() {
  const pending = pendingUndo;
  if (!pending) return;
  const next = await update(pending.change);
  if (next) {
    render(next, pending.focusSite);
    showStatus('已復原。', 'saved');
  } else {
    // 其他分頁已經改回去了
    showStatus('清單已經是復原後的樣子，沒有變動。');
  }
  if (!list.contains(document.activeElement)) input.focus();
}

render(await loadExcludedSites());
document.getElementById('version').textContent = `Gloss ${chrome.runtime.getManifest().version}`;

// 其他 Options 分頁改了清單時同步顯示；自己儲存的清單由呼叫的地方重畫。
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !(EXCLUDED_SITES_KEY in changes)) return;
  const value = changes[EXCLUDED_SITES_KEY].newValue;
  const sites = Array.isArray(value) ? value : [];
  const key = JSON.stringify(sites);
  if (key !== renderedKey && !savingKeys.has(key)) render(sites);
});

form.addEventListener('submit', (event) => {
  event.preventDefault();
  addSites().catch(reportFailure);
});
input.addEventListener('input', () => {
  if (input.getAttribute('aria-invalid') === 'true') showFieldError('');
});
list.addEventListener('click', (event) => {
  const button = event.target.closest('.remove');
  if (button) removeSite(button.dataset.site).catch(reportFailure);
});
undoButton.addEventListener('click', () => {
  undo().catch(reportFailure);
});
