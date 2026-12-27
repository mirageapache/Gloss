// 處理 pronunciation 訊息：下載發音錄音，交給 content script 播放（dev_plan.md 4.4、ADR 0006）。
// 錄音在使用者按下發音按鈕時才下載。content script 自己不連線：網頁的內容安全政策會擋掉外部音檔，
// 而且從網頁發出的請求會帶上網頁的來源。
//
// 錄音的出處有兩個，依序嘗試：
//   1. Wikimedia Commons：Free Dictionary 的每段錄音都註明出自 Commons 的哪個檔案頁面；
//      先向 Commons 的 API 查出檔案網址，再下載檔案。
//   2. Free Dictionary 自己的音檔網址。2026 年 12 月實測全部回應 404，留著是為了它恢復之後、
//      或某段錄音沒有註明出處時還能用。

const COMMONS_API = 'https://commons.wikimedia.org/w/api.php';
const COMMONS_FILE_HOST = 'upload.wikimedia.org';
const FREE_DICTIONARY_AUDIO = /^https:\/\/api\.dictionaryapi\.dev\/media\/pronunciations\/[^?#]+$/;
const TIMEOUT_MS = 8000;

// 一個字的錄音通常是 5～50 KB。超過上限的不是單字發音，不下載。
export const MAX_AUDIO_BYTES = 1024 * 1024;

const FETCH_OPTIONS = { credentials: 'omit', referrerPolicy: 'no-referrer' };

function isAudioType(mime) {
  return /^audio\//i.test(mime) || /^application\/ogg\b/i.test(mime);
}

// 向 Commons 查檔案頁面對應的檔案網址。查不到、不是音檔或太大時丟出例外。
async function commonsFileUrl(pageId) {
  const query = new URLSearchParams({
    action: 'query',
    format: 'json',
    formatversion: '2',
    prop: 'imageinfo',
    iiprop: 'url|mime|size',
    pageids: String(pageId),
  });
  const response = await fetch(`${COMMONS_API}?${query}`, { ...FETCH_OPTIONS, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`Wikimedia Commons 回應 HTTP ${response.status}`);
  const info = (await response.json())?.query?.pages?.[0]?.imageinfo?.[0];
  if (!info || !isAudioType(String(info.mime)) || !(info.size <= MAX_AUDIO_BYTES)) {
    throw new Error('Wikimedia Commons 的檔案不是可用的發音錄音');
  }
  const url = new URL(info.url);
  if (url.protocol !== 'https:' || url.hostname !== COMMONS_FILE_HOST) {
    throw new Error('Wikimedia Commons 的檔案網址不在預期的主機上');
  }
  return url.href;
}

async function download(url) {
  const response = await fetch(url, { ...FETCH_OPTIONS, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`下載發音錄音失敗：HTTP ${response.status}`);
  // 找不到檔案時，有些伺服器回應的是 200 的錯誤頁面。
  if (!isAudioType(response.headers.get('content-type') ?? '')) throw new Error('下載到的不是音檔');
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length === 0 || bytes.length > MAX_AUDIO_BYTES) throw new Error('發音錄音的大小不對');
  return bytes;
}

// 訊息的內容是 JSON，位元組要轉成 base64 才能傳。分段轉換：一次展開太多參數會超過呼叫堆疊的上限。
export function toBase64(bytes) {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

// 只下載這兩個出處的檔案：訊息裡的網址不能讓 background 去連任意的主機。
// 回傳依序嘗試的下載方式；audio 不是 enrich 回應裡的形狀時回傳空陣列。
function sourcesFor(audio) {
  const sources = [];
  if (Number.isSafeInteger(audio?.commonsPageId) && audio.commonsPageId > 0) {
    sources.push(async () => download(await commonsFileUrl(audio.commonsPageId)));
  }
  if (typeof audio?.url === 'string' && FREE_DICTIONARY_AUDIO.test(audio.url)) {
    sources.push(() => download(audio.url));
  }
  return sources;
}

// pronunciation 訊息：{ type: 'pronunciation', audio }，audio 是 enrich 回應裡該詞條的 audio 欄位。
// 回應：
//   { ok: true, data }                       data 是音檔內容的 base64
//   { ok: false, error: 'invalid' }          audio 不是 enrich 回應裡的形狀
//   { ok: false, error: 'unavailable' }      每個出處都下載失敗；content script 改用語音合成
//   'excluded'、'internal' 由 service-worker.js 回應（同 lookup）。
export async function handlePronunciation(message) {
  const sources = sourcesFor(message.audio);
  if (sources.length === 0) {
    return { ok: false, error: 'invalid' };
  }
  for (const source of sources) {
    try {
      return { ok: true, data: toBase64(await source()) };
    } catch (error) {
      console.warn('[Gloss] 下載發音錄音失敗', error);
    }
  }
  return { ok: false, error: 'unavailable' };
}
