// ECDICT 詞庫的 IndexedDB（dev_plan.md 3.1）。Options 頁面匯入，service worker 查詢；兩者是同一個擴充套件來源，共用資料庫。
//
// 物件存放區（entries 與 candidates 的 key 都是小寫的字，比對不分大小寫；建置時已確認沒有只差在大小寫的重複詞條）：
//   entries     { word, phonetic, translation, exchange, frequency }，word 是詞庫裡的原始寫法
//   candidates  [Lemma…]，查詢的字的候選 Lemma，已排序、最多 2 個（dev_plan.md 4.3）
//   meta        'import' → { version, stepsDone }：匯入進度
//
// 進度和每一步的資料在同一個交易裡寫入，資料庫被清掉或交易沒寫進去時，進度也跟著不見，兩者不會不一致。
// version 是 index.json 的內容雜湊；和目前的詞庫版本不同就從頭匯入。
// chrome.storage.local 的 IMPORT_PROGRESS_KEY 只用來通知其他 Options 分頁目前的進度，不作為判斷依據。

export const IMPORT_PROGRESS_KEY = 'ecdictImport';

const DB_NAME = 'gloss-ecdict';
const DB_VERSION = 1;
export const ENTRIES = 'entries';
export const CANDIDATES = 'candidates';
export const META = 'meta';
export const IMPORT_STATE = 'import';

const DATA_DIR = new URL('../data/ecdict/', import.meta.url);

export function openDictionary() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(ENTRIES)) db.createObjectStore(ENTRIES);
      if (!db.objectStoreNames.contains(CANDIDATES)) db.createObjectStore(CANDIDATES);
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META);
    };
    let settled = false;
    request.onsuccess = () => {
      const db = request.result;
      // 已經因為 blocked 放棄了：之後才開成功的連線要關掉，否則會擋住下一次升級。
      if (settled) return db.close();
      settled = true;
      // 之後升級資料庫結構時，讓開著的連線讓路。
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => {
      settled = true;
      reject(request.error);
    };
    request.onblocked = () => {
      settled = true;
      reject(new Error('詞庫資料庫被其他分頁佔用'));
    };
  });
}

export function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    // 請求失敗會讓交易中止，abort 時 transaction.error 才有原因（例如 QuotaExceededError）。
    transaction.onabort = () => reject(transaction.error ?? new DOMException('交易中止', 'AbortError'));
  });
}

export function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// 讀取擴充套件內的詞庫檔案（index.json、分片、lemmas.json）。
export async function fetchDataFile(name) {
  const response = await fetch(new URL(name, DATA_DIR));
  if (!response.ok) throw new Error(`讀取詞庫檔案 ${name} 失敗：HTTP ${response.status}`);
  return response.json();
}

export function readIndex() {
  return fetchDataFile('index.json');
}

export async function readImportState(db) {
  return (await requestResult(db.transaction(META).objectStore(META).get(IMPORT_STATE))) ?? null;
}

export async function loadImportState() {
  const db = await openDictionary();
  try {
    return await readImportState(db);
  } finally {
    db.close();
  }
}

// 匯入的步驟：每個分片一步，最後是候選 Lemma 表。
export function importSteps(index) {
  return [
    ...index.parts.map((part) => ({ store: ENTRIES, file: part.file })),
    { store: CANDIDATES, file: index.lemmas.file },
  ];
}

// 從第幾步開始匯入。版本不同、還沒匯入過或進度格式不對，就從頭開始；從頭開始時要先清空資料庫。
// startStep 等於步驟數就是已經完成。
export function planImport(index, state) {
  const total = importSteps(index).length;
  const stepsDone = state?.stepsDone;
  if (state?.version !== index.version || !Number.isInteger(stepsDone) || stepsDone < 0 || stepsDone > total) {
    return { startStep: 0, total };
  }
  return { startStep: stepsDone, total };
}

// 詞庫是否已經完整匯入目前的版本。未完成時 Word 與 Phrase 一律退回翻譯（dev_plan.md 3.1）。
export async function isDictionaryReady() {
  const [index, state] = await Promise.all([readIndex(), loadImportState()]);
  const { startStep, total } = planImport(index, state);
  return startStep === total;
}
