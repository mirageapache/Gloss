import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  PASSAGE_CHAR_LIMIT,
  handleLookup,
  hasEnglishLetter,
  normalizeSelection,
  truncatePassage,
} from '../background/lookup.js';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

// 台灣用語對照表也是用 fetch 讀取的（Node 的 fetch 不支援 file: 網址），由替身直接提供檔案內容，
// 不列入 calls。
const PHRASE_TABLE = readFileSync(new URL('../data/tw-phrases.json', import.meta.url), 'utf8');

function stubFetch(handler) {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    if (String(url).endsWith('/data/tw-phrases.json')) return new Response(PHRASE_TABLE);
    calls.push({ url: String(url), options });
    return handler(url, options);
  };
  return calls;
}

const googleBody = (...segments) =>
  JSON.stringify([segments.map((text) => [text, 'source', null, null, 3]), null, 'en']);

test('normalizeSelection 合併空白並去頭去尾', () => {
  assert.equal(normalizeSelection('  The   doctor\n\tprescribed  '), 'The doctor prescribed');
  assert.equal(normalizeSelection(undefined), '');
  assert.equal(normalizeSelection({ a: 1 }), '');
});

test('normalizeSelection 去掉軟連字號與零寬字元，不間斷空格與全形空格當成一般空白', () => {
  assert.equal(normalizeSelection('pre\u00ADscribed'), 'prescribed');
  assert.equal(normalizeSelection('take\u200Boff'), 'takeoff');
  assert.equal(normalizeSelection('\uFEFFtake\u00A0\u3000off'), 'take off');
});

test('hasEnglishLetter', () => {
  assert.equal(hasEnglishLetter('COVID-19'), true);
  assert.equal(hasEnglishLetter('這是中文'), false);
  assert.equal(hasEnglishLetter('12345 67890'), false);
  assert.equal(hasEnglishLetter(''), false);
});

test('truncatePassage 截斷到字元上限，不切開 surrogate pair', () => {
  const short = 'a'.repeat(PASSAGE_CHAR_LIMIT);
  assert.deepEqual(truncatePassage(short), { text: short, truncated: false });

  const long = truncatePassage('a'.repeat(PASSAGE_CHAR_LIMIT + 1));
  assert.equal(long.truncated, true);
  assert.equal(long.text.length, PASSAGE_CHAR_LIMIT);

  const emoji = truncatePassage('a'.repeat(PASSAGE_CHAR_LIMIT - 1) + '😀' + 'b');
  assert.equal(emoji.truncated, true);
  assert.equal(emoji.text, 'a'.repeat(PASSAGE_CHAR_LIMIT - 1));
});

test('handleLookup：翻譯並套用台灣用語', async () => {
  const calls = stubFetch(() => new Response(googleBody('伺服器將用戶資訊儲存在記憶體中。')));
  const response = await handleLookup({ type: 'lookup', text: '  The server stores\nuser information in memory. ' });
  assert.deepEqual(response, {
    ok: true,
    translation: { text: '伺服器將使用者資訊儲存在記憶體中。', source: 'google', truncated: false },
  });
  assert.equal(calls[0].options.body.get('q'), 'The server stores user information in memory.');
});

test('handleLookup：不含英文字母時不送出任何請求', async () => {
  const calls = stubFetch(() => new Response(googleBody('x')));
  assert.deepEqual(await handleLookup({ text: '這是一段純中文' }), { ok: false, error: 'no-english' });
  assert.deepEqual(await handleLookup({ text: '12345' }), { ok: false, error: 'no-english' });
  assert.deepEqual(await handleLookup({}), { ok: false, error: 'no-english' });
  assert.equal(calls.length, 0);
});

test('handleLookup：超過上限時只送出前 3,000 字並標記 truncated', async () => {
  const calls = stubFetch(() => new Response(googleBody('譯文')));
  const response = await handleLookup({ text: 'word '.repeat(1000) });
  assert.equal(response.ok, true);
  assert.equal(response.translation.truncated, true);
  assert.equal(calls[0].options.body.get('q').length, PASSAGE_CHAR_LIMIT);
});

// 字典查詢的替身：記錄被查詢的文字與種類，回傳固定的結果。
function stubDictionary(result) {
  const calls = [];
  const lookupDictionary = async (selection, kind) => {
    calls.push({ selection, kind });
    if (result instanceof Error) throw result;
    return result;
  };
  return { calls, dependencies: { lookupDictionary } };
}

test('handleLookup：翻譯來源失敗時回報 translation-failed', async () => {
  stubFetch(() => new Response('<html>captcha</html>'));
  const { dependencies } = stubDictionary({ status: 'not-found' });
  assert.deepEqual(await handleLookup({ text: 'hello' }, dependencies), { ok: false, error: 'translation-failed' });
});

test('handleLookup：Word 查到詞庫就回應字典結果，不翻譯', async () => {
  const fetchCalls = stubFetch(() => new Response(googleBody('不該翻譯')));
  const entries = [{ word: 'leave', phonetic: 'li:v', senses: [{ pos: 'v.', text: '離開' }], inflections: ['left'] }];
  const { calls, dependencies } = stubDictionary({ status: 'found', query: 'leaves', entries, guessed: false });
  const response = await handleLookup({ text: ' leaves\n' }, dependencies);
  assert.deepEqual(response, { ok: true, dictionary: { query: 'leaves', entries, guessed: false } });
  assert.deepEqual(calls, [{ selection: 'leaves', kind: 'word' }]);
  assert.equal(fetchCalls.length, 0);
});

test('handleLookup：Phrase 也先查詞庫', async () => {
  stubFetch(() => new Response(googleBody('起飛')));
  const { calls, dependencies } = stubDictionary({ status: 'not-found' });
  const response = await handleLookup({ text: 'take  off' }, dependencies);
  assert.deepEqual(calls, [{ selection: 'take off', kind: 'phrase' }]);
  assert.deepEqual(response, { ok: true, translation: { text: '起飛', source: 'google', truncated: false } });
});

test('handleLookup：詞庫還沒匯入完成時翻譯，並標記 dictionaryNotReady', async () => {
  stubFetch(() => new Response(googleBody('處方')));
  const { dependencies } = stubDictionary({ status: 'not-ready' });
  const response = await handleLookup({ text: 'prescribed' }, dependencies);
  assert.deepEqual(response, {
    ok: true,
    translation: { text: '處方', source: 'google', truncated: false },
    dictionaryNotReady: true,
  });
});

test('handleLookup：讀取詞庫失敗時改用翻譯', async () => {
  stubFetch(() => new Response(googleBody('你好')));
  const { dependencies } = stubDictionary(new Error('IndexedDB 壞了'));
  const response = await handleLookup({ text: 'hello' }, dependencies);
  assert.deepEqual(response, { ok: true, translation: { text: '你好', source: 'google', truncated: false } });
});

test('handleLookup：Passage 不查詞庫', async () => {
  stubFetch(() => new Response(googleBody('譯文')));
  const { calls, dependencies } = stubDictionary({ status: 'found', query: 'x', entries: [], guessed: false });
  const response = await handleLookup({ text: 'one two three four five' }, dependencies);
  assert.equal(calls.length, 0);
  assert.equal(response.translation.text, '譯文');
});
