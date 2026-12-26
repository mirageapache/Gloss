// 把 ECDICT 詞庫分批匯入 IndexedDB（dev_plan.md 3.1）。在 Options 頁面執行，不在 service worker：
// worker 隨時可能被回收，也沒有畫面可以顯示進度。
// 一次匯入一步（一個分片或候選 Lemma 表），進度和這一步的資料在同一個交易裡寫入；
// 頁面中途被關掉，下次開啟從下一步繼續。同一步重新匯入會覆蓋同樣的 key，結果相同。

import {
  CANDIDATES,
  ENTRIES,
  IMPORT_PROGRESS_KEY,
  IMPORT_STATE,
  META,
  fetchDataFile,
  importSteps,
  openDictionary,
  planImport,
  readImportState,
  readIndex,
  transactionDone,
} from '../background/ecdict-db.js';

// 通知其他 Options 分頁目前的進度（它們在等鎖，看不到這裡的 onProgress）。
async function broadcastProgress(progress) {
  await chrome.storage.local.set({ [IMPORT_PROGRESS_KEY]: progress });
}

// 從頭開始：清空資料，同時把進度設為「這個版本做了 0 步」。
async function resetDictionary(db, version) {
  const transaction = db.transaction([ENTRIES, CANDIDATES, META], 'readwrite');
  transaction.objectStore(ENTRIES).clear();
  transaction.objectStore(CANDIDATES).clear();
  transaction.objectStore(META).put({ version, stepsDone: 0 }, IMPORT_STATE);
  await transactionDone(transaction);
}

async function writeStep(db, step, data, state) {
  const transaction = db.transaction([step.store, META], 'readwrite');
  const store = transaction.objectStore(step.store);
  if (step.store === ENTRIES) {
    for (const [word, phonetic, translation, exchange, frequency] of data) {
      store.put({ word, phonetic, translation, exchange, frequency }, word.toLowerCase());
    }
  } else {
    for (const [form, lemmas] of Object.entries(data)) store.put(lemmas, form);
  }
  transaction.objectStore(META).put(state, IMPORT_STATE);
  await transactionDone(transaction);
}

// 匯入到完成為止。onProgress({ done, total }) 在開始時與每完成一步時呼叫。
// 多個 Options 分頁同時開著時，用 Web Locks 確保同一時間只有一個在匯入；
// 等到鎖的分頁會依最新的進度接著做（通常已經完成，直接結束）。
export function importDictionary({ onProgress = () => {} } = {}) {
  return navigator.locks.request('gloss-ecdict-import', async () => {
    const index = await readIndex();
    const steps = importSteps(index);
    const db = await openDictionary();
    try {
      const { startStep, total } = planImport(index, await readImportState(db));
      onProgress({ done: startStep, total });
      if (startStep === 0) {
        await resetDictionary(db, index.version);
        await broadcastProgress({ version: index.version, stepsDone: 0, total });
      }
      for (let i = startStep; i < total; i++) {
        const state = { version: index.version, stepsDone: i + 1 };
        await writeStep(db, steps[i], await fetchDataFile(steps[i].file), state);
        await broadcastProgress({ ...state, total });
        onProgress({ done: i + 1, total });
      }
    } finally {
      db.close();
    }
    return index;
  });
}
