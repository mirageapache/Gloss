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

test('handleLookup：翻譯來源失敗時回報 translation-failed', async () => {
  stubFetch(() => new Response('<html>captcha</html>'));
  assert.deepEqual(await handleLookup({ text: 'hello' }), { ok: false, error: 'translation-failed' });
});
