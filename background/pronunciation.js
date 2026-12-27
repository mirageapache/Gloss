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
const FREE_DICTIONARY_HOST = 'api.dictionaryapi.dev';
const FREE_DICTIONARY_AUDIO_PATH = '/media/pronunciations/';

// 整個訊息的期限，各個出處共用：使用者按下按鈕後在等聲音，超過就讓 content script 改用語音合成。
// 每個請求各自計時的話，連線卡住時三個請求依序逾時，要等很久。
export const TOTAL_TIMEOUT_MS = 4000;

// 一個字的錄音通常是 5～50 KB。超過上限的不是單字發音，不下載。
export const MAX_AUDIO_BYTES = 1024 * 1024;

// redirect: 'error'：轉址會讓 background 連到檢查過的主機以外的地方。
const FETCH_OPTIONS = { credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error' };

function isAudioType(mime) {
  return /^audio\//i.test(mime) || /^application\/ogg\b/i.test(mime);
}

// 網址必須是 https、在指定的主機上（沒有帳號密碼與自訂連接埠），路徑以 pathPrefix 開頭。
// 用解析後的路徑比對：/media/pronunciations/../../api/… 解析後就不在這個目錄底下了。
// 符合就回傳正規化的網址，否則回傳 null。
function allowedUrl(value, host, pathPrefix = '/') {
  if (typeof value !== 'string') return null;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const allowed =
    url.protocol === 'https:' &&
    url.hostname === host &&
    url.port === '' &&
    url.username === '' &&
    url.password === '' &&
    url.pathname.startsWith(pathPrefix) &&
    url.pathname.length > pathPrefix.length;
  return allowed ? url.href : null;
}

// 向 Commons 查檔案頁面對應的檔案網址。查不到、不是音檔或太大時丟出例外。
async function commonsFileUrl(pageId, signal) {
  const query = new URLSearchParams({
    action: 'query',
    format: 'json',
    formatversion: '2',
    prop: 'imageinfo',
    iiprop: 'url|mime|size',
    pageids: String(pageId),
  });
  const response = await fetch(`${COMMONS_API}?${query}`, { ...FETCH_OPTIONS, signal });
  if (!response.ok) throw new Error(`Wikimedia Commons 回應 HTTP ${response.status}`);
  const info = (await response.json())?.query?.pages?.[0]?.imageinfo?.[0];
  if (!info || !isAudioType(String(info.mime)) || !(info.size <= MAX_AUDIO_BYTES)) {
    throw new Error('Wikimedia Commons 的檔案不是可用的發音錄音');
  }
  const url = allowedUrl(info.url, COMMONS_FILE_HOST);
  if (!url) throw new Error('Wikimedia Commons 的檔案網址不在預期的主機上');
  return url;
}

async function download(url, signal) {
  const response = await fetch(url, { ...FETCH_OPTIONS, signal });
  if (!response.ok) throw new Error(`下載發音錄音失敗：HTTP ${response.status}`);
  // 找不到檔案時，有些伺服器回應的是 200 的錯誤頁面。
  if (!isAudioType(response.headers.get('content-type') ?? '')) throw new Error('下載到的不是音檔');
  // 伺服器有說大小就先看，太大的不讀進來；沒說的讀完再看。
  if (Number(response.headers.get('content-length')) > MAX_AUDIO_BYTES) throw new Error('發音錄音的大小不對');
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
// 回傳依序嘗試的下載方式（各自接收共用期限的 signal）；audio 不是 enrich 回應裡的形狀時回傳空陣列。
function sourcesFor(audio) {
  const sources = [];
  if (Number.isSafeInteger(audio?.commonsPageId) && audio.commonsPageId > 0) {
    sources.push(async (signal) => download(await commonsFileUrl(audio.commonsPageId, signal), signal));
  }
  const freeDictionaryUrl = allowedUrl(audio?.url, FREE_DICTIONARY_HOST, FREE_DICTIONARY_AUDIO_PATH);
  if (freeDictionaryUrl && !/[?#]/.test(audio.url)) {
    sources.push((signal) => download(freeDictionaryUrl, signal));
  }
  return sources;
}

// pronunciation 訊息：{ type: 'pronunciation', audio }，audio 是 enrich 回應裡該詞條的 audio 欄位。
// 回應：
//   { ok: true, data }                       data 是音檔內容的 base64
//   { ok: false, error: 'invalid' }          audio 不是 enrich 回應裡的形狀
//   { ok: false, error: 'unavailable' }      每個出處都下載失敗，或超過期限；content script 改用語音合成
//   'excluded'、'internal' 由 service-worker.js 回應（同 lookup）。
// timeoutMs 只給測試替換用。
export async function handlePronunciation(message, { timeoutMs = TOTAL_TIMEOUT_MS } = {}) {
  const sources = sourcesFor(message.audio);
  if (sources.length === 0) {
    return { ok: false, error: 'invalid' };
  }
  const signal = AbortSignal.timeout(timeoutMs);
  for (const source of sources) {
    // 期限到了就不再試下一個出處。
    if (signal.aborted) break;
    try {
      return { ok: true, data: toBase64(await source(signal)) };
    } catch (error) {
      console.warn('[Gloss] 下載發音錄音失敗', error);
    }
  }
  return { ok: false, error: 'unavailable' };
}
