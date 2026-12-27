import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_AUDIO_BYTES, handlePronunciation, toBase64 } from '../background/pronunciation.js';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const FD_URL = 'https://api.dictionaryapi.dev/media/pronunciations/en/leaf-us.mp3';
const FILE_URL = 'https://upload.wikimedia.org/wikipedia/commons/d/d3/En-us-leaf.ogg';
const BYTES = Uint8Array.from([79, 103, 103, 83, 0, 2, 255, 128]);
const BASE64 = Buffer.from(BYTES).toString('base64');

const audioResponse = (bytes = BYTES, type = 'application/ogg') => new Response(bytes, { headers: { 'content-type': type } });
const commonsResponse = (info) => new Response(JSON.stringify({ query: { pages: [{ pageid: 876675, imageinfo: info ? [info] : undefined }] } }));
const fileInfo = (overrides = {}) => ({ url: FILE_URL, mime: 'application/ogg', size: BYTES.length, ...overrides });

// routes: { 網址開頭: () => Response }。沒列到的網址算測試寫錯。
function stubFetch(routes) {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    const route = Object.keys(routes).find((prefix) => String(url).startsWith(prefix));
    assert.ok(route, `沒有預期的請求：${url}`);
    return routes[route]();
  };
  return calls;
}

test('toBase64：和 Buffer 的結果相同，大檔案也不會超過呼叫堆疊', () => {
  assert.equal(toBase64(new Uint8Array()), '');
  assert.equal(toBase64(BYTES), BASE64);
  const large = Uint8Array.from({ length: 200_000 }, (_, i) => i % 256);
  assert.equal(toBase64(large), Buffer.from(large).toString('base64'));
});

test('handlePronunciation：先向 Commons 查檔案網址再下載，不帶 cookie 與 referrer', async () => {
  const calls = stubFetch({
    'https://commons.wikimedia.org/w/api.php': () => commonsResponse(fileInfo()),
    [FILE_URL]: () => audioResponse(),
  });
  const response = await handlePronunciation({ audio: { url: FD_URL, commonsPageId: 876675 } });
  assert.deepEqual(response, { ok: true, data: BASE64 });
  assert.equal(calls.length, 2);
  const api = new URL(calls[0].url);
  assert.equal(api.searchParams.get('pageids'), '876675');
  assert.equal(api.searchParams.get('prop'), 'imageinfo');
  assert.equal(calls[1].url, FILE_URL);
  for (const { options } of calls) {
    assert.equal(options.credentials, 'omit');
    assert.equal(options.referrerPolicy, 'no-referrer');
    // 不跟著轉址走：轉址會連到檢查過的主機以外的地方
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
  }
  // 各個請求共用同一個期限
  assert.equal(calls[0].options.signal, calls[1].options.signal);
});

test('handlePronunciation：超過期限就回報 unavailable，不再試下一個出處', async () => {
  const calls = [];
  // 連線卡住：等到被中止才失敗
  globalThis.fetch = (url, options) => {
    calls.push(String(url));
    return new Promise((resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(options.signal.reason));
    });
  };
  const started = Date.now();
  const response = await handlePronunciation({ audio: { url: FD_URL, commonsPageId: 876675 } }, { timeoutMs: 40 });
  assert.deepEqual(response, { ok: false, error: 'unavailable' });
  assert.equal(calls.length, 1);
  assert.ok(Date.now() - started < 2000);
});

test('handlePronunciation：伺服器說檔案太大時不讀內容', async () => {
  let read = false;
  const huge = () => {
    const response = new Response('x', { headers: { 'content-type': 'audio/mpeg', 'content-length': String(MAX_AUDIO_BYTES + 1) } });
    response.arrayBuffer = async () => {
      read = true;
      return new ArrayBuffer(8);
    };
    return response;
  };
  stubFetch({ [FD_URL]: huge });
  assert.deepEqual(await handlePronunciation({ audio: { url: FD_URL } }), { ok: false, error: 'unavailable' });
  assert.equal(read, false);
});

