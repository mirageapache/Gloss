import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { translate } from '../background/translation/google-gtx.js';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function stubFetch(handler) {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return handler(url, options);
  };
  return calls;
}

const googleBody = (...segments) =>
  JSON.stringify([segments.map((text) => [text, 'source', null, null, 3]), null, 'en']);

test('google-gtx：用 POST 送出文字並把譯文片段接起來', async () => {
  const calls = stubFetch(() => new Response(googleBody('第一句。', '第二句。')));
  assert.equal(await translate('One. Two.', 'zh-TW'), '第一句。第二句。');

  assert.equal(calls.length, 1);
  const url = new URL(calls[0].url);
  assert.equal(url.origin + url.pathname, 'https://translate.googleapis.com/translate_a/single');
  assert.equal(url.searchParams.get('client'), 'gtx');
  assert.equal(url.searchParams.get('tl'), 'zh-TW');
  assert.equal(url.searchParams.get('q'), null, '文字不放在網址上');
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[0].options.body.get('q'), 'One. Two.');
  assert.ok(calls[0].options.signal instanceof AbortSignal, '有逾時設定');
});

test('google-gtx：HTTP 狀態碼不是 2xx 算失敗', async () => {
  stubFetch(() => new Response('Too Many Requests', { status: 429 }));
  await assert.rejects(translate('hello', 'zh-TW'), /HTTP 429/);
});

test('google-gtx：回傳驗證頁面（HTML）算失敗', async () => {
  stubFetch(() => new Response('<html><body>unusual traffic</body></html>'));
  await assert.rejects(translate('hello', 'zh-TW'), /不是 JSON/);
});

test('google-gtx：回應格式不符算失敗', async () => {
  for (const body of ['{}', '[]', '[null]', '[[]]', '[[[null]]]', '"text"']) {
    stubFetch(() => new Response(body));
    await assert.rejects(translate('hello', 'zh-TW'), /格式不符/, body);
  }
});

test('google-gtx：只有空白的譯文算失敗', async () => {
  stubFetch(() => new Response(googleBody('  ')));
  await assert.rejects(translate('hello', 'zh-TW'), /格式不符/);
});

test('google-gtx：網路錯誤照原樣丟出', async () => {
  stubFetch(() => {
    throw new TypeError('Failed to fetch');
  });
  await assert.rejects(translate('hello', 'zh-TW'), /Failed to fetch/);
});
