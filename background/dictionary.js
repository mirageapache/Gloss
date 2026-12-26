// 查 ECDICT（dev_plan.md 3.1、4.2、4.3）。詞庫由 Options 頁面匯入 IndexedDB（ecdict-db.js），這裡只讀取。

import { dictionaryQueryForms } from './classify.js';
import { suffixGuesses } from './lemmatizer.js';
import {
  CANDIDATES,
  ENTRIES,
  IMPORT_STATE,
  META,
  openDictionary,
  planImport,
  readIndex,
  requestResult,
} from './ecdict-db.js';

// 中文釋義每行開頭的詞性標記：n.、vt.、a.，或 vt. & vi. 這類組合。ECDICT 的 pos 欄位是空的（dev_plan.md 4.4）。
const PART_OF_SPEECH = /^([a-z]{1,6}\.(?:\s*[&/,]\s*[a-z]{1,6}\.)*)\s*/;

// 中文釋義拆成一行一個意思：[{ pos, text }]。沒有詞性標記的行（[網路]、[醫] 等）pos 是空字串。
export function parseSenses(translation) {
  return translation
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const match = PART_OF_SPEECH.exec(line);
      return match ? { pos: match[1], text: line.slice(match[0].length) } : { pos: '', text: line };
    });
}

// ECDICT 的 exchange 欄位（p:過去式/d:過去分詞/i:現在分詞/3:第三人稱單數/s:複數/r:比較級/t:最高級；
// 0: 與 1: 是這個字本身的原形與變化類型，不列出）。回傳不重複的變化形。
const INFLECTION_TYPES = ['p', 'd', 'i', '3', 's', 'r', 't'];

export function parseInflections(exchange) {
  const forms = new Map();
  for (const part of exchange.split('/')) {
    const colon = part.indexOf(':');
    if (colon > 0) forms.set(part.slice(0, colon), part.slice(colon + 1));
  }
  return [...new Set(INFLECTION_TYPES.map((type) => forms.get(type)).filter(Boolean))];
}

function toEntry({ word, phonetic, translation, exchange }) {
  return { word, phonetic, senses: parseSenses(translation), inflections: parseInflections(exchange) };
}

// 找出要顯示的詞條。store 提供 entry(key) 與 candidates(key) 兩個非同步讀取函式（key 是小寫）。
// 回傳 { query, entries, guessed } 或 null（查不到）：
//   query    查到詞條的那個寫法（去掉前後標點、結尾句點等，大小寫保留）
//   entries  [{ word, phonetic, senses, inflections }]，Word 最多 2 個候選 Lemma
//   guessed  原形是依字尾規則猜的（候選 Lemma 表裡沒有這個字；只採用全小寫的詞條）
//
// Word：依 dictionaryQueryForms 的順序，每個寫法先查候選 Lemma 表（不在表裡的字，候選就是它自己）；
//       都查不到才依字尾規則猜原形。
// Phrase：整串查詞條，不做詞形還原。
export async function findEntries(selection, kind, store) {
  // key 不分大小寫，只差在大小寫的寫法只查一次，保留第一個出現的寫法作為 query。
  const queries = new Map();
  for (const form of dictionaryQueryForms(selection)) {
    const key = form.toLowerCase();
    if (!queries.has(key)) queries.set(key, form);
  }
  const result = (key, records, guessed = false) => ({ query: queries.get(key), entries: records.map(toEntry), guessed });

  if (kind === 'phrase') {
    for (const key of queries.keys()) {
      const record = await store.entry(key);
      if (record) return result(key, [record]);
    }
    return null;
  }

  for (const key of queries.keys()) {
    const lemmas = (await store.candidates(key)) ?? [key];
    const records = (await Promise.all(lemmas.map((lemma) => store.entry(lemma.toLowerCase())))).filter(Boolean);
    if (records.length > 0) return result(key, records);
  }
  // 猜測只採用全小寫的詞條：key 不分大小寫，args 猜出的 arg 會對到縮寫 Arg（精胺酸），不是 args 的原形。
  for (const key of queries.keys()) {
    for (const guess of suffixGuesses(key)) {
      const record = await store.entry(guess);
      if (record && record.word === guess) return result(key, [record], true);
    }
  }
  return null;
}

// 查詢 Word 或 Phrase。回傳：
//   { status: 'found', query, entries, guessed }
//   { status: 'not-found' }
//   { status: 'not-ready' }  詞庫還沒有完整匯入目前的版本（dev_plan.md 3.1：退回翻譯並註明）
// 讀取 IndexedDB 失敗時丟出例外。
export async function lookupDictionary(selection, kind) {
  const index = await readIndex();
  const db = await openDictionary();
  try {
    // 同一個唯讀交易裡讀取進度與詞條。請求之間只有 await 請求本身，交易不會提前結束。
    // Options 頁面正在匯入時，這個交易要等寫入中的那一步完成（一步約 2 秒）才開始，之後回應 not-ready。
    const transaction = db.transaction([ENTRIES, CANDIDATES, META]);
    const get = (store, key) => requestResult(transaction.objectStore(store).get(key));
    const { startStep, total } = planImport(index, await get(META, IMPORT_STATE));
    if (startStep !== total) return { status: 'not-ready' };
    const found = await findEntries(selection, kind, {
      entry: (key) => get(ENTRIES, key),
      candidates: (key) => get(CANDIDATES, key),
    });
    return found ? { status: 'found', ...found } : { status: 'not-found' };
  } finally {
    db.close();
  }
}