test('handlePronunciation：Commons 拿不到時改用 Free Dictionary 的音檔網址', async () => {
  const failures = [
    () => new Response('error', { status: 500 }),
    () => commonsResponse(null),
    () => commonsResponse(fileInfo({ mime: 'image/png' })),
    () => commonsResponse(fileInfo({ size: MAX_AUDIO_BYTES + 1 })),
    () => commonsResponse(fileInfo({ url: 'https://evil.example/En-us-leaf.ogg' })),
    () => commonsResponse(fileInfo({ url: 'http://upload.wikimedia.org/En-us-leaf.ogg' })),
    () => commonsResponse(fileInfo({ url: 'https://upload.wikimedia.org.evil.example/En-us-leaf.ogg' })),
    () => commonsResponse(fileInfo({ url: 'https://upload.wikimedia.org:8443/En-us-leaf.ogg' })),
    () => commonsResponse(fileInfo({ url: 'not a url' })),
    () => { throw new TypeError('Failed to fetch'); },
  ];
  for (const failure of failures) {
    const calls = stubFetch({
      'https://commons.wikimedia.org/w/api.php': failure,
      [FD_URL]: () => audioResponse(BYTES, 'audio/mpeg'),
    });
    assert.deepEqual(await handlePronunciation({ audio: { url: FD_URL, commonsPageId: 876675 } }), { ok: true, data: BASE64 });
    assert.deepEqual(calls.map((call) => call.url.split('?')[0]), ['https://commons.wikimedia.org/w/api.php', FD_URL]);
  }
});

test('handlePronunciation：沒有 Commons 出處時只用 Free Dictionary 的音檔網址', async () => {
  const calls = stubFetch({ [FD_URL]: () => audioResponse(BYTES, 'audio/mpeg') });
  assert.deepEqual(await handlePronunciation({ audio: { url: FD_URL } }), { ok: true, data: BASE64 });
  assert.equal(calls.length, 1);
});

test('handlePronunciation：每個出處都失敗時回報 unavailable', async () => {
  const notAudio = [
    () => new Response('<html>404</html>', { status: 404, headers: { 'content-type': 'text/html' } }),
    // 200 的錯誤頁面
    () => new Response('<html>not found</html>', { headers: { 'content-type': 'text/html' } }),
    () => audioResponse(new Uint8Array()),
    () => audioResponse(new Uint8Array(MAX_AUDIO_BYTES + 1)),
  ];
  for (const file of notAudio) {
    stubFetch({
      'https://commons.wikimedia.org/w/api.php': () => commonsResponse(fileInfo()),
      [FILE_URL]: file,
      [FD_URL]: file,
    });
    assert.deepEqual(await handlePronunciation({ audio: { url: FD_URL, commonsPageId: 876675 } }), { ok: false, error: 'unavailable' });
  }
});

test('handlePronunciation：audio 不是 enrich 回應裡的形狀時不送出任何請求', async () => {
  const invalid = [
    undefined,
    null,
    'https://api.dictionaryapi.dev/media/pronunciations/en/leaf-us.mp3',
    {},
    { url: 'https://evil.example/leaf.mp3' },
    { url: 'http://api.dictionaryapi.dev/media/pronunciations/en/leaf-us.mp3' },
    { url: 'https://api.dictionaryapi.dev.evil.example/media/pronunciations/en/leaf-us.mp3' },
    { url: 'https://api.dictionaryapi.dev/api/v2/entries/en/secret' },
    { url: 'https://api.dictionaryapi.dev/media/pronunciations/en/leaf-us.mp3?next=https://evil.example' },
    { url: 'https://api.dictionaryapi.dev/media/pronunciations/en/leaf-us.mp3#fragment' },
    // 解析後不在音檔的目錄底下
    { url: 'https://api.dictionaryapi.dev/media/pronunciations/../../api/v2/entries/en/secret' },
    { url: 'https://api.dictionaryapi.dev/media/pronunciations/%2e%2e/%2e%2e/api/v2/entries/en/secret' },
    { url: 'https://api.dictionaryapi.dev/media/pronunciations/' },
    { url: 'https://api.dictionaryapi.dev:8443/media/pronunciations/en/leaf-us.mp3' },
    { url: 'https://user:pass@api.dictionaryapi.dev/media/pronunciations/en/leaf-us.mp3' },
    { url: 42 },
    { commonsPageId: '876675' },
    { commonsPageId: -1 },
    { commonsPageId: 1.5 },
    { commonsPageId: 0 },
  ];
  for (const audio of invalid) {
    const calls = stubFetch({});
    assert.deepEqual(await handlePronunciation({ audio }), { ok: false, error: 'invalid' }, JSON.stringify(audio));
    assert.equal(calls.length, 0);
  }
});
