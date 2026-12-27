// Free Dictionary API（dictionaryapi.dev，資料來自 Wiktionary）：ECDICT 沒有的英文定義、例句、同義詞，
// 以及發音錄音的出處（dev_plan.md 3.1、4.4）。不用金鑰。
// 查不到這個字是正常情況，回傳 null；其他失敗（網路錯誤、非 2xx、逾時、回應不是 JSON）丟出例外。

const ENDPOINT = 'https://api.dictionaryapi.dev/api/v2/entries/en/';
const TIMEOUT_MS = 6000;

// 小視窗放不下整份內容（run 有 60 幾條定義），每個詞條只取前面幾條。
export const MAX_PARTS_OF_SPEECH = 4;
export const MAX_DEFINITIONS_PER_PART = 2;
export const MAX_SYNONYMS = 6;

// 詞性標成和 ECDICT 釋義一樣的縮寫；表裡沒有的照原樣顯示。
const POS_ABBREVIATIONS = {
  noun: 'n.',
  verb: 'v.',
  adjective: 'adj.',
  adverb: 'adv.',
  pronoun: 'pron.',
  preposition: 'prep.',
  conjunction: 'conj.',
  interjection: 'int.',
  determiner: 'det.',
  numeral: 'num.',
  'proper noun': 'n.',
};

const text = (value) => (typeof value === 'string' ? value.trim() : '');
const list = (value) => (Array.isArray(value) ? value : []);

// 錄音的出處是 Wikimedia Commons 的檔案頁面：https://commons.wikimedia.org/w/index.php?curid=876675
function commonsPageId(sourceUrl) {
  let url;
  try {
    url = new URL(sourceUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.hostname !== 'commons.wikimedia.org') return null;
  const id = url.searchParams.get('curid') ?? '';
  return /^[1-9]\d{0,11}$/.test(id) ? Number(id) : null;
}

// 檔名結尾標著口音：leaf-us.mp3、prescribe-uk.mp3、run-au.mp3。語音合成用的是美式英文，錄音也以美式優先。
function accentRank(audioUrl) {
  const accent = /-([a-z]{2})\.[a-z0-9]+$/i.exec(audioUrl)?.[1].toLowerCase();
  const rank = ['us', 'uk', 'au'].indexOf(accent);
  return rank === -1 ? 3 : rank;
}

// 挑一段錄音。回傳 { url, commonsPageId? }（怎麼下載見 pronunciation.js），沒有錄音時回傳 null。
// 先挑有註明 Commons 出處的：沒有出處的只能靠 Free Dictionary 自己的音檔網址，而那些網址目前都下載不到
// （ADR 0006），挑到它等於沒有錄音。其次才看口音。
function pickAudio(phonetics) {
  const candidates = phonetics
    .map((phonetic) => ({ url: text(phonetic?.audio), pageId: commonsPageId(text(phonetic?.sourceUrl)) }))
    .filter((candidate) => candidate.url !== '');
  if (candidates.length === 0) return null;
  const rank = (candidate) => (candidate.pageId === null ? 10 : 0) + accentRank(candidate.url);
  // sort 是穩定的：條件相同時維持 API 回傳的順序。
  const [best] = candidates.sort((a, b) => rank(a) - rank(b));
  return { url: best.url, ...(best.pageId !== null && { commonsPageId: best.pageId }) };
}

// 同一個字有多個字源時 API 會回傳多筆，各自有 meanings；同一個詞性的定義依序接在一起。
function collectMeanings(entries) {
  const byPart = new Map();
  for (const meaning of entries.flatMap((entry) => list(entry?.meanings))) {
    const part = text(meaning?.partOfSpeech).toLowerCase();
    const definitions = list(meaning?.definitions)
      .map((definition) => ({ text: text(definition?.definition), example: text(definition?.example) }))
      .filter((definition) => definition.text !== '');
    if (definitions.length === 0) continue;
    if (!byPart.has(part)) byPart.set(part, []);
    byPart.get(part).push(...definitions);
  }
  return [...byPart].slice(0, MAX_PARTS_OF_SPEECH).map(([part, definitions]) => ({
    pos: POS_ABBREVIATIONS[part] ?? part,
    definitions: definitions
      .slice(0, MAX_DEFINITIONS_PER_PART)
      .map(({ text: definition, example }) => ({ text: definition, ...(example && { example }) })),
  }));
}

// 同義詞有的列在詞性底下，有的列在個別定義底下；依出現順序合併，去掉重複與這個字自己。
function collectSynonyms(entries, word) {
  const seen = new Set([word.toLowerCase()]);
  const synonyms = [];
  for (const meaning of entries.flatMap((entry) => list(entry?.meanings))) {
    const groups = [meaning?.synonyms, ...list(meaning?.definitions).map((definition) => definition?.synonyms)];
    for (const synonym of groups.flatMap(list).map(text)) {
      if (synonym === '' || seen.has(synonym.toLowerCase())) continue;
      seen.add(synonym.toLowerCase());
      synonyms.push(synonym);
    }
  }
  return synonyms.slice(0, MAX_SYNONYMS);
}

// 音標去掉外面的斜線或方括號（/liːf/、[liːf]），和 ECDICT 的音標同一種寫法，由小視窗加上斜線。
function pickPhonetic(entries) {
  const candidates = entries.flatMap((entry) => [entry?.phonetic, ...list(entry?.phonetics).map((p) => p?.text)]);
  const found = candidates.map(text).find((candidate) => candidate !== '') ?? '';
  return found.replace(/^[/[]\s*|\s*[/\]]$/g, '');
}

// 把 API 的回應整理成小視窗要補上的內容：
//   { phonetic, meanings: [{ pos, definitions: [{ text, example? }] }], synonyms: [字串], audio: { url, commonsPageId? } | null }
// 回應不是預期的形狀、或沒有任何可用的內容時回傳 null。
export function parseFreeDictionary(data, word) {
  if (!Array.isArray(data)) return null;
  const entries = data.filter((entry) => entry && typeof entry === 'object');
  const enrichment = {
    phonetic: pickPhonetic(entries),
    meanings: collectMeanings(entries),
    synonyms: collectSynonyms(entries, word),
    audio: pickAudio(entries.flatMap((entry) => list(entry?.phonetics))),
  };
  const empty = !enrichment.phonetic && enrichment.meanings.length === 0 && enrichment.synonyms.length === 0 && !enrichment.audio;
  return empty ? null : enrichment;
}

export async function fetchEnrichment(word) {
  const response = await fetch(ENDPOINT + encodeURIComponent(word), {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`Free Dictionary 回應 HTTP ${response.status}`);
  }
  return parseFreeDictionary(await response.json(), word);
}
